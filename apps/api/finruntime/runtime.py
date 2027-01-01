from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy.engine import Connection as DBConnection

from . import financial, modules
from .auth import Identity
from .contracts import (
    AuditEvent,
    Capabilities,
    Connection,
    ContainmentRequest,
    DecisionRequest,
    DecisionResult,
    ForecastInput,
    ForecastPreview,
    ForecastSaved,
    Membership,
    Page,
    Proposal,
    ProposalCreate,
    ProposalDiff,
    ProposalPreview,
    ProposalPreviewRequest,
    ResourceRef,
    ReviewerAssignment,
    Workspace,
    WorkspaceEvent,
)
from .db import Database, query
from .errors import Problem
from .financial_models import ApprovedActual, Overview
from .forecast import canonical_hash, money, run_forecast
from .module_models import ModuleDetail, PolicyDetail, RecordDetail

RESOURCE_COLUMNS = {
    "actuals": "actual_set_id",
    "workspace": "workspace_ref",
    "budget": "budget_id",
    "module": "module_id",
    "record": "record_id",
    "forecast": "forecast_id",
}
READ_SCOPES = {"modules:read", "records:read", "policy:read", "financial:read"}
REVIEW_POLICY_REVISION = 1
SESSION_CONFIRM_KINDS = {"forecast.save", "record.create"}
REVIEW_ROLES = {"owner", "finance_admin", "reviewer"}
PROPOSE_ROLES = {"owner", "finance_admin", "designer", "operator"}
FINANCIAL_ROLES = REVIEW_ROLES | PROPOSE_ROLES
AUDIT_ROLES = {"owner", "auditor"}


@dataclass(frozen=True)
class Actor:
    identity: Identity
    id: UUID
    roles: frozenset[str]
    workspace: Workspace
    scopes: frozenset[str]

    @property
    def permissions(self):
        if self.identity.channel == "mcp":
            return sorted(self.scopes)
        permissions = {"capabilities:read"}
        if self.roles & FINANCIAL_ROLES:
            permissions.update(READ_SCOPES | {"analytics:read", "proposal:read"})
        permissions.update(
            scope for scope, roles in modules.PERMISSIONS.values() if self.roles & roles
        )
        if self.roles & REVIEW_ROLES:
            permissions.add("proposal:decide")
        if self.roles & AUDIT_ROLES:
            permissions.add("audit:read")
        if "owner" in self.roles:
            permissions.update({"connection:manage", "workspace:freeze"})
        return sorted(permissions)

    @property
    def key(self):
        return str(self.identity.connection_id or self.id)

    def require(self, permission: str):
        if permission not in self.permissions:
            raise Problem(
                403, "permission_denied", "This action is outside the current permissions"
            )


def first(db, sql, **params):
    return query(db, sql, **params).mappings().first()


def all_rows(db, sql, **params):
    return query(db, sql, **params).mappings().all()


def serialize(model):
    return model.model_dump_json()


