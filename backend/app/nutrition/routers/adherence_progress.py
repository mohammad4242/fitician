from datetime import date

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
)

from app.auth.cookies import require_trusted_origin
from app.auth.dependencies import require_authenticated_mutation
from app.entitlements.enums import EntitlementCode
from app.entitlements.plan_preview import require_full_plan_access
from app.entitlements.service import require_entitlement
from app.nutrition.adherence_service import (
    AdherenceError,
    adaptive_preferences,
    adherence_history,
    confirm_target_update,
)
from app.nutrition.progress_review import confirm_progress, review_progress
from app.nutrition.schemas import (
    NutritionAdaptivePreferencesResponse,
    NutritionAdherenceResponse,
    NutritionProgressConfirmationInput,
    NutritionProgressConfirmationResponse,
    NutritionProgressReviewResponse,
    NutritionTargetUpdateResponse,
    TargetUpdateConfirmationInput,
)

from .shared import NUTRITION_PREFIX, CurrentUser, DatabaseSession

adherence_router = APIRouter(prefix=NUTRITION_PREFIX)
progress_router = APIRouter(prefix=NUTRITION_PREFIX)


@adherence_router.get("/adherence", response_model=NutritionAdherenceResponse)
def read_adherence(
    start: date, end: date, db: DatabaseSession, user: CurrentUser
) -> NutritionAdherenceResponse:
    if end < start or (end - start).days > 366:
        raise HTTPException(status_code=422, detail={"code": "INVALID_DATE_RANGE"})
    return NutritionAdherenceResponse.model_validate(adherence_history(db, user.id, start, end))


@adherence_router.get("/adaptive-preferences", response_model=NutritionAdaptivePreferencesResponse)
def read_adaptive_preferences(
    db: DatabaseSession, user: CurrentUser
) -> NutritionAdaptivePreferencesResponse:
    return NutritionAdaptivePreferencesResponse.model_validate(adaptive_preferences(db, user.id))


@adherence_router.post(
    "/targets/confirm-update",
    response_model=NutritionTargetUpdateResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_confirmed_target(
    payload: TargetUpdateConfirmationInput, db: DatabaseSession, user: CurrentUser
) -> NutritionTargetUpdateResponse:
    try:
        return NutritionTargetUpdateResponse.model_validate(
            confirm_target_update(db, user.id, payload.requested_goal, payload.confirmed)
        )
    except AdherenceError as error:
        raise HTTPException(status_code=409, detail={"code": error.code}) from None


@progress_router.get("/progress-review", response_model=NutritionProgressReviewResponse)
def read_progress_review(db: DatabaseSession, user: CurrentUser) -> NutritionProgressReviewResponse:
    return review_progress(db, user.id)


@progress_router.post(
    "/progress-review/confirm",
    response_model=NutritionProgressConfirmationResponse,
    dependencies=[Depends(require_authenticated_mutation)],
)
def confirm_progress_review(
    payload: NutritionProgressConfirmationInput, db: DatabaseSession, user: CurrentUser
) -> NutritionProgressConfirmationResponse:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    require_entitlement(db, user.id, EntitlementCode.NUTRITION_PLAN_MANAGE)
    try:
        return confirm_progress(
            db, user.id, payload.expected_plan_id, payload.signature, payload.confirmed
        )
    except AdherenceError as error:
        raise HTTPException(409, detail={"code": error.code}) from None
