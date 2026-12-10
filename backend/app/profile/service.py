from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, selectinload

from app.nutrition.enums import SafetyOutcome
from app.nutrition.models import NutritionProfile, NutritionSafetyDecision
from app.observability.tracing import traced
from app.profile.enums import (
    HomeTrainingSetup,
    ProductMode,
    ProfileCompletionState,
    TrainingLocation,
)
from app.profile.exceptions import (
    AgeNotSupportedError,
    AgeOutOfRangeError,
    InvalidProfilePreferencesError,
    InvalidWorkoutSetupError,
    ProfileAlreadyExistsError,
    ProfileCycleNotFoundError,
    ProfileInvariantError,
    ProfileNotFoundError,
)
from app.profile.models import (
    BodyMeasurement,
    UserProfile,
    UserProfileTrainingCaution,
)
from app.profile.schemas import ProfileCreate, ProfileUpdate, SharedProfileUpsert, calculate_age
from app.profile.training_compatibility import require_supported_resistance_training_days
from app.time_context import validate_timezone_name
from app.user_activity.service import record_activity
from app.workout_cycles.models import WorkoutCycle
from app.workouts.program_engine.equipment import (
    derive_home_training_setup,
    equipment_for_home_training_setup,
    ordered_available_equipment,
)


def _measurement_activity_metadata(measurement: BodyMeasurement) -> dict[str, float]:
    fields = {
        "weight_kg": "weight_kg",
        "waist_circumference_cm": "waist_cm",
        "hip_circumference_cm": "hip_cm",
        "shoulder_width_cm": "shoulder_cm",
    }
    return {
        output: float(value)
        for field, output in fields.items()
        if field in (measurement.observed_fields or [])
        and (value := getattr(measurement, field)) is not None
    }


@dataclass(frozen=True)
class ProfileSnapshot:
    profile: UserProfile
    measurement: BodyMeasurement


def normalize_profile_workout_setup(
    training_location: TrainingLocation,
    home_training_setup: HomeTrainingSetup | None,
    available_equipment: list[str] | None,
) -> tuple[HomeTrainingSetup | None, list[str] | None]:
    if training_location is TrainingLocation.GYM:
        return None, None

    setup = home_training_setup or derive_home_training_setup(available_equipment)
    if setup is None:
        raise InvalidWorkoutSetupError
    canonical_equipment = ordered_available_equipment(equipment_for_home_training_setup(setup))
    return setup, [item.value for item in canonical_equipment]


def ensure_supported_age(birth_date: date) -> None:
    from app.time_context import member_today

    age = calculate_age(birth_date, member_today())
    if age < 18:
        raise AgeNotSupportedError
    if age > 100:
        raise AgeOutOfRangeError


def profile_completion_state(
    profile: UserProfile | None,
    nutrition_profile: NutritionProfile | None = None,
    safety_decision: NutritionSafetyDecision | None = None,
) -> ProfileCompletionState:
    if profile is None:
        return ProfileCompletionState.PRODUCT_MODE_NOT_SELECTED
    if profile.display_name is None:
        return ProfileCompletionState.SHARED_PROFILE_INCOMPLETE
    training_complete = all(
        value is not None
        for value in (
            profile.experience_level,
            profile.training_days_per_week,
            profile.training_location,
            profile.session_duration_minutes,
            profile.plan_duration_weeks,
            profile.workout_generation_method,
        )
    )
    if profile.product_mode is ProductMode.TRAINING:
        if not training_complete:
            return ProfileCompletionState.TRAINING_ONBOARDING_INCOMPLETE
        return ProfileCompletionState.TRAINING_READY
    if profile.product_mode is ProductMode.BOTH and not training_complete:
        return ProfileCompletionState.TRAINING_ONBOARDING_INCOMPLETE
    if safety_decision is not None and safety_decision.outcome in {
        SafetyOutcome.AUTOMATIC_DRAFT_REQUIRES_PHYSICIAN_REVIEW,
        SafetyOutcome.PHYSICIAN_MANUAL_PLAN_REQUIRED,
        SafetyOutcome.UNSUPPORTED_OR_HARD_BLOCKED,
    }:
        if nutrition_profile is None:
            return ProfileCompletionState.MEDICAL_REVIEW_INFORMATION_INCOMPLETE
        return ProfileCompletionState.NUTRITION_PENDING_REVIEW
    if nutrition_profile is None:
        return ProfileCompletionState.NUTRITION_ONBOARDING_INCOMPLETE
    if profile.product_mode is ProductMode.BOTH:
        return ProfileCompletionState.BOTH_READY
    return ProfileCompletionState.NUTRITION_DRAFT_READY


