from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from uuid import UUID


class NotificationContentError(ValueError):
    pass


@dataclass(frozen=True)
class NotificationCopy:
    title: str
    body: str
    channel_id: str
    allowed_data_keys: frozenset[str]


_COPY: dict[str, NotificationCopy] = {
    "support_ticket_reply": NotificationCopy(
        title="پاسخ پشتیبانی",
        body="به درخواست پشتیبانی‌ات جواب دادیم. می‌تونی پاسخمون رو ببینی.",
        channel_id="fitician-reminders",
        allowed_data_keys=frozenset({"ticket_id"}),
    ),
    "program_message": NotificationCopy(
        title="پیام جدید",
        body="یه پیام تازه درباره برنامه‌ات داری.",
        channel_id="fitician-reminders",
        allowed_data_keys=frozenset({"kind", "review_id"}),
    ),
    "training_reminder": NotificationCopy(
        title="وقت تمرین",
        body="ببین برای تمرین امروز چه حرکت‌هایی داری.",
        channel_id="fitician-reminders",
        allowed_data_keys=frozenset({"local_date", "due_at", "session_id"}),
    ),
    "nutrition_reminder": NotificationCopy(
        title="برنامه تغذیه امروز",
        body="ببین امروز چه وعده‌هایی توی برنامه‌ات هست.",
        channel_id="fitician-reminders",
        allowed_data_keys=frozenset({"local_date", "due_at"}),
    ),
    "return_reminder": NotificationCopy(
        title="ادامه مسیر",
        body="هر وقت آماده‌ای، برنامه‌ات رو مرور کن و از همون‌جا ادامه بده.",
        channel_id="fitician-reminders",
        allowed_data_keys=frozenset({"local_date", "due_at"}),
    ),
    "workout_plan_approved": NotificationCopy(
        title="برنامه‌ات آماده‌ست",
        body="برنامه تمرینی‌ات آماده‌ست. جلسه‌ها رو ببین و زمان شروع رو انتخاب کن.",
        channel_id="fitician-activity",
        allowed_data_keys=frozenset({"plan_id"}),
    ),
    "workout_plan_acceptance_required": NotificationCopy(
        title="تغییرات برنامه‌ات آماده بررسیه",
        body="مربی برنامه‌ات رو ویرایش کرده. تغییرات رو ببین و تأیید کن.",
        channel_id="fitician-reminders",
        allowed_data_keys=frozenset({"review_id", "plan_id"}),
    ),
    "workout_plan_changes_requested": NotificationCopy(
        title="اصلاح برنامه لازم است",
        body="عضو درخواست کرده است تغییرات برنامه تمرینی اصلاح شود.",
        channel_id="fitician-reminders",
        allowed_data_keys=frozenset({"review_id", "plan_id"}),
    ),
    "nutrition_plan_approved": NotificationCopy(
        title="برنامه‌ات آماده‌ست",
        body="برنامه‌ات آماده‌ست. می‌تونی جزئیاتش رو ببینی.",
        channel_id="fitician-activity",
        allowed_data_keys=frozenset({"plan_id"}),
    ),
    "workout_review_required": NotificationCopy(
        title="بررسی برنامه جدید",
        body="یک برنامه جدید برای بررسی شما آماده است.",
        channel_id="fitician-reminders",
        allowed_data_keys=frozenset({"review_id", "plan_id"}),
    ),
    "nutrition_review_required": NotificationCopy(
        title="بررسی برنامه جدید",
        body="یک برنامه جدید برای بررسی شما آماده است.",
        channel_id="fitician-reminders",
        allowed_data_keys=frozenset({"review_id", "plan_id"}),
    ),
    "body_analysis_review_required": NotificationCopy(
        title="بررسی جدید",
        body="یک مورد برای بررسی تخصصی آماده است.",
        channel_id="fitician-health",
        allowed_data_keys=frozenset({"analysis_id", "recipient_role"}),
    ),
    "body_analysis_completed": NotificationCopy(
        title="خبر تازه از فیتیشن",
        body="یه نتیجه تازه آماده‌ست. برای دیدنش فیتیشن رو باز کن.",
        channel_id="fitician-health",
        allowed_data_keys=frozenset({"analysis_id"}),
    ),
    "body_analysis_failed": NotificationCopy(
        title="خبر تازه از فیتیشن",
        body="این بار درخواستت کامل نشد. توی فیتیشن دوباره امتحان کن.",
        channel_id="fitician-health",
        allowed_data_keys=frozenset({"analysis_id"}),
    ),
    "food_photo_analysis_completed": NotificationCopy(
        title="تحلیل غذا آماده است",
        body="نتیجه عکس غذات آماده‌ست. قبل از ثبت، بررسیش کن.",
        channel_id="fitician-nutrition",
        allowed_data_keys=frozenset({"estimate_id"}),
    ),
    "food_photo_analysis_failed": NotificationCopy(
        title="تحلیل غذا کامل نشد",
        body="نتونستیم عکس غذا رو تحلیل کنیم. دوباره امتحان کن.",
        channel_id="fitician-nutrition",
        allowed_data_keys=frozenset({"estimate_id"}),
    ),
    "weekly_check_in_due": NotificationCopy(
        title="یادآوری فیتیشن",
        body="این هفته چطور گذشت؟ گزارش هفتگی‌ات رو ثبت کن.",
        channel_id="fitician-reminders",
        allowed_data_keys=frozenset({"cycle_id", "week_number"}),
    ),
    "cycle_completion_feedback_due": NotificationCopy(
        title="یادآوری فیتیشن",
        body="دوره تمرینی‌ات تموم شد. بگو چطور گذشت تا برای دوره بعد بازخوردت رو داشته باشیم.",
        channel_id="fitician-reminders",
        allowed_data_keys=frozenset({"cycle_id"}),
    ),
    "physician_plan_approved": NotificationCopy(
        title="تصمیم جدید",
        body="یه خبر تازه درباره برنامه‌ات داری. جزئیات رو توی فیتیشن ببین.",
        channel_id="fitician-health",
        allowed_data_keys=frozenset({"plan_id", "action"}),
    ),
    "physician_changes_requested": NotificationCopy(
        title="تصمیم جدید",
        body="یه خبر تازه درباره برنامه‌ات داری. جزئیات رو توی فیتیشن ببین.",
        channel_id="fitician-health",
        allowed_data_keys=frozenset({"plan_id", "action"}),
    ),
    "physician_plan_rejected": NotificationCopy(
        title="تصمیم جدید",
        body="یه خبر تازه درباره برنامه‌ات داری. جزئیات رو توی فیتیشن ببین.",
        channel_id="fitician-health",
        allowed_data_keys=frozenset({"plan_id", "action"}),
    ),
    "physician_labs_requested": NotificationCopy(
        title="اقدام لازم",
        body="برای ادامه بررسی، به اطلاعات بیشتری نیاز داریم. جزئیات رو توی فیتیشن ببین.",
        channel_id="fitician-health",
        allowed_data_keys=frozenset({"plan_id"}),
    ),
}


