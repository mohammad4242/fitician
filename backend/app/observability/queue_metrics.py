from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.observability.metrics import MetricsRegistry


@dataclass(frozen=True)
class _QueueSpec:
    queue: str
    model: Any
    queued_status: str
    processing_status: str
    failed_status: str
    attempts_column: Any


def collect_queue_metrics(
    db: Session,
    metrics: MetricsRegistry,
    *,
    now: datetime | None = None,
) -> None:
    """Populate Prometheus queue gauges using one grouped SQL query per queue."""
    from app.body_analysis.models import BodyAnalysis
    from app.notifications.models import NotificationEventDelivery
    from app.nutrition.models import NutritionFoodPhotoAnalysisJob

    specs = (
        _QueueSpec(
            queue="body_analysis",
            model=BodyAnalysis,
            queued_status="queued",
            processing_status="analyzing",
            failed_status="failed",
            attempts_column=BodyAnalysis.attempt_count,
        ),
        _QueueSpec(
            queue="food_photo",
            model=NutritionFoodPhotoAnalysisJob,
            queued_status="queued",
            processing_status="processing",
            failed_status="failed",
            attempts_column=NutritionFoodPhotoAnalysisJob.attempt_count,
        ),
        _QueueSpec(
            queue="notification_delivery",
            model=NotificationEventDelivery,
            queued_status="pending",
            processing_status="processing",
            failed_status="dead_letter",
            attempts_column=NotificationEventDelivery.attempt_count,
        ),
    )
    current = now or datetime.now(UTC)

    for spec in specs:
        tracked_statuses = (
            spec.queued_status,
            spec.processing_status,
            spec.failed_status,
        )
        rows = db.execute(
            select(
                spec.model.status,
                func.count(),
                func.min(spec.model.created_at),
                func.coalesce(func.sum(spec.attempts_column), 0),
            )
            .where(spec.model.status.in_(tracked_statuses))
            .group_by(spec.model.status)
        ).all()

        counts: dict[str, int] = {}
        oldest_active: datetime | None = None
        total_retries = 0
        for raw_status, count_val, min_created_at, sum_attempts in rows:
            status_key = raw_status.value if hasattr(raw_status, "value") else str(raw_status)
            counts[status_key] = int(count_val or 0)
            total_retries += int(sum_attempts or 0)
            if (
                status_key in {spec.queued_status, spec.processing_status}
                and min_created_at is not None
                and (oldest_active is None or min_created_at < oldest_active)
            ):
                oldest_active = min_created_at

        queued = counts.get(spec.queued_status, 0)
        processing = counts.get(spec.processing_status, 0)
        failed = counts.get(spec.failed_status, 0)
        depth = queued + processing
        age_seconds = (
            max(0.0, (current - oldest_active).total_seconds())
            if oldest_active is not None
            else 0.0
        )

        labels = {"queue": spec.queue}
        metrics.set_labeled_gauge("fitician_queue_depth", labels, float(depth))
        metrics.set_labeled_gauge("fitician_queue_queued_jobs", labels, float(queued))
        metrics.set_labeled_gauge("fitician_queue_processing_jobs", labels, float(processing))
        metrics.set_labeled_gauge("fitician_queue_failed_jobs", labels, float(failed))
        metrics.set_labeled_gauge("fitician_queue_retry_attempts", labels, float(total_retries))
        metrics.set_labeled_gauge("fitician_queue_oldest_job_age_seconds", labels, age_seconds)
