"""Settings shared by the API and the worker, read from the environment (see .env.example)."""

import os

FRAME_BATCH_SIZE_DEFAULT = 100


def frame_batch_size() -> int:
    """Steps per frame batch: the worker's insert size and the SSE stream's event size."""
    value = int(os.environ.get("FRAME_BATCH_SIZE", FRAME_BATCH_SIZE_DEFAULT))
    if value < 1:
        raise ValueError(f"FRAME_BATCH_SIZE must be >= 1, got {value}")
    return value