def select_product_mode(db: Session, user_id: UUID, product_mode: ProductMode) -> UserProfile:
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id).with_for_update())
    if profile is None:
        profile = UserProfile(user_id=user_id, product_mode=product_mode)
        db.add(profile)
    else:
        profile.product_mode = product_mode
    try:
        db.commit()
        db.refresh(profile)
    except SQLAlchemyError:
        db.rollback()
        raise
    return profile


@traced("create_profile", component="onboarding")
def create_profile(
    db: Session,
    user_id: UUID,
    payload: ProfileCreate,
) -> ProfileSnapshot:
    ensure_supported_age(payload.birth_date)
    require_supported_resistance_training_days(
        payload.experience_level, payload.training_days_per_week
    )
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id).with_for_update())
    if profile is not None and profile.experience_level is not None:
        raise ProfileAlreadyExistsError
    if profile is None:
        profile = UserProfile(user_id=user_id, product_mode=ProductMode.TRAINING)
        db.add(profile)
    normalized_setup, normalized_equipment = normalize_profile_workout_setup(
        payload.training_location,
        payload.home_training_setup,
        [item.value for item in payload.available_equipment]
        if payload.available_equipment is not None
        else None,
    )
    for field_name, value in {
        "display_name": payload.display_name,
        "birth_date": payload.birth_date,
        "sex": payload.sex,
        "height_cm": payload.height_cm,
        "fitness_goal": payload.fitness_goal,
        "experience_level": payload.experience_level,
        "training_age_months": payload.training_age_months,
        "preferred_weekdays": (
            list(payload.preferred_weekdays) if payload.preferred_weekdays is not None else None
        ),
        "priority_muscles": (
            [muscle.value for muscle in payload.priority_muscles]
            if payload.priority_muscles is not None
            else None
        ),
        "training_days_per_week": payload.training_days_per_week,
        "training_location": payload.training_location,
        "home_training_setup": normalized_setup,
        "available_equipment": normalized_equipment,
        "session_duration_minutes": payload.session_duration_minutes,
        "training_intensity": payload.training_intensity,
        "plan_duration_weeks": payload.plan_duration_weeks,
        "workout_generation_method": payload.workout_generation_method,
    }.items():
        setattr(profile, field_name, value)
    profile.training_caution_items[:] = [
        UserProfileTrainingCaution(caution=caution)
        for caution in sorted(payload.training_cautions, key=lambda value: value.value)
    ]
    measurement = db.scalar(
        select(BodyMeasurement)
        .where(BodyMeasurement.user_id == user_id)
        .order_by(BodyMeasurement.measured_at.desc(), BodyMeasurement.id.desc())
    )
    measurement_matches = (
        measurement is not None
        and measurement.weight_kg == payload.current_weight_kg
        and measurement.shoulder_width_cm == payload.shoulder_width_cm
        and measurement.shoulder_circumference_cm == payload.shoulder_circumference_cm
        and measurement.waist_circumference_cm == payload.waist_circumference_cm
        and measurement.hip_circumference_cm == payload.hip_circumference_cm
    )
    if not measurement_matches:
        measurement = BodyMeasurement(
            user_id=user_id,
            weight_kg=payload.current_weight_kg,
            shoulder_width_cm=payload.shoulder_width_cm,
            observed_fields=[
                field
                for field, value in {
                    "weight_kg": payload.current_weight_kg,
                    "shoulder_width_cm": payload.shoulder_width_cm,
                    "shoulder_circumference_cm": payload.shoulder_circumference_cm,
                    "waist_circumference_cm": payload.waist_circumference_cm,
                    "hip_circumference_cm": payload.hip_circumference_cm,
                }.items()
                if value is not None
                and (measurement is None or value != getattr(measurement, field))
            ],
            shoulder_circumference_cm=payload.shoulder_circumference_cm,
            waist_circumference_cm=payload.waist_circumference_cm,
            hip_circumference_cm=payload.hip_circumference_cm,
        )
    assert measurement is not None
    db.add(profile)
    try:
        db.flush()
        if not measurement_matches:
            db.add(measurement)
        db.flush()
        record_activity(
            db,
            user_id,
            "profile.completed",
            resource_type="user_profile",
            resource_id=str(profile.user_id),
            occurred_at=datetime.now(UTC),
            deduplication_key=f"profile:{user_id}:completed",
        )
        if not measurement_matches:
            record_activity(
                db,
                user_id,
                "body.measurement_recorded",
                resource_type="body_measurement",
                resource_id=str(measurement.id),
                metadata=_measurement_activity_metadata(measurement),
                occurred_at=measurement.measured_at,
                deduplication_key=f"body-measurement:{measurement.id}",
            )
        db.refresh(profile)
        db.refresh(measurement)
        _ = profile.training_caution_items
        db.expunge(profile)
        db.expunge(measurement)
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise ProfileAlreadyExistsError from error
    except SQLAlchemyError:
        db.rollback()
        raise
    return ProfileSnapshot(profile=profile, measurement=measurement)


