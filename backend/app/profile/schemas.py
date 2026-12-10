from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic_core import PydanticCustomError

from app.exercises.enums import Equipment, MuscleGroup
from app.profile.enums import (
    ExperienceLevel,
    FitnessGoal,
    HomeTrainingSetup,
    ProductMode,
    ProfileCompletionState,
    Sex,
    TrainingCaution,
    TrainingIntensity,
    TrainingLocation,
    WorkoutGenerationMethod,
)
from app.profile.training_compatibility import (
    SUPPORTED_RESISTANCE_TRAINING_DAYS,
    ResistanceTrainingDayStatus,
    require_supported_resistance_training_days,
)
from app.profile.training_focus import validate_user_priority_muscles
from app.time_context import validate_timezone_name
from app.workouts.program_engine.equipment import (
    derive_home_training_setup,
    equipment_for_home_training_setup,
    ordered_available_equipment,
)

SessionDurationMinutes = Literal[30, 45, 60, 75, 90, 120]
PlanDurationWeeks = Literal[4, 6, 8]
CircumferenceCm = Decimal


class TimezoneUpdateRequest(BaseModel):
    timezone: str

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        return validate_timezone_name(value)


class TimezoneResponse(BaseModel):
    timezone: str


def calculate_age(birth_date: date, today: date) -> int:
    return (
        today.year
        - birth_date.year
        - ((today.month, today.day) < (birth_date.month, birth_date.day))
    )


def validate_supported_age(birth_date: date) -> date:
    from app.time_context import member_today

    age = calculate_age(birth_date, member_today())
    if age < 18:
        raise PydanticCustomError("AGE_NOT_SUPPORTED", "Age is not supported")
    if age > 100:
        raise PydanticCustomError("AGE_OUT_OF_RANGE", "Age is outside the supported range")
    return birth_date


class ProfileCreate(BaseModel):
    display_name: str = Field(min_length=2, max_length=80)
    birth_date: date
    sex: Sex
    height_cm: int = Field(ge=120, le=230)
    current_weight_kg: Decimal = Field(
        ge=Decimal("35"),
        le=Decimal("300"),
        max_digits=5,
        decimal_places=2,
    )
    shoulder_width_cm: Decimal | None = Field(
        default=None, ge=Decimal("20"), le=Decimal("80"), max_digits=5, decimal_places=2
    )
    shoulder_circumference_cm: CircumferenceCm | None = Field(
        default=None, ge=Decimal("40"), le=Decimal("250"), max_digits=5, decimal_places=2
    )
    waist_circumference_cm: CircumferenceCm | None = Field(
        default=None, ge=Decimal("40"), le=Decimal("250"), max_digits=5, decimal_places=2
    )
    hip_circumference_cm: CircumferenceCm | None = Field(
        default=None, ge=Decimal("40"), le=Decimal("250"), max_digits=5, decimal_places=2
    )
    fitness_goal: FitnessGoal
    experience_level: ExperienceLevel
    training_age_months: int | None = Field(default=None, ge=0, le=900)
    training_days_per_week: int = Field(
        ge=SUPPORTED_RESISTANCE_TRAINING_DAYS[0],
        le=SUPPORTED_RESISTANCE_TRAINING_DAYS[-1],
    )
    preferred_weekdays: tuple[int, ...] | None = None
    priority_muscles: tuple[MuscleGroup, ...] | None = None
    training_location: TrainingLocation
    home_training_setup: HomeTrainingSetup | None = None
    available_equipment: tuple[Equipment, ...] | None = None
    training_cautions: list[TrainingCaution] = Field(default_factory=list)
    plan_duration_weeks: PlanDurationWeeks = 4
    workout_generation_method: WorkoutGenerationMethod = WorkoutGenerationMethod.FITICIAN_COACH
    session_duration_minutes: SessionDurationMinutes
    training_intensity: TrainingIntensity | None = None

    @field_validator("display_name", mode="before")
    @classmethod
    def normalize_text(cls, value: object) -> object:
        if not isinstance(value, str):
            return value

        normalized_value = value.strip()
        if normalized_value == "" and value is not None:
            return None
        return normalized_value

    @field_validator("training_cautions")
    @classmethod
    def validate_unique_training_cautions(
        cls, cautions: list[TrainingCaution]
    ) -> list[TrainingCaution]:
        if len(cautions) != len(set(cautions)):
            raise ValueError("Training cautions must be unique")
        return cautions

    @field_validator("preferred_weekdays")
    @classmethod
    def validate_preferred_weekdays(
        cls, weekdays: tuple[int, ...] | None
    ) -> tuple[int, ...] | None:
        if weekdays is None:
            return None
        if len(weekdays) != len(set(weekdays)) or any(day < 0 or day > 6 for day in weekdays):
            raise ValueError("Preferred weekdays must be unique values from 0 through 6")
        return tuple(sorted(weekdays))

    @field_validator("priority_muscles")
    @classmethod
    def validate_priority_muscles(
        cls, muscles: tuple[MuscleGroup, ...] | None
    ) -> tuple[MuscleGroup, ...] | None:
        return validate_user_priority_muscles(muscles)

    @field_validator("available_equipment")
    @classmethod
    def validate_available_equipment(
        cls, equipment: tuple[Equipment, ...] | None
    ) -> tuple[Equipment, ...] | None:
        if equipment is None:
            return None
        if not equipment or len(equipment) != len(set(equipment)) or Equipment.OTHER in equipment:
            raise ValueError("Available equipment must be non-empty, unique, and categorized")
        return ordered_available_equipment(equipment)

    @field_validator("birth_date")
    @classmethod
    def validate_age(cls, birth_date: date) -> date:
        return validate_supported_age(birth_date)

    @model_validator(mode="after")
    def normalize_workout_setup(self) -> "ProfileCreate":
        if self.training_location == TrainingLocation.GYM:
            self.home_training_setup = None
            self.available_equipment = None
        else:
            setup = self.home_training_setup or derive_home_training_setup(self.available_equipment)
            if setup is None:
                raise ValueError("Home training setup is required for home training")
            self.home_training_setup = setup
            self.available_equipment = ordered_available_equipment(
                equipment_for_home_training_setup(setup)
            )
        if (
            self.preferred_weekdays is not None
            and len(self.preferred_weekdays) != self.training_days_per_week
        ):
            raise ValueError("Preferred weekdays must exactly match training days per week")
        require_supported_resistance_training_days(
            self.experience_level, self.training_days_per_week
        )
        return self


