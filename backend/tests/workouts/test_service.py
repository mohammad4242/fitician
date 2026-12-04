import asyncio
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from functools import wraps

import pytest
from sqlalchemy.orm import Session

import app.workouts.service as workout_service_module
from app.ai.schemas import ProviderErrorCode, WorkoutProviderError
from app.auth.models import User
from app.body_analysis.enums import BodyAnalysisStatus
from app.body_analysis.models import BodyAnalysis
from app.body_photos.enums import BodyPhotoPurpose, BodyPhotoSessionState
from app.body_photos.models import BodyPhotoSession
from app.entitlements.enums import AccessPackageCode, EntitlementCode, GrantSource
from app.entitlements.exceptions import EntitlementQuotaExceededError
from app.entitlements.models import EntitlementUsageEvent
from app.entitlements.service import grant_package
from app.exercises.enums import (
    BodyRegion,
    Difficulty,
    Equipment,
    ExerciseCautionTag,
    ExerciseType,
    MediaPresentation,
    MediaType,
    MovementPattern,
    MuscleFocus,
    MuscleGroup,
    PrescriptionMode,
)
from app.exercises.models import (
    Exercise,
    ExerciseAlternative,
    ExerciseEquipment,
    ExerciseMediaAsset,
    ExerciseSecondaryMuscle,
)
from app.exercises.taxonomy import FOCUSES_BY_MUSCLE
from app.profile.enums import (
    ExperienceLevel,
    FitnessGoal,
    HomeTrainingSetup,
    Sex,
    TrainingCaution,
    TrainingLocation,
)
from app.profile.exceptions import InvalidProfilePreferencesError
from app.profile.models import BodyMeasurement, UserProfile, UserProfileTrainingCaution
from app.profile.service import get_profile
from app.profile.training_compatibility import UnsupportedResistanceTrainingCombinationError
from app.workout_cycles.enums import (
    WorkoutCycleStatus,
    WorkoutCycleWeeklyCheckInDifficulty,
    WorkoutCycleWeeklyCheckInRecovery,
)
from app.workout_cycles.models import WorkoutCycleFeedback, WorkoutCycleWeeklyCheckIn
from app.workout_cycles.schemas import CompletionFeedbackInput
from app.workout_cycles.service import complete_cycle, start_cycle
from app.workout_reviews.enums import WorkoutReviewStatus
from app.workout_reviews.models import WorkoutPlanReview
from app.workouts.ai_coach import AiCoachProgramCandidate
from app.workouts.ai_coach_provider import AiCoachRecommendation, OpenRouterAiCoachProvider
from app.workouts.body_analysis_resolver import BodyAnalysisInfluenceResolver
from app.workouts.enums import WorkoutGenerationStatus, WorkoutPlanStatus
from app.workouts.models import WorkoutDay, WorkoutPlan, WorkoutPlanExercise, WorkoutPlanGeneration
from app.workouts.program_engine.eligibility import filter_eligible_exercises
from app.workouts.program_engine.enums import (
    BodyPosition,
    GenerationErrorCode,
    Goal,
    ImpactLimit,
    Laterality,
    LoadLimit,
    RedFlag,
    SkillDemand,
    StabilityDemand,
    TrainingExperience,
)
from app.workouts.program_engine.normalization import normalize_request
from app.workouts.program_engine.schemas import (
    BodyAnalysisInfluence,
    ProgramGenerationResult,
    TemplateReference,
    TemplateReferenceDay,
    TemplateReferenceSlot,
)
from app.workouts.program_engine.supplemental_policy import main_exercise_count
from app.workouts.repository import create_generation, get_plan_for_user
from app.workouts.router import to_plan_response
from app.workouts.schemas import ProgramGenerationOverrides
from app.workouts.service import (
    GenerationCooldownError,
    GenerationInProgressError,
    ProgramGenerationRejectedError,
    WorkoutConstructionUnsatisfiedError,
    WorkoutGenerationFailedError,
    WorkoutGenerationService,
    WorkoutGenerationSettings,
)


def _user_with_profile(db: Session, *, pure_bodyweight: bool = False) -> User:
    user = User(email="workout-service@example.com", password_hash="hash")
    db.add(user)
    db.flush()
    db.add(
        UserProfile(
            user_id=user.id,
            display_name="Athlete",
            birth_date=date(1997, 1, 1),
            sex=Sex.MALE,
            height_cm=180,
            fitness_goal=FitnessGoal.BUILD_MUSCLE,
            experience_level=ExperienceLevel.BEGINNER,
            training_days_per_week=2,
            training_location=TrainingLocation.HOME,
            home_training_setup=HomeTrainingSetup.BODYWEIGHT_ONLY,
            available_equipment=(
                None if pure_bodyweight else [Equipment.BODYWEIGHT.value, Equipment.DUMBBELL.value]
            ),
            session_duration_minutes=45,
            plan_duration_weeks=4,
        )
    )
    grant_package(db, user.id, AccessPackageCode.TRAINING)
    db.add(BodyMeasurement(user_id=user.id, weight_kg=Decimal("75")))
    db.flush()
    return user


def test_program_request_uses_persisted_profile_preferences(db: Session) -> None:
    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.preferred_weekdays = [0, 3]
    profile.priority_muscles = [MuscleGroup.BACK.value]
    db.flush()
    service = _service(db)

    request = service._to_program_request(get_profile(db, user.id), None)

    assert request.preferred_weekdays == (0, 3)
    assert request.priority_muscles == frozenset({MuscleGroup.BACK})


def test_program_request_fails_closed_for_legacy_multiple_priorities(db: Session) -> None:
    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.priority_muscles = [MuscleGroup.CHEST.value, MuscleGroup.BACK.value]
    db.flush()

    with pytest.raises(InvalidProfilePreferencesError):
        _service(db)._to_program_request(get_profile(db, user.id), None)

    assert profile.priority_muscles == [MuscleGroup.CHEST.value, MuscleGroup.BACK.value]


def test_program_request_uses_explicit_profile_equipment_inventory(db: Session) -> None:
    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.available_equipment = [
        Equipment.BODYWEIGHT.value,
        Equipment.RESISTANCE_BAND.value,
        Equipment.PULL_UP_BAR.value,
    ]
    db.flush()

    request = _service(db)._to_program_request(get_profile(db, user.id), None)

    assert request.available_equipment == frozenset(
        {Equipment.BODYWEIGHT, Equipment.RESISTANCE_BAND, Equipment.PULL_UP_BAR}
    )


def test_program_request_preserves_first_month_experience_level(db: Session) -> None:
    user = _user_with_profile(db)
    profile = db.get(UserProfile, user.id)
    assert profile is not None
    profile.experience_level = ExperienceLevel.FIRST_MONTH
    profile.training_age_months = 0
    db.flush()

    request = _service(db)._to_program_request(get_profile(db, user.id), None)

    assert request.training_experience is TrainingExperience.FIRST_MONTH


def test_program_request_rejects_unsupported_training_day_override(db: Session) -> None:
    user = _user_with_profile(db)

    with pytest.raises(UnsupportedResistanceTrainingCombinationError):
        _service(db)._to_program_request(
            get_profile(db, user.id),
            ProgramGenerationOverrides(available_training_days=5),
        )


def test_current_generation_overrides_take_precedence_over_profile_preferences(
    db: Session,
) -> None:
    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.preferred_weekdays = [0, 3]
    profile.priority_muscles = [MuscleGroup.BACK.value]
    db.flush()
    service = _service(db)
    overrides = ProgramGenerationOverrides(
        preferred_weekdays=(1, 4),
        priority_muscles=frozenset({MuscleGroup.CHEST}),
    )

    request = service._to_program_request(get_profile(db, user.id), overrides)

    assert request.preferred_weekdays == (1, 4)
    assert request.priority_muscles == frozenset({MuscleGroup.CHEST})


def test_neutral_generation_overrides_do_not_erase_profile_preferences(db: Session) -> None:
    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.preferred_weekdays = [0, 3]
    profile.priority_muscles = [MuscleGroup.BACK.value]
    db.flush()
    service = _service(db)

    request = service._to_program_request(get_profile(db, user.id), ProgramGenerationOverrides())

    assert request.preferred_weekdays == (0, 3)
    assert request.priority_muscles == frozenset({MuscleGroup.BACK})


def test_generation_overrides_do_not_erase_profile_caution_constraints(db: Session) -> None:
    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.training_caution_items.extend(
        [
            UserProfileTrainingCaution(caution=TrainingCaution.SHOULDER),
            UserProfileTrainingCaution(caution=TrainingCaution.NECK),
        ]
    )
    db.flush()

    request = _service(db)._to_program_request(
        get_profile(db, user.id),
        ProgramGenerationOverrides(),
    )

    assert request.blocked_caution_tags == frozenset(
        {
            ExerciseCautionTag.OVERHEAD_POSITION,
            ExerciseCautionTag.SHOULDER_INTERNAL_ROTATION,
            ExerciseCautionTag.SHOULDER_EXTERNAL_ROTATION,
            ExerciseCautionTag.NECK_LOADING,
        }
    )


def test_structured_lower_back_caution_fails_closed_without_safe_required_patterns(
    db: Session,
) -> None:
    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.physical_limitations = "old lower-back note from the legacy form"
    profile.training_caution_items.append(
        UserProfileTrainingCaution(caution=TrainingCaution.LOWER_BACK)
    )
    profile.session_duration_minutes = 30
    db.flush()

    request = _service(db)._to_program_request(get_profile(db, user.id), None)

    assert request.injuries_and_limitations == ()
    assert ExerciseCautionTag.LOWER_BACK_LOADING in request.blocked_caution_tags
    _seed_candidates(db)
    service = _service(db)
    assert service._load_catalog()
    with pytest.raises(WorkoutConstructionUnsatisfiedError):
        asyncio.run(service.generate(user.id))

    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 0
    assert "old lower-back note from the legacy form" not in request.model_dump_json()


def test_service_generation_rejects_home_wrist_caution_without_five_safe_main_exercises(
    db: Session,
) -> None:
    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.training_caution_items.append(UserProfileTrainingCaution(caution=TrainingCaution.WRIST))
    profile.priority_muscles = [MuscleGroup.QUADRICEPS.value]
    _seed_candidates(db)
    service = _service(db)
    catalog = service._load_catalog()
    request = service._to_program_request(get_profile(db, user.id), None)
    eligible = filter_eligible_exercises(normalize_request(request), catalog).eligible
    assert main_exercise_count(eligible) == 4

    with pytest.raises(WorkoutConstructionUnsatisfiedError) as error:
        asyncio.run(service.generate(user.id))

    assert error.value.error_code == GenerationErrorCode.UNSATISFIED_CONSTRAINT.value
    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 0
    generation = db.query(WorkoutPlanGeneration).filter_by(user_id=user.id).one()
    assert generation.status is WorkoutGenerationStatus.FAILED
    assert generation.error_code == GenerationErrorCode.UNSATISFIED_CONSTRAINT.value
    assert generation.safe_error_message == (
        "No safe workout layout satisfies all required session constraints."
    )
    assert generation.validation_diagnostics is not None
    assert {
        problem["message"]
        for diagnostic in generation.validation_diagnostics
        for problem in diagnostic["problems"]
    } == {"Safe program construction exhausted all ranked split alternatives."}


