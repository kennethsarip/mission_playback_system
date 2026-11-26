"""The Alembic migrations build the schema the models describe (CLAUDE.md §7)."""

import uuid

from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import Engine, inspect, text

from db.models import Base
from tests.conftest import migrate

EXPECTED_TABLES = {"runs", "frames", "sweeps", "alembic_version"}


def test_upgrade_head_creates_every_table(migrated_engine: Engine):
    assert set(inspect(migrated_engine).get_table_names()) == EXPECTED_TABLES


def test_models_match_the_migrated_schema(migrated_engine: Engine):
    # An empty diff means the models and the migrations agree on columns, types, FKs and indexes.
    with migrated_engine.connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn), Base.metadata)
    assert diff == []


def test_frames_are_keyed_by_seq_and_indexed_by_time(migrated_engine: Engine):
    insp = inspect(migrated_engine)
    assert insp.get_pk_constraint("frames")["constrained_columns"] == ["run_id", "seq"]
    indexes = {ix["name"]: ix["column_names"] for ix in insp.get_indexes("frames")}
    assert indexes == {"ix_frames_run_id_t_end": ["run_id", "t_end"]}


def test_0002_backfills_step_for_existing_frames(migrated_engine: Engine):
    """Frames written by M3 (before `step` existed) get each agent's step number from seq order."""
    run_id = uuid.uuid4()
    migrate(migrated_engine, "0001", down=True)
    try:
        with migrated_engine.begin() as conn:
            conn.execute(
                text("INSERT INTO runs (id, scenario, iterations, seed) VALUES (:id, '{}', 1, 0)"),
                {"id": run_id},
            )
            for seq, agent in enumerate(["A", "B", "A", "B", "A"]):
                conn.execute(
                    text(
                        "INSERT INTO frames (run_id, agent_id, seq, t_start, t_end, state) "
                        "VALUES (:r, :a, :s, 0, 0, '{}')"
                    ),
                    {"r": run_id, "a": agent, "s": seq},
                )
        migrate(migrated_engine)
        with migrated_engine.connect() as conn:
            rows = conn.execute(
                text("SELECT agent_id, step FROM frames WHERE run_id = :r ORDER BY seq"),
                {"r": run_id},
            ).all()
        assert [tuple(r) for r in rows] == [("A", 0), ("B", 0), ("A", 1), ("B", 1), ("A", 2)]
    finally:
        migrate(migrated_engine)
        with migrated_engine.begin() as conn:
            conn.execute(text("DELETE FROM runs WHERE id = :r"), {"r": run_id})


def test_0003_drops_the_legacy_table_and_its_downgrade_restores_it(migrated_engine: Engine):
    assert "legacy_simulations" not in inspect(migrated_engine).get_table_names()
    migrate(migrated_engine, "0002", down=True)
    try:
        assert "legacy_simulations" in inspect(migrated_engine).get_table_names()
    finally:
        migrate(migrated_engine)


def test_downgrade_then_upgrade_round_trips(pg_url: str, migrated_engine: Engine):
    migrate(migrated_engine, "base", down=True)
    assert set(inspect(migrated_engine).get_table_names()) == {"alembic_version"}
    migrate(migrated_engine)
    assert set(inspect(migrated_engine).get_table_names()) == EXPECTED_TABLES
