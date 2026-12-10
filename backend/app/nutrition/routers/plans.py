import io
from decimal import Decimal
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    status,
)
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.auth.cookies import require_trusted_origin
from app.auth.dependencies import require_authenticated_mutation
from app.entitlements.enums import EntitlementCode
from app.entitlements.generation_requests import GenerationRequestKey
from app.entitlements.plan_preview import has_full_plan_access, require_full_plan_access
from app.entitlements.service import require_entitlement, resolve_access_snapshot
from app.nutrition.clinical_service import (
    ClinicalError,
    physician_medical_context,
)
from app.nutrition.exceptions import (
    NutritionPlanStartConflictError,
    NutritionPlanStartNotFoundError,
    PlanSelectionInvalidError,
    SafetyDecisionNotFoundError,
    StructuredExerciseRequiredError,
    WeeklyPlanBundleNotFoundError,
)
from app.nutrition.pdf import render_nutrition_plan_pdf
from app.nutrition.physician_changes import get_member_physician_plan_changes
from app.nutrition.plan_editing import (
    PlanEditError,
    confirm_remove_meal,
    confirm_replace_food,
    confirm_replace_meal,
    food_replacement_options,
    meal_feedback,
    meal_replacement_options,
    partial_regenerate,
    physician_action,
    physician_adjust_food_quantity,
    physician_plan,
    physician_remove_meal,
    physician_replace_food,
    preview_remove_meal,
    preview_replace_food,
    preview_replace_meal,
    save_feedback,
    set_meal_lock,
    shopping_list,
)
from app.nutrition.plan_lifecycle_service import start_nutrition_plan
from app.nutrition.plan_preview import preview_bundle, preview_weekly_plan
from app.nutrition.plan_service import (
    ActiveWeeklyPlanNotFoundError,
    WeeklyPlanNotFoundError,
    active_weekly_plan,
    generate_weekly_plan,
    latest_plan_bundle,
    latest_weekly_plan,
    select_bundle_plan,
    weekly_plan_by_id,
    weekly_plan_history,
)
from app.nutrition.schemas import (
    FoodReplacementOptionsResponse,
    FoodReplacementPreviewResponse,
    MealFeedbackInput,
    MealFeedbackUpdateResponse,
    MealLockInput,
    MealLockResponse,
    MealRemovalPreviewResponse,
    MealReplacementOptionsResponse,
    MealReplacementPreviewResponse,
    NutritionPlanStartRequest,
    PartialRegenerationInput,
    PhysicianFoodQuantityInput,
    PhysicianMedicalContextResponse,
    PhysicianPlanActionInput,
    PhysicianPlanChangesResponse,
    PlanBundleSelectInput,
    PlanBundleSelectResponse,
    RemoveMealConfirmationInput,
    ReplaceFoodInput,
    ReplaceMealInput,
    ShoppingListResponse,
    WeeklyPlanFeedbackResponse,
    WeeklyPlanGenerationResponse,
    WeeklyPlanHistoryItemResponse,
    WeeklyPlanResponse,
)
from app.observability.diagnostics_runtime import set_stage

from .clinical_supplements import _clinical_error
from .shared import NUTRITION_PREFIX, CurrentUser, DatabaseSession, _domain_error

router = APIRouter(prefix=NUTRITION_PREFIX)


def _member_weekly_plan(db: Session, user_id: UUID, plan: WeeklyPlanResponse) -> WeeklyPlanResponse:
    if has_full_plan_access(db, user_id, EntitlementCode.NUTRITION_PLAN_GENERATE):
        return plan
    return preview_weekly_plan(plan)