def test_domain_candidate_uses_persisted_programming_metadata(db: Session) -> None:
    exercise = _exercise(
        db,
        "persisted-programming-metadata",
        MovementPattern.HORIZONTAL_PUSH,
        MuscleGroup.CHEST,
    )
    exercise.body_position = BodyPosition.SEATED
    exercise.muscle_focus = MuscleFocus.UPPER_CHEST
    exercise.stability_demand = StabilityDemand.LOW
    exercise.skill_demand = SkillDemand.LOW
    exercise.impact_level = ImpactLimit.HIGH
    exercise.axial_loading_level = LoadLimit.NONE
    exercise.fatigue_cost = 5
    exercise.setup_cost = 4
    exercise.laterality = Laterality.NOT_APPLICABLE
    exercise.substitution_group = "curated-squat"
    exercise.range_of_motion_profile = ["shortened", "supported"]
    db.flush()

    candidate = WorkoutGenerationService._domain_candidate(exercise)

    assert candidate.body_position is BodyPosition.SEATED
    assert candidate.muscle_focus is MuscleFocus.UPPER_CHEST
    assert candidate.stability_demand is StabilityDemand.LOW
    assert candidate.skill_demand is SkillDemand.LOW
    assert candidate.impact_level is ImpactLimit.HIGH
    assert candidate.axial_loading_level is LoadLimit.NONE
    assert candidate.fatigue_cost == 5
    assert candidate.setup_cost == 4
    assert candidate.laterality is Laterality.NOT_APPLICABLE
    assert candidate.substitution_group == "curated-squat"
    assert candidate.range_of_motion_profile == frozenset({"shortened", "supported"})


def test_domain_candidate_uses_legacy_fallback_only_for_missing_metadata(db: Session) -> None:
    exercise = _exercise(
        db,
        "legacy-programming-metadata",
        MovementPattern.SQUAT,
        MuscleGroup.QUADRICEPS,
    )
    exercise.difficulty = Difficulty.ADVANCED
    db.flush()

    candidate = WorkoutGenerationService._domain_candidate(exercise)

    assert candidate.body_position is BodyPosition.STANDING
    assert candidate.stability_demand is StabilityDemand.MODERATE
    assert candidate.skill_demand is SkillDemand.HIGH
    assert candidate.impact_level is ImpactLimit.LOW
    assert candidate.axial_loading_level is LoadLimit.LOW
    assert candidate.fatigue_cost == 3
    assert candidate.setup_cost == 1
    assert candidate.laterality is Laterality.BILATERAL
    assert candidate.substitution_group is None
    assert candidate.range_of_motion_profile == frozenset()


def test_domain_candidate_defaults_unknown_row_axial_load_without_name_inference(
    db: Session,
) -> None:
    standing_row = _exercise(
        db,
        "standing-row",
        MovementPattern.HORIZONTAL_PULL,
        MuscleGroup.BACK,
    )
    supported_row = _exercise(
        db,
        "chest-supported-row",
        MovementPattern.HORIZONTAL_PULL,
        MuscleGroup.BACK,
    )
    standing_row.name_en = "Standing Cable Row"
    supported_row.name_en = "Chest-Supported Row"
    db.flush()

    standing_candidate = WorkoutGenerationService._domain_candidate(standing_row)
    supported_candidate = WorkoutGenerationService._domain_candidate(supported_row)

    assert standing_candidate.axial_loading_level is LoadLimit.MODERATE
    assert supported_candidate.axial_loading_level is LoadLimit.MODERATE


def test_lower_back_safety_uses_row_support_semantics_without_explicit_caution_tags(
    db: Session,
) -> None:
    standing_row = _exercise(
        db,
        "standing-row-semantic-safety",
        MovementPattern.HORIZONTAL_PULL,
        MuscleGroup.BACK,
    )
    supported_row = _exercise(
        db,
        "chest-supported-row-semantic-safety",
        MovementPattern.HORIZONTAL_PULL,
        MuscleGroup.BACK,
    )
    standing_row.name_en = "Chest-Supported Row"
    standing_row.body_position = BodyPosition.STANDING
    standing_row.axial_loading_level = LoadLimit.MODERATE
    supported_row.name_en = "Standing Cable Row"
    supported_row.body_position = BodyPosition.SUPPORTED
    supported_row.axial_loading_level = LoadLimit.LOW
    db.flush()

    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.training_caution_items.append(
        UserProfileTrainingCaution(caution=TrainingCaution.LOWER_BACK)
    )
    db.flush()
    source_request = _service(db)._to_program_request(get_profile(db, user.id), None)
    source = normalize_request(source_request)
    candidates = tuple(
        WorkoutGenerationService._domain_candidate(item) for item in (standing_row, supported_row)
    )
    result = filter_eligible_exercises(source, candidates)

    assert standing_row.id not in {item.id for item in result.eligible}
    assert supported_row.id in {item.id for item in result.eligible}
    standing_candidate = next(item for item in candidates if item.id == standing_row.id)
    supported_candidate = next(item for item in candidates if item.id == supported_row.id)
    assert standing_candidate.body_position is BodyPosition.STANDING
    assert standing_candidate.axial_loading_level is LoadLimit.MODERATE
    assert supported_candidate.body_position is BodyPosition.SUPPORTED
    assert supported_candidate.axial_loading_level is LoadLimit.LOW


def test_lower_back_runtime_metadata_does_not_parse_row_display_names(
    db: Session,
) -> None:
    unknown_supported_name = _exercise(
        db,
        "unknown-supported-name",
        MovementPattern.HORIZONTAL_PULL,
        MuscleGroup.BACK,
    )
    unknown_supported_name.name_en = "Chest-Supported Row"
    unknown_standing_name = _exercise(
        db,
        "unknown-standing-name",
        MovementPattern.HORIZONTAL_PULL,
        MuscleGroup.BACK,
    )
    unknown_standing_name.name_en = "Standing Cable Row"
    explicit_supported = _exercise(
        db,
        "explicit-supported-row",
        MovementPattern.HORIZONTAL_PULL,
        MuscleGroup.BACK,
    )
    explicit_supported.name_en = "Standing Barbell Row"
    explicit_supported.body_position = BodyPosition.SUPPORTED
    explicit_supported.axial_loading_level = LoadLimit.LOW
    db.flush()

    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.training_caution_items.append(
        UserProfileTrainingCaution(caution=TrainingCaution.LOWER_BACK)
    )
    db.flush()
    source = normalize_request(_service(db)._to_program_request(get_profile(db, user.id), None))
    candidates = tuple(
        WorkoutGenerationService._domain_candidate(item)
        for item in (unknown_supported_name, unknown_standing_name, explicit_supported)
    )
    result = filter_eligible_exercises(source, candidates)
    eligible_ids = {item.id for item in result.eligible}

    assert candidates[0].body_position is BodyPosition.STANDING
    assert candidates[0].axial_loading_level is LoadLimit.MODERATE
    assert candidates[1].body_position is BodyPosition.STANDING
    assert candidates[1].axial_loading_level is LoadLimit.MODERATE
    assert candidates[2].body_position is BodyPosition.SUPPORTED
    assert candidates[2].axial_loading_level is LoadLimit.LOW
    assert unknown_supported_name.id not in eligible_ids
    assert unknown_standing_name.id not in eligible_ids
    assert explicit_supported.id in eligible_ids


def test_catalog_snapshot_keeps_programming_metadata_and_stable_collections(
    db: Session,
) -> None:
    exercise = _exercise(
        db,
        "snapshot-programming-metadata",
        MovementPattern.HORIZONTAL_PUSH,
        MuscleGroup.CHEST,
    )
    exercise.body_position = BodyPosition.SUPPORTED
    exercise.range_of_motion_profile = ["z_profile", "a_profile"]
    db.flush()

    candidate = WorkoutGenerationService._domain_candidate(exercise)
    snapshot = WorkoutGenerationService._candidate_snapshot(candidate)

    assert snapshot["body_position"] == "supported"
    assert snapshot["range_of_motion_profile"] == ["a_profile", "z_profile"]


def test_catalog_loader_propagates_sorted_directional_curated_alternative_ids(
    db: Session,
) -> None:
    source = _exercise(
        db,
        "catalog-curated-source",
        MovementPattern.HORIZONTAL_PUSH,
        MuscleGroup.CHEST,
    )
    first = _exercise(
        db,
        "catalog-curated-first",
        MovementPattern.HORIZONTAL_PUSH,
        MuscleGroup.CHEST,
    )
    second = _exercise(
        db,
        "catalog-curated-second",
        MovementPattern.HORIZONTAL_PUSH,
        MuscleGroup.CHEST,
    )
    db.add_all(
        [
            ExerciseAlternative(
                exercise_id=source.id,
                alternative_exercise_id=second.id,
                reason_en="second",
                reason_fa="دوم",
            ),
            ExerciseAlternative(
                exercise_id=source.id,
                alternative_exercise_id=first.id,
                reason_en="first",
                reason_fa="اول",
            ),
        ]
    )
    db.flush()

    loaded = {item.id: item for item in _service(db)._load_catalog()}

    assert loaded[source.id].curated_alternative_ids == tuple(sorted((first.id, second.id)))


def _exercise(
    db: Session,
    slug: str,
    pattern: MovementPattern,
    muscle: MuscleGroup,
    *,
    body_region: BodyRegion = BodyRegion.UPPER_BODY,
    exercise_type: ExerciseType = ExerciseType.COMPOUND,
    secondary_muscles: tuple[MuscleGroup, ...] = (),
) -> Exercise:
    item = Exercise(
        slug=slug,
        name_en=slug,
        name_fa=slug,
        body_region=body_region,
        primary_muscle=muscle,
        muscle_focus=next(iter(FOCUSES_BY_MUSCLE[muscle]), None),
        difficulty=Difficulty.BEGINNER,
        movement_pattern=pattern,
        exercise_type=exercise_type,
        instructions_en=["one", "two", "three"],
        instructions_fa=["یک", "دو", "سه"],
        safety_notes_en=["steady"],
        safety_notes_fa=["آرام"],
        media_path="placeholder.webp",
        media_type=MediaType.PLACEHOLDER,
        is_active=True,
        is_programmable=True,
        needs_review=False,
        equipment_items=[ExerciseEquipment(equipment=Equipment.BODYWEIGHT)],
        secondary_muscles=[ExerciseSecondaryMuscle(muscle=value) for value in secondary_muscles],
    )
    db.add(item)
    db.flush()
    return item


