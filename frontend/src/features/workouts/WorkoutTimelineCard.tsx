import { formatIsoDate, formatPersianDateWithWeekday } from "@fitician/core";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { AppErrorNotice } from "../../shared/AppErrorNotice";
import { PersianDatePicker } from "../../shared/PersianDatePicker";
import { bilingualCopy } from "../../shared/useBilingualCopy";
import type { ProgramTimelineToday, TimelineWorkoutSession } from "../programTimeline/types";

export type TimelineAction = "start" | "complete" | "skip" | "reschedule";

function formatTimelineDate(value: string, isEnglish: boolean): string {
  return isEnglish ? formatIsoDate(value, "en-US") : formatPersianDateWithWeekday(value);
}

export function WorkoutTimelineCard({
  timeline,
  isEnglish,
  startDate,
  action,
  actionError,
  onStartDateChange,
  onStart,
  onComplete,
  onSkip,
  onReschedule,
}: {
  timeline: ProgramTimelineToday;
  isEnglish: boolean;
  startDate: string;
  action: TimelineAction | null;
  actionError: unknown | null;
  onStartDateChange: (value: string) => void;
  onStart: () => void;
  onComplete: (sessionId: string) => void;
  onSkip: (sessionId: string) => void;
  onReschedule: (sessionId: string, scheduledDate: string) => void;
}) {
  const { t } = useTranslation();
  const l = bilingualCopy(isEnglish);
  const workout = timeline.workout;
  const focusSession = workout.state === "overdue"
    ? workout.overdue_session
    : workout.today_session;
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState(timeline.local_date);
  const nextSession = workout.next_session;
  const formatDate = (value: string) => formatTimelineDate(value, isEnglish);

  function sessionDescription(session: TimelineWorkoutSession): string {
    return t("workoutPlan.nextSessionDetails", {
      date: formatDate(session.scheduled_date),
      session: session.session_number,
      title: isEnglish ? session.title_en : session.title_fa,
    });
  }

  function renderNextSession() {
    if (nextSession === null || nextSession === undefined) return null;
    return (
      <p className="workout-timeline-card__next">
        <strong>{t("workoutPlan.nextSession")}</strong> {sessionDescription(nextSession)}
      </p>
    );
  }

  function renderSessionMeta(session: TimelineWorkoutSession) {
    return (
      <p className="workout-timeline-card__meta">
        {t("workoutPlan.sessionWeek", {
          session: session.session_number,
          week: session.week_number,
          total: workout.duration_weeks ?? "—",
        })}
        {" · "}
        {isEnglish ? session.title_en : session.title_fa}
      </p>
    );
  }

  return (
    <section className={"workout-timeline-card workout-timeline-card--" + workout.state} aria-live="polite">
      <div className="workout-timeline-card__heading">
        <div>
          <p className="eyebrow eyebrow--accent">{t("workoutPlan.programTimelineEyebrow")}</p>
          <h2 className="fitician-display">
            {workout.state === "ready_to_start" && t("workoutPlan.programReady")}
            {workout.state === "scheduled_start" && t("workoutPlan.programScheduled")}
            {workout.state === "workout_today" && t("workoutPlan.todayWorkout")}
            {workout.state === "rest_day" && t("workoutPlan.restDay")}
            {workout.state === "overdue" && t("workoutPlan.overdueSession")}
            {workout.state === "completed_today" && t("workoutPlan.sessionCompletedToday")}
            {workout.state === "legacy_cycle" && t("workoutPlan.legacyTrackingUnavailable")}
            {workout.state === "cycle_completed" && t("workoutPlan.cycleCompleted")}
          </h2>
        </div>
        {workout.current_week !== null && workout.current_week !== undefined && workout.duration_weeks !== null && workout.duration_weeks !== undefined && (
          <span className="workout-timeline-card__week">
            {t("workoutPlan.weekProgress", { current: workout.current_week, total: workout.duration_weeks })}
          </span>
        )}
      </div>

      {workout.state === "ready_to_start" && (
        <div className="workout-timeline-card__start">
          <PersianDatePicker
            ariaLabel={t("workoutPlan.startDate")}
            label={t("workoutPlan.startDate")}
            onChange={onStartDateChange}
            value={startDate}
          />
          <button className="workout-timeline-card__primary" type="button" disabled={action !== null || startDate === ""} onClick={onStart}>
            {action === "start" ? t("workoutPlan.starting") : t("workoutPlan.startProgram")}
          </button>
        </div>
      )}

      {workout.state === "scheduled_start" && workout.start_date !== null && workout.start_date !== undefined && (
        <p>{t("workoutPlan.programStartsOn", { date: formatDate(workout.start_date) })}</p>
      )}

      {workout.state === "workout_today" && focusSession !== null && focusSession !== undefined && (
        <>
          {renderSessionMeta(focusSession)}
          <button className="workout-timeline-card__primary" type="button" disabled={action !== null} onClick={() => onComplete(focusSession.id)}>
            {action === "complete" ? t("workoutPlan.savingSession") : t("workoutPlan.completeWorkout")}
          </button>
        </>
      )}

      {workout.state === "overdue" && focusSession !== null && focusSession !== undefined && (
        <>
          <p>{t("workoutPlan.originallyScheduled", { date: formatDate(focusSession.scheduled_date) })}</p>
          {renderSessionMeta(focusSession)}
          <div className="workout-timeline-card__actions">
            <button className="workout-timeline-card__primary" type="button" disabled={action !== null} onClick={() => onReschedule(focusSession.id, timeline.local_date)}>
              {action === "reschedule" ? t("workoutPlan.savingSession") : t("workoutPlan.doToday")}
            </button>
            <button type="button" disabled={action !== null} onClick={() => setRescheduleOpen((open) => !open)}>
              {t("workoutPlan.reschedule")}
            </button>
            <button type="button" disabled={action !== null} onClick={() => onSkip(focusSession.id)}>
              {action === "skip" ? t("workoutPlan.savingSession") : t("workoutPlan.skipSession")}
            </button>
          </div>
          {rescheduleOpen && (
            <div className="workout-timeline-card__reschedule">
              <PersianDatePicker
                ariaLabel={t("workoutPlan.rescheduleDate")}
                label={t("workoutPlan.rescheduleDate")}
                min={workout.start_date ?? undefined}
                onChange={setRescheduleDate}
                value={rescheduleDate}
              />
              <button className="workout-timeline-card__primary" type="button" disabled={action !== null || rescheduleDate === ""} onClick={() => onReschedule(focusSession.id, rescheduleDate)}>
                {t("workoutPlan.applyReschedule")}
              </button>
            </div>
          )}
        </>
      )}

      {workout.state === "rest_day" && <p>{l("امروز تمرین نداری؛ برای ریکاوری وقت بگذار.", "No workout is scheduled today; use the day to recover.")}</p>}
      {(workout.state === "rest_day" || workout.state === "completed_today" || workout.state === "overdue") && renderNextSession()}
      {workout.state === "legacy_cycle" && <p>{l("اطلاعات دوره و چک‌این هفتگی همچنان در دسترس است.", "Your cycle summary and weekly check-in are still available.")}</p>}
      {workout.state === "cycle_completed" && <p>{l("برای ادامه، برنامه بعدی‌ات رو انتخاب کن یا یه برنامه تازه بساز.", "Choose or prepare your next plan to continue.")}</p>}
      <AppErrorNotice
        audience="member"
        context="workout"
        error={actionError}
        locale={isEnglish ? "en" : "fa"}
      />
    </section>
  );
}