@router.post(
    "/plans",
    response_model=WeeklyPlanGenerationResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
def generate_plan(
    db: DatabaseSession,
    user: CurrentUser,
    idempotency_key: GenerationRequestKey = None,
    new_version: bool = False,
) -> WeeklyPlanGenerationResponse:
    set_stage("entitlement_check", component="nutrition_engine")
    access = resolve_access_snapshot(db, user.id)
    preview = not has_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    if new_version:
        require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
        require_entitlement(db, user.id, EntitlementCode.NUTRITION_PLAN_MANAGE)
    try:
        result = generate_weekly_plan(
            db,
            user.id,
            physician_review_allowed=access.has(EntitlementCode.NUTRITION_PHYSICIAN_REVIEW),
            preview=preview,
            idempotency_key=idempotency_key,
            new_version=new_version,
        )
        return (
            result
            if has_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
            else preview_bundle(result)
        )
    except SafetyDecisionNotFoundError:
        raise _domain_error(
            "SAFETY_SCREEN_REQUIRED", "پیش از ساخت برنامه، ارزیابی ایمنی را کامل کنید."
        ) from None
    except StructuredExerciseRequiredError:
        raise _domain_error(
            "STRUCTURED_EXERCISE_REQUIRED",
            "اطلاعات تمرین برای محاسبه برنامه لازم است.",
        ) from None


@router.post(
    "/plan-bundles/{bundle_id}/select",
    response_model=PlanBundleSelectResponse,
    dependencies=[Depends(require_authenticated_mutation)],
)
def select_plan_in_bundle(
    bundle_id: str,
    payload: PlanBundleSelectInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> PlanBundleSelectResponse:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    access = require_entitlement(db, user.id, EntitlementCode.NUTRITION_PLAN_MANAGE)
    try:
        bundle_uuid = UUID(bundle_id)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "PLAN_BUNDLE_NOT_FOUND", "message": "بسته برنامه غذایی پیدا نشد."},
        ) from None

    chosen_plan_id = payload.plan_id or payload.selected_plan_id
    chosen_role = payload.plan_role or payload.selected_plan_role

    try:
        return select_bundle_plan(
            db,
            user_id=user.id,
            bundle_id=bundle_uuid,
            plan_id=chosen_plan_id,
            plan_role=chosen_role,
            physician_review_allowed=access.has(EntitlementCode.NUTRITION_PHYSICIAN_REVIEW),
        )
    except WeeklyPlanBundleNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "PLAN_BUNDLE_NOT_FOUND", "message": "بسته برنامه غذایی پیدا نشد."},
        ) from None
    except PlanSelectionInvalidError:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "PLAN_SELECTION_INVALID"},
        ) from None


@router.get("/plan-bundles/latest", response_model=WeeklyPlanGenerationResponse | None)
def read_latest_plan_bundle(
    db: DatabaseSession, user: CurrentUser
) -> WeeklyPlanGenerationResponse | None:
    try:
        bundle = latest_plan_bundle(db, user.id)
        if bundle is not None and not has_full_plan_access(
            db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE
        ):
            return preview_bundle(bundle)
        return bundle
    except NutritionPlanStartConflictError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": error.code, "message": error.message},
        ) from None


@router.get("/plans/latest", response_model=WeeklyPlanResponse)
def read_latest_plan(db: DatabaseSession, user: CurrentUser) -> WeeklyPlanResponse:
    try:
        return _member_weekly_plan(db, user.id, latest_weekly_plan(db, user.id))
    except NutritionPlanStartConflictError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": error.code, "message": error.message},
        ) from None
    except WeeklyPlanNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "code": "NUTRITION_PLAN_NOT_FOUND",
                "message": "هنوز برنامه غذایی هفتگی ساخته نشده است.",
            },
        ) from None


@router.get("/plans/active", response_model=WeeklyPlanResponse)
def read_active_plan(db: DatabaseSession, user: CurrentUser) -> WeeklyPlanResponse:
    try:
        return _member_weekly_plan(db, user.id, active_weekly_plan(db, user.id))
    except NutritionPlanStartConflictError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": error.code, "message": error.message},
        ) from None
    except ActiveWeeklyPlanNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "code": "ACTIVE_NUTRITION_PLAN_NOT_FOUND",
                "message": "هنوز برنامه تأییدشده و فعالی وجود ندارد.",
            },
        ) from None


