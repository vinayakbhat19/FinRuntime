"""Reviewed unfreeze and security revision history."""

from alembic import op

revision = "0005_governance"
down_revision = "0004_financial_snapshots"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE workspaces ADD COLUMN security_version integer NOT NULL DEFAULT 1")
    op.execute("ALTER TABLE proposals DROP CONSTRAINT proposals_kind_check")
    op.execute("""
        ALTER TABLE proposals ADD CONSTRAINT proposals_kind_check CHECK (kind IN (
            'forecast.save','module.create','record.create','record.update','record.transition',
            'policy.update','budget.update','workspace.unfreeze'
        ))
    """)
    op.execute("""
        ALTER TABLE executions DROP CONSTRAINT one_resource,
        ADD COLUMN workspace_ref uuid REFERENCES workspaces(id),
        ADD CONSTRAINT workspace_resource_tenant CHECK (workspace_ref = workspace_id),
        ADD CONSTRAINT one_resource CHECK (
           num_nonnulls(forecast_id,module_id,record_id,budget_id,workspace_ref)=1
        )
    """)


def downgrade():
    raise RuntimeError("Use a forward migration to preserve governance decisions")
