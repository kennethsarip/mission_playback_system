"""The Alembic migrations build the schema the models describe (CLAUDE.md §7)."""

from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import Engine, inspect

from db.models import Base
from tests.conftest import migrate

EXPECTED_TABLES = {"runs", "frames", "sweeps", "legacy_simulations", "alembic_version"}


def test_upgrade_head_creates_every_table(migrated_engine: Engine):
    assert set(inspect(migrated_engine).get_table_names()) == EXPECTED_TABLES


def test_models_match_the_migrated_schema(migrated_engine: Engine):
    # An empty diff means the models and the migrations agree on columns, types, FKs and indexes.
    with migrated_engine.connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn), Base.metadata)
    assert diff == []


def test_frames_are_indexed_for_time_range_reads(migrated_engine: Engine):
    insp = inspect(migrated_engine)
    assert insp.get_pk_constraint("frames")["constrained_columns"] == ["run_id", "agent_id", "seq"]
    indexes = {ix["name"]: ix["column_names"] for ix in insp.get_indexes("frames")}
    assert indexes["ix_frames_run_id_t_start"] == ["run_id", "t_start"]


def test_downgrade_then_upgrade_round_trips(pg_url: str, migrated_engine: Engine):
    migrate(migrated_engine, "base", down=True)
    assert set(inspect(migrated_engine).get_table_names()) == {"alembic_version"}
    migrate(migrated_engine)
    assert set(inspect(migrated_engine).get_table_names()) == EXPECTED_TABLES
