import { NotificationsLink } from "../communication/NotificationsLink";
import { ConversationPanel } from "../communication/ConversationPanel";
import { PrivateReviewVideoPlayer } from "../workouts/PrivateReviewVideoPlayer";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import {
  createCommunicationApi,
  createMessageRequestId,
  formatTehranDateTime,
  formatTehranTime,
  groupWorkoutReviewQueue,
  reviewDisclosureDefaultExpanded,
  reviewDisclosureKeys,
} from "@fitician/core";
import type { components } from "@fitician/core";

import { AccountPrivacyLinks } from "../accountDeletion/AccountPrivacyLinks";
import { useMobileAuth } from "../auth/MobileAuthProvider";
import { coachKeys } from "../data/queryKeys";
import { connectivityMonitor, type ConnectivityStatus } from "../platform/connectivity";
import { useAndroidBackHandler } from "../ui/navigation/BackBehaviorProvider";
import {
  Button,
  Card,
  DisclosureCard,
  EmptyState,
  Notice,
  PageHeading,
  SegmentedControl,
  ReviewQueueGroupHeader,
  Sheet,
  Skeleton,
  TextField,
} from "../ui/components";
import { Screen } from "../ui/layout";
import { ReviewProfileSummaryCard } from "../ui/ReviewProfileSummaryCard";
import { getMobileViewState, type MobileViewState } from "../ui/requestState";
import { fiticianTokens } from "../ui/tokens";
import {
  createCoachWorkoutReviewApi,
  type CoachReviewWeeklyCheckIn,
  type CoachWorkoutReviewApi,
  type CoachWorkoutReviewDetail,
  type CoachWorkoutReviewView,
} from "./coachWorkoutReviewApi";
import type { WorkoutReviewVideoItem } from "../workouts/workoutReviewApi";
import {
  coachReviewErrorMessage,
  coachReviewStatusLabel,
  getCoachDraft,
  hasRequiredRejectionExplanation,
  isCoachReviewReadOnly,
} from "./coachWorkoutReviewModel";

type CoachDraft = ReturnType<typeof getCoachDraft>;
type CoachDraftDay = CoachDraft["days"][number];
type CoachDraftExercise = CoachDraftDay["exercises"][number];
type CoachExerciseOption = CoachWorkoutReviewDetail["exercise_options"][number];
type CoachTemplateSelection = NonNullable<CoachWorkoutReviewDetail["template_selection"]>;

const queueViews: readonly CoachWorkoutReviewView[] = ["pending", "mine", "approved"];

