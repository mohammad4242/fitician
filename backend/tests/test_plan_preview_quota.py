from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session

from app.auth.models import User
from app.entitlements.exceptions import EntitlementRequiredError
from app.entitlements.models import EntitlementUsageEvent
from app.entitlements.plan_preview import (
    NUTRITION,
    TRAINING,
    consume_plan_preview,
    require_preview_available,
)
from tests.conftest import TEST_DATABASE_URL


@pytest.mark.parametrize("entitlement", [TRAINING, NUTRITION])
def test_preview_quota_is_transactional_and_serializes_concurrent_requests(entitlement):
    engine = create_engine(TEST_DATABASE_URL)
    try:
        with Session(engine) as db, db.begin():
            user = User(email=f"preview-quota-{uuid4()}@example.com", password_hash="fixture")
            db.add(user)
            db.flush()
            user_id = user.id

        with Session(engine) as db:
            consume_plan_preview(db, user_id, entitlement)
            db.rollback()

        start = Barrier(2)

        def generate():
            with Session(engine) as db:
                start.wait(timeout=10)
                try:
                    consume_plan_preview(db, user_id, entitlement)
                    db.commit()
                except EntitlementRequiredError:
                    return False
                return True

        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(lambda _: generate(), range(2)))
        assert sorted(outcomes) == [False, True]

        with Session(engine) as db:
            assert (
                db.scalar(
                    select(func.count())
                    .select_from(EntitlementUsageEvent)
                    .where(EntitlementUsageEvent.user_id == user_id)
                )
                == 1
            )
        with Session(engine) as db, db.begin():
            user = db.get(User, user_id)
            assert user is not None
            db.delete(user)
    finally:
        engine.dispose()


def test_member_can_use_one_preview_in_each_product(db):
    user = User(email=f"independent-previews-{uuid4()}@example.com", password_hash="fixture")
    db.add(user)
    db.flush()

    consume_plan_preview(db, user.id, TRAINING)
    db.flush()
    with pytest.raises(EntitlementRequiredError):
        require_preview_available(db, user.id, TRAINING)

    consume_plan_preview(db, user.id, NUTRITION)
    db.flush()
    with pytest.raises(EntitlementRequiredError):
        require_preview_available(db, user.id, NUTRITION)
