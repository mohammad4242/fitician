from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import event
from sqlalchemy.orm import Session

from app.auth.models import User
from app.body_analysis.enums import BodyAnalysisStatus
from app.body_analysis.models import BodyAnalysis
from app.body_photos.enums import BodyPhotoPurpose, BodyPhotoSessionState
from app.body_photos.models import BodyPhotoSession
from app.observability.metrics import MetricsRegistry
from app.observability.queue_metrics import collect_queue_metrics


def test_collect_queue_metrics_aggregates_each_queue_in_single_grouped_query(db: Session) -> None:
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    user = User(id=uuid4(), email="queue-metrics@example.com", password_hash="hash")
    db.add(user)
    db.flush()

    photo_session_1 = BodyPhotoSession(
        id=uuid4(),
        user_id=user.id,
        purpose=BodyPhotoPurpose.PROGRESS_CHECK,
        state=BodyPhotoSessionState.UPLOADED,
    )
    photo_session_2 = BodyPhotoSession(
        id=uuid4(),
        user_id=user.id,
        purpose=BodyPhotoPurpose.PROGRESS_CHECK,
        state=BodyPhotoSessionState.UPLOADED,
    )
    db.add_all([photo_session_1, photo_session_2])
    db.flush()

    queued_job = BodyAnalysis(
        id=uuid4(),
        session_id=photo_session_1.id,
        revision=1,
        provider="fake",
        model_id="fake-v1",
        prompt_version="v1",
        schema_version="v2",
        status=BodyAnalysisStatus.QUEUED,
        attempt_count=1,
        created_at=now - timedelta(seconds=90),
    )
    analyzing_job = BodyAnalysis(
        id=uuid4(),
        session_id=photo_session_2.id,
        revision=1,
        provider="fake",
        model_id="fake-v1",
        prompt_version="v1",
        schema_version="v2",
        status=BodyAnalysisStatus.ANALYZING,
        attempt_count=2,
        created_at=now - timedelta(seconds=30),
    )
    db.add_all([queued_job, analyzing_job])
    db.flush()

    metrics = MetricsRegistry()
    statements: list[str] = []

    def count_query(_conn, _cursor, statement, _parameters, _context, _executemany) -> None:  # type: ignore[no-untyped-def]
        if not statement.lstrip().upper().startswith("SAVEPOINT"):
            statements.append(statement)

    connection = db.connection()
    event.listen(connection, "before_cursor_execute", count_query)
    try:
        collect_queue_metrics(db, metrics, now=now)
    finally:
        event.remove(connection, "before_cursor_execute", count_query)

    assert len(statements) == 3

    rendered = metrics.render()
    assert 'fitician_queue_queued_jobs{queue="body_analysis"} 1' in rendered
    assert 'fitician_queue_processing_jobs{queue="body_analysis"} 1' in rendered
    assert 'fitician_queue_depth{queue="body_analysis"} 2' in rendered
    assert 'fitician_queue_retry_attempts{queue="body_analysis"} 3' in rendered
    assert 'fitician_queue_oldest_job_age_seconds{queue="body_analysis"} 90' in rendered