def _seed_candidates(db: Session) -> list[Exercise]:
    return [
        _exercise(
            db,
            "service-push",
            MovementPattern.HORIZONTAL_PUSH,
            MuscleGroup.CHEST,
            secondary_muscles=(MuscleGroup.SHOULDERS,),
        ),
        _exercise(db, "service-pull", MovementPattern.HORIZONTAL_PULL, MuscleGroup.BACK),
        _exercise(
            db,
            "service-squat",
            MovementPattern.SQUAT,
            MuscleGroup.QUADRICEPS,
            body_region=BodyRegion.LOWER_BODY,
            secondary_muscles=(MuscleGroup.GLUTES,),
        ),
        _exercise(
            db,
            "service-hinge",
            MovementPattern.HIP_HINGE,
            MuscleGroup.HAMSTRINGS,
            body_region=BodyRegion.LOWER_BODY,
        ),
        _exercise(
            db,
            "service-plank",
            MovementPattern.CORE_ANTI_EXTENSION,
            MuscleGroup.ABS,
            body_region=BodyRegion.CORE,
            exercise_type=ExerciseType.CORE,
        ),
        _exercise(
            db,
            "service-calf-raise",
            MovementPattern.CALF_RAISE,
            MuscleGroup.CALVES,
            body_region=BodyRegion.LOWER_BODY,
            exercise_type=ExerciseType.ISOLATION,
        ),
    ]


def _seed_bodyweight_template_catalog(db: Session) -> list[Exercise]:
    specs = (
        ("fedb-drv-squat-squat", MovementPattern.SQUAT, MuscleGroup.QUADRICEPS),
        ("fedb-0493-incline-push-up", MovementPattern.HORIZONTAL_PUSH, MuscleGroup.CHEST),
        ("fedb-drv-push-ups-push-up", MovementPattern.HORIZONTAL_PUSH, MuscleGroup.CHEST),
        ("fedb-0259-close-grip-push-up", MovementPattern.HORIZONTAL_PUSH, MuscleGroup.TRICEPS),
        (
            "fedb-0499-inverted-row-between-chairs",
            MovementPattern.HORIZONTAL_PULL,
            MuscleGroup.BACK,
        ),
        (
            "fedb-0651-shoulder-width-pull-up",
            MovementPattern.VERTICAL_PULL,
            MuscleGroup.BACK,
        ),
        (
            "fedb-2327-reverse-grip-pull-up",
            MovementPattern.VERTICAL_PULL,
            MuscleGroup.BACK,
        ),
        (
            "fedb-2987-close-grip-chin-up",
            MovementPattern.VERTICAL_PULL,
            MuscleGroup.BACK,
        ),
        ("fedb-1429-pull-up-wide-grip", MovementPattern.VERTICAL_PULL, MuscleGroup.BACK),
        ("fedb-0668-rear-decline-bridge", MovementPattern.HIP_EXTENSION, MuscleGroup.GLUTES),
        (
            "fedb-0464-front-plank",
            MovementPattern.CORE_ANTI_EXTENSION,
            MuscleGroup.ABS,
        ),
        (
            "fedb-0705-side-plank",
            MovementPattern.CORE_ANTI_LATERAL_FLEXION,
            MuscleGroup.OBLIQUES,
        ),
        ("fedb-0872-reverse-crunch", MovementPattern.SPINAL_FLEXION, MuscleGroup.ABS),
    )
    seeded: list[Exercise] = []
    for slug, pattern, muscle in specs:
        item = _exercise(db, slug, pattern, muscle)
        item.slug = slug
        item.stability_demand = StabilityDemand.LOW
        item.skill_demand = SkillDemand.LOW
        if pattern is MovementPattern.VERTICAL_PULL:
            item.equipment_items = [
                ExerciseEquipment(equipment=Equipment.BODYWEIGHT),
                ExerciseEquipment(equipment=Equipment.PULL_UP_BAR),
            ]
        if slug in {"fedb-0464-front-plank", "fedb-0705-side-plank"}:
            item.prescription_mode = PrescriptionMode.DURATION
            item.duration_min_seconds = 20
            item.duration_max_seconds = 40
        seeded.append(item)
    db.flush()
    return seeded


def _ai_template(slug: str, exercise_ids: tuple[object, ...]) -> TemplateReference:
    return TemplateReference(
        slug=slug,
        days_per_week=2,
        supported_levels=("beginner",),
        focus_tags=("balanced",),
        intensity_methods=("standard",),
        days=tuple(
            TemplateReferenceDay(
                day_number=index,
                title=f"Day {index}",
                focus=(MuscleGroup.CHEST,),
                slots=(
                    TemplateReferenceSlot(
                        exercise_id=exercise_id,
                        exercise_slug_hint="service-push",
                        target_muscles=(MuscleGroup.CHEST,),
                        movement_pattern=MovementPattern.HORIZONTAL_PUSH,
                        intensity_method="standard",
                        adaptation_priority="core",
                        superset_group=None,
                        superset_exercise_id=None,
                        superset_exercise_slug_hint=None,
                        sets=3,
                        rep_min=8,
                        rep_max=12,
                        target_rir=2,
                        rest_seconds=90,
                    ),
                ),
            )
            for index, exercise_id in enumerate(exercise_ids, start=1)
        ),
    )


class _FailingAiCoachProvider(OpenRouterAiCoachProvider):
    def __init__(self, failure: BaseException | object) -> None:
        self.calls = 0
        self._failure = failure

    async def recommend(self, request: object) -> object:
        self.calls += 1
        if isinstance(self._failure, BaseException):
            raise self._failure
        return self._failure


def _service(
    db: Session,
    *,
    cooldown_seconds: int = 0,
    stale_generation_seconds: int = 900,
    body_analysis_resolver: BodyAnalysisInfluenceResolver | None = None,
    ai_coach_provider: OpenRouterAiCoachProvider | None = None,
    generation_method: str = "deterministic_domain",
    deterministic_fallback_enabled: bool = True,
) -> WorkoutGenerationService:
    return WorkoutGenerationService(
        db,
        ai_coach_provider=ai_coach_provider,
        settings=WorkoutGenerationSettings(
            provider_name="fitician_domain",
            model_id="program_engine_v1",
            prompt_version="none",
            generation_policy_version="resistance_training_v1",
            catalog_programming_version="v1",
            max_repair_attempts=0,
            cooldown_seconds=cooldown_seconds,
            stale_generation_seconds=stale_generation_seconds,
            max_candidates=5000,
            max_request_bytes=262144,
            warmup_minutes=5,
            deterministic_fallback_enabled=deterministic_fallback_enabled,
            generation_method=generation_method,
        ),
        body_analysis_resolver=body_analysis_resolver,
    )


def _persist_active_plan(
    db: Session,
    user: User,
    *,
    activated_at: datetime | None = None,
) -> WorkoutPlan:
    plan = WorkoutPlan(
        user_id=user.id,
        status=WorkoutPlanStatus.ACTIVE,
        generation_signature="z" * 64,
        profile_snapshot={"plan_duration_weeks": 4},
        provider="fitician_domain",
        model_id="program_engine_v1",
        prompt_version="none",
        generation_policy_version="resistance_training_v2",
        candidate_set_hash="y" * 64,
        generation_method="deterministic_domain",
        activated_at=activated_at or datetime.now(UTC),
    )
    db.add(plan)
    db.commit()
    return plan


def test_program_request_uses_stored_training_age_over_experience_fallback(
    db: Session,
) -> None:
    user = _user_with_profile(db)
    profile = db.get(UserProfile, user.id)
    assert profile is not None
    profile.experience_level = ExperienceLevel.ADVANCED
    profile.training_days_per_week = 3
    profile.training_age_months = 7
    db.flush()

    request = _service(db)._to_program_request(get_profile(db, user.id), None)

    assert request.training_age_months == 7


def test_program_request_uses_legacy_training_age_fallback_when_missing(
    db: Session,
) -> None:
    user = _user_with_profile(db)
    profile = db.get(UserProfile, user.id)
    assert profile is not None
    profile.experience_level = ExperienceLevel.INTERMEDIATE
    profile.training_age_months = None
    db.flush()

    request = _service(db)._to_program_request(get_profile(db, user.id), None)

    assert request.training_age_months == 12


def test_next_generation_reads_confirmed_end_cycle_profile_changes(db: Session) -> None:
    user = _user_with_profile(db)
    plan = _persist_active_plan(db, user)
    cycle = start_cycle(
        db,
        user_id=user.id,
        workout_plan_id=plan.id,
        start_date=date(2026, 9, 12),
        timezone_name="UTC",
    )

    complete_cycle(
        db,
        cycle_id=cycle.id,
        user_id=user.id,
        feedback=CompletionFeedbackInput(
            goal_changed=True,
            next_goal=Goal.FAT_LOSS,
            schedule_changed=True,
            next_training_days=3,
            next_session_duration_minutes=75,
            next_preferred_weekdays=[1, 3, 5],
        ),
    )

    request = _service(db)._to_program_request(get_profile(db, user.id), None)

    assert request.primary_goal == FitnessGoal.FAT_LOSS.value
    assert request.available_training_days == 3
    assert request.session_duration_minutes == 75
    assert request.preferred_weekdays == (1, 3, 5)


def test_previous_cycle_volume_history_uses_plan_metrics_and_confirmed_adherence(
    db: Session,
) -> None:
    user = _user_with_profile(db)
    plan = _persist_active_plan(db, user)
    plan.aggregate_metrics = {
        "weekly_direct_sets_by_muscle": {"chest": 8},
        "weekly_effective_sets_by_muscle": {"chest": 10.0, "triceps": 4.0},
    }
    plan.days.extend(
        [
            WorkoutDay(
                day_number=1,
                title_en="Day 1",
                title_fa="روز ۱",
                estimated_duration_minutes=45,
            ),
            WorkoutDay(
                day_number=2,
                title_en="Day 2",
                title_fa="روز ۲",
                estimated_duration_minutes=45,
            ),
        ]
    )
    db.flush()
    cycle = start_cycle(
        db,
        user_id=user.id,
        workout_plan_id=plan.id,
        start_date=date(2026, 9, 12),
        timezone_name="UTC",
    )
    cycle.status = WorkoutCycleStatus.COMPLETED
    cycle.completed_at = datetime.now(UTC)
    cycle.completion_feedback = WorkoutCycleFeedback(
        adherence_percent=80,
        measurements={},
    )
    db.flush()

    history = _service(db)._previous_volume_history(user.id)

    assert history is not None
    assert history.completed_session_ratio == 0.8
    assert history.previous_volume_source == "prescribed_plan"
    assert history.previous_weekly_direct_sets_by_muscle[MuscleGroup.CHEST] == 8.0
    assert history.previous_weekly_effective_sets_by_muscle[MuscleGroup.CHEST] == 10.0
    assert "HISTORY_FROM_COMPLETED_PLAN" in history.previous_volume_reason_codes


