"""Sweeps: one scenario run several times with one parameter varied (CLAUDE.md §8).

`POST /sweeps` validates everything first, every derived scenario included, then creates the sweep
and all its runs in one transaction: either every run is queued or none is.

`GET /sweeps/{id}/stream` follows a whole sweep over one connection, so a page can watch 20 runs
without 20 streams. It LISTENs on every run's channel and re-reads the runs when one changes.
"""

import copy
import uuid
from collections.abc import Iterator
from typing import Any

import psycopg
from flask import Blueprint, Response, abort, current_app, request
from pydantic import ValidationError
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from api import db_session
from api.errors import Problem, validation_details, validation_problem
from api.runs import NO_PROGRESS, progress_by_run, run_summary
from api.schemas import Scenario, SweepCreate, numeric_fields
from api.stream import FINISHED, sse
from db.models import Run, Sweep
from db.notify import listen_url, notify_queued, run_channel
from telemetry import current_traceparent

bp = Blueprint("sweeps", __name__)

SWEEPABLE = numeric_fields()
PATH_RULE = (
    "must be agents.<id>.<field> with <id> an agent of base and <field> one of "
    + ", ".join(SWEEPABLE)
)


def _invalid(path: str, message: str) -> Problem:
    return Problem(422, "validation failed", [{"path": path, "message": message}])


def param_keys(param_path: str, agent_ids: set[str]) -> list[str]:
    """The keys `param_path` walks down a scenario, if it names one number of one agent."""
    keys = param_path.split(".")
    if keys[:1] != ["agents"] or len(keys) < 3 or keys[1] not in agent_ids:
        raise _invalid("param_path", f"unknown parameter {param_path!r}: {PATH_RULE}")
    if ".".join(keys[2:]) not in SWEEPABLE:
        raise _invalid("param_path", f"unknown parameter {param_path!r}: {PATH_RULE}")
    return keys


def get_param(scenario: dict[str, Any], keys: list[str]) -> Any:
    node: Any = scenario
    for key in keys:
        node = node[key]
    return node


def with_param(scenario: dict[str, Any], keys: list[str], value: float) -> dict[str, Any]:
    """A copy of `scenario` with the parameter at `keys` set to `value`; `scenario` is unchanged."""
    result = copy.deepcopy(scenario)
    get_param(result, keys[:-1])[keys[-1]] = value
    return result


def sweep_scenarios(base: dict[str, Any], keys: list[str], values: list[float]) -> list[dict]:
    """One scenario per value, each validated as POST /runs would. Every bad value is reported."""
    scenarios, errors = [], []
    for i, value in enumerate(values):
        scenario = with_param(base, keys, value)
        try:
            Scenario.model_validate(scenario)
        except ValidationError as err:
            message = "; ".join(f"{d['path']}: {d['message']}" for d in validation_details(err))
            errors.append({"path": f"values.{i}", "message": message})
        scenarios.append(scenario)
    if errors:
        raise Problem(422, "validation failed", errors)
    return scenarios


@bp.post("/sweeps")
def create_sweep():
    try:
        body = SweepCreate.model_validate_json(request.get_data())
    except ValidationError as err:
        raise validation_problem(err) from err
    base = body.base.model_dump(mode="json")
    keys = param_keys(body.param_path, set(base["agents"]))
    scenarios = sweep_scenarios(base, keys, body.values)

    session = db_session()
    sweep = Sweep(
        id=uuid.uuid4(), base_scenario=base, param_path=body.param_path, values=body.values
    )
    session.add(sweep)
    session.flush()  # the sweep row first: the runs reference it
    traceparent = current_traceparent()
    runs = [
        Run(
            scenario=scenario,
            iterations=body.iterations,
            seed=body.seed,
            sweep_id=sweep.id,
            traceparent=traceparent,
        )
        for scenario in scenarios
    ]
    session.add_all(runs)
    session.flush()
    # One notification wakes every idle worker, and each keeps claiming until the queue is empty.
    notify_queued(session)
    session.commit()
    return (
        {"id": str(sweep.id), "run_ids": [str(r.id) for r in runs]},
        202,
        {"Location": f"/sweeps/{sweep.id}"},
    )


def sweep_summaries(session: Session, sweep: Sweep) -> list[dict[str, Any]]:
    """The sweep's runs as RunSummary, in `values` order: runs[i] used values[i]."""
    runs = list(session.scalars(select(Run).where(Run.sweep_id == sweep.id)))
    # The runs share one created_at (one transaction), so order them by the value each one got.
    keys = sweep.param_path.split(".")
    position = {value: i for i, value in enumerate(sweep.values)}
    runs.sort(key=lambda r: position[get_param(r.scenario, keys)])
    progress = progress_by_run(session, [r.id for r in runs])
    return [run_summary(r, progress.get(r.id, NO_PROGRESS)) for r in runs]


@bp.get("/sweeps/<uuid:sweep_id>")
def get_sweep(sweep_id: uuid.UUID):
    session = db_session()
    sweep = session.get(Sweep, sweep_id)
    if sweep is None:
        abort(404)
    return {
        "id": str(sweep.id),
        "param_path": sweep.param_path,
        "values": sweep.values,
        "runs": sweep_summaries(session, sweep),
    }


FINISHED_VALUES = {s.value for s in FINISHED}


def sweep_events(
    engine: Engine, listen_url: str, sweep_id: uuid.UUID, keepalive_seconds: float
) -> Iterator[str]:
    """`runs` on connect and whenever a run's status changes, then `done` once all are finished.

    Frame batches notify the same channels: they wake the loop, but send nothing unless a status
    changed. Pending notifications are drained in one go, so a burst costs one re-read.
    """
    with psycopg.connect(listen_url, autocommit=True, connect_timeout=5) as listener:
        with Session(engine) as session:
            run_ids = session.scalars(select(Run.id).where(Run.sweep_id == sweep_id)).all()
        # LISTEN before the first read, so a change in between still wakes the loop.
        for run_id in run_ids:
            listener.execute(f"LISTEN {run_channel(run_id)}")
        sent: list[tuple[str, str]] | None = None
        while True:
            with Session(engine) as session:
                runs = sweep_summaries(session, session.get_one(Sweep, sweep_id))
            state = [(r["id"], r["status"]) for r in runs]
            if state != sent:
                sent = state
                yield sse("runs", {"runs": runs})
            if all(status in FINISHED_VALUES for _, status in state):
                yield sse("done", {})
                return
            if list(listener.notifies(timeout=keepalive_seconds, stop_after=1)):
                list(listener.notifies(timeout=0))  # drain the rest of a burst
            else:
                yield ": keepalive\n\n"


@bp.get("/sweeps/<uuid:sweep_id>/stream")
def stream_sweep(sweep_id: uuid.UUID):
    if db_session().get(Sweep, sweep_id) is None:
        abort(404)
    engine: Engine = current_app.extensions["db_engine"]
    body = sweep_events(
        engine, listen_url(engine), sweep_id, current_app.config["SSE_KEEPALIVE_SECONDS"]
    )
    headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    return Response(body, mimetype="text/event-stream", headers=headers)
