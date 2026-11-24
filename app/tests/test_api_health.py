"""GET /healthz and the Problem error shape shared by every endpoint (CLAUDE.md §8)."""

from app import create_app

# Nothing listens on port 1, so connecting fails immediately instead of timing out.
UNREACHABLE_DB = "postgresql+psycopg://nobody:nothing@127.0.0.1:1/none"


def test_healthz_ok(client):
    resp = client.get("/healthz")
    assert resp.status_code == 200
    assert resp.get_json() == {"status": "ok", "db": "ok"}


def test_healthz_503_when_db_unreachable():
    resp = create_app(UNREACHABLE_DB).test_client().get("/healthz")
    assert resp.status_code == 503
    assert resp.get_json() == {
        "status": "unavailable",
        "db": "down",
        "error": "database unreachable",
    }


def test_unknown_route_is_a_problem(client):
    resp = client.get("/no-such-route")
    assert resp.status_code == 404
    assert resp.get_json() == {"error": "not found"}


def test_wrong_method_is_a_problem(client):
    resp = client.delete("/healthz")
    assert resp.status_code == 405
    assert resp.get_json() == {"error": "method not allowed"}


def test_unexpected_error_is_a_problem_without_internals(app):
    @app.get("/boom")
    def boom():
        raise RuntimeError("secret internals")

    resp = app.test_client().get("/boom")
    assert resp.status_code == 500
    assert resp.get_json() == {"error": "internal server error"}
