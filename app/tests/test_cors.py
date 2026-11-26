"""CORS: the browser app (CORS_ORIGINS) may call the API; other origins get no CORS headers."""

from modsim import DEFAULT_SCENARIO

ALLOWED = "http://localhost:3030"  # create_app's default CORS_ORIGINS


def test_an_allowed_origin_may_read_responses(client):
    resp = client.get("/healthz", headers={"Origin": ALLOWED})
    assert resp.headers.get("Access-Control-Allow-Origin") == ALLOWED


def test_another_origin_gets_no_cors_headers(client):
    resp = client.get("/healthz", headers={"Origin": "https://evil.example"})
    assert "Access-Control-Allow-Origin" not in resp.headers


def test_the_location_of_a_new_run_is_exposed_to_the_browser(client):
    body = {"scenario": {"agents": DEFAULT_SCENARIO}, "iterations": 1}
    resp = client.post("/runs", json=body, headers={"Origin": ALLOWED})
    assert resp.status_code == 202
    exposed = resp.headers.get("Access-Control-Expose-Headers", "")
    assert "Location" in [h.strip() for h in exposed.split(",")]


def test_a_preflight_for_a_json_post_is_allowed(client):
    resp = client.options(
        "/runs",
        headers={
            "Origin": ALLOWED,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Content-Type",
        },
    )
    assert resp.headers.get("Access-Control-Allow-Origin") == ALLOWED
    assert "POST" in resp.headers.get("Access-Control-Allow-Methods", "")
