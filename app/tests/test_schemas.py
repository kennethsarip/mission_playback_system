"""Request validation for POST /runs (§8): each rule rejects with a path to the bad field."""

import json

import pytest
from pydantic import ValidationError

from api.errors import validation_details
from api.schemas import MAX_AGENTS, RunCreate

BODY = {"position": {"x": 1, "y": 0, "z": 0}, "velocity": {"x": 0, "y": 1, "z": 0}, "mass": 1}


def request(**overrides) -> dict:
    return {"scenario": {"agents": {"Earth": BODY, "Moon": BODY}}, **overrides}


def error_paths(payload: dict | str) -> list[str]:
    raw = payload if isinstance(payload, str) else json.dumps(payload)
    with pytest.raises(ValidationError) as exc:
        RunCreate.model_validate_json(raw)
    return [d["path"] for d in validation_details(exc.value)]


def test_valid_request_gets_defaults():
    parsed = RunCreate.model_validate_json(json.dumps(request()))
    assert (parsed.iterations, parsed.seed) == (500, 0)
    assert list(parsed.scenario.agents) == ["Earth", "Moon"]


@pytest.mark.parametrize("agent_id", ["1Body", "Body_1", "Body 1", "", "Bödy", "a" * 65])
def test_agent_ids_must_match_the_query_grammar(agent_id):
    paths = error_paths(request(scenario={"agents": {agent_id: BODY}}))
    assert paths == [f"scenario.agents.{agent_id}.[key]"]


@pytest.mark.parametrize("mass", [0, -1])
def test_mass_must_be_positive(mass):
    paths = error_paths(request(scenario={"agents": {"Earth": {**BODY, "mass": mass}}}))
    assert paths == ["scenario.agents.Earth.mass"]


def test_agent_count_bounds():
    one = {"agents": {"A": BODY}}
    most = {"agents": {f"A{i}": BODY for i in range(MAX_AGENTS)}}
    RunCreate.model_validate_json(json.dumps(request(scenario=one)))
    RunCreate.model_validate_json(json.dumps(request(scenario=most)))
    too_many = {"agents": {f"A{i}": BODY for i in range(MAX_AGENTS + 1)}}
    assert error_paths(request(scenario={"agents": {}})) == ["scenario.agents"]
    assert error_paths(request(scenario=too_many)) == ["scenario.agents"]


@pytest.mark.parametrize(
    ("iterations", "ok"), [(0, False), (1, True), (20000, True), (20001, False)]
)
def test_iterations_bounds(iterations, ok):
    payload = request(iterations=iterations)
    if ok:
        assert RunCreate.model_validate_json(json.dumps(payload)).iterations == iterations
    else:
        assert error_paths(payload) == ["iterations"]


@pytest.mark.parametrize(
    ("seed", "ok"), [(-1, False), (0, True), (2**31 - 1, True), (2**31, False)]
)
def test_seed_fits_the_int_column(seed, ok):
    payload = request(seed=seed)
    if ok:
        assert RunCreate.model_validate_json(json.dumps(payload)).seed == seed
    else:
        assert error_paths(payload) == ["seed"]


def test_missing_and_unknown_fields_are_reported():
    body = {"position": BODY["position"], "mass": 1, "colour": "red"}
    paths = error_paths(request(scenario={"agents": {"Earth": body}}))
    assert sorted(paths) == ["scenario.agents.Earth.colour", "scenario.agents.Earth.velocity"]


@pytest.mark.parametrize("bad", ['"1"', "true", "NaN", "Infinity"])
def test_numbers_must_be_finite_json_numbers(bad):
    raw = json.dumps(request()).replace('"mass": 1}', f'"mass": {bad}}}', 1)
    assert error_paths(raw) == ["scenario.agents.Earth.mass"]


def test_iterations_must_be_an_integer():
    assert error_paths(request(iterations=1.5)) == ["iterations"]
