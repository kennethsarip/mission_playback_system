"""Settings shared by the API and the worker, read from the environment (see .env.example)."""

import os
from pathlib import Path

FRAME_BATCH_SIZE_DEFAULT = 100


def frame_batch_size() -> int:
    """Steps per frame batch: the worker's insert size and the SSE stream's event size."""
    value = int(os.environ.get("FRAME_BATCH_SIZE", FRAME_BATCH_SIZE_DEFAULT))
    if value < 1:
        raise ValueError(f"FRAME_BATCH_SIZE must be >= 1, got {value}")
    return value


# Where `cargo build --release` puts the parser, relative to this file (app/ → ../queries/…), so
# the simulator finds it from any working directory. The containers use the same layout.
QUERY_PARSER_BIN_DEFAULT = (
    Path(__file__).resolve().parent.parent
    / "queries"
    / "target"
    / "release"
    / "sedaro-nano-queries"
)


def query_parser_bin() -> str:
    """Path to the Rust query parser binary (QUERY_PARSER_BIN overrides the build location)."""
    return os.environ.get("QUERY_PARSER_BIN") or str(QUERY_PARSER_BIN_DEFAULT)
