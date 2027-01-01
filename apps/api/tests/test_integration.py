import json
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from uuid import uuid4

import jwt
import pytest
from alembic import command
from alembic.config import Config
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from test_forecast import INPUTS

from finruntime.auth import Settings
from finruntime.db import query
from finruntime.main import create_app

ISSUER = "https://identity.example"
AUDIENCE = "https://finruntime.test/web"
SCOPES = "capabilities:read analytics:read forecast:propose proposal:read"
API_URL = "https://finruntime.test"


@pytest.fixture(scope="module")
def db():
    admin_url = os.environ.get("FINRUNTIME_TEST_MIGRATION_DATABASE_URL")
    runtime_url = os.environ.get("FINRUNTIME_TEST_DATABASE_URL")
    if not admin_url or not runtime_url:
        pytest.skip("Set both PostgreSQL test URLs using a new disposable database")
    # The caller supplies a disposable DB and a pre-created restricted runtime role.
    os.environ["FINRUNTIME_MIGRATION_DATABASE_URL"] = admin_url
    command.upgrade(Config("alembic.ini"), "head")
    engine = create_engine(admin_url)
    with engine.begin() as connection:
        from pathlib import Path

        connection.exec_driver_sql(Path("../../infra/grant_runtime.sql").read_text())
    yield engine, runtime_url
    engine.dispose()


@pytest.fixture
def demo(db, monkeypatch):
    engine, runtime_url = db
    ws, outsider_ws, operator, reviewer, owner, grant, org = (uuid4() for _ in range(7))
    ids = {"operator": operator, "reviewer": reviewer, "owner": owner}
    with engine.begin() as connection:
        query(connection, "INSERT INTO organizations VALUES (:id, 'Test')", id=org)
        for workspace in (ws, outsider_ws):
            query(
                connection,
                """
                INSERT INTO workspaces (id, organization_id, name, currency, timezone)
                VALUES (:id, :org, 'Synthetic', 'INR', 'Asia/Kolkata')
            """,
                id=workspace,
                org=org,
            )
        for role, user_id in ids.items():
            query(
                connection,
                "INSERT INTO users VALUES (:id, :issuer, :subject, true)",
                id=user_id,
                issuer=ISSUER,
                subject=str(user_id),
            )
            query(
                connection,
                """
                INSERT INTO memberships (workspace_id, user_id, role_key) VALUES (:ws,:id,:role)
            """,
                ws=ws,
                id=user_id,
                role=role,
            )
        query(
            connection,
            """
            INSERT INTO connections (id,workspace_id,user_id,client_label,oauth_client_id,scopes,expires_at)
            VALUES (:id,:ws,:user_id,'SDK test','connector',:scopes,now() + interval '1 hour')
        """,
            id=grant,
            ws=ws,
            user_id=operator,
            scopes=SCOPES.split(),
        )
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
    jwk.update({"kid": "test-key", "use": "sig", "alg": "RS256"})
    monkeypatch.setattr(jwt.PyJWKClient, "fetch_data", lambda self: {"keys": [jwk]})

    def access(role, *, mcp=False, scope=None, **overrides):
        now = int(datetime.now(UTC).timestamp())
        claims = {
            "iss": ISSUER,
            "sub": str(ids[role]),
            "iat": now,
            "exp": now + 600,
            "aud": API_URL + "/mcp" if mcp else AUDIENCE,
            "client_id": "connector" if mcp else "web",
            "scope": scope if scope is not None else SCOPES if mcp else "finruntime:web",
        }
        if mcp:
            claims.update(finruntime_workspace_id=str(ws), finruntime_connection_id=str(grant))
        return {
            "Authorization": "Bearer "
            + jwt.encode(
                claims | overrides,
                key,
                algorithm="RS256",
                headers={"kid": "test-key"},
            )
        }

    app = create_app(
        Settings(
            database_url=runtime_url,
            public_url=API_URL,
            issuer=ISSUER,
            jwks_url=ISSUER + "/jwks",
            web_audience=AUDIENCE,
            web_client_id="web",
            enable_mcp=True,
            connector_client_ids=["registered-connector"],
        )
    )
    with TestClient(app, base_url=API_URL) as client:
        yield client, f"/api/v1/workspaces/{ws}", access, ws, outsider_ws, grant