PREFERENCE_FIELDS: dict[str, str] = {
    "messages": "messages",
    "training_reminders": "training_reminders",
    "nutrition_reminders": "nutrition_reminders",
    "return_reminders": "return_reminders",
    "approved_plans": "approved_plans",
    "required_reviews": "required_reviews",
    "body_analysis": "body_analysis",
    "cycle_reminders": "cycle_reminders",
    "physician_decisions": "physician_decisions",
    "nutrition_updates": "nutrition_updates",
}


def build_notification_payload(
    event_type: str,
    *,
    data: Mapping[str, object] | None = None,
) -> dict[str, object]:
    copy = _COPY.get(event_type)
    if copy is None:
        raise NotificationContentError(f"Unsupported notification event: {event_type}")

    safe_data: dict[str, str] = {"event_type": event_type}
    for key, value in (data or {}).items():
        if key not in copy.allowed_data_keys:
            raise NotificationContentError(f"Unsupported notification data key: {key}")
        if key == "recipient_role" and value not in {"coach", "doctor", "physician"}:
            raise NotificationContentError(f"Unsupported notification recipient role: {value}")
        if isinstance(value, UUID):
            safe_data[key] = str(value)
        elif isinstance(value, (str, int, bool)):
            safe_data[key] = str(value)
        else:
            raise NotificationContentError(f"Unsupported notification data value: {key}")
    return {
        "title": copy.title,
        "body": copy.body,
        "channel_id": copy.channel_id,
        "data": safe_data,
    }