class ProfileUpdate(BaseModel):
    cycle_id: UUID | None = None
    display_name: str | None = Field(default=None, min_length=2, max_length=80)
    birth_date: date | None = None
    sex: Sex | None = None
    height_cm: int | None = Field(default=None, ge=120, le=230)
    current_weight_kg: Decimal | None = Field(
        default=None,
        ge=Decimal("35"),
        le=Decimal("300"),
        max_digits=5,
        decimal_places=2,
    )
    shoulder_width_cm: Decimal | None = Field(
        default=None, ge=Decimal("20"), le=Decimal("80"), max_digits=5, decimal_places=2
    )
    shoulder_circumference_cm: CircumferenceCm | None = Field(
        default=None, ge=Decimal("40"), le=Decimal("250"), max_digits=5, decimal_places=2
    )
    waist_circumference_cm: CircumferenceCm | None = Field(
        default=None, ge=Decimal("40"), le=Decimal("250"), max_digits=5, decimal_places=2
    )
    hip_circumference_cm: CircumferenceCm | None = Field(
        default=None, ge=Decimal("40"), le=Decimal("250"), max_digits=5, decimal_places=2
    )
    fitness_goal: FitnessGoal | None = None
    experience_level: ExperienceLevel | None = None
    training_age_months: int | None = Field(default=None, ge=0, le=900)
    training_days_per_week: int | None = Field(
        default=None,
        ge=SUPPORTED_RESISTANCE_TRAINING_DAYS[0],
        le=SUPPORTED_RESISTANCE_TRAINING_DAYS[-1],
    )
    preferred_weekdays: tuple[int, ...] | None = None
    priority_muscles: tuple[MuscleGroup, ...] | None = None
    training_location: TrainingLocation | None = None
    home_training_setup: HomeTrainingSetup | None = None
    available_equipment: tuple[Equipment, ...] | None = None
    training_cautions: list[TrainingCaution] | None = None
    plan_duration_weeks: PlanDurationWeeks | None = None
    workout_generation_method: WorkoutGenerationMethod | None = None
    session_duration_minutes: SessionDurationMinutes | None = None
    training_intensity: TrainingIntensity | None = None

    @field_validator("display_name", mode="before")
    @classmethod
    def normalize_text(cls, value: object) -> object:
        if not isinstance(value, str):
            return value

        normalized_value = value.strip()
        if normalized_value == "":
            return None
        return normalized_value

    @field_validator("training_cautions")
    @classmethod
    def validate_unique_training_cautions(
        cls, cautions: list[TrainingCaution] | None
    ) -> list[TrainingCaution] | None:
        if cautions is not None and len(cautions) != len(set(cautions)):
            raise ValueError("Training cautions must be unique")
        return cautions

    @field_validator("preferred_weekdays")
    @classmethod
    def validate_preferred_weekdays(
        cls, weekdays: tuple[int, ...] | None
    ) -> tuple[int, ...] | None:
        if weekdays is None:
            return None
        if len(weekdays) != len(set(weekdays)) or any(day < 0 or day > 6 for day in weekdays):
            raise ValueError("Preferred weekdays must be unique values from 0 through 6")
        return tuple(sorted(weekdays))

    @field_validator("priority_muscles")
    @classmethod
    def validate_priority_muscles(
        cls, muscles: tuple[MuscleGroup, ...] | None
    ) -> tuple[MuscleGroup, ...] | None:
        return validate_user_priority_muscles(muscles)

    @field_validator("available_equipment")
    @classmethod
    def validate_available_equipment(
        cls, equipment: tuple[Equipment, ...] | None
    ) -> tuple[Equipment, ...] | None:
        if equipment is None:
            return None
        if not equipment or len(equipment) != len(set(equipment)) or Equipment.OTHER in equipment:
            raise ValueError("Available equipment must be non-empty, unique, and categorized")
        return ordered_available_equipment(equipment)

    @field_validator("birth_date")
    @classmethod
    def validate_age(cls, birth_date: date | None) -> date | None:
        if birth_date is None:
            return None

        return validate_supported_age(birth_date)

    @model_validator(mode="after")
    def validate_supplied_fields(self) -> "ProfileUpdate":
        profile_fields_set = self.model_fields_set - {"cycle_id"}
        if not profile_fields_set:
            raise ValueError("At least one profile field is required")

        required_fields = profile_fields_set - {
            "home_training_setup",
            "available_equipment",
            "training_age_months",
            "preferred_weekdays",
            "priority_muscles",
            "shoulder_width_cm",
            "shoulder_circumference_cm",
            "waist_circumference_cm",
            "hip_circumference_cm",
        }
        if any(getattr(self, field_name) is None for field_name in required_fields):
            raise ValueError("Profile fields cannot be null")
        if self.training_location == TrainingLocation.GYM:
            self.home_training_setup = None
            self.available_equipment = None
        elif self.training_location == TrainingLocation.HOME:
            setup = self.home_training_setup or derive_home_training_setup(self.available_equipment)
            if setup is not None:
                self.home_training_setup = setup
                self.available_equipment = ordered_available_equipment(
                    equipment_for_home_training_setup(setup)
                )
            elif self.home_training_setup is None and self.available_equipment is None:
                raise ValueError("Home training setup is required for home training")
        elif self.home_training_setup is not None:
            self.available_equipment = ordered_available_equipment(
                equipment_for_home_training_setup(self.home_training_setup)
            )
        elif self.available_equipment is not None:
            setup = derive_home_training_setup(self.available_equipment)
            if setup is not None:
                self.home_training_setup = setup
                self.available_equipment = ordered_available_equipment(
                    equipment_for_home_training_setup(setup)
                )
        if (
            self.training_days_per_week is not None
            and self.preferred_weekdays is not None
            and len(self.preferred_weekdays) != self.training_days_per_week
        ):
            raise ValueError("Preferred weekdays must exactly match training days per week")
        if self.experience_level is not None and self.training_days_per_week is not None:
            require_supported_resistance_training_days(
                self.experience_level, self.training_days_per_week
            )
        return self


