from typing import Literal, cast
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    Request,
    status,
)
from sqlalchemy import func, select

from app.admin.dependencies import AdminUser
from app.admin.media import (
    MediaStorageError,
    MediaValidationError,
    discard_managed_media_path,
    discard_media,
    store_image_upload,
)
from app.auth.cookies import require_trusted_origin
from app.media.uploads import SingleFileUpload, bounded_upload_form, multipart_openapi
from app.nutrition.catalogue_options import search_catalogue_options
from app.nutrition.catalogue_view import admin_food_catalogue, member_food_catalogue
from app.nutrition.enums import (
    FoodVerificationStatus,
    MealCategory,
    NutritionDietStyle,
)
from app.nutrition.food_catalogue import (
    list_verified_foods,
    retire_catalogue_food,
    save_catalogue_food,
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
)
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
from app.nutrition.schemas import (
    AdminFoodCataloguePageResponse,
    CatalogueFoodResponse,
    CatalogueFoodWrite,
    CatalogueMealImageResponse,
    CatalogueMealPageResponse,
    CatalogueMealResponse,
    CatalogueMealWrite,
    FoodCatalogueImageResponse,
    FoodCataloguePageResponse,
    NutritionCatalogueOptionPageResponse,
    NutritionProgramPageResponse,
    NutritionProgramResponse,
    NutritionProgramWrite,
    PreparedRecipePreviewResponse,
    PreparedRecipeWrite,
    SharedCatalogueMealPageResponse,
)
from app.profile.enums import ProductMode
from app.profile.models import UserProfile

from .shared import (
    _NUTRITION_CATALOGUE_OPTIONS_CACHE,
    _NUTRITION_FOOD_CATALOGUE_CACHE,
    _NUTRITION_FOODS_CACHE,
    _NUTRITION_MEALS_CACHE,
    NUTRITION_PREFIX,
    AppSettings,
    CurrentUser,
    DatabaseSession,
    _cached_catalogue_read,
    _nutrition_media_error,
    _nutrition_storage_error,
    _nutrition_value_error,
)

foods_router = APIRouter(prefix=NUTRITION_PREFIX)
meals_router = APIRouter(prefix=NUTRITION_PREFIX)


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


@foods_router.get("/foods", response_model=list[CatalogueFoodResponse])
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


@foods_router.get(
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


@foods_router.get(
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


@foods_router.get(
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


@foods_router.post(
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
    from app.nutrition.router import _invalidate_nutrition_cache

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


@foods_router.post(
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
    from app.nutrition.router import _invalidate_nutrition_cache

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


@meals_router.get(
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


@meals_router.get(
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


@meals_router.post(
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


@meals_router.get(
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


@meals_router.post(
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
    from app.nutrition.router import _invalidate_nutrition_cache

    del admin
    try:
        meal = create_meal(db, payload)
    except ValueError as error:
        raise _nutrition_value_error(error, "MEAL_CATALOGUE_INVALID") from None
    await _invalidate_nutrition_cache(
        request, _NUTRITION_MEALS_CACHE, _NUTRITION_CATALOGUE_OPTIONS_CACHE
    )
    return meal_response(meal, db)


@meals_router.put(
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
    from app.nutrition.router import _invalidate_nutrition_cache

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


@meals_router.post(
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
    from app.nutrition.router import _invalidate_nutrition_cache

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


@meals_router.delete(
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
    from app.nutrition.router import _invalidate_nutrition_cache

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


@meals_router.get(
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


@meals_router.get(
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


@meals_router.post(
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


@meals_router.put(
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


@meals_router.delete(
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


@meals_router.post(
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


@meals_router.delete(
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
    from app.nutrition.router import _invalidate_nutrition_cache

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
