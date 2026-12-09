import io
from collections.abc import Awaitable, Callable
from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal, cast
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
    status,
)
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, selectinload

from app.admin.dependencies import AdminUser
from app.admin.media import (
    MediaStorageError,
    MediaValidationError,
    discard_managed_media_path,
    discard_media,
    store_image_upload,
)
from app.auth.cookies import require_trusted_origin
from app.auth.dependencies import get_current_user, require_authenticated_mutation
from app.auth.models import User
from app.cache.service import CacheResult
from app.config import Settings, get_settings
from app.database.session import get_db, isolated_session
from app.entitlements.enums import EntitlementCode
from app.entitlements.generation_requests import GenerationRequestKey
from app.entitlements.plan_preview import has_full_plan_access, require_full_plan_access
from app.entitlements.service import require_entitlement, resolve_access_snapshot
from app.infrastructure.rate_limiter import RedisRateLimitUnavailable
from app.media.uploads import SingleFileUpload, bounded_upload_form, multipart_openapi
from app.nutrition.adherence_service import (
    AdherenceError,
    adaptive_preferences,
    adherence_history,
    confirm_target_update,
)
from app.nutrition.ai_price_research import (
    FoodPriceResearchError,
    FoodPriceResearchFood,
    canonical_source_domain,
    median_band_indices,
)
from app.nutrition.catalogue_options import search_catalogue_options
from app.nutrition.catalogue_view import admin_food_catalogue, member_food_catalogue
from app.nutrition.clinical_service import (
    ClinicalError,
    authorize_lab_access,
    claim_review,
    delete_lab,
    list_lab_requests,
    list_labs,
    list_physician_labs,
    open_lab,
    physician_medical_context,
    request_labs,
    require_physician,
    review_lab_document,
    review_queue,
    transition_lab_request,
    upload_lab,
)
from app.nutrition.enums import (
    FoodVerificationStatus,
    MealCategory,
    NutritionDietStyle,
    NutritionLabRequestStatus,
    NutritionSupplementOrderStatus,
    PriceUpdateTriggerKind,
)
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
    NutritionPlanStartConflictError,
    NutritionPlanStartNotFoundError,
    NutritionProductModeError,
    NutritionProfileNotFoundError,
    NutritionTargetInfeasibleDomainError,
    PlanSelectionInvalidError,
    SafetyDecisionNotFoundError,
    SafetyRevisionConflictError,
    SafetyScreenRequiredError,
    SharedProfileRequiredError,
    StructuredExerciseRequiredError,
    WeeklyPlanBundleNotFoundError,
)
from app.nutrition.food_catalogue import (
    list_verified_foods,
    retire_catalogue_food,
    save_catalogue_food,
)
from app.nutrition.food_photo_service import (
    FoodPhotoError,
    authorize_photo_access,
    confirm_photo,
    confirm_photo_macro_preview,
    correct_photo_item,
    delete_photo,
    enqueue_photo,
    get_photo,
    list_photos,
    open_photo,
    replay_idempotent_photo,
)
from app.nutrition.meal_catalogue import (
    CATEGORY_ORDER,
    MealReferencedError,
    delete_catalogue_meal,
    get_catalogue_meal,
    list_catalogue_meals,
    meal_response,
    meal_summary_response,
    preview_prepared_recipe,
    update_catalogue_meal,
)
from app.nutrition.meal_catalogue import (
    create_catalogue_meal as create_meal,
)
from app.nutrition.models import (
    NutritionCatalogueFood,
    NutritionCatalogueMeal,
    NutritionFoodPriceMapping,
    NutritionFoodPriceQuote,
    NutritionFoodPriceReference,
    NutritionFoodPriceReview,
    NutritionFoodPriceUpdateRun,
    NutritionOperationalEvent,
    NutritionPriceProvider,
    NutritionSupplementCatalogue,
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
from app.nutrition.price_execution import (
    resolve_price_update_execution,
    resolve_single_food_price_researcher,
)
from app.nutrition.price_overrides import create_price_override
from app.nutrition.price_providers import configured_providers
from app.nutrition.price_update_service import run_price_update_async
from app.nutrition.pricing import floor_price_to_thousand_toman
from app.nutrition.program_catalogue import (
    ProgramLifecycle,
    ProgramWriteError,
    archive_program,
    create_program,
    get_program,
    list_programs,
    program_response,
    restore_program,
    update_program,
)
from app.nutrition.progress_review import confirm_progress, review_progress
from app.nutrition.schemas import (
    AdminFoodCataloguePageResponse,
    CatalogueConsumptionInput,
    CatalogueFoodResponse,
    CatalogueFoodWrite,
    CatalogueMealImageResponse,
    CatalogueMealPageResponse,
    CatalogueMealResponse,
    CatalogueMealWrite,
    ConsumptionEntryEditInput,
    DailyCheckInInput,
    FoodCatalogueImageResponse,
    FoodCataloguePageResponse,
    FoodPhotoConfirmInput,
    FoodPhotoItemCorrectionInput,
    FoodPriceOverrideInput,
    FoodPriceOverrideResponse,
    FoodReplacementOptionsResponse,
    FoodReplacementPreviewResponse,
    FreeMealTrackingInput,
    MealFeedbackInput,
    MealFeedbackUpdateResponse,
    MealLockInput,
    MealLockResponse,
    MealRemovalPreviewResponse,
    MealReplacementOptionsResponse,
    MealReplacementPreviewResponse,
    NutritionAdaptivePreferencesResponse,
    NutritionAdherenceResponse,
    NutritionCatalogueOptionPageResponse,
    NutritionDailyTrackingResponse,
    NutritionEstimateResponse,
    NutritionFoodPhotoConfirmationResponse,
    NutritionFoodPhotoEstimateResponse,
    NutritionFoodPhotoMacroPreviewResponse,
    NutritionLabDocumentResponse,
    NutritionLabRequestCreatedResponse,
    NutritionLabRequestMutationResponse,
    NutritionLabRequestResponse,
    NutritionLabUploadResponse,
    NutritionPlanStartRequest,
    NutritionProfileInput,
    NutritionProfileResponse,
    NutritionProgramPageResponse,
    NutritionProgramResponse,
    NutritionProgramWrite,
    NutritionProgressConfirmationInput,
    NutritionProgressConfirmationResponse,
    NutritionProgressReviewResponse,
    NutritionRecentFoodResponse,
    NutritionReviewClaimResponse,
    NutritionSupplementCatalogueResponse,
    NutritionSupplementOrderResponse,
    NutritionTargetUpdateResponse,
    NutritionTrackingEntryResponse,
    PartialRegenerationInput,
    PhysicianFoodQuantityInput,
    PhysicianLabRequestInput,
    PhysicianLabRequestTransitionInput,
    PhysicianLabReviewInput,
    PhysicianMedicalContextResponse,
    PhysicianPlanActionInput,
    PhysicianPlanChangesResponse,
    PhysicianQueueView,
    PhysicianReviewQueueItemResponse,
    PhysicianReviewRequirementResponse,
    PhysicianSupplementOrderInput,
    PlanBundleSelectInput,
    PlanBundleSelectResponse,
    PlannedMealTrackingInput,
    PreparedRecipePreviewResponse,
    PreparedRecipeWrite,
    PrivateAccessGrantResponse,
    QuickApproximationInput,
    RemoveMealConfirmationInput,
    ReplaceFoodInput,
    ReplaceMealInput,
    SafetyDecisionResponse,
    SafetyEvaluationResponse,
    SafetyProfileInput,
    SafetyProfileResponse,
    SharedCatalogueMealPageResponse,
    ShoppingListResponse,
    SingleFoodPriceResearchQuoteResponse,
    SingleFoodPriceResearchResponse,
    StructuredExerciseInput,
    StructuredExerciseResponse,
    SupplementAcknowledgementInput,
    SupplementCatalogueInput,
    SupplementTransitionInput,
    TargetUpdateConfirmationInput,
    WeeklyPlanFeedbackResponse,
    WeeklyPlanGenerationResponse,
    WeeklyPlanHistoryItemResponse,
    WeeklyPlanResponse,
)
from app.nutrition.security import (
    PrivateAccessError,
    RateLimitExceeded,
    consume_rate_limit,
    create_private_access_token,
    verify_private_access_token,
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
from app.nutrition.supplement_service import (
    SupplementError,
    acknowledge_order,
    create_order,
    list_catalogue,
    list_physician_orders,
    list_user_orders,
    save_catalogue,
    transition_order,
    update_order,
)
from app.nutrition.tracking_service import (
    TrackingError,
    add_catalogue_food,
    adjust_planned_meal,
    daily_summary,
    delete_entry,
    edit_entry,
    history,
    recent_foods,
    save_free_meal,
    save_quick_approximation,
    submit_check_in,
)
from app.nutrition.uploads import LabUploadForm
from app.observability.diagnostics_runtime import set_stage
from app.profile.enums import ProductMode
from app.profile.models import UserProfile

router = APIRouter(prefix="/api/v1/nutrition", tags=["nutrition"])

DatabaseSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
AppSettings = Annotated[Settings, Depends(get_settings)]

_NUTRITION_FOODS_CACHE = "nutrition_foods"
_NUTRITION_FOOD_CATALOGUE_CACHE = "nutrition_food_catalogue"
_NUTRITION_MEALS_CACHE = "nutrition_meals"
_NUTRITION_CATALOGUE_OPTIONS_CACHE = "nutrition_catalogue_options"


def _domain_error(code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={"code": code, "message": message},
    )


_VALUE_ERROR_CODES: tuple[tuple[str, str], ...] = (
    (
        "Verified food requires complete primary nutrients:",
        "FOOD_CATALOGUE_PRIMARY_NUTRIENTS_REQUIRED",
    ),
    ("Meal code already exists", "MEAL_CODE_ALREADY_EXISTS"),
    ("Meal code cannot be changed", "MEAL_CODE_IMMUTABLE"),
    ("Every meal food must exist", "MEAL_FOOD_NOT_FOUND"),
    ("Verified meals may only use verified foods", "MEAL_FOOD_NOT_VERIFIED"),
    ("Verified Prepared Recipes", "PREPARED_RECIPE_INVALID"),
    ("Prepared Recipe", "PREPARED_RECIPE_INVALID"),
    ("Selected meals do not exist:", "NUTRITION_PROGRAM_MEALS_INVALID"),
    ("Selected meals must be verified:", "NUTRITION_PROGRAM_MEALS_UNVERIFIED"),
    ("Selected meal category must match", "NUTRITION_PROGRAM_STRUCTURE_INVALID"),
    ("Nutrition program was not found after saving", "NUTRITION_PROGRAM_SAVE_FAILED"),
    ("No active Nutrition Program is available", "NUTRITION_PROGRAM_UNAVAILABLE"),
)


def _nutrition_value_error(error: ValueError, fallback_code: str) -> HTTPException:
    message = " ".join(str(error).split())
    code = next(
        (mapped_code for marker, mapped_code in _VALUE_ERROR_CODES if message.startswith(marker)),
        fallback_code,
    )
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"code": code},
    )