def create_proposal(client, root, access, key="test-create"):
    preview = client.post(
        root + "/analytics/forecast/preview", json=INPUTS, headers=access("operator")
    )
    assert preview.status_code == 200, preview.text
    body = {
        "kind": "forecast.save",
        "payload": {
            "inputs": INPUTS,
            "expected_preview_hash": preview.json()["preview_hash"],
        },
        "reason": "Save the synthetic forecast",
        "idempotency_key": key,
    }
    response = client.post(root + "/proposals", json=body, headers=access("operator"))
    assert response.status_code == 201, response.text
    return response.json(), body


def test_review_is_exact_and_atomic_under_concurrency(demo):
    client, root, access, _, outsider, _ = demo
    assert client.get("/readyz").status_code == 200
    assert client.get(root + "/me").status_code == 401
    assert client.get(root + "/me", headers=access("operator", aud="wrong")).status_code == 401
    assert (
        client.get(f"/api/v1/workspaces/{outsider}/me", headers=access("owner")).status_code == 404
    )
    proposal, body = create_proposal(client, root, access)
    assert client.get(root + "/forecasts", headers=access("reviewer")).json()["items"] == []
    assert (
        client.post(root + "/proposals", json=body, headers=access("operator")).json() == proposal
    )
    modified = body | {"reason": "Different request with same key"}
    assert (
        client.post(root + "/proposals", json=modified, headers=access("operator")).status_code
        == 409
    )
    path = root + "/proposals/" + proposal["proposal_id"] + "/decision"
    decision = {
        "decision": "approve",
        "expected_payload_hash": proposal["payload_hash"],
        "reason": "Reviewed exact inputs and results",
        "idempotency_key": "test-decision",
    }
    assert client.post(path, json=decision, headers=access("operator")).status_code == 403
    assert client.post(path, json=decision, headers=access("operator", mcp=True)).status_code == 401
    wrong = decision | {"expected_payload_hash": "a" * 64}
    assert client.post(path, json=wrong, headers=access("owner")).status_code == 409

    def decide(role):
        return client.post(path, json=decision, headers=access(role))

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(decide, ["reviewer", "owner"]))
    assert sorted(result.status_code for result in results) == [200, 409]
    winner = ["reviewer", "owner"][int(results[1].status_code == 200)]
    assert decide(winner).status_code == 200
    saved = client.get(root + "/forecasts", headers=access("operator")).json()["items"]
    assert len(saved) == 1
    assert saved[0]["preview_hash"] == proposal["preview"]["after"]["preview_hash"]
    events = client.get(root + "/events", headers=access("reviewer")).json()["items"]
    assert [event["type"] for event in events] == [
        "proposal.created",
        "forecast.saved",
        "proposal.executed",
    ]
    audit = client.get(root + "/audit", headers=access("owner")).json()["items"]
    assert {event["payload_hash"] for event in audit} == {proposal["payload_hash"]}


def test_rejection_freeze_and_rls(demo, db):
    client, root, access, _, _, _ = demo
    _, runtime_url = db
    with create_engine(runtime_url).begin() as connection:
        assert query(connection, "SELECT count(*) FROM workspaces").scalar_one() == 0
        assert query(connection, "SELECT count(*) FROM proposals").scalar_one() == 0
    proposal, _ = create_proposal(client, root, access)
    freeze = client.post(
        root + "/admin/freeze", headers=access("owner"), json={"reason": "Contain"}
    )
    assert freeze.status_code == 200, freeze.text
    path = root + "/proposals/" + proposal["proposal_id"] + "/decision"
    body = {
        "decision": "approve",
        "expected_payload_hash": proposal["payload_hash"],
        "reason": "Reviewed",
        "idempotency_key": "freeze-test",
    }
    assert (
        client.post(path, json=body, headers=access("reviewer")).json()["code"]
        == "workspace_frozen"
    )
    result = client.post(path, json=body | {"decision": "reject"}, headers=access("reviewer"))
    assert result.json()["status"] == "rejected", result.text
    assert client.get(root + "/forecasts", headers=access("owner")).json()["items"] == []


