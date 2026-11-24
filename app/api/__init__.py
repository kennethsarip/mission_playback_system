"""HTTP API blueprints. Handlers get a per-request DB session from `db_session()`."""

from flask import current_app, g
from sqlalchemy.orm import Session


def db_session() -> Session:
    """This request's session, opened on first use and closed by `close_db_session` at teardown."""
    if "db_session" not in g:
        g.db_session = current_app.extensions["db_sessions"]()
    return g.db_session


def close_db_session(_exc: BaseException | None = None) -> None:
    session = g.pop("db_session", None)
    if session is not None:
        session.close()
