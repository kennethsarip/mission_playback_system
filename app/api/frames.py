"""GET /runs/{id}/frames: a run's Series Data, page by page (CLAUDE.md §8).

Frames come back in seq order; `next_seq` is the cursor for the next page. Time filters apply to
t_end (the time of the state) and `stride` thins long runs to every n-th step of every agent.
"""

import uuid
from typing import Any

from flask import Blueprint, abort, request
from pydantic import ValidationError
from sqlalchemy import select

from api import db_session
from api.errors import validation_problem
from api.schemas import FramesQuery
from db.models import Frame, Run

bp = Blueprint("frames", __name__)


def frame_json(frame: Frame) -> dict[str, Any]:
    return {
        "seq": frame.seq,
        "agent_id": frame.agent_id,
        "step": frame.step,
        "t_start": frame.t_start,
        "t_end": frame.t_end,
        "state": frame.state,
    }


@bp.get("/runs/<uuid:run_id>/frames")
def list_frames(run_id: uuid.UUID):
    try:
        query = FramesQuery.model_validate(request.args.to_dict())
    except ValidationError as err:
        raise validation_problem(err) from err
    session = db_session()
    if session.get(Run, run_id) is None:
        abort(404)
    stmt = select(Frame).where(Frame.run_id == run_id)
    if query.after_seq is not None:
        stmt = stmt.where(Frame.seq > query.after_seq)
    if query.from_t is not None:
        stmt = stmt.where(Frame.t_end >= query.from_t)
    if query.to_t is not None:
        stmt = stmt.where(Frame.t_end <= query.to_t)
    if query.agent is not None:
        stmt = stmt.where(Frame.agent_id == query.agent)
    if query.stride > 1:
        stmt = stmt.where(Frame.step % query.stride == 0)
    # One extra row only to learn whether another page exists.
    frames = list(session.scalars(stmt.order_by(Frame.seq).limit(query.limit + 1)))
    page = frames[: query.limit]
    return {
        "frames": [frame_json(f) for f in page],
        "next_seq": page[-1].seq if len(frames) > query.limit else None,
    }