def test_mcp_streamable_http_auth_tool_scopes_and_revocation(demo):
    client, root, access, _, _, grant = demo
    accept = {"Accept": "application/json, text/event-stream"}

    def rpc(method, params=None, headers=None):
        body = {"jsonrpc": "2.0", "id": 1, "method": method}
        if params is not None:
            body["params"] = params
        return client.post("/mcp", json=body, headers=accept | (headers or {}))

    assert rpc("tools/list").status_code == 401
    assert rpc("tools/list", headers=access("operator")).status_code == 401
    metadata = client.get("/.well-known/oauth-protected-resource/mcp").json()
    assert metadata["resource"] == API_URL + "/mcp"
    restricted = rpc("tools/list", headers=access("operator", mcp=True, scope="capabilities:read"))
    assert restricted.status_code == 200, restricted.text
    assert [tool["name"] for tool in restricted.json()["result"]["tools"]] == ["get_capabilities"]
    headers = access("operator", mcp=True)
    tools = rpc("tools/list", headers=headers).json()["result"]["tools"]
    assert {tool["name"] for tool in tools} == {
        "get_capabilities",
        "run_forecast",
        "propose_forecast_save",
        "get_proposal_status",
    }
    result = rpc("tools/call", {"name": "run_forecast", "arguments": {"inputs": INPUTS}}, headers)
    mcp_preview = result.json()["result"]["structuredContent"]
    rest = client.post(
        root + "/analytics/forecast/preview", json=INPUTS, headers=access("operator")
    )
    assert rest.json()["preview_hash"] == mcp_preview["preview_hash"]
    params = {
        "name": "propose_forecast_save",
        "arguments": {
            "payload": {"inputs": INPUTS, "expected_preview_hash": mcp_preview["preview_hash"]},
            "reason": "Save SDK preview",
            "idempotency_key": "mcp-create",
        },
    }
    submitted = rpc("tools/call", params, headers).json()["result"]["structuredContent"]
    assert submitted["status"] == "pending"
    assert submitted["origin"] == "mcp"
    confirmation = client.post(
        root + f"/connections/{grant}/revoke",
        headers=access("owner"),
        json={"reason": "Test revoke"},
    )
    assert confirmation.status_code == 200, confirmation.text
    assert rpc("tools/list", headers=headers).status_code == 401
    lookup = client.get(root + "/proposals/" + submitted["proposal_id"], headers=access("reviewer"))
    assert lookup.json()["status"] == "cancelled"
    events = client.get(root + "/events", headers=access("owner")).json()["items"]
    assert sum(event["type"] == "connection.accessed" for event in events) == 1
    assert (
        next(event for event in events if event["type"] == "proposal.created")["proposal_origin"]
        == "mcp"
    )
    assert client.get(root + "/connections", headers=access("owner")).json()["items"][0][
        "last_used_at"
    ]
    reviewed = client.get(root + "/events", headers=access("reviewer")).json()["items"]
    assert not any(event["type"].startswith("connection.") for event in reviewed)


