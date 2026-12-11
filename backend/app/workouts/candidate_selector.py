from __future__ import annotations

from collections.abc import Iterable
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.exercises.enums import (
    Difficulty,
    Equipment,
    ExerciseCautionTag,
    ExerciseContentType,
    ExerciseLabel,
    ExerciseType,
    MovementPattern,
)
from app.exercises.models import Exercise
from app.exercises.substitution_groups import effective_substitution_group
from app.profile.enums import ExperienceLevel, TrainingCaution
from app.profile.schemas import calculate_age
from app.profile.service import ProfileSnapshot, get_profile
from app.time_context import member_today
from app.workouts.program_engine.equipment import (
    effective_required_equipment,
    resolve_available_equipment,
)
from app.workouts.program_engine.safety import effective_caution_tags
from app.workouts.schemas import CandidateSet, WorkoutExerciseCandidate, WorkoutGenerationProfile
from app.workouts.signature import hash_candidate_set

CAUTION_EXCLUSIONS: dict[TrainingCaution, frozenset[ExerciseCautionTag]] = {
    TrainingCaution.LOWER_BACK: frozenset(
        {ExerciseCautionTag.LOWER_BACK_LOADING, ExerciseCautionTag.SPINAL_FLEXION}
    ),
    TrainingCaution.KNEE: frozenset({ExerciseCautionTag.DEEP_KNEE_FLEXION}),
    TrainingCaution.SHOULDER: frozenset(
        {
            ExerciseCautionTag.OVERHEAD_POSITION,
            ExerciseCautionTag.SHOULDER_INTERNAL_ROTATION,
            ExerciseCautionTag.SHOULDER_EXTERNAL_ROTATION,
        }
    ),
    TrainingCaution.NECK: frozenset({ExerciseCautionTag.NECK_LOADING}),
    TrainingCaution.WRIST: frozenset({ExerciseCautionTag.WRIST_LOADING}),
    TrainingCaution.OTHER: frozenset({ExerciseCautionTag.OTHER}),
}
SOFT_CAUTIONS = frozenset({TrainingCaution.OTHER})


def generation_profile_from_snapshot(source: ProfileSnapshot) -> WorkoutGenerationProfile:
    """Build the canonical generation profile from a loaded member snapshot."""
    profile = source.profile
    cautions = tuple(item.caution for item in profile.training_caution_items)
    if (
        profile.fitness_goal is None
        or profile.experience_level is None
        or profile.training_location is None
        or profile.training_days_per_week is None
        or profile.session_duration_minutes is None
        or profile.plan_duration_weeks is None
        or profile.birth_date is None
        or profile.sex is None
        or profile.height_cm is None
    ):
        raise ValueError("Workout profile is incomplete")
    return WorkoutGenerationProfile(
        fitness_goal=profile.fitness_goal,
        experience_level=profile.experience_level,
        training_days_per_week=profile.training_days_per_week,
        training_location=profile.training_location,
        home_training_setup=profile.home_training_setup,
        session_duration_minutes=profile.session_duration_minutes,
        plan_duration_weeks=profile.plan_duration_weeks,
        training_cautions=tuple(sorted(cautions, key=lambda item: item.value)),
        physical_limitations=None,
        current_weight_kg=source.measurement.weight_kg,
        age=calculate_age(profile.birth_date, member_today(profile.timezone)),
        sex=profile.sex,
        height_cm=profile.height_cm,
        available_equipment=resolve_available_equipment(
            profile.training_location,
            profile.home_training_setup,
            profile.available_equipment,
        ),
    )


def exercise_is_eligible_for_profile(
    exercise: Exercise,
    profile: WorkoutGenerationProfile,
) -> bool:
    if (
        not exercise.is_active
        or not exercise.is_programmable
        or exercise.needs_review
        or exercise.content_type is not ExerciseContentType.EXERCISE
    ):
        return False
    return WorkoutCandidateSelector._is_eligible(
        WorkoutCandidateSelector._to_candidate(exercise),
        available_equipment=WorkoutCandidateSelector._available_equipment(profile),
        allowed_difficulties=_ALLOWED_DIFFICULTIES[profile.experience_level],
        excluded_tags=caution_tags_for_training_cautions(profile.training_cautions),
    )


def caution_tags_for_training_cautions(
    cautions: Iterable[TrainingCaution],
) -> frozenset[ExerciseCautionTag]:
    return frozenset().union(*(CAUTION_EXCLUSIONS[caution] for caution in cautions))


_ALLOWED_DIFFICULTIES: dict[ExperienceLevel, frozenset[Difficulty]] = {
    ExperienceLevel.FIRST_MONTH: frozenset({Difficulty.BEGINNER}),
    ExperienceLevel.BEGINNER: frozenset({Difficulty.BEGINNER}),
    ExperienceLevel.INTERMEDIATE: frozenset({Difficulty.BEGINNER, Difficulty.INTERMEDIATE}),
    ExperienceLevel.ADVANCED: frozenset(Difficulty),
}


