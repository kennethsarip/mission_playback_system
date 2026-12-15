# The API, the worker and the migrate job all run this image (compose picks the command).
# Multi-stage: the Rust parser compiles in a full toolchain image, and the runtime ships only
# Python + the parser binary on a slim base, with no compilers, as a non-root user.

FROM rust:1.100 AS parser
WORKDIR /queries
COPY queries .
RUN cargo build --release --locked

FROM python:3.12-slim AS runtime
# No .pyc writes (the root filesystem is read-only in compose), unbuffered logs, quiet pip.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --no-create-home --home-dir /nonexistent \
       --shell /usr/sbin/nologin app
WORKDIR /app
# The lockfile pins every dependency, transitive ones included (`make lock`).
COPY app/requirements.txt .
RUN pip install -r requirements.txt
# settings.QUERY_PARSER_BIN_DEFAULT: ../queries/target/release/ next to app/.
COPY --from=parser /queries/target/release/sedaro-nano-queries /queries/target/release/
COPY app .
USER app
EXPOSE 8000
# gunicorn with threaded workers: each open SSE stream holds a thread (see gunicorn.conf.py).
CMD ["gunicorn", "-c", "gunicorn.conf.py", "app:create_app()"]

# `make profile` only (scripts/profile.sh): py-spy, plus numpy for profiling the original code
# (e221a6f), which imported it. Runs as root, which py-spy needs to trace another process. Never
# built by compose: the default target is the last stage.
FROM runtime AS profile
USER root
RUN pip install py-spy==0.4.4 numpy~=2.5.5

FROM runtime