def _nutrition_media_error(error: MediaValidationError) -> HTTPException:
    message = " ".join(str(error).split()).lower()
    if any(marker in message for marker in ("size", "bytes", "large", "exceeds")):
        code = "invalid_file_size"
    elif any(marker in message for marker in ("format", "mime", "signature", "supported")):
        code = "unsupported_format"
    else:
        code = "invalid_image"
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"code": code},
    )


def _nutrition_storage_error(error: MediaStorageError) -> HTTPException:
    message = str(error).casefold()
    code = (
        "MEDIA_DELETE_FAILED"
        if "delete" in message
        else "MEDIA_UPLOAD_VERIFICATION_FAILED"
        if "verification" in message
        else "MEDIA_UPLOAD_FAILED"
    )
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail={"code": code})


async def _cached_catalogue_read[CacheValue](
    request: Request,
    namespace: str,
    identity: object,
    loader: Callable[[], CacheValue],
    *,
    ttl_seconds: int,
    serialize: Callable[[CacheValue], object],
    deserialize: Callable[[object], CacheValue],
) -> CacheValue:
    cache = getattr(request.app.state, "cache", None)
    get_or_load = getattr(cache, "get_or_load", None)
    if not callable(get_or_load):
        return loader()
    result = await cast(Callable[..., Awaitable[CacheResult[Any]]], get_or_load)(
        namespace,
        identity,
        loader,
        ttl_seconds=ttl_seconds,
        serialize=serialize,
        deserialize=deserialize,
    )
    return cast(CacheValue, result.value)


async def _invalidate_nutrition_cache(request: Request, *namespaces: str) -> None:
    cache = getattr(request.app.state, "cache", None)
    invalidate = getattr(cache, "invalidate", None)
    if not callable(invalidate):
        return
    for namespace in namespaces:
        try:
            await invalidate(namespace)
        except Exception:
            continue


async def _consume_nutrition_rate_limit(
    request: Request,
    db: Session,
    user_id: UUID,
    settings: Settings,
    *,
    operation: str,
    limit: int,
) -> None:
    rate_limiter = getattr(request.app.state, "rate_limiter", None)
    if rate_limiter is not None:
        try:
            result = await rate_limiter.consume(
                namespace="nutrition",
                actor=f"user:{user_id}",
                operation=operation,
                limit=limit,
                window_seconds=settings.nutrition_upload_rate_window_seconds,
            )
        except RedisRateLimitUnavailable:
            pass
        else:
            if not result.allowed:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail={"code": "RATE_LIMIT_EXCEEDED"},
                    headers={"Retry-After": str(result.retry_after_seconds)},
                )
            return
    try:
        session_factory = getattr(request.app.state, "rate_limit_session_factory", None)
        with isolated_session(settings, session_factory=session_factory) as fallback_db:
            consume_rate_limit(
                fallback_db,
                actor_user_id=user_id,
                operation=operation,
                limit=limit,
                window_seconds=settings.nutrition_upload_rate_window_seconds,
            )
    except RateLimitExceeded as error:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={"code": "RATE_LIMIT_EXCEEDED"},
            headers={"Retry-After": str(error.retry_after_seconds)},
        ) from None
    except SQLAlchemyError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "RATE_LIMIT_UNAVAILABLE"},
        ) from None


def _discard_food_image_if_unreferenced(
    db: DatabaseSession,
    image_path: str | None,
    food_id: UUID,
    settings: AppSettings,
) -> None:
    if image_path is None:
        return
    references = (
        db.scalar(
            select(func.count())
            .select_from(NutritionCatalogueFood)
            .where(
                NutritionCatalogueFood.image_path == image_path,
                NutritionCatalogueFood.id != food_id,
            )
        )
        or 0
    )
    if references == 0:
        discard_managed_media_path(image_path, settings, "food-catalogue")


def _discard_meal_image_if_unreferenced(
    db: DatabaseSession,
    image_path: str | None,
    meal_id: UUID,
    settings: AppSettings,
) -> None:
    if image_path is None:
        return
    references = (
        db.scalar(
            select(func.count())
            .select_from(NutritionCatalogueMeal)
            .where(
                NutritionCatalogueMeal.image_path == image_path,
                NutritionCatalogueMeal.id != meal_id,
            )
        )
        or 0
    )
    if references == 0:
        discard_managed_media_path(image_path, settings, "meal-catalogue")


@router.get("/foods", response_model=list[CatalogueFoodResponse])
async def read_verified_foods(
    db: DatabaseSession,
    user: CurrentUser,
    request: Request,
    settings: AppSettings,
) -> list[CatalogueFoodResponse]:
    del user
    return await _cached_catalogue_read(
        request,
        _NUTRITION_FOODS_CACHE,
        {"kind": "verified"},
        lambda: list_verified_foods(db),
        ttl_seconds=settings.cache_default_ttl_seconds,
        serialize=lambda value: [item.model_dump(mode="json") for item in value],
        deserialize=lambda value: [
            CatalogueFoodResponse.model_validate(item) for item in cast(list[object], value)
        ],
    )


@router.get(
    "/catalogue-options",
    response_model=NutritionCatalogueOptionPageResponse,
)
async def read_catalogue_options(
    db: DatabaseSession,
    request: Request,
    settings: AppSettings,
    q: str = Query(default="", max_length=160),
    limit: int = Query(default=20, ge=1, le=20),
) -> NutritionCatalogueOptionPageResponse:
    normalized_query = " ".join(q.strip().casefold().split())
    return await _cached_catalogue_read(
        request,
        _NUTRITION_CATALOGUE_OPTIONS_CACHE,
        {"q": normalized_query, "limit": limit},
        lambda: search_catalogue_options(db, normalized_query, limit),
        ttl_seconds=settings.cache_default_ttl_seconds,
        serialize=lambda value: value.model_dump(mode="json"),
        deserialize=NutritionCatalogueOptionPageResponse.model_validate,
    )


@router.get(
    "/food-catalogue",
    response_model=FoodCataloguePageResponse,
)
async def read_member_food_catalogue(
    db: DatabaseSession,
    user: CurrentUser,
    request: Request,
    settings: AppSettings,
    q: str | None = Query(default=None, max_length=160),
    category: str | None = Query(default=None, max_length=64),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=24, ge=1, le=60),
) -> FoodCataloguePageResponse:
    profile = db.get(UserProfile, user.id)
    if profile is None or profile.product_mode not in {ProductMode.NUTRITION, ProductMode.BOTH}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "NUTRITION_PRODUCT_MODE_REQUIRED"},
        )
    return await _cached_catalogue_read(
        request,
        _NUTRITION_FOOD_CATALOGUE_CACHE,
        {"q": q, "category": category, "page": page, "page_size": page_size},
        lambda: member_food_catalogue(
            db,
            query=q,
            category=category,
            page=page,
            page_size=page_size,
        ),
        ttl_seconds=settings.cache_default_ttl_seconds,
        serialize=lambda value: value.model_dump(mode="json"),
        deserialize=FoodCataloguePageResponse.model_validate,
    )


