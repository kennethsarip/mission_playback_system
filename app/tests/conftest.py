import os
import sys
from pathlib import Path

import pytest

APP_DIR = Path(__file__).resolve().parent.parent

# Tests run from app/ (the simulator resolves the parser binary relative to the cwd).
sys.path.insert(0, str(APP_DIR))


@pytest.fixture(scope="session")
def client(tmp_path_factory):
    """Flask test client backed by a throwaway SQLite file, so tests never touch a real DB."""
    db_file = tmp_path_factory.mktemp("db") / "test.db"
    os.environ["DATABASE_URL"] = f"sqlite:///{db_file}"
    from app import app

    app.config.update(TESTING=True)
    return app.test_client()
