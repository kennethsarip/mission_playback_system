"""Flask application factory. `flask run` and the tests call `create_app()`."""

import logging
import os

from flask import Flask
from flask_cors import CORS

from api import close_db_session, frames, health, legacy, presets, runs, stream
from api.errors import register_error_handlers
from db import make_engine, make_session_factory
from settings import frame_batch_size


def create_app(database_url: str | None = None) -> Flask:
    logging.basicConfig(level=logging.INFO)
    app = Flask(__name__)
    app.config.update(
        FRAME_BATCH_SIZE=frame_batch_size(),  # steps per SSE frames event
        SSE_KEEPALIVE_SECONDS=15.0,
    )

    origins = [
        o.strip() for o in os.environ.get("CORS_ORIGINS", "http://localhost:3030").split(",")
    ]
    # Location is exposed so the browser can follow POST /runs to the new run.
    CORS(app, origins=origins, expose_headers=["Location"])

    engine = make_engine(database_url)
    app.extensions["db_engine"] = engine
    app.extensions["db_sessions"] = make_session_factory(engine)
    app.teardown_appcontext(close_db_session)

    register_error_handlers(app)
    for blueprint in (health.bp, presets.bp, runs.bp, frames.bp, stream.bp, legacy.bp):
        app.register_blueprint(blueprint)
    return app