@router.get(
    "/admin/food-catalogue",
    response_model=AdminFoodCataloguePageResponse,
)
def read_admin_food_catalogue(
    db: DatabaseSession,
    admin: AdminUser,
    q: str | None = Query(default=None, max_length=160),
    category: str | None = Query(default=None, max_length=64),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=24, ge=1, le=60),
) -> AdminFoodCataloguePageResponse:
    del admin
    return admin_food_catalogue(db, query=q, category=category, page=page, page_size=page_size)


@router.post(
    "/admin/foods",
    response_model=CatalogueFoodResponse,
    dependencies=[Depends(require_trusted_origin)],
)
async def create_or_update_catalogue_food(
    payload: CatalogueFoodWrite,
    db: DatabaseSession,
    admin: AdminUser,
    request: Request,
) -> CatalogueFoodResponse:
    del admin
    try:
        response = save_catalogue_food(db, payload)
    except ValueError as error:
        raise _nutrition_value_error(error, "FOOD_CATALOGUE_INVALID") from None
    await _invalidate_nutrition_cache(
        request,
        _NUTRITION_FOODS_CACHE,
        _NUTRITION_FOOD_CATALOGUE_CACHE,
        _NUTRITION_MEALS_CACHE,
        _NUTRITION_CATALOGUE_OPTIONS_CACHE,
    )
    return response


@router.post(
    "/admin/foods/{slug}/image",
    openapi_extra=multipart_openapi(SingleFileUpload),
    response_model=FoodCatalogueImageResponse,
    dependencies=[Depends(require_trusted_origin)],
)
async def upload_catalogue_food_image(
    slug: str,
    db: DatabaseSession,
    admin: AdminUser,
    settings: AppSettings,
    request: Request,
) -> FoodCatalogueImageResponse:
    del admin
    food = db.scalar(select(NutritionCatalogueFood).where(NutritionCatalogueFood.slug == slug))
    if food is None or food.verification_status == FoodVerificationStatus.RETIRED:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "FOOD_NOT_FOUND"},
        )
    try:
        async with bounded_upload_form(
            request, SingleFileUpload, max_bytes=settings.media_max_bytes
        ) as form:
            stored = store_image_upload(form.file, settings, "food-catalogue")
    except MediaValidationError as error:
        raise _nutrition_media_error(error) from None
    except MediaStorageError as error:
        raise _nutrition_storage_error(error) from None
    previous_path = food.image_path
    try:
        food.image_path = stored.public_path
        db.commit()
    except Exception:
        db.rollback()
        discard_media(stored)
        raise
    await _invalidate_nutrition_cache(
        request,
        _NUTRITION_FOODS_CACHE,
        _NUTRITION_FOOD_CATALOGUE_CACHE,
        _NUTRITION_MEALS_CACHE,
        _NUTRITION_CATALOGUE_OPTIONS_CACHE,
    )
    try:
        _discard_food_image_if_unreferenced(db, previous_path, food.id, settings)
    except MediaStorageError as error:
        raise _nutrition_storage_error(error) from None
    return FoodCatalogueImageResponse(image_url=stored.public_path)


@router.post(
    "/admin/foods/{slug}/price-override",
    response_model=FoodPriceOverrideResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
def create_food_price_override(
    slug: str,
    payload: FoodPriceOverrideInput,
    db: DatabaseSession,
    admin: AdminUser,
) -> FoodPriceOverrideResponse:
    food = db.scalar(
        select(NutritionCatalogueFood).where(
            NutritionCatalogueFood.slug == slug,
            NutritionCatalogueFood.verification_status == "verified",
        )
    )
    if food is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "FOOD_NOT_FOUND"},
        )
    override = create_price_override(
        db,
        food=food,
        admin_user_id=admin.id,
        payload=payload,
    )
    return FoodPriceOverrideResponse(
        id=override.id,
        food_id=override.food_id,
        reference_price_toman=override.reference_price_toman,
        canonical_unit=override.canonical_unit,
        reason=override.reason,
        created_at=override.created_at,
    )


@router.post(
    "/admin/foods/{slug}/price-research",
    response_model=SingleFoodPriceResearchResponse,
    dependencies=[Depends(require_trusted_origin)],
)
async def research_single_food_price(
    slug: str,
    request: Request,
    db: DatabaseSession,
    admin: AdminUser,
    settings: AppSettings,
    apply: bool = False,
) -> SingleFoodPriceResearchResponse:
    food = db.scalar(
        select(NutritionCatalogueFood)
        .options(selectinload(NutritionCatalogueFood.aliases))
        .where(
            NutritionCatalogueFood.slug == slug,
            NutritionCatalogueFood.verification_status == FoodVerificationStatus.VERIFIED,
        )
    )
    if food is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "FOOD_NOT_FOUND"},
        )

    try:
        researcher = resolve_single_food_price_researcher(
            db,
            settings=settings,
            agent_http_client=getattr(request.app.state, "agent_http_client", None),
            timeout_seconds=420.0,
        )
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": "AI_CONFIGURATION_INVALID"},
        ) from None
    if researcher is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": "FOOD_PRICE_RESEARCH_NOT_CONFIGURED"},
        )

    aliases = tuple(alias.alias for alias in food.aliases if alias.language == "fa")
    research_food = FoodPriceResearchFood(
        slug=food.slug,
        name_fa=food.name_fa,
        name_en=food.name_en,
        category=food.category,
        aliases=aliases,
    )
    try:
        result = await researcher.research(research_food, expand_sources=False)
    except FoodPriceResearchError as error:
        if error.code == "agent_network_unavailable":
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={"code": error.code},
            ) from None
        return SingleFoodPriceResearchResponse(
            food_slug=food.slug,
            food_name_fa=food.name_fa,
            candidate_reference_price_toman=None,
            canonical_unit=None,
            quotes=[
                SingleFoodPriceResearchQuoteResponse(
                    source_name=e.source_name,
                    source_url=e.source_url,
                    source_domain=e.source_domain,
                    product_title=e.product_title,
                    normal_price_toman=e.normalized_normal_price_toman,
                    promotional_price_toman=e.observation.promotional_price,
                    package_quantity=e.observation.package_quantity,
                    package_unit=e.observation.package_unit,
                    match_accepted=e.match_accepted,
                )
                for e in error.evidence
            ],
            status="failed",
            message="قیمت‌یابی خودکار انجام نشد. دوباره تلاش کنید.",
        )
    except Exception:
        return SingleFoodPriceResearchResponse(
            food_slug=food.slug,
            food_name_fa=food.name_fa,
            candidate_reference_price_toman=None,
            canonical_unit=None,
            quotes=[],
            status="failed",
            message="قیمت‌یابی خودکار انجام نشد. دوباره تلاش کنید.",
        )

    quotes = [
        SingleFoodPriceResearchQuoteResponse(
            source_name=e.source_name,
            source_url=e.source_url,
            source_domain=e.source_domain,
            product_title=e.product_title,
            normal_price_toman=e.normalized_normal_price_toman,
            promotional_price_toman=e.observation.promotional_price,
            package_quantity=e.observation.package_quantity,
            package_unit=e.observation.package_unit,
            match_accepted=e.match_accepted,
        )
        for e in result.evidence
    ]
    accepted = [e for e in result.evidence if e.match_accepted]
    candidate_price: Decimal | None = None
    canonical_unit: str | None = None
    if accepted:
        values = [e.normalized_normal_price_toman for e in accepted]
        indexes = median_band_indices(values)
        trusted = [accepted[i] for i in indexes] if indexes else accepted
        average_price = sum((e.normalized_normal_price_toman for e in trusted), Decimal())
        average_price /= Decimal(len(trusted))
        candidate_price = floor_price_to_thousand_toman(average_price)
        canonical_unit = trusted[0].canonical_unit

    if apply and candidate_price is not None and canonical_unit is not None:
        unit_literal = (
            "TOMAN_PER_KG"
            if "KG" in canonical_unit
            else "TOMAN_PER_LITER"
            if "LITER" in canonical_unit
            else "TOMAN_PER_UNIT"
        )
        create_price_override(
            db,
            food=food,
            admin_user_id=admin.id,
            payload=FoodPriceOverrideInput(
                reference_price_toman=candidate_price,
                canonical_unit=unit_literal,
                reason="استعلام خودکار و تأیید قیمت با ایجنت",
            ),
        )

    return SingleFoodPriceResearchResponse(
        food_slug=food.slug,
        food_name_fa=food.name_fa,
        candidate_reference_price_toman=candidate_price,
        canonical_unit=canonical_unit,
        quotes=quotes,
        status="success" if candidate_price is not None else "no_quotes",
        message=None
        if candidate_price is not None
        else "قیمتی در فروشگاه‌های آنلاین برای این ماده غذایی یافت نشد.",
    )


