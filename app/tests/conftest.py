import os
import sys
import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, make_url, text

APP_DIR = Path(__file__).resolve().parent.parent

# Tests run from app/ (the simulator resolves the parser binary relative to the cwd).
sys.path.insert(0, str(APP_DIR))

from db import make_engine  # noqa: E402

TABLES = ("frames", "runs", "sweeps", "legacy_simulations")


def migrate(engine: Engine, revision: str = "head", *, down: bool = False) -> None:
    """Run Alembic on `engine` through the same env.py the containers use."""
    cfg = Config(str(APP_DIR / "alembic.ini"))
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        (command.downgrade if down else command.upgrade)(cfg, revision)


@pytest.fixture(scope="session")
def pg_url() -> Iterator[str]:
    """A throwaway database on the TEST_DATABASE_URL server, dropped when the session ends.

    Requires a running Postgres (`make test-py` starts one). Tests that need no database never
    request this fixture, so the physics and engine tests still run without it.
    """
    server = os.environ.get("TEST_DATABASE_URL")
    if not server:
        pytest.fail("TEST_DATABASE_URL is not set: run the Python tests with `make test-py`")
    name = f"sedaro_test_{uuid.uuid4().hex[:12]}"
    admin = make_engine(server).execution_options(isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text(f'CREATE DATABASE "{name}"'))
    try:
        yield make_url(server).set(database=name).render_as_string(hide_password=False)
    finally:
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()


@pytest.fixture(scope="session")
def migrated_engine(pg_url: str) -> Iterator[Engine]:
    engine = make_engine(pg_url)
    migrate(engine)
    yield engine
    engine.dispose()


@pytest.fixture
def engine(migrated_engine: Engine) -> Iterator[Engine]:
    """The migrated test database, emptied after each test so no test sees another's rows."""
    yield migrated_engine
    with migrated_engine.begin() as conn:
        conn.execute(text(f"TRUNCATE {', '.join(TABLES)} RESTART IDENTITY CASCADE"))


@pytest.fixture(scope="session")
def client(tmp_path_factory):
    """Flask test client backed by a throwaway SQLite file, so tests never touch a real DB."""
    db_file = tmp_path_factory.mktemp("db") / "test.db"
    os.environ["DATABASE_URL"] = f"sqlite:///{db_file}"
    from app import app

    app.config.update(TESTING=True)
    return app.test_client()
