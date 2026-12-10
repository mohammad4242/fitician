"""add specialist_user_id to program_messages and baseline_plan_id to nutrition reviews

Revision ID: 20261209_189
Revises: 20261209_188
Create Date: 2026-12-09 22:40:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261209_189"
down_revision: str | None = "20261209_188"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "program_messages",
        sa.Column(
            "specialist_user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index(
        "ix_program_messages_specialist_user_id",
        "program_messages",
        ["specialist_user_id"],
    )
    op.execute(
        """
        UPDATE program_messages AS m
        SET specialist_user_id = r.claimed_by_user_id
        FROM workout_plan_reviews AS r
        WHERE m.workout_review_id = r.id
          AND m.specialist_user_id IS NULL
          AND r.claimed_by_user_id IS NOT NULL
        """
    )
    op.execute(
        """
        UPDATE program_messages AS m
        SET specialist_user_id = r.physician_user_id
        FROM nutrition_plan_physician_reviews AS r
        WHERE m.nutrition_review_id = r.id
          AND m.specialist_user_id IS NULL
          AND r.physician_user_id IS NOT NULL
        """
    )

    op.add_column(
        "nutrition_plan_physician_reviews",
        sa.Column(
            "baseline_plan_id",
            sa.Uuid(),
            sa.ForeignKey("nutrition_weekly_plans.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index(
        "ix_nutrition_plan_physician_reviews_baseline_plan_id",
        "nutrition_plan_physician_reviews",
        ["baseline_plan_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_nutrition_plan_physician_reviews_baseline_plan_id",
        table_name="nutrition_plan_physician_reviews",
    )
    op.drop_column("nutrition_plan_physician_reviews", "baseline_plan_id")
    op.drop_index("ix_program_messages_specialist_user_id", table_name="program_messages")
    op.drop_column("program_messages", "specialist_user_id")