@router.get(
    "/meal-catalogue",
    response_model=SharedCatalogueMealPageResponse,
)
async def read_shared_meal_catalogue(
    db: DatabaseSession,
    user: CurrentUser,
    request: Request,
    settings: AppSettings,
    category: MealCategory | None = None,
    status_filter: Literal["published", "draft", "all"] = "published",
) -> SharedCatalogueMealPageResponse:
    target_status: FoodVerificationStatus | None = FoodVerificationStatus.VERIFIED
    if user.is_admin:
        if status_filter == "draft":
            target_status = FoodVerificationStatus.DRAFT
        elif status_filter == "all":
            target_status = None
        else:
            target_status = FoodVerificationStatus.VERIFIED
    else:
        target_status = FoodVerificationStatus.VERIFIED

    if user.is_admin:
        meals = list_catalogue_meals(db, category=category, verification_status=target_status)
        return SharedCatalogueMealPageResponse(
            items=[meal_summary_response(meal) for meal in meals],
            categories=list(CATEGORY_ORDER),
        )

    return await _cached_catalogue_read(
        request,
        _NUTRITION_MEALS_CACHE,
        {
            "category": category.value if category is not None else None,
            "visibility": "verified",
        },
        lambda: SharedCatalogueMealPageResponse(
            items=[
                meal_summary_response(meal)
                for meal in list_catalogue_meals(
                    db,
                    category=category,
                    verification_status=FoodVerificationStatus.VERIFIED,
                )
            ],
            categories=list(CATEGORY_ORDER),
        ),
        ttl_seconds=settings.cache_default_ttl_seconds,
        serialize=lambda value: value.model_dump(mode="json"),
        deserialize=SharedCatalogueMealPageResponse.model_validate,
    )


@router.get(
    "/admin/meals",
    response_model=CatalogueMealPageResponse,
)
def read_catalogue_meals(
    db: DatabaseSession,
    admin: AdminUser,
    category: MealCategory | None = None,
) -> CatalogueMealPageResponse:
    del admin
    return CatalogueMealPageResponse(
        items=[meal_response(meal, db) for meal in list_catalogue_meals(db, category)],
        categories=list(CATEGORY_ORDER),
    )


@router.post(
    "/admin/meals/prepared-recipe/preview",
    response_model=PreparedRecipePreviewResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def preview_catalogue_prepared_recipe(
    payload: PreparedRecipeWrite,
    db: DatabaseSession,
    admin: AdminUser,
) -> PreparedRecipePreviewResponse:
    del admin
    try:
        return preview_prepared_recipe(db, payload)
    except ValueError as error:
        raise _nutrition_value_error(error, "PREPARED_RECIPE_INVALID") from None


@router.get(
    "/admin/meals/{meal_id}",
    response_model=CatalogueMealResponse,
)
def read_catalogue_meal(
    meal_id: UUID,
    db: DatabaseSession,
    admin: AdminUser,
) -> CatalogueMealResponse:
    del admin
    meal = get_catalogue_meal(db, meal_id)
    if meal is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "MEAL_NOT_FOUND"},
        )
    return meal_response(meal, db)


@router.post(
    "/admin/meals",
    response_model=CatalogueMealResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
async def create_catalogue_meal(
    payload: CatalogueMealWrite,
    db: DatabaseSession,
    admin: AdminUser,
    request: Request,
) -> CatalogueMealResponse:
    del admin
    try:
        meal = create_meal(db, payload)
    except ValueError as error:
        raise _nutrition_value_error(error, "MEAL_CATALOGUE_INVALID") from None
    await _invalidate_nutrition_cache(
        request, _NUTRITION_MEALS_CACHE, _NUTRITION_CATALOGUE_OPTIONS_CACHE
    )
    return meal_response(meal, db)


@router.put(
    "/admin/meals/{meal_id}",
    response_model=CatalogueMealResponse,
    dependencies=[Depends(require_trusted_origin)],
)
async def replace_catalogue_meal(
    meal_id: UUID,
    payload: CatalogueMealWrite,
    db: DatabaseSession,
    admin: AdminUser,
    request: Request,
) -> CatalogueMealResponse:
    del admin
    try:
        meal = update_catalogue_meal(db, meal_id, payload)
    except ValueError as error:
        raise _nutrition_value_error(error, "MEAL_CATALOGUE_INVALID") from None
    if meal is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "MEAL_NOT_FOUND"},
        )
    await _invalidate_nutrition_cache(
        request, _NUTRITION_MEALS_CACHE, _NUTRITION_CATALOGUE_OPTIONS_CACHE
    )
    return meal_response(meal, db)


@router.post(
    "/admin/meals/{meal_id}/image",
    openapi_extra=multipart_openapi(SingleFileUpload),
    response_model=CatalogueMealImageResponse,
    dependencies=[Depends(require_trusted_origin)],
)
async def upload_catalogue_meal_image(
    meal_id: UUID,
    db: DatabaseSession,
    admin: AdminUser,
    settings: AppSettings,
    request: Request,
) -> CatalogueMealImageResponse:
    del admin
    meal = db.get(NutritionCatalogueMeal, meal_id)
    if meal is None or meal.verification_status == FoodVerificationStatus.RETIRED:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "MEAL_NOT_FOUND"},
        )
    try:
        async with bounded_upload_form(
            request, SingleFileUpload, max_bytes=settings.media_max_bytes
        ) as form:
            stored = store_image_upload(form.file, settings, "meal-catalogue")
    except MediaValidationError as error:
        raise _nutrition_media_error(error) from None
    except MediaStorageError as error:
        raise _nutrition_storage_error(error) from None
    previous_path = meal.image_path
    try:
        meal.image_path = stored.public_path
        db.commit()
    except Exception:
        db.rollback()
        discard_media(stored)
        raise
    await _invalidate_nutrition_cache(
        request, _NUTRITION_MEALS_CACHE, _NUTRITION_CATALOGUE_OPTIONS_CACHE
    )
    try:
        _discard_meal_image_if_unreferenced(db, previous_path, meal.id, settings)
    except MediaStorageError as error:
        raise _nutrition_storage_error(error) from None
    return CatalogueMealImageResponse(image_url=stored.public_path)


@router.delete(
    "/admin/meals/{meal_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_trusted_origin)],
)
async def remove_catalogue_meal(
    meal_id: UUID,
    db: DatabaseSession,
    admin: AdminUser,
    settings: AppSettings,
    request: Request,
) -> None:
    del admin
    meal = db.get(NutritionCatalogueMeal, meal_id)
    if meal is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "MEAL_NOT_FOUND"},
        )
    try:
        image_path = delete_catalogue_meal(db, meal_id)
    except MealReferencedError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "meal_referenced"},
        ) from exc
    await _invalidate_nutrition_cache(
        request, _NUTRITION_MEALS_CACHE, _NUTRITION_CATALOGUE_OPTIONS_CACHE
    )
    if image_path:
        try:
            _discard_meal_image_if_unreferenced(db, image_path, meal_id, settings)
        except MediaStorageError as error:
            raise _nutrition_storage_error(error) from None


@router.get(
    "/admin/programs",
    response_model=NutritionProgramPageResponse,
)
def read_nutrition_programs(
    db: DatabaseSession,
    admin: AdminUser,
    diet_style: NutritionDietStyle | None = None,
    lifecycle: ProgramLifecycle = "active",
) -> NutritionProgramPageResponse:
    del admin
    return NutritionProgramPageResponse(
        items=[
            program_response(program)
            for program in list_programs(db, diet_style=diet_style, lifecycle=lifecycle)
        ],
        diet_styles=list(NutritionDietStyle),
    )


@router.get(
    "/admin/programs/{program_id}",
    response_model=NutritionProgramResponse,
)
def read_nutrition_program(
    program_id: UUID,
    db: DatabaseSession,
    admin: AdminUser,
) -> NutritionProgramResponse:
    del admin
    program = get_program(db, program_id)
    if program is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "PROGRAM_NOT_FOUND"},
        )
    return program_response(program)


@router.post(
    "/admin/programs",
    response_model=NutritionProgramResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
def create_nutrition_program(
    payload: NutritionProgramWrite,
    db: DatabaseSession,
    admin: AdminUser,
) -> NutritionProgramResponse:
    del admin
    try:
        return program_response(create_program(db, payload))
    except ProgramWriteError as error:
        raise _nutrition_value_error(error, "NUTRITION_PROGRAM_INVALID") from None


@router.put(
    "/admin/programs/{program_id}",
    response_model=NutritionProgramResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def replace_nutrition_program(
    program_id: UUID,
    payload: NutritionProgramWrite,
    db: DatabaseSession,
    admin: AdminUser,
) -> NutritionProgramResponse:
    del admin
    try:
        program = update_program(db, program_id, payload)
    except ProgramWriteError as error:
        raise _nutrition_value_error(error, "NUTRITION_PROGRAM_INVALID") from None
    if program is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "PROGRAM_NOT_FOUND"},
        )
    return program_response(program)