def test_browser_oidc_login_workspace_privacy_and_logout(db, monkeypatch):
    from base64 import urlsafe_b64encode
    from hashlib import sha256
    from secrets import token_urlsafe
    from urllib.parse import parse_qs, urlsplit

    from finruntime.browser_auth import BrowserAuth

    engine, runtime_url = db
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
    jwk.update({"kid": "login-key", "use": "sig", "alg": "RS256"})
    monkeypatch.setattr(jwt.PyJWKClient, "fetch_data", lambda self: {"keys": [jwk]})

    app = create_app(
        Settings(
            database_url=runtime_url,
            public_url=API_URL,
            issuer=ISSUER,
            jwks_url=ISSUER + "/jwks",
            oidc_authorization_url=ISSUER + "/authorize",
            oidc_token_url=ISSUER + "/token",
            oidc_client_secret="fixture-only",
            web_audience=AUDIENCE,
            web_client_id="web",
            enable_signup=True,
        )
    )
    with TestClient(app, base_url=API_URL, follow_redirects=False) as client:
        body = {
            "name": "New synthetic workspace",
            "timezone": "Asia/Kolkata",
            "dataset": "synthetic",
        }
        origin = {"Origin": API_URL}
        assert client.get("/api/v1/auth/session").status_code == 401
        assert client.post("/api/v1/workspaces", headers=origin, json=body).status_code == 401
        start = client.get("/api/v1/auth/login")
        assert start.status_code == 303, start.text
        assert "HttpOnly" in start.headers["set-cookie"] and "Secure" in start.headers["set-cookie"]
        params = parse_qs(urlsplit(start.headers["location"]).query)
        assert params["scope"] == ["openid"] and params["code_challenge_method"] == ["S256"]
        subject = str(uuid4())
        now = int(datetime.now(UTC).timestamp())

        def exchange(self, code, verifier):
            assert code == "test-code"
            challenge = urlsafe_b64encode(sha256(verifier.encode("ascii")).digest()).rstrip(b"=")
            assert challenge.decode("ascii") == params["code_challenge"][0]
            return jwt.encode(
                {
                    "iss": ISSUER,
                    "aud": "web",
                    "sub": subject,
                    "nonce": params["nonce"][0],
                    "iat": now,
                    "exp": now + 1200,
                },
                key,
                algorithm="RS256",
                headers={"kid": "login-key"},
            )

        monkeypatch.setattr(BrowserAuth, "exchange", exchange)
        callback = "/api/v1/auth/callback"
        with TestClient(app, base_url=API_URL, follow_redirects=False) as other:
            assert (
                other.get(
                    callback, params={"state": params["state"][0], "code": "test-code"}
                ).status_code
                == 401
            )
        result = client.get(callback, params={"state": params["state"][0], "code": "test-code"})
        assert result.status_code == 303, result.text
        assert result.headers["location"] == "/onboarding"
        assert (
            client.get(
                callback, params={"state": params["state"][0], "code": "test-code"}
            ).status_code
            == 401
        )
        session = client.get("/api/v1/auth/session")
        assert set(session.json()) == {"user_id", "expires_at"}
        assert session.headers["cache-control"] == "no-store"
        assert client.get("/api/v1/workspaces").json() == {"items": [], "next_cursor": None}
        assert client.post("/api/v1/workspaces", json=body).status_code == 403
        create = client.post("/api/v1/workspaces", headers=origin, json=body)
        assert create.status_code == 201, create.text
        assert client.post("/api/v1/workspaces", headers=origin, json=body).status_code == 409
        assert client.get("/api/v1/workspaces").json()["items"] == [create.json()]
        base = f"/api/v1/workspaces/{create.json()['id']}"
        membership = client.get(base + "/me")
        assert membership.status_code == 200, membership.text
        assert membership.json()["roles"] == ["owner"]
        synthetic = client.get(base + "/overview")
        assert synthetic.status_code == 200, synthetic.text
        assert synthetic.json()["snapshot"]["synthetic"] is True
        assert synthetic.json()["budget_version"] == 1

        reviewer_subject = str(uuid4())
        reviewer_id = uuid4()
        with engine.begin() as connection:
            query(
                connection,
                "INSERT INTO users VALUES (:id,:issuer,:subject,true)",
                id=reviewer_id,
                issuer=ISSUER,
                subject=reviewer_subject,
            )
        endpoint = f"/api/v1/workspaces/{create.json()['id']}/admin/bootstrap-reviewer"
        invalid = client.post(
            endpoint, headers=origin, json={"subject": subject, "reason": "Review"}
        )
        assert invalid.status_code == 422
        peer = {"subject": reviewer_subject, "reason": "Set up independent review"}
        bootstrap = client.post(endpoint, headers=origin, json=peer)
        assert bootstrap.status_code == 201, bootstrap.text
        assert bootstrap.json() == {"user_id": str(reviewer_id), "role": "reviewer"}
        assert client.post(endpoint, headers=origin, json=peer).status_code == 409

        assert (
            client.post("/api/v1/auth/logout", headers={"Origin": "https://else.test"}).status_code
            == 403
        )
        forecast = client.post(base + "/analytics/forecast/preview", headers=origin, json=INPUTS)
        assert forecast.status_code == 200, forecast.text
        proposal = client.post(
            base + "/proposals",
            headers=origin,
            json={
                "kind": "forecast.save",
                "reason": "Save the private manual preview",
                "idempotency_key": "session-preview-test",
                "payload": {
                    "inputs": INPUTS,
                    "expected_preview_hash": forecast.json()["preview_hash"],
                },
            },
        )
        assert proposal.status_code == 201, proposal.text
        proposal = proposal.json()
        assert proposal["required_approval"] == "self_confirm"
        assert proposal["eligible_actions"] == ["approve", "reject"]
        assert client.get(base + "/forecasts").json()["items"] == []
        alternate_session = token_urlsafe(32)
        with engine.begin() as connection:
            query(
                connection,
                """
                INSERT INTO browser_sessions VALUES (:hash,:user,now()+interval '10 minutes')
            """,
                hash=sha256(alternate_session.encode()).hexdigest(),
                user=session.json()["user_id"],
            )
        proposal_path = base + "/proposals/" + proposal["proposal_id"]
        decision = {
            "decision": "approve",
            "expected_payload_hash": proposal["payload_hash"],
            "reason": "Confirmed my exact draft",
            "idempotency_key": "same-session-decision",
        }
        alternate_headers = origin | {"Cookie": "__Host-finruntime=" + alternate_session}
        assert client.get(proposal_path, headers=alternate_headers).json()["eligible_actions"] == []
        assert (
            client.post(
                proposal_path + "/decision", headers=alternate_headers, json=decision
            ).status_code
            == 403
        )
        wrong_hash = decision | {"expected_payload_hash": "0" * 64}
        assert (
            client.post(proposal_path + "/decision", headers=origin, json=wrong_hash).status_code
            == 409
        )
        confirmation = client.post(proposal_path + "/decision", headers=origin, json=decision)
        assert confirmation.status_code == 200, confirmation.text
        assert confirmation.json()["status"] == "executed"
        result = confirmation.json()["result"]
        assert result["type"] == "forecast"
        reloaded_proposal = client.get(proposal_path)
        assert reloaded_proposal.status_code == 200, reloaded_proposal.text
        assert reloaded_proposal.json()["result"] == result
        saved_forecast = client.get(base + "/forecasts/" + result["id"])
        assert saved_forecast.status_code == 200, saved_forecast.text
        assert saved_forecast.json()["preview_hash"] == forecast.json()["preview_hash"]
        assert (
            client.post(proposal_path + "/decision", headers=origin, json=decision).json()
            == confirmation.json()
        )
        assert len(client.get(base + "/forecasts").json()["items"]) == 1
        session_token = client.cookies.get("__Host-finruntime")
        assert client.post("/api/v1/auth/logout", headers=origin).status_code == 204
        client.cookies.set("__Host-finruntime", session_token)
        assert client.get("/api/v1/auth/session").status_code == 401


