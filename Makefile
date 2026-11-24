# One entry point for local checks. `make check` runs every CI job except the Docker build (`make build`).
# Python runs through uv pinned to 3.12 (matches the container), so no virtualenv setup is needed.

PY := uv run --quiet --no-project --python 3.12 --with-requirements requirements.txt --with-requirements requirements-dev.txt

.PHONY: check lint test audit build up down fmt lint-py lint-rust lint-web test-py test-rust test-web parser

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

test-py: parser
	cd app && $(PY) pytest

test-web:
	cd web && npm test

audit:
	cd app && $(PY) pip-audit -r requirements.txt
	cd web && npm audit --audit-level=high
	cd queries && cargo audit

fmt:
	cd app && $(PY) ruff format . && $(PY) ruff check --fix --exit-zero .
	cd queries && cargo fmt

build:
	docker compose build

# --renew-anon-volumes: the web container keeps node_modules in an anonymous volume, which would
# otherwise survive rebuilds and keep serving stale packages after a dependency change.
up:
	docker compose up --build --renew-anon-volumes

down:
	docker compose down
