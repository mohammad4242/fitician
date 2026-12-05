import logging
import mimetypes
import socket
import time
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from contextlib import AsyncExitStack, asynccontextmanager
from datetime import UTC, datetime

import httpx
from fastapi import FastAPI, HTTPException, Request, Response, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import func, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.access_management.exceptions import AccessManagementError
from app.access_management.public_router import router as public_campaign_router
from app.access_management.router import router as access_management_router
from app.account_deletion.router import router as account_deletion_router
from app.admin.router import router as admin_router
from app.admin_audit.router import router as admin_audit_router
from app.ai.connectivity import router as ai_connectivity_router
from app.auth.providers import (
    build_apple_identity_provider,
    build_email_provider,
    build_google_identity_provider,
    build_sms_provider,
)
from app.auth.router import router as auth_router
from app.billing.admin_router import router as billing_admin_router
from app.billing.exceptions import BillingError
from app.billing.providers import build_payment_providers
from app.billing.router import router as billing_router
from app.body_analysis.admin_config.router import router as admin_ai_settings_router
from app.body_analysis.comparison_router import router as body_progress_comparison_router
from app.body_analysis.history_router import router as body_progress_history_router
from app.body_analysis.router import admin_router as body_analysis_admin_router
from app.body_analysis.router import review_router as body_analysis_review_router
from app.body_analysis.router import router as body_analysis_router
from app.body_photos.router import router as body_photo_router
from app.cache.service import CacheService
from app.config import Settings, get_settings
from app.database.session import get_engine
from app.entitlements.exceptions import (
    AccessTermTooShortError,
    EntitlementQuotaExceededError,
    EntitlementRequiredError,
)
from app.entitlements.router import router as entitlements_router
from app.errors import (
    CORRELATION_ID_HEADER,
    build_error_response,
    create_request_id,
    error_response,
)
from app.exercises.public_router import router as public_exercises_router
from app.exercises.router import router as exercises_router
from app.infrastructure.rate_limiter import RedisRateLimiter
from app.infrastructure.redis import create_redis_service
from app.media.delivery import deliver_public_media
from app.media.factory import build_s3_storage
from app.media.storage import ObjectStorage
from app.notifications.router import router as notifications_router
from app.nutrition.router import router as nutrition_router
from app.observability.diagnostics_router import (
    client_router as diagnostics_client_router,
)
from app.observability.diagnostics_router import (
    router as diagnostics_admin_router,
)
from app.observability.diagnostics_runtime import (
    DiagnosticsRuntime,
    mark_database_failure,
    mark_http_error,
)
from app.observability.diagnostics_runtime import (
    diagnostics_middleware as run_diagnostics_middleware,
)
from app.observability.logging import configure_structured_logging, log_event, request_log_id
from app.observability.metrics import MetricsRegistry, route_label_from_scope
from app.profile.router import router as profile_router
from app.program_conversations.router import router as program_conversations_router
from app.program_timeline.router import router as program_timeline_router
from app.progress.router import router as progress_router
from app.support.router import admin_router as support_admin_router
from app.support.router import router as support_router
from app.workout_cycles.router import router as workout_cycles_router
from app.workout_reviews.router import (
    member_router as workout_member_reviews_router,
)
from app.workout_reviews.router import (
    router as workout_reviews_router,
)
from app.workouts.router import router as workout_plans_router

logger = logging.getLogger(__name__)


