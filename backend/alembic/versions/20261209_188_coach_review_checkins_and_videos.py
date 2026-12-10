"""Add workout review video submissions and explicit check-in/video message references."""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261209_188"
down_revision = "20261123_176"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "workout_review_videos",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column(
            "review_id",
            sa.Uuid(),
            sa.ForeignKey("workout_plan_reviews.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "plan_id",
            sa.Uuid(),
            sa.ForeignKey("workout_plans.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "workout_plan_exercise_id",
            sa.Uuid(),
            sa.ForeignKey("workout_plan_exercises.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("request_id", sa.Uuid(), nullable=False),
        sa.Column("storage_key", sa.String(length=255), nullable=False),
        sa.Column("content_type", sa.String(length=64), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("duration_seconds", sa.Integer(), nullable=True),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("member_note", sa.String(length=500), nullable=True),
        sa.Column(
            "status",
            sa.String(length=32),
            nullable=False,
            server_default="pending_review",
        ),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint(
            "user_id",
            "request_id",
            name="uq_workout_review_videos_user_request",
        ),
        sa.CheckConstraint("size_bytes > 0", name="ck_workout_review_videos_size_positive"),
        sa.CheckConstraint(
            "duration_seconds IS NULL OR duration_seconds >= 0",
            name="ck_workout_review_videos_duration_non_negative",
        ),
        sa.CheckConstraint(
            "status IN ('pending_review', 'reviewed')",
            name="ck_workout_review_videos_status_values",
        ),
        sa.CheckConstraint(
            "member_note IS NULL OR char_length(member_note) <= 500",
            name="ck_workout_review_videos_member_note_length",
        ),
    )
    op.create_index("ix_workout_review_videos_review_id", "workout_review_videos", ["review_id"])
    op.create_index("ix_workout_review_videos_plan_id", "workout_review_videos", ["plan_id"])
    op.create_index("ix_workout_review_videos_user_id", "workout_review_videos", ["user_id"])

    op.add_column(
        "program_messages",
        sa.Column(
            "check_in_id",
            sa.Uuid(),
            sa.ForeignKey("workout_cycle_weekly_check_ins.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "program_messages",
        sa.Column(
            "video_submission_id",
            sa.Uuid(),
            sa.ForeignKey("workout_review_videos.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index("ix_program_messages_check_in_id", "program_messages", ["check_in_id"])
    op.create_index(
        "ix_program_messages_video_submission_id", "program_messages", ["video_submission_id"]
    )
    op.create_check_constraint(
        "ck_program_message_single_target",
        "program_messages",
        "NOT (check_in_id IS NOT NULL AND video_submission_id IS NOT NULL)",
    )
    op.create_check_constraint(
        "ck_program_message_target_requires_workout_review",
        "program_messages",
        "(check_in_id IS NULL AND video_submission_id IS NULL) OR workout_review_id IS NOT NULL",
    )


def downgrade() -> None:
    op.drop_constraint(
        "ck_program_message_target_requires_workout_review",
        "program_messages",
        type_="check",
    )
    op.drop_constraint(
        "ck_program_message_single_target",
        "program_messages",
        type_="check",
    )
    op.drop_index("ix_program_messages_video_submission_id", table_name="program_messages")
    op.drop_index("ix_program_messages_check_in_id", table_name="program_messages")
    op.drop_column("program_messages", "video_submission_id")
    op.drop_column("program_messages", "check_in_id")

    op.drop_index("ix_workout_review_videos_user_id", table_name="workout_review_videos")
    op.drop_index("ix_workout_review_videos_plan_id", table_name="workout_review_videos")
    op.drop_index("ix_workout_review_videos_review_id", table_name="workout_review_videos")
    op.drop_table("workout_review_videos")
