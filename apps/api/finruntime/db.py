from contextlib import contextmanager
from uuid import UUID

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection

from .errors import Problem


def query(db: Connection, sql: str, **params):
    return db.execute(text(sql), params)


class Database:
    def __init__(self, url: str | None):
        if url and not url.startswith("postgresql+psycopg://"):
            raise ValueError("Use a postgresql+psycopg database URL")
        self.engine = (
            create_engine(
                url,
                pool_pre_ping=True,
                hide_parameters=True,
                connect_args={
                    "connect_timeout": 5,
                    "options": "-c statement_timeout=5000 -c lock_timeout=3000",
                },
            )
            if url
            else None
        )

    def ready(self) -> bool:
        if not self.engine:
            return False
        with self.engine.connect() as db:
            return bool(
                query(
                    db,
                    """
                SELECT EXISTS (
                    SELECT 1 FROM alembic_version WHERE version_num = '0008_session_confirmation'
                ) AND EXISTS (
                    SELECT 1 FROM pg_roles
                    WHERE rolname = current_user AND NOT (rolsuper OR rolbypassrls)
                ) AND NOT EXISTS (
                    SELECT 1 FROM pg_tables WHERE schemaname = 'public'
                    AND tablename = 'proposals' AND pg_has_role(tableowner, 'USAGE')
                )
            """,
                ).scalar_one()
            )

    @contextmanager
    def transaction(self):
        if not self.engine:
            raise Problem(503, "database_unavailable", "Database is unavailable")
        with self.engine.begin() as db:
            yield db

    @contextmanager
    def tenant(self, workspace_id: UUID):
        with self.transaction() as db:
            set_context(db, "workspace_id", str(workspace_id))
            yield db


def set_context(db: Connection, key: str, value: str):
    query(db, "SELECT set_config(:key, :value, true)", key="finruntime." + key, value=value)