class Runtime:
    def __init__(self, db: Database, ttl_minutes: int, connector_client_ids=()):
        self.db = db
        self.ttl = timedelta(minutes=ttl_minutes)
        self.connector_client_ids = frozenset(connector_client_ids)

    def actor(self, db: DBConnection, workspace_id: UUID, identity: Identity, *, lock=False):
        if identity.expires_at <= datetime.now(UTC).timestamp():
            raise Problem(401, "invalid_token", "A valid access token is required")
        if identity.channel == "mcp" and identity.workspace_id != workspace_id:
            raise Problem(404, "workspace_not_found", "Workspace was not found")

        def members():
            return all_rows(
                db,
                """
                SELECT u.id, m.role_key FROM users u JOIN memberships m ON m.user_id = u.id
                WHERE u.idp_issuer = :issuer AND u.idp_subject = :subject AND u.active
                AND m.workspace_id = :ws AND m.active
            """,
                issuer=identity.issuer,
                subject=identity.subject,
                ws=workspace_id,
            )

        membership = members()
        if not membership:
            raise Problem(404, "workspace_not_found", "Workspace was not found")
        # Mutations share this lock with revocation/freeze. Membership and connection
        # administration must acquire it before changing authorization rows.
        lock_clause = " FOR UPDATE" if lock else ""
        workspace = first(
            db,
            """
            SELECT id, name, currency, timezone, mutation_frozen, security_version FROM workspaces
            WHERE id = :ws AND active
        """
            + lock_clause,
            ws=workspace_id,
        )
        if lock:
            membership = members()
        if workspace is None or not membership:
            raise Problem(404, "workspace_not_found", "Workspace was not found")
        user_id = membership[0]["id"]
        roles = frozenset(row["role_key"] for row in membership)
        scopes: set[str] = set()
        if identity.channel == "mcp":
            grant = first(
                db,
                """
                SELECT scopes FROM connections WHERE workspace_id = :ws AND id = :id
                AND user_id = :user_id AND oauth_client_id = :client
                AND revoked_at IS NULL AND expires_at > clock_timestamp()
            """,
                ws=workspace_id,
                id=identity.connection_id,
                user_id=user_id,
                client=identity.client_id,
            )
            if grant is None:
                raise Problem(401, "inactive_connection", "Connection is inactive")
            if roles & FINANCIAL_ROLES:
                scopes.update(
                    READ_SCOPES | {"capabilities:read", "analytics:read", "proposal:read"}
                )
            scopes.update(
                scope
                for scope, allowed in modules.PERMISSIONS.values()
                if roles & allowed and scope != "workspace:unfreeze:propose"
            )
            scopes.intersection_update(identity.scopes, grant["scopes"])
        return Actor(identity, user_id, roles, Workspace(**workspace), frozenset(scopes))

    def capabilities(self, workspace_id, identity, *, record_access=False):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity, lock=record_access)
            actor.require("capabilities:read")
            if record_access and identity.channel == "mcp":
                accessed = first(
                    db,
                    """
                    UPDATE connections SET last_used_at=clock_timestamp()
                    WHERE workspace_id=:ws AND id=:id
                      AND (last_used_at IS NULL OR last_used_at < clock_timestamp() - interval '30 minutes')
                    RETURNING id
                """,
                    ws=workspace_id,
                    id=identity.connection_id,
                )
                if accessed:
                    self._activity(db, actor, "connection.accessed", accessed["id"], 1, uuid4())
            return Capabilities(
                proposal_kinds=[
                    kind
                    for kind, (scope, _) in modules.PERMISSIONS.items()
                    if scope in actor.permissions
                ],
                forecast_sources=["explicit", "approved_snapshot"],
                permissions=actor.permissions,
            )

    def me(self, workspace_id, identity):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity)
            return Membership(
                user_id=actor.id,
                workspace=actor.workspace,
                roles=sorted(actor.roles),
                permissions=actor.permissions,
            )

    def forecast_preview(self, workspace_id, identity, inputs: ForecastInput):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity)
            actor.require("analytics:read")
            return self._forecast(db, workspace_id, inputs)

    def _forecast(self, db, workspace_id, inputs, *, now=None):
        if inputs.source_snapshot_id is None:
            return run_forecast(inputs, now=now)
        source = financial.snapshot(db, workspace_id, inputs.source_snapshot_id)
        if source is None:
            raise Problem(404, "snapshot_not_found", "Approved snapshot was not found")
        return run_forecast(
            inputs,
            now=now,
            source_hash=source["snapshot_hash"],
            source_version=source["version"],
        )

    def preview(self, workspace_id, identity, request: ProposalPreviewRequest):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity)
            actor.require(modules.PERMISSIONS[request.kind][0])
            return self._preview(
                db,
                workspace_id,
                request,
                confirmation=self._confirmation_session(identity, request.kind),
            )

    def _confirmation_session(self, identity, kind):
        if (
            identity.channel == "manual"
            and identity.browser_session
            and kind in SESSION_CONFIRM_KINDS
        ):
            return identity.session_hash
        return None

    def _preview(self, db, workspace_id, request, *, now=None, confirmation=None):
        if request.kind == "forecast.save":
            forecast = self._forecast(db, workspace_id, request.payload.inputs, now=now)
            if forecast.preview_hash != request.payload.expected_preview_hash:
                raise Problem(
                    409, "preview_changed", "Run a fresh forecast preview before proposing"
                )
            diff = ProposalDiff(after=forecast, warnings=forecast.warnings)
        elif request.kind == "workspace.unfreeze":
            state = first(
                db,
                """
                SELECT mutation_frozen,security_version FROM workspaces WHERE id=:ws
            """,
                ws=workspace_id,
            )
            if (
                request.target_id != workspace_id
                or not state["mutation_frozen"]
                or state["security_version"] != request.expected_target_version
            ):
                raise Problem(409, "stale_version", "Refresh the workspace security status")
            diff = ProposalDiff(
                before=dict(state),
                after={"mutation_frozen": False, "version": state["security_version"] + 1},
                warnings=["Approval resumes workspace mutations."],
            )
        else:
            build_diff = {
                "budget.update": financial.budget_diff,
                "actuals.replace": financial.actuals_diff,
            }.get(request.kind, modules.module_diff)
            before, after, warnings = build_diff(db, workspace_id, request)
            diff = ProposalDiff(before=before, after=after, warnings=warnings)
        return ProposalPreview(
            preview=diff,
            required_approval="self_confirm" if confirmation else "independent",
            required_roles=[] if confirmation else sorted(REVIEW_ROLES),
        )

    def _intent_hash(self, workspace_id, request, payload, policy_revision, confirmation=None):
        intent = {
            "format_version": 1,
            "kind": request.kind,
            "workspace_id": str(workspace_id),
            "target_id": str(request.target_id) if request.target_id else None,
            "expected_target_version": request.expected_target_version,
            "payload": payload,
            "reason": request.reason,
            "review_policy_revision": policy_revision,
            "required_roles": [] if confirmation else sorted(REVIEW_ROLES),
        }
        if confirmation:
            intent.update(required_approval="self_confirm", confirm_session_hash=confirmation)
        return canonical_hash(intent)

    def _idempotency(self, db, actor, operation, key, request_hash):
        params = {
            "ws": actor.workspace.id,
            "principal": actor.key,
            "operation": operation,
            "key": key,
        }
        query(
            db,
            """
            DELETE FROM idempotency_keys WHERE workspace_id = :ws AND principal_key = :principal
            AND operation = :operation AND key = :key AND expires_at <= clock_timestamp()
        """,
            **params,
        )
        row = first(
            db,
            """
            SELECT request_hash, response FROM idempotency_keys WHERE workspace_id = :ws
            AND principal_key = :principal AND operation = :operation AND key = :key
        """,
            **params,
        )
        if row and row["request_hash"] != request_hash:
            raise Problem(409, "idempotency_conflict", "This key was used for different input")
        return row["response"] if row else None

    def _remember(self, db, actor, operation, key, request_hash, response):
        query(
            db,
            """
            INSERT INTO idempotency_keys
                (workspace_id, principal_key, operation, key, request_hash, response)
            VALUES (:ws, :principal, :operation, :key, :hash, CAST(:response AS jsonb))
        """,
            ws=actor.workspace.id,
            principal=actor.key,
            operation=operation,
            key=key,
            hash=request_hash,
            response=serialize(response),
        )

    def _activity(
        self,
        db,
        actor,
        action,
        resource_id,
        version,
        correlation_id,
        *,
        proposal_id=None,
        payload_hash=None,
        prior_version=None,
        reason_hash=None,
    ):
        ws = actor.workspace.id
        query(
            db,
            """
            INSERT INTO audit_events (
                id, workspace_id, actor_id, connection_id, action, resource_id, proposal_id,
                payload_hash, revision_before, revision_after, correlation_id, reason_hash
            ) VALUES (:id, :ws, :actor_id, :connection_id, :action, :resource_id, :proposal_id,
                :hash, :prior, :version, :correlation_id, :reason_hash)
        """,
            id=uuid4(),
            ws=ws,
            actor_id=actor.id,
            connection_id=actor.identity.connection_id,
            action=action,
            resource_id=resource_id,
            proposal_id=proposal_id,
            hash=payload_hash,
            prior=prior_version,
            version=version,
            correlation_id=correlation_id,
            reason_hash=reason_hash,
        )
        sequence = query(
            db,
            """
            UPDATE workspaces SET event_sequence = event_sequence + 1 WHERE id = :ws
            RETURNING event_sequence
        """,
            ws=ws,
        ).scalar_one()
        query(
            db,
            """
            INSERT INTO workspace_events
                (workspace_id, sequence, event_id, type, resource_id, resource_version)
            VALUES (:ws, :sequence, :event_id, :type, :resource_id, :version)
        """,
            ws=ws,
            sequence=sequence,
            event_id=uuid4(),
            type=action,
            resource_id=resource_id,
            version=version,
        )

    def _proposal_activity(self, db, actor, row, status, correlation_id):
        self._activity(
            db,
            actor,
            f"proposal.{status}",
            row["id"],
            row["version"] + 1,
            correlation_id,
            proposal_id=row["id"],
            payload_hash=row["payload_hash"],
            prior_version=row["version"],
        )

    def _can_review(self, actor, row):
        if actor.identity.channel != "manual":
            return False
        if row["confirm_session_hash"]:
            scope, _ = modules.PERMISSIONS[row["kind"]]
            return (
                actor.id == row["author_id"]
                and self._confirmation_session(actor.identity, row["kind"])
                == row["confirm_session_hash"]
                and scope in actor.permissions
            )
        return "proposal:decide" in actor.permissions and actor.id != row["author_id"]

    def _proposal_response(self, actor, row):
        preview = ProposalPreview.model_validate(row["preview"])
        status = row["status"]
        if status == "pending" and row["expires_at"] <= datetime.now(UTC):
            status = "expired"
        actions = []
        if status == "pending" and self._can_review(actor, row):
            if actor.workspace.mutation_frozen and row["kind"] != "workspace.unfreeze":
                actions = ["reject"]
            else:
                actions = ["approve", "reject"]
        ws = actor.workspace.id
        return Proposal(
            **preview.model_dump(),
            proposal_id=row["id"],
            workspace_id=ws,
            kind=row["kind"],
            origin=row["origin"],
            status=status,
            version=row["version"],
            payload=row["payload"],
            payload_hash=row["payload_hash"],
            approval_url=f"/app/{ws}/approvals/{row['id']}",
            author_id=row["author_id"],
            reason=row["reason"],
            created_at=row["created_at"],
            expires_at=row["expires_at"],
            review_policy_revision=row["review_policy_revision"],
            eligible_actions=actions,
            target_id=row["target_id"],
            expected_target_version=row["target_version"],
            result=next(
                (
                    ResourceRef(id=row[column], type=kind, version=row["resource_version"])
                    for kind, column in RESOURCE_COLUMNS.items()
                    if row.get(column)
                ),
                None,
            ),
        )

    def create(self, workspace_id, identity, request: ProposalCreate, correlation_id):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity, lock=True)
            actor.require(modules.PERMISSIONS[request.kind][0])
            request_hash = canonical_hash(
                request.model_dump(mode="json", exclude={"idempotency_key"})
            )
            confirmation = self._confirmation_session(identity, request.kind)
            operation = f"proposal.create:{confirmation}" if confirmation else "proposal.create"
            cached = self._idempotency(db, actor, operation, request.idempotency_key, request_hash)
            if cached:
                return Proposal.model_validate(cached)
            if actor.workspace.mutation_frozen and request.kind != "workspace.unfreeze":
                raise Problem(409, "workspace_frozen", "Workspace mutations are frozen")
            count = query(
                db,
                """
                SELECT count(*) FROM proposals WHERE workspace_id = :ws AND status = 'pending'
                    AND expires_at > clock_timestamp()
            """,
                ws=workspace_id,
            ).scalar_one()
            if count >= 100:
                raise Problem(
                    429, "pending_proposal_limit", "Workspace pending proposal limit reached"
                )
            preview = self._preview(db, workspace_id, request, confirmation=confirmation)
            payload = request.payload
            if request.kind == "forecast.save":
                payload = payload.model_copy(update={"inputs": preview.preview.after.inputs})
            payload_hash = self._intent_hash(
                workspace_id,
                request,
                payload.model_dump(mode="json"),
                REVIEW_POLICY_REVISION,
                confirmation,
            )
            now = datetime.now(UTC)
            row = first(
                db,
                """
                INSERT INTO proposals (
                    id, workspace_id, author_id, connection_id, origin, kind, payload,
                    target_id, target_version, payload_hash, preview, reason, review_policy_revision, status, created_at, expires_at, confirm_session_hash
                ) VALUES (
                    :id, :ws, :author, :connection, :origin, :kind, CAST(:payload AS jsonb),
                    :target, :target_version, :hash, CAST(:preview AS jsonb), :reason, :policy, 'pending', :now, :expires, :confirmation
                ) RETURNING *
            """,
                id=uuid4(),
                ws=workspace_id,
                author=actor.id,
                connection=identity.connection_id,
                origin=identity.channel,
                kind=request.kind,
                payload=serialize(payload),
                target=request.target_id,
                target_version=request.expected_target_version,
                hash=payload_hash,
                preview=serialize(preview),
                reason=request.reason,
                policy=REVIEW_POLICY_REVISION,
                confirmation=confirmation,
                now=now,
                expires=now + self.ttl,
            )
            self._activity(
                db,
                actor,
                "proposal.created",
                row["id"],
                1,
                correlation_id,
                proposal_id=row["id"],
                payload_hash=payload_hash,
            )
            response = self._proposal_response(actor, row)
            self._remember(db, actor, operation, request.idempotency_key, request_hash, response)
            return response

    def proposals(
        self, workspace_id, identity, *, proposal_id=None, cursor=None, limit=50, status=None
    ):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity)
            actor.require("proposal:read")
            filters = ["p.workspace_id = :ws"]
            params = {"ws": workspace_id, "limit": limit + 1}
            if actor.identity.channel == "mcp":
                filters.append("p.connection_id = :connection")
                params["connection"] = identity.connection_id
            else:
                params["author"] = actor.id
                filters.append(
                    "(p.confirm_session_hash IS NULL OR p.author_id = :author)"
                    if actor.roles & REVIEW_ROLES
                    else "p.author_id = :author"
                )
            if proposal_id:
                filters.append("p.id = :id")
                params["id"] = proposal_id
            if cursor:
                filters.append("p.id < :cursor")
                params["cursor"] = cursor
            if status:
                filters.append("""
                    (CASE WHEN p.status = 'pending' AND p.expires_at <= clock_timestamp()
                    THEN 'expired' ELSE p.status END) = :status
                """)
                params["status"] = status
            where = " AND ".join(filters)
            rows = all_rows(
                db,
                f"""
                SELECT p.*, e.forecast_id, e.module_id, e.record_id, e.budget_id, e.workspace_ref, e.actual_set_id, e.resource_version FROM proposals p LEFT JOIN executions e
                ON e.workspace_id = p.workspace_id AND e.proposal_id = p.id
                WHERE {where} ORDER BY p.id DESC LIMIT :limit
            """,
                **params,
            )
            if proposal_id:
                if not rows:
                    raise Problem(404, "proposal_not_found", "Proposal was not found")
                return self._proposal_response(actor, rows[0])
            return Page[Proposal](
                items=[self._proposal_response(actor, row) for row in rows[:limit]],
                next_cursor=str(rows[limit - 1]["id"]) if len(rows) > limit else None,
            )

    def _status(self, db, actor, row, status, correlation_id):
        query(
            db,
            """
            UPDATE proposals SET status = :status, version = version + 1
            WHERE workspace_id = :ws AND id = :id
        """,
            status=status,
            ws=actor.workspace.id,
            id=row["id"],
        )
        self._proposal_activity(db, actor, row, status, correlation_id)

    def _origin_is_active(self, db, row):
        roles = query(
            db,
            """
            SELECT m.role_key FROM memberships m JOIN users u ON u.id = m.user_id
            WHERE m.workspace_id = :ws AND m.user_id = :author AND m.active AND u.active
        """,
            ws=row["workspace_id"],
            author=row["author_id"],
        ).scalars()
        scope, allowed = modules.PERMISSIONS[row["kind"]]
        if not allowed.intersection(roles):
            return False
        if row["connection_id"] is None:
            return True
        return (
            first(
                db,
                """
            SELECT id FROM connections WHERE workspace_id = :ws AND id = :id
            AND user_id = :author AND revoked_at IS NULL AND expires_at > clock_timestamp()
            AND :scope = ANY(scopes)
        """,
                ws=row["workspace_id"],
                id=row["connection_id"],
                author=row["author_id"],
                scope=scope,
            )
            is not None
        )

    def decide(self, workspace_id, identity, proposal_id, request: DecisionRequest, correlation_id):
        if identity.channel != "manual":
            raise Problem(403, "human_review_required", "A human review session is required")
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity, lock=True)
            actor.require("proposal:read")
            response = self._decide(db, actor, proposal_id, request, correlation_id)
        if isinstance(response, Problem):
            raise response
        return response

    def _decide(self, db, actor, proposal_id, request, correlation_id):
        ws = actor.workspace.id
        operation = f"proposal.decision:{proposal_id}"
        request_hash = canonical_hash(request.model_dump(mode="json", exclude={"idempotency_key"}))
        row = first(
            db,
            """
            SELECT * FROM proposals WHERE workspace_id = :ws AND id = :id FOR UPDATE
        """,
            ws=ws,
            id=proposal_id,
        )
        if row is None or (row["confirm_session_hash"] and actor.id != row["author_id"]):
            raise Problem(404, "proposal_not_found", "Proposal was not found")
        if not self._can_review(actor, row):
            if row["confirm_session_hash"]:
                raise Problem(
                    403,
                    "confirmation_session_required",
                    "Open the draft in the session that created it, or start a new draft",
                )
            raise Problem(
                403, "independent_reviewer_required", "An independent reviewer is required"
            )
        cached = self._idempotency(db, actor, operation, request.idempotency_key, request_hash)
        if cached:
            return DecisionResult.model_validate(cached)
        if row["status"] != "pending":
            raise Problem(409, "proposal_already_resolved", "This proposal is already resolved")
        if row["payload_hash"] != request.expected_payload_hash:
            raise Problem(409, "payload_hash_mismatch", "The reviewed payload hash does not match")
        if row["expires_at"] <= datetime.now(UTC):
            self._status(db, actor, row, "expired", correlation_id)
            return Problem(409, "proposal_expired", "This proposal expired")

        if request.decision == "approve":
            if actor.workspace.mutation_frozen and row["kind"] != "workspace.unfreeze":
                raise Problem(409, "workspace_frozen", "Workspace mutations are frozen")
            if row[
                "review_policy_revision"
            ] != REVIEW_POLICY_REVISION or not self._origin_is_active(db, row):
                self._status(db, actor, row, "stale", correlation_id)
                return Problem(
                    409, "proposal_stale", "Authorization changed. Submit a fresh proposal"
                )
            approved_preview = self._revalidate(db, row)
            if approved_preview is None:
                self._status(db, actor, row, "stale", correlation_id)
                return Problem(
                    409, "proposal_stale", "The target or preview changed. Submit a fresh proposal"
                )

        query(
            db,
            """
            INSERT INTO proposal_decisions
                (workspace_id, proposal_id, reviewer_id, decision, reason, payload_hash)
            VALUES (:ws, :id, :actor, :decision, :reason, :hash)
        """,
            ws=ws,
            id=row["id"],
            actor=actor.id,
            decision=request.decision,
            reason=request.reason,
            hash=row["payload_hash"],
        )
        result = None
        if request.decision == "approve":
            if row["kind"] == "forecast.save":
                result = self._save(db, actor, row, approved_preview, correlation_id)
            else:
                result = self._save_module_change(db, actor, row, approved_preview, correlation_id)
        status = "executed" if result else "rejected"
        self._status(db, actor, row, status, correlation_id)
        response = DecisionResult(
            proposal_id=row["id"],
            status=status,
            version=row["version"] + 1,
            result=result,
        )
        self._remember(db, actor, operation, request.idempotency_key, request_hash, response)
        return response

    def _revalidate(self, db, row):
        request = ProposalPreviewRequest(
            kind=row["kind"],
            payload=row["payload"],
            reason=row["reason"],
            target_id=row["target_id"],
            expected_target_version=row["target_version"],
        )
        expected_hash = self._intent_hash(
            row["workspace_id"],
            request,
            row["payload"],
            row["review_policy_revision"],
            row["confirm_session_hash"],
        )
        if expected_hash != row["payload_hash"]:
            return None
        original = ProposalPreview.model_validate(row["preview"])
        now = None
        if row["kind"] == "forecast.save":
            now = ForecastPreview.model_validate(original.preview.after).computed_at
        try:
            recomputed = self._preview(
                db,
                row["workspace_id"],
                request,
                now=now,
                confirmation=row["confirm_session_hash"],
            )
        except Problem:
            return None
        if original.model_dump(mode="json") != recomputed.model_dump(mode="json"):
            return None
        return recomputed.preview.after

    def _save_module_change(self, db, actor, row, after, correlation_id):
        ws = actor.workspace.id
        apply = {
            "budget.update": financial.apply_budget,
            "actuals.replace": financial.apply_actuals,
        }.get(row["kind"], modules.apply_module_change)
        if row["kind"] == "workspace.unfreeze":
            version = after["version"]
            query(
                db,
                """
                UPDATE workspaces SET mutation_frozen=false,security_version=:version WHERE id=:ws
            """,
                ws=ws,
                version=version,
            )
            kind, target = "workspace", ws
        else:
            kind, target, version = apply(db, ws, row, after)
        column = RESOURCE_COLUMNS[kind]
        query(
            db,
            f"""
            INSERT INTO executions
              (workspace_id,proposal_id,{column},payload_hash,resource_version)
            VALUES (:ws,:proposal,:id,:hash,:version)
        """,
            ws=ws,
            proposal=row["id"],
            id=target,
            hash=row["payload_hash"],
            version=version,
        )
        event = {
            "budget.update": "budget.updated",
            "workspace.unfreeze": "workspace.unfrozen",
            "module.create": "module.published",
            "module.update": "module.updated",
            "actuals.replace": "actuals.published",
            "policy.update": "policy.updated",
            "record.create": "record.created",
            "record.update": "record.updated",
            "record.transition": "record.transitioned",
        }[row["kind"]]
        self._activity(
            db,
            actor,
            event,
            target,
            version,
            correlation_id,
            proposal_id=row["id"],
            payload_hash=row["payload_hash"],
            prior_version=row["target_version"],
        )
        return ResourceRef(id=target, type=kind, version=version)

    def module_data(self, workspace_id, identity, *, module_id=None, cursor=None, limit=50):
        with self.db.tenant(workspace_id) as db:
            self.actor(db, workspace_id, identity).require("modules:read")
            if module_id:
                return modules.get_module(db, workspace_id, module_id)
            rows = modules.module_list(db, workspace_id, cursor=cursor, limit=limit + 1)
            return self._module_page(ModuleDetail, rows, limit)

    def record_data(
        self, workspace_id, identity, *, module_id=None, record_id=None, cursor=None, limit=50
    ):
        with self.db.tenant(workspace_id) as db:
            self.actor(db, workspace_id, identity).require("records:read")
            if record_id:
                return modules.get_record(db, workspace_id, record_id)
            modules.get_module(db, workspace_id, module_id)
            rows = modules.records(
                db, workspace_id, module_id=module_id, cursor=cursor, limit=limit + 1
            )
            return self._module_page(RecordDetail, rows, limit)

    def policies(self, workspace_id, identity, *, cursor=None, limit=50):
        with self.db.tenant(workspace_id) as db:
            self.actor(db, workspace_id, identity).require("policy:read")
            rows = query(
                db,
                """
                SELECT m.id, m.key, m.version, r.config FROM modules m JOIN module_revisions r
                ON r.workspace_id=m.workspace_id AND r.module_id=m.id AND r.version=m.version
                WHERE m.workspace_id=:ws AND jsonb_array_length(r.config->'rules') > 0
                AND (CAST(:cursor AS uuid) IS NULL OR m.id < :cursor)
                ORDER BY m.id DESC LIMIT :limit
            """,
                ws=workspace_id,
                cursor=cursor,
                limit=limit + 1,
            ).mappings()
            items = [
                modules.policy_for(ModuleDetail(**row, label=row["config"]["label"]))
                for row in rows
            ]
            return self._module_page(PolicyDetail, items, limit)

    def validate_model(self, workspace_id, identity, config):
        with self.db.tenant(workspace_id) as db:
            self.actor(db, workspace_id, identity).require("module:propose")
            return modules.validate_config(config)

    def _module_page(self, model, rows, limit):
        return Page[model](
            items=rows[:limit],
            next_cursor=str(rows[limit - 1].id) if len(rows) > limit else None,
        )

    def _save(self, db, actor, row, forecast, correlation_id):
        ws = actor.workspace.id
        forecast_id = uuid4()
        query(
            db,
            """
            INSERT INTO forecast_runs (id, workspace_id, proposal_id, preview, actual_set_id)
            VALUES (:id, :ws, :proposal, CAST(:preview AS jsonb), :source)
        """,
            id=forecast_id,
            ws=ws,
            proposal=row["id"],
            preview=serialize(forecast),
            source=forecast.inputs.source_snapshot_id,
        )
        query(
            db,
            """
            INSERT INTO executions (workspace_id, proposal_id, forecast_id, payload_hash)
            VALUES (:ws, :proposal, :id, :hash)
        """,
            id=forecast_id,
            ws=ws,
            proposal=row["id"],
            hash=row["payload_hash"],
        )
        self._activity(
            db,
            actor,
            "forecast.saved",
            forecast_id,
            1,
            correlation_id,
            proposal_id=row["id"],
            payload_hash=row["payload_hash"],
        )
        return ResourceRef(id=forecast_id, type="forecast")

    def actuals(self, workspace_id, identity, *, cursor=None, limit=50):
        with self.db.tenant(workspace_id) as db:
            self.actor(db, workspace_id, identity).require("financial:read")
            rows = financial.actuals(db, workspace_id, cursor, limit + 1)
            return self._module_page(ApprovedActual, rows, limit)

    def budget(self, workspace_id, identity):
        with self.db.tenant(workspace_id) as db:
            self.actor(db, workspace_id, identity).require("financial:read")
            return financial.budgets(db, workspace_id)

    def variance(self, workspace_id, identity, *, period=None):
        with self.db.tenant(workspace_id) as db:
            self.actor(db, workspace_id, identity).require("financial:read")
            if period and period.day != 1:
                raise Problem(422, "invalid_period", "Use the first day of the month", "period")
            return financial.variance(db, workspace_id, period)

    def overview(self, workspace_id, identity):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity)
            actor.require("financial:read")
            source = financial.snapshot(db, workspace_id)
            flows = financial.latest_flows(db, workspace_id, source)
            budget = financial.budgets(db, workspace_id)
            counters = first(
                db,
                """
                SELECT (SELECT count(*) FROM modules WHERE workspace_id=:ws) AS active_modules_count,
                       (SELECT count(*) FROM proposals WHERE workspace_id=:ws AND status='pending'
                         AND expires_at>clock_timestamp()
                         AND ((:review AND :human AND confirm_session_hash IS NULL)
                         OR (:human AND author_id=:user) OR connection_id=:connection))
                         AS pending_proposals_count,
                       (SELECT id FROM forecast_runs WHERE workspace_id=:ws ORDER BY created_at DESC,id DESC LIMIT 1)
                         AS latest_forecast_id
            """,
                ws=workspace_id,
                review=bool(actor.roles & REVIEW_ROLES),
                user=actor.id,
                human=identity.channel == "manual",
                connection=identity.connection_id,
            )
            inflow = flows["inflow"] if flows else None
            outflow = flows["outflow"] if flows else None
            return Overview(
                **counters,
                snapshot=financial.snapshot_model(source) if source else None,
                budget_version=budget.version if budget else None,
                opening_cash=money(source["opening_cash"]) if source else None,
                mtd_inflow=money(inflow) if inflow is not None else None,
                mtd_outflow=money(outflow) if outflow is not None else None,
                mtd_net=money((inflow or 0) - (outflow or 0))
                if inflow is not None or outflow is not None
                else None,
            )

    def forecasts(self, workspace_id, identity, *, forecast_id=None, cursor=None, limit=50):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity)
            actor.require("analytics:read")
            rows = all_rows(
                db,
                """
                SELECT id, proposal_id, preview, created_at FROM forecast_runs WHERE workspace_id = :ws
                AND (CAST(:id AS uuid) IS NULL OR id = :id)
                AND (CAST(:cursor AS uuid) IS NULL OR id < :cursor) ORDER BY id DESC LIMIT :limit
            """,
                ws=workspace_id,
                id=forecast_id,
                cursor=cursor,
                limit=limit + 1,
            )
        items = []
        for row in rows[:limit]:
            preview = ForecastPreview.model_validate(row["preview"])
            items.append(
                ForecastSaved(
                    **preview.model_dump(),
                    id=row["id"],
                    proposal_id=row["proposal_id"],
                    created_at=row["created_at"],
                )
            )
        if forecast_id:
            if not items:
                raise Problem(404, "forecast_not_found", "Forecast was not found")
            return items[0]
        return Page[ForecastSaved](
            items=items,
            next_cursor=str(rows[limit - 1]["id"]) if len(rows) > limit else None,
        )

    def events(self, workspace_id, identity, *, after, limit):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity)
            actor.require("proposal:read")
            rows = all_rows(
                db,
                """
                SELECT w.*, p.origin AS proposal_origin FROM workspace_events w
                LEFT JOIN proposals p ON w.workspace_id = p.workspace_id AND w.resource_id = p.id
                    AND w.type LIKE 'proposal.%'
                WHERE w.workspace_id = :ws AND w.sequence > :after
                AND (p.confirm_session_hash IS NULL OR p.author_id = :actor)
                AND (:owner OR (:reviewer AND w.type NOT LIKE 'connection.%')
                    OR p.author_id = :actor OR w.type IN ('workspace.frozen','workspace.unfrozen'))
                ORDER BY w.sequence LIMIT :limit
            """,
                ws=workspace_id,
                after=after,
                limit=limit + 1,
                actor=actor.id,
                owner="owner" in actor.roles,
                reviewer=bool(actor.roles & REVIEW_ROLES),
            )
        return Page[WorkspaceEvent](
            items=[WorkspaceEvent(**row) for row in rows[:limit]],
            next_cursor=str(rows[limit - 1]["sequence"]) if len(rows) > limit else None,
        )

    def audit(self, workspace_id, identity, *, cursor, limit):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity)
            actor.require("audit:read")
            rows = all_rows(
                db,
                """
                SELECT id, actor_id, connection_id, action, resource_id, proposal_id, payload_hash,
                    revision_before, revision_after, correlation_id, created_at FROM audit_events
                WHERE workspace_id = :ws AND (CAST(:cursor AS uuid) IS NULL OR id < :cursor)
                ORDER BY id DESC LIMIT :limit
            """,
                ws=workspace_id,
                cursor=cursor,
                limit=limit + 1,
            )
        return Page[AuditEvent](
            items=[AuditEvent(**row) for row in rows[:limit]],
            next_cursor=str(rows[limit - 1]["id"]) if len(rows) > limit else None,
        )

    def connections(self, workspace_id, identity, *, cursor, limit):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity)
            actor.require("connection:manage")
            rows = all_rows(
                db,
                """
                SELECT id, client_label, scopes, expires_at, revoked_at, last_used_at FROM connections
                WHERE workspace_id = :ws AND (CAST(:cursor AS uuid) IS NULL OR id < :cursor)
                ORDER BY id DESC LIMIT :limit
            """,
                ws=workspace_id,
                cursor=cursor,
                limit=limit + 1,
            )
            return Page[Connection](
                items=[Connection(**row) for row in rows[:limit]],
                next_cursor=str(rows[limit - 1]["id"]) if len(rows) > limit else None,
            )

    def revoke(self, workspace_id, identity, connection_id, request, correlation_id):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity, lock=True)
            actor.require("connection:manage")
            row = first(
                db,
                """
                SELECT id, client_label, scopes, expires_at, revoked_at, last_used_at FROM connections
                WHERE workspace_id = :ws AND id = :id
            """,
                ws=workspace_id,
                id=connection_id,
            )
            if row is None:
                raise Problem(404, "connection_not_found", "Connection was not found")
            if row["revoked_at"] is not None:
                return Connection(**row)
            revoked = first(
                db,
                """
                UPDATE connections SET revoked_at = clock_timestamp()
                WHERE workspace_id = :ws AND id = :id
                RETURNING id, client_label, scopes, expires_at, revoked_at, last_used_at
            """,
                ws=workspace_id,
                id=connection_id,
            )
            cancelled = all_rows(
                db,
                """
                UPDATE proposals SET status = 'cancelled', version = version + 1
                WHERE workspace_id = :ws AND connection_id = :id AND status = 'pending'
                RETURNING id, payload_hash, version - 1 AS version
            """,
                ws=workspace_id,
                id=connection_id,
            )
            for proposal in cancelled:
                self._proposal_activity(db, actor, proposal, "cancelled", correlation_id)
            self._activity(
                db,
                actor,
                "connection.revoked",
                connection_id,
                1,
                correlation_id,
                reason_hash=canonical_hash({"reason": request.reason}),
            )
            return Connection(**revoked)

    def cancel(self, workspace_id, identity, proposal_id, body, correlation_id):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity, lock=True)
            actor.require("proposal:read")
            row = first(
                db,
                """
                SELECT * FROM proposals WHERE workspace_id=:ws AND id=:id FOR UPDATE
            """,
                ws=workspace_id,
                id=proposal_id,
            )
            if not row or (actor.id != row["author_id"] and "owner" not in actor.roles):
                raise Problem(404, "proposal_not_found", "Proposal was not found")
            if row["status"] == "cancelled":
                return self._proposal_response(actor, row)
            if row["status"] != "pending" or row["expires_at"] <= datetime.now(UTC):
                raise Problem(409, "proposal_already_resolved", "This proposal is already resolved")
            query(
                db,
                """
                UPDATE proposals SET status='cancelled',version=version+1
                WHERE workspace_id=:ws AND id=:id
            """,
                ws=workspace_id,
                id=proposal_id,
            )
            self._activity(
                db,
                actor,
                "proposal.cancelled",
                proposal_id,
                row["version"] + 1,
                correlation_id,
                proposal_id=proposal_id,
                payload_hash=row["payload_hash"],
                prior_version=row["version"],
                reason_hash=canonical_hash({"reason": body.reason}),
            )
            return self._proposal_response(
                actor,
                dict(row)
                | {
                    "status": "cancelled",
                    "version": row["version"] + 1,
                },
            )

    def create_connection(self, workspace_id, identity, body, correlation_id):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity, lock=True)
            actor.require("connection:manage")
            if actor.workspace.mutation_frozen:
                raise Problem(409, "workspace_frozen", "Workspace mutations are frozen")
            if body.client_id not in self.connector_client_ids:
                raise Problem(422, "unknown_connector", "Choose a registered connector client")
            scopes = sorted(set(body.scopes))
            allowed = set(actor.permissions) - {"workspace:unfreeze:propose"}
            if "capabilities:read" not in scopes or not set(scopes) <= allowed:
                raise Problem(
                    422, "invalid_scopes", "Grant capabilities:read and only permitted scopes"
                )
            active = query(
                db,
                """
                SELECT count(*) FROM connections WHERE workspace_id=:ws AND revoked_at IS NULL
                AND expires_at > clock_timestamp()
            """,
                ws=workspace_id,
            ).scalar_one()
            if active >= 10:
                raise Problem(
                    429, "connection_limit", "The workspace has reached its connection limit"
                )
            row = first(
                db,
                """
                INSERT INTO connections (id,workspace_id,user_id,oauth_client_id,client_label,scopes,expires_at)
                VALUES (:id,:ws,:user,:client,:label,:scopes,:expiry)
                RETURNING id,client_label,scopes,expires_at,revoked_at
            """,
                id=uuid4(),
                ws=workspace_id,
                user=actor.id,
                client=body.client_id,
                label=body.client_label,
                scopes=scopes,
                expiry=datetime.now(UTC) + timedelta(minutes=body.duration_minutes),
            )
            self._activity(db, actor, "connection.created", row["id"], 1, correlation_id)
            return Connection(**row)

    def bootstrap_reviewer(self, workspace_id, identity, body, correlation_id):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity, lock=True)
            if "owner" not in actor.roles or not identity.browser_session:
                raise Problem(403, "owner_session_required", "An owner browser session is required")
            if actor.workspace.mutation_frozen:
                raise Problem(409, "workspace_frozen", "Workspace mutations are frozen")
            user_id = query(
                db,
                """
                SELECT id FROM users WHERE idp_issuer=:issuer AND idp_subject=:subject AND active
            """,
                issuer=identity.issuer,
                subject=body.subject,
            ).scalar_one_or_none()
            if not user_id or actor.id == user_id:
                raise Problem(
                    422, "invalid_reviewer", "Choose a distinct, provisioned reviewer identity"
                )
            existing = query(
                db,
                """
                SELECT user_id FROM memberships WHERE workspace_id=:ws
                AND role_key IN ('owner','finance_admin','reviewer') AND user_id<>:owner
                LIMIT 1
            """,
                ws=workspace_id,
                owner=actor.id,
            ).scalar_one_or_none()
            if existing:
                raise Problem(
                    409,
                    "reviewer_bootstrap_complete",
                    "Independent reviewers are already configured",
                )
            query(
                db,
                """
                INSERT INTO memberships (workspace_id,user_id,role_key) VALUES (:ws,:user,'reviewer')
            """,
                ws=workspace_id,
                user=user_id,
            )
            self._activity(
                db,
                actor,
                "membership.reviewer_bootstrapped",
                user_id,
                1,
                correlation_id,
                reason_hash=canonical_hash({"reason": body.reason}),
            )
            return ReviewerAssignment(user_id=user_id)

    def freeze(self, workspace_id, identity, request: ContainmentRequest, correlation_id):
        with self.db.tenant(workspace_id) as db:
            actor = self.actor(db, workspace_id, identity, lock=True)
            actor.require("workspace:freeze")
            if actor.workspace.mutation_frozen:
                return actor.workspace
            version = actor.workspace.security_version + 1
            query(
                db,
                """
                UPDATE workspaces SET mutation_frozen=true,security_version=:version WHERE id=:ws
            """,
                ws=workspace_id,
                version=version,
            )
            self._activity(
                db,
                actor,
                "workspace.frozen",
                workspace_id,
                version,
                correlation_id,
                prior_version=actor.workspace.security_version,
                reason_hash=canonical_hash({"reason": request.reason}),
            )
            return actor.workspace.model_copy(
                update={"mutation_frozen": True, "security_version": version}
            )
