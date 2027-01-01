"""Bind low-risk manual confirmations to their originating browser session."""

from alembic import op

revision = "0008_session_confirmation"
down_revision = "0007_connector_activity"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        ALTER TABLE proposals ADD COLUMN confirm_session_hash char(64),
        ADD CONSTRAINT manual_session_confirmation CHECK (
            confirm_session_hash IS NULL OR
            (origin = 'manual' AND kind IN ('forecast.save', 'record.create'))
        )
    """)


def downgrade():
    raise RuntimeError("Use a forward migration to preserve confirmation boundaries")
