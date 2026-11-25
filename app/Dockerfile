FROM rust:1.99 AS builder

RUN mkdir /queries
WORKDIR /queries
COPY queries .

RUN cargo clean
RUN cargo build --release

# Running python
FROM python:3.12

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