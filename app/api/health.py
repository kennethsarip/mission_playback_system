import logging

from flask import Blueprint, jsonify
from opentelemetry.instrumentation.utils import suppress_instrumentation
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from api import db_session

bp = Blueprint("health", __name__)
log = logging.getLogger(__name__)


@bp.get("/healthz")
def healthz():
    try:
        # Untraced, like the request itself (telemetry.instrument_flask): containers poll this.
        with suppress_instrumentation():
            db_session().execute(text("SELECT 1"))
    except SQLAlchemyError:
        log.warning("health check: database unreachable", exc_info=True)
        # Also a Problem body (`error`), so clients can treat it like any other failure.
        return jsonify(status="unavailable", db="down", error="database unreachable"), 503
    return jsonify(status="ok", db="ok")
