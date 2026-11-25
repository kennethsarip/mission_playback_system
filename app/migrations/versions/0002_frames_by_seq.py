"""Frames: page by seq, filter by t_end, record each agent's step number.

Revision ID: 0002
Revises: 0001
Create Date: 2026-11-24

seq is unique per run (run-wide numbering since M3), so (run_id, seq) is the natural key and the
order the API pages and streams in. Time filters use t_end (the time of the state). `step` is the
agent's step number (0 = initial state); existing rows are backfilled from their order.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("frames", sa.Column("step", sa.Integer(), nullable=True))
    op.execute(
        """
        UPDATE frames AS f SET step = numbered.n - 1
        FROM (
            SELECT run_id, seq,
                   row_number() OVER (PARTITION BY run_id, agent_id ORDER BY seq) AS n
            FROM frames
        ) AS numbered
        WHERE f.run_id = numbered.run_id AND f.seq = numbered.seq
        """
    )
    op.alter_column("frames", "step", nullable=False)
    op.drop_constraint("frames_pkey", "frames", type_="primary")
    op.create_primary_key("frames_pkey", "frames", ["run_id", "seq"])
    op.drop_index("ix_frames_run_id_t_start", table_name="frames")
    op.create_index("ix_frames_run_id_t_end", "frames", ["run_id", "t_end"])


def downgrade() -> None:
    op.drop_index("ix_frames_run_id_t_end", table_name="frames")
    op.create_index("ix_frames_run_id_t_start", "frames", ["run_id", "t_start"])
    op.drop_constraint("frames_pkey", "frames", type_="primary")
    op.create_primary_key("frames_pkey", "frames", ["run_id", "agent_id", "seq"])
    op.drop_column("frames", "step")
