FROM rust:1.99 AS builder

RUN mkdir /queries
WORKDIR /queries
COPY queries .

RUN cargo clean
RUN cargo build --release

# Running python
FROM python:3.12 AS runtime

# Create and set working directory
RUN mkdir /app
WORKDIR /app

COPY app/requirements.txt requirements.txt
RUN pip3 install -r requirements.txt

COPY app .

RUN mkdir /queries

COPY --from=builder /queries/target/release/sedaro-nano-queries /queries/target/release/sedaro-nano-queries

# gunicorn with threaded workers: each open SSE stream holds a thread (see gunicorn.conf.py).
CMD [ "gunicorn", "-c", "gunicorn.conf.py", "app:create_app()" ]

# `make profile` only (scripts/profile.sh): py-spy, plus numpy for profiling the original code
# (e221a6f), which imported it. Not built by compose: the default target is the stage below.
FROM runtime AS profile
RUN pip3 install py-spy==0.4.4 numpy~=2.5.5

FROM runtime
