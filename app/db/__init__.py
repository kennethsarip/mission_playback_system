"""Database access shared by the API and the worker: one engine per process, configured from env."""

import os

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session, sessionmaker


def database_url() -> str:
    """SQLAlchemy URL from `DATABASE_URL`. No default: a missing DB is a config error."""
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL is not set (see .env.example)")
    return url


def make_engine(url: str | None = None) -> Engine:
    # pool_pre_ping drops connections that died while idle (e.g. after a Postgres restart).
    # connect_timeout keeps /healthz and worker start-up from hanging when the DB is unreachable.
    return create_engine(
        url or database_url(),
        pool_pre_ping=True,
        connect_args={"connect_timeout": 5},
    )


def make_session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(engine, expire_on_commit=False)
