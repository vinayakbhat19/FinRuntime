"""Proposal-gated approved actuals and module definition changes."""

from alembic import op

revision = "0006_dataset_publication"
down_revision = "0005_governance"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE proposals DROP CONSTRAINT proposals_kind_check")
    op.execute("""
        ALTER TABLE proposals ADD CONSTRAINT proposals_kind_check CHECK (kind IN (
            'forecast.save','module.create','module.update','record.create','record.update','record.transition',
            'policy.update','budget.update','actuals.replace','workspace.unfreeze'
        ))
    """)
    op.execute("""
        ALTER TABLE actual_sets ADD COLUMN proposal_id uuid,
        ADD FOREIGN KEY (workspace_id,proposal_id) REFERENCES proposals(workspace_id,id)
    """)
    op.execute("""
        ALTER TABLE executions DROP CONSTRAINT one_resource, ADD COLUMN actual_set_id uuid,
        ADD FOREIGN KEY (workspace_id,actual_set_id) REFERENCES actual_sets(workspace_id,id),
        ADD CONSTRAINT one_resource CHECK (
          num_nonnulls(forecast_id,module_id,record_id,budget_id,workspace_ref,actual_set_id)=1
        )
    """)


def downgrade():
    raise RuntimeError("Use a forward migration to preserve approved datasets")
