from fastapi import APIRouter

from app.database.session import isolated_session as isolated_session
from app.nutrition.price_execution import (
    resolve_price_update_execution as resolve_price_update_execution,
)
from app.nutrition.price_execution import (
    resolve_single_food_price_researcher as resolve_single_food_price_researcher,
)
from app.nutrition.price_providers import configured_providers as configured_providers
from app.nutrition.price_update_service import run_price_update_async as run_price_update_async
from app.nutrition.security import consume_rate_limit as consume_rate_limit

from .routers import (
    adherence_progress,
    catalogues,
    clinical_supplements,
    plans,
    pricing,
    profile_estimates,
    tracking_photos,
)
from .routers.shared import (
    _consume_nutrition_rate_limit as _consume_nutrition_rate_limit,
)
from .routers.shared import (
    _invalidate_nutrition_cache as _invalidate_nutrition_cache,
)

# Keep the full prefix on each leaf router so request diagnostics see the registered path.
router = APIRouter(tags=["nutrition"])
router.include_router(catalogues.foods_router)
router.include_router(pricing.food_prices_router)
router.include_router(catalogues.meals_router)
router.include_router(pricing.monitoring_router)
router.include_router(profile_estimates.router)
router.include_router(plans.router)
router.include_router(tracking_photos.router)
router.include_router(adherence_progress.adherence_router)
router.include_router(clinical_supplements.router)
router.include_router(adherence_progress.progress_router)
