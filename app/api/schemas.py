"""Pydantic models for request bodies and query strings (CLAUDE.md §8). Only the API boundary uses
these; the simulator and worker work on the plain dicts they produce."""

import uuid
from typing import Annotated

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

MAX_AGENTS = 32
MAX_ITERATIONS = 20_000
MAX_SEED = 2**31 - 1  # runs.seed is a Postgres int
MIN_SWEEP_VALUES, MAX_SWEEP_VALUES = 2, 20

# Same rule as the identifier token in queries/src/grammar.lalrpop: an agent ID is spliced into
# `agent!(<id>)` queries, so anything the grammar can't parse must be rejected here.
AGENT_ID_PATTERN = r"^[A-Za-z][A-Za-z0-9]*$"
AgentId = Annotated[str, StringConstraints(pattern=AGENT_ID_PATTERN, max_length=64)]


class Body(BaseModel):
    # strict: no "1" → 1.0 or true → 1 coercion. allow_inf_nan=False: the physics can't use them.
    model_config = ConfigDict(strict=True, extra="forbid", allow_inf_nan=False)


class Vec3(Body):
    x: float
    y: float
    z: float


class AgentInit(Body):
    position: Vec3
    velocity: Vec3
    mass: Annotated[float, Field(gt=0)]


class Scenario(Body):
    agents: Annotated[dict[AgentId, AgentInit], Field(min_length=1, max_length=MAX_AGENTS)]


def numeric_fields(model: type[BaseModel] = AgentInit) -> tuple[str, ...]:
    """Dotted paths of every number in `model` ("mass", "position.x", …): what a sweep can vary."""
    paths: list[str] = []
    for name, field in model.model_fields.items():
        if isinstance(field.annotation, type) and issubclass(field.annotation, BaseModel):
            paths += [f"{name}.{sub}" for sub in numeric_fields(field.annotation)]
        else:
            paths.append(name)
    return tuple(paths)


class RunOptions(Body):
    iterations: Annotated[int, Field(ge=1, le=MAX_ITERATIONS)] = 500
    seed: Annotated[int, Field(ge=0, le=MAX_SEED)] = 0


class RunCreate(RunOptions):
    scenario: Scenario


class SweepCreate(RunOptions):
    """One run per value; `param_path` is checked against `base` by api/sweeps.py."""

    base: Scenario
    param_path: str
    values: Annotated[list[float], Field(min_length=MIN_SWEEP_VALUES, max_length=MAX_SWEEP_VALUES)]

    @field_validator("values")
    @classmethod
    def _distinct(cls, values: list[float]) -> list[float]:
        if len(set(values)) != len(values):
            raise ValueError("values must be distinct")
        return values


class ListRunsQuery(BaseModel):
    """GET /runs query string. Lax mode: query values arrive as strings."""

    limit: Annotated[int, Field(ge=1, le=100)] = 20
    cursor: str | None = None
    sweep_id: uuid.UUID | None = None


class FramesQuery(BaseModel):
    """GET /runs/{id}/frames query string (lax: values arrive as strings)."""

    model_config = ConfigDict(allow_inf_nan=False)

    after_seq: Annotated[int, Field(ge=0)] | None = None
    from_t: float | None = None
    to_t: float | None = None
    agent: AgentId | None = None
    stride: Annotated[int, Field(ge=1, le=1000)] = 1
    limit: Annotated[int, Field(ge=1, le=10_000)] = 5000

    @model_validator(mode="after")
    def _range_is_ordered(self) -> "FramesQuery":
        if self.from_t is not None and self.to_t is not None and self.from_t > self.to_t:
            raise ValueError("from_t must be <= to_t")
        return self