def get_profile(db: Session, user_id: UUID) -> ProfileSnapshot:
    profile = db.scalar(
        select(UserProfile)
        .where(UserProfile.user_id == user_id)
        .options(selectinload(UserProfile.training_caution_items))
    )
    if profile is None:
        raise ProfileNotFoundError

    measurement = db.scalar(
        select(BodyMeasurement)
        .where(BodyMeasurement.user_id == user_id)
        .order_by(BodyMeasurement.measured_at.desc(), BodyMeasurement.id.desc())
    )
    if measurement is None:
        raise ProfileInvariantError
    return ProfileSnapshot(profile=profile, measurement=measurement)


def update_user_timezone(db: Session, user_id: UUID, timezone_name: str) -> UserProfile:
    normalized_timezone = validate_timezone_name(timezone_name)
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id).with_for_update())
    if profile is None:
        raise ProfileNotFoundError

    profile.timezone = normalized_timezone
    try:
        db.flush()
        db.commit()
        db.refresh(profile)
    except SQLAlchemyError:
        db.rollback()
        raise
    return profile


@traced("update_profile", component="onboarding")
def update_profile(
    db: Session,
    user_id: UUID,
    payload: ProfileUpdate,
) -> ProfileSnapshot:
    if payload.birth_date is not None:
        ensure_supported_age(payload.birth_date)
    profile = db.scalar(
        select(UserProfile)
        .where(UserProfile.user_id == user_id)
        .options(selectinload(UserProfile.training_caution_items))
        .with_for_update()
    )
    if profile is None:
        raise ProfileNotFoundError

    measurement = db.scalar(
        select(BodyMeasurement)
        .where(BodyMeasurement.user_id == user_id)
        .order_by(BodyMeasurement.measured_at.desc(), BodyMeasurement.id.desc())
    )
    if measurement is None:
        raise ProfileInvariantError

    supplied_fields = payload.model_dump(exclude_unset=True)
    cycle_id = supplied_fields.pop("cycle_id", None)
    if (
        cycle_id is not None
        and db.scalar(
            select(WorkoutCycle).where(
                WorkoutCycle.id == cycle_id,
                WorkoutCycle.user_id == user_id,
            )
        )
        is None
    ):
        raise ProfileCycleNotFoundError
    supplied_cautions = supplied_fields.pop("training_cautions", None)
    if "preferred_weekdays" in supplied_fields:
        supplied_fields["preferred_weekdays"] = (
            list(payload.preferred_weekdays) if payload.preferred_weekdays is not None else None
        )
    if "available_equipment" in supplied_fields:
        supplied_fields["available_equipment"] = (
            [item.value for item in payload.available_equipment]
            if payload.available_equipment is not None
            else None
        )
    supplied_weight = supplied_fields.pop("current_weight_kg", None)
    circumference_fields = (
        "shoulder_width_cm",
        "shoulder_circumference_cm",
        "waist_circumference_cm",
        "hip_circumference_cm",
    )
    supplied_circumferences = {
        field_name: supplied_fields.pop(field_name)
        for field_name in circumference_fields
        if field_name in supplied_fields
    }

    final_location = cast(
        TrainingLocation,
        supplied_fields.get("training_location", profile.training_location),
    )
    final_home_setup = cast(
        HomeTrainingSetup | None,
        supplied_fields.get("home_training_setup", profile.home_training_setup),
    )
    final_equipment = cast(
        list[str] | None,
        supplied_fields.get("available_equipment", profile.available_equipment),
    )
    normalized_setup, normalized_equipment = normalize_profile_workout_setup(
        final_location,
        final_home_setup,
        final_equipment,
    )
    supplied_fields["home_training_setup"] = normalized_setup
    supplied_fields["available_equipment"] = normalized_equipment

    final_training_days = supplied_fields.get(
        "training_days_per_week", profile.training_days_per_week
    )
    if (
        "training_days_per_week" in supplied_fields
        and "preferred_weekdays" not in supplied_fields
        and final_training_days != profile.training_days_per_week
    ):
        supplied_fields["preferred_weekdays"] = None
    final_experience_level = supplied_fields.get("experience_level", profile.experience_level)
    if final_experience_level is not None and final_training_days is not None:
        require_supported_resistance_training_days(final_experience_level, final_training_days)
    final_weekdays = cast(
        list[int] | None,
        supplied_fields.get("preferred_weekdays", profile.preferred_weekdays),
    )
    if (
        final_weekdays
        and final_training_days is not None
        and len(final_weekdays) != final_training_days
    ):
        raise InvalidProfilePreferencesError

    changed_fields = [
        field_name
        for field_name, value in supplied_fields.items()
        if getattr(profile, field_name, None) != value
    ]
    for field_name, value in supplied_fields.items():
        setattr(profile, field_name, value)

    if "training_cautions" in payload.model_fields_set:
        profile.training_caution_items[:] = [
            UserProfileTrainingCaution(caution=caution)
            for caution in sorted(supplied_cautions or [], key=lambda value: value.value)
        ]

    changed_weight = supplied_weight is not None and supplied_weight != measurement.weight_kg
    changed_circumferences = any(
        value != getattr(measurement, field_name)
        for field_name, value in supplied_circumferences.items()
    )
    measurement_changed = cycle_id is not None or changed_weight or changed_circumferences
    if measurement_changed:
        measurement = BodyMeasurement(
            user_id=user_id,
            cycle_id=cycle_id,
            observed_fields=sorted(
                (["weight_kg"] if changed_weight else [])
                + [
                    field
                    for field, value in supplied_circumferences.items()
                    if value is not None and value != getattr(measurement, field)
                ]
            ),
            shoulder_width_cm=supplied_circumferences.get(
                "shoulder_width_cm", measurement.shoulder_width_cm
            ),
            weight_kg=supplied_weight if changed_weight else measurement.weight_kg,
            shoulder_circumference_cm=supplied_circumferences.get(
                "shoulder_circumference_cm", measurement.shoulder_circumference_cm
            ),
            waist_circumference_cm=supplied_circumferences.get(
                "waist_circumference_cm", measurement.waist_circumference_cm
            ),
            hip_circumference_cm=supplied_circumferences.get(
                "hip_circumference_cm", measurement.hip_circumference_cm
            ),
        )
        db.add(measurement)

    try:
        db.flush()
        if changed_fields:
            body_fields = {
                "current_weight_kg",
                "shoulder_width_cm",
                "shoulder_circumference_cm",
                "waist_circumference_cm",
                "hip_circumference_cm",
            }
            field_group = "body" if body_fields.intersection(changed_fields) else "training"
            record_activity(
                db,
                user_id,
                "profile.updated",
                resource_type="user_profile",
                resource_id=str(user_id),
                metadata={"field_group": field_group},
                occurred_at=datetime.now(UTC),
            )
        if measurement_changed:
            record_activity(
                db,
                user_id,
                "body.measurement_recorded",
                resource_type="body_measurement",
                resource_id=str(measurement.id),
                metadata=_measurement_activity_metadata(measurement),
                occurred_at=measurement.measured_at,
                deduplication_key=f"body-measurement:{measurement.id}",
            )
        db.refresh(profile)
        db.refresh(measurement)
        _ = profile.training_caution_items
        db.expunge(profile)
        db.expunge(measurement)
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise
    return ProfileSnapshot(profile=profile, measurement=measurement)


