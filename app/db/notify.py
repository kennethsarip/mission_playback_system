"""Postgres LISTEN/NOTIFY channel per run: the worker announces new frames and status changes,
and SSE streams (api/stream.py) wake up and read them from the frames table."""

import uuid

from sqlalchemy import Connection, func, select


def run_channel(run_id: uuid.UUID) -> str:
    """`run_<32 hex>`: a valid unquoted identifier, built only from a parsed UUID."""
    return f"run_{run_id.hex}"


def notify(conn: Connection, run_id: uuid.UUID, payload: str) -> None:
    """Queue a notification; Postgres delivers it when `conn`'s transaction commits."""
    conn.execute(select(func.pg_notify(run_channel(run_id), payload)))
