"""Versioned modules and proposal-gated records and policies."""

from alembic import op

revision = "0003_modules"
down_revision = "0002_browser_identity"
branch_labels = None
depends_on = None

KINDS = "'forecast.save','module.create','record.create','record.update','record.transition','policy.update'"

TABLES = {
    "modules": """
        workspace_id uuid NOT NULL REFERENCES workspaces(id), id uuid NOT NULL,
        key text NOT NULL, version integer NOT NULL DEFAULT 1,
        PRIMARY KEY (workspace_id,id), UNIQUE (workspace_id,key)
    """,
    "module_revisions": """
        workspace_id uuid NOT NULL, module_id uuid NOT NULL, version integer NOT NULL,
        config jsonb NOT NULL, proposal_id uuid NOT NULL,
        PRIMARY KEY (workspace_id,module_id,version),
        FOREIGN KEY (workspace_id,module_id) REFERENCES modules(workspace_id,id),
        FOREIGN KEY (workspace_id,proposal_id) REFERENCES proposals(workspace_id,id)
    """,
    "records": """
        workspace_id uuid NOT NULL, id uuid NOT NULL, module_id uuid NOT NULL,
        schema_revision integer NOT NULL, state text NOT NULL
          CHECK (state IN ('draft','pending_review','approved','rejected')),
        values jsonb NOT NULL, evaluation jsonb, version integer NOT NULL DEFAULT 1,
        PRIMARY KEY (workspace_id,id),
        FOREIGN KEY (workspace_id,module_id,schema_revision)
          REFERENCES module_revisions(workspace_id,module_id,version)
    """,
    "record_transitions": """
        workspace_id uuid NOT NULL, record_id uuid NOT NULL, record_version integer NOT NULL,
        from_state text NOT NULL, to_state text NOT NULL, evaluation jsonb, proposal_id uuid NOT NULL,
        PRIMARY KEY (workspace_id,record_id,record_version),
        FOREIGN KEY (workspace_id,record_id) REFERENCES records(workspace_id,id),
        FOREIGN KEY (workspace_id,proposal_id) REFERENCES proposals(workspace_id,id)
    """,
}


def upgrade():
    op.execute("ALTER TABLE proposals DROP CONSTRAINT proposals_kind_check")
    op.execute(
        f"ALTER TABLE proposals ADD CONSTRAINT proposals_kind_check CHECK (kind IN ({KINDS}))"
    )
    op.execute("ALTER TABLE proposals ADD COLUMN target_id uuid, ADD COLUMN target_version integer")
    op.execute("""
        ALTER TABLE executions ALTER COLUMN forecast_id DROP NOT NULL,
        ADD COLUMN module_id uuid, ADD COLUMN record_id uuid, ADD COLUMN resource_version integer
        NOT NULL DEFAULT 1,
        ADD CONSTRAINT one_resource CHECK (num_nonnulls(forecast_id,module_id,record_id) = 1)
    """)
    for table, fields in TABLES.items():
        op.execute(f"CREATE TABLE {table} ({fields})")
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"""
            CREATE POLICY tenant_scope ON {table} USING (
                workspace_id = nullif(current_setting('finruntime.workspace_id',true),'')::uuid
            )
        """)
    op.execute("""
        ALTER TABLE executions
        ADD FOREIGN KEY (workspace_id,module_id) REFERENCES modules(workspace_id,id),
        ADD FOREIGN KEY (workspace_id,record_id) REFERENCES records(workspace_id,id)
    """)
    op.execute("CREATE INDEX records_module ON records (workspace_id,module_id,id DESC)")


def downgrade():
    raise RuntimeError("Use a forward migration to preserve approved business history")
