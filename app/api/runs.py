"""Runs: submit a simulation as a background job, list runs, fetch one (CLAUDE.md §8).

The API only records the request; a worker process (worker.py) claims and executes it.
"""

import base64
import binascii
import json
import uuid
from datetime import datetime
from typing import Any

from flask import Blueprint, abort, request
from pydantic import ValidationError
from sqlalchemy import func, select, tuple_
from sqlalchemy.orm import Session

from api import db_session
from api.errors import Problem, validation_problem
from api.schemas import ListRunsQuery, RunCreate
from db.models import Frame, Run, RunStatus
from db.notify import notify, notify_queued
from telemetry import current_traceparent

bp = Blueprint("runs", __name__)

Progress = dict[str, Any]
NO_PROGRESS: Progress = {"frames_written": 0, "t_max": None}


def _iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt else None


def run_summary(run: Run, progress: Progress) -> dict[str, Any]:
    return {
        "id": str(run.id),
        "status": run.status.value,
        "created_at": _iso(run.created_at),
        "started_at": _iso(run.started_at),
        "finished_at": _iso(run.finished_at),
        # Sorted: JSONB doesn't preserve the submitted key order, so sorting keeps it stable.
        "agent_ids": sorted(run.scenario["agents"]),
        "iterations": run.iterations,
        "seed": run.seed,
        "sweep_id": str(run.sweep_id) if run.sweep_id else None,
        "progress": progress,
        "stats": run.stats,
    }


def run_detail(run: Run, progress: Progress) -> dict[str, Any]:
    return {
        **run_summary(run, progress),
        "scenario": run.scenario,
        "error": run.error,
    }


def progress_by_run(session: Session, run_ids: list[uuid.UUID]) -> dict[uuid.UUID, Progress]:
    """Frames written and the latest simulated time, for many runs in one query."""
    if not run_ids:
        return {}
    rows = session.execute(
        select(Frame.run_id, func.count(), func.max(Frame.t_end))
        .where(Frame.run_id.in_(run_ids))
        .group_by(Frame.run_id)
    )
    return {run_id: {"frames_written": n, "t_max": t_max} for run_id, n, t_max in rows}


def encode_cursor(run: Run) -> str:
    raw = json.dumps([run.created_at.isoformat(), str(run.id)])
    return base64.urlsafe_b64encode(raw.encode()).decode()


def decode_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    """The (created_at, id) of the last run on the previous page. Opaque to clients."""
    try:
        created_at, run_id = json.loads(base64.urlsafe_b64decode(cursor.encode()))
        return datetime.fromisoformat(created_at), uuid.UUID(run_id)
    except (binascii.Error, UnicodeDecodeError, ValueError, TypeError) as err:
        detail = [{"path": "cursor", "message": "invalid cursor"}]
        raise Problem(422, "validation failed", detail) from err


@bp.post("/runs")
def create_run():
    try:
        body = RunCreate.model_validate_json(request.get_data())
    except ValidationError as err:
        raise validation_problem(err) from err
    session = db_session()
    run = Run(
        scenario=body.scenario.model_dump(mode="json"),
        iterations=body.iterations,
        seed=body.seed,
        traceparent=current_traceparent(),
    )
    session.add(run)
    notify_queued(session)  # same transaction: workers hear of the run only once it's visible
    session.commit()
    return run_summary(run, NO_PROGRESS), 202, {"Location": f"/runs/{run.id}"}


@bp.get("/runs")
def list_runs():
    try:
        query = ListRunsQuery.model_validate(request.args.to_dict())
    except ValidationError as err:
        raise validation_problem(err) from err
    stmt = select(Run).order_by(Run.created_at.desc(), Run.id.desc()).limit(query.limit + 1)
    if query.sweep_id:
        stmt = stmt.where(Run.sweep_id == query.sweep_id)
    if query.cursor:
        stmt = stmt.where(tuple_(Run.created_at, Run.id) < decode_cursor(query.cursor))
    session = db_session()
    runs = list(session.scalars(stmt))
    # One extra row was fetched only to know whether another page exists.
    page, has_more = runs[: query.limit], len(runs) > query.limit
    progress = progress_by_run(session, [r.id for r in page])
    return {
        "items": [run_summary(r, progress.get(r.id, NO_PROGRESS)) for r in page],
        "next_cursor": encode_cursor(page[-1]) if has_more else None,
    }


@bp.get("/runs/<uuid:run_id>")
def get_run(run_id: uuid.UUID):
    session = db_session()
    run = session.get(Run, run_id)
    if run is None:
        abort(404)
    progress = progress_by_run(session, [run.id]).get(run.id, NO_PROGRESS)
    return run_detail(run, progress)


@bp.post("/runs/<uuid:run_id>/cancel")
def cancel_run(run_id: uuid.UUID):
    """Queued: cancelled at once. Running: flagged; the worker stops at its next batch and keeps
    the frames written so far. Finished: nothing changes. Always 202 with the current summary."""
    session = db_session()
    # Lock the row: a worker claiming it skips it (SKIP LOCKED), or has already made it running.
    run = session.get(Run, run_id, with_for_update=True)
    if run is None:
        abort(404)
    if run.status is RunStatus.QUEUED:
        run.status = RunStatus.CANCELLED
        run.finished_at = func.now()
        notify(session.connection(), run.id, RunStatus.CANCELLED.value)
    elif run.status is RunStatus.RUNNING:
        run.cancel_requested = True
    session.commit()
    session.refresh(run)
    progress = progress_by_run(session, [run.id]).get(run.id, NO_PROGRESS)
    return run_summary(run, progress), 202
