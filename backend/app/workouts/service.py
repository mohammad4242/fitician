from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass
from datetime import UTC, date, datetime, timedelta
from enum import Enum
from math import ceil
from time import perf_counter
from typing import cast
from uuid import UUID

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, selectinload

from app.ai.schemas import (
    ProviderErrorCode,
    WorkoutProviderError,
)
from app.auth.models import User
from app.body_analysis.providers import ProviderRoutingPreferences
from app.entitlements.enums import EntitlementCode
from app.entitlements.exceptions import EntitlementQuotaExceededError, EntitlementRequiredError
from app.entitlements.generation_requests import (
    current_key_hash,
    generation_request,
    key_hash,
    may_reuse_generation,
    require_compatible_outcome,
)
from app.entitlements.plan_preview import consume_plan_preview, require_preview_available
from app.entitlements.reservations import reserve_quota
from app.entitlements.service import consume_quota, require_quota_available
from app.exercises.enums import (
    Equipment,
    ExerciseCautionTag,
    ExerciseContentType,
    MediaPresentation,
    MovementPattern,
    MuscleGroup,
)
from app.exercises.media_resolver import resolve_primary_media
from app.exercises.models import Exercise
from app.exercises.programming_metadata import infer_exercise_demands
from app.exercises.substitution_groups import effective_substitution_group
from app.observability.diagnostics_runtime import bind_resource, bind_version, emit, set_stage
from app.profile.enums import ExperienceLevel, Sex
from app.profile.exceptions import InvalidProfilePreferencesError
from app.profile.service import ProfileSnapshot, get_profile
from app.profile.training_compatibility import (
    UnsupportedResistanceTrainingCombinationError,
    require_supported_resistance_training_days,
)
from app.profile.training_focus import validate_user_priority_muscles
from app.training_templates.bodyweight_reference import load_bodyweight_template
from app.training_templates.engine_reference import load_template_references
from app.user_activity.service import record_activity
from app.workout_cycles.enums import WorkoutCycleStatus
from app.workout_cycles.models import WorkoutCycle, WorkoutCycleWeeklyCheckIn
from app.workouts.ai_coach import (
    AiCoachProgramCandidate,
    candidate_program_payload,
    select_ai_coach_candidates,
)
from app.workouts.ai_coach_provider import (
    AiCoachProvider,
    AiCoachRecommendation,
    AiCoachRecommendationRequest,
)
from app.workouts.body_analysis_resolver import (
    BodyAnalysisInfluenceResolver,
    WorkoutBodyAnalysisResolver,
)
from app.workouts.bodyweight_routing import (
    BODYWEIGHT_ENGINE_VERSION,
    BODYWEIGHT_ONLY_LEVEL_NOT_SUPPORTED,
    BODYWEIGHT_TEMPLATE_DAYS_NOT_SUPPORTED,
    BodyweightRoutingStatus,
    is_pure_bodyweight_home,
    resolve_fixed_bodyweight_route,
)
from app.workouts.bodyweight_template_builder import (
    BodyweightTemplateBuildError,
    build_bodyweight_template_program,
)
from app.workouts.bodyweight_templates import (
    BodyweightProgramTemplate,
    bodyweight_template_fingerprint,
)
from app.workouts.candidate_selector import (
    WorkoutCandidateSelector,
    caution_tags_for_training_cautions,
    generation_profile_from_snapshot,
)
from app.workouts.enums import WorkoutGenerationStatus, WorkoutPlanStatus
from app.workouts.models import WorkoutDay, WorkoutPlan, WorkoutPlanExercise, WorkoutPlanGeneration
from app.workouts.prescription_metrics import metrics_for_reviewed_plan
from app.workouts.program_engine.body_analysis import applicable_body_analysis_influence
from app.workouts.program_engine.engine import generate_program
from app.workouts.program_engine.enums import (
    BodyPosition,
    GenerationErrorCode,
    ImpactLimit,
    Laterality,
    LoadLimit,
    SkillDemand,
    StabilityDemand,
    TrainingExperience,
)
from app.workouts.program_engine.equipment import (
    effective_required_equipment,
    ordered_available_equipment,
    resolve_available_equipment,
)
from app.workouts.program_engine.rulesets.resistance_training_v1 import RULESET, ProgramRuleset
from app.workouts.program_engine.schemas import (
    BodyAnalysisInfluence,
    ExerciseCandidate,
    ProgramGenerationRequest,
    RecentTrainingHistory,
    TemplateReference,
    WorkoutProgram,
)
from app.workouts.program_engine.session_targets import persian_session_title
from app.workouts.repository import (
    activate_plan,
    create_generation,
    fail_generation,
    get_active_plan,
    get_current_foreground_plan,
    get_latest_completed_generation_at,
    get_running_generation_for_update,
    persist_pending_review_plan,
)
from app.workouts.schemas import CandidateSet, ProgramGenerationOverrides, WorkoutGenerationProfile
from app.workouts.signature import (
    build_generation_request_signature,
)
from app.workouts.time_budget import (
    ExerciseTiming,
    calculate_day_minutes,
    calculate_exercise_minutes,
)
from app.workouts.validator import WorkoutPlanValidationError


@dataclass(frozen=True)
class WorkoutGenerationSettings:
    provider_name: str
    model_id: str
    prompt_version: str
    generation_policy_version: str
    catalog_programming_version: str
    max_repair_attempts: int
    cooldown_seconds: int
    max_candidates: int
    max_request_bytes: int
    warmup_minutes: int
    stale_generation_seconds: int = 900
    deterministic_fallback_enabled: bool = True
    generation_method: str = "fitician_coach"
    ai_coach_fallback_models: tuple[str, ...] = ()
    ai_coach_temperature: float = 0.0
    ai_coach_max_output_tokens: int = 4096
    ai_coach_routing_preferences: ProviderRoutingPreferences = ProviderRoutingPreferences()


@dataclass(frozen=True)
class _LegacyExerciseProgrammingMetadata:
    """Conservative mapping for catalog rows predating persisted metadata."""

    body_position: BodyPosition
    stability_demand: StabilityDemand
    skill_demand: SkillDemand
    impact_level: ImpactLimit
    axial_loading_level: LoadLimit
    fatigue_cost: int
    setup_cost: int
    laterality: Laterality
    range_of_motion_profile: frozenset[str]


def legacy_training_age_months(experience_level: ExperienceLevel) -> int:
    """Temporary fallback for profiles created before training age was persisted."""
    return {
        ExperienceLevel.FIRST_MONTH: 0,
        ExperienceLevel.BEGINNER: 0,
        ExperienceLevel.INTERMEDIATE: 12,
        ExperienceLevel.ADVANCED: 48,
    }[experience_level]


@dataclass(frozen=True)
class WorkoutPlanGenerationResult:
    plan: WorkoutPlan
    reused: bool
    notice_code: str | None = None


@dataclass(frozen=True)
class ActiveWorkoutPlanResult:
    plan: WorkoutPlan
    is_stale: bool


class GenerationInProgressError(Exception):
    pass


class GenerationCooldownError(Exception):
    def __init__(self, retry_after_seconds: int) -> None:
        self.retry_after_seconds = retry_after_seconds


class NoEligibleExercisesError(Exception):
    def __init__(self, error_code: str = "INSUFFICIENT_ELIGIBLE_EXERCISES") -> None:
        self.error_code = error_code


class WorkoutConstructionUnsatisfiedError(Exception):
    def __init__(
        self,
        error_code: str = "UNSATISFIED_CONSTRAINT",
        *,
        reason_codes: tuple[str, ...] = (),
    ) -> None:
        self.error_code = error_code
        self.reason_codes = reason_codes


class ProgramGenerationRejectedError(Exception):
    def __init__(
        self,
        error_code: str,
        safety_status: str | None = None,
        *,
        fields: tuple[dict[str, object], ...] = (),
    ) -> None:
        self.error_code = error_code
        self.safety_status = safety_status
        self.fields = fields


def _validation_error_fields(error: ValidationError) -> tuple[dict[str, object], ...]:
    items: list[dict[str, object]] = []
    for entry in error.errors():
        loc = entry.get("loc")
        if not loc:
            continue
        items.append({"loc": tuple(loc), "type": str(entry.get("type") or "invalid")})
    return tuple(items)


class WorkoutGenerationFailedError(Exception):
    def __init__(
        self,
        provider_error_code: ProviderErrorCode | None = None,
        *,
        error_code: str | None = None,
    ) -> None:
        self.provider_error_code = provider_error_code
        self.error_code = error_code


_is_pure_bodyweight_home = is_pure_bodyweight_home


@dataclass(frozen=True)
class _BodyweightRouteContext:
    source_profile: ProfileSnapshot
    effective_overrides: ProgramGenerationOverrides | None
    request: ProgramGenerationRequest
    template: BodyweightProgramTemplate
    template_fingerprint: str


