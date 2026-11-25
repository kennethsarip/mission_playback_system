"""GET /runs/{id}/stream: a run's frames as Server-Sent Events (CLAUDE.md §8).

Replays the stored frames after the client's Last-Event-ID, then tails the run live: the worker
NOTIFYs run_<id> after each batch and status change, and the stream wakes up and reads the new
rows. The notification only says "look again"; the frames table is the source of truth, so a
missed or merged notification can't lose data and every event id is a resumable frame seq.
"""

import json
import uuid
from collections.abc import Iterator
from typing import Any

import psycopg
from flask import Blueprint, Response, abort, current_app, request
from sqlalchemy import Engine, select

from api import db_session
from api.errors import Problem
from api.frames import frame_json
from db.models import Frame, Run, RunStatus
from db.notify import run_channel

bp = Blueprint("stream", __name__)

FINISHED = {RunStatus.SUCCEEDED, RunStatus.FAILED, RunStatus.CANCELLED}


def sse(event: str, data: Any, event_id: int | None = None) -> str:
    head = f"id: {event_id}\n" if event_id is not None else ""
    return f"{head}event: {event}\ndata: {json.dumps(data, separators=(',', ':'))}\n\n"


def parse_last_event_id(raw: str | None) -> int:
    """The last frame seq the client has; -1 (replay everything) when it has none."""
    if raw is None:
        return -1
    if not raw.isdigit():
        raise Problem(400, "Last-Event-ID must be a non-negative integer")
    return int(raw)


def read_status(engine: Engine, run_id: uuid.UUID) -> tuple[RunStatus, str | None]:
    with engine.connect() as conn:
        status, error = conn.execute(select(Run.status, Run.error).where(Run.id == run_id)).one()
    return status, error


def read_frames(engine: Engine, run_id: uuid.UUID, after_seq: int, limit: int) -> list[dict]:
    with engine.connect() as conn:
        rows = conn.execute(
            select(Frame)
            .where(Frame.run_id == run_id, Frame.seq > after_seq)
            .order_by(Frame.seq)
            .limit(limit)
        ).all()
    return [frame_json(row) for row in rows]


def events(
    engine: Engine,
    listen_url: str,
    run_id: uuid.UUID,
    last_seq: int,
    event_frames: int,
    keepalive_seconds: float,
) -> Iterator[str]:
    # LISTEN before the first read: a batch committed between the read and the LISTEN would
    # otherwise wake nobody. The `with` closes the connection when the client disconnects.
    with psycopg.connect(listen_url, autocommit=True, connect_timeout=5) as listener:
        listener.execute(f"LISTEN {run_channel(run_id)}")
        sent_status = None
        while True:
            # Status first: the worker commits a run's last frames together with its final
            # status, so once a finished status is read, every frame is already visible.
            status, error = read_status(engine, run_id)
            if status != sent_status:
                sent_status = status
                yield sse("status", {"status": status.value})
            while frames := read_frames(engine, run_id, last_seq, event_frames):
                last_seq = frames[-1]["seq"]
                yield sse("frames", {"frames": frames}, event_id=last_seq)
            if status is RunStatus.FAILED:
                yield sse("error", {"status": status.value, "error": error})
                return
            if status in FINISHED:
                yield sse("done", {"status": status.value})
                return
            if not list(listener.notifies(timeout=keepalive_seconds, stop_after=1)):
                yield ": keepalive\n\n"


@bp.get("/runs/<uuid:run_id>/stream")
def stream(run_id: uuid.UUID):
    last_seq = parse_last_event_id(request.headers.get("Last-Event-ID"))
    run = db_session().get(Run, run_id)
    if run is None:
        abort(404)
    engine: Engine = current_app.extensions["db_engine"]
    listen_url = engine.url.set(drivername="postgresql").render_as_string(hide_password=False)
    body = events(
        engine,
        listen_url,
        run_id,
        last_seq,
        event_frames=current_app.config["FRAME_BATCH_SIZE"] * len(run.scenario["agents"]),
        keepalive_seconds=current_app.config["SSE_KEEPALIVE_SECONDS"],
    )
    # no-cache and X-Accel-Buffering: proxies must pass events through as they're produced.
    headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    return Response(body, mimetype="text/event-stream", headers=headers)
