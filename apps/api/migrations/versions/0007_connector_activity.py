"""Track recent authorized connector access for workspace updates."""

from alembic import op

revision = "0007_connector_activity"
down_revision = "0006_dataset_publication"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE connections ADD COLUMN last_used_at timestamptz")


def downgrade():
    op.execute("ALTER TABLE connections DROP COLUMN last_used_at")
