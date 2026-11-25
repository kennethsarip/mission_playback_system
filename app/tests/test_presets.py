"""GET /presets and the scenarios it serves (CLAUDE.md §8)."""

import json
import math

import pytest

from api.schemas import RunCreate
from modsim import DEFAULT_SCENARIO, initial_state
from presets import PRESETS
from simulator import Simulator
from store import QRangeStore


def test_get_presets_serves_every_preset_in_the_contract_shape(client):
    resp = client.get("/presets")
    assert resp.status_code == 200
    presets = resp.get_json()["presets"]
    assert [p["id"] for p in presets] == ["earth-moon", "figure-eight", "inner-solar-system"]
    for preset in presets:
        assert set(preset) == {"id", "name", "description", "scenario"}
        assert preset["name"] and preset["description"]


@pytest.mark.parametrize("preset", PRESETS, ids=lambda p: p["id"])
def test_every_preset_is_a_valid_run_request(preset):
    RunCreate.model_validate_json(json.dumps({"scenario": preset["scenario"]}))


@pytest.mark.parametrize("preset", PRESETS, ids=lambda p: p["id"])
def test_every_preset_simulates(preset):
    store = QRangeStore()
    Simulator(store, initial_state(preset["scenario"]["agents"])).simulate(10)
    assert len(store) == 1 + 10 * len(preset["scenario"]["agents"])


def by_id(preset_id: str) -> dict:
    return next(p for p in PRESETS if p["id"] == preset_id)["scenario"]["agents"]


def test_earth_moon_is_the_default_scenario():
    assert by_id("earth-moon") == DEFAULT_SCENARIO


def test_figure_eight_uses_the_published_initial_conditions():
    a, b, c = (by_id("figure-eight")[k] for k in "ABC")
    assert (a["position"]["x"], a["position"]["y"]) == (0.97000436, -0.24308753)
    assert (c["velocity"]["x"], c["velocity"]["y"]) == (-0.93240737, -0.86473146)
    assert b["position"]["x"] == -a["position"]["x"]
    assert a["velocity"] == b["velocity"] and a["velocity"]["x"] == -c["velocity"]["x"] / 2


def test_inner_solar_system_has_circular_orbits_and_no_net_momentum():
    agents = by_id("inner-solar-system")
    assert list(agents) == ["Sun", "Mercury", "Venus", "Earth", "Mars"]
    for name in ("Mercury", "Venus", "Earth", "Mars"):
        p, v = agents[name]["position"], agents[name]["velocity"]
        r, speed = math.hypot(p["x"], p["y"]), math.hypot(v["x"], v["y"])
        assert speed == pytest.approx(math.sqrt(1.0 / r), rel=1e-6)  # circular speed, G·M_sun = 1
        assert p["x"] * v["x"] + p["y"] * v["y"] == pytest.approx(0, abs=1e-12)  # tangential
    for axis in "xyz":
        momentum = sum(b["mass"] * b["velocity"][axis] for b in agents.values())
        assert momentum == pytest.approx(0, abs=1e-15)
