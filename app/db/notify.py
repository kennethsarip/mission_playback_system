"""Postgres LISTEN/NOTIFY channel per run: the worker announces new frames and status changes,
and SSE streams (api/stream.py) wake up and read them from the frames table."""

import uuid

from sqlalchemy import Connection, Engine, func, select
from sqlalchemy.orm import Session

# Announces that a run was queued, so idle workers claim it at once instead of on their next poll.
RUNS_QUEUED = "runs_queued"


def listen_url(engine: Engine) -> str:
    """A plain psycopg URL for a dedicated LISTEN connection to `engine`'s database (LISTEN needs a
    connection outside the pool, held open while waiting)."""
    return engine.url.set(drivername="postgresql").render_as_string(hide_password=False)


def run_channel(run_id: uuid.UUID) -> str:
    """`run_<32 hex>`: a valid unquoted identifier, built only from a parsed UUID."""
    return f"run_{run_id.hex}"


def notify(conn: Connection, run_id: uuid.UUID, payload: str) -> None:
    """Queue a notification; Postgres delivers it when `conn`'s transaction commits."""
    conn.execute(select(func.pg_notify(run_channel(run_id), payload)))


def notify_queued(conn: Connection | Session) -> None:
    """Tell idle workers a run was queued; delivered when the inserting transaction commits."""
    conn.execute(select(func.pg_notify(RUNS_QUEUED, "")))
