from datetime import date
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    Header,
    HTTPException,
    Query,
    Request,
    status,
)
from fastapi.responses import StreamingResponse

from app.auth.cookies import require_trusted_origin
from app.entitlements.enums import EntitlementCode
from app.entitlements.service import require_entitlement
from app.media.uploads import SingleFileUpload, bounded_upload_form, multipart_openapi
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
from app.nutrition.schemas import (
    CatalogueConsumptionInput,
    ConsumptionEntryEditInput,
    DailyCheckInInput,
    FoodPhotoConfirmInput,
    FoodPhotoItemCorrectionInput,
    FreeMealTrackingInput,
    NutritionDailyTrackingResponse,
    NutritionFoodPhotoConfirmationResponse,
    NutritionFoodPhotoEstimateResponse,
    NutritionFoodPhotoMacroPreviewResponse,
    NutritionRecentFoodResponse,
    NutritionTrackingEntryResponse,
    PlannedMealTrackingInput,
    PrivateAccessGrantResponse,
    QuickApproximationInput,
)
from app.nutrition.security import (
    PrivateAccessError,
    RateLimitExceeded,
    create_private_access_token,
    verify_private_access_token,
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

from .shared import NUTRITION_PREFIX, AppSettings, CurrentUser, DatabaseSession

router = APIRouter(prefix=NUTRITION_PREFIX)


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
        return NutritionDailyTrackingResponse.model_validate(
            submit_check_in(db, user.id, payload.entry_date, payload.status, payload.note)
        )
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
        return NutritionTrackingEntryResponse.model_validate(
            add_catalogue_food(
                db,
                user.id,
                payload.entry_date,
                payload.food_id,
                Decimal(str(payload.grams)),
                payload.note,
            )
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
    return NutritionTrackingEntryResponse.model_validate(
        save_quick_approximation(
            db,
            user.id,
            payload.entry_date,
            payload.display_name,
            Decimal(str(payload.calories)),
            Decimal(str(payload.protein_g)) if payload.protein_g is not None else None,
        )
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
        return NutritionDailyTrackingResponse.model_validate(
            save_free_meal(
                db,
                user.id,
                meal_id,
                payload.entry_date,
                Decimal(str(payload.calories)),
                Decimal(str(payload.protein_g)),
                Decimal(str(payload.carbohydrate_g)),
                Decimal(str(payload.fat_g)),
            )
        )
    except TrackingError as error:
        raise _tracking_error(error) from None


@router.get("/tracking/days/{entry_date}", response_model=NutritionDailyTrackingResponse)
def read_daily_tracking(
    entry_date: date, db: DatabaseSession, user: CurrentUser
) -> NutritionDailyTrackingResponse:
    return NutritionDailyTrackingResponse.model_validate(daily_summary(db, user.id, entry_date))


@router.get("/tracking/history", response_model=list[NutritionDailyTrackingResponse])
def read_tracking_history(
    start: date, end: date, db: DatabaseSession, user: CurrentUser
) -> list[NutritionDailyTrackingResponse]:
    if end < start or (end - start).days > 366:
        raise HTTPException(status_code=422, detail={"code": "INVALID_DATE_RANGE"})
    return [
        NutritionDailyTrackingResponse.model_validate(item)
        for item in history(db, user.id, start, end)
    ]


@router.get("/tracking/recent-foods", response_model=list[NutritionRecentFoodResponse])
def read_recent_foods(
    db: DatabaseSession,
    user: CurrentUser,
    limit: int = Query(default=20, ge=1, le=50),
) -> list[NutritionRecentFoodResponse]:
    return [
        NutritionRecentFoodResponse.model_validate(item)
        for item in recent_foods(db, user.id, limit)
    ]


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
        return NutritionTrackingEntryResponse.model_validate(
            edit_entry(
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
        return NutritionDailyTrackingResponse.model_validate(
            adjust_planned_meal(
                db,
                user.id,
                meal_id,
                payload.entry_date,
                payload.status,
                Decimal(str(payload.portion_ratio)) if payload.portion_ratio is not None else None,
            )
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
    from app.nutrition.router import _consume_nutrition_rate_limit

    require_entitlement(db, user.id, EntitlementCode.NUTRITION_FOOD_PHOTO_ANALYZE)
    try:
        if idempotency_key is not None and not 8 <= len(idempotency_key) <= 128:
            raise FoodPhotoError("INVALID_IDEMPOTENCY_KEY")
        replayed = replay_idempotent_photo(db, user.id, idempotency_key)
        if replayed is not None:
            return NutritionFoodPhotoEstimateResponse.model_validate(replayed)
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
            return NutritionFoodPhotoEstimateResponse.model_validate(
                await enqueue_photo(
                    db,
                    user.id,
                    form.file,
                    consent,
                    settings,
                    idempotency_key,
                    language=resolved_lang,
                    correlation_id=getattr(request.state, "request_id", None),
                )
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
    return [
        NutritionFoodPhotoEstimateResponse.model_validate(item)
        for item in list_photos(db, user.id, limit=limit)
    ]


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
        return NutritionFoodPhotoEstimateResponse.model_validate(
            get_photo(db, user.id, estimate_id)
        )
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
        return NutritionFoodPhotoEstimateResponse.model_validate(
            correct_photo_item(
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
        return [
            NutritionFoodPhotoConfirmationResponse.model_validate(item)
            for item in confirm_photo(db, user.id, estimate_id, payload.entry_date)
        ]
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
        return NutritionFoodPhotoMacroPreviewResponse.model_validate(
            confirm_photo_macro_preview(db, user.id, estimate_id)
        )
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
    return PrivateAccessGrantResponse.model_validate(
        {
            "access_url": (
                f"/api/v1/nutrition/tracking/photo-estimates/{estimate_id}/file?token={token}"
            ),
            "expires_in_seconds": settings.private_file_access_ttl_seconds,
        }
    )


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