def test_module_record_and_policy_workflow(demo, db):
    client, root, access, _, outsider, grant = demo
    owner, reviewer, operator = (access(role) for role in ("owner", "reviewer", "operator"))
    config = {
        "format_version": 1,
        "module_key": "vendor_requests",
        "label": "Vendor requests",
        "fields": [
            {"key": "title", "type": "text", "required": True},
            {"key": "amount", "type": "money", "currency": "INR", "required": True, "min": "0"},
        ],
        "rules": [
            {
                "key": "threshold",
                "when": {"field": "amount", "op": "gt", "value": "10000"},
                "action": {"type": "require_review", "role": "approver"},
            }
        ],
    }

    def propose(kind, payload, headers, target=None, version=None, *, code=201):
        body = {
            "kind": kind,
            "payload": payload,
            "reason": "Test this synthetic change",
            "idempotency_key": str(uuid4()),
        }
        if target:
            body.update(target_id=target, expected_target_version=version)
        response = client.post(root + "/proposals", json=body, headers=headers)
        assert response.status_code == code, response.text
        return response.json()

    def approve(proposal, code=200):
        body = {
            "decision": "approve",
            "expected_payload_hash": proposal["payload_hash"],
            "reason": "Reviewed exact data",
            "idempotency_key": str(uuid4()),
        }
        response = client.post(
            root + f"/proposals/{proposal['proposal_id']}/decision", json=body, headers=reviewer
        )
        assert response.status_code == code, response.text
        return response.json()

    propose("module.create", {"config": config}, operator, code=403)
    assert client.post(root + "/models/validate", json=config, headers=owner).status_code == 200
    new_module = propose("module.create", {"config": config}, owner)
    assert client.get(root + "/modules", headers=operator).json()["items"] == []
    module_id = approve(new_module)["result"]["id"]
    assert client.get(root + f"/modules/{module_id}", headers=operator).json()["version"] == 1
    bad_input = {"module_id": module_id, "values": {"title": "Bookkeeping", "amount": True}}
    propose("record.create", bad_input, operator, code=422)
    record_payload = {"module_id": module_id, "values": {"title": "Bookkeeping", "amount": "12000"}}
    record_id = approve(propose("record.create", record_payload, operator))["result"]["id"]
    next_draft = propose(
        "record.update",
        {"module_id": module_id, "values": {"title": "Updated"}},
        operator,
        record_id,
        1,
    )
    approved = approve(propose("record.transition", {"action": "submit"}, operator, record_id, 1))
    assert approved["result"]["version"] == 2
    assert approve(next_draft, 409)["code"] == "proposal_stale"
    record = client.get(root + f"/records/{record_id}", headers=operator).json()
    assert record["state"] == "pending_review"
    assert record["evaluation"]["policy_revision"] == 1
    assert record["evaluation"]["requires_review"]
    threshold = propose(
        "policy.update", {"threshold": "15000.00", "currency": "INR"}, owner, module_id, 1
    )
    approve(threshold)
    assert (
        client.get(root + "/policies", headers=operator).json()["items"][0]["threshold"]
        == "15000.00"
    )
    assert (
        client.get(root + f"/records/{record_id}", headers=operator).json()["evaluation"][
            "policy_revision"
        ]
        == 1
    )
    new_record = approve(propose("record.create", record_payload, operator))["result"]["id"]
    approve(propose("record.transition", {"action": "submit"}, operator, new_record, 1))
    assert (
        client.get(root + f"/records/{new_record}", headers=operator).json()["state"] == "approved"
    )
    assert (
        client.get(f"/api/v1/workspaces/{outsider}/records/{record_id}", headers=owner).status_code
        == 404
    )

    engine, _ = db
    scopes = ["capabilities:read", "module:propose", "record:propose"]
    owner_id = client.get(root + "/me", headers=owner).json()["user_id"]
    with engine.begin() as connection:
        query(
            connection,
            "UPDATE connections SET user_id = :owner, scopes = :scopes WHERE id = :grant",
            owner=owner_id,
            scopes=scopes,
            grant=grant,
        )
    accept = {"Accept": "application/json, text/event-stream"}
    mcp = access("owner", mcp=True, scope=" ".join(scopes)) | accept
    tools = client.post(
        "/mcp", headers=mcp, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
    ).json()["result"]["tools"]
    assert {tool["name"] for tool in tools} >= {
        "propose_module_update",
        "propose_record_submission",
    }

    def assistant_proposal(name, arguments, *, scoped=True):
        response = client.post(
            "/mcp",
            headers=mcp
            if scoped
            else access("owner", mcp=True, scope="capabilities:read") | accept,
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": name,
                    "arguments": arguments
                    | {"reason": "Prepare a workspace change", "idempotency_key": name},
                },
            },
        )
        assert response.status_code == 200, response.text
        result = response.json()["result"]
        if not scoped:
            assert result["isError"]
            assert "permission_denied" in result["content"][0]["text"]
            return
        proposal = result["structuredContent"]
        assert proposal["status"] == "pending"
        assert proposal["origin"] == "mcp"
        assert proposal["required_approval"] == "independent"
        assert proposal["result"] is None
        return proposal

    module_path = root + f"/modules/{module_id}"
    live_module = client.get(module_path, headers=owner).json()
    edit = {
        "module_id": module_id,
        "expected_target_version": live_module["version"],
        "config": live_module["config"] | {"label": "Vendor purchases"},
    }
    assistant_proposal("propose_module_update", edit, scoped=False)
    update = assistant_proposal("propose_module_update", edit)
    assert client.get(module_path, headers=owner).json() == live_module
    approve(update)
    assert client.get(module_path, headers=owner).json()["config"]["label"] == "Vendor purchases"

    high_value_record = record_payload | {"values": record_payload["values"] | {"amount": "16000"}}
    draft_id = approve(propose("record.create", high_value_record, operator))["result"]["id"]
    submission = assistant_proposal(
        "propose_record_submission", {"record_id": draft_id, "expected_target_version": 1}
    )
    draft_path = root + f"/records/{draft_id}"
    assert client.get(draft_path, headers=owner).json()["state"] == "draft"
    approve(submission)
    assert client.get(draft_path, headers=owner).json()["state"] == "pending_review"


