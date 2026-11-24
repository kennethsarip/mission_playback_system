"""Upstream's synchronous endpoints, kept unchanged for the current UI until M9.2 removes them.

POST still runs the whole simulation inside the request and stores it as one JSON string: that is
the behaviour /runs replaces, so it is deliberately not improved here.
"""

import json
import logging
from datetime import datetime

from flask import Blueprint, Response, request
from sqlalchemy import select

from api import db_session
from db.models import LegacySimulation
from modsim import initial_state
from simulator import Simulator
from store import QRangeStore

bp = Blueprint("legacy", __name__)
log = logging.getLogger(__name__)


@bp.get("/")
def index():
    return "<p>Sedaro Nano API - running!</p>"


@bp.get("/simulation")
def get_data():
    session = db_session()
    simulation = session.scalars(
        select(LegacySimulation).order_by(LegacySimulation.id.desc()).limit(1)
    ).first()
    # Stored as a JSON string; serve it with a JSON content type so clients can parse it.
    return Response(simulation.data, mimetype="application/json") if simulation else []


@bp.post("/simulation")
def simulate():
    # Request body: {agentId: {position: {x, y, z}, velocity: {x, y, z}, mass}}
    init = initial_state(request.json)

    t = datetime.now()
    store = QRangeStore()
    simulator = Simulator(store=store, init=init)
    log.info("Time to Build: %s", datetime.now() - t)

    t = datetime.now()
    simulator.simulate()
    log.info("Time to Simulate: %s", datetime.now() - t)

    session = db_session()
    session.add(LegacySimulation(data=json.dumps(store.store)))
    session.commit()

    return store.store