class WorkoutCandidateSelector:
    def __init__(self, db: Session, *, maximum_candidates: int | None = 80) -> None:
        self._db = db
        self._maximum_candidates = maximum_candidates

    def select(self, profile: WorkoutGenerationProfile) -> CandidateSet:
        exercises = self._db.scalars(
            select(Exercise)
            .where(
                Exercise.is_active.is_(True),
                Exercise.is_programmable.is_(True),
                Exercise.needs_review.is_(False),
                Exercise.content_type == ExerciseContentType.EXERCISE,
            )
            .options(
                selectinload(Exercise.secondary_muscles),
                selectinload(Exercise.equipment_items),
                selectinload(Exercise.caution_tag_items),
                selectinload(Exercise.labels),
            )
        ).all()
        candidates = [
            self._to_candidate(exercise)
            for exercise in exercises
            if exercise_is_eligible_for_profile(exercise, profile)
        ]
        capped = self._cap_for_movement_coverage(candidates, profile.experience_level)
        soft_cautions = tuple(
            sorted(
                (caution for caution in profile.training_cautions if caution in SOFT_CAUTIONS),
                key=lambda caution: caution.value,
            )
        )
        return CandidateSet(
            exercises=capped,
            candidate_set_hash=hash_candidate_set(capped),
            soft_cautions=soft_cautions,
            minimum_candidate_count=max(3, min(6, profile.training_days_per_week + 1)),
            minimum_movement_pattern_count=2 if profile.training_days_per_week > 1 else 1,
        )

    @staticmethod
    def _available_equipment(profile: WorkoutGenerationProfile) -> frozenset[Equipment]:
        return resolve_available_equipment(
            profile.training_location,
            profile.home_training_setup,
            profile.available_equipment,
        )

    @staticmethod
    def _is_eligible(
        exercise: WorkoutExerciseCandidate,
        *,
        available_equipment: frozenset[Equipment],
        allowed_difficulties: frozenset[Difficulty],
        excluded_tags: frozenset[ExerciseCautionTag],
    ) -> bool:
        required_equipment = frozenset(exercise.equipment)
        caution_tags = effective_caution_tags(exercise)
        return (
            bool(required_equipment)
            and required_equipment.issubset(available_equipment)
            and exercise.difficulty in allowed_difficulties
            and not caution_tags.intersection(excluded_tags)
        )

    @staticmethod
    def _to_candidate(exercise: Exercise) -> WorkoutExerciseCandidate:
        return WorkoutExerciseCandidate(
            id=exercise.id,
            primary_muscle=exercise.primary_muscle,
            secondary_muscles=tuple(item.muscle for item in exercise.secondary_muscles),
            movement_pattern=exercise.movement_pattern,
            exercise_type=exercise.exercise_type,
            equipment=tuple(
                effective_required_equipment(
                    (item.equipment for item in exercise.equipment_items),
                    exercise.movement_pattern,
                )
            ),
            difficulty=exercise.difficulty,
            caution_tags=tuple(item.caution_tag for item in exercise.caution_tag_items),
            labels=tuple(item.label for item in exercise.labels),
            prescription_mode=exercise.prescription_mode,
            duration_min_seconds=exercise.duration_min_seconds,
            duration_max_seconds=exercise.duration_max_seconds,
            substitution_group=effective_substitution_group(
                name_en=exercise.name_en,
                movement_pattern=exercise.movement_pattern,
                primary_muscle=exercise.primary_muscle,
                exercise_type=exercise.exercise_type,
                persisted_group=exercise.substitution_group,
            ),
        )

    def _cap_for_movement_coverage(
        self,
        candidates: Iterable[WorkoutExerciseCandidate],
        experience_level: ExperienceLevel,
    ) -> tuple[WorkoutExerciseCandidate, ...]:
        difficulty_rank = {
            Difficulty.BEGINNER: 0,
            Difficulty.INTERMEDIATE: 1,
            Difficulty.ADVANCED: 2,
        }
        type_rank = {
            ExerciseType.COMPOUND: 0,
            ExerciseType.CORE: 1,
            ExerciseType.ISOLATION: 2,
            ExerciseType.MOBILITY: 3,
            ExerciseType.OTHER: 4,
        }
        target_difficulty = {
            ExperienceLevel.FIRST_MONTH: difficulty_rank[Difficulty.BEGINNER],
            ExperienceLevel.BEGINNER: difficulty_rank[Difficulty.BEGINNER],
            ExperienceLevel.INTERMEDIATE: difficulty_rank[Difficulty.INTERMEDIATE],
            ExperienceLevel.ADVANCED: difficulty_rank[Difficulty.ADVANCED],
        }[experience_level]
        grouped: dict[MovementPattern, list[WorkoutExerciseCandidate]] = {}
        for candidate in candidates:
            grouped.setdefault(candidate.movement_pattern, []).append(candidate)
        for group in grouped.values():
            group.sort(
                key=lambda item: (
                    ExerciseLabel.CARDIO in item.labels,
                    type_rank[item.exercise_type],
                    abs(difficulty_rank[item.difficulty] - target_difficulty),
                    str(item.id),
                )
            )
        selected: list[WorkoutExerciseCandidate] = []
        patterns = sorted(grouped, key=lambda item: item.value)
        while any(grouped[pattern] for pattern in patterns):
            for pattern in patterns:
                if grouped[pattern]:
                    selected.append(grouped[pattern].pop(0))
                    if (
                        self._maximum_candidates is not None
                        and len(selected) == self._maximum_candidates
                    ):
                        return tuple(selected)
        if self._maximum_candidates is None:
            return tuple(selected)
        return tuple(selected[: self._maximum_candidates])


def current_generation_profile(db: Session, user_id: UUID) -> WorkoutGenerationProfile:
    return generation_profile_from_snapshot(get_profile(db, user_id))
