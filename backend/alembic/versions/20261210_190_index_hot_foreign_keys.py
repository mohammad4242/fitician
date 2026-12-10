"""Index foreign keys used by plan, review, and billing workflows."""

from alembic import op

revision = "20261210_190"
down_revision = "20261209_189"
branch_labels = None
depends_on = None

_INDEX_COLUMNS = (
    ("workout_plan_exercises", "exercise_id"),
    ("workout_cycle_sessions", "workout_day_id"),
    ("workout_review_videos", "workout_plan_exercise_id"),
    ("workout_plan_generations", "workout_plan_id"),
    ("program_message_reads", "user_id"),
    ("nutrition_weekly_plan_foods", "food_id"),
    ("nutrition_catalogue_meal_items", "food_id"),
    ("nutrition_consumption_entries", "plan_revision_id"),
    ("nutrition_consumption_entries", "planned_meal_id"),
    ("nutrition_consumption_entries", "food_id"),
    ("nutrition_plan_physician_reviews", "physician_user_id"),
    ("nutrition_lab_requests", "plan_id"),
    ("nutrition_lab_requests", "physician_user_id"),
    ("nutrition_review_audit_events", "review_id"),
    ("nutrition_supplement_orders", "plan_id"),
    ("nutrition_supplement_order_audits", "order_id"),
    ("billing_orders", "access_grant_id"),
    ("access_campaign_redemptions", "access_grant_id"),
)


def upgrade() -> None:
    for table, column in _INDEX_COLUMNS:
        op.create_index(f"ix_{table}_{column}", table, [column])


def downgrade() -> None:
    for table, column in reversed(_INDEX_COLUMNS):
        op.drop_index(f"ix_{table}_{column}", table_name=table)
