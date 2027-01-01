"""Single-use OIDC requests, browser sessions and tenant directory."""

from alembic import op

revision = "0002_browser_identity"
down_revision = "0001_forecast_approval"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        CREATE TABLE oidc_requests (
            state_hash char(64) PRIMARY KEY,
            browser_hash char(64) NOT NULL,
            verifier text NOT NULL,
            nonce text NOT NULL,
            expires_at timestamptz NOT NULL
        )
    """)
    op.execute("""
        CREATE TABLE browser_sessions (
            token_hash char(64) PRIMARY KEY,
            user_id uuid NOT NULL REFERENCES users(id),
            expires_at timestamptz NOT NULL
        )
    """)
    for table, column, setting in (
        ("oidc_requests", "state_hash", "oidc_state"),
        ("browser_sessions", "token_hash", "session_hash"),
    ):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY request_scope ON {table} USING "
            f"({column} = current_setting('finruntime.{setting}', true))"
        )
        op.execute(f"CREATE INDEX {table}_expiry ON {table} (expires_at)")
    op.execute("""
        CREATE POLICY own_memberships ON memberships FOR SELECT USING (
          active AND user_id = nullif(current_setting('finruntime.user_id', true), '')::uuid
        )
    """)
    op.execute("""
        CREATE POLICY own_workspaces ON workspaces FOR SELECT USING (
          active AND EXISTS (
              SELECT 1 FROM memberships m WHERE m.workspace_id = workspaces.id AND m.active
              AND m.user_id = nullif(current_setting('finruntime.user_id', true), '')::uuid
          )
        )
    """)


def downgrade():
    op.execute("DROP POLICY own_workspaces ON workspaces")
    op.execute("DROP POLICY own_memberships ON memberships")
    op.execute("DROP TABLE browser_sessions")
    op.execute("DROP TABLE oidc_requests")