def test_approved_budget_variance_and_snapshot_forecast(demo, db):
    from finruntime.financial import seed_synthetic

    client, root, access, workspace_id, outsider, _ = demo
    engine, _ = db
    with engine.begin() as connection:
        seed_synthetic(connection, workspace_id)
    owner, reviewer = access("owner"), access("reviewer")
    overview = client.get(root + "/overview", headers=owner)
    assert overview.status_code == 200, overview.text
    assert overview.json()["snapshot"]["synthetic"]
    snapshot = overview.json()["snapshot"]
    assert overview.json()["mtd_outflow"] == "265000.00"
    rows = client.get(root + "/actuals?limit=2", headers=owner).json()
    assert len(rows["items"]) == 2 and rows["next_cursor"]
    assert all(row["snapshot_id"] == snapshot["id"] for row in rows["items"])
    active = client.get(root + "/budgets", headers=owner).json()
    variance = client.get(root + "/budgets/variance?period=2026-06-01", headers=owner)
    assert variance.status_code == 200, variance.text
    expenses = next(row for row in variance.json()["rows"] if row["kind"] == "outflow")
    assert expenses["variance_amount"] == "25000.00" and expenses["favorable"] is False
    body = {
        "kind": "budget.update",
        "target_id": active["id"],
        "expected_target_version": active["version"],
        "payload": {
            "name": "June budget",
            "currency": "INR",
            "lines": [
                {
                    "period": "2026-06-01",
                    "category_key": "operations",
                    "kind": "outflow",
                    "amount": "0",
                }
            ],
        },
        "reason": "Test a zero allocation",
        "idempotency_key": "budget-change",
    }
    proposal = client.post(root + "/proposals", headers=owner, json=body)
    assert proposal.status_code == 201, proposal.text
    proposal = proposal.json()
    assert client.get(root + "/budgets", headers=owner).json()["version"] == 1
    result = client.post(
        root + f"/proposals/{proposal['proposal_id']}/decision",
        headers=reviewer,
        json={
            "decision": "approve",
            "expected_payload_hash": proposal["payload_hash"],
            "reason": "Reviewed",
            "idempotency_key": "budget-decision",
        },
    )
    assert result.status_code == 200, result.text
    assert result.json()["result"]["type"] == "budget"
    assert client.get(root + "/budgets", headers=owner).json()["version"] == 2
    variance = client.get(root + "/budgets/variance?period=2026-06-01", headers=owner).json()
    assert all(row["variance_pct"] is None for row in variance["rows"])
    forecast_body = INPUTS | {"source_snapshot_id": snapshot["id"]}
    projection = client.post(
        root + "/analytics/forecast/preview", headers=owner, json=forecast_body
    )
    assert projection.status_code == 200, projection.text
    assert projection.json()["source_hash"] == snapshot["snapshot_hash"]
    cross_tenant = client.post(
        f"/api/v1/workspaces/{outsider}/analytics/forecast/preview",
        headers=owner,
        json=forecast_body,
    )
    assert cross_tenant.status_code == 404