@router.delete(
    "/admin/programs/{program_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_trusted_origin)],
)
def archive_nutrition_program(
    program_id: UUID,
    db: DatabaseSession,
    admin: AdminUser,
) -> None:
    del admin
    if not archive_program(db, program_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "PROGRAM_NOT_FOUND"},
        )


@router.post(
    "/admin/programs/{program_id}/restore",
    response_model=NutritionProgramResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def restore_nutrition_program(
    program_id: UUID,
    db: DatabaseSession,
    admin: AdminUser,
) -> NutritionProgramResponse:
    del admin
    program = restore_program(db, program_id)
    if program is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "PROGRAM_NOT_FOUND"},
        )
    return program_response(program)


@router.delete(
    "/admin/foods/{slug}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_trusted_origin)],
)
async def retire_food(
    slug: str,
    db: DatabaseSession,
    admin: AdminUser,
    request: Request,
) -> None:
    del admin
    try:
        retire_catalogue_food(db, slug)
    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "FOOD_NOT_FOUND"},
        ) from error
    await _invalidate_nutrition_cache(
        request,
        _NUTRITION_FOODS_CACHE,
        _NUTRITION_FOOD_CATALOGUE_CACHE,
        _NUTRITION_MEALS_CACHE,
        _NUTRITION_CATALOGUE_OPTIONS_CACHE,
    )


def _monitoring_toman(value: Decimal | None) -> str | None:
    if value is None:
        return None
    formatted = format(value / Decimal("10"), "f").rstrip("0").rstrip(".")
    return formatted or "0"


def _review_quote_evidence(
    db: DatabaseSession,
    review: NutritionFoodPriceReview,
    providers: dict[str, NutritionPriceProvider],
) -> list[dict[str, object]]:
    source_ids: list[str] = []
    for value in review.source_quote_ids[:5]:
        if isinstance(value, str):
            try:
                UUID(value)
            except ValueError:
                continue
            source_ids.append(value)
    if not source_ids:
        return []
    quotes = db.scalars(
        select(NutritionFoodPriceQuote).where(
            NutritionFoodPriceQuote.id.in_([UUID(value) for value in source_ids]),
            NutritionFoodPriceQuote.food_id == review.food_id,
        )
    ).all()
    quotes_by_id = {str(quote.id): quote for quote in quotes}
    result: list[dict[str, object]] = []
    for source_id in source_ids:
        quote = quotes_by_id.get(source_id)
        if quote is None:
            continue
        raw_quote = quote.raw_quote
        provider = providers.get(quote.provider_code)
        source_url = raw_quote.get("source_url")
        source_url = source_url if isinstance(source_url, str) else None
        source_domain = raw_quote.get("source_domain")
        if not isinstance(source_domain, str) and source_url is not None:
            try:
                source_domain = canonical_source_domain(source_url)
            except ValueError:
                source_domain = None
        if not isinstance(source_domain, str):
            source_domain = provider.name if provider is not None else quote.provider_code
        source_name = raw_quote.get("source_name")
        if not isinstance(source_name, str):
            source_name = provider.name if provider is not None else quote.provider_code
        product_title = raw_quote.get("title")
        if not isinstance(product_title, str):
            product_title = ""
        result.append(
            {
                "id": quote.id,
                "provider_code": quote.provider_code,
                "source_name": source_name,
                "source_domain": source_domain,
                "source_url": source_url,
                "product_title": product_title,
                "normal_price_toman": _monitoring_toman(quote.normal_price_irr),
                "promotional_price_toman": _monitoring_toman(quote.promotional_price_irr),
                "normalized_normal_price_toman": _monitoring_toman(quote.normalized_normal_irr),
                "package_quantity": format(quote.package_quantity, "f").rstrip("0").rstrip("."),
                "package_unit": quote.package_unit,
                "observed_at": quote.observed_at,
            }
        )
    return result


@router.get("/admin/monitoring")
def read_nutrition_monitoring(db: DatabaseSession, admin: AdminUser) -> dict[str, object]:
    del admin
    latest_runs = db.scalars(
        select(NutritionFoodPriceUpdateRun)
        .order_by(NutritionFoodPriceUpdateRun.started_at.desc())
        .limit(10)
    ).all()
    providers = db.scalars(
        select(NutritionPriceProvider).order_by(NutritionPriceProvider.code)
    ).all()
    ai_events = db.scalars(
        select(NutritionOperationalEvent).where(NutritionOperationalEvent.category == "ai")
    ).all()
    reviews = db.execute(
        select(NutritionFoodPriceReview, NutritionCatalogueFood.slug)
        .join(NutritionCatalogueFood, NutritionCatalogueFood.id == NutritionFoodPriceReview.food_id)
        .order_by(NutritionFoodPriceReview.created_at.desc())
        .limit(50)
    ).all()
    broken_mappings = db.execute(
        select(NutritionFoodPriceMapping, NutritionCatalogueFood.slug)
        .join(
            NutritionCatalogueFood, NutritionCatalogueFood.id == NutritionFoodPriceMapping.food_id
        )
        .where(
            (NutritionFoodPriceMapping.broken_at.is_not(None))
            | (NutritionFoodPriceMapping.active.is_(False))
        )
        .order_by(NutritionFoodPriceMapping.provider_code, NutritionCatalogueFood.slug)
    ).all()
    food_count = db.scalar(select(func.count()).select_from(NutritionCatalogueFood)) or 0
    accepted_reference_count = (
        db.scalar(select(func.count()).select_from(NutritionFoodPriceReference)) or 0
    )
    return {
        "counts": {
            "foods": food_count,
            "meals": db.scalar(select(func.count()).select_from(NutritionCatalogueMeal)) or 0,
            "accepted_price_references": accepted_reference_count,
            "price_reviews": db.scalar(select(func.count()).select_from(NutritionFoodPriceReview))
            or 0,
            "supplements": db.scalar(select(func.count()).select_from(NutritionSupplementCatalogue))
            or 0,
        },
        "recent_price_runs": [
            {
                "id": run.id,
                "status": run.status.value,
                "started_at": run.started_at,
                "finished_at": run.finished_at,
                "foods_attempted": run.foods_attempted,
                "foods_updated": run.foods_updated,
                "foods_needing_review": run.foods_needing_review,
                "provider_failures": run.provider_failures,
                "trigger_kind": run.trigger_kind.value,
                "failure_codes": run.failure_codes,
            }
            for run in latest_runs
        ],
        "provider_health": [
            {
                "code": provider.code,
                "enabled": provider.enabled,
                "last_success_at": provider.last_success_at,
                "last_error": provider.last_error,
                "parser_version": provider.parser_version,
            }
            for provider in providers
        ],
        "coverage_warning": (
            "INSUFFICIENT_PRICE_COVERAGE"
            if food_count and accepted_reference_count < food_count
            else None
        ),
        "price_reviews": [
            {
                "id": review.id,
                "food_slug": food_slug,
                "reason_codes": review.reason_codes,
                "candidate_reference_price_toman": _monitoring_toman(
                    review.candidate_reference_price_toman * Decimal("10")
                    if review.candidate_reference_price_toman is not None
                    else None
                ),
                "created_at": review.created_at,
                "quotes": _review_quote_evidence(
                    db,
                    review,
                    {provider.code: provider for provider in providers},
                ),
            }
            for review, food_slug in reviews
        ],
        "broken_mappings": [
            {
                "id": mapping.id,
                "food_slug": food_slug,
                "provider_code": mapping.provider_code,
                "provider_product_id": mapping.provider_product_id,
                "broken_at": mapping.broken_at,
            }
            for mapping, food_slug in broken_mappings
        ],
        "ai_usage": {
            "requests": sum(int(str(event.counters.get("requests", 0))) for event in ai_events),
            "errors": sum(int(str(event.counters.get("errors", 0))) for event in ai_events),
            "input_tokens": sum(
                int(str(event.counters.get("input_tokens", 0))) for event in ai_events
            ),
            "output_tokens": sum(
                int(str(event.counters.get("output_tokens", 0))) for event in ai_events
            ),
        },
    }


