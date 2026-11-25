# One entry point for local checks. `make check` runs every CI job except the Docker build (`make build`).
# Python runs through uv pinned to 3.12 (matches the container), so no virtualenv setup is needed.

# Ports and credentials come from .env when present (same values docker compose uses).
-include .env
PG_PORT ?= 5432
POSTGRES_USER ?= sedaro
POSTGRES_PASSWORD ?= sedaro

PY := uv run --quiet --no-project --python 3.12 --with-requirements requirements.txt --with-requirements requirements-dev.txt

.PHONY: check lint test audit build up down fmt profile lock obs lint-py lint-rust lint-web test-py test-rust test-web parser db

check: lint test audit

lint: lint-py lint-rust lint-web
test: test-rust test-py test-web

lint-py:
	cd app && $(PY) ruff check . && $(PY) ruff format --check .

lint-rust:
	cd queries && cargo fmt --check && cargo clippy --all-targets -- -D warnings

lint-web:
	cd web && npm run lint && npm run typecheck

# The simulator shells out to the parser binary, so Python tests need it built first.
parser:
	cd queries && cargo build --release

test-rust:
	cd queries && cargo test

# Python tests run against a real Postgres. Each pytest session creates (and drops) its own throwaway
# database on this server, so it never touches dev data. CI provides the server as a service
# container and sets TEST_DATABASE_URL; locally `make db` starts the compose one.
TEST_DATABASE_URL ?= postgresql+psycopg://$(POSTGRES_USER):$(POSTGRES_PASSWORD)@localhost:$(PG_PORT)/postgres

db:
	docker compose up -d --wait db

test-py: parser $(if $(CI),,db)
	cd app && TEST_DATABASE_URL=$(TEST_DATABASE_URL) $(PY) pytest

test-web:
	cd web && npm test

audit:
	cd app && $(PY) pip-audit -r requirements.txt
	cd web && npm audit --audit-level=high
	cd queries && cargo audit

# Re-pin the Python lockfiles after editing app/requirements*.in (pip-tools layout, which Dependabot
# understands). The dev lock is constrained by the runtime one, so shared packages match.
lock:
	cd app && uv pip compile -q --universal --python-version 3.12 requirements.in -o requirements.txt
	cd app && uv pip compile -q --universal --python-version 3.12 requirements-dev.in -c requirements.txt -o requirements-dev.txt

fmt:
	cd app && $(PY) ruff format . && $(PY) ruff check --fix --exit-zero .
	cd queries && cargo fmt

build:
	docker compose build

# --renew-anon-volumes: the web container keeps node_modules in an anonymous volume, which would
# otherwise survive rebuilds and keep serving stale packages after a dependency change.
up:
	docker compose up --build --renew-anon-volumes

# The stack plus Jaeger (http://localhost:$(JAEGER_UI_PORT)), with tracing turned on in every service.
JAEGER_UI_PORT ?= 16686
obs:
	OTEL_EXPORTER_OTLP_ENDPOINT=http://jaeger:4318 docker compose --profile obs up --build --renew-anon-volumes

down:
	docker compose down

# py-spy flamegraphs (+ collapsed stacks) in files/perf/, recorded in Docker: the original code
# (e221a6f) and today's on the same 2-body workload, a long 2-body run for per-function shares,
# and 32 bodies. Shares: python3 scripts/perf_shares.py files/perf/<name>.folded --within …
profile:
	scripts/profile.sh e221a6f before-e221a6f-2-bodies-5000 5000
	scripts/profile.sh current after-2-bodies-5000 5000
	scripts/profile.sh current after-2-bodies-50000 50000
	scripts/profile.sh current after-32-bodies-500 500 32
