"""Postgres schema (CLAUDE.md §7). Alembic migrations in `migrations/` are the source of truth for
the live schema; these models must match them (`tests/test_migrations.py` checks that)."""

import enum
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Index,
    Integer,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class RunStatus(enum.StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"


run_status = Enum(
    RunStatus,
    name="run_status",
    values_callable=lambda e: [m.value for m in e],
)


class Sweep(Base):
    __tablename__ = "sweeps"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    base_scenario: Mapped[dict[str, Any]] = mapped_column(JSONB)
    param_path: Mapped[str] = mapped_column(Text)
    values: Mapped[list[float]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Run(Base):
    __tablename__ = "runs"
    __table_args__ = (
        # The worker's claim query: oldest queued run first.
        Index("ix_runs_status_created_at", "status", "created_at"),
        # GET /runs: newest first, keyset-paginated on (created_at, id).
        Index("ix_runs_created_at_id", "created_at", "id"),
        Index("ix_runs_sweep_id", "sweep_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    status: Mapped[RunStatus] = mapped_column(
        run_status, default=RunStatus.QUEUED, server_default=RunStatus.QUEUED.value
    )
    scenario: Mapped[dict[str, Any]] = mapped_column(JSONB)
    iterations: Mapped[int] = mapped_column(Integer)
    seed: Mapped[int] = mapped_column(Integer)
    sweep_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("sweeps.id", ondelete="CASCADE")
    )
    error: Mapped[str | None] = mapped_column(Text)
    stats: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    traceparent: Mapped[str | None] = mapped_column(Text)
    cancel_requested: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    # Incremented on every claim. A run reclaimed from a crashed worker fails once it reaches
    # worker.MAX_ATTEMPTS, so one poison run can't crash workers forever.
    attempts: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    worker_id: Mapped[str | None] = mapped_column(Text)
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Frame(Base):
    """One agent's state for one committed step. `seq` is run-wide and becomes the SSE event id."""

    __tablename__ = "frames"
    # Time-range reads filter on t_end, the time of the state.
    __table_args__ = (Index("ix_frames_run_id_t_end", "run_id", "t_end"),)

    run_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("runs.id", ondelete="CASCADE"), primary_key=True
    )
    seq: Mapped[int] = mapped_column(Integer, primary_key=True)
    agent_id: Mapped[str] = mapped_column(Text)
    step: Mapped[int] = mapped_column(Integer)  # this agent's step number; 0 = initial state
    t_start: Mapped[float] = mapped_column(Float)
    t_end: Mapped[float] = mapped_column(Float)
    state: Mapped[dict[str, Any]] = mapped_column(JSONB)


class LegacySimulation(Base):
    """Upstream's one-blob-per-run table, kept only for `/simulation` until M9.2 removes it."""

    __tablename__ = "legacy_simulations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    data: Mapped[str] = mapped_column(Text)
