from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Response,
    status,
)

from app.auth.cookies import require_trusted_origin
from app.nutrition.estimate_service import (
    create_estimate,
    current_estimate,
    get_structured_exercise,
    save_structured_exercise,
)
from app.nutrition.exceptions import (
    DietaryPatternNotSupportedV1Error,
    GoalReselectionRequiredDomainError,
    NutritionCatalogueTargetError,
    NutritionEstimateBlockedError,
    NutritionEstimateNotFoundError,
    NutritionOnboardingBlockedError,
    NutritionProductModeError,
    NutritionProfileNotFoundError,
    NutritionTargetInfeasibleDomainError,
    SafetyDecisionNotFoundError,
    SafetyRevisionConflictError,
    SafetyScreenRequiredError,
    SharedProfileRequiredError,
    StructuredExerciseRequiredError,
)
from app.nutrition.schemas import (
    NutritionEstimateResponse,
    NutritionProfileInput,
    NutritionProfileResponse,
    PhysicianReviewRequirementResponse,
    SafetyDecisionResponse,
    SafetyEvaluationResponse,
    SafetyProfileInput,
    SafetyProfileResponse,
    StructuredExerciseInput,
    StructuredExerciseResponse,
)
from app.nutrition.service import (
    current_safety_decision,
    evaluate_safety_profile,
    get_nutrition_profile,
    get_safety_profile,
    nutrition_profile_response,
    physician_review_requirement,
    safety_response,
    save_nutrition_profile,
    save_safety_profile,
)

from .shared import NUTRITION_PREFIX, CurrentUser, DatabaseSession, _domain_error

router = APIRouter(prefix=NUTRITION_PREFIX)


@router.post("/safety/evaluate", response_model=SafetyEvaluationResponse)
def preview_safety(payload: SafetyProfileInput) -> SafetyEvaluationResponse:
    return evaluate_safety_profile(payload)


@router.put(
    "/safety",
    response_model=SafetyDecisionResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_safety(
    payload: SafetyProfileInput,
    db: DatabaseSession,
    user: CurrentUser,
    response: Response,
) -> SafetyDecisionResponse:
    try:
        result = safety_response(save_safety_profile(db, user.id, payload))
    except SharedProfileRequiredError:
        raise _domain_error(
            "SHARED_PROFILE_REQUIRED", "ابتدا اطلاعات پایه پروفایل را کامل کنید."
        ) from None
    except SafetyRevisionConflictError:
        raise _domain_error(
            "NUTRITION_SAFETY_REVISION_CONFLICT",
            "اطلاعات ایمنی و پزشکی در پنجره یا دستگاه دیگری تغییر کرده است. "
            "ابتدا صفحه را بازخوانی کنید.",
        ) from None
    response.headers["Cache-Control"] = "no-store"
    return result


@router.get("/safety", response_model=SafetyDecisionResponse)
def read_safety(db: DatabaseSession, user: CurrentUser) -> SafetyDecisionResponse:
    try:
        return safety_response(current_safety_decision(db, user.id))
    except SafetyDecisionNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "SAFETY_DECISION_NOT_FOUND", "message": "ارزیابی ایمنی ثبت نشده است."},
        ) from None


@router.get("/safety/profile", response_model=SafetyProfileResponse)
def read_safety_profile(
    db: DatabaseSession,
    user: CurrentUser,
    response: Response,
) -> SafetyProfileResponse:
    try:
        profile = get_safety_profile(db, user.id)
    except SafetyDecisionNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "SAFETY_DECISION_NOT_FOUND", "message": "ارزیابی ایمنی ثبت نشده است."},
        ) from None
    response.headers["Cache-Control"] = "no-store"
    return profile


@router.put(
    "/profile",
    response_model=NutritionProfileResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_nutrition_profile(
    payload: NutritionProfileInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionProfileResponse:
    try:
        return nutrition_profile_response(save_nutrition_profile(db, user.id, payload))
    except SharedProfileRequiredError:
        raise _domain_error(
            "SHARED_PROFILE_REQUIRED", "ابتدا اطلاعات پایه پروفایل را کامل کنید."
        ) from None
    except SafetyScreenRequiredError:
        raise _domain_error(
            "SAFETY_SCREEN_REQUIRED", "پیش از ادامه، ارزیابی ایمنی را کامل کنید."
        ) from None
    except DietaryPatternNotSupportedV1Error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "code": "DIETARY_PATTERN_NOT_SUPPORTED_V1",
                "message": "الگوی تغذیه‌ای گیاه‌خواری یا وگان در نسخه ۱ پشتیبانی نمی‌شود.",
            },
        ) from None
    except NutritionOnboardingBlockedError:
        raise _domain_error(
            "NUTRITION_ONBOARDING_BLOCKED",
            "برای حفظ ایمنی، ادامه این مسیر فقط با بررسی پزشک ممکن است.",
        ) from None
    except NutritionCatalogueTargetError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": error.code, "message": error.message},
        ) from None