def create_app(
    settings: Settings | None = None,
    *,
    public_media_storage: ObjectStorage | None = None,
) -> FastAPI:
    active_settings = settings or get_settings()
    configure_structured_logging()
    instance_id = active_settings.instance_id or socket.gethostname()
    active_settings.media_root.mkdir(parents=True, exist_ok=True)
    mimetypes.add_type("image/webp", ".webp")
    if active_settings.media_storage_backend == "s3" and public_media_storage is None:
        public_media_storage = build_s3_storage(active_settings)
    redis_service = create_redis_service(active_settings)
    metrics = MetricsRegistry()
    cache_service = CacheService(redis_service, active_settings, metrics)
    rate_limiter = RedisRateLimiter(
        redis_service,
        key_secret=active_settings.phone_otp_hmac_secret.get_secret_value(),
        metrics=metrics,
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        from app.observability.sentry import flush_sentry, initialize_sentry

        initialize_sentry("backend")
        zen_timeout = httpx.Timeout(active_settings.opencode_zen_timeout_seconds)
        ai_timeout = httpx.Timeout(active_settings.openrouter_timeout_seconds)
        agent_timeout = httpx.Timeout(active_settings.agent_service_connect_timeout_seconds)
        food_price_timeout = httpx.Timeout(active_settings.food_price_provider_timeout_seconds)
        async with (
            httpx.AsyncClient(
                timeout=zen_timeout,
                proxy=active_settings.opencode_zen_proxy_url or None,
                trust_env=False,
            ) as zen_client,
            httpx.AsyncClient(
                timeout=ai_timeout,
                proxy=active_settings.openrouter_proxy_url or None,
                trust_env=False,
            ) as ai_client,
            httpx.AsyncClient(timeout=agent_timeout, trust_env=False) as agent_client,
            httpx.AsyncClient(timeout=food_price_timeout, trust_env=False) as food_price_client,
            AsyncExitStack() as resources,
        ):
            google_verifier_client = resources.enter_context(
                httpx.Client(
                    timeout=httpx.Timeout(4.0, connect=1.5),
                    trust_env=False,
                    limits=httpx.Limits(max_connections=16, max_keepalive_connections=8),
                )
            )
            app.state.zen_http_client = zen_client
            app.state.ai_http_client = ai_client
            app.state.agent_http_client = agent_client
            app.state.food_price_http_client = food_price_client
            app.state.google_identity_provider = build_google_identity_provider(
                active_settings, google_verifier_client
            )
            app.state.redis = redis_service
            app.state.cache = cache_service
            app.state.rate_limiter = rate_limiter
            diagnostics_runtime = getattr(app.state, "diagnostics_runtime", None)
            if diagnostics_runtime is None:
                diagnostics_runtime = DiagnosticsRuntime(active_settings)
                app.state.diagnostics_runtime = diagnostics_runtime
            try:
                diagnostics_runtime.start()
            except Exception:
                log_event(
                    logger, "diagnostics startup failed", error_code="DIAGNOSTICS_START_FAILED"
                )
            try:
                yield
            finally:
                app.state.draining = True
                diagnostics_runtime.stop()
                flush_sentry()
                await redis_service.close()

    app = FastAPI(title="Fitician API", lifespan=lifespan)
    from app.debugging.router import router as debug_router

    app.include_router(debug_router)
    from app.debugging.connector_router import router as connector_router

    app.include_router(connector_router)
    from app.debugging.automation_router import router as automation_router

    app.include_router(automation_router)
    app.state.draining = False
    app.state.diagnostics_runtime = None
    app.state.metrics = metrics
    app.state.billing_providers = build_payment_providers(active_settings)
    app.state.email_provider = build_email_provider(active_settings)
    app.state.sms_provider = build_sms_provider(active_settings)
    app.state.apple_identity_provider = build_apple_identity_provider(active_settings)
    app.dependency_overrides[get_settings] = lambda: active_settings

    def probe_database() -> None:
        with Session(get_engine(active_settings)) as db:
            db.execute(text("SELECT 1"))

    @app.get("/healthz", include_in_schema=False)
    def healthz() -> dict[str, str]:
        if app.state.draining:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={"code": "SERVICE_UNAVAILABLE"},
            )
        probe_database()
        return {"status": "ok"}

    @app.get("/livez", include_in_schema=False)
    def livez() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/readyz", include_in_schema=False)
    async def readyz() -> JSONResponse:
        checks: dict[str, str] = {}
        if app.state.draining:
            return JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                content={"status": "not_ready", "checks": {"draining": "true"}},
            )
        try:
            # Pool checkout is synchronous. Blocking here prevents other requests from
            # finishing and returning the very connections the probe is waiting for.
            await run_in_threadpool(probe_database)
            checks["database"] = "ok"
        except SQLAlchemyError:
            checks["database"] = "failed"
        redis_result = await redis_service.ping()
        checks["redis"] = "ok" if redis_result.available else "degraded"
        metrics.set_gauge("fitician_redis_available", float(redis_result.available))
        ready = checks["database"] == "ok"
        return JSONResponse(
            status_code=status.HTTP_200_OK if ready else status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"status": "ok" if ready else "not_ready", "checks": checks},
        )

    @app.get("/metrics", include_in_schema=False)
    async def metrics_endpoint() -> Response:
        pool = get_engine(active_settings).pool
        metrics.set_gauge(
            "fitician_db_pool_checked_out",
            float(getattr(pool, "checkedout", lambda: 0)()),
        )
        metrics.set_gauge("fitician_db_pool_size", float(getattr(pool, "size", lambda: 0)()))
        metrics.set_gauge(
            "fitician_db_pool_overflow",
            float(getattr(pool, "overflow", lambda: 0)()),
        )
        redis_result = await redis_service.ping()
        metrics.set_gauge("fitician_redis_available", float(redis_result.available))
        if redis_result.latency_ms is not None:
            metrics.set_gauge("fitician_redis_ping_latency_ms", redis_result.latency_ms)
        try:
            from app.body_analysis.models import BodyAnalysis
            from app.notifications.models import NotificationEventDelivery
            from app.nutrition.models import NutritionFoodPhotoAnalysisJob

            with Session(get_engine(active_settings)) as db:
                queue_specs = (
                    (
                        "body_analysis",
                        BodyAnalysis,
                        "queued",
                        "analyzing",
                        "failed",
                        BodyAnalysis.attempt_count,
                    ),
                    (
                        "food_photo",
                        NutritionFoodPhotoAnalysisJob,
                        "queued",
                        "processing",
                        "failed",
                        NutritionFoodPhotoAnalysisJob.attempt_count,
                    ),
                    (
                        "notification_delivery",
                        NotificationEventDelivery,
                        "pending",
                        "processing",
                        "dead_letter",
                        NotificationEventDelivery.attempt_count,
                    ),
                )
                now = datetime.now(UTC)
                for queue_spec in queue_specs:
                    (
                        queue,
                        model,
                        queued_status,
                        processing_status,
                        failed_status,
                        attempts_column,
                    ) = queue_spec
                    queued = db.scalar(
                        select(func.count()).select_from(model).where(model.status == queued_status)
                    )
                    processing = db.scalar(
                        select(func.count())
                        .select_from(model)
                        .where(model.status == processing_status)
                    )
                    failed = db.scalar(
                        select(func.count()).select_from(model).where(model.status == failed_status)
                    )
                    oldest = db.scalar(
                        select(func.min(model.created_at)).where(
                            model.status.in_((queued_status, processing_status))
                        )
                    )
                    retries = (
                        db.scalar(
                            select(func.coalesce(func.sum(attempts_column), 0)).where(
                                model.status.in_((queued_status, processing_status, failed_status))
                            )
                        )
                        if attempts_column is not None
                        else 0
                    )
                    labels = {"queue": queue}
                    depth = (queued or 0) + (processing or 0)
                    metrics.set_labeled_gauge("fitician_queue_depth", labels, float(depth))
                    metrics.set_labeled_gauge(
                        "fitician_queue_queued_jobs", labels, float(queued or 0)
                    )
                    metrics.set_labeled_gauge(
                        "fitician_queue_processing_jobs", labels, float(processing or 0)
                    )
                    metrics.set_labeled_gauge(
                        "fitician_queue_failed_jobs", labels, float(failed or 0)
                    )
                    metrics.set_labeled_gauge(
                        "fitician_queue_retry_attempts", labels, float(retries or 0)
                    )
                    age_seconds = (
                        max(0.0, (now - oldest).total_seconds()) if oldest is not None else 0.0
                    )
                    metrics.set_labeled_gauge(
                        "fitician_queue_oldest_job_age_seconds", labels, age_seconds
                    )
        except SQLAlchemyError:
            metrics.set_gauge("fitician_queue_metrics_available", 0)
        return Response(metrics.render(), media_type="text/plain; version=0.0.4")

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(active_settings.allowed_frontend_origins),
        allow_credentials=True,
        allow_methods=["DELETE", "GET", "PATCH", "POST", "PUT"],
        allow_headers=[
            "Content-Type",
            "Idempotency-Key",
            CORRELATION_ID_HEADER,
            "traceparent",
            "X-Fitician-Platform",
            "X-Fitician-Version",
            "X-Fitician-Food-Photo-Consent",
            "X-Fitician-Client-Crop-Confirmed",
            "X-Fitician-Client-Crop-Confidence",
            "X-Fitician-Original-Height",
            "X-Fitician-Crop-Top",
            "X-Fitician-Crop-Bottom",
            "X-Fitician-Processed-SHA256",
            "X-Fitician-Crop-Evidence-SHA256",
        ],
        expose_headers=[CORRELATION_ID_HEADER, "traceparent", "X-Operation-ID"],
    )

    @app.middleware("http")
    async def diagnostics_context_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        return await run_diagnostics_middleware(
            request,
            call_next,
            getattr(app.state, "diagnostics_runtime", None),
        )

    @app.middleware("http")
    async def correlation_id_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        supplied_id = request.headers.get(CORRELATION_ID_HEADER)
        if request.url.path in {"/api/v1/auth/google", "/api/v1/auth/mobile/google"}:
            # Use server-generated log identifiers on the credential endpoints.
            supplied_id = None
        request_id = create_request_id(supplied_id)
        request.state.request_id = request_id
        context_token = request_log_id.set(request_id)
        try:
            response = await call_next(request)
        except Exception:
            logger.exception("Unhandled request exception", extra={"request_id": request_id})
            raise
        finally:
            request_log_id.reset(context_token)
        response.headers[CORRELATION_ID_HEADER] = request_id
        if request.url.path.startswith(
            (
                "/api/v1/workout-plans",
                "/api/v1/workout-reviews",
                "/api/v1/workout-cycles",
                "/api/v1/nutrition/plan",
                "/api/v1/nutrition/adherence",
                "/api/v1/nutrition/progress-review",
                "/api/v1/program-timeline",
                "/api/v1/entitlements",
            )
        ):
            response.headers["Cache-Control"] = "private, no-store"
        if active_settings.instance_header_enabled:
            response.headers["X-Fitician-Instance"] = instance_id
        return response

    @app.middleware("http")
    async def metrics_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        started = time.perf_counter()
        metrics.begin_request()
        try:
            response = await call_next(request)
        except Exception:
            log_event(
                logger,
                "http request failed",
                request_id=getattr(request.state, "request_id", None),
                status="error",
                duration_ms=round((time.perf_counter() - started) * 1000, 2),
            )
            metrics.finish_failed_request(
                method=request.method,
                route=route_label_from_scope(request.scope),
                duration_seconds=time.perf_counter() - started,
            )
            raise
        metrics.observe_http(
            method=request.method,
            route=route_label_from_scope(request.scope),
            status_code=response.status_code,
            duration_seconds=time.perf_counter() - started,
        )
        log_event(
            logger,
            "http request completed",
            request_id=getattr(request.state, "request_id", None),
            status=response.status_code,
            duration_ms=round((time.perf_counter() - started) * 1000, 2),
        )
        return response

    def request_id(request: Request) -> str:
        return create_request_id(getattr(request.state, "request_id", None))

    @app.exception_handler(HTTPException)
    async def http_error_handler(request: Request, error: HTTPException) -> JSONResponse:
        detail = error.detail
        code = detail.get("code") if isinstance(detail, Mapping) else None
        mark_http_error(request, code=code, error=error)
        return build_error_response(error, request_id(request))

    @app.exception_handler(SQLAlchemyError)
    async def database_error_handler(
        request: Request,
        _error: SQLAlchemyError,
    ) -> JSONResponse:
        mark_database_failure(request)
        log_event(
            logger,
            "database_failure",
            request_id=request_id(request),
            status="database_failure",
            error_code="DATABASE_UNAVAILABLE",
        )
        logger.exception(
            "Database request failed",
            extra={"request_id": request_id(request)},
        )
        return error_response(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            {"code": "SERVICE_UNAVAILABLE"},
            request_id(request),
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(
        request: Request,
        error: RequestValidationError,
    ) -> JSONResponse:
        mark_http_error(request, code="VALIDATION_ERROR", error=error)
        error_types = {item["type"] for item in error.errors()}
        error_code: str | None = None
        error_message: str | None = None
        if "AGE_NOT_SUPPORTED" in error_types:
            error_code = "AGE_NOT_SUPPORTED"
            error_message = "فیتیشن در حال حاضر فقط برای افراد ۱۸ سال و بالاتر ارائه می‌شود."
        elif "AGE_OUT_OF_RANGE" in error_types:
            error_code = "AGE_OUT_OF_RANGE"
            error_message = "تاریخ تولد واردشده پشتیبانی نمی‌شود."
        return error_response(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            {"code": error_code or "VALIDATION_ERROR", "message": error_message}
            if error_code is not None
            else {"code": "VALIDATION_ERROR"},
            request_id(request),
            fields=error.errors(),
            retryable=False,
        )

    @app.exception_handler(EntitlementRequiredError)
    async def entitlement_required_error_handler(
        request: Request,
        error: EntitlementRequiredError,
    ) -> JSONResponse:
        mark_http_error(request, code="ENTITLEMENT_REQUIRED", error=error)
        return error_response(
            status.HTTP_403_FORBIDDEN,
            {"code": "ENTITLEMENT_REQUIRED"},
            request_id(request),
            meta={
                "entitlement": error.entitlement.value,
                "eligible_packages": [package.value for package in error.eligible_packages],
            },
            retryable=False,
        )

    @app.exception_handler(EntitlementQuotaExceededError)
    async def entitlement_quota_error_handler(
        request: Request,
        error: EntitlementQuotaExceededError,
    ) -> JSONResponse:
        mark_http_error(request, code="ENTITLEMENT_QUOTA_EXCEEDED", error=error)
        return error_response(
            status.HTTP_429_TOO_MANY_REQUESTS,
            {"code": "ENTITLEMENT_QUOTA_EXCEEDED"},
            request_id(request),
            headers={"Retry-After": str(error.retry_after_seconds)},
            meta={
                "entitlement": error.entitlement.value,
                "reset_at": error.reset_at.isoformat(),
                "retry_after_seconds": error.retry_after_seconds,
            },
            retryable=True,
        )

    @app.exception_handler(AccessTermTooShortError)
    async def access_term_too_short_error_handler(
        request: Request,
        error: AccessTermTooShortError,
    ) -> JSONResponse:
        mark_http_error(request, code="ACCESS_TERM_TOO_SHORT", error=error)
        return error_response(
            status.HTTP_403_FORBIDDEN,
            {"code": "ACCESS_TERM_TOO_SHORT"},
            request_id(request),
            meta={
                "requested_weeks": error.requested_weeks,
                "maximum_weeks": error.maximum_weeks,
            },
            retryable=False,
        )

    @app.exception_handler(BillingError)
    async def billing_error_handler(
        request: Request,
        error: BillingError,
    ) -> JSONResponse:
        mark_http_error(request, code=error.code, error=error)
        return error_response(
            error.status_code,
            {"code": error.code, "message": error.message},
            request_id(request),
        )

    @app.exception_handler(AccessManagementError)
    async def access_management_error_handler(
        request: Request,
        error: AccessManagementError,
    ) -> JSONResponse:
        mark_http_error(request, code=error.code, error=error)
        return error_response(
            error.status_code,
            {"code": error.code, "message": error.message},
            request_id(request),
        )

    @app.exception_handler(Exception)
    async def internal_error_handler(request: Request, _error: Exception) -> JSONResponse:
        mark_http_error(request, code="INTERNAL_SERVER_ERROR", error=_error)
        logger.exception(
            "Unhandled application exception",
            extra={"request_id": request_id(request)},
        )
        return error_response(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            {"code": "INTERNAL_SERVER_ERROR"},
            request_id(request),
        )

    app.include_router(auth_router)
    app.include_router(ai_connectivity_router)
    app.include_router(billing_router)
    app.include_router(billing_admin_router)
    app.include_router(admin_audit_router)
    app.include_router(diagnostics_admin_router)
    app.include_router(diagnostics_client_router)
    app.include_router(public_campaign_router)
    app.include_router(access_management_router)
    app.include_router(entitlements_router)
    app.include_router(account_deletion_router)
    app.include_router(body_photo_router)
    app.include_router(body_analysis_router)
    app.include_router(body_progress_comparison_router)
    app.include_router(body_progress_history_router)
    app.include_router(profile_router)
    app.include_router(program_timeline_router)
    app.include_router(nutrition_router)
    app.include_router(notifications_router)
    app.include_router(program_conversations_router)
    app.include_router(support_router)
    app.include_router(progress_router)
    app.include_router(support_admin_router)
    app.include_router(workout_plans_router)
    app.include_router(workout_reviews_router)
    app.include_router(workout_member_reviews_router)
    app.include_router(workout_cycles_router)
    app.include_router(exercises_router)
    app.include_router(public_exercises_router)
    app.include_router(admin_router)
    app.include_router(admin_ai_settings_router)
    app.include_router(body_analysis_review_router)
    app.include_router(body_analysis_admin_router)

    @app.api_route(
        f"{active_settings.media_public_path.rstrip('/')}/{{media_path:path}}",
        methods=["GET", "HEAD"],
        name="public-media",
        include_in_schema=False,
    )
    async def public_media(media_path: str) -> Response:
        return await deliver_public_media(
            media_path,
            settings=active_settings,
            storage=public_media_storage,
        )

    from app.observability.dependency_tracing import install_database_tracing
    from app.observability.tracing import DiagnosticsCompletionMiddleware, instrument_routes

    install_database_tracing()
    instrument_routes(app.routes)
    app.add_middleware(DiagnosticsCompletionMiddleware)
    return app


app = create_app()