def test_governance_grants_cancellation_and_reviewed_unfreeze(demo):
    client, root, access, workspace_id, _, _ = demo
    owner, reviewer, operator = (access(role) for role in ("owner", "reviewer", "operator"))
    grant_body = {
        "client_id": "registered-connector",
        "client_label": "Test consent",
        "scopes": ["capabilities:read", "financial:read"],
        "confirmed": True,
    }
    assert client.post(root + "/connections", headers=operator, json=grant_body).status_code == 403
    assert (
        client.post(
            root + "/connections", headers=owner, json=grant_body | {"client_id": "not-registered"}
        ).status_code
        == 422
    )
    connection = client.post(root + "/connections", headers=owner, json=grant_body)
    assert connection.status_code == 201, connection.text
    grant_id = connection.json()["id"]
    signed = access(
        "owner",
        mcp=True,
        client_id="registered-connector",
        finruntime_connection_id=grant_id,
        scope="capabilities:read analytics:read financial:read",
    )
    rpc = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
    scoped = client.post(
        "/mcp", json=rpc, headers=signed | {"Accept": "application/json, text/event-stream"}
    )
    assert scoped.status_code == 200, scoped.text
    assert {tool["name"] for tool in scoped.json()["result"]["tools"]} == {
        "get_capabilities",
        "get_financial_summary",
        "analyze_budget_variance",
    }

    proposal, _ = create_proposal(client, root, access)
    url = root + f"/proposals/{proposal['proposal_id']}/cancel"
    assert client.post(url, headers=reviewer, json={"reason": "Cancel"}).status_code == 404
    cancelled = client.post(url, headers=operator, json={"reason": "Cancel"})
    assert cancelled.json()["status"] == "cancelled"
    freeze = client.post(root + "/admin/freeze", headers=owner, json={"reason": "Containment"})
    assert freeze.status_code == 200, freeze.text
    proposal = client.post(
        root + "/proposals",
        headers=owner,
        json={
            "kind": "workspace.unfreeze",
            "target_id": str(workspace_id),
            "expected_target_version": freeze.json()["security_version"],
            "payload": {"action": "unfreeze"},
            "reason": "Resolved incident",
            "idempotency_key": "unfreeze-test",
        },
    )
    assert proposal.status_code == 201, proposal.text
    proposal = proposal.json()
    path = root + f"/proposals/{proposal['proposal_id']}/decision"
    body = {
        "decision": "approve",
        "expected_payload_hash": proposal["payload_hash"],
        "reason": "Reviewed resolution",
        "idempotency_key": "approve-unfreeze",
    }
    assert client.post(path, headers=owner, json=body).status_code == 403
    resumed = client.post(path, headers=reviewer, json=body)
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["result"]["type"] == "workspace"
    assert not client.get(root + "/settings", headers=owner).json()["workspace"]["mutation_frozen"]