def apply_profile_update_without_commit(
    db: Session,
    user_id: UUID,
    payload: ProfileUpdate,
) -> UserProfile | None:
    """Apply an already-confirmed profile update inside the caller's transaction."""
    profile = db.scalar(
        select(UserProfile)
        .where(UserProfile.user_id == user_id)
        .options(selectinload(UserProfile.training_caution_items))
        .with_for_update()
    )
    if profile is None:
        return None

    supplied_fields = payload.model_dump(exclude_unset=True)
    supplied_fields.pop("cycle_id", None)
    supplied_fields.pop("current_weight_kg", None)
    for field_name in (
        "shoulder_circumference_cm",
        "waist_circumference_cm",
        "hip_circumference_cm",
    ):
        supplied_fields.pop(field_name, None)
    supplied_fields.pop("training_cautions", None)
    if "preferred_weekdays" in supplied_fields:
        supplied_fields["preferred_weekdays"] = (
            list(payload.preferred_weekdays) if payload.preferred_weekdays is not None else None
        )
    if "priority_muscles" in supplied_fields:
        supplied_fields["priority_muscles"] = (
            [muscle.value for muscle in payload.priority_muscles]
            if payload.priority_muscles is not None
            else None
        )
    if "available_equipment" in supplied_fields:
        supplied_fields["available_equipment"] = (
            [item.value for item in payload.available_equipment]
            if payload.available_equipment is not None
            else None
        )

    final_location = cast(
        TrainingLocation,
        supplied_fields.get("training_location", profile.training_location),
    )
    final_home_setup = cast(
        HomeTrainingSetup | None,
        supplied_fields.get("home_training_setup", profile.home_training_setup),
    )
    final_equipment = cast(
        list[str] | None,
        supplied_fields.get("available_equipment", profile.available_equipment),
    )
    normalized_setup, normalized_equipment = normalize_profile_workout_setup(
        final_location,
        final_home_setup,
        final_equipment,
    )
    supplied_fields["home_training_setup"] = normalized_setup
    supplied_fields["available_equipment"] = normalized_equipment

    final_training_days = supplied_fields.get(
        "training_days_per_week", profile.training_days_per_week
    )
    if (
        "training_days_per_week" in supplied_fields
        and "preferred_weekdays" not in supplied_fields
        and final_training_days != profile.training_days_per_week
    ):
        supplied_fields["preferred_weekdays"] = None
    final_experience_level = supplied_fields.get("experience_level", profile.experience_level)
    if final_experience_level is not None and final_training_days is not None:
        require_supported_resistance_training_days(final_experience_level, final_training_days)
    final_weekdays = cast(
        list[int] | None,
        supplied_fields.get("preferred_weekdays", profile.preferred_weekdays),
    )
    if (
        final_weekdays
        and final_training_days is not None
        and len(final_weekdays) != final_training_days
    ):
        raise InvalidProfilePreferencesError

    for field_name, value in supplied_fields.items():
        setattr(profile, field_name, value)
    db.flush()
    return profile