class WorkoutGenerationService:
    def __init__(
        self,
        db: Session,
        *,
        ai_coach_provider: AiCoachProvider | None = None,
        settings: WorkoutGenerationSettings,
        ruleset: ProgramRuleset = RULESET,
        body_analysis_resolver: BodyAnalysisInfluenceResolver | None = None,
    ) -> None:
        self._db = db
        self._ai_coach_provider = ai_coach_provider
        self._settings = settings
        self._ruleset = ruleset
        self._body_analysis_resolver = body_analysis_resolver or WorkoutBodyAnalysisResolver(db)

    async def generate(
        self,
        user_id: UUID,
        overrides: ProgramGenerationOverrides | None = None,
        *,
        review_required: bool = False,
        idempotency_key: str | None = None,
        preview: bool = False,
        new_version: bool = False,
    ) -> WorkoutPlanGenerationResult:
        request_hash = key_hash(idempotency_key)
        existing = (
            self._db.scalar(
                select(WorkoutPlanGeneration.workout_plan_id).where(
                    WorkoutPlanGeneration.user_id == user_id,
                    WorkoutPlanGeneration.request_key_hash == request_hash,
                    WorkoutPlanGeneration.status == WorkoutGenerationStatus.SUCCEEDED,
                )
            )
            if request_hash
            else None
        )
        if preview and existing is not None:
            current = get_current_foreground_plan(self._db, user_id)
            if current is not None and current.id == existing:
                return WorkoutPlanGenerationResult(plan=current, reused=True)
        with generation_request(request_hash, existing, new_version=new_version):
            return await self._generate(
                user_id, overrides, review_required=review_required, preview=preview
            )

    async def _generate(
        self,
        user_id: UUID,
        overrides: ProgramGenerationOverrides | None = None,
        *,
        review_required: bool = False,
        preview: bool = False,
    ) -> WorkoutPlanGenerationResult:
        if preview:
            require_preview_available(self._db, user_id, EntitlementCode.TRAINING_PLAN_GENERATE)
        set_stage("profile_completeness", component="workout_engine")
        bodyweight_context = self._bodyweight_route_context(user_id, overrides)
        if bodyweight_context is not None:
            return await self._generate_bodyweight(
                bodyweight_context,
                review_required=review_required,
                preview=preview,
            )
        if self._settings.generation_method == "ai":
            return await self._generate_with_ai(
                user_id, review_required=review_required, preview=preview
            )
        return await self._generate_deterministic(
            user_id,
            overrides,
            review_required=review_required,
            preview=preview,
        )

    def _bodyweight_route_context(
        self,
        user_id: UUID,
        overrides: ProgramGenerationOverrides | None,
    ) -> _BodyweightRouteContext | None:
        set_stage("profile_completeness", component="workout_engine")
        source_profile = get_profile(self._db, user_id)
        profile = source_profile.profile
        effective_overrides = self._with_previous_volume_history(user_id, overrides)
        explicit_inventory = getattr(profile, "available_equipment", None)
        if effective_overrides is not None and effective_overrides.available_equipment is not None:
            explicit_inventory = effective_overrides.available_equipment
        if profile.training_location is None:
            return None
        resolved_equipment = resolve_available_equipment(
            profile.training_location,
            profile.home_training_setup,
            explicit_inventory,
        )
        effective_days = (
            effective_overrides.available_training_days
            if effective_overrides is not None
            and effective_overrides.available_training_days is not None
            else profile.training_days_per_week
        )
        decision = resolve_fixed_bodyweight_route(
            profile.training_location,
            resolved_equipment,
            profile.experience_level,
            effective_days,
        )
        if decision.status is BodyweightRoutingStatus.NOT_BODYWEIGHT_ROUTE:
            return None
        if decision.status is BodyweightRoutingStatus.UNSUPPORTED_LEVEL:
            raise ProgramGenerationRejectedError(
                decision.error_code or BODYWEIGHT_ONLY_LEVEL_NOT_SUPPORTED
            )
        if decision.status is BodyweightRoutingStatus.UNSUPPORTED_DAYS:
            raise ProgramGenerationRejectedError(
                decision.error_code or BODYWEIGHT_TEMPLATE_DAYS_NOT_SUPPORTED
            )
        body_analysis_influence = applicable_body_analysis_influence(
            self._body_analysis_resolver.resolve(user_id), self._ruleset
        )
        try:
            request = self._to_program_request(
                source_profile, effective_overrides, body_analysis_influence
            )
        except UnsupportedResistanceTrainingCombinationError as error:
            raise ProgramGenerationRejectedError(BODYWEIGHT_TEMPLATE_DAYS_NOT_SUPPORTED) from error
        except InvalidProfilePreferencesError as error:
            raise ProgramGenerationRejectedError("INVALID_PROFILE_INPUT") from error
        except ValidationError as error:
            raise ProgramGenerationRejectedError(
                "INVALID_PROFILE_INPUT",
                fields=_validation_error_fields(error),
            ) from error
        if profile.experience_level is None or effective_days is None:
            raise ProgramGenerationRejectedError("INVALID_PROFILE_INPUT")
        template = load_bodyweight_template(self._db, profile.experience_level, effective_days)
        if template is None:
            raise ProgramGenerationRejectedError(BODYWEIGHT_TEMPLATE_DAYS_NOT_SUPPORTED)
        return _BodyweightRouteContext(
            source_profile=source_profile,
            effective_overrides=effective_overrides,
            request=request,
            template=template,
            template_fingerprint=bodyweight_template_fingerprint(template),
        )

    async def _generate_bodyweight(
        self,
        context: _BodyweightRouteContext,
        *,
        review_required: bool = False,
        preview: bool = False,
    ) -> WorkoutPlanGenerationResult:
        bind_version(BODYWEIGHT_ENGINE_VERSION)
        request = context.request
        set_stage("candidate_selection")
        catalog = self._load_catalog(context.source_profile.profile.sex)
        catalog_hash = self._catalog_hash(catalog)
        signature = self._bodyweight_generation_signature(
            request,
            catalog_hash,
            context.template_fingerprint,
            review_required=review_required,
        )
        set_stage("reuse_evaluation")
        current_plan = get_current_foreground_plan(self._db, request.user_id)
        if (
            may_reuse_generation()
            and current_plan is not None
            and current_plan.generation_signature == signature
            and not self._is_plan_expired(current_plan)
            and self._review_eligible_for_reuse(current_plan)
        ):
            emit(
                category="unknown",
                severity="info",
                error_code="EXISTING_PLAN_REUSED",
                outcome="reused",
                resource_id=current_plan.id,
                input_fingerprint=signature,
            )
            require_compatible_outcome(current_plan.id)
            return WorkoutPlanGenerationResult(plan=current_plan, reused=True)

        require_compatible_outcome(None)
        self._enforce_cooldown(request.user_id)
        set_stage("quota_availability")
        if not preview:
            require_quota_available(
                self._db, request.user_id, EntitlementCode.TRAINING_PLAN_GENERATE
            )
        self._require_coach_review_quota(request.user_id, review_required)
        generation = self._start_generation(request.user_id, len(catalog))
        started_at = perf_counter()
        template = context.template
        if template is None:
            self._mark_failure(
                generation,
                BODYWEIGHT_TEMPLATE_DAYS_NOT_SUPPORTED,
                "This bodyweight template day count is not supported.",
                [],
            )
            raise ProgramGenerationRejectedError(BODYWEIGHT_TEMPLATE_DAYS_NOT_SUPPORTED)
        try:
            set_stage("engine_construction")
            program = build_bodyweight_template_program(
                request=request,
                experience_level=template.experience_level,
                template=template,
                exercise_catalog=catalog,
                ruleset=self._ruleset,
            )
        except BodyweightTemplateBuildError as error:
            self._mark_failure(
                generation,
                error.code,
                "The fixed bodyweight template could not be safely generated.",
                [
                    {
                        "phase": "bodyweight_template",
                        "template_slug": error.template_slug,
                        "exercise_slug": error.exercise_slug,
                        "rejection_reason_codes": list(error.rejection_reason_codes),
                    }
                ],
            )
            raise ProgramGenerationRejectedError(
                error.code,
                error.safety_status.value if error.safety_status else None,
            ) from error

        refreshed_context = self._bodyweight_route_context(
            request.user_id, context.effective_overrides
        )
        refreshed_catalog = (
            self._load_catalog(refreshed_context.source_profile.profile.sex)
            if refreshed_context is not None
            else ()
        )
        if (
            refreshed_context is None
            or refreshed_context.template_fingerprint != context.template_fingerprint
            or self._bodyweight_generation_signature(
                refreshed_context.request,
                self._catalog_hash(refreshed_catalog),
                refreshed_context.template_fingerprint,
                review_required=review_required,
            )
            != signature
        ):
            self._mark_failure(
                generation,
                "generation_inputs_changed",
                "Workout conditions changed during generation. Please try again.",
                [],
            )
            raise WorkoutGenerationFailedError(error_code="generation_inputs_changed")

        try:
            set_stage("program_construction")
            plan = self._build_plan(
                user_id=request.user_id,
                signature=signature,
                catalog_hash=catalog_hash,
                catalog=catalog,
                program=program,
                previous=current_plan,
            )
            generation.provider = "fitician_bodyweight_template"
            generation.model_id = template.slug
            generation.latency_ms = int((perf_counter() - started_at) * 1000)
            generation.validation_diagnostics = [
                cast(dict[str, object], _json_ready(asdict(program.validation_report)))
            ]
            reused = self._persist_generated_plan(
                plan, generation, review_required=review_required, preview=preview
            )
            return WorkoutPlanGenerationResult(plan=reused or plan, reused=reused is not None)
        except SQLAlchemyError as error:
            self._db.rollback()
            self._mark_failure(
                generation,
                "persistence_failed",
                "Workout generation could not be saved. Please try again.",
                [],
            )
            raise WorkoutGenerationFailedError(error_code="persistence_failed") from error

    async def _generate_deterministic(
        self,
        user_id: UUID,
        overrides: ProgramGenerationOverrides | None = None,
        *,
        generation: WorkoutPlanGeneration | None = None,
        fallback_reason_code: str | None = None,
        review_required: bool = False,
        preview: bool = False,
    ) -> WorkoutPlanGenerationResult:
        bind_version(self._ruleset.engine_version)
        set_stage("profile_completeness", component="workout_engine")
        source_profile = get_profile(self._db, user_id)
        effective_overrides = self._with_previous_volume_history(user_id, overrides)
        body_analysis_influence = applicable_body_analysis_influence(
            self._body_analysis_resolver.resolve(user_id), self._ruleset
        )
        try:
            request = self._to_program_request(
                source_profile, effective_overrides, body_analysis_influence
            )
        except UnsupportedResistanceTrainingCombinationError as error:
            raise ProgramGenerationRejectedError("UNSUPPORTED_RESISTANCE_TRAINING_DAYS") from error
        except InvalidProfilePreferencesError as error:
            raise ProgramGenerationRejectedError("INVALID_PROFILE_INPUT") from error
        except ValidationError as error:
            raise ProgramGenerationRejectedError(
                "INVALID_PROFILE_INPUT",
                fields=_validation_error_fields(error),
            ) from error
        set_stage("candidate_selection")
        catalog = self._load_catalog(source_profile.profile.sex)
        catalog_hash = self._catalog_hash(catalog)
        set_stage("template_selection")
        references = load_template_references(self._db)
        reference_hash = self._template_reference_hash(references)
        signature = self._generation_signature(
            request,
            catalog_hash,
            reference_hash,
            review_required=review_required,
        )
        set_stage("reuse_evaluation")
        current_plan = get_current_foreground_plan(self._db, user_id)
        if (
            may_reuse_generation()
            and current_plan is not None
            and current_plan.generation_signature == signature
            and not self._is_plan_expired(current_plan)
            and self._review_eligible_for_reuse(current_plan)
        ):
            emit(
                category="unknown",
                severity="info",
                error_code="EXISTING_PLAN_REUSED",
                outcome="reused",
                resource_id=current_plan.id,
                input_fingerprint=signature,
            )
            require_compatible_outcome(current_plan.id)
            return WorkoutPlanGenerationResult(plan=current_plan, reused=True)

        require_compatible_outcome(None)
        self._enforce_cooldown(user_id)
        set_stage("quota_availability")
        if not preview:
            require_quota_available(self._db, user_id, EntitlementCode.TRAINING_PLAN_GENERATE)
        self._require_coach_review_quota(user_id, review_required)
        if generation is None:
            generation = self._start_generation(user_id, len(catalog))
        else:
            generation.candidate_count = len(catalog)
        started_at = perf_counter()
        set_stage("engine_construction")
        result = generate_program(
            request,
            catalog,
            self._ruleset,
            reference_templates=references,
        )
        if not result.is_success or result.program is None:
            error_code = (
                result.error_code.value
                if result.error_code is not None
                else GenerationErrorCode.PROGRAM_VALIDATION_FAILED.value
            )
            safe_message, problem_message = _generation_failure_messages(result.error_code)
            self._mark_failure(
                generation,
                error_code,
                safe_message,
                [
                    {
                        "model_id": self._ruleset.engine_version,
                        "phase": "initial",
                        "problems": [
                            {
                                "code": error,
                                "message": problem_message,
                            }
                            for error in result.errors
                        ],
                        **(
                            {"decision_trace": _json_ready(result.decision_trace)}
                            if result.decision_trace
                            else {}
                        ),
                    }
                ],
            )
            if result.error_code is GenerationErrorCode.UNSATISFIED_CONSTRAINT:
                raise WorkoutConstructionUnsatisfiedError(
                    error_code,
                    reason_codes=result.errors,
                )
            if result.error_code in {
                GenerationErrorCode.NO_SAFE_EXERCISE_FOR_PATTERN,
                GenerationErrorCode.NO_AVAILABLE_EQUIPMENT_MATCH,
                GenerationErrorCode.INSUFFICIENT_ELIGIBLE_EXERCISES,
            }:
                raise NoEligibleExercisesError(error_code)
            if result.error_code is GenerationErrorCode.PROGRAM_REJECTED_SAFETY_STATUS:
                raise ProgramGenerationRejectedError(
                    error_code,
                    result.safety_status.value if result.safety_status else None,
                )
            if result.error_code is GenerationErrorCode.UNSUPPORTED_RESISTANCE_TRAINING_DAYS:
                raise ProgramGenerationRejectedError(error_code)
            raise WorkoutGenerationFailedError(error_code=error_code)

        refreshed_profile = get_profile(self._db, user_id)
        refreshed_request = self._to_program_request(
            refreshed_profile,
            effective_overrides,
            applicable_body_analysis_influence(
                self._body_analysis_resolver.resolve(user_id), self._ruleset
            ),
        )
        refreshed_catalog = self._load_catalog(refreshed_profile.profile.sex)
        if (
            self._generation_signature(
                refreshed_request,
                self._catalog_hash(refreshed_catalog),
                self._template_reference_hash(load_template_references(self._db)),
                review_required=review_required,
            )
            != signature
        ):
            self._mark_failure(
                generation,
                "generation_inputs_changed",
                "Workout conditions changed during generation. Please try again.",
                [],
            )
            raise WorkoutGenerationFailedError(error_code="generation_inputs_changed")

        try:
            set_stage("program_construction")
            plan = self._build_plan(
                user_id=user_id,
                signature=signature,
                catalog_hash=catalog_hash,
                catalog=catalog,
                program=result.program,
                previous=current_plan,
            )
            if fallback_reason_code is not None:
                plan.warnings = [*plan.warnings, "AI_REASONING_FALLBACK"]
                plan.decision_trace = [
                    *plan.decision_trace,
                    {
                        "stage": "ai_reasoning",
                        "status": "fallback",
                        "reason_code": fallback_reason_code,
                        "source": "deterministic_domain",
                        "ai_output_persisted": False,
                    },
                ]
            generation.provider = "fitician_domain"
            generation.model_id = result.program.engine_version
            generation.latency_ms = int((perf_counter() - started_at) * 1000)
            generation.validation_diagnostics = [
                cast(dict[str, object], _json_ready(asdict(result.program.validation_report)))
            ]
            reused = self._persist_generated_plan(
                plan, generation, review_required=review_required, preview=preview
            )
            return WorkoutPlanGenerationResult(
                plan=reused or plan,
                reused=reused is not None,
                notice_code=(
                    ProviderErrorCode.AGENT_NETWORK_UNAVAILABLE.value
                    if fallback_reason_code == "AGENT_NETWORK_UNAVAILABLE"
                    else None
                ),
            )
        except SQLAlchemyError as error:
            self._db.rollback()
            self._mark_failure(
                generation,
                "persistence_failed",
                "Workout generation could not be saved. Please try again.",
                [],
            )
            raise WorkoutGenerationFailedError(error_code="persistence_failed") from error

    def _with_previous_volume_history(
        self,
        user_id: UUID,
        overrides: ProgramGenerationOverrides | None,
    ) -> ProgramGenerationOverrides | None:
        if overrides is not None and overrides.recent_training_history is not None:
            return overrides
        history = self._previous_volume_history(user_id)
        if history is None:
            return overrides
        if overrides is None:
            return ProgramGenerationOverrides(recent_training_history=history)
        return overrides.model_copy(update={"recent_training_history": history})

    def _previous_volume_history(self, user_id: UUID) -> RecentTrainingHistory | None:
        cycle = self._db.scalar(
            select(WorkoutCycle)
            .where(
                WorkoutCycle.user_id == user_id,
                WorkoutCycle.status == WorkoutCycleStatus.COMPLETED,
            )
            .options(
                selectinload(WorkoutCycle.workout_plan).selectinload(WorkoutPlan.days),
                selectinload(WorkoutCycle.completion_feedback),
            )
            .order_by(WorkoutCycle.completed_at.desc(), WorkoutCycle.id.desc())
            .limit(1)
        )
        if cycle is None or cycle.workout_plan is None:
            return None

        check_ins = list(
            self._db.scalars(
                select(WorkoutCycleWeeklyCheckIn)
                .where(
                    WorkoutCycleWeeklyCheckIn.user_id == user_id,
                    WorkoutCycleWeeklyCheckIn.cycle_id == cycle.id,
                )
                .order_by(WorkoutCycleWeeklyCheckIn.week_number, WorkoutCycleWeeklyCheckIn.id)
            ).all()
        )
        adherence = self._previous_cycle_adherence(cycle, check_ins)
        if adherence is None or adherence <= 0:
            return None

        metrics = metrics_for_reviewed_plan(cycle.workout_plan)
        if metrics is None:
            metrics = cycle.workout_plan.aggregate_metrics
        else:
            persisted_metrics = cycle.workout_plan.aggregate_metrics
            has_legacy_snapshot_fields = any(
                "name_en" not in (item.exercise_snapshot or {})
                for day in cycle.workout_plan.days
                for item in day.exercises
            )
            if has_legacy_snapshot_fields:
                for metric_key in (
                    "weekly_direct_sets_by_muscle",
                    "weekly_effective_sets_by_muscle",
                ):
                    persisted_values = persisted_metrics.get(metric_key)
                    refreshed_values = metrics.get(metric_key)
                    if isinstance(persisted_values, dict) and isinstance(refreshed_values, dict):
                        merged_values = dict(refreshed_values)
                        for muscle, persisted_value in persisted_values.items():
                            refreshed_value = refreshed_values.get(muscle)
                            if (
                                not isinstance(refreshed_value, (int, float))
                                or refreshed_value <= 0
                            ):
                                merged_values[muscle] = persisted_value
                        metrics[metric_key] = merged_values
        direct = self._volume_metrics(
            metrics.get("weekly_direct_sets_by_muscle")
            or metrics.get("planned_direct_sets_by_muscle")
        )
        effective = self._volume_metrics(metrics.get("weekly_effective_sets_by_muscle"))
        if not direct and not effective:
            return None
        return RecentTrainingHistory(
            completed_session_ratio=adherence,
            previous_weekly_direct_sets_by_muscle=direct,
            previous_weekly_effective_sets_by_muscle=effective,
            previous_volume_confidence=adherence,
            previous_volume_source="prescribed_plan",
            previous_volume_reason_codes=(
                "HISTORY_FROM_COMPLETED_PLAN",
                "HISTORY_SCALED_BY_ADHERENCE",
            ),
        )

    @staticmethod
    def _previous_cycle_adherence(
        cycle: WorkoutCycle,
        check_ins: list[WorkoutCycleWeeklyCheckIn],
    ) -> float | None:
        prescribed_sessions = len(cycle.workout_plan.days) if cycle.workout_plan else 0
        if check_ins and prescribed_sessions > 0:
            planned = prescribed_sessions * len(check_ins)
            completed = sum(item.sessions_completed for item in check_ins)
            return round(min(1.0, max(0.0, completed / planned)), 2)
        feedback = cycle.completion_feedback
        if feedback is not None and feedback.adherence_percent is not None:
            return round(min(1.0, max(0.0, feedback.adherence_percent / 100)), 2)
        return None

    @staticmethod
    def _volume_metrics(value: object) -> dict[MuscleGroup, float]:
        if not isinstance(value, dict):
            return {}
        metrics: dict[MuscleGroup, float] = {}
        for raw_muscle, raw_sets in value.items():
            try:
                muscle = MuscleGroup(raw_muscle)
                sets = float(raw_sets)
            except (TypeError, ValueError):
                continue
            if sets > 0:
                metrics[muscle] = round(sets, 2)
        return metrics

    async def _generate_with_ai(
        self,
        user_id: UUID,
        *,
        review_required: bool = False,
        preview: bool = False,
    ) -> WorkoutPlanGenerationResult:
        bind_version("template_library_v1")
        if self._ai_coach_provider is None:
            if self._settings.deterministic_fallback_enabled:
                return await self._generate_deterministic(
                    user_id,
                    fallback_reason_code="AI_PROVIDER_UNAVAILABLE",
                    review_required=review_required,
                    preview=preview,
                )
            raise WorkoutGenerationFailedError(error_code="no_enabled_ai_model")
        set_stage("profile_completeness", component="workout_engine")
        source_profile = get_profile(self._db, user_id)
        profile = self._to_generation_profile(source_profile)
        preferred_weekdays = tuple(source_profile.profile.preferred_weekdays or ())
        eligible_exercises = WorkoutCandidateSelector(self._db, maximum_candidates=None).select(
            profile
        )
        if not eligible_exercises.is_sufficient:
            if self._settings.deterministic_fallback_enabled:
                return await self._generate_deterministic(
                    user_id,
                    fallback_reason_code="DETERMINISTIC_INPUT_UNAVAILABLE",
                    review_required=review_required,
                    preview=preview,
                )
            raise NoEligibleExercisesError("INSUFFICIENT_ELIGIBLE_EXERCISES")
        body_analysis = applicable_body_analysis_influence(
            self._body_analysis_resolver.resolve(user_id), self._ruleset
        )
        library_candidates = select_ai_coach_candidates(
            templates=load_template_references(self._db),
            profile=profile,
            eligible_exercise_ids=frozenset(eligible_exercises.ids),
            priority_muscles=(
                tuple(priority.muscle for priority in body_analysis.priorities)
                if body_analysis is not None
                else ()
            ),
        )
        if len(library_candidates) < 2:
            if self._settings.deterministic_fallback_enabled:
                return await self._generate_deterministic(
                    user_id,
                    fallback_reason_code="AI_CANDIDATES_UNAVAILABLE",
                    review_required=review_required,
                    preview=preview,
                )
            raise WorkoutGenerationFailedError(error_code="insufficient_library_programs")
        signature = self._ai_coach_generation_signature(
            profile,
            library_candidates,
            eligible_exercises,
            preferred_weekdays=preferred_weekdays,
            review_required=review_required,
        )
        set_stage("reuse_evaluation")
        current_plan = get_current_foreground_plan(self._db, user_id)
        if (
            may_reuse_generation()
            and current_plan is not None
            and current_plan.generation_signature == signature
            and not self._is_plan_expired(current_plan)
            and self._review_eligible_for_reuse(current_plan)
        ):
            emit(
                category="unknown",
                severity="info",
                error_code="EXISTING_PLAN_REUSED",
                outcome="reused",
                resource_id=current_plan.id,
                input_fingerprint=signature,
            )
            require_compatible_outcome(current_plan.id)
            return WorkoutPlanGenerationResult(plan=current_plan, reused=True)
        require_compatible_outcome(None)
        self._enforce_cooldown(user_id)
        set_stage("quota_availability")
        if not preview:
            require_quota_available(self._db, user_id, EntitlementCode.TRAINING_PLAN_GENERATE)
        self._require_coach_review_quota(user_id, review_required)
        catalog = {item.id: item for item in self._load_catalog(profile.sex)}
        payloads = tuple(
            candidate_program_payload(
                candidate,
                exercise_names_fa={
                    exercise_id: str(catalog[exercise_id].display_snapshot["name_fa"])
                    for day in candidate.template.days
                    for slot in day.slots
                    if (exercise_id := slot.exercise_id) is not None
                },
            )
            for candidate in library_candidates
        )
        profile_payload = self._ai_coach_profile_payload(
            profile,
            body_analysis,
            preferred_weekdays=preferred_weekdays,
        )
        request_size = len(
            json.dumps(
                {"profile": profile_payload, "candidate_programs": payloads},
                ensure_ascii=False,
                separators=(",", ":"),
            ).encode()
        )
        if request_size > self._settings.max_request_bytes:
            if self._settings.deterministic_fallback_enabled:
                return await self._generate_deterministic(
                    user_id,
                    fallback_reason_code="AI_REQUEST_TOO_LARGE",
                    review_required=review_required,
                    preview=preview,
                )
            raise WorkoutGenerationFailedError(error_code="request_too_large")
        generation = self._start_generation(user_id, len(library_candidates))
        started_at = perf_counter()
        try:
            set_stage("ai_provider")
            recommendation = await self._ai_coach_provider.recommend(
                AiCoachRecommendationRequest(
                    profile=profile_payload,
                    candidate_programs=payloads,
                    primary_model=self._settings.model_id,
                    fallback_models=self._settings.ai_coach_fallback_models,
                    temperature=self._settings.ai_coach_temperature,
                    max_output_tokens=self._settings.ai_coach_max_output_tokens,
                    routing_preferences=self._settings.ai_coach_routing_preferences,
                )
            )
            if not isinstance(recommendation, AiCoachRecommendation):
                raise ValueError("AI coach returned an invalid recommendation object")
        except WorkoutProviderError as error:
            if self._settings.deterministic_fallback_enabled:
                return await self._generate_deterministic(
                    user_id,
                    generation=generation,
                    fallback_reason_code=error.code.value.upper(),
                    review_required=review_required,
                    preview=preview,
                )
            self._mark_failure(generation, error.code.value, error.safe_message, [])
            raise WorkoutGenerationFailedError(error.code) from None
        except Exception:
            if self._settings.deterministic_fallback_enabled:
                return await self._generate_deterministic(
                    user_id,
                    generation=generation,
                    fallback_reason_code="AI_OUTPUT_INVALID",
                    review_required=review_required,
                    preview=preview,
                )
            self._mark_failure(
                generation,
                ProviderErrorCode.INVALID_OUTPUT.value,
                "Workout generation returned an invalid AI response.",
                [],
            )
            raise WorkoutGenerationFailedError(
                error_code=ProviderErrorCode.INVALID_OUTPUT.value
            ) from None
        try:
            selected = next(
                candidate
                for candidate in library_candidates
                if candidate.template.slug == recommendation.selected_candidate_id
            )
            plan = self._build_ai_coach_plan(
                user_id=user_id,
                signature=signature,
                profile=profile,
                candidate_set_hash=eligible_exercises.candidate_set_hash,
                candidate=selected,
                catalog=catalog,
                recommendation=recommendation,
                body_analysis=body_analysis,
                preferred_weekdays=preferred_weekdays,
            )
            generation.provider = self._settings.provider_name
            generation.model_id = recommendation.model_id
            generation.provider_request_id = recommendation.provider_request_id
            generation.input_tokens = recommendation.input_tokens
            generation.output_tokens = recommendation.output_tokens
            generation.latency_ms = int((perf_counter() - started_at) * 1000)
            reused = self._persist_generated_plan(
                plan, generation, review_required=review_required, preview=preview
            )
            return WorkoutPlanGenerationResult(plan=reused or plan, reused=reused is not None)
        except WorkoutProviderError as error:
            if self._settings.deterministic_fallback_enabled:
                return await self._generate_deterministic(
                    user_id,
                    generation=generation,
                    fallback_reason_code=error.code.value.upper(),
                    review_required=review_required,
                    preview=preview,
                )
            self._mark_failure(generation, error.code.value, error.safe_message, [])
            raise WorkoutGenerationFailedError(error.code) from None
        except WorkoutPlanValidationError as error:
            if self._settings.deterministic_fallback_enabled:
                return await self._generate_deterministic(
                    user_id,
                    generation=generation,
                    fallback_reason_code="AI_SCHEMA_INVALID",
                    review_required=review_required,
                    preview=preview,
                )
            self._mark_failure(
                generation,
                "semantic_validation_failed",
                "Workout generation returned an invalid plan. Please try again.",
                [{"errors": [problem.code for problem in error.problems]}],
            )
            raise WorkoutGenerationFailedError(error_code="semantic_validation_failed") from None
        except (StopIteration, ValueError, ValidationError):
            if self._settings.deterministic_fallback_enabled:
                return await self._generate_deterministic(
                    user_id,
                    generation=generation,
                    fallback_reason_code="AI_OUTPUT_INVALID",
                    review_required=review_required,
                    preview=preview,
                )
            self._mark_failure(
                generation,
                ProviderErrorCode.INVALID_OUTPUT.value,
                "Workout generation returned an invalid AI response.",
                [],
            )
            raise WorkoutGenerationFailedError(
                error_code=ProviderErrorCode.INVALID_OUTPUT.value
            ) from None

    def _build_ai_coach_plan(
        self,
        *,
        user_id: UUID,
        signature: str,
        profile: WorkoutGenerationProfile,
        candidate_set_hash: str,
        candidate: AiCoachProgramCandidate,
        catalog: dict[UUID, ExerciseCandidate],
        recommendation: AiCoachRecommendation,
        body_analysis: BodyAnalysisInfluence | None,
        preferred_weekdays: tuple[int, ...],
    ) -> WorkoutPlan:
        snapshots = {str(item.id): self._candidate_snapshot(item) for item in catalog.values()}
        day_notes = {
            item.day_number: item.explanation_fa for item in recommendation.day_explanations
        }
        calendar_weekdays = (
            tuple(sorted(preferred_weekdays))
            if len(preferred_weekdays) == profile.training_days_per_week
            else ()
        )
        plan = WorkoutPlan(
            user_id=user_id,
            status=WorkoutPlanStatus.GENERATING,
            generation_signature=signature,
            profile_snapshot={
                "goal": str(profile.fitness_goal),
                "experience_level": profile.experience_level.value,
                "training_days_per_week": profile.training_days_per_week,
                "preferred_weekdays": (
                    list(calendar_weekdays)
                    if calendar_weekdays
                    else list(preferred_weekdays)
                    if preferred_weekdays
                    else None
                ),
                "session_duration_minutes": profile.session_duration_minutes,
                "plan_duration_weeks": profile.plan_duration_weeks,
            },
            provider=self._settings.provider_name,
            model_id=recommendation.model_id,
            prompt_version=self._settings.prompt_version,
            generation_policy_version=self._settings.generation_policy_version,
            candidate_set_hash=candidate_set_hash,
            generation_method="ai",
            engine_version="template_library_v1",
            ruleset_version="template_library_v1",
            primary_goal=str(profile.fitness_goal),
            training_status=profile.experience_level.value,
            safety_status="template_eligible",
            exercise_catalog_snapshot={"hash": candidate_set_hash, "exercises": snapshots},
            body_analysis_provenance=(
                _json_ready(body_analysis.model_dump(mode="json")) if body_analysis else {}
            ),
            ai_coach_template_slug=candidate.template.slug,
            ai_coach_program_explanation_fa=recommendation.program_explanation_fa,
        )
        for template_day in candidate.template.days:
            timings = [ExerciseTiming(slot.sets, slot.rest_seconds) for slot in template_day.slots]
            day = WorkoutDay(
                day_number=template_day.day_number,
                weekday=(
                    calendar_weekdays[template_day.day_number - 1]
                    if 1 <= template_day.day_number <= len(calendar_weekdays)
                    else None
                ),
                title_en=template_day.title,
                title_fa=template_day.title_fa or template_day.title,
                focus=", ".join(muscle.value for muscle in template_day.focus),
                estimated_duration_minutes=(
                    self._settings.warmup_minutes + calculate_day_minutes(timings)
                ),
                ai_coach_explanation_fa=day_notes.get(template_day.day_number),
            )
            for order, slot in enumerate(template_day.slots, start=1):
                if slot.exercise_id is None:
                    raise ValueError("AI coach candidate has an unresolved exercise")
                day.exercises.append(
                    WorkoutPlanExercise(
                        exercise_id=slot.exercise_id,
                        order_index=order,
                        sets=slot.sets,
                        prescription_mode="reps",
                        reps_min=slot.rep_min,
                        reps_max=slot.rep_max,
                        duration_min_seconds=None,
                        duration_max_seconds=None,
                        rest_seconds=slot.rest_seconds,
                        rir=slot.target_rir,
                        estimated_minutes=calculate_exercise_minutes(
                            ExerciseTiming(slot.sets, slot.rest_seconds)
                        ),
                        exercise_snapshot=snapshots[str(slot.exercise_id)],
                    )
                )
            plan.days.append(day)
        return plan

    def _ai_coach_generation_signature(
        self,
        profile: WorkoutGenerationProfile,
        candidates: tuple[AiCoachProgramCandidate, ...],
        eligible_exercises: CandidateSet,
        *,
        preferred_weekdays: tuple[int, ...] = (),
        review_required: bool = False,
    ) -> str:
        payload = {
            "profile": self._ai_coach_profile_payload(
                profile,
                None,
                preferred_weekdays=preferred_weekdays,
            ),
            "candidate_set_hash": eligible_exercises.candidate_set_hash,
            "templates": [item.template.slug for item in candidates],
            "model": self._settings.model_id,
            "prompt": self._settings.prompt_version,
            "lifecycle_policy": "coach_review" if review_required else "direct",
        }
        return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()

    @staticmethod
    def _ai_coach_profile_payload(
        profile: WorkoutGenerationProfile,
        body_analysis: BodyAnalysisInfluence | None,
        *,
        preferred_weekdays: tuple[int, ...] = (),
    ) -> dict[str, object]:
        return {
            "fitness_goal": str(profile.fitness_goal),
            "experience_level": profile.experience_level.value,
            "training_days_per_week": profile.training_days_per_week,
            "preferred_weekdays": list(sorted(preferred_weekdays)),
            "session_duration_minutes": profile.session_duration_minutes,
            "training_location": profile.training_location.value,
            "available_equipment": [
                item.value
                for item in ordered_available_equipment(
                    resolve_available_equipment(
                        profile.training_location,
                        profile.home_training_setup,
                        profile.available_equipment,
                    )
                )
            ],
            "training_cautions": [item.value for item in profile.training_cautions],
            "body_analysis_priorities": (
                [priority.model_dump(mode="json") for priority in body_analysis.priorities]
                if body_analysis is not None
                else []
            ),
        }

    def _to_generation_profile(self, source: ProfileSnapshot) -> WorkoutGenerationProfile:
        return generation_profile_from_snapshot(source)

    def _require_coach_review_quota(self, user_id: UUID, review_required: bool) -> None:
        user = self._db.get(User, user_id)
        if review_required and not (user is not None and user.is_admin):
            require_quota_available(
                self._db,
                user_id,
                EntitlementCode.TRAINING_COACH_REVIEW,
            )

    def _persist_generated_plan(
        self,
        plan: WorkoutPlan,
        generation: WorkoutPlanGeneration,
        *,
        review_required: bool,
        preview: bool = False,
    ) -> WorkoutPlan | None:
        try:
            # Read the database status without flushing the delayed request's ORM state.
            # Hold the generation lock through activation/quota consumption and commit.
            set_stage("plan_persistence")
            self._db.scalar(select(User.id).where(User.id == plan.user_id).with_for_update())
            with self._db.no_autoflush:
                status = self._db.scalar(
                    select(WorkoutPlanGeneration.status)
                    .where(WorkoutPlanGeneration.id == generation.id)
                    .with_for_update()
                )
            if status is not WorkoutGenerationStatus.GENERATING:
                self._db.rollback()
                raise WorkoutGenerationFailedError(error_code="STALE_GENERATION_RECOVERED")
            # A competing request may have committed after our initial reuse lookup.
            # Recheck the stable semantic key while holding the member lock, before
            # flushing the losing candidate or consuming any quota/reservation.
            with self._db.no_autoflush:
                current = get_current_foreground_plan(self._db, plan.user_id)
                request_hash = current_key_hash()
                committed = (
                    self._db.scalar(
                        select(WorkoutPlanGeneration).where(
                            WorkoutPlanGeneration.user_id == plan.user_id,
                            WorkoutPlanGeneration.request_key_hash == request_hash,
                            WorkoutPlanGeneration.status == WorkoutGenerationStatus.SUCCEEDED,
                        )
                    )
                    if request_hash
                    else None
                )
                if committed is not None and (
                    current is None
                    or committed.workout_plan_id != current.id
                    or current.generation_signature != plan.generation_signature
                    or self._is_plan_expired(current)
                    or not self._review_eligible_for_reuse(current)
                ):
                    self._db.rollback()
                    self._mark_failure(
                        generation,
                        "GENERATION_REQUEST_OUTCOME_INELIGIBLE",
                        "The committed request outcome is no longer eligible.",
                        [],
                    )
                    raise HTTPException(
                        409, detail={"code": "GENERATION_REQUEST_OUTCOME_INELIGIBLE"}
                    )
                if (
                    (committed is not None or may_reuse_generation())
                    and current is not None
                    and current.generation_signature == plan.generation_signature
                    and not self._is_plan_expired(current)
                    and self._review_eligible_for_reuse(current)
                ):
                    generation.workout_plan_id = current.id
                    generation.status = WorkoutGenerationStatus.SUCCEEDED
                    generation.completed_at = datetime.now(UTC)
                    self._db.commit()
                    emit(
                        category="unknown",
                        severity="info",
                        error_code="EXISTING_PLAN_REUSED",
                        outcome="reused",
                        resource_id=current.id,
                        input_fingerprint=plan.generation_signature,
                    )
                    return current
            sessions = {day.weekday: day.day_number for day in plan.days if day.weekday is not None}
            if len(sessions) != len(plan.days):
                # Older engine outputs can omit weekdays. Keep their prescribed session order.
                sessions = {index: day.day_number for index, day in enumerate(plan.days)}
            plan.profile_snapshot = {
                **plan.profile_snapshot,
                "weekly_schedule": [sessions.get(weekday) for weekday in range(7)],
            }
            if preview:
                consume_plan_preview(self._db, plan.user_id, EntitlementCode.TRAINING_PLAN_GENERATE)
            set_stage("review_lifecycle" if review_required else "activation")
            if review_required:
                persist_pending_review_plan(self._db, plan, generation)
                user = self._db.get(User, plan.user_id)
                if not (user is not None and user.is_admin):
                    consume_quota(
                        self._db,
                        plan.user_id,
                        EntitlementCode.TRAINING_COACH_REVIEW,
                        f"workout-plan:{plan.id}",
                    )
            else:
                activate_plan(self._db, plan, generation)
            generation.request_key_hash = current_key_hash()
            bind_resource(plan.id, fingerprint=plan.generation_signature)
            set_stage("quota_reservation" if review_required else "quota_consumption")
            if not preview:
                (reserve_quota if review_required else consume_quota)(
                    self._db,
                    plan.user_id,
                    EntitlementCode.TRAINING_PLAN_GENERATE,
                    f"workout-plan:{plan.id}",
                )
            record_activity(
                self._db,
                plan.user_id,
                "workout.plan_generated",
                resource_type="workout_plan",
                resource_id=str(plan.id),
                metadata={
                    "primary_goal": str(
                        plan.primary_goal.value
                        if hasattr(plan.primary_goal, "value")
                        else plan.primary_goal
                    ),
                    "training_days": len(plan.days),
                },
                occurred_at=datetime.now(UTC),
                deduplication_key=f"workout-plan:{plan.id}:generated",
            )
            set_stage("transaction_commit")
            self._db.commit()
            return None
        except (EntitlementQuotaExceededError, EntitlementRequiredError) as error:
            self._db.rollback()
            self._mark_failure(
                generation,
                (
                    "COACH_REVIEW_QUOTA_EXCEEDED"
                    if error.entitlement is EntitlementCode.TRAINING_COACH_REVIEW
                    else "ENTITLEMENT_QUOTA_EXCEEDED"
                ),
                "Plan generation capacity is not available for this generation.",
                [],
            )
            raise

    def _start_generation(self, user_id: UUID, candidate_count: int) -> WorkoutPlanGeneration:
        try:
            now = datetime.now(UTC)
            existing = get_running_generation_for_update(self._db, user_id)
            if existing is not None:
                created_at = existing.created_at
                if created_at.tzinfo is None:
                    created_at = created_at.replace(tzinfo=UTC)
                if now - created_at <= timedelta(seconds=self._settings.stale_generation_seconds):
                    self._db.rollback()
                    raise GenerationInProgressError
                fail_generation(
                    self._db,
                    existing,
                    error_code="STALE_GENERATION_RECOVERED",
                    safe_error_message=(
                        "The previous workout generation was abandoned and recovered."
                    ),
                )
            generation = create_generation(
                self._db,
                user_id=user_id,
                provider=self._settings.provider_name,
                model_id=self._settings.model_id,
                candidate_count=candidate_count,
            )
            self._db.commit()
        except IntegrityError as error:
            self._db.rollback()
            raise GenerationInProgressError from error
        bind_resource(generation.id)
        return generation

    def _build_plan(
        self,
        *,
        user_id: UUID,
        signature: str,
        catalog_hash: str,
        catalog: tuple[ExerciseCandidate, ...],
        program: WorkoutProgram,
        previous: WorkoutPlan | None,
    ) -> WorkoutPlan:
        snapshots = {str(item.id): self._candidate_snapshot(item) for item in catalog}
        is_bodyweight_template = program.engine_version == BODYWEIGHT_ENGINE_VERSION
        template_slug = (
            str(program.aggregate_metrics.get("template_slug")) if is_bodyweight_template else None
        )
        plan = WorkoutPlan(
            user_id=user_id,
            status=WorkoutPlanStatus.GENERATING,
            generation_signature=signature,
            profile_snapshot=program.user_profile_snapshot,
            provider=(
                "fitician_bodyweight_template" if is_bodyweight_template else "fitician_domain"
            ),
            model_id=template_slug or program.engine_version,
            prompt_version="none",
            generation_policy_version=program.ruleset_version,
            candidate_set_hash=catalog_hash,
            generation_method="deterministic_domain",
            engine_version=program.engine_version,
            ruleset_version=program.ruleset_version,
            primary_goal=program.primary_goal.value,
            secondary_goal=program.secondary_goal.value if program.secondary_goal else None,
            training_status=program.training_status.value,
            safety_status=program.safety_status.value,
            seed=program.seed,
            exercise_catalog_snapshot={"hash": catalog_hash, "exercises": snapshots},
            assumptions=list(program.assumptions),
            warnings=list(program.warnings),
            validation_report=_json_ready(asdict(program.validation_report)),
            aggregate_metrics=_json_ready(program.aggregate_metrics),
            decision_trace=_json_ready(program.decision_trace),
            body_analysis_provenance=_json_ready(program.body_analysis_provenance),
            progression_policy=_json_ready(program.progression_policy),
            previous_program_id=previous.id if previous else None,
            regeneration_reason="inputs_or_program_expired" if previous else None,
            difference_summary=(
                {
                    "previous_program_id": str(previous.id),
                    "generation_signature_changed": previous.generation_signature != signature,
                    "ruleset_changed": previous.ruleset_version != program.ruleset_version,
                    "catalog_changed": previous.candidate_set_hash != catalog_hash,
                }
                if previous
                else {}
            ),
        )
        for output_day in program.weekly_schedule:
            day = WorkoutDay(
                day_number=output_day.day_index,
                weekday=output_day.weekday,
                title_en=output_day.title,
                title_fa=persian_session_title(output_day.day_index, output_day.exercises),
                focus=output_day.focus,
                cardio=_json_ready(asdict(output_day.cardio)) if output_day.cardio else None,
                estimated_duration_minutes=output_day.estimated_duration_minutes,
            )
            for item in output_day.exercises:
                day.exercises.append(
                    WorkoutPlanExercise(
                        exercise_id=item.exercise_id,
                        order_index=item.order,
                        sets=item.sets,
                        prescription_mode=item.prescription_mode,
                        reps_min=item.rep_min,
                        reps_max=item.rep_max,
                        duration_min_seconds=item.duration_min_seconds,
                        duration_max_seconds=item.duration_max_seconds,
                        rest_seconds=item.rest_seconds,
                        rir=item.target_rir,
                        estimated_minutes=item.estimated_minutes,
                        superset_group=item.superset_group,
                        notes_en=item.notes,
                        notes_fa=None,
                        exercise_snapshot=snapshots[str(item.exercise_id)],
                        reason_codes=list(item.reason_codes),
                        substitution_exercise_ids=[
                            str(exercise_id) for exercise_id in item.substitution_exercise_ids
                        ],
                        warmup_sets=item.warmup_sets,
                        load_guidance=item.load_guidance,
                        progression_rule=item.progression_rule,
                    )
                )
            plan.days.append(day)
        return plan

    def _to_program_request(
        self,
        source: ProfileSnapshot,
        overrides: ProgramGenerationOverrides | None,
        body_analysis_influence: BodyAnalysisInfluence | None = None,
    ) -> ProgramGenerationRequest:
        profile = source.profile
        assert profile.training_location is not None
        assert profile.experience_level is not None
        assert profile.birth_date is not None
        assert profile.sex is not None
        assert profile.height_cm is not None
        assert profile.fitness_goal is not None
        assert profile.training_days_per_week is not None
        assert profile.session_duration_minutes is not None
        assert profile.plan_duration_weeks is not None
        equipment = resolve_available_equipment(
            profile.training_location,
            profile.home_training_setup,
            getattr(profile, "available_equipment", None),
        )
        cautions = tuple(item.caution for item in profile.training_caution_items)
        blocked_caution_tags = caution_tags_for_training_cautions(cautions)
        training_age = (
            profile.training_age_months
            if profile.training_age_months is not None
            else legacy_training_age_months(profile.experience_level)
        )
        try:
            profile_priority_muscles = validate_user_priority_muscles(profile.priority_muscles)
        except ValueError as error:
            raise InvalidProfilePreferencesError(
                "Persisted profile contains an unsupported or multiple user priorities"
            ) from error
        values: dict[str, object] = {
            "user_id": profile.user_id,
            "age": self._age(profile.birth_date, profile.timezone),
            "biological_sex_optional": profile.sex.value,
            "height_cm": profile.height_cm,
            "weight_kg": float(source.measurement.weight_kg),
            "primary_goal": profile.fitness_goal.value,
            "training_experience": TrainingExperience(profile.experience_level.value),
            "training_age_months": training_age,
            "available_training_days": profile.training_days_per_week,
            "preferred_weekdays": tuple(profile.preferred_weekdays or ()),
            "priority_muscles": frozenset(profile_priority_muscles or ()),
            "session_duration_minutes": profile.session_duration_minutes,
            "available_equipment": equipment,
            "training_location": profile.training_location,
            "injuries_and_limitations": (),
            "blocked_caution_tags": blocked_caution_tags,
            "program_duration_weeks": profile.plan_duration_weeks,
            "body_analysis_influence": body_analysis_influence,
        }
        if overrides is not None:
            override_values = overrides.model_dump(exclude_none=True)
            if (
                "priority_muscles" not in overrides.model_fields_set
                and not overrides.priority_muscles
            ):
                override_values.pop("priority_muscles", None)
            if "blocked_caution_tags" in override_values:
                values["blocked_caution_tags"] = frozenset(
                    cast(frozenset[ExerciseCautionTag], values["blocked_caution_tags"])
                ) | frozenset(
                    cast(
                        frozenset[ExerciseCautionTag],
                        override_values.pop("blocked_caution_tags"),
                    )
                )
            values.update(override_values)
            values["user_id"] = profile.user_id
        require_supported_resistance_training_days(
            profile.experience_level,
            cast(int, values["available_training_days"]),
        )
        return ProgramGenerationRequest.model_validate(values)

    def _load_catalog(self, profile_sex: Sex | None = None) -> tuple[ExerciseCandidate, ...]:
        exercises = self._db.scalars(
            select(Exercise)
            .where(Exercise.content_type == ExerciseContentType.EXERCISE)
            .options(
                selectinload(Exercise.secondary_muscles),
                selectinload(Exercise.equipment_items),
                selectinload(Exercise.alternatives),
                selectinload(Exercise.caution_tag_items),
                selectinload(Exercise.labels),
                selectinload(Exercise.media_assets),
            )
        ).all()
        return tuple(
            sorted(
                (self._domain_candidate(item, profile_sex) for item in exercises),
                key=lambda item: str(item.id),
            )
        )

    @staticmethod
    def _domain_candidate(exercise: Exercise, profile_sex: Sex | None = None) -> ExerciseCandidate:
        caution_tags = frozenset(item.caution_tag for item in exercise.caution_tag_items)
        selected_media = WorkoutGenerationService._selected_media(exercise, profile_sex)
        legacy = WorkoutGenerationService._legacy_candidate_metadata(exercise, caution_tags)
        secondary_muscles = tuple(
            sorted(
                (item.muscle for item in exercise.secondary_muscles),
                key=lambda muscle: muscle.value,
            )
        )
        range_of_motion_profile = (
            frozenset(exercise.range_of_motion_profile)
            if exercise.range_of_motion_profile is not None
            else legacy.range_of_motion_profile
        )
        return ExerciseCandidate(
            id=exercise.id,
            name=exercise.name_en,
            primary_muscle=exercise.primary_muscle,
            secondary_muscles=secondary_muscles,
            movement_pattern=exercise.movement_pattern,
            exercise_type=exercise.exercise_type,
            equipment=effective_required_equipment(
                (item.equipment for item in exercise.equipment_items),
                exercise.movement_pattern,
            ),
            difficulty=exercise.difficulty,
            slug=exercise.slug,
            muscle_focus=exercise.muscle_focus,
            caution_tags=caution_tags,
            labels=frozenset(item.label for item in exercise.labels),
            is_active=exercise.is_active,
            is_programmable=exercise.is_programmable,
            needs_review=exercise.needs_review,
            body_position=(
                exercise.body_position
                if exercise.body_position is not None
                else legacy.body_position
            ),
            stability_demand=(
                exercise.stability_demand
                if exercise.stability_demand is not None
                else legacy.stability_demand
            ),
            skill_demand=(
                exercise.skill_demand if exercise.skill_demand is not None else legacy.skill_demand
            ),
            impact_level=(
                exercise.impact_level if exercise.impact_level is not None else legacy.impact_level
            ),
            axial_loading_level=(
                exercise.axial_loading_level
                if exercise.axial_loading_level is not None
                else legacy.axial_loading_level
            ),
            fatigue_cost=(
                exercise.fatigue_cost if exercise.fatigue_cost is not None else legacy.fatigue_cost
            ),
            setup_cost=(
                exercise.setup_cost if exercise.setup_cost is not None else legacy.setup_cost
            ),
            laterality=(
                exercise.laterality if exercise.laterality is not None else legacy.laterality
            ),
            range_of_motion_profile=range_of_motion_profile,
            substitution_group=effective_substitution_group(
                name_en=exercise.name_en,
                movement_pattern=exercise.movement_pattern,
                primary_muscle=exercise.primary_muscle,
                exercise_type=exercise.exercise_type,
                persisted_group=exercise.substitution_group,
            ),
            curated_alternative_ids=tuple(
                sorted(item.alternative_exercise_id for item in exercise.alternatives)
            ),
            display_snapshot={
                "id": str(exercise.id),
                "slug": exercise.slug,
                "name_en": exercise.name_en,
                "name_fa": exercise.name_fa,
                "body_region": exercise.body_region.value if exercise.body_region else None,
                "primary_muscle": (
                    exercise.primary_muscle.value if exercise.primary_muscle else None
                ),
                "labels": sorted(item.label.value for item in exercise.labels),
                "secondary_muscles": sorted(
                    item.muscle.value for item in exercise.secondary_muscles
                ),
                "equipment": sorted(item.equipment.value for item in exercise.equipment_items),
                "difficulty": exercise.difficulty.value,
                "media_path": selected_media[0],
                "media_type": selected_media[1],
            },
            prescription_mode=exercise.prescription_mode,
            duration_min_seconds=exercise.duration_min_seconds,
            duration_max_seconds=exercise.duration_max_seconds,
        )

    @staticmethod
    def _legacy_candidate_metadata(
        exercise: Exercise,
        caution_tags: frozenset[ExerciseCautionTag],
    ) -> _LegacyExerciseProgrammingMetadata:
        """Provide conservative runtime safety defaults for legacy rows.

        Persisted semantic fields are selected by ``_domain_candidate``. These
        defaults only cover missing fields on legacy rows. Safety-critical body
        position and axial load never come from display-name inference; the
        existing legacy inference is retained for non-safety workload fields.
        """

        demands = infer_exercise_demands(exercise)
        body_position = exercise.body_position or BodyPosition.STANDING
        equipment = {item.equipment for item in exercise.equipment_items}
        if ExerciseCautionTag.LOWER_BACK_LOADING in caution_tags:
            axial_loading = LoadLimit.HIGH
        elif Equipment.BARBELL in equipment and exercise.movement_pattern in {
            MovementPattern.SQUAT,
            MovementPattern.HIP_HINGE,
        }:
            axial_loading = LoadLimit.HIGH
        elif body_position in {
            BodyPosition.SEATED,
            BodyPosition.LYING,
            BodyPosition.SUPPORTED,
        }:
            axial_loading = LoadLimit.LOW
        elif exercise.movement_pattern is MovementPattern.HORIZONTAL_PULL:
            axial_loading = LoadLimit.MODERATE
        else:
            axial_loading = LoadLimit.LOW

        return _LegacyExerciseProgrammingMetadata(
            body_position=body_position,
            stability_demand=demands.stability_demand,
            skill_demand=demands.skill_demand,
            impact_level=demands.impact_level,
            axial_loading_level=axial_loading,
            fatigue_cost=demands.fatigue_cost,
            setup_cost=demands.setup_cost,
            laterality=Laterality.BILATERAL,
            range_of_motion_profile=(
                frozenset({"deep_knee_flexion"})
                if ExerciseCautionTag.DEEP_KNEE_FLEXION in caution_tags
                else frozenset()
            ),
        )

    @staticmethod
    def _selected_media(
        exercise: Exercise,
        profile_sex: Sex | None,
    ) -> tuple[str, str]:
        preferred_presentation = (
            MediaPresentation.MALE
            if profile_sex is Sex.MALE
            else MediaPresentation.FEMALE
            if profile_sex is Sex.FEMALE
            else None
        )
        selected = resolve_primary_media(exercise, preferred_presentation)
        return selected.path, selected.media_type.value

    @staticmethod
    def _candidate_snapshot(candidate: ExerciseCandidate) -> dict[str, object]:
        return cast(dict[str, object], _json_ready(asdict(candidate)))

    @staticmethod
    def _catalog_hash(catalog: tuple[ExerciseCandidate, ...]) -> str:
        payload = [_json_ready(asdict(item)) for item in catalog]
        encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
        return hashlib.sha256(encoded).hexdigest()

    def _generation_signature(
        self,
        request: ProgramGenerationRequest,
        catalog_hash: str,
        reference_hash: str = "",
        *,
        review_required: bool = False,
    ) -> str:
        return build_generation_request_signature(
            request,
            catalog_hash=catalog_hash,
            reference_hash=reference_hash,
            engine_version=self._ruleset.engine_version,
            ruleset_version=self._ruleset.version,
            lifecycle_policy="coach_review" if review_required else "direct",
        )

    @staticmethod
    def _bodyweight_generation_signature(
        request: ProgramGenerationRequest,
        catalog_hash: str,
        template_fingerprint: str,
        *,
        review_required: bool = False,
    ) -> str:
        return build_generation_request_signature(
            request,
            catalog_hash=catalog_hash,
            reference_hash=template_fingerprint,
            engine_version=BODYWEIGHT_ENGINE_VERSION,
            ruleset_version=BODYWEIGHT_ENGINE_VERSION,
            lifecycle_policy="coach_review" if review_required else "direct",
        )

    @staticmethod
    def _template_reference_hash(references: tuple[TemplateReference, ...]) -> str:
        payload = _json_ready([asdict(reference) for reference in references])
        encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
        return hashlib.sha256(encoded).hexdigest()

    def _mark_failure(
        self,
        generation: WorkoutPlanGeneration,
        error_code: str,
        safe_message: str,
        diagnostics: list[dict[str, object]],
    ) -> None:
        emit(
            category="engine_validation",
            severity="error",
            error_code=error_code.upper()[:64],
            outcome="failure",
            resource_id=generation.id,
        )
        try:
            with self._db.no_autoflush:
                status = self._db.scalar(
                    select(WorkoutPlanGeneration.status)
                    .where(WorkoutPlanGeneration.id == generation.id)
                    .with_for_update()
                )
            if status is not WorkoutGenerationStatus.GENERATING:
                self._db.rollback()
                return
            if generation not in self._db:
                generation = self._db.get(WorkoutPlanGeneration, generation.id) or generation
            fail_generation(
                self._db,
                generation,
                error_code=error_code,
                safe_error_message=safe_message,
                validation_diagnostics=diagnostics or None,
            )
            self._db.commit()
        except SQLAlchemyError:
            self._db.rollback()

    def get_active(
        self,
        user_id: UUID,
        *,
        review_required: bool = False,
    ) -> ActiveWorkoutPlanResult | None:
        plan = get_active_plan(self._db, user_id)
        if plan is None:
            return None
        bodyweight_context = self._bodyweight_route_context(user_id, None)
        if bodyweight_context is not None:
            catalog = self._load_catalog(bodyweight_context.source_profile.profile.sex)
            signature = self._bodyweight_generation_signature(
                bodyweight_context.request,
                self._catalog_hash(catalog),
                bodyweight_context.template_fingerprint,
                review_required=review_required,
            )
            return ActiveWorkoutPlanResult(
                plan=plan,
                is_stale=plan.generation_signature != signature or self._is_plan_expired(plan),
            )
        if self._settings.generation_method == "ai":
            source_profile = get_profile(self._db, user_id)
            profile = self._to_generation_profile(source_profile)
            preferred_weekdays = tuple(source_profile.profile.preferred_weekdays or ())
            eligible_exercises = WorkoutCandidateSelector(
                self._db, maximum_candidates=self._settings.max_candidates
            ).select(profile)
            candidates = select_ai_coach_candidates(
                templates=load_template_references(self._db),
                profile=profile,
                eligible_exercise_ids=frozenset(eligible_exercises.ids),
            )
            signature = self._ai_coach_generation_signature(
                profile,
                candidates,
                eligible_exercises,
                preferred_weekdays=preferred_weekdays,
                review_required=review_required,
            )
            return ActiveWorkoutPlanResult(
                plan=plan,
                is_stale=plan.generation_signature != signature or self._is_plan_expired(plan),
            )
        request = self._to_program_request(
            get_profile(self._db, user_id),
            None,
            applicable_body_analysis_influence(
                self._body_analysis_resolver.resolve(user_id), self._ruleset
            ),
        )
        source_profile = get_profile(self._db, user_id)
        catalog_hash = self._catalog_hash(self._load_catalog(source_profile.profile.sex))
        reference_hash = self._template_reference_hash(load_template_references(self._db))
        is_stale = plan.generation_signature != self._generation_signature(
            request,
            catalog_hash,
            reference_hash,
            review_required=review_required,
        ) or self._is_plan_expired(plan)
        return ActiveWorkoutPlanResult(plan=plan, is_stale=is_stale)

    def _enforce_cooldown(self, user_id: UUID) -> None:
        if self._settings.cooldown_seconds == 0:
            return
        completed_at = get_latest_completed_generation_at(self._db, user_id)
        if completed_at is None:
            return
        elapsed = (datetime.now(UTC) - completed_at).total_seconds()
        remaining = self._settings.cooldown_seconds - elapsed
        if remaining > 0:
            raise GenerationCooldownError(ceil(remaining))

    @staticmethod
    def _age(birth_date: date, timezone_name: str | None = None) -> int:
        from app.profile.schemas import calculate_age
        from app.time_context import member_today

        return calculate_age(birth_date, member_today(timezone_name))

    @staticmethod
    def plan_duration_weeks(plan: WorkoutPlan) -> int:
        value = plan.profile_snapshot.get("program_duration_weeks")
        if not isinstance(value, int):
            value = plan.profile_snapshot.get("plan_duration_weeks")
        return value if isinstance(value, int) and 2 <= value <= 52 else 4

    @staticmethod
    def _review_eligible_for_reuse(plan: WorkoutPlan) -> bool:
        if plan.status is WorkoutPlanStatus.PENDING_REVIEW and plan.source_review is not None:
            return str(plan.source_review.status) not in {"rejected", "superseded"}
        return True

    @classmethod
    def _is_plan_expired(cls, plan: WorkoutPlan) -> bool:
        started_at = plan.activated_at or plan.created_at
        return datetime.now(UTC) >= started_at + timedelta(weeks=cls.plan_duration_weeks(plan))