@router.post(
    "/admin/prices/refresh",
    dependencies=[Depends(require_trusted_origin)],
)
async def trigger_manual_price_refresh(
    request: Request,
    db: DatabaseSession,
    admin: AdminUser,
    settings: AppSettings,
) -> dict[str, object]:
    del admin
    try:
        execution = resolve_price_update_execution(
            db,
            settings=settings,
            price_http_client=request.app.state.food_price_http_client,
            agent_http_client=getattr(request.app.state, "agent_http_client", None),
            direct_provider_factory=lambda: configured_providers(
                settings, request.app.state.food_price_http_client
            ),
        )
    except ValueError as error:
        raise _nutrition_value_error(error, "FOOD_PRICE_REFRESH_INVALID") from None
    run = await run_price_update_async(
        db,
        providers=execution.providers,
        agent_researcher=execution.agent_researcher,
        retry_attempts=settings.food_price_provider_retries,
        trigger_kind=PriceUpdateTriggerKind.MANUAL,
    )
    return {
        "id": run.id,
        "status": run.status.value,
        "trigger_kind": run.trigger_kind.value,
        "started_at": run.started_at,
        "finished_at": run.finished_at,
        "foods_attempted": run.foods_attempted,
        "foods_updated": run.foods_updated,
        "foods_needing_review": run.foods_needing_review,
        "provider_failures": run.provider_failures,
        "failure_codes": run.failure_codes,
    }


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
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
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
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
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


