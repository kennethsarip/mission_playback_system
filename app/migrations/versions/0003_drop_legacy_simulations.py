"""Drop upstream's one-blob-per-run table: /simulation is gone (M9.2), runs and frames replace it.

Revision ID: 0003
Revises: 0002
Create Date: 2026-11-25

Its rows were whole simulations serialized as one string and nothing reads them any more. The
downgrade recreates the empty table so older code can start, but the dropped rows are not restored.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_table("legacy_simulations")


def downgrade() -> None:
    op.create_table(
        "legacy_simulations",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("data", sa.Text(), nullable=False),
    )
