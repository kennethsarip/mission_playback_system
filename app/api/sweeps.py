"""Sweeps: one scenario run several times with one parameter varied (CLAUDE.md §8).

`POST /sweeps` validates everything first, every derived scenario included, then creates the sweep
and all its runs in one transaction: either every run is queued or none is.
"""

import copy
import uuid
from typing import Any

from flask import Blueprint, abort, request
from pydantic import ValidationError
from sqlalchemy import select

from api import db_session
from api.errors import Problem, validation_details, validation_problem
from api.runs import NO_PROGRESS, progress_by_run, run_summary
from api.schemas import Scenario, SweepCreate, numeric_fields
from db.models import Run, Sweep
from db.notify import notify_queued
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


@bp.get("/sweeps/<uuid:sweep_id>")
def get_sweep(sweep_id: uuid.UUID):
    session = db_session()
    sweep = session.get(Sweep, sweep_id)
    if sweep is None:
        abort(404)
    runs = list(session.scalars(select(Run).where(Run.sweep_id == sweep.id)))
    # The runs share one created_at (one transaction), so order them by the value each one got.
    keys = sweep.param_path.split(".")
    position = {value: i for i, value in enumerate(sweep.values)}
    runs.sort(key=lambda r: position[get_param(r.scenario, keys)])
    progress = progress_by_run(session, [r.id for r in runs])
    return {
        "id": str(sweep.id),
        "param_path": sweep.param_path,
        "values": sweep.values,
        "runs": [run_summary(r, progress.get(r.id, NO_PROGRESS)) for r in runs],
    }