export function CoachWorkoutReviewScreen() {
  const auth = useMobileAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const connectivityStatus = useConnectivityStatus();
  const api = useMemo(() => createCoachWorkoutReviewApi(auth.request), [auth.request]);
  const [view, setView] = useState<CoachWorkoutReviewView>("pending");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<CoachDraft | null>(null);
  const [rejectionExplanation, setRejectionExplanation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const queueQuery = useQuery({
    queryFn: () => api.list(view),
    queryKey: coachKeys.list(view),
  });
  const detailQuery = useQuery({
    enabled: selectedId !== null,
    queryFn: () => api.get(selectedId as string),
    queryKey: coachKeys.detail(selectedId ?? "selected"),
  });
  const queueState = getMobileViewState(queueQuery, {
    audience: "coach",
    context: "specialist_review",
    connectivityStatus,
    isEmpty: (data) => data.length === 0,
  });
  const detailState = getMobileViewState(detailQuery, {
    audience: "coach",
    context: "specialist_review",
    connectivityStatus,
  });
  const selected = viewData(detailState);
  const offline = connectivityStatus === "offline";
  const readOnly = selected === undefined
    ? offline
    : isCoachReviewReadOnly(selected.status, offline);

  function clearSelectedReview() {
    setSelectedId(null);
    setDraft(null);
    setRejectionExplanation("");
  }

  function goBack(): boolean {
    if (selectedId !== null) {
      clearSelectedReview();
      return true;
    }
    router.back();
    return true;
  }

  useAndroidBackHandler("wizard", goBack);

  useEffect(() => {
    if (selected === undefined) return;
    setDraft(getCoachDraft(selected));
    setRejectionExplanation("");
    setError(null);
    setMessage(null);
  }, [selected?.draft_revision, selected?.id]);

  useEffect(() => {
    if (selected?.status !== "claimed" || offline) return undefined;
    const timer = setInterval(() => {
      void api.renew(selected.id)
        .then((updated) => queryClient.setQueryData(coachKeys.detail(selected.id), updated))
        .catch((requestError) => setError(coachReviewErrorMessage(requestError)));
    }, 8 * 60 * 1000);
    return () => clearInterval(timer);
  }, [api, offline, queryClient, selected?.id, selected?.status]);

  async function openReview(reviewId: string, status: CoachWorkoutReviewView | "claimed") {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const detail = status === "pending"
        ? await api.claim(reviewId)
        : await api.get(reviewId);
      queryClient.setQueryData(coachKeys.detail(reviewId), detail);
      setSelectedId(reviewId);
      if (status === "pending") setView("mine");
    } catch (requestError) {
      setError(coachReviewErrorMessage(requestError));
      await queueQuery.refetch();
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft() {
    if (selected === undefined || draft === null || readOnly) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await api.saveDraft(selected.id, draft);
      queryClient.setQueryData(coachKeys.detail(selected.id), updated);
      setMessage("پیش‌نویس با موفقیت ذخیره شد.");
    } catch (requestError) {
      setError(coachReviewErrorMessage(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function decide(decision: "submit" | "reject") {
    if (selected === undefined || readOnly) return;
    if (decision === "reject" && !hasRequiredRejectionExplanation(rejectionExplanation)) {
      setError("برای رد برنامه، توضیح اصلاحات الزامی است.");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const latest = await api.get(selected.id);
      if (latest.draft_revision !== selected.draft_revision) {
        queryClient.setQueryData(coachKeys.detail(selected.id), latest);
        setError("نسخهٔ پرونده تغییر کرده است؛ پیش‌نویس جدید را بررسی کن.");
        return;
      }
      const updated = decision === "submit"
        ? await api.submitForMember(selected.id, latest.draft_revision)
        : await api.reject(selected.id, latest.draft_revision, rejectionExplanation.trim());
      queryClient.setQueryData(coachKeys.detail(selected.id), updated);
      setMessage(decision === "submit" ? "پیشنهاد برای تأیید کاربر ارسال شد." : "برنامه برای اصلاح برگشت داده شد.");
      await queueQuery.refetch();
    } catch (requestError) {
      setError(coachReviewErrorMessage(requestError));
    } finally {
      setBusy(false);
    }
  }

  function updateExercise(
    dayIndex: number,
    exerciseIndex: number,
    patch: Partial<CoachDraftExercise>,
  ) {
    setDraft((current) => current === null ? current : {
      ...current,
      days: current.days.map((day, currentDayIndex) => currentDayIndex !== dayIndex
        ? day
        : {
            ...day,
            exercises: day.exercises.map((exercise, currentExerciseIndex) =>
              currentExerciseIndex === exerciseIndex ? { ...exercise, ...patch } : exercise,
            ),
      }),
    });
  }

  function updateExerciseSelection(
    dayIndex: number,
    exerciseIndex: number,
    exerciseId: string,
  ) {
    const option = selected?.exercise_options.find((item) => item.id === exerciseId);
    if (option === undefined) return;
    if (option.prescription_mode === "duration") {
      updateExercise(dayIndex, exerciseIndex, {
        duration_min_seconds: option.duration_min_seconds ?? null,
        duration_max_seconds: option.duration_max_seconds ?? null,
        exercise_id: exerciseId,
        prescription_mode: "duration",
        reps_min: null,
        reps_max: null,
        rir: null,
      });
      return;
    }
    updateExercise(dayIndex, exerciseIndex, {
      duration_min_seconds: null,
      duration_max_seconds: null,
      exercise_id: exerciseId,
      prescription_mode: "reps",
      reps_min: 8,
      reps_max: 12,
      rir: 2,
    });
  }

  function updateDay(dayIndex: number, patch: Partial<CoachDraftDay>) {
    setDraft((current) => current === null ? current : {
      ...current,
      days: current.days.map((day, currentDayIndex) => currentDayIndex === dayIndex
        ? { ...day, ...patch }
        : day),
    });
  }

  function addDay() {
    if (selected === undefined || busy) return;
    const option = selected.exercise_options[0];
    if (option === undefined) return;
    setDraft((current) => {
      if (current === null || current.days.length >= 6) return current;
      const dayNumber = current.days.length + 1;
      return {
        ...current,
        days: [
          ...current.days,
          {
            day_number: dayNumber,
            exercises: [createDraftExercise(option, 1)],
            title_en: `Workout day ${dayNumber}`,
            title_fa: `روز تمرین ${faNumber(dayNumber)}`,
          },
        ],
      };
    });
  }

  function removeDay(dayIndex: number) {
    if (busy) return;
    setDraft((current) => {
      if (current === null || current.days.length <= 1) return current;
      return { ...current, days: normalizeDraftDays(current.days.filter((_, index) => index !== dayIndex)) };
    });
  }

  function moveDay(dayIndex: number, direction: -1 | 1) {
    if (busy) return;
    setDraft((current) => {
      if (current === null) return current;
      const targetIndex = dayIndex + direction;
      if (targetIndex < 0 || targetIndex >= current.days.length) return current;
      return { ...current, days: normalizeDraftDays(moveItem(current.days, dayIndex, targetIndex)) };
    });
  }

  function addExercise(dayIndex: number) {
    if (selected === undefined || busy) return;
    const option = selected.exercise_options[0];
    if (option === undefined) return;
    setDraft((current) => {
      const day = current?.days[dayIndex];
      if (current === null || day === undefined || day.exercises.length >= 10) return current;
      const exercises = [...day.exercises, createDraftExercise(option, day.exercises.length + 1)];
      return {
        ...current,
        days: current.days.map((candidate, index) => index === dayIndex ? { ...candidate, exercises } : candidate),
      };
    });
  }

  function removeExercise(dayIndex: number, exerciseIndex: number) {
    if (busy) return;
    setDraft((current) => {
      const day = current?.days[dayIndex];
      if (current === null || day === undefined || day.exercises.length <= 1) return current;
      return {
        ...current,
        days: current.days.map((candidate, index) => index !== dayIndex
          ? candidate
          : { ...candidate, exercises: normalizeDraftExercises(candidate.exercises.filter((_, itemIndex) => itemIndex !== exerciseIndex)) }),
      };
    });
  }

  function moveExercise(dayIndex: number, exerciseIndex: number, direction: -1 | 1) {
    if (busy) return;
    setDraft((current) => {
      const day = current?.days[dayIndex];
      if (current === null || day === undefined) return current;
      const targetIndex = exerciseIndex + direction;
      if (targetIndex < 0 || targetIndex >= day.exercises.length) return current;
      return {
        ...current,
        days: current.days.map((candidate, index) => index !== dayIndex
          ? candidate
          : { ...candidate, exercises: normalizeDraftExercises(moveItem(candidate.exercises, exerciseIndex, targetIndex)) }),
      };
    });
  }

  return (
    <Screen contentWidth="reading">
      <NotificationsLink />
      <PageHeading
        action={<Button label="بازگشت" onPress={goBack} variant="ghost" />}
        eyebrow="میز کار مربی"
        supportingText="نسخه اولیه فعال می‌ماند تا نسخه تو با اعتبارسنجی کامل تأیید شود."
        title="بازبینی برنامه‌های تمرینی"
      />

      <ReviewLeaseCard leaseExpiresAt={selected?.lease_expires_at ?? null} />

      {offline ? <Notice message="حالت آفلاین فعال است؛ پرونده‌ها فقط برای مشاهده هستند." variant="offline" /> : null}
      {error ? <Notice message={error} variant="danger" /> : null}
      {message ? <Notice message={message} variant="success" /> : null}

      <SegmentedControl
        accessibilityLabel="صف‌های بازبینی"
        disabled={busy}
        onChange={(value) => {
          setView(value as CoachWorkoutReviewView);
          clearSelectedReview();
        }}
        options={queueViews.map((item) => ({ label: queueLabel(item), value: item }))}
        selectedValue={view}
      />

      <View style={styles.workspace}>
        {selectedId === null ? (
          <View style={styles.queue}>
            <Text style={styles.sectionTitle}>صف پرونده‌ها</Text>
            <QueueState
              onRetry={() => void queueQuery.refetch()}
              onSelect={openReview}
              selectedId={selectedId}
              state={queueState}
              view={view}
            />
          </View>
        ) : null}
        {selectedId !== null ? (
          <View style={styles.detail}>
            {selected === undefined && detailState.status === "loading" ? <Skeleton height={240} /> : null}
            {selected === undefined && detailState.status === "offline" ? (
              <Notice message="جزئیات این پرونده در حافظهٔ فعلی نیست." variant="offline" />
            ) : null}
            {selected === undefined && detailState.status === "error" ? (
              <Notice actionLabel="تلاش دوباره" message={detailState.error.message} onAction={() => void detailQuery.refetch()} variant="danger" />
            ) : null}
          {selected !== undefined && <ConversationPanel kind="workout" reviewId={selected.id} />}
            {selected !== undefined && draft !== null ? (
              <CoachReviewDetail
                api={api}
                busy={busy}
                detail={selected}
                draft={draft}
                offline={offline}
                onAddDay={addDay}
                onAddExercise={addExercise}
                onDayChange={updateDay}
                onDayMove={moveDay}
                onDayRemove={removeDay}
                onSubmit={() => void decide("submit")}
                onDraftChange={setDraft}
                onExerciseChange={updateExercise}
                onExerciseMove={moveExercise}
                onExerciseRemove={removeExercise}
                onExerciseSelection={updateExerciseSelection}
                onReject={() => void decide("reject")}
                onRejectionExplanationChange={setRejectionExplanation}
                onSave={() => void saveDraft()}
                readOnly={readOnly}
                rejectionExplanation={rejectionExplanation}
              />
            ) : null}
          </View>
        ) : null}
      </View>
      <AccountPrivacyLinks />
    </Screen>
  );
}

function QueueState({
  onRetry,
  onSelect,
  selectedId,
  state,
  view,
}: {
  readonly onRetry: () => void;
  readonly onSelect: (reviewId: string, status: CoachWorkoutReviewView | "claimed") => void;
  readonly selectedId: string | null;
  readonly state: MobileViewState<components["schemas"]["WorkoutReviewQueueItemResponse"][]>;
  readonly view: CoachWorkoutReviewView;
}) {
  if (state.status === "loading") return <Skeleton height={180} />;
  if (state.status === "error" && state.data === undefined) {
    return <Notice actionLabel="تلاش دوباره" message={state.error.message} onAction={onRetry} variant="danger" />;
  }
  if (state.status === "offline" && state.data === undefined) {
    return <Notice message="صف بازبینی در این حالت آفلاین در دسترس نیست." variant="offline" />;
  }
  const items = state.data ?? [];
  if (items.length === 0) return <EmptyState title="این صف خالی است" />;
  const groups = groupWorkoutReviewQueue(
    items,
    new Date().toISOString(),
    view === "approved" ? "approved_at" : "created_at",
  );
  return (
    <View style={styles.queueItems}>
      {state.status === "offline" ? <Notice message="فهرست نمایش‌داده‌شده آخرین دادهٔ دریافت‌شده است." variant="offline" /> : null}
      {groups.map((group) => (
        <View key={group.key} style={styles.queueGroup}>
          <ReviewQueueGroupHeader group={group}>
            <View style={styles.queueGroupItems}>
              {group.items.map((item) => (
                <Card key={item.id} style={selectedId === item.id ? styles.selectedCard : styles.queueCard} variant={selectedId === item.id ? "raised" : "interactive"}>
                  <Text style={styles.memberName}>{item.member_display_name ?? "کاربر فیتیشین"}</Text>
                  <Text style={styles.queueMeta}>{humanize(item.fitness_goal)} · {humanize(item.experience_level)}</Text>
                  <Text style={styles.sentAt}>ارسال‌شده: {formatTehranDateTime(item.created_at)}</Text>
                  {item.approved_at ? <Text style={styles.approvedAt}>تاریخ تأیید: {formatTehranDateTime(item.approved_at)}</Text> : null}
                  <Text style={styles.status}>{coachReviewStatusLabel(item.status)}</Text>
                  <Button
                    disabled={state.status === "offline"}
                    label={item.status === "pending" ? "شروع بازبینی" : "مشاهده پرونده"}
                    onPress={() => onSelect(item.id, item.status === "pending" ? "pending" : view)}
                    variant="secondary"
                  />
                </Card>
              ))}
            </View>
          </ReviewQueueGroupHeader>
        </View>
      ))}
    </View>
  );
}

function CoachReviewDetail({
  api,
  busy,
  detail,
  draft,
  offline,
  onAddDay,
  onAddExercise,
  onDayChange,
  onDayMove,
  onDayRemove,
  onSubmit,
  onDraftChange,
  onExerciseChange,
  onExerciseMove,
  onExerciseRemove,
  onExerciseSelection,
  onReject,
  onRejectionExplanationChange,
  onSave,
  readOnly,
  rejectionExplanation,
}: {
  readonly api: CoachWorkoutReviewApi;
  readonly busy: boolean;
  readonly detail: CoachWorkoutReviewDetail;
  readonly draft: CoachDraft;
  readonly offline: boolean;
  readonly onAddDay: () => void;
  readonly onAddExercise: (dayIndex: number) => void;
  readonly onDayChange: (dayIndex: number, patch: Partial<CoachDraftDay>) => void;
  readonly onDayMove: (dayIndex: number, direction: -1 | 1) => void;
  readonly onDayRemove: (dayIndex: number) => void;
  readonly onSubmit: () => void;
  readonly onDraftChange: (draft: CoachDraft) => void;
  readonly onExerciseChange: (dayIndex: number, exerciseIndex: number, patch: Partial<CoachDraftExercise>) => void;
  readonly onExerciseMove: (dayIndex: number, exerciseIndex: number, direction: -1 | 1) => void;
  readonly onExerciseRemove: (dayIndex: number, exerciseIndex: number) => void;
  readonly onExerciseSelection: (dayIndex: number, exerciseIndex: number, exerciseId: string) => void;
  readonly onReject: () => void;
  readonly onRejectionExplanationChange: (value: string) => void;
  readonly onSave: () => void;
  readonly readOnly: boolean;
  readonly rejectionExplanation: string;
}) {
  const sourceSummary = sourcePlanSummary(detail.source_plan);
  return (
    <View style={styles.detailContent}>
      <View style={styles.detailHeader}>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>پروندهٔ برنامه</Text>
          <View style={styles.memberIdentity}>
            <Text style={styles.detailTitle}>{detail.member_display_name ?? "کاربر فیتیشین"}</Text>
            <MemberAvatar label={detail.member_display_name ?? "کاربر فیتیشین"} />
          </View>
        </View>
        <Text style={styles.status}>{coachReviewStatusLabel(detail.status)}</Text>
      </View>

      <View style={styles.profileStrip}>
        <ProfileMetric label="هدف" value={humanize(detail.fitness_goal)} />
        <ProfileMetric label="سابقه" value={humanize(detail.experience_level)} />
        <ProfileMetric label="مدت" value={sourceSummary.durationWeeks === null ? "ثبت نشده" : `${faNumber(sourceSummary.durationWeeks)} هفته`} />
      </View>

      <ReviewProfileSummaryCard summary={detail.profile_summary} />

      {detail.template_selection ? <TemplateSelectionAudit selection={detail.template_selection} /> : null}

      <View style={styles.versionLabels}>
        <Text style={styles.versionLabel}>نسخه اولیه — فقط خواندنی</Text>
        <Text style={styles.versionLabelActive}>
          {readOnly
            ? detail.status === "awaiting_member_acceptance" ? "پیشنهاد ارسال‌شده برای کاربر" : "نسخه تأییدشده"
            : `پیش‌نویس مربی · نسخه ${faNumber(detail.draft_revision)}`}
        </Text>
      </View>

      <Card style={styles.summaryCard}>
        <Text style={styles.sectionTitle}>خلاصهٔ برنامه</Text>
        <Text style={styles.body}>روزها: {faNumber(sourceSummary.days)} · مدت: {sourceSummary.durationWeeks === null ? "ثبت نشده" : `${faNumber(sourceSummary.durationWeeks)} هفته`}</Text>
        {detail.coach_quality_metrics ? (
          <Text style={styles.muted}>وضعیت اعتبارسنجی: {validationStatusLabel(detail.coach_quality_metrics.hard_validation_status)}</Text>
        ) : null}
      </Card>

      {readOnly ? <Notice message="این پرونده در حالت فقط‌خواندنی نمایش داده می‌شود." variant="info" /> : null}
      <View style={styles.structureHeading}>
        <Text style={styles.sectionTitle}>پیش‌نویس مربی · نسخه {faNumber(detail.draft_revision)}</Text>
        {!readOnly ? (
          <Button
            disabled={busy || draft.days.length >= 6 || detail.exercise_options.length === 0}
            label="افزودن روز"
            onPress={onAddDay}
            variant="secondary"
          />
        ) : null}
      </View>
      {draft.days.length === 0 ? <Notice message="پیش‌نویس برنامه در دسترس نیست." variant="warning" /> : null}
      {draft.days.map((day, dayIndex) => (
        <DisclosureCard
          defaultExpanded={reviewDisclosureDefaultExpanded(reviewDisclosureKeys.coachWorkoutDay)}
          icon="training"
          key={day.day_number}
          style={styles.dayCard}
          summary={`${day.title_fa ?? "بدون عنوان"} · ${faNumber(day.exercises.length)} حرکت`}
          title={`روز ${faNumber(day.day_number)}`}
        >
          <TextField
            editable={!readOnly && !busy}
            label="عنوان روز فارسی"
            onChangeText={(value) => onDayChange(dayIndex, { title_fa: value || null })}
            value={day.title_fa ?? ""}
          />
          <TextField
            editable={!readOnly && !busy}
            label="عنوان روز انگلیسی"
            onChangeText={(value) => onDayChange(dayIndex, { title_en: value || null })}
            textDirection="ltr"
            value={day.title_en ?? ""}
          />
          {!readOnly ? (
            <View style={styles.structureActions}>
              <Button
                disabled={busy || dayIndex === 0}
                label={`جابجایی روز ${faNumber(day.day_number)} به بالا`}
                onPress={() => onDayMove(dayIndex, -1)}
                variant="ghost"
              />
              <Button
                disabled={busy || dayIndex === draft.days.length - 1}
                label={`جابجایی روز ${faNumber(day.day_number)} به پایین`}
                onPress={() => onDayMove(dayIndex, 1)}
                variant="ghost"
              />
              <Button
                disabled={busy || draft.days.length <= 1}
                label={`حذف روز ${faNumber(day.day_number)}`}
                onPress={() => onDayRemove(dayIndex)}
                variant="danger"
              />
              <Button
                disabled={busy || day.exercises.length >= 10 || detail.exercise_options.length === 0}
                label={`افزودن حرکت به روز ${faNumber(day.day_number)}`}
                onPress={() => onAddExercise(dayIndex)}
                variant="secondary"
              />
            </View>
          ) : null}
          {day.exercises.map((exercise, exerciseIndex) => (
            <ReviewExerciseEditor
              canMoveDown={exerciseIndex < day.exercises.length - 1}
              canMoveUp={exerciseIndex > 0}
              canRemove={day.exercises.length > 1}
              disabled={readOnly || busy}
              exercise={exercise}
              key={`${day.day_number}-${exercise.order_index}`}
              options={detail.exercise_options}
              onChange={(patch) => onExerciseChange(dayIndex, exerciseIndex, patch)}
              onMoveDown={() => onExerciseMove(dayIndex, exerciseIndex, 1)}
              onMoveUp={() => onExerciseMove(dayIndex, exerciseIndex, -1)}
              onRemove={() => onExerciseRemove(dayIndex, exerciseIndex)}
              onSelect={(exerciseId) => onExerciseSelection(dayIndex, exerciseIndex, exerciseId)}
            />
          ))}
        </DisclosureCard>
      ))}

      <TextField
        editable={!readOnly && !busy}
        label="یادداشت مربی برای کاربر"
        multiline
        numberOfLines={4}
        onChangeText={(value) => onDraftChange({ ...draft, coach_note: value.trim() || null })}
        value={draft.coach_note ?? ""}
      />
      {!readOnly ? (
        <>
          <Button disabled={busy || draft.days.length === 0} label="ذخیرهٔ پیش‌نویس" loading={busy} onPress={onSave} variant="secondary" />
          <TextField
            editable={!busy}
            hint="برای رد برنامه، دلیل قابل اقدام برای اصلاح را بنویس."
            label="توضیح اصلاحات الزامی برای رد"
            multiline
            numberOfLines={4}
            onChangeText={onRejectionExplanationChange}
            value={rejectionExplanation}
          />
          <View style={styles.decisionRow}>
            <Button disabled={busy} label="برگشت برای اصلاح" onPress={onReject} variant="danger" />
            <Button disabled={busy || draft.days.length === 0} label="ارسال برای تأیید کاربر" onPress={onSubmit} />
          </View>
        </>
      ) : null}
      <CoachCaseFeedbackPanel
        api={api}
        canReply={!offline && detail.claimed_by_user_id !== null}
        reviewId={detail.id}
      />
    </View>
  );
}

function CoachCaseFeedbackPanel({
  api,
  canReply,
  reviewId,
}: {
  readonly api: CoachWorkoutReviewApi;
  readonly canReply: boolean;
  readonly reviewId: string;
}) {
  const auth = useMobileAuth();
  const commApi = useMemo(() => createCommunicationApi(auth.request), [auth.request]);
  const [checkIns, setCheckIns] = useState<CoachReviewWeeklyCheckIn[]>([]);
  const [videos, setVideos] = useState<WorkoutReviewVideoItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [checkInDrafts, setCheckInDrafts] = useState<Record<string, string>>({});
  const [videoDrafts, setVideoDrafts] = useState<Record<string, string>>({});
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!api.listCheckIns && !api.listVideos) return undefined;
    let active = true;
    setLoading(true);
    setError(null);
    void Promise.all([
      api.listCheckIns ? api.listCheckIns(reviewId).catch(() => []) : Promise.resolve([]),
      api.listVideos ? api.listVideos(reviewId).catch(() => []) : Promise.resolve([]),
    ])
      .then(([loadedCheckIns, loadedVideos]) => {
        if (!active) return;
        setCheckIns(loadedCheckIns);
        setVideos(loadedVideos);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [api, reviewId]);

  async function sendCheckInReply(checkInId: string) {
    const body = (checkInDrafts[checkInId] ?? "").trim();
    if (!body || !canReply || sendingKey !== null) return;
    setSendingKey(`checkin:${checkInId}`);
    setError(null);
    try {
      await commApi.send("workout", reviewId, body, createMessageRequestId(), { checkInId });
      setCheckInDrafts((current) => ({ ...current, [checkInId]: "" }));
      if (api.listCheckIns) setCheckIns(await api.listCheckIns(reviewId));
    } catch {
      setError("ثبت پاسخ چک‌این ناموفق بود.");
    } finally {
      setSendingKey(null);
    }
  }

  async function sendVideoReply(videoId: string) {
    const body = (videoDrafts[videoId] ?? "").trim();
    if (!body || !canReply || sendingKey !== null) return;
    setSendingKey(`video:${videoId}`);
    setError(null);
    try {
      await commApi.send("workout", reviewId, body, createMessageRequestId(), { videoSubmissionId: videoId });
      setVideoDrafts((current) => ({ ...current, [videoId]: "" }));
      if (api.listVideos) setVideos(await api.listVideos(reviewId));
    } catch {
      setError("ثبت پاسخ ویدئو ناموفق بود.");
    } finally {
      setSendingKey(null);
    }
  }

  if (!api.listCheckIns && !api.listVideos) return null;

  return (
    <View style={styles.feedbackSection} testID="coach-case-feedback-panel">
      {error ? <Notice message={error} variant="danger" /> : null}
      <Card style={styles.summaryCard}>
        <Text style={styles.sectionTitle}>چک‌این‌های هفتگی این برنامه</Text>
        {loading ? <Text style={styles.muted}>در حال دریافت…</Text> : null}
        {!loading && checkIns.length === 0 ? (
          <Text style={styles.muted}>چک‌این هفتگی برای این برنامه ثبت نشده است.</Text>
        ) : null}
        {checkIns.map((item) => (
          <View key={item.id} style={styles.feedbackItem} testID={`coach-checkin-${item.id}`}>
            <Text style={styles.memberName}>هفتهٔ {faNumber(item.week_number)} · {faNumber(item.sessions_completed)} جلسه</Text>
            {item.has_pain_or_limitation ? (
              <Text style={styles.muted}>درد/محدودیت: {item.pain_exercise_name_fa ?? ""} {item.pain_note ?? ""}</Text>
            ) : null}
            {item.note_optional ? <Text style={styles.body}>{item.note_optional}</Text> : null}
            {item.coach_replies.map((reply) => (
              <View key={reply.id} style={styles.feedbackReplyBox}>
                <Text style={styles.status}>پاسخ مربی</Text>
                <Text style={styles.body}>{reply.body}</Text>
              </View>
            ))}
            <TextField
              editable={canReply && sendingKey !== `checkin:${item.id}`}
              label={`پاسخ به چک‌این هفتهٔ ${faNumber(item.week_number)}`}
              maxLength={2000}
              multiline
              onChangeText={(value) => setCheckInDrafts((current) => ({ ...current, [item.id]: value }))}
              value={checkInDrafts[item.id] ?? ""}
            />
            <Button
              disabled={!canReply || sendingKey === `checkin:${item.id}` || !(checkInDrafts[item.id] ?? "").trim()}
              label="ثبت پاسخ"
              loading={sendingKey === `checkin:${item.id}`}
              onPress={() => void sendCheckInReply(item.id)}
              variant="secondary"
            />
          </View>
        ))}
      </Card>

      <Card style={styles.summaryCard}>
        <Text style={styles.sectionTitle}>ویدئوهای ارسالی کاربر</Text>
        {!loading && videos.length === 0 ? (
          <Text style={styles.muted}>ویدئویی برای این پرونده ارسال نشده است.</Text>
        ) : null}
        {videos.map((video) => (
          <View key={video.id} style={styles.feedbackItem} testID={`coach-video-${video.id}`}>
            <Text style={styles.memberName}>روز {faNumber(video.day_number)} · {video.exercise_name_fa}</Text>
            <Text style={styles.status}>{video.status === "reviewed" ? "پاسخ ثبت شد" : "در انتظار بررسی"}</Text>
            {video.member_note ? <Text style={styles.body}>{video.member_note}</Text> : null}
            <PrivateReviewVideoPlayer
              accessibilityLabel={`ویدئوی ${video.exercise_name_fa}`}
              contentPath={video.content_path}
              contentType={video.content_type}
              videoId={video.id}
            />
            {video.coach_replies.map((reply) => (
              <View key={reply.id} style={styles.feedbackReplyBox}>
                <Text style={styles.status}>پاسخ مربی</Text>
                <Text style={styles.body}>{reply.body}</Text>
              </View>
            ))}
            <TextField
              editable={canReply && sendingKey !== `video:${video.id}`}
              label={`پاسخ به ویدئوی ${video.exercise_name_fa}`}
              maxLength={2000}
              multiline
              onChangeText={(value) => setVideoDrafts((current) => ({ ...current, [video.id]: value }))}
              value={videoDrafts[video.id] ?? ""}
            />
            <Button
              disabled={!canReply || sendingKey === `video:${video.id}` || !(videoDrafts[video.id] ?? "").trim()}
              label="ثبت پاسخ"
              loading={sendingKey === `video:${video.id}`}
              onPress={() => void sendVideoReply(video.id)}
              variant="secondary"
            />
          </View>
        ))}
      </Card>
    </View>
  );
}

function ReviewExerciseEditor({
  canMoveDown,
  canMoveUp,
  canRemove,
  disabled,
  exercise,
  onChange,
  onMoveDown,
  onMoveUp,
  onRemove,
  onSelect,
  options,
}: {
  readonly canMoveDown: boolean;
  readonly canMoveUp: boolean;
  readonly canRemove: boolean;
  readonly disabled: boolean;
  readonly exercise: CoachDraftExercise;
  readonly onChange: (patch: Partial<CoachDraftExercise>) => void;
  readonly onMoveDown: () => void;
  readonly onMoveUp: () => void;
  readonly onRemove: () => void;
  readonly onSelect: (exerciseId: string) => void;
  readonly options: readonly CoachExerciseOption[];
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const selectedOption = options.find((option) => option.id === exercise.exercise_id);
  const durationMode = exercise.prescription_mode === "duration";
  const exerciseTitle = selectedOption === undefined
    ? `حرکت ${faNumber(exercise.order_index)}`
    : `حرکت ${faNumber(exercise.order_index)} · ${selectedOption.name_fa}`;

  return (
    <DisclosureCard
      defaultExpanded={reviewDisclosureDefaultExpanded(reviewDisclosureKeys.coachWorkoutExercise)}
      icon="training"
      summary={`${faNumber(exercise.sets)} ست`}
      title={exerciseTitle}
    >
      <>
        <View style={styles.exerciseEditor}>
          <View style={styles.exerciseActions}>
            <Button
              disabled={disabled || !canMoveUp}
              label={`بالا بردن حرکت ${faNumber(exercise.order_index)}`}
              onPress={onMoveUp}
              variant="ghost"
            />
            <Button
              disabled={disabled || !canMoveDown}
              label={`پایین بردن حرکت ${faNumber(exercise.order_index)}`}
              onPress={onMoveDown}
              variant="ghost"
            />
            <Button
              disabled={disabled || !canRemove}
              label={`حذف حرکت ${faNumber(exercise.order_index)}`}
              onPress={onRemove}
              variant="danger"
            />
          </View>
          <Pressable
            accessibilityLabel="انتخاب حرکت"
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={() => setPickerOpen(true)}
            style={styles.exercisePicker}
          >
            <Text style={styles.fieldLabel}>انتخاب حرکت</Text>
            <Text style={styles.exercisePickerValue}>{selectedOption?.name_fa ?? "حرکت انتخاب نشده"}</Text>
          </Pressable>
          <View style={styles.numberRow}>
            <TextField
              editable={!disabled}
              keyboardType="number-pad"
              label="ست"
              onChangeText={(value) => onChange({ sets: boundedNumber(value, exercise.sets, 1, 10) })}
              value={String(exercise.sets)}
            />
            {durationMode ? (
              <>
                <TextField
                  editable={!disabled}
                  keyboardType="number-pad"
                  label="حداقل ثانیه"
                  onChangeText={(value) => onChange({ duration_min_seconds: positiveNumber(value, exercise.duration_min_seconds ?? 1) })}
                  value={String(exercise.duration_min_seconds ?? "")}
                />
                <TextField
                  editable={!disabled}
                  keyboardType="number-pad"
                  label="حداکثر ثانیه"
                  onChangeText={(value) => onChange({ duration_max_seconds: positiveNumber(value, exercise.duration_max_seconds ?? 1) })}
                  value={String(exercise.duration_max_seconds ?? "")}
                />
              </>
            ) : (
              <>
                <TextField
                  editable={!disabled}
                  keyboardType="number-pad"
                  label="تکرار حداقل"
                  onChangeText={(value) => onChange({ reps_min: boundedNumber(value, exercise.reps_min ?? 1, 1, 100) })}
                  value={String(exercise.reps_min ?? "")}
                />
                <TextField
                  editable={!disabled}
                  keyboardType="number-pad"
                  label="تکرار حداکثر"
                  onChangeText={(value) => onChange({ reps_max: boundedNumber(value, exercise.reps_max ?? 1, 1, 100) })}
                  value={String(exercise.reps_max ?? "")}
                />
              </>
            )}
          </View>
          <View style={styles.numberRow}>
            {!durationMode ? (
              <TextField
                editable={!disabled}
                keyboardType="number-pad"
                label="RIR"
                onChangeText={(value) => onChange({ rir: boundedNumber(value, exercise.rir ?? 0, 0, 5) })}
                value={String(exercise.rir ?? "")}
              />
            ) : null}
            <TextField
              editable={!disabled}
              keyboardType="number-pad"
              label="استراحت به ثانیه"
              onChangeText={(value) => onChange({ rest_seconds: boundedNumber(value, exercise.rest_seconds, 0, 600) })}
              value={String(exercise.rest_seconds)}
            />
          </View>
          <TextField
            editable={!disabled}
            label="یادداشت فارسی حرکت"
            multiline
            numberOfLines={3}
            onChangeText={(value) => onChange({ notes_fa: value || null })}
            value={exercise.notes_fa ?? ""}
          />
          <TextField
            editable={!disabled}
            label="یادداشت انگلیسی حرکت"
            multiline
            numberOfLines={3}
            onChangeText={(value) => onChange({ notes_en: value || null })}
            textDirection="ltr"
            value={exercise.notes_en ?? ""}
          />
        </View>
        <Sheet
          closeLabel="بستن انتخاب حرکت"
          onClose={() => setPickerOpen(false)}
          title="انتخاب حرکت"
          visible={pickerOpen}
        >
          <Text style={styles.muted}>حرکت جایگزین را از گزینه‌های مجاز انتخاب کن.</Text>
          {options.map((option) => (
            <Pressable
              accessibilityLabel={option.name_fa}
              accessibilityRole="button"
              accessibilityState={{ selected: option.id === exercise.exercise_id }}
              key={option.id}
              onPress={() => {
                onSelect(option.id);
                setPickerOpen(false);
              }}
              style={styles.exerciseOption}
            >
              <Text style={styles.exerciseOptionFa}>{option.name_fa}</Text>
              <Text style={styles.exerciseOptionEn}>{option.name_en}</Text>
            </Pressable>
          ))}
        </Sheet>
      </>
    </DisclosureCard>
  );
}

function ReviewLeaseCard({ leaseExpiresAt }: { readonly leaseExpiresAt: string | null }) {
  return (
    <Card accessibilityLabel="زمان قفل بازبینی" style={styles.leaseCard} variant="hero">
      <View style={styles.leaseCopy}>
        <Text style={styles.eyebrow}>قفل بازبینی تا</Text>
        <Text style={styles.leaseValue}>{reviewLeaseLabel(leaseExpiresAt)}</Text>
      </View>
      <View style={styles.leaseIndicator} />
    </Card>
  );
}

function MemberAvatar({ label }: { readonly label: string }) {
  return (
    <View accessibilityLabel={`تصویر ${label}`} style={styles.avatar}>
      <Text style={styles.avatarText}>{label.trim().slice(0, 1) || "ف"}</Text>
    </View>
  );
}

function ProfileMetric({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <View style={styles.profileMetric}>
      <Text style={styles.profileMetricLabel}>{label}</Text>
      <Text style={styles.profileMetricValue}>{value}</Text>
    </View>
  );
}

function TemplateSelectionAudit({ selection }: { readonly selection: CoachTemplateSelection }) {
  const scores = [
    ["اولویت عضلانی", selection.score.priority],
    ["آنالیز بدن", selection.score.body_analysis],
    ["هدف", selection.score.goal],
    ["پیش‌فرض جنسیتی", selection.score.sex],
    ["ساختار متعادل", selection.score.fallback],
    ["مجموع", selection.score.total],
  ] as const;

  return (
    <DisclosureCard
      icon="training"
      summary={selection.explanation_fa}
      title="علت انتخاب برنامه"
    >
      <Text style={styles.body}>{selection.explanation_fa}</Text>
      <View style={styles.templateSlug}>
        <Text style={styles.muted}>قالب منتخب</Text>
        <Text style={styles.templateSlugValue}>{selection.selected_template}</Text>
      </View>
      <View style={styles.scoreGrid}>
        {scores.map(([label, value]) => (
          <View key={label} style={[styles.scoreItem, label === "مجموع" && styles.scoreItemTotal]}>
            <Text style={styles.scoreLabel}>{label}</Text>
            <Text style={styles.scoreValue}>{formatPersianNumber(value)}</Text>
          </View>
        ))}
      </View>
    </DisclosureCard>
  );
}

function sourcePlanSummary(value: Record<string, unknown>): { readonly days: number; readonly durationWeeks: number | null } {
  const days = value.days;
  const duration = value.plan_duration_weeks;
  return {
    days: Array.isArray(days) ? days.length : 0,
    durationWeeks: typeof duration === "number" ? duration : null,
  };
}

function viewData<TData>(state: MobileViewState<TData>): TData | undefined {
  return state.status === "loading" ? undefined : "data" in state ? state.data : undefined;
}

function positiveNumber(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function boundedNumber(value: string, fallback: number, minimum: number, maximum: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.min(maximum, Math.max(minimum, parsed))
    : fallback;
}

function createDraftExercise(option: CoachExerciseOption, orderIndex: number): CoachDraftExercise {
  const durationMode = option.prescription_mode === "duration";
  return {
    duration_max_seconds: durationMode ? option.duration_max_seconds ?? 60 : null,
    duration_min_seconds: durationMode ? option.duration_min_seconds ?? 30 : null,
    exercise_id: option.id,
    notes_en: null,
    notes_fa: null,
    order_index: orderIndex,
    prescription_mode: option.prescription_mode,
    reps_max: durationMode ? null : 12,
    reps_min: durationMode ? null : 8,
    rest_seconds: 90,
    rir: durationMode ? null : 2,
    sets: 3,
  };
}

function normalizeDraftDays(days: readonly CoachDraftDay[]): CoachDraftDay[] {
  return days.map((day, dayIndex) => ({
    ...day,
    day_number: dayIndex + 1,
    exercises: normalizeDraftExercises(day.exercises),
  }));
}

function normalizeDraftExercises(exercises: readonly CoachDraftExercise[]): CoachDraftExercise[] {
  return exercises.map((exercise, exerciseIndex) => ({
    ...exercise,
    order_index: exerciseIndex + 1,
  }));
}

function moveItem<T>(items: readonly T[], fromIndex: number, toIndex: number): T[] {
  const next = [...items];
  const [item] = next.splice(fromIndex, 1);
  if (item === undefined) return next;
  next.splice(toIndex, 0, item);
  return next;
}

function queueLabel(view: CoachWorkoutReviewView): string {
  if (view === "pending") return "در انتظار بررسی";
  if (view === "mine") return "در حال بررسی من";
  return "تأییدشده";
}

function humanize(value: string | null): string {
  const labels: Record<string, string> = {
    advanced: "پیشرفته",
    beginner: "مبتدی",
    build_muscle: "عضله‌سازی",
    intermediate: "متوسط",
    lose_weight: "کاهش وزن",
  };
  return value === null ? "ثبت نشده" : labels[value] ?? "ثبت نشده";
}

function validationStatusLabel(value: components["schemas"]["ValidationStatus"]): string {
  if (value === "VALID") return "تأییدشده";
  if (value === "VALID_WITH_CONSTRAINTS") return "تأییدشده با محدودیت";
  return "نیازمند بررسی";
}

function reviewLeaseLabel(value: string | null): string {
  if (value === null) return "بدون قفل فعال";
  try {
    return formatTehranTime(value);
  } catch {
    return "بدون قفل فعال";
  }
}

function formatPersianNumber(value: number): string {
  return value.toLocaleString("fa-IR", { useGrouping: false });
}

function faNumber(value: number): string {
  return formatPersianNumber(value);
}

function useConnectivityStatus(): ConnectivityStatus {
  const [status, setStatus] = useState<ConnectivityStatus>(connectivityMonitor.getSnapshot().status);
  useEffect(() => connectivityMonitor.subscribe((snapshot) => setStatus(snapshot.status)), []);
  return status;
}

const styles = StyleSheet.create({
  avatar: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.aqua,
    borderRadius: fiticianTokens.radii.pill,
    height: 48,
    justifyContent: "center",
    width: 48,
  },
  avatarText: {
    color: fiticianTokens.colors.canvas,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.h3,
    textAlign: "center",
    writingDirection: "rtl",
  },
  body: {
    color: fiticianTokens.colors.mist,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    lineHeight: 27,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  dayCard: { gap: fiticianTokens.spacing[3] },
  dayHeader: { alignItems: "center", flexDirection: "row", gap: fiticianTokens.spacing[3] },
  dayNumber: {
    color: fiticianTokens.colors.amber,
    fontFamily: fiticianTokens.typography.fontFamily.displayEnglish,
    fontSize: fiticianTokens.typography.fontSize.h3,
    fontWeight: fiticianTokens.typography.fontWeight.extraBold,
    writingDirection: "ltr",
  },
  dayTitle: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.h3,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  decisionRow: { flexDirection: "column", gap: fiticianTokens.spacing[2] },
  detail: { gap: fiticianTokens.spacing[4] },
  detailContent: { gap: fiticianTokens.spacing[4] },
  detailHeader: { alignItems: "center", flexDirection: "row", gap: fiticianTokens.spacing[3], justifyContent: "space-between" },
  detailTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.h2,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  exerciseActions: { gap: fiticianTokens.spacing[2] },
  exerciseEditor: {
    borderTopColor: fiticianTokens.colors.line,
    borderTopWidth: 1,
    gap: fiticianTokens.spacing[3],
    paddingTop: fiticianTokens.spacing[3],
  },
  exerciseOption: {
    borderBottomColor: fiticianTokens.colors.line,
    borderBottomWidth: 1,
    gap: fiticianTokens.spacing[1],
    minHeight: fiticianTokens.layout.minimumTouchTarget,
    paddingVertical: fiticianTokens.spacing[3],
  },
  exerciseOptionEn: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyEnglish,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "left",
    writingDirection: "ltr",
  },
  exerciseOptionFa: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  exercisePicker: {
    backgroundColor: fiticianTokens.colors.surfaceInteractive,
    borderColor: fiticianTokens.colors.lineStrong,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    gap: fiticianTokens.spacing[1],
    minHeight: fiticianTokens.layout.minimumTouchTarget,
    paddingHorizontal: fiticianTokens.spacing[4],
    paddingVertical: fiticianTokens.spacing[2],
  },
  exercisePickerValue: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  exerciseTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  eyebrow: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  headerCopy: { flex: 1, gap: fiticianTokens.spacing[2] },
  feedbackItem: {
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    gap: fiticianTokens.spacing[2],
    padding: fiticianTokens.spacing[3],
  },
  feedbackReplyBox: {
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.small,
    borderRightColor: fiticianTokens.colors.aqua,
    borderRightWidth: 2,
    borderWidth: 1,
    gap: fiticianTokens.spacing[1],
    padding: fiticianTokens.spacing[2],
  },
  feedbackSection: {
    gap: fiticianTokens.spacing[3],
  },
  fieldLabel: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  leaseCard: {
    alignItems: "stretch",
    flexDirection: "row",
    gap: fiticianTokens.spacing[3],
    minHeight: 72,
  },
  leaseCopy: { flex: 1, gap: fiticianTokens.spacing[1] },
  leaseIndicator: {
    backgroundColor: fiticianTokens.colors.aqua,
    borderRadius: fiticianTokens.radii.pill,
    width: 8,
  },
  leaseValue: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayEnglish,
    fontSize: fiticianTokens.typography.fontSize.h3,
    fontWeight: fiticianTokens.typography.fontWeight.extraBold,
    textAlign: "right",
    writingDirection: "ltr",
  },
  memberIdentity: { alignItems: "center", flexDirection: "row", gap: fiticianTokens.spacing[3] },
  memberName: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  muted: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 22,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  numberRow: { flexDirection: "row", gap: fiticianTokens.spacing[2] },
  profileMetric: {
    borderBottomColor: fiticianTokens.colors.line,
    borderTopColor: fiticianTokens.colors.line,
    borderTopWidth: 1,
    flex: 1,
    gap: fiticianTokens.spacing[1],
    minWidth: 96,
    paddingVertical: fiticianTokens.spacing[3],
  },
  profileMetricLabel: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  profileMetricValue: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  profileStrip: { flexDirection: "row", flexWrap: "wrap", gap: fiticianTokens.spacing[2] },
  queue: { gap: fiticianTokens.spacing[3] },
  queueCard: { gap: fiticianTokens.spacing[1] },
  queueGroup: { gap: fiticianTokens.spacing[2] },
  queueGroupItems: { gap: fiticianTokens.spacing[2] },
  queueItems: { gap: fiticianTokens.spacing[4] },
  queueMeta: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  sectionTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.h3,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  scoreGrid: { flexDirection: "row", flexWrap: "wrap", gap: fiticianTokens.spacing[2] },
  scoreItem: {
    backgroundColor: fiticianTokens.colors.surfaceInteractive,
    borderRadius: fiticianTokens.radii.small,
    flexBasis: "30%",
    flexGrow: 1,
    gap: fiticianTokens.spacing[1],
    minWidth: 84,
    padding: fiticianTokens.spacing[2],
  },
  scoreItemTotal: { backgroundColor: fiticianTokens.colors.amber },
  scoreLabel: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  scoreValue: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayEnglish,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.extraBold,
    textAlign: "right",
    writingDirection: "ltr",
  },
  selectedCard: { borderColor: fiticianTokens.colors.aqua },
  sentAt: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  approvedAt: {
    color: fiticianTokens.colors.success,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  status: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  structureActions: { gap: fiticianTokens.spacing[2] },
  structureHeading: { gap: fiticianTokens.spacing[3] },
  summaryCard: { gap: fiticianTokens.spacing[2] },
  templateSlug: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: fiticianTokens.spacing[2],
  },
  templateSlugValue: {
    color: fiticianTokens.colors.mist,
    fontFamily: fiticianTokens.typography.fontFamily.bodyEnglish,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "left",
    writingDirection: "ltr",
  },
  versionLabel: {
    color: fiticianTokens.colors.muted,
    flex: 1,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  versionLabelActive: {
    color: fiticianTokens.colors.aqua,
    flex: 1,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  versionLabels: { flexDirection: "row", flexWrap: "wrap", gap: fiticianTokens.spacing[2] },
  workspace: { gap: fiticianTokens.spacing[6] },
});