@router.get("/profile", response_model=NutritionProfileResponse)
def read_nutrition_profile(
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionProfileResponse:
    try:
        return nutrition_profile_response(get_nutrition_profile(db, user.id))
    except NutritionProfileNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "code": "NUTRITION_PROFILE_NOT_FOUND",
                "message": "پروفایل تغذیه ثبت نشده است.",
            },
        ) from None


@router.put(
    "/structured-exercise",
    response_model=StructuredExerciseResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_structured_exercise(
    payload: StructuredExerciseInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> StructuredExerciseResponse:
    try:
        return save_structured_exercise(db, user.id, payload)
    except NutritionProfileNotFoundError:
        raise _domain_error(
            "NUTRITION_PROFILE_REQUIRED",
            "ابتدا اطلاعات تغذیه را کامل کنید.",
        ) from None
    except NutritionProductModeError:
        raise _domain_error(
            "NUTRITION_PRODUCT_MODE_REQUIRED",
            "این اطلاعات فقط در مسیر تغذیه ثبت می‌شود.",
        ) from None


@router.get("/structured-exercise", response_model=StructuredExerciseResponse)
def read_structured_exercise(
    db: DatabaseSession,
    user: CurrentUser,
) -> StructuredExerciseResponse:
    try:
        return get_structured_exercise(db, user.id)
    except (NutritionProfileNotFoundError, StructuredExerciseRequiredError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "code": "STRUCTURED_EXERCISE_NOT_FOUND",
                "message": "اطلاعات تمرین ساختاریافته ثبت نشده است.",
            },
        ) from None
    except NutritionProductModeError:
        raise _domain_error(
            "NUTRITION_PRODUCT_MODE_REQUIRED",
            "برآورد تغذیه برای این مسیر فعال نیست.",
        ) from None


@router.post(
    "/estimates",
    response_model=NutritionEstimateResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
def generate_estimate(
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionEstimateResponse:
    try:
        return create_estimate(db, user.id)
    except NutritionEstimateBlockedError:
        raise _domain_error(
            "NUTRITION_ESTIMATE_BLOCKED",
            "به‌دلیل وضعیت ایمنی، برآورد عمومی تغذیه برای این حساب مجاز نیست.",
        ) from None
    except GoalReselectionRequiredDomainError:
        raise _domain_error(
            "GOAL_RESELECTION_REQUIRED",
            "برای فردی که تمرین نمی‌کند، هدف عضله‌سازی قابل برآورد نیست.",
        ) from None
    except NutritionTargetInfeasibleDomainError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "TARGET_INFEASIBLE",
                "message": "حداقل‌های علمی در بازه کالری انتخاب‌شده قابل جمع نیستند.",
                "reason_codes": list(error.reason_codes),
            },
        ) from None
    except StructuredExerciseRequiredError:
        raise _domain_error(
            "STRUCTURED_EXERCISE_REQUIRED",
            "اطلاعات تمرین برای محاسبه دقیق انرژی لازم است.",
        ) from None
    except NutritionProfileNotFoundError:
        raise _domain_error(
            "NUTRITION_PROFILE_REQUIRED",
            "اطلاعات لازم برای برآورد تغذیه کامل نیست.",
        ) from None
    except NutritionProductModeError:
        raise _domain_error(
            "NUTRITION_PRODUCT_MODE_REQUIRED",
            "برآورد تغذیه برای این مسیر فعال نیست.",
        ) from None


@router.get("/estimates/current", response_model=NutritionEstimateResponse)
def read_current_estimate(
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionEstimateResponse:
    try:
        return current_estimate(db, user.id)
    except NutritionEstimateNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "code": "NUTRITION_ESTIMATE_NOT_FOUND",
                "message": "هنوز برآورد تغذیه‌ای ثبت نشده است.",
            },
        ) from None


@router.get(
    "/review-requirement",
    response_model=PhysicianReviewRequirementResponse,
)
def read_review_requirement(
    db: DatabaseSession,
    user: CurrentUser,
) -> PhysicianReviewRequirementResponse:
    try:
        return physician_review_requirement(db, user.id)
    except SafetyDecisionNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "SAFETY_DECISION_NOT_FOUND", "message": "ارزیابی ایمنی ثبت نشده است."},
        ) from None