@router.post(
    "/plans/{plan_id}/start",
    response_model=WeeklyPlanResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def start_plan(
    plan_id: UUID,
    payload: NutritionPlanStartRequest,
    db: DatabaseSession,
    user: CurrentUser,
) -> WeeklyPlanResponse:
    try:
        plan = start_nutrition_plan(
            db,
            user_id=user.id,
            plan_id=plan_id,
            start_date=payload.start_date,
            timezone_name=payload.timezone,
        )
        return _member_weekly_plan(db, user.id, plan)
    except NutritionPlanStartNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "code": "NUTRITION_PLAN_NOT_FOUND",
                "message": "نسخه برنامه غذایی پیدا نشد.",
            },
        ) from None
    except NutritionPlanStartConflictError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": error.code, "message": error.message},
        ) from None


@router.get("/plans/history", response_model=list[WeeklyPlanHistoryItemResponse])
def read_plan_history(
    db: DatabaseSession, user: CurrentUser
) -> list[WeeklyPlanHistoryItemResponse]:
    history = weekly_plan_history(db, user.id)
    if has_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE):
        return history
    return [
        item.model_copy(update={"weekly_cost_irr": 0, "budget_status": "unavailable"})
        for item in history
    ]


@router.get("/plans/{plan_id}", response_model=WeeklyPlanResponse)
def read_plan_revision(
    plan_id: str,
    db: DatabaseSession,
    user: CurrentUser,
) -> WeeklyPlanResponse:
    try:
        return _member_weekly_plan(db, user.id, weekly_plan_by_id(db, user.id, UUID(plan_id)))
    except NutritionPlanStartConflictError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": error.code, "message": error.message},
        ) from None
    except (ValueError, WeeklyPlanNotFoundError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "code": "NUTRITION_PLAN_NOT_FOUND",
                "message": "نسخه برنامه غذایی پیدا نشد.",
            },
        ) from None


@router.get("/plans/{plan_id}/physician-changes", response_model=PhysicianPlanChangesResponse)
def read_plan_physician_changes(
    plan_id: str,
    db: DatabaseSession,
    user: CurrentUser,
) -> PhysicianPlanChangesResponse:
    try:
        return get_member_physician_plan_changes(db, user.id, UUID(plan_id))
    except PlanEditError as error:
        raise _plan_edit_error(error) from None
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "code": "NUTRITION_PLAN_NOT_FOUND",
                "message": "نسخه برنامه غذایی پیدا نشد.",
            },
        ) from None


@router.get(
    "/plans/{plan_id}/pdf",
    responses={status.HTTP_200_OK: {"content": {"application/pdf": {}}}},
)
def download_nutrition_plan_pdf(
    plan_id: str,
    db: DatabaseSession,
    user: CurrentUser,
) -> StreamingResponse:
    try:
        plan = weekly_plan_by_id(db, user.id, UUID(plan_id))
    except NutritionPlanStartConflictError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": error.code, "message": error.message},
        ) from None
    except (ValueError, WeeklyPlanNotFoundError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "code": "NUTRITION_PLAN_NOT_FOUND",
                "message": "نسخه برنامه غذایی پیدا نشد.",
            },
        ) from None

    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    content = render_nutrition_plan_pdf(plan)
    return StreamingResponse(
        io.BytesIO(content),
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="fitician-nutrition-plan-{plan.id}.pdf"'
        },
    )