class ProfileResponse(BaseModel):
    user_id: UUID
    display_name: str
    birth_date: date
    sex: Sex
    height_cm: int
    current_weight_kg: float
    weight_measured_at: datetime
    shoulder_width_cm: float | None = None
    shoulder_circumference_cm: float | None
    waist_circumference_cm: float | None
    hip_circumference_cm: float | None
    circumferences_measured_at: datetime | None
    fitness_goal: FitnessGoal
    experience_level: ExperienceLevel
    training_age_months: int | None
    training_days_per_week: int
    training_days_compatibility: ResistanceTrainingDayStatus
    preferred_weekdays: tuple[int, ...] | None
    priority_muscles: tuple[MuscleGroup, ...] | None
    physical_limitations: str | None
    created_at: datetime
    updated_at: datetime
    training_location: TrainingLocation
    home_training_setup: HomeTrainingSetup | None
    available_equipment: tuple[Equipment, ...]
    training_cautions: list[TrainingCaution]
    plan_duration_weeks: PlanDurationWeeks
    workout_generation_method: WorkoutGenerationMethod
    session_duration_minutes: SessionDurationMinutes
    training_intensity: TrainingIntensity | None
    profile_photo_url: str | None = None

    model_config = ConfigDict(from_attributes=True)


class ProductModeSelection(BaseModel):
    product_mode: ProductMode


class SharedProfileUpsert(BaseModel):
    display_name: str = Field(min_length=2, max_length=80)
    birth_date: date
    sex: Sex
    height_cm: int = Field(ge=120, le=230)
    current_weight_kg: Decimal = Field(
        ge=Decimal("35"),
        le=Decimal("300"),
        max_digits=5,
        decimal_places=2,
    )
    fitness_goal: FitnessGoal

    @field_validator("display_name", mode="before")
    @classmethod
    def normalize_display_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class SharedProfileResponse(BaseModel):
    user_id: UUID
    product_mode: ProductMode
    display_name: str
    birth_date: date
    sex: Sex
    height_cm: int
    current_weight_kg: float
    weight_measured_at: datetime
    fitness_goal: FitnessGoal
    profile_photo_url: str | None = None


class ProfilePhotoResponse(BaseModel):
    id: UUID
    profile_photo_url: str
    mime_type: Literal["image/jpeg", "image/png", "image/webp"]
    byte_size: int
    width: int
    height: int
    updated_at: datetime


class ProfileStatusResponse(BaseModel):
    user_id: UUID
    product_mode: ProductMode | None
    completion_state: ProfileCompletionState
