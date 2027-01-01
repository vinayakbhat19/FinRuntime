"""Approved financial datasets, budget revisions, and snapshot-backed forecasts."""

from alembic import op

revision = "0004_financial_snapshots"
down_revision = "0003_modules"
branch_labels = None
depends_on = None

TABLES = {
    "actual_sets": """
        workspace_id uuid NOT NULL REFERENCES workspaces(id), id uuid NOT NULL,
        version integer NOT NULL, snapshot_hash char(64) NOT NULL, as_of date NOT NULL,
        synthetic boolean NOT NULL, opening_cash numeric(20,2) NOT NULL,
        PRIMARY KEY (workspace_id,id), UNIQUE (workspace_id,version)
    """,
    "actual_rows": """
        workspace_id uuid NOT NULL, id uuid NOT NULL, snapshot_id uuid NOT NULL,
        period date NOT NULL CHECK (EXTRACT(DAY FROM period)=1),
        category_key text NOT NULL, kind text NOT NULL CHECK (kind IN ('inflow','outflow')),
        amount numeric(20,2) NOT NULL CHECK (amount>=0),
        PRIMARY KEY (workspace_id,id), UNIQUE (workspace_id,snapshot_id,period,category_key,kind),
        FOREIGN KEY (workspace_id,snapshot_id) REFERENCES actual_sets(workspace_id,id)
    """,
    "budget_versions": """
        workspace_id uuid NOT NULL REFERENCES workspaces(id), id uuid NOT NULL,
        version integer NOT NULL, name text NOT NULL, lines jsonb NOT NULL, proposal_id uuid,
        PRIMARY KEY (workspace_id,id), UNIQUE (workspace_id,version),
        FOREIGN KEY (workspace_id,proposal_id) REFERENCES proposals(workspace_id,id)
    """,
    "financial_heads": """
        workspace_id uuid PRIMARY KEY REFERENCES workspaces(id), actual_set_id uuid, budget_id uuid,
        FOREIGN KEY (workspace_id,actual_set_id) REFERENCES actual_sets(workspace_id,id),
        FOREIGN KEY (workspace_id,budget_id) REFERENCES budget_versions(workspace_id,id)
    """,
}


def upgrade():
    for table, fields in TABLES.items():
        op.execute(f"CREATE TABLE {table} ({fields})")
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"""
            CREATE POLICY tenant_scope ON {table} USING (
                workspace_id = nullif(current_setting('finruntime.workspace_id',true),'')::uuid
            )
        """)
    op.execute("ALTER TABLE proposals DROP CONSTRAINT proposals_kind_check")
    op.execute("""
        ALTER TABLE proposals ADD CONSTRAINT proposals_kind_check CHECK (kind IN (
            'forecast.save','module.create','record.create','record.update','record.transition',
            'policy.update','budget.update'
        ))
    """)
    op.execute("""
        ALTER TABLE executions DROP CONSTRAINT one_resource, ADD COLUMN budget_id uuid,
        ADD FOREIGN KEY (workspace_id,budget_id) REFERENCES budget_versions(workspace_id,id),
        ADD CONSTRAINT one_resource CHECK (num_nonnulls(forecast_id,module_id,record_id,budget_id)=1)
    """)
    op.execute("""
        ALTER TABLE forecast_runs ADD COLUMN actual_set_id uuid,
        ADD FOREIGN KEY (workspace_id,actual_set_id) REFERENCES actual_sets(workspace_id,id)
    """)


def downgrade():
    raise RuntimeError("Use a forward migration to preserve approved financial history")