def _plan_edit_error(error: PlanEditError) -> HTTPException:
    status_code = (
        status.HTTP_404_NOT_FOUND if error.code.endswith("NOT_FOUND") else status.HTTP_409_CONFLICT
    )
    if error.code == "PHYSICIAN_ROLE_REQUIRED":
        status_code = status.HTTP_403_FORBIDDEN
    messages = {
        "PLAN_EDIT_NUTRITION_CONSTRAINT_VIOLATION": (
            "این تغییر تعادل یا ایمنی برنامه غذایی را به هم می‌زند. "
            "جایگزین دیگری انتخاب کن یا با متخصص بررسی کن."
        ),
        "FOOD_REPLACEMENT_INCOMPATIBLE": (
            "این دو غذا نقش تغذیه‌ای یکسانی ندارند؛ جایگزین مناسب دیگری انتخاب کن."
        ),
        "FOOD_PORTION_OUTSIDE_BOUNDS": "مقدار پیشنهادی خارج از اندازه قابل‌قبول این غذاست.",
        "PLAN_REVIEW_IN_PROGRESS": (
            "این نسخه در حال بررسی پزشک است و تا پایان بررسی نمی‌توان وعده‌های آن را تغییر داد."
        ),
        "STALE_PLAN_REVISION": (
            "نسخه برنامه تغییر کرده است. صفحه را به‌روزرسانی کن و دوباره تلاش کن."
        ),
        "NUTRITION_PLAN_MEDICAL_CONTEXT_CHANGED": (
            "اطلاعات پزشکی پس از تولید این برنامه تغییر کرده است؛ این نسخه قابل تأیید نیست."
        ),
        "NUTRITION_PLAN_SAFETY_BLOCKED": (
            "با توجه به اطلاعات پزشکی فعلی، تأیید این برنامه مجاز نیست."
        ),
        "MEAL_NOT_FOUND": "وعده موردنظر دیگر در این نسخه وجود ندارد.",
        "MEAL_LOCKED": "این وعده قفل است و ابتدا باید قفل آن را باز کنی.",
        "INCOMPATIBLE_MEAL_REPLACEMENT": "این وعده جایگزین با نقش وعده سازگار نیست.",
        "FOOD_REPLACEMENT_NOT_FOUND": "ماده غذایی انتخاب‌شده دیگر برای این جایگزینی در دسترس نیست.",
    }
    return HTTPException(
        status_code=status_code,
        detail={
            "code": error.code,
            "message": messages.get(error.code, "عملیات برنامه غذایی انجام نشد."),
        },
    )


