"""Alembic environment: migrations run online against DATABASE_URL (or a connection handed in by
the caller via `config.attributes["connection"]`, which the tests use)."""

from alembic import context

from db import make_engine
from db.models import Base

target_metadata = Base.metadata


def run_migrations(connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata, compare_type=True)
    with context.begin_transaction():
        context.run_migrations()


connection = context.config.attributes.get("connection")
if connection is not None:
    run_migrations(connection)
else:
    engine = make_engine()
    try:
        with engine.connect() as conn:
            run_migrations(conn)
    finally:
        engine.dispose()
