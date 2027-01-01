"""Tenant boundaries, scoped connections, forecast proposals and committed events."""

from alembic import op

revision = "0001_forecast_approval"
down_revision = None
branch_labels = None
depends_on = None

TABLES = {
    "organizations": """
        id uuid PRIMARY KEY,
        name text NOT NULL CHECK (length(name) > 0)
    """,
    "users": """
        id uuid PRIMARY KEY,
        idp_issuer text NOT NULL,
        idp_subject text NOT NULL,
        active boolean NOT NULL DEFAULT true,
        UNIQUE (idp_issuer, idp_subject)
    """,
    "workspaces": """
        id uuid PRIMARY KEY,
        organization_id uuid NOT NULL REFERENCES organizations(id),
        name text NOT NULL,
        currency text NOT NULL CHECK (currency = 'INR'),
        timezone text NOT NULL,
        active boolean NOT NULL DEFAULT true,
        mutation_frozen boolean NOT NULL DEFAULT false,
        event_sequence bigint NOT NULL DEFAULT 0
    """,
    "memberships": """
        workspace_id uuid NOT NULL REFERENCES workspaces(id),
        user_id uuid NOT NULL REFERENCES users(id),
        role_key text NOT NULL CHECK (
            role_key IN ('owner','finance_admin','designer','operator','reviewer','auditor')
        ),
        active boolean NOT NULL DEFAULT true,
        PRIMARY KEY (workspace_id, user_id, role_key)
    """,
    "connections": """
        id uuid PRIMARY KEY,
        workspace_id uuid NOT NULL REFERENCES workspaces(id),
        user_id uuid NOT NULL REFERENCES users(id),
        client_label text NOT NULL,
        oauth_client_id text NOT NULL,
        scopes text[] NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
        revoked_at timestamptz,
        UNIQUE (workspace_id, id),
        UNIQUE (workspace_id, id, user_id)
    """,
    "proposals": """
        id uuid PRIMARY KEY,
        workspace_id uuid NOT NULL REFERENCES workspaces(id),
        author_id uuid NOT NULL REFERENCES users(id),
        connection_id uuid,
        origin text NOT NULL CHECK (origin IN ('manual','mcp')),
        kind text NOT NULL CHECK (kind = 'forecast.save'),
        payload jsonb NOT NULL,
        payload_hash char(64) NOT NULL,
        preview jsonb NOT NULL,
        reason text NOT NULL,
        review_policy_revision integer NOT NULL,
        status text NOT NULL CHECK (status IN (
            'pending','executed','rejected','expired','stale','cancelled'
        )),
        version bigint NOT NULL DEFAULT 1,
        created_at timestamptz NOT NULL,
        expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
        UNIQUE (workspace_id, id),
        CHECK ((origin = 'mcp') = (connection_id IS NOT NULL)),
        FOREIGN KEY (workspace_id, connection_id, author_id)
            REFERENCES connections(workspace_id, id, user_id)
    """,
    "proposal_decisions": """
        workspace_id uuid NOT NULL,
        proposal_id uuid NOT NULL,
        reviewer_id uuid NOT NULL REFERENCES users(id),
        decision text NOT NULL CHECK (decision IN ('approve','reject')),
        reason text NOT NULL,
        payload_hash char(64) NOT NULL,
        decided_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (workspace_id, proposal_id),
        FOREIGN KEY (workspace_id, proposal_id) REFERENCES proposals(workspace_id, id)
    """,
    "forecast_runs": """
        id uuid PRIMARY KEY,
        workspace_id uuid NOT NULL,
        proposal_id uuid NOT NULL,
        preview jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (workspace_id, id),
        UNIQUE (workspace_id, proposal_id),
        FOREIGN KEY (workspace_id, proposal_id) REFERENCES proposals(workspace_id, id)
    """,
    "executions": """
        workspace_id uuid NOT NULL,
        proposal_id uuid NOT NULL,
        forecast_id uuid NOT NULL,
        payload_hash char(64) NOT NULL,
        committed_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (workspace_id, proposal_id),
        FOREIGN KEY (workspace_id, proposal_id)
            REFERENCES proposal_decisions(workspace_id, proposal_id),
        FOREIGN KEY (workspace_id, forecast_id) REFERENCES forecast_runs(workspace_id, id)
    """,
    "idempotency_keys": """
        workspace_id uuid NOT NULL REFERENCES workspaces(id),
        principal_key text NOT NULL,
        operation text NOT NULL,
        key text NOT NULL,
        request_hash char(64) NOT NULL,
        response jsonb NOT NULL,
        expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
        PRIMARY KEY (workspace_id, principal_key, operation, key)
    """,
    "audit_events": """
        id uuid PRIMARY KEY,
        workspace_id uuid NOT NULL REFERENCES workspaces(id),
        actor_id uuid NOT NULL REFERENCES users(id),
        connection_id uuid,
        action text NOT NULL,
        resource_id uuid NOT NULL,
        proposal_id uuid,
        payload_hash char(64),
        revision_before bigint,
        revision_after bigint NOT NULL,
        correlation_id uuid NOT NULL,
        reason_hash char(64),
        created_at timestamptz NOT NULL DEFAULT now(),
        FOREIGN KEY (workspace_id, proposal_id) REFERENCES proposals(workspace_id, id),
        FOREIGN KEY (workspace_id, connection_id) REFERENCES connections(workspace_id, id)
    """,
    "workspace_events": """
        workspace_id uuid NOT NULL REFERENCES workspaces(id),
        sequence bigint NOT NULL,
        event_id uuid NOT NULL UNIQUE,
        type text NOT NULL,
        resource_id uuid NOT NULL,
        resource_version bigint NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (workspace_id, sequence)
    """,
}


def upgrade():
    for table, fields in TABLES.items():
        op.execute(f"CREATE TABLE {table} ({fields})")
        if table not in {"organizations", "users"}:
            column = "id" if table == "workspaces" else "workspace_id"
            op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
            op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
            op.execute(
                f"CREATE POLICY tenant_scope ON {table} USING "
                f"({column} = nullif(current_setting('finruntime.workspace_id', true), '')::uuid)"
            )
    op.execute("CREATE INDEX proposal_inbox ON proposals (workspace_id, status, id DESC)")
    op.execute("CREATE INDEX proposal_author ON proposals (workspace_id, author_id, id DESC)")
    op.execute("CREATE INDEX forecast_list ON forecast_runs (workspace_id, id DESC)")
    op.execute("CREATE INDEX audit_list ON audit_events (workspace_id, id DESC)")
    op.execute(
        "CREATE INDEX connection_proposals ON proposals (workspace_id, connection_id, status)"
    )


def downgrade():
    for table in reversed(TABLES):
        op.execute(f"DROP TABLE {table}")