def test_previous_cycle_history_rebuilds_legacy_coach_plan_metrics(db: Session) -> None:
    user = _user_with_profile(db)
    exercise = _exercise(
        db,
        "legacy-coach-press",
        MovementPattern.HORIZONTAL_PUSH,
        MuscleGroup.CHEST,
    )
    plan = _persist_active_plan(db, user)
    plan.generation_method = "coach_review"
    plan.aggregate_metrics = {
        "weekly_direct_sets_by_muscle": {"chest": 9},
        "weekly_effective_sets_by_muscle": {"chest": 9.0},
    }
    plan.profile_snapshot = {"plan_duration_weeks": 4, "training_age_months": 12}
    day = WorkoutDay(
        day_number=1,
        title_en="Day 1",
        title_fa="روز ۱",
        estimated_duration_minutes=20,
    )
    day.exercises.append(
        WorkoutPlanExercise(
            exercise_id=exercise.id,
            order_index=1,
            sets=4,
            reps_min=8,
            reps_max=12,
            rest_seconds=90,
            rir=2,
            estimated_minutes=5,
            notes_en=None,
            notes_fa=None,
            exercise_snapshot={
                "primary_muscle": MuscleGroup.CHEST.value,
                "secondary_muscles": [],
                "movement_pattern": MovementPattern.HORIZONTAL_PUSH.value,
                "exercise_type": ExerciseType.COMPOUND.value,
            },
        )
    )
    plan.days.append(day)
    db.flush()
    cycle = start_cycle(
        db,
        user_id=user.id,
        workout_plan_id=plan.id,
        start_date=date(2026, 9, 12),
        timezone_name="UTC",
    )
    cycle.status = WorkoutCycleStatus.COMPLETED
    cycle.completed_at = datetime.now(UTC)
    cycle.completion_feedback = WorkoutCycleFeedback(
        adherence_percent=80,
        measurements={},
    )
    db.flush()

    history = _service(db)._previous_volume_history(user.id)

    assert history is not None
    assert history.previous_weekly_direct_sets_by_muscle[MuscleGroup.CHEST] == 4.0
    assert history.previous_weekly_effective_sets_by_muscle[MuscleGroup.CHEST] == 4.0


def test_previous_cycle_history_preserves_persisted_metrics_for_unrepresented_muscles(
    db: Session,
) -> None:
    user = _user_with_profile(db)
    exercise = _exercise(
        db,
        "partial-coach-press",
        MovementPattern.HORIZONTAL_PUSH,
        MuscleGroup.CHEST,
    )
    plan = _persist_active_plan(db, user)
    plan.generation_method = "coach_review"
    plan.aggregate_metrics = {
        "weekly_direct_sets_by_muscle": {"chest": 9, "triceps": 4},
        "weekly_effective_sets_by_muscle": {"chest": 9.0, "triceps": 4.0},
    }
    plan.profile_snapshot = {"plan_duration_weeks": 4, "training_age_months": 12}
    day = WorkoutDay(
        day_number=1,
        title_en="Day 1",
        title_fa="روز ۱",
        estimated_duration_minutes=20,
    )
    day.exercises.append(
        WorkoutPlanExercise(
            exercise_id=exercise.id,
            order_index=1,
            sets=4,
            reps_min=8,
            reps_max=12,
            rest_seconds=90,
            rir=2,
            estimated_minutes=5,
            notes_en=None,
            notes_fa=None,
            exercise_snapshot={
                "primary_muscle": MuscleGroup.CHEST.value,
                "secondary_muscles": [],
                "movement_pattern": MovementPattern.HORIZONTAL_PUSH.value,
                "exercise_type": ExerciseType.COMPOUND.value,
            },
        )
    )
    plan.days.append(day)
    db.flush()
    cycle = start_cycle(
        db,
        user_id=user.id,
        workout_plan_id=plan.id,
        start_date=date(2026, 9, 12),
        timezone_name="UTC",
    )
    cycle.status = WorkoutCycleStatus.COMPLETED
    cycle.completed_at = datetime.now(UTC)
    cycle.completion_feedback = WorkoutCycleFeedback(
        adherence_percent=80,
        measurements={},
    )
    db.flush()

    history = _service(db)._previous_volume_history(user.id)

    assert history is not None
    assert history.previous_weekly_direct_sets_by_muscle[MuscleGroup.CHEST] == 4.0
    assert history.previous_weekly_direct_sets_by_muscle[MuscleGroup.TRICEPS] == 4.0
    assert history.previous_weekly_effective_sets_by_muscle[MuscleGroup.TRICEPS] == 4.0


def test_previous_cycle_volume_history_scales_from_weekly_check_ins(
    db: Session,
) -> None:
    user = _user_with_profile(db)
    plan = _persist_active_plan(db, user)
    plan.aggregate_metrics = {
        "weekly_direct_sets_by_muscle": {"chest": 8},
        "weekly_effective_sets_by_muscle": {"chest": 10.0},
    }
    plan.days.extend(
        [
            WorkoutDay(
                day_number=1,
                title_en="Day 1",
                title_fa="روز ۱",
                estimated_duration_minutes=45,
            ),
            WorkoutDay(
                day_number=2,
                title_en="Day 2",
                title_fa="روز ۲",
                estimated_duration_minutes=45,
            ),
        ]
    )
    db.flush()
    cycle = start_cycle(
        db,
        user_id=user.id,
        workout_plan_id=plan.id,
        start_date=date(2026, 9, 12),
        timezone_name="UTC",
    )
    cycle.status = WorkoutCycleStatus.COMPLETED
    cycle.completed_at = datetime.now(UTC)
    db.add_all(
        [
            WorkoutCycleWeeklyCheckIn(
                user_id=user.id,
                cycle_id=cycle.id,
                week_number=1,
                sessions_completed=1,
                perceived_difficulty=WorkoutCycleWeeklyCheckInDifficulty.APPROPRIATE,
                recovery_rating=WorkoutCycleWeeklyCheckInRecovery.GOOD,
                has_pain_or_limitation=False,
            ),
            WorkoutCycleWeeklyCheckIn(
                user_id=user.id,
                cycle_id=cycle.id,
                week_number=2,
                sessions_completed=0,
                perceived_difficulty=WorkoutCycleWeeklyCheckInDifficulty.HARD,
                recovery_rating=WorkoutCycleWeeklyCheckInRecovery.AVERAGE,
                has_pain_or_limitation=False,
            ),
        ]
    )
    db.flush()

    history = _service(db)._previous_volume_history(user.id)

    assert history is not None
    assert history.completed_session_ratio == 0.25
    assert history.previous_weekly_effective_sets_by_muscle[MuscleGroup.CHEST] == 10.0


def test_catalog_uses_profile_gender_media_and_falls_back_to_other_gender(
    db: Session,
) -> None:
    _user_with_profile(db)
    exercise = _exercise(
        db,
        "gendered-service-push",
        MovementPattern.HORIZONTAL_PUSH,
        MuscleGroup.CHEST,
    )
    exercise.media_assets.extend(
        [
            ExerciseMediaAsset(
                presentation=MediaPresentation.MALE,
                role="video",
                sort_order=0,
                media_path="/media/male.mp4",
                media_type=MediaType.VIDEO,
            ),
            ExerciseMediaAsset(
                presentation=MediaPresentation.FEMALE,
                role="video",
                sort_order=0,
                media_path="/media/female.mp4",
                media_type=MediaType.VIDEO,
            ),
        ]
    )
    db.commit()
    service = _service(db)

    male_candidate = {item.id: item for item in service._load_catalog(Sex.MALE)}[exercise.id]
    assert male_candidate.display_snapshot["media_path"] == "/media/male.mp4"

    male_asset = next(
        asset for asset in exercise.media_assets if asset.presentation is MediaPresentation.MALE
    )
    db.delete(male_asset)
    db.commit()

    fallback_candidate = {item.id: item for item in service._load_catalog(Sex.MALE)}[exercise.id]
    assert fallback_candidate.display_snapshot["media_path"] == "/media/female.mp4"


class _InfluenceResolver:
    def __init__(self, influence: BodyAnalysisInfluence | None) -> None:
        self.influence = influence

    def resolve(self, _user_id):
        return self.influence


def _body_influence(*, result_version_id=None, source="ai_provisional", confidence=0.88):
    return BodyAnalysisInfluence.model_validate(
        {
            "analysis_id": "2cfda8dc-cb60-4adb-9105-1b367ff27b88",
            "result_version_id": result_version_id or "0a537064-afd4-40cc-8534-b86269037c9b",
            "analysis_revision": 1,
            "schema_version": "1.0",
            "source": source,
            "overall_confidence": 0.9,
            "priorities": [
                {
                    "muscle": "chest",
                    "classification": "mild_lag",
                    "confidence": confidence,
                    "severity": 0.5,
                    "emphasis": ["chest"],
                }
            ],
        }
    )


