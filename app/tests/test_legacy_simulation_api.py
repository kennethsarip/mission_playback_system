"""Smoke tests for the upstream /simulation endpoints.

They guard the current UI until it is migrated off them (M9.2).
"""

DEFAULT_REQUEST = {
    "Body1": {
        "position": {"x": -0.73, "y": 0, "z": 0},
        "velocity": {"x": 0, "y": -0.0015, "z": 0},
        "mass": 1,
    },
    "Body2": {
        "position": {"x": 60.34, "y": 0, "z": 0},
        "velocity": {"x": 0, "y": 0.13, "z": 0},
        "mass": 0.0123,
    },
}


def test_health(client):
    assert client.get("/").status_code == 200


def test_post_then_get_simulation_round_trips_frames(client):
    posted = client.post("/simulation", json=DEFAULT_REQUEST)
    assert posted.status_code == 200
    frames = posted.get_json()
    # Initial state + 500 iterations x 2 agents.
    assert len(frames) == 1001
    t_start, t_end, initial = frames[0]
    assert t_start < t_end and set(initial) == {"Body1", "Body2"}

    fetched = client.get("/simulation")
    assert fetched.mimetype == "application/json"
    assert len(fetched.get_json()) == len(frames)


def test_cors_allows_configured_origin(client):
    resp = client.get("/simulation", headers={"Origin": "http://localhost:3030"})
    assert resp.headers.get("Access-Control-Allow-Origin") == "http://localhost:3030"


def test_get_returns_the_latest_simulation(client):
    client.post("/simulation", json=DEFAULT_REQUEST)
    heavier = {**DEFAULT_REQUEST, "Body2": {**DEFAULT_REQUEST["Body2"], "mass": 0.5}}
    latest = client.post("/simulation", json=heavier).get_json()
    assert client.get("/simulation").get_json() == latest


def test_get_before_any_simulation_is_empty(client):
    assert client.get("/simulation").get_json() == []