@router.post("/plan-bundles/{bundle_id}/select", response_model=PlanBundleSelectResponse)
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
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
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
def read_meal_feedback(plan_id: UUID, db: DatabaseSession, user: CurrentUser) -> dict[str, object]:
    require_full_plan_access(db, user.id, EntitlementCode.NUTRITION_PLAN_GENERATE)
    try:
        return meal_feedback(db, user.id, plan_id)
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
        return shopping_list(db, user.id, plan_id)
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
        return set_meal_lock(db, user.id, plan_id, meal_id, payload.is_locked)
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
        return save_feedback(db, user.id, plan_id, meal_id, payload.feedback_type, payload.notes)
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
        return preview_remove_meal(
            db,
            user.id,
            plan_id,
            meal_id,
            physician_review_allowed=access.has(EntitlementCode.NUTRITION_PHYSICIAN_REVIEW),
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
        return preview_replace_meal(
            db,
            user.id,
            plan_id,
            payload.meal_id,
            payload.replacement_meal_id,
            physician_review_allowed=access.has(EntitlementCode.NUTRITION_PHYSICIAN_REVIEW),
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
        return preview_replace_food(
            db,
            user.id,
            plan_id,
            payload.meal_id,
            payload.food_id,
            payload.replacement_food_id,
            physician_review_allowed=access.has(EntitlementCode.NUTRITION_PHYSICIAN_REVIEW),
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


def _tracking_error(error: TrackingError) -> HTTPException:
    error_status = (
        status.HTTP_404_NOT_FOUND if error.code.endswith("NOT_FOUND") else status.HTTP_409_CONFLICT
    )
    return HTTPException(status_code=error_status, detail={"code": error.code})


@router.put(
    "/tracking/check-in",
    response_model=NutritionDailyTrackingResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_daily_check_in(
    payload: DailyCheckInInput, db: DatabaseSession, user: CurrentUser
) -> NutritionDailyTrackingResponse:
    try:
        return submit_check_in(db, user.id, payload.entry_date, payload.status, payload.note)
    except TrackingError as error:
        raise _tracking_error(error) from None


@router.post(
    "/tracking/entries/catalogue",
    response_model=NutritionTrackingEntryResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
def create_catalogue_consumption(
    payload: CatalogueConsumptionInput, db: DatabaseSession, user: CurrentUser
) -> NutritionTrackingEntryResponse:
    try:
        return add_catalogue_food(
            db,
            user.id,
            payload.entry_date,
            payload.food_id,
            Decimal(str(payload.grams)),
            payload.note,
        )
    except TrackingError as error:
        raise _tracking_error(error) from None


@router.post(
    "/tracking/entries/quick",
    response_model=NutritionTrackingEntryResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
def create_quick_consumption(
    payload: QuickApproximationInput, db: DatabaseSession, user: CurrentUser
) -> NutritionTrackingEntryResponse:
    return save_quick_approximation(
        db,
        user.id,
        payload.entry_date,
        payload.display_name,
        Decimal(str(payload.calories)),
        Decimal(str(payload.protein_g)) if payload.protein_g is not None else None,
    )


@router.put(
    "/tracking/free-meals/{meal_id}",
    response_model=NutritionDailyTrackingResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_free_meal_consumption(
    meal_id: UUID,
    payload: FreeMealTrackingInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionDailyTrackingResponse:
    try:
        return save_free_meal(
            db,
            user.id,
            meal_id,
            payload.entry_date,
            Decimal(str(payload.calories)),
            Decimal(str(payload.protein_g)),
            Decimal(str(payload.carbohydrate_g)),
            Decimal(str(payload.fat_g)),
        )
    except TrackingError as error:
        raise _tracking_error(error) from None


@router.get("/tracking/days/{entry_date}", response_model=NutritionDailyTrackingResponse)
def read_daily_tracking(
    entry_date: date, db: DatabaseSession, user: CurrentUser
) -> NutritionDailyTrackingResponse:
    return daily_summary(db, user.id, entry_date)


@router.get("/tracking/history", response_model=list[NutritionDailyTrackingResponse])
def read_tracking_history(
    start: date, end: date, db: DatabaseSession, user: CurrentUser
) -> list[NutritionDailyTrackingResponse]:
    if end < start or (end - start).days > 366:
        raise HTTPException(status_code=422, detail={"code": "INVALID_DATE_RANGE"})
    return history(db, user.id, start, end)


@router.get("/tracking/recent-foods", response_model=list[NutritionRecentFoodResponse])
def read_recent_foods(
    db: DatabaseSession,
    user: CurrentUser,
    limit: int = Query(default=20, ge=1, le=50),
) -> list[NutritionRecentFoodResponse]:
    return recent_foods(db, user.id, limit)


@router.put(
    "/tracking/entries/{entry_id}",
    response_model=NutritionTrackingEntryResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_consumption_entry(
    entry_id: UUID,
    payload: ConsumptionEntryEditInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionTrackingEntryResponse:
    try:
        return edit_entry(
            db,
            user.id,
            entry_id,
            grams=Decimal(str(payload.grams)) if payload.grams is not None else None,
            display_name=payload.display_name,
            calories=Decimal(str(payload.calories)) if payload.calories is not None else None,
            protein=Decimal(str(payload.protein_g)) if payload.protein_g is not None else None,
            note=payload.note,
            fields=set(payload.model_fields_set),
        )
    except TrackingError as error:
        raise _tracking_error(error) from None


@router.put(
    "/tracking/planned-meals/{meal_id}",
    response_model=NutritionDailyTrackingResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_planned_meal_tracking(
    meal_id: UUID,
    payload: PlannedMealTrackingInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionDailyTrackingResponse:
    try:
        return adjust_planned_meal(
            db,
            user.id,
            meal_id,
            payload.entry_date,
            payload.status,
            Decimal(str(payload.portion_ratio)) if payload.portion_ratio is not None else None,
        )
    except TrackingError as error:
        raise _tracking_error(error) from None


@router.delete(
    "/tracking/entries/{entry_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_trusted_origin)],
)
def remove_consumption_entry(entry_id: UUID, db: DatabaseSession, user: CurrentUser) -> None:
    try:
        delete_entry(db, user.id, entry_id)
    except TrackingError as error:
        raise _tracking_error(error) from None


def _food_photo_error(error: FoodPhotoError) -> HTTPException:
    error_status = (
        status.HTTP_404_NOT_FOUND if error.code.endswith("NOT_FOUND") else status.HTTP_409_CONFLICT
    )
    if error.code in {"INVALID_FOOD_PHOTO", "FOOD_PHOTO_TOO_LARGE", "image_too_large"}:
        error_status = status.HTTP_422_UNPROCESSABLE_CONTENT
    if error.code in {"FOOD_PHOTO_PROVIDER_UNAVAILABLE", "FOOD_PHOTO_STORAGE_UNAVAILABLE"}:
        error_status = status.HTTP_503_SERVICE_UNAVAILABLE
    detail: dict[str, object] = {"code": error.code}
    if error.meta:
        detail["meta"] = dict(error.meta)
    return HTTPException(status_code=error_status, detail=detail)


@router.post(
    "/tracking/photo-estimates",
    openapi_extra=multipart_openapi(SingleFileUpload),
    response_model=NutritionFoodPhotoEstimateResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(require_trusted_origin)],
)
async def create_food_photo_estimate(
    db: DatabaseSession,
    user: CurrentUser,
    request: Request,
    settings: AppSettings,
    consent: Annotated[bool, Header(alias="X-Fitician-Food-Photo-Consent")],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
    accept_language: Annotated[str | None, Header(alias="Accept-Language")] = None,
    language: str = Query(default="fa"),
) -> NutritionFoodPhotoEstimateResponse:
    require_entitlement(db, user.id, EntitlementCode.NUTRITION_FOOD_PHOTO_ANALYZE)
    try:
        if idempotency_key is not None and not 8 <= len(idempotency_key) <= 128:
            raise FoodPhotoError("INVALID_IDEMPOTENCY_KEY")
        replayed = replay_idempotent_photo(db, user.id, idempotency_key)
        if replayed is not None:
            return replayed
        await _consume_nutrition_rate_limit(
            request,
            db,
            user.id,
            settings,
            operation="food_photo_estimation",
            limit=settings.food_photo_rate_limit,
        )
        resolved_lang = (
            "en"
            if (language == "en" or (accept_language and accept_language.lower().startswith("en")))
            else "fa"
        )
        async with bounded_upload_form(
            request, SingleFileUpload, max_bytes=settings.food_photo_max_bytes, max_fields=0
        ) as form:
            return await enqueue_photo(
                db,
                user.id,
                form.file,
                consent,
                settings,
                idempotency_key,
                language=resolved_lang,
                correlation_id=getattr(request.state, "request_id", None),
            )
    except RateLimitExceeded as error:
        raise HTTPException(
            status_code=429,
            detail={"code": "RATE_LIMIT_EXCEEDED"},
            headers={"Retry-After": str(error.retry_after_seconds)},
        ) from None
    except FoodPhotoError as error:
        raise _food_photo_error(error) from None


@router.get(
    "/tracking/photo-estimates",
    response_model=list[NutritionFoodPhotoEstimateResponse],
)
def read_food_photo_estimates(
    db: DatabaseSession,
    user: CurrentUser,
    limit: int = Query(default=20, ge=1, le=100),
) -> list[NutritionFoodPhotoEstimateResponse]:
    return list_photos(db, user.id, limit=limit)


@router.get(
    "/tracking/photo-estimates/{estimate_id}",
    response_model=NutritionFoodPhotoEstimateResponse,
)
def read_food_photo_estimate(
    estimate_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionFoodPhotoEstimateResponse:
    try:
        return get_photo(db, user.id, estimate_id)
    except FoodPhotoError as error:
        raise _food_photo_error(error) from None


@router.patch(
    "/tracking/photo-estimates/{estimate_id}/items/{item_id}",
    response_model=NutritionFoodPhotoEstimateResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def correct_food_photo_estimate_item(
    estimate_id: UUID,
    item_id: str,
    payload: FoodPhotoItemCorrectionInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionFoodPhotoEstimateResponse:
    try:
        return correct_photo_item(
            db,
            user.id,
            estimate_id,
            item_id,
            food_id=payload.food_id,
            estimated_amount=(
                Decimal(str(payload.estimated_amount))
                if payload.estimated_amount is not None
                else None
            ),
            remove=payload.remove,
        )
    except FoodPhotoError as error:
        raise _food_photo_error(error) from None


@router.post(
    "/tracking/photo-estimates/{estimate_id}/confirm",
    response_model=list[NutritionFoodPhotoConfirmationResponse],
    dependencies=[Depends(require_trusted_origin)],
)
def confirm_food_photo_estimate(
    estimate_id: UUID,
    payload: FoodPhotoConfirmInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> list[NutritionFoodPhotoConfirmationResponse]:
    try:
        return confirm_photo(db, user.id, estimate_id, payload.entry_date)
    except FoodPhotoError as error:
        raise _food_photo_error(error) from None


@router.post(
    "/tracking/photo-estimates/{estimate_id}/free-meal-preview",
    response_model=NutritionFoodPhotoMacroPreviewResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def confirm_free_meal_photo_preview(
    estimate_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionFoodPhotoMacroPreviewResponse:
    try:
        return confirm_photo_macro_preview(db, user.id, estimate_id)
    except FoodPhotoError as error:
        raise _food_photo_error(error) from None


@router.delete(
    "/tracking/photo-estimates/{estimate_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_trusted_origin)],
)
def remove_food_photo_estimate(
    estimate_id: UUID, db: DatabaseSession, user: CurrentUser, settings: AppSettings
) -> None:
    try:
        delete_photo(db, user.id, estimate_id, settings)
    except FoodPhotoError as error:
        raise _food_photo_error(error) from None


@router.post(
    "/tracking/photo-estimates/{estimate_id}/access-grant",
    response_model=PrivateAccessGrantResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def grant_food_photo_access(
    estimate_id: UUID, db: DatabaseSession, user: CurrentUser, settings: AppSettings
) -> PrivateAccessGrantResponse:
    try:
        authorize_photo_access(db, user.id, estimate_id)
    except FoodPhotoError as error:
        raise _food_photo_error(error) from None
    token = create_private_access_token(
        settings,
        actor_user_id=user.id,
        resource_id=estimate_id,
        purpose="food_photo",
    )
    return {
        "access_url": (
            f"/api/v1/nutrition/tracking/photo-estimates/{estimate_id}/file?token={token}"
        ),
        "expires_in_seconds": settings.private_file_access_ttl_seconds,
    }


@router.get("/tracking/photo-estimates/{estimate_id}/file")
def download_food_photo(
    estimate_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
    settings: AppSettings,
    token: Annotated[str | None, Query()] = None,
) -> StreamingResponse:
    try:
        if token is None:
            raise PrivateAccessError
        verify_private_access_token(
            settings,
            token,
            actor_user_id=user.id,
            resource_id=estimate_id,
            purpose="food_photo",
        )
        handle, content_type = open_photo(db, user.id, estimate_id, settings)
    except PrivateAccessError:
        raise HTTPException(
            status_code=403, detail={"code": "PRIVATE_ACCESS_TOKEN_REQUIRED"}
        ) from None
    except FoodPhotoError as error:
        raise _food_photo_error(error) from None
    return StreamingResponse(handle, media_type=content_type)


@router.get("/adherence", response_model=NutritionAdherenceResponse)
def read_adherence(
    start: date, end: date, db: DatabaseSession, user: CurrentUser
) -> NutritionAdherenceResponse:
    if end < start or (end - start).days > 366:
        raise HTTPException(status_code=422, detail={"code": "INVALID_DATE_RANGE"})
    return adherence_history(db, user.id, start, end)


@router.get("/adaptive-preferences", response_model=NutritionAdaptivePreferencesResponse)
def read_adaptive_preferences(
    db: DatabaseSession, user: CurrentUser
) -> NutritionAdaptivePreferencesResponse:
    return adaptive_preferences(db, user.id)


@router.post(
    "/targets/confirm-update",
    response_model=NutritionTargetUpdateResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_confirmed_target(
    payload: TargetUpdateConfirmationInput, db: DatabaseSession, user: CurrentUser
) -> NutritionTargetUpdateResponse:
    try:
        return confirm_target_update(db, user.id, payload.requested_goal, payload.confirmed)
    except AdherenceError as error:
        raise HTTPException(status_code=409, detail={"code": error.code}) from None


def _clinical_error(error: ClinicalError) -> HTTPException:
    error_status = (
        status.HTTP_404_NOT_FOUND if error.code.endswith("NOT_FOUND") else status.HTTP_409_CONFLICT
    )
    if error.code == "PHYSICIAN_ROLE_REQUIRED":
        error_status = status.HTTP_403_FORBIDDEN
    if error.code in {"INVALID_LAB_DOCUMENT", "LAB_DOCUMENT_TOO_LARGE"}:
        error_status = status.HTTP_422_UNPROCESSABLE_CONTENT
    return HTTPException(status_code=error_status, detail={"code": error.code})


@router.post(
    "/labs",
    openapi_extra=multipart_openapi(LabUploadForm),
    response_model=NutritionLabUploadResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
async def create_lab_document(
    db: DatabaseSession,
    user: CurrentUser,
    request: Request,
    settings: AppSettings,
) -> NutritionLabUploadResponse:
    require_entitlement(db, user.id, EntitlementCode.NUTRITION_LABS_MANAGE)
    try:
        await _consume_nutrition_rate_limit(
            request,
            db,
            user.id,
            settings,
            operation="nutrition_lab_upload",
            limit=settings.nutrition_lab_upload_rate_limit,
        )
        async with bounded_upload_form(
            request,
            LabUploadForm,
            max_bytes=settings.nutrition_lab_max_bytes,
            max_fields=35,
            list_fields=("request_ids",),
        ) as form:
            return await upload_lab(
                db,
                user.id,
                form.file,
                settings,
                test_date=form.test_date,
                laboratory_name=form.laboratory_name,
                user_note=form.user_note,
                category=form.category,
                request_id=form.request_id,
                request_ids=form.request_ids,
            )
    except RateLimitExceeded as error:
        raise HTTPException(
            status_code=429,
            detail={"code": "RATE_LIMIT_EXCEEDED"},
            headers={"Retry-After": str(error.retry_after_seconds)},
        ) from None
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.get("/labs", response_model=list[NutritionLabDocumentResponse])
def read_lab_documents(
    db: DatabaseSession, user: CurrentUser
) -> list[NutritionLabDocumentResponse]:
    return list_labs(db, user.id)


@router.get("/labs/{document_id}/file")
def download_lab_document(
    document_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
    settings: AppSettings,
    token: Annotated[str | None, Query()] = None,
) -> StreamingResponse:
    try:
        if token is None:
            raise PrivateAccessError
        verify_private_access_token(
            settings,
            token,
            actor_user_id=user.id,
            resource_id=document_id,
            purpose="nutrition_lab",
        )
        handle, content_type, filename = open_lab(db, user.id, document_id, settings)
    except PrivateAccessError:
        raise HTTPException(
            status_code=403, detail={"code": "PRIVATE_ACCESS_TOKEN_REQUIRED"}
        ) from None
    except ClinicalError as error:
        raise _clinical_error(error) from None
    return StreamingResponse(
        handle,
        media_type=content_type,
        headers={"Content-Disposition": f'inline; filename="{filename}"'},
    )


@router.post(
    "/labs/{document_id}/access-grant",
    response_model=PrivateAccessGrantResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def grant_lab_document_access(
    document_id: UUID, db: DatabaseSession, user: CurrentUser, settings: AppSettings
) -> PrivateAccessGrantResponse:
    try:
        authorize_lab_access(db, user.id, document_id)
    except ClinicalError as error:
        raise _clinical_error(error) from None
    token = create_private_access_token(
        settings,
        actor_user_id=user.id,
        resource_id=document_id,
        purpose="nutrition_lab",
    )
    return {
        "access_url": f"/api/v1/nutrition/labs/{document_id}/file?token={token}",
        "expires_in_seconds": settings.private_file_access_ttl_seconds,
    }


@router.delete(
    "/labs/{document_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_trusted_origin)],
)
def remove_lab_document(
    document_id: UUID, db: DatabaseSession, user: CurrentUser, settings: AppSettings
) -> None:
    try:
        delete_lab(db, user.id, document_id, settings)
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.get("/physician/reviews", response_model=list[PhysicianReviewQueueItemResponse])
def read_physician_queue(
    db: DatabaseSession,
    user: CurrentUser,
    view: PhysicianQueueView = "pending",
) -> list[PhysicianReviewQueueItemResponse]:
    try:
        return [
            PhysicianReviewQueueItemResponse.model_validate(item)
            for item in review_queue(db, user.id, view)
        ]
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.get("/physician/access")
def read_physician_access(db: DatabaseSession, user: CurrentUser) -> dict[str, bool]:
    try:
        require_physician(db, user.id)
    except ClinicalError as error:
        raise _clinical_error(error) from None
    return {"authorized": True}


@router.get("/lab-requests", response_model=list[NutritionLabRequestResponse])
def read_user_lab_requests(
    db: DatabaseSession, user: CurrentUser
) -> list[NutritionLabRequestResponse]:
    return list_lab_requests(db, user.id)


@router.get(
    "/physician/plans/{plan_id}/labs",
    response_model=list[NutritionLabDocumentResponse],
)
def read_physician_lab_documents(
    plan_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
) -> list[NutritionLabDocumentResponse]:
    try:
        return list_physician_labs(db, user.id, plan_id)
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.put(
    "/physician/labs/{document_id}/review",
    response_model=NutritionLabDocumentResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_physician_lab_review(
    document_id: UUID,
    payload: PhysicianLabReviewInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionLabDocumentResponse:
    try:
        return review_lab_document(
            db,
            user.id,
            document_id,
            payload.review_status,
            payload.notes,
        )
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.put(
    "/physician/lab-requests/{request_id}",
    response_model=NutritionLabRequestMutationResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_physician_lab_request(
    request_id: UUID,
    payload: PhysicianLabRequestTransitionInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionLabRequestMutationResponse:
    if payload.status not in {
        NutritionLabRequestStatus.REVIEWED,
        NutritionLabRequestStatus.CANCELLED,
    }:
        raise HTTPException(status_code=422, detail={"code": "INVALID_LAB_REQUEST_TRANSITION"})
    try:
        return transition_lab_request(db, user.id, request_id, payload.status)
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.post(
    "/physician/reviews/{review_id}/claim",
    response_model=NutritionReviewClaimResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def claim_physician_review(
    review_id: UUID, db: DatabaseSession, user: CurrentUser
) -> NutritionReviewClaimResponse:
    try:
        return claim_review(db, user.id, review_id)
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.post(
    "/physician/plans/{plan_id}/request-labs",
    response_model=NutritionLabRequestCreatedResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def create_physician_lab_request(
    plan_id: UUID,
    payload: PhysicianLabRequestInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionLabRequestCreatedResponse:
    try:
        return request_labs(
            db,
            user.id,
            plan_id,
            payload.expected_plan_revision_id,
            payload.requested_tests,
            payload.user_visible_reason,
        )
    except ClinicalError as error:
        raise _clinical_error(error) from None


def _supplement_error(error: SupplementError) -> HTTPException:
    error_status = (
        status.HTTP_403_FORBIDDEN
        if error.code == "PHYSICIAN_ROLE_REQUIRED"
        else status.HTTP_409_CONFLICT
    )
    if error.code.endswith("NOT_FOUND"):
        error_status = status.HTTP_404_NOT_FOUND
    return HTTPException(status_code=error_status, detail={"code": error.code})


@router.get(
    "/supplements/catalogue",
    response_model=list[NutritionSupplementCatalogueResponse],
)
def read_supplement_catalogue(
    db: DatabaseSession, user: CurrentUser
) -> list[NutritionSupplementCatalogueResponse]:
    return list_catalogue(db)


@router.put(
    "/admin/supplements/catalogue",
    response_model=NutritionSupplementCatalogueResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_supplement_catalogue(
    payload: SupplementCatalogueInput, db: DatabaseSession, admin: AdminUser
) -> NutritionSupplementCatalogueResponse:
    del admin
    return save_catalogue(db, payload.model_dump(mode="json"))


@router.post(
    "/physician/plans/{plan_id}/supplement-orders",
    response_model=NutritionSupplementOrderResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
def create_physician_supplement_order(
    plan_id: UUID,
    payload: PhysicianSupplementOrderInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionSupplementOrderResponse:
    try:
        data = payload.model_dump(mode="python", exclude={"supplement_id"})
        return create_order(db, user.id, plan_id, payload.supplement_id, data)
    except SupplementError as error:
        raise _supplement_error(error) from None


@router.get(
    "/physician/plans/{plan_id}/supplement-orders",
    response_model=list[NutritionSupplementOrderResponse],
)
def read_physician_supplement_orders(
    plan_id: UUID, db: DatabaseSession, user: CurrentUser
) -> list[NutritionSupplementOrderResponse]:
    try:
        return list_physician_orders(db, user.id, plan_id)
    except SupplementError as error:
        raise _supplement_error(error) from None


@router.put(
    "/physician/supplement-orders/{order_id}",
    response_model=NutritionSupplementOrderResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def modify_physician_supplement_order(
    order_id: UUID,
    payload: PhysicianSupplementOrderInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionSupplementOrderResponse:
    try:
        data = payload.model_dump(mode="python", exclude={"supplement_id"})
        return update_order(db, user.id, order_id, payload.supplement_id, data)
    except SupplementError as error:
        raise _supplement_error(error) from None


@router.post(
    "/physician/supplement-orders/{order_id}/transition",
    response_model=NutritionSupplementOrderResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_supplement_order_status(
    order_id: UUID,
    payload: SupplementTransitionInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionSupplementOrderResponse:
    try:
        return transition_order(
            db, user.id, order_id, NutritionSupplementOrderStatus(payload.status)
        )
    except SupplementError as error:
        raise _supplement_error(error) from None


@router.get("/supplement-orders", response_model=list[NutritionSupplementOrderResponse])
def read_user_supplement_orders(
    db: DatabaseSession, user: CurrentUser
) -> list[NutritionSupplementOrderResponse]:
    return list_user_orders(db, user.id)


@router.post(
    "/supplement-orders/{order_id}/acknowledge",
    response_model=NutritionSupplementOrderResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def acknowledge_supplement_order(
    order_id: UUID,
    payload: SupplementAcknowledgementInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionSupplementOrderResponse:
    require_entitlement(db, user.id, EntitlementCode.NUTRITION_SUPPLEMENTS_MANAGE)
    try:
        return acknowledge_order(db, user.id, order_id, payload.adherence_note)
    except SupplementError as error:
        raise _supplement_error(error) from None


@router.get("/progress-review", response_model=NutritionProgressReviewResponse)
def read_progress_review(db: DatabaseSession, user: CurrentUser) -> NutritionProgressReviewResponse:
    return review_progress(db, user.id)


@router.post(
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