@traced("upsert_shared_profile", component="onboarding")
def upsert_shared_profile(
    db: Session,
    user_id: UUID,
    payload: SharedProfileUpsert,
) -> ProfileSnapshot:
    ensure_supported_age(payload.birth_date)
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id).with_for_update())
    if profile is None:
        raise ProfileNotFoundError
    shared_values = {
        "display_name": payload.display_name,
        "birth_date": payload.birth_date,
        "sex": payload.sex,
        "height_cm": payload.height_cm,
        "fitness_goal": payload.fitness_goal,
    }
    changed_fields = [
        field for field, value in shared_values.items() if getattr(profile, field) != value
    ]
    was_complete = all(getattr(profile, field) is not None for field in shared_values)
    for field, value in shared_values.items():
        setattr(profile, field, value)
    latest = db.scalar(
        select(BodyMeasurement)
        .where(BodyMeasurement.user_id == user_id)
        .order_by(BodyMeasurement.measured_at.desc(), BodyMeasurement.id.desc())
    )
    measurement_changed = latest is None or latest.weight_kg != payload.current_weight_kg
    if measurement_changed:
        latest = BodyMeasurement(
            user_id=user_id,
            weight_kg=payload.current_weight_kg,
            observed_fields=["weight_kg"],
            shoulder_width_cm=latest.shoulder_width_cm if latest else None,
            shoulder_circumference_cm=latest.shoulder_circumference_cm if latest else None,
            waist_circumference_cm=latest.waist_circumference_cm if latest else None,
            hip_circumference_cm=latest.hip_circumference_cm if latest else None,
        )
        db.add(latest)
    assert latest is not None
    try:
        db.flush()
        if changed_fields:
            record_activity(
                db,
                user_id,
                "profile.updated",
                resource_type="user_profile",
                resource_id=str(user_id),
                metadata={"field_group": "body" if "height_cm" in changed_fields else "profile"},
                occurred_at=datetime.now(UTC),
            )
        if not was_complete and all(value is not None for value in shared_values.values()):
            record_activity(
                db,
                user_id,
                "profile.completed",
                resource_type="user_profile",
                resource_id=str(user_id),
                occurred_at=datetime.now(UTC),
                deduplication_key=f"profile:{user_id}:completed",
            )
        if measurement_changed:
            record_activity(
                db,
                user_id,
                "body.measurement_recorded",
                resource_type="body_measurement",
                resource_id=str(latest.id),
                metadata=_measurement_activity_metadata(latest),
                occurred_at=latest.measured_at,
                deduplication_key=f"body-measurement:{latest.id}",
            )
        db.refresh(profile)
        db.refresh(latest)
        db.expunge(profile)
        db.expunge(latest)
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise
    return ProfileSnapshot(profile=profile, measurement=latest)


def get_shared_profile(db: Session, user_id: UUID) -> ProfileSnapshot:
    profile = db.get(UserProfile, user_id)
    if (
        profile is None
        or profile.display_name is None
        or profile.birth_date is None
        or profile.sex is None
        or profile.height_cm is None
        or profile.fitness_goal is None
    ):
        raise ProfileNotFoundError
    measurement = db.scalar(
        select(BodyMeasurement)
        .where(BodyMeasurement.user_id == user_id)
        .order_by(BodyMeasurement.measured_at.desc(), BodyMeasurement.id.desc())
    )
    if measurement is None:
        raise ProfileInvariantError
    return ProfileSnapshot(profile=profile, measurement=measurement)