def test_generation_persists_valid_snapshot_for_pending_review(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    service = _service(db)

    grant_package(
        db,
        user.id,
        AccessPackageCode.TRAINING_COACH,
        source=GrantSource.MANUAL,
        starts_at=datetime.now(UTC),
    )
    result = asyncio.run(service.generate(user.id, review_required=True))
    review = db.query(WorkoutPlanReview).filter_by(source_plan_id=result.plan.id).one()

    assert not result.reused
    assert result.plan.status is WorkoutPlanStatus.PENDING_REVIEW
    assert result.plan.activated_at is None
    assert result.plan.engine_version == "program_engine_v1"
    assert result.plan.ruleset_version == "resistance_training_v5"
    assert result.plan.validation_report["errors"] == []
    assert result.plan.exercise_catalog_snapshot["hash"] == result.plan.candidate_set_hash
    assert result.plan.generation_records[0].status is WorkoutGenerationStatus.SUCCEEDED
    assert review.status is WorkoutReviewStatus.PENDING
    assert result.plan.days[0].title_en == (
        "Day 1: Chest + Back + Quadriceps + Hamstrings + Calves"
    )
    assert result.plan.days[0].title_fa == "روز 1: سینه + زیربغل + چهارسر + پشت پا + ساق"


def test_generation_keeps_existing_active_plan_when_new_plan_is_pending_review(
    db: Session,
) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    active_plan = _persist_active_plan(db, user)

    grant_package(
        db,
        user.id,
        AccessPackageCode.TRAINING_COACH,
        source=GrantSource.MANUAL,
        starts_at=datetime.now(UTC),
    )
    result = asyncio.run(_service(db).generate(user.id, review_required=True))

    assert result.plan.status is WorkoutPlanStatus.PENDING_REVIEW
    stored_active = db.get(WorkoutPlan, active_plan.id)
    assert stored_active is not None
    assert stored_active.status is WorkoutPlanStatus.ACTIVE
    assert stored_active.superseded_at is None
    assert (
        db.query(WorkoutPlan)
        .filter(
            WorkoutPlan.user_id == user.id,
            WorkoutPlan.status.in_([WorkoutPlanStatus.ACTIVE, WorkoutPlanStatus.PENDING_REVIEW]),
        )
        .count()
        == 2
    )


def test_generation_reuses_the_current_pending_plan(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    service = _service(db)

    grant_package(
        db,
        user.id,
        AccessPackageCode.TRAINING_COACH,
        source=GrantSource.MANUAL,
        starts_at=datetime.now(UTC),
    )
    first = asyncio.run(service.generate(user.id, review_required=True))
    second = asyncio.run(service.generate(user.id, review_required=True))

    assert second.plan.id == first.plan.id
    assert second.reused
    assert second.plan.status is WorkoutPlanStatus.PENDING_REVIEW
    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 1
    assert db.query(WorkoutPlanReview).filter_by(user_id=user.id).count() == 1


def test_generation_uses_the_deterministic_domain_engine(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)

    result = asyncio.run(_service(db).generate(user.id, review_required=False))

    assert result.plan.status is WorkoutPlanStatus.ACTIVE
    assert result.plan.generation_method == "deterministic_domain"
    assert result.plan.generation_method == "deterministic_domain"


def test_direct_training_generation_is_active_without_a_review(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)

    result = asyncio.run(_service(db).generate(user.id, review_required=False))

    assert result.plan.status is WorkoutPlanStatus.ACTIVE
    assert result.plan.activated_at is not None
    assert db.query(WorkoutPlanReview).filter_by(user_id=user.id).count() == 0


def test_deterministic_generation_persists_exact_profile_weekdays_and_invalidates_cache(
    db: Session,
) -> None:
    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.training_days_per_week = 4
    profile.preferred_weekdays = [1, 2, 4, 5]
    _seed_candidates(db)
    service = _service(db)

    first = asyncio.run(service.generate(user.id))

    assert [day.weekday for day in first.plan.days] == [1, 2, 4, 5]
    assert first.plan.profile_snapshot["preferred_weekdays"] == [1, 2, 4, 5]

    profile.preferred_weekdays = [0, 1, 3, 4]
    db.flush()
    _fill_generation_capacity(db, user.id)
    with pytest.raises(EntitlementQuotaExceededError):
        second = asyncio.run(service.generate(user.id))
    for usage in db.query(EntitlementUsageEvent).filter_by(
        user_id=user.id, entitlement_key=EntitlementCode.TRAINING_PLAN_GENERATE.value
    ):
        usage.occurred_at = datetime.now(UTC) - timedelta(days=8)
    db.commit()
    second = asyncio.run(service.generate(user.id))

    assert not second.reused
    assert second.plan.id != first.plan.id
    assert [day.weekday for day in second.plan.days] == [0, 1, 3, 4]


def test_ai_generation_assigns_exact_profile_weekdays_before_persistence(
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.preferred_weekdays = [1, 4]
    exercises = _seed_candidates(db)
    templates = (
        AiCoachProgramCandidate(
            template=_ai_template("candidate-a", (exercises[0].id, exercises[1].id)),
            score=100,
        ),
        AiCoachProgramCandidate(
            template=_ai_template("candidate-b", (exercises[1].id, exercises[0].id)),
            score=90,
        ),
    )
    monkeypatch.setattr(
        "app.workouts.service.select_ai_coach_candidates",
        lambda **_kwargs: templates,
    )
    provider = _FailingAiCoachProvider(
        AiCoachRecommendation(
            selected_candidate_id="candidate-a",
            program_explanation_fa="برنامه متعادل برای شروع.",
            day_explanations=(),
            model_id="test-model",
            provider_request_id=None,
            input_tokens=None,
            output_tokens=None,
        )
    )

    service = _service(
        db,
        ai_coach_provider=provider,
        generation_method="ai",
        deterministic_fallback_enabled=False,
    )
    result = asyncio.run(service.generate(user.id))

    assert [day.weekday for day in result.plan.days] == [1, 4]
    assert result.plan.profile_snapshot["preferred_weekdays"] == [1, 4]
    active = service.get_active(user.id)
    assert active is not None and not active.is_stale


def test_coach_generation_has_one_review_and_one_quota_event(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    grant_package(
        db,
        user.id,
        AccessPackageCode.TRAINING_COACH,
        source=GrantSource.MANUAL,
        starts_at=datetime.now(UTC),
    )
    service = _service(db)

    first = asyncio.run(service.generate(user.id, review_required=True))
    second = asyncio.run(service.generate(user.id, review_required=True))

    assert first.plan.status is WorkoutPlanStatus.PENDING_REVIEW
    assert second.reused
    assert (
        db.query(EntitlementUsageEvent)
        .filter_by(user_id=user.id, entitlement_key="training.plan.generate")
        .count()
        == 0
    )
    assert db.query(WorkoutPlanReview).filter_by(user_id=user.id).count() == 1
    assert (
        db.query(EntitlementUsageEvent)
        .filter_by(
            user_id=user.id,
            entitlement_key="training.coach_review",
            resource_key=f"workout-plan:{first.plan.id}",
        )
        .count()
        == 1
    )


def test_coach_generation_quota_failure_leaves_no_pending_review_plan(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    grant_package(
        db,
        user.id,
        AccessPackageCode.TRAINING_COACH,
        source=GrantSource.MANUAL,
        starts_at=datetime.now(UTC),
    )
    db.add(
        EntitlementUsageEvent(
            user_id=user.id,
            entitlement_key="training.coach_review",
            resource_key="workout-plan:already-reviewed",
            occurred_at=datetime.now(UTC),
        )
    )
    db.commit()

    with pytest.raises(EntitlementQuotaExceededError):
        asyncio.run(_service(db).generate(user.id, review_required=True))

    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 0
    assert db.query(WorkoutPlanReview).filter_by(user_id=user.id).count() == 0


def test_review_policy_is_part_of_generation_reuse_compatibility(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    service = _service(db)

    base = asyncio.run(service.generate(user.id, review_required=False))
    grant_package(
        db,
        user.id,
        AccessPackageCode.TRAINING_COACH,
        source=GrantSource.MANUAL,
        starts_at=datetime.now(UTC),
    )
    _fill_generation_capacity(db, user.id)
    with pytest.raises(EntitlementQuotaExceededError):
        coached = asyncio.run(service.generate(user.id, review_required=True))
    for usage in db.query(EntitlementUsageEvent).filter_by(
        user_id=user.id, entitlement_key=EntitlementCode.TRAINING_PLAN_GENERATE.value
    ):
        usage.occurred_at = datetime.now(UTC) - timedelta(days=8)
    db.commit()
    coached = asyncio.run(service.generate(user.id, review_required=True))

    assert not coached.reused
    assert coached.plan.id != base.plan.id
    assert coached.plan.status is WorkoutPlanStatus.PENDING_REVIEW


def test_internal_generation_never_calls_ai_provider(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    provider = _FailingAiCoachProvider(TimeoutError("must not be called"))

    result = asyncio.run(
        _service(
            db,
            ai_coach_provider=provider,
            generation_method="deterministic_domain",
        ).generate(user.id)
    )

    assert result.plan.generation_method == "deterministic_domain"
    assert provider.calls == 0


def test_ai_provider_unavailable_falls_back_to_one_deterministic_reviewable_plan(
    db: Session,
) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    grant_package(
        db,
        user.id,
        AccessPackageCode.TRAINING_COACH,
        source=GrantSource.MANUAL,
        starts_at=datetime.now(UTC),
    )

    result = asyncio.run(
        _service(
            db,
            generation_method="ai",
            deterministic_fallback_enabled=True,
        ).generate(user.id, review_required=True)
    )

    assert result.plan.status is WorkoutPlanStatus.PENDING_REVIEW
    assert result.plan.generation_method == "deterministic_domain"
    assert "AI_REASONING_FALLBACK" in result.plan.warnings
    assert result.plan.decision_trace[-1] == {
        "stage": "ai_reasoning",
        "status": "fallback",
        "reason_code": "AI_PROVIDER_UNAVAILABLE",
        "source": "deterministic_domain",
        "ai_output_persisted": False,
    }
    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 1
    assert db.query(WorkoutPlanReview).filter_by(user_id=user.id).count() == 1
    generation = db.query(WorkoutPlanGeneration).filter_by(user_id=user.id).one()
    assert generation.status is WorkoutGenerationStatus.SUCCEEDED
    assert generation.provider == "fitician_domain"
    assert generation.workout_plan_id == result.plan.id


@pytest.mark.parametrize("reason", ["AGENT_NETWORK_UNAVAILABLE", "UNAUTHORIZED", "INVALID_OUTPUT"])
def test_deterministic_fallback_network_notice_is_transient_and_specific(
    db: Session, reason: str
) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    service = _service(db, generation_method="ai")
    result = asyncio.run(service._generate_deterministic(user.id, fallback_reason_code=reason))
    assert result.plan.generation_method == "deterministic_domain"
    expected = "agent_network_unavailable" if reason == "AGENT_NETWORK_UNAVAILABLE" else None
    assert result.notice_code == expected
    assert "agent_network_unavailable" not in result.plan.warnings


def test_ai_generation_reuses_the_current_pending_plan(
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = _user_with_profile(db)
    exercises = _seed_candidates(db)
    templates = (
        AiCoachProgramCandidate(
            template=_ai_template("candidate-a", (exercises[0].id, exercises[1].id)),
            score=100,
        ),
        AiCoachProgramCandidate(
            template=_ai_template("candidate-b", (exercises[1].id, exercises[0].id)),
            score=90,
        ),
    )
    monkeypatch.setattr(
        "app.workouts.service.select_ai_coach_candidates",
        lambda **_kwargs: templates,
    )
    provider = _FailingAiCoachProvider(
        AiCoachRecommendation(
            selected_candidate_id="candidate-a",
            program_explanation_fa="برنامه متعادل برای شروع.",
            day_explanations=(),
            model_id="test-model",
            provider_request_id=None,
            input_tokens=None,
            output_tokens=None,
        )
    )
    service = _service(
        db,
        ai_coach_provider=provider,
        generation_method="ai",
        deterministic_fallback_enabled=False,
    )
    grant_package(
        db,
        user.id,
        AccessPackageCode.TRAINING_COACH,
        source=GrantSource.MANUAL,
        starts_at=datetime.now(UTC),
    )

    first = asyncio.run(service.generate(user.id, review_required=True))
    second = asyncio.run(service.generate(user.id, review_required=True))

    assert first.plan.status is WorkoutPlanStatus.PENDING_REVIEW
    assert second.plan.id == first.plan.id
    assert second.reused
    assert provider.calls == 1
    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 1
    assert db.query(WorkoutPlanReview).filter_by(user_id=user.id).count() == 1

    assert (
        db.query(EntitlementUsageEvent)
        .filter_by(user_id=user.id, entitlement_key=EntitlementCode.TRAINING_PLAN_GENERATE.value)
        .count()
        == 0
    )
    _fill_generation_capacity(db, user.id)
    first.plan.generation_signature = "c" * 64
    db.commit()
    with pytest.raises(EntitlementQuotaExceededError) as error:
        asyncio.run(service.generate(user.id, review_required=True))
    assert error.value.entitlement is EntitlementCode.TRAINING_PLAN_GENERATE
    assert provider.calls == 1


@pytest.mark.parametrize(
    ("failure", "expected_reason_code"),
    [
        (
            WorkoutProviderError(ProviderErrorCode.TIMEOUT, "AI timed out"),
            "TIMEOUT",
        ),
        (
            WorkoutProviderError(ProviderErrorCode.PROVIDER_UNAVAILABLE, "AI unavailable"),
            "PROVIDER_UNAVAILABLE",
        ),
        (
            WorkoutProviderError(ProviderErrorCode.INVALID_OUTPUT, "AI schema was invalid"),
            "INVALID_OUTPUT",
        ),
        (object(), "AI_OUTPUT_INVALID"),
        (
            AiCoachRecommendation(
                selected_candidate_id="not-supplied",
                program_explanation_fa="نامعتبر",
                day_explanations=(),
                model_id="test-model",
                provider_request_id=None,
                input_tokens=None,
                output_tokens=None,
            ),
            "AI_OUTPUT_INVALID",
        ),
    ],
)
def test_ai_failure_keeps_deterministic_plan_and_does_not_duplicate_records(
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
    failure: BaseException | object,
    expected_reason_code: str,
) -> None:
    user = _user_with_profile(db)
    exercises = _seed_candidates(db)
    templates = (
        AiCoachProgramCandidate(
            template=_ai_template("candidate-a", (exercises[0].id, exercises[1].id)),
            score=100,
        ),
        AiCoachProgramCandidate(
            template=_ai_template("candidate-b", (exercises[1].id, exercises[0].id)),
            score=90,
        ),
    )
    monkeypatch.setattr(
        "app.workouts.service.select_ai_coach_candidates",
        lambda **_kwargs: templates,
    )
    provider = _FailingAiCoachProvider(failure)
    grant_package(
        db,
        user.id,
        AccessPackageCode.TRAINING_COACH,
        source=GrantSource.MANUAL,
        starts_at=datetime.now(UTC),
    )

    result = asyncio.run(
        _service(
            db,
            ai_coach_provider=provider,
            generation_method="ai",
            deterministic_fallback_enabled=True,
        ).generate(user.id, review_required=True)
    )

    assert provider.calls == 1
    assert result.plan.generation_method == "deterministic_domain"
    assert result.plan.status is WorkoutPlanStatus.PENDING_REVIEW
    assert result.plan.decision_trace[-1]["reason_code"] == expected_reason_code
    assert result.plan.decision_trace[-1]["ai_output_persisted"] is False
    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 1
    assert db.query(WorkoutPlanReview).filter_by(user_id=user.id).count() == 1
    assert db.query(WorkoutPlanGeneration).filter_by(user_id=user.id).count() == 1


def test_validation_failure_is_recorded_before_any_plan_is_persisted(
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    monkeypatch.setattr(
        "app.workouts.service.generate_program",
        lambda *_args, **_kwargs: ProgramGenerationResult(
            program=None,
            error_code=GenerationErrorCode.PROGRAM_VALIDATION_FAILED,
            errors=("TEST_VALIDATION_ERROR",),
        ),
    )

    with pytest.raises(WorkoutGenerationFailedError):
        asyncio.run(_service(db).generate(user.id))

    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 0
    generation = db.query(WorkoutPlanGeneration).filter_by(user_id=user.id).one()
    assert generation.status is WorkoutGenerationStatus.FAILED
    assert generation.error_code == GenerationErrorCode.PROGRAM_VALIDATION_FAILED.value
    assert generation.validation_diagnostics == [
        {
            "model_id": "program_engine_v1",
            "phase": "initial",
            "problems": [
                {
                    "code": "TEST_VALIDATION_ERROR",
                    "message": "Deterministic program validation rejected this generation.",
                }
            ],
        }
    ]


def test_safety_red_flag_returns_professional_review_without_plan(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)

    with pytest.raises(ProgramGenerationRejectedError) as error:
        asyncio.run(
            _service(db).generate(
                user.id,
                ProgramGenerationOverrides(current_pain_or_red_flags=(RedFlag.CHEST_PAIN,)),
            )
        )

    assert error.value.error_code == "PROGRAM_REJECTED_SAFETY_STATUS"
    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 0


def test_missing_safe_pattern_does_not_persist_partial_plan(db: Session) -> None:
    user = _user_with_profile(db)
    exercises = _seed_candidates(db)
    exercises[1].needs_review = True
    db.flush()

    with pytest.raises(WorkoutConstructionUnsatisfiedError) as error:
        asyncio.run(_service(db).generate(user.id))

    assert error.value.error_code == "UNSATISFIED_CONSTRAINT"
    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 0
    generation = db.query(WorkoutPlanGeneration).filter_by(user_id=user.id).one()
    assert generation.error_code == "UNSATISFIED_CONSTRAINT"
    assert generation.safe_error_message == (
        "No safe workout layout satisfies all required session constraints."
    )
    assert generation.validation_diagnostics is not None
    assert {
        problem["message"]
        for diagnostic in generation.validation_diagnostics
        for problem in diagnostic["problems"]
    } == {"Safe program construction exhausted all ranked split alternatives."}


def test_historical_response_uses_saved_exercise_snapshot_after_catalog_edit(
    db: Session,
) -> None:
    user = _user_with_profile(db)
    exercises = _seed_candidates(db)
    result = asyncio.run(_service(db).generate(user.id))
    saved_name = result.plan.days[0].exercises[0].exercise_snapshot["display_snapshot"]["name_en"]
    exercises[0].name_en = "catalog name changed later"
    db.commit()
    stored = get_plan_for_user(db, plan_id=result.plan.id, user_id=user.id)
    assert stored is not None

    response = to_plan_response(stored)

    assert response.days[0].exercises[0].exercise.name_en == saved_name


def test_request_time_seed_and_priority_are_persisted(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)

    result = asyncio.run(
        _service(db).generate(
            user.id,
            ProgramGenerationOverrides(
                seed_optional=7,
                priority_muscles=frozenset({MuscleGroup.BACK}),
            ),
        )
    )

    assert result.plan.seed == 7
    assert result.plan.days[0].exercises[0].exercise_snapshot["primary_muscle"] == "back"
    assert "PRIORITY_MUSCLE_PLACED_FIRST" in result.plan.days[0].exercises[0].reason_codes


def test_failed_replacement_preserves_previous_active_plan(
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    active_plan = _persist_active_plan(db, user)
    original_superseded_at = active_plan.superseded_at
    monkeypatch.setattr(
        "app.workouts.service.generate_program",
        lambda *_args, **_kwargs: ProgramGenerationResult(
            program=None,
            error_code=GenerationErrorCode.PROGRAM_VALIDATION_FAILED,
            errors=("TEST_VALIDATION_ERROR",),
        ),
    )

    with pytest.raises(WorkoutGenerationFailedError):
        asyncio.run(_service(db).generate(user.id))

    generation = db.query(WorkoutPlanGeneration).filter_by(user_id=user.id).one()
    assert generation.status is WorkoutGenerationStatus.FAILED
    assert generation.error_code == "PROGRAM_VALIDATION_FAILED"
    assert (
        db.query(EntitlementUsageEvent)
        .filter_by(user_id=user.id, entitlement_key=EntitlementCode.TRAINING_PLAN_GENERATE.value)
        .count()
        == 0
    )
    stored = db.get(WorkoutPlan, active_plan.id)
    assert stored is not None
    assert stored.status is WorkoutPlanStatus.ACTIVE
    assert stored.superseded_at == original_superseded_at
    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 1


def test_generation_in_progress_rejects_second_request(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    create_generation(
        db,
        user_id=user.id,
        provider="fitician_domain",
        model_id="program_engine_v1",
        candidate_count=3,
    )
    db.commit()

    with pytest.raises(GenerationInProgressError):
        asyncio.run(_service(db).generate(user.id))

    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 0


def test_fresh_generation_remains_in_progress(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    generation = create_generation(
        db,
        user_id=user.id,
        provider="fitician_domain",
        model_id="program_engine_v1",
        candidate_count=3,
    )
    generation.created_at = datetime.now(UTC) - timedelta(minutes=1)
    db.commit()

    with pytest.raises(GenerationInProgressError):
        asyncio.run(_service(db).generate(user.id))

    db.refresh(generation)
    assert generation.status is WorkoutGenerationStatus.GENERATING


def test_stale_generation_is_failed_and_replaced(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    stale = create_generation(
        db,
        user_id=user.id,
        provider="fitician_domain",
        model_id="program_engine_v1",
        candidate_count=3,
    )
    stale.created_at = datetime.now(UTC) - timedelta(seconds=901)
    db.commit()

    result = asyncio.run(_service(db).generate(user.id))

    db.refresh(stale)
    assert stale.status is WorkoutGenerationStatus.FAILED
    assert stale.completed_at is not None
    assert stale.error_code == "STALE_GENERATION_RECOVERED"
    assert result.plan.status is WorkoutPlanStatus.ACTIVE
    assert db.query(WorkoutPlanGeneration).filter_by(user_id=user.id).count() == 2


def test_stale_recovery_leaves_at_most_one_running_generation(db: Session) -> None:
    user = _user_with_profile(db)
    stale = create_generation(
        db,
        user_id=user.id,
        provider="fitician_domain",
        model_id="program_engine_v1",
        candidate_count=3,
    )
    stale.created_at = datetime.now(UTC) - timedelta(seconds=901)
    db.commit()

    replacement = _service(db)._start_generation(user.id, candidate_count=3)

    assert replacement.id != stale.id
    assert (
        db.query(WorkoutPlanGeneration)
        .filter_by(
            user_id=user.id,
            status=WorkoutGenerationStatus.GENERATING,
        )
        .count()
        <= 1
    )


def test_expired_plan_is_replaced_with_structured_difference(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    first = _persist_active_plan(
        db,
        user,
        activated_at=datetime.now(UTC) - timedelta(days=29),
    )

    replacement = asyncio.run(_service(db).generate(user.id))

    assert not replacement.reused
    assert replacement.plan.status is WorkoutPlanStatus.ACTIVE
    assert replacement.plan.activated_at is not None
    assert replacement.plan.previous_program_id == first.id
    assert replacement.plan.difference_summary["previous_program_id"] == str(first.id)
    stored_first = db.get(WorkoutPlan, first.id)
    assert stored_first is not None
    assert stored_first.status is WorkoutPlanStatus.SUPERSEDED
    assert stored_first.superseded_at is not None


def test_active_plan_is_stale_when_profile_changes(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    first = asyncio.run(_service(db).generate(user.id))
    first.plan.status = WorkoutPlanStatus.ACTIVE
    first.plan.activated_at = datetime.now(UTC)
    db.commit()
    profile = db.get(UserProfile, user.id)
    assert profile is not None
    profile.fitness_goal = FitnessGoal.IMPROVE_FITNESS
    db.commit()

    active = _service(db).get_active(user.id)

    assert active is not None
    assert active.is_stale


def test_generation_cooldown_prevents_another_generation(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    asyncio.run(_service(db, cooldown_seconds=300).generate(user.id))
    profile = db.get(UserProfile, user.id)
    assert profile is not None
    profile.fitness_goal = FitnessGoal.IMPROVE_FITNESS
    db.commit()

    with pytest.raises(GenerationCooldownError) as error:
        asyncio.run(_service(db, cooldown_seconds=300).generate(user.id))

    assert 1 <= error.value.retry_after_seconds <= 300


def test_plan_persists_provisional_body_analysis_provenance(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    resolver = _InfluenceResolver(_body_influence())

    result = asyncio.run(_service(db, body_analysis_resolver=resolver).generate(user.id))

    assert result.plan.body_analysis_provenance["source"] == "ai_provisional"
    assert result.plan.body_analysis_provenance["provisional"] is True
    assert any(item["stage"] == "body_analysis_influence" for item in result.plan.decision_trace)


def test_specialist_correction_changes_signature_and_marks_active_plan_stale(
    db: Session,
) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    resolver = _InfluenceResolver(_body_influence())
    service = _service(db, body_analysis_resolver=resolver)
    first = asyncio.run(service.generate(user.id))
    first.plan.status = WorkoutPlanStatus.ACTIVE
    first.plan.activated_at = datetime.now(UTC)
    db.commit()

    resolver.influence = _body_influence(
        result_version_id="2e9dd8b5-a70c-493e-b7b0-9832f9999c87",
        source="fully_reviewed",
    )

    active = service.get_active(user.id)
    _fill_generation_capacity(db, user.id)
    with pytest.raises(EntitlementQuotaExceededError):
        replacement = asyncio.run(service.generate(user.id))
    for usage in db.query(EntitlementUsageEvent).filter_by(
        user_id=user.id, entitlement_key=EntitlementCode.TRAINING_PLAN_GENERATE.value
    ):
        usage.occurred_at = datetime.now(UTC) - timedelta(days=8)
    db.commit()
    replacement = asyncio.run(service.generate(user.id))

    assert active is not None and active.is_stale
    assert replacement.plan.id != first.plan.id
    assert replacement.plan.status is WorkoutPlanStatus.ACTIVE
    assert replacement.plan.body_analysis_provenance["source"] == "fully_reviewed"


def test_low_confidence_analysis_reuses_same_plan_signature(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    resolver = _InfluenceResolver(None)
    service = _service(db, body_analysis_resolver=resolver)
    first = asyncio.run(service.generate(user.id))
    first.plan.status = WorkoutPlanStatus.ACTIVE
    first.plan.activated_at = datetime.now(UTC)
    db.commit()

    resolver.influence = _body_influence(confidence=0.4)
    second = asyncio.run(service.generate(user.id))

    assert second.reused
    assert second.plan.id == first.plan.id
    assert second.plan.body_analysis_provenance == {}


def test_failed_body_analysis_does_not_block_normal_plan_generation(db: Session) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    photo_session = BodyPhotoSession(
        user_id=user.id,
        purpose=BodyPhotoPurpose.PROGRESS_CHECK,
        state=BodyPhotoSessionState.FAILED,
    )
    db.add(photo_session)
    db.flush()
    db.add(
        BodyAnalysis(
            session_id=photo_session.id,
            revision=1,
            provider="openrouter",
            model_id="vision",
            prompt_version="body-v1",
            schema_version="1.0",
            status=BodyAnalysisStatus.FAILED,
            error_code="provider_unavailable",
            error_message="safe message",
        )
    )
    db.commit()

    result = asyncio.run(_service(db).generate(user.id))

    assert result.plan.status is WorkoutPlanStatus.ACTIVE
    assert result.plan.body_analysis_provenance == {}


def test_first_month_legacy_bodyweight_uses_fixed_template_without_engine(
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = _user_with_profile(db, pure_bodyweight=True)
    profile = get_profile(db, user.id).profile
    profile.experience_level = ExperienceLevel.FIRST_MONTH
    profile.training_days_per_week = 2
    _seed_bodyweight_template_catalog(db)

    def fail_if_called(*args: object, **kwargs: object) -> object:
        raise AssertionError("generate_program must not be called")

    monkeypatch.setattr(workout_service_module, "generate_program", fail_if_called)

    result = asyncio.run(_service(db).generate(user.id))

    assert result.plan.engine_version == "bodyweight_template_v1"
    assert result.plan.model_id == "bw-first-month-2d-v1"
    assert result.plan.aggregate_metrics["template_slug"] == "bw-first-month-2d-v1"


def test_bodyweight_generation_reuses_the_current_pending_plan(db: Session) -> None:
    user = _user_with_profile(db, pure_bodyweight=True)
    profile = get_profile(db, user.id).profile
    profile.experience_level = ExperienceLevel.FIRST_MONTH
    _seed_bodyweight_template_catalog(db)
    service = _service(db)
    grant_package(
        db,
        user.id,
        AccessPackageCode.TRAINING_COACH,
        source=GrantSource.MANUAL,
        starts_at=datetime.now(UTC),
    )

    first = asyncio.run(service.generate(user.id, review_required=True))
    second = asyncio.run(service.generate(user.id, review_required=True))

    assert second.plan.id == first.plan.id
    assert second.reused
    assert second.plan.status is WorkoutPlanStatus.PENDING_REVIEW
    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 1
    assert db.query(WorkoutPlanReview).filter_by(user_id=user.id).count() == 1


def test_bodyweight_route_uses_effective_day_override(db: Session) -> None:
    user = _user_with_profile(db, pure_bodyweight=True)
    profile = get_profile(db, user.id).profile
    profile.experience_level = ExperienceLevel.FIRST_MONTH
    _seed_bodyweight_template_catalog(db)

    result = asyncio.run(
        _service(db).generate(
            user.id,
            ProgramGenerationOverrides(available_training_days=3),
        )
    )

    assert result.plan.model_id == "bw-first-month-3d-v1"
    assert len(result.plan.days) == 3


def test_beginner_bodyweight_three_days_uses_exact_fixed_pull_variants(db: Session) -> None:
    user = _user_with_profile(db, pure_bodyweight=True)
    profile = get_profile(db, user.id).profile
    profile.training_days_per_week = 3
    profile.available_equipment = [
        Equipment.BODYWEIGHT.value,
        Equipment.PULL_UP_BAR.value,
    ]
    _seed_bodyweight_template_catalog(db)

    result = asyncio.run(_service(db).generate(user.id))

    assert result.plan.model_id == "bw-beginner-3d-v1"
    slugs = {exercise.exercise.slug for day in result.plan.days for exercise in day.exercises}
    assert {
        "fedb-0651-shoulder-width-pull-up",
        "fedb-2987-close-grip-chin-up",
        "fedb-2327-reverse-grip-pull-up",
    } <= slugs


@pytest.mark.parametrize(
    "extra_equipment",
    [Equipment.DUMBBELL, Equipment.RESISTANCE_BAND],
)
def test_bodyweight_with_extra_equipment_uses_normal_engine(
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
    extra_equipment: Equipment,
) -> None:
    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.available_equipment = [Equipment.BODYWEIGHT.value, extra_equipment.value]
    _seed_candidates(db)
    called = False
    original = workout_service_module.generate_program

    @wraps(original)
    def spy(*args: object, **kwargs: object) -> object:
        nonlocal called
        called = True
        return original(*args, **kwargs)

    monkeypatch.setattr(workout_service_module, "generate_program", spy)

    result = asyncio.run(_service(db).generate(user.id))

    assert called
    assert result.plan.engine_version == "program_engine_v1"


def test_gym_bodyweight_uses_normal_engine(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.training_location = TrainingLocation.GYM
    profile.home_training_setup = None
    profile.available_equipment = None
    _seed_candidates(db)
    called = False
    original = workout_service_module.generate_program

    @wraps(original)
    def spy(*args: object, **kwargs: object) -> object:
        nonlocal called
        called = True
        return original(*args, **kwargs)

    monkeypatch.setattr(workout_service_module, "generate_program", spy)

    result = asyncio.run(_service(db).generate(user.id))

    assert called
    assert result.plan.engine_version == "program_engine_v1"


def test_intermediate_pure_bodyweight_is_rejected_before_normal_engine(
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = _user_with_profile(db, pure_bodyweight=True)
    profile = get_profile(db, user.id).profile
    profile.experience_level = ExperienceLevel.INTERMEDIATE

    def fail_if_called(*args: object, **kwargs: object) -> object:
        raise AssertionError("generate_program must not be called")

    monkeypatch.setattr(workout_service_module, "generate_program", fail_if_called)

    with pytest.raises(ProgramGenerationRejectedError) as error:
        asyncio.run(_service(db).generate(user.id))

    assert error.value.error_code == "BODYWEIGHT_ONLY_LEVEL_NOT_SUPPORTED"


def test_pure_bodyweight_unsupported_days_are_rejected_before_normal_engine(
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = _user_with_profile(db, pure_bodyweight=True)
    profile = get_profile(db, user.id).profile
    profile.experience_level = ExperienceLevel.FIRST_MONTH
    profile.training_days_per_week = 5

    def fail_if_called(*args: object, **kwargs: object) -> object:
        raise AssertionError("generate_program must not be called")

    monkeypatch.setattr(workout_service_module, "generate_program", fail_if_called)

    with pytest.raises(ProgramGenerationRejectedError) as error:
        asyncio.run(_service(db).generate(user.id))

    assert error.value.error_code == "BODYWEIGHT_TEMPLATE_DAYS_NOT_SUPPORTED"


def test_explicit_bodyweight_without_pull_up_bar_is_normalized(db: Session) -> None:
    user = _user_with_profile(db)
    profile = get_profile(db, user.id).profile
    profile.available_equipment = [Equipment.BODYWEIGHT.value]

    request = _service(db)._to_program_request(get_profile(db, user.id), None)

    assert request.available_equipment == frozenset({Equipment.BODYWEIGHT, Equipment.PULL_UP_BAR})


def test_bodyweight_route_precedes_ai_provider(db: Session) -> None:
    user = _user_with_profile(db, pure_bodyweight=True)
    _seed_bodyweight_template_catalog(db)
    provider = _FailingAiCoachProvider(AssertionError("AI must not be called"))

    result = asyncio.run(
        _service(db, ai_coach_provider=provider, generation_method="ai").generate(user.id)
    )

    assert provider.calls == 0
    assert result.plan.model_id == "bw-beginner-2d-v1"


def test_bodyweight_caution_rejection_does_not_substitute_or_use_normal_engine(
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = _user_with_profile(db, pure_bodyweight=True)
    profile = get_profile(db, user.id).profile
    profile.training_caution_items.append(UserProfileTrainingCaution(caution=TrainingCaution.WRIST))
    _seed_bodyweight_template_catalog(db)

    def fail_if_called(*args: object, **kwargs: object) -> object:
        raise AssertionError("generate_program must not be called")

    monkeypatch.setattr(workout_service_module, "generate_program", fail_if_called)

    with pytest.raises(ProgramGenerationRejectedError) as error:
        asyncio.run(_service(db).generate(user.id))

    assert error.value.error_code == "BODYWEIGHT_TEMPLATE_EXERCISE_UNAVAILABLE"
    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 0


@pytest.mark.parametrize(
    ("experience_level", "training_days", "expected_slug"),
    [
        (ExperienceLevel.FIRST_MONTH, 2, "bw-first-month-2d-v1"),
        (ExperienceLevel.FIRST_MONTH, 3, "bw-first-month-3d-v1"),
        (ExperienceLevel.FIRST_MONTH, 4, "bw-first-month-4d-v1"),
        (ExperienceLevel.BEGINNER, 2, "bw-beginner-2d-v1"),
        (ExperienceLevel.BEGINNER, 3, "bw-beginner-3d-v1"),
        (ExperienceLevel.BEGINNER, 4, "bw-beginner-4d-v1"),
    ],
)
def test_all_six_supported_bodyweight_combinations_use_fixed_route_without_engine(
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
    experience_level: ExperienceLevel,
    training_days: int,
    expected_slug: str,
) -> None:
    user = _user_with_profile(db, pure_bodyweight=True)
    profile = get_profile(db, user.id).profile
    profile.experience_level = experience_level
    profile.training_days_per_week = training_days
    profile.training_age_months = 0 if experience_level is ExperienceLevel.FIRST_MONTH else 3
    _seed_bodyweight_template_catalog(db)

    def fail_if_called(*args: object, **kwargs: object) -> object:
        raise AssertionError("generate_program must not be called")

    monkeypatch.setattr(workout_service_module, "generate_program", fail_if_called)

    result = asyncio.run(_service(db).generate(user.id))

    assert result.plan.engine_version == "bodyweight_template_v1"
    assert result.plan.model_id == expected_slug
    assert result.plan.aggregate_metrics["template_slug"] == expected_slug
    assert len(result.plan.days) == training_days


@pytest.mark.parametrize("pure_bodyweight", [False, True])
def test_weekly_generation_consumes_only_new_plan_and_resets(db: Session, pure_bodyweight) -> None:
    user = _user_with_profile(db, pure_bodyweight=pure_bodyweight)
    grant_package(db, user.id, AccessPackageCode.TRAINING)
    (_seed_bodyweight_template_catalog if pure_bodyweight else _seed_candidates)(db)
    service = _service(db)
    first = asyncio.run(service.generate(user.id))
    assert not first.reused
    assert asyncio.run(service.generate(user.id)).reused
    events = (
        db.query(EntitlementUsageEvent)
        .filter_by(user_id=user.id, entitlement_key=EntitlementCode.TRAINING_PLAN_GENERATE.value)
        .all()
    )
    assert len(events) == 1
    assert events[0].resource_key == f"workout-plan:{first.plan.id}"
    first.plan.generation_signature = "c" * 64
    db.commit()
    _fill_generation_capacity(db, user.id)
    with pytest.raises(EntitlementQuotaExceededError) as error:
        asyncio.run(service.generate(user.id))
    assert error.value.entitlement is EntitlementCode.TRAINING_PLAN_GENERATE
    events[0].occurred_at = datetime.now(UTC) - timedelta(days=7, seconds=1)
    db.commit()
    second = asyncio.run(service.generate(user.id))
    assert not second.reused
    assert second.plan.id != first.plan.id


@pytest.mark.parametrize("pure_bodyweight", [False, True])
def test_admin_can_generate_repeated_coach_plans(db: Session, pure_bodyweight) -> None:
    user = _user_with_profile(db, pure_bodyweight=pure_bodyweight)
    user.is_admin = True
    grant_package(db, user.id, AccessPackageCode.TRAINING_COACH)
    (_seed_bodyweight_template_catalog if pure_bodyweight else _seed_candidates)(db)
    service = _service(db)
    first = asyncio.run(service.generate(user.id, review_required=True))
    first.plan.generation_signature = "c" * 64
    db.commit()
    second = asyncio.run(service.generate(user.id, review_required=True))
    assert not second.reused
    assert second.plan.id != first.plan.id
    assert second.plan.status is WorkoutPlanStatus.PENDING_REVIEW
    assert db.query(WorkoutPlanReview).count() == 2
    assert db.query(EntitlementUsageEvent).count() == 0


def test_final_workout_quota_check_rolls_back_plan_with_correct_error(db, monkeypatch) -> None:
    user = _user_with_profile(db)
    _seed_candidates(db)
    service = _service(db)
    persist = service._persist_generated_plan

    def competing_success(plan, generation, *, review_required, preview):
        _fill_generation_capacity(db, user.id)
        return persist(plan, generation, review_required=review_required, preview=preview)

    monkeypatch.setattr(service, "_persist_generated_plan", competing_success)
    with pytest.raises(EntitlementQuotaExceededError) as error:
        asyncio.run(service.generate(user.id))
    assert error.value.entitlement is EntitlementCode.TRAINING_PLAN_GENERATE
    assert db.query(WorkoutPlan).count() == 0
    generation = db.query(WorkoutPlanGeneration).one()
    assert generation.status is WorkoutGenerationStatus.FAILED
    assert generation.error_code == "ENTITLEMENT_QUOTA_EXCEEDED"


def _fill_generation_capacity(db: Session, user_id) -> None:
    from app.entitlements.service import consume_quota, quota_status

    state = quota_status(db, user_id, EntitlementCode.TRAINING_PLAN_GENERATE)
    assert state is not None
    for index in range(state.remaining):
        consume_quota(db, user_id, EntitlementCode.TRAINING_PLAN_GENERATE, f"other-success:{index}")
    db.commit()


def test_three_distinct_successful_workout_generations_charge_once_each(db: Session) -> None:
    user = _user_with_profile(db)
    grant_package(db, user.id, AccessPackageCode.TRAINING)
    profile = get_profile(db, user.id).profile
    profile.training_days_per_week = 4
    _seed_candidates(db)
    service = _service(db)
    identifiers = set()
    for weekdays in ([0, 1, 3, 5], [0, 2, 4, 6], [1, 2, 4, 5]):
        profile.preferred_weekdays = weekdays
        db.flush()
        result = asyncio.run(service.generate(user.id))
        assert not result.reused and result.plan.status is WorkoutPlanStatus.ACTIVE
        identifiers.add(result.plan.id)
        assert asyncio.run(service.generate(user.id)).reused
    assert len(identifiers) == 3
    assert (
        db.query(EntitlementUsageEvent)
        .filter_by(user_id=user.id, entitlement_key=EntitlementCode.TRAINING_PLAN_GENERATE.value)
        .count()
        == 3
    )
    profile.preferred_weekdays = [0, 1, 4, 6]
    db.flush()
    with pytest.raises(EntitlementQuotaExceededError):
        asyncio.run(service.generate(user.id))
    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 3


def test_delayed_identical_workout_rechecks_reuse_under_member_lock(db, monkeypatch):
    import app.workouts.service as module

    user = _user_with_profile(db)
    grant_package(db, user.id, AccessPackageCode.TRAINING)
    _seed_candidates(db)
    service = _service(db)
    first = asyncio.run(service.generate(user.id))
    lookup = module.get_current_foreground_plan
    calls = 0

    def stale_initial_read(session, user_id):
        nonlocal calls
        calls += 1
        return None if calls == 1 else lookup(session, user_id)

    monkeypatch.setattr(module, "get_current_foreground_plan", stale_initial_read)
    second = asyncio.run(service.generate(user.id))
    assert second.reused and second.plan.id == first.plan.id
    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 1
    assert (
        db.query(EntitlementUsageEvent)
        .filter_by(user_id=user.id, entitlement_key=EntitlementCode.TRAINING_PLAN_GENERATE.value)
        .count()
        == 1
    )


def test_workout_request_key_returns_committed_outcome_and_rejects_changed_inputs(db):
    from fastapi import HTTPException

    user = _user_with_profile(db)
    grant_package(db, user.id, AccessPackageCode.TRAINING)
    profile = get_profile(db, user.id).profile
    profile.training_days_per_week = 4
    profile.preferred_weekdays = [0, 1, 3, 5]
    _seed_candidates(db)
    service = _service(db)
    key = "stable-request-after-client-timeout"
    first = asyncio.run(service.generate(user.id, idempotency_key=key))
    retry = asyncio.run(service.generate(user.id, idempotency_key=key))
    assert retry.reused and retry.plan.id == first.plan.id
    profile.preferred_weekdays = [0, 2, 4, 6]
    db.flush()
    with pytest.raises(HTTPException) as error:
        asyncio.run(service.generate(user.id, idempotency_key=key))
    assert error.value.status_code == 409
    assert db.query(WorkoutPlan).filter_by(user_id=user.id).count() == 1
    assert (
        db.query(EntitlementUsageEvent)
        .filter_by(user_id=user.id, entitlement_key=EntitlementCode.TRAINING_PLAN_GENERATE.value)
        .count()
        == 1
    )
    assert key not in str(db.query(WorkoutPlanGeneration).one().request_key_hash)


def test_same_request_key_committed_after_initial_read_rejects_different_inputs(db, monkeypatch):
    from fastapi import HTTPException

    user = _user_with_profile(db)
    grant_package(db, user.id, AccessPackageCode.TRAINING)
    profile = get_profile(db, user.id).profile
    profile.training_days_per_week = 4
    profile.preferred_weekdays = [0, 1, 3, 5]
    _seed_candidates(db)
    service = _service(db)
    key = "concurrent-request-key-different-inputs"
    first = asyncio.run(service.generate(user.id, idempotency_key=key))
    profile.preferred_weekdays = [0, 2, 4, 6]
    db.flush()
    scalar = db.scalar
    stale = True

    def stale_initial_key_read(statement, *args, **kwargs):
        nonlocal stale
        sql = str(statement)
        if (
            stale
            and "SELECT workout_plan_generations.workout_plan_id" in sql
            and "request_key_hash" in sql
        ):
            stale = False
            return None
        return scalar(statement, *args, **kwargs)

    monkeypatch.setattr(db, "scalar", stale_initial_key_read)
    with pytest.raises(HTTPException) as error:
        asyncio.run(service.generate(user.id, idempotency_key=key))
    assert error.value.status_code == 409
    assert error.value.detail["code"] == "GENERATION_REQUEST_OUTCOME_INELIGIBLE"
    assert db.query(WorkoutPlan).filter_by(user_id=user.id).one().id == first.plan.id
    assert (
        db.query(EntitlementUsageEvent)
        .filter_by(user_id=user.id, entitlement_key=EntitlementCode.TRAINING_PLAN_GENERATE.value)
        .count()
        == 1
    )
    assert (
        db.query(WorkoutPlanGeneration)
        .filter_by(user_id=user.id, status=WorkoutGenerationStatus.GENERATING)
        .count()
        == 0
    )