def _generation_failure_messages(
    error_code: GenerationErrorCode | None,
) -> tuple[str, str]:
    if error_code is GenerationErrorCode.UNSUPPORTED_RESISTANCE_TRAINING_DAYS:
        return (
            "The requested resistance-training schedule is not supported "
            "for this experience level.",
            "The requested resistance-training day count is outside the official "
            "compatibility matrix.",
        )
    if error_code is GenerationErrorCode.UNSATISFIED_CONSTRAINT:
        return (
            "No safe workout layout satisfies all required session constraints.",
            "Safe program construction exhausted all ranked split alternatives.",
        )
    if error_code in {
        GenerationErrorCode.NO_SAFE_EXERCISE_FOR_PATTERN,
        GenerationErrorCode.NO_AVAILABLE_EQUIPMENT_MATCH,
        GenerationErrorCode.INSUFFICIENT_ELIGIBLE_EXERCISES,
    }:
        return (
            "A safe workout cannot be generated from the currently eligible exercises.",
            "No eligible exercise satisfies this required workout constraint.",
        )
    if error_code is GenerationErrorCode.PROGRAM_REJECTED_SAFETY_STATUS:
        return (
            "Professional review is required before automatic programming.",
            "The current safety status disallows automatic workout generation.",
        )
    return (
        "A safe valid workout program could not be generated.",
        "Deterministic program validation rejected this generation.",
    )


def _json_ready(value: object) -> object:
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, dict):
        return {str(_json_ready(key)): _json_ready(item) for key, item in value.items()}
    if isinstance(value, (set, frozenset)):
        items = [_json_ready(item) for item in value]
        return sorted(
            items,
            key=lambda item: json.dumps(item, sort_keys=True, separators=(",", ":")),
        )
    if isinstance(value, (list, tuple)):
        return [_json_ready(item) for item in value]
    return value
