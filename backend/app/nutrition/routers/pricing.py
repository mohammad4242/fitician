from decimal import Decimal
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Request,
    status,
)
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from app.admin.dependencies import AdminUser
from app.auth.cookies import require_trusted_origin
from app.nutrition.ai_price_research import (
    FoodPriceResearchError,
    FoodPriceResearchFood,
    canonical_source_domain,
    median_band_indices,
)
from app.nutrition.enums import (
    FoodVerificationStatus,
    PriceUpdateTriggerKind,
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
from app.nutrition.price_overrides import create_price_override
from app.nutrition.pricing import floor_price_to_thousand_toman
from app.nutrition.schemas import (
    FoodPriceOverrideInput,
    FoodPriceOverrideResponse,
    SingleFoodPriceResearchQuoteResponse,
    SingleFoodPriceResearchResponse,
)

from .shared import NUTRITION_PREFIX, AppSettings, DatabaseSession, _nutrition_value_error

food_prices_router = APIRouter(prefix=NUTRITION_PREFIX)
monitoring_router = APIRouter(prefix=NUTRITION_PREFIX)


@food_prices_router.post(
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


@food_prices_router.post(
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
    from app.nutrition.router import resolve_single_food_price_researcher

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
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "AI_CONFIGURATION_INVALID"},
        ) from None
    if researcher is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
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


@monitoring_router.get("/admin/monitoring")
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


@monitoring_router.post(
    "/admin/prices/refresh",
    dependencies=[Depends(require_trusted_origin)],
)
async def trigger_manual_price_refresh(
    request: Request,
    db: DatabaseSession,
    admin: AdminUser,
    settings: AppSettings,
) -> dict[str, object]:
    from app.nutrition.router import (
        configured_providers,
        resolve_price_update_execution,
        run_price_update_async,
    )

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