@router.get("/plans/{plan_id}/feedback", response_model=WeeklyPlanFeedbackResponse)
def read_meal_feedback(
    plan_id: UUID, db: DatabaseSession, user: CurrentUser
) -> WeeklyPlanFeedbackResponse:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    try:
        return WeeklyPlanFeedbackResponse.model_validate(meal_feedback(db, user.id, plan_id))
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.get(
    "/plans/{plan_id}/meal-replacement-options",
    response_model=MealReplacementOptionsResponse,
)
def read_meal_replacement_options(
    plan_id: UUID, meal_id: UUID, db: DatabaseSession, user: CurrentUser
) -> dict[str, object]:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    try:
        return meal_replacement_options(db, user.id, plan_id, meal_id)
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.get(
    "/plans/{plan_id}/food-replacement-options",
    response_model=FoodReplacementOptionsResponse,
)
def read_food_replacement_options(
    plan_id: UUID, meal_id: UUID, food_id: UUID, db: DatabaseSession, user: CurrentUser
) -> dict[str, object]:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    try:
        return food_replacement_options(db, user.id, plan_id, meal_id, food_id)
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.get("/plans/{plan_id}/shopping-list", response_model=ShoppingListResponse)
def read_shopping_list(
    plan_id: UUID, db: DatabaseSession, user: CurrentUser
) -> ShoppingListResponse:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    try:
        return ShoppingListResponse.model_validate(shopping_list(db, user.id, plan_id))
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.put(
    "/plans/{plan_id}/meals/{meal_id}/lock",
    response_model=MealLockResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_meal_lock(
    plan_id: UUID, meal_id: UUID, payload: MealLockInput, db: DatabaseSession, user: CurrentUser
) -> MealLockResponse:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    require_entitlement(db, user.id, EntitlementCode.NUTRITION_PLAN_MANAGE)
    try:
        return MealLockResponse.model_validate(
            set_meal_lock(db, user.id, plan_id, meal_id, payload.is_locked)
        )
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.put(
    "/plans/{plan_id}/meals/{meal_id}/feedback",
    response_model=MealFeedbackUpdateResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_meal_feedback(
    plan_id: UUID, meal_id: UUID, payload: MealFeedbackInput, db: DatabaseSession, user: CurrentUser
) -> MealFeedbackUpdateResponse:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    require_entitlement(db, user.id, EntitlementCode.NUTRITION_PLAN_MANAGE)
    try:
        return MealFeedbackUpdateResponse.model_validate(
            save_feedback(db, user.id, plan_id, meal_id, payload.feedback_type, payload.notes)
        )
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.post(
    "/plans/{plan_id}/edits/remove-meal/preview",
    response_model=MealRemovalPreviewResponse,
)
def preview_meal_removal(
    plan_id: UUID, meal_id: UUID, db: DatabaseSession, user: CurrentUser
) -> MealRemovalPreviewResponse:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    access = require_entitlement(db, user.id, EntitlementCode.NUTRITION_PLAN_MANAGE)
    try:
        return MealRemovalPreviewResponse.model_validate(
            preview_remove_meal(
                db,
                user.id,
                plan_id,
                meal_id,
                physician_review_allowed=access.has(EntitlementCode.NUTRITION_PHYSICIAN_REVIEW),
            )
        )
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.post(
    "/plans/{plan_id}/edits/remove-meal/confirm",
    response_model=WeeklyPlanResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def confirm_meal_removal(
    plan_id: UUID, payload: RemoveMealConfirmationInput, db: DatabaseSession, user: CurrentUser
) -> WeeklyPlanResponse:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    access = require_entitlement(db, user.id, EntitlementCode.NUTRITION_PLAN_MANAGE)
    try:
        return confirm_remove_meal(
            db,
            user.id,
            plan_id,
            payload.expected_plan_revision_id,
            payload.meal_id,
            physician_review_allowed=access.has(EntitlementCode.NUTRITION_PHYSICIAN_REVIEW),
        )
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.post(
    "/plans/{plan_id}/edits/replace-meal/preview",
    response_model=MealReplacementPreviewResponse,
)
def preview_meal_replacement(
    plan_id: UUID, payload: ReplaceMealInput, db: DatabaseSession, user: CurrentUser
) -> MealReplacementPreviewResponse:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    access = require_entitlement(db, user.id, EntitlementCode.NUTRITION_PLAN_MANAGE)
    try:
        return MealReplacementPreviewResponse.model_validate(
            preview_replace_meal(
                db,
                user.id,
                plan_id,
                payload.meal_id,
                payload.replacement_meal_id,
                physician_review_allowed=access.has(EntitlementCode.NUTRITION_PHYSICIAN_REVIEW),
            )
        )
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.post(
    "/plans/{plan_id}/edits/replace-meal/confirm",
    response_model=WeeklyPlanResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def confirm_meal_replacement(
    plan_id: UUID, payload: ReplaceMealInput, db: DatabaseSession, user: CurrentUser
) -> WeeklyPlanResponse:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    access = require_entitlement(db, user.id, EntitlementCode.NUTRITION_PLAN_MANAGE)
    try:
        return confirm_replace_meal(
            db,
            user.id,
            plan_id,
            payload.expected_plan_revision_id,
            payload.meal_id,
            payload.replacement_meal_id,
            physician_review_allowed=access.has(EntitlementCode.NUTRITION_PHYSICIAN_REVIEW),
        )
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.post(
    "/plans/{plan_id}/edits/replace-food/preview",
    response_model=FoodReplacementPreviewResponse,
)
def preview_food_replacement(
    plan_id: UUID, payload: ReplaceFoodInput, db: DatabaseSession, user: CurrentUser
) -> FoodReplacementPreviewResponse:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    access = require_entitlement(db, user.id, EntitlementCode.NUTRITION_PLAN_MANAGE)
    try:
        return FoodReplacementPreviewResponse.model_validate(
            preview_replace_food(
                db,
                user.id,
                plan_id,
                payload.meal_id,
                payload.food_id,
                payload.replacement_food_id,
                physician_review_allowed=access.has(EntitlementCode.NUTRITION_PHYSICIAN_REVIEW),
            )
        )
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.post(
    "/plans/{plan_id}/edits/replace-food/confirm",
    response_model=WeeklyPlanResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def confirm_food_replacement(
    plan_id: UUID, payload: ReplaceFoodInput, db: DatabaseSession, user: CurrentUser
) -> WeeklyPlanResponse:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    access = require_entitlement(db, user.id, EntitlementCode.NUTRITION_PLAN_MANAGE)
    try:
        return confirm_replace_food(
            db,
            user.id,
            plan_id,
            payload.expected_plan_revision_id,
            payload.meal_id,
            payload.food_id,
            payload.replacement_food_id,
            physician_review_allowed=access.has(EntitlementCode.NUTRITION_PHYSICIAN_REVIEW),
        )
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.post(
    "/plans/{plan_id}/edits/partial-regenerate",
    response_model=WeeklyPlanResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def regenerate_plan_partially(
    plan_id: UUID, payload: PartialRegenerationInput, db: DatabaseSession, user: CurrentUser
) -> WeeklyPlanResponse:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    access = require_entitlement(db, user.id, EntitlementCode.NUTRITION_PLAN_MANAGE)
    try:
        return partial_regenerate(
            db,
            user.id,
            plan_id,
            payload.expected_plan_revision_id,
            payload.day_indexes,
            physician_review_allowed=access.has(EntitlementCode.NUTRITION_PHYSICIAN_REVIEW),
        )
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.post(
    "/physician/plans/{plan_id}/action",
    response_model=WeeklyPlanResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def review_plan(
    plan_id: UUID, payload: PhysicianPlanActionInput, db: DatabaseSession, user: CurrentUser
) -> WeeklyPlanResponse:
    try:
        return physician_action(
            db,
            user.id,
            plan_id,
            payload.expected_plan_revision_id,
            payload.action,
            payload.notes,
            payload.internal_notes,
        )
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.get("/physician/plans/{plan_id}", response_model=WeeklyPlanResponse)
def read_physician_plan(
    plan_id: UUID, db: DatabaseSession, user: CurrentUser
) -> WeeklyPlanResponse:
    try:
        return physician_plan(db, user.id, plan_id)
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.get(
    "/physician/plans/{plan_id}/medical-context",
    response_model=PhysicianMedicalContextResponse,
)
def read_physician_medical_context(
    plan_id: UUID, db: DatabaseSession, user: CurrentUser
) -> PhysicianMedicalContextResponse:
    try:
        return PhysicianMedicalContextResponse.model_validate(
            physician_medical_context(db, user.id, plan_id)
        )
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.post(
    "/physician/plans/{plan_id}/edits/remove-meal",
    response_model=WeeklyPlanResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def physician_edit_remove_meal(
    plan_id: UUID,
    payload: RemoveMealConfirmationInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> WeeklyPlanResponse:
    try:
        return physician_remove_meal(
            db, user.id, plan_id, payload.expected_plan_revision_id, payload.meal_id
        )
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.post(
    "/physician/plans/{plan_id}/edits/food-quantity",
    response_model=WeeklyPlanResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def physician_edit_food_quantity(
    plan_id: UUID,
    payload: PhysicianFoodQuantityInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> WeeklyPlanResponse:
    try:
        return physician_adjust_food_quantity(
            db,
            user.id,
            plan_id,
            payload.expected_plan_revision_id,
            payload.meal_id,
            payload.food_id,
            Decimal(str(payload.grams)),
        )
    except PlanEditError as error:
        raise _plan_edit_error(error) from None


@router.post(
    "/physician/plans/{plan_id}/edits/replace-food",
    response_model=WeeklyPlanResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def physician_edit_food_replacement(
    plan_id: UUID,
    payload: ReplaceFoodInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> WeeklyPlanResponse:
    try:
        return physician_replace_food(
            db,
            user.id,
            plan_id,
            payload.expected_plan_revision_id,
            payload.meal_id,
            payload.food_id,
            payload.replacement_food_id,
        )
    except PlanEditError as error:
        raise _plan_edit_error(error) from None
