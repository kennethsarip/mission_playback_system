"""Every 4xx/5xx response is a `Problem` JSON body: {error, detail?} (CLAUDE.md §8)."""

import logging
from typing import Any

from flask import Flask, Response, jsonify
from pydantic import ValidationError
from werkzeug.exceptions import HTTPException

log = logging.getLogger(__name__)


class Problem(Exception):
    """Raise from a handler to return `{error, detail?}` with `status`."""

    def __init__(self, status: int, error: str, detail: Any = None):
        super().__init__(error)
        self.status = status
        self.error = error
        self.detail = detail


def problem_response(status: int, error: str, detail: Any = None) -> tuple[Response, int]:
    body: dict[str, Any] = {"error": error}
    if detail is not None:
        body["detail"] = detail
    return jsonify(body), status


def validation_details(err: ValidationError) -> list[dict[str, str]]:
    """Pydantic errors as `{path, message}`, where path is dotted (`scenario.agents.Moon.mass`)."""
    return [
        {"path": ".".join(str(p) for p in e["loc"]), "message": e["msg"]}
        for e in err.errors(include_url=False)
    ]


def validation_problem(err: ValidationError) -> Problem:
    if any(e["type"] == "json_invalid" for e in err.errors()):
        return Problem(400, "request body is not valid JSON")
    return Problem(422, "validation failed", validation_details(err))


def register_error_handlers(app: Flask) -> None:
    @app.errorhandler(Problem)
    def handle_problem(p: Problem):
        return problem_response(p.status, p.error, p.detail)

    @app.errorhandler(HTTPException)
    def handle_http(e: HTTPException):
        return problem_response(e.code or 500, (e.name or "error").lower())

    @app.errorhandler(Exception)
    def handle_unexpected(e: Exception):
        # Log the traceback server-side; never leak internals to the client.
        log.exception("unhandled error")
        return problem_response(500, "internal server error")