def test_publish_synthetic_actuals_via_proposal(demo):
    client, root, access, _, _, _ = demo
    owner, reviewer = access("owner"), access("reviewer")
    payload = {
        "as_of": "2027-01-31",
        "opening_cash": "5000.00",
        "synthetic": True,
        "currency": "INR",
        "lines": [
            {"period": "2027-01-01", "category_key": "sales", "kind": "inflow", "amount": "500"}
        ],
    }
    proposal = client.post(
        root + "/proposals",
        headers=owner,
        json={
            "kind": "actuals.replace",
            "payload": payload,
            "reason": "Initialize synthetic actuals",
            "idempotency_key": "manual-actuals",
        },
    )
    assert proposal.status_code == 201, proposal.text
    assert client.get(root + "/actuals", headers=owner).json()["items"] == []
    proposal = proposal.json()
    decision = client.post(
        root + f"/proposals/{proposal['proposal_id']}/decision",
        headers=reviewer,
        json={
            "decision": "approve",
            "expected_payload_hash": proposal["payload_hash"],
            "reason": "Reviewed",
            "idempotency_key": "approve-actuals",
        },
    )
    assert decision.status_code == 200, decision.text
    actual = client.get(root + "/actuals", headers=owner).json()["items"][0]
    assert actual["amount"] == "500.00"
    assert actual["snapshot_id"] == decision.json()["result"]["id"]
