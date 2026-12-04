import { readFile } from "node:fs/promises";

import { expect, it } from "vitest";

import { getResponsiveLayout } from "../ui/layoutMetrics";
import { formatPersianNumber } from "../ui/locale";
import * as workoutModel from "./workoutModel";
import type { WorkoutDay } from "./workoutApi";

type WorkoutDayDisplayTitle = (day: WorkoutDay) => string;

function workoutDay(dayNumber: number, titleFa: string | null, titleEn: string): WorkoutDay {
  return {
    day_number: dayNumber,
    title_fa: titleFa,
    title_en: titleEn,
  } as WorkoutDay;
}

function workoutDayLabel(day: WorkoutDay, getDisplayTitle: WorkoutDayDisplayTitle): string {
  return `روز ${formatPersianNumber(day.day_number, { maximumFractionDigits: 0 })}: ${getDisplayTitle(day)}`;
}

it("normalizes API day prefixes for both visible and accessible labels", async () => {
  const source = await readFile(new URL("./WorkoutPlansScreen.tsx", import.meta.url), "utf8");
  const helperStart = source.indexOf("export function getWorkoutDayDisplayTitle");
  const helperEnd = source.indexOf("\n}\n\nfunction WorkoutDayCard", helperStart) + 2;
  const cardStart = source.indexOf("function WorkoutDayCard");
  const cardEnd = source.indexOf("function formatExerciseNumber", cardStart);
  const card = source.slice(cardStart, cardEnd);
  const getDisplayTitle = new Function(
    `${source.slice(helperStart, helperEnd).replace(
      "export function getWorkoutDayDisplayTitle(day: WorkoutDay): string",
      "function getWorkoutDayDisplayTitle(day)",
    )}; return getWorkoutDayDisplayTitle;`,
  )() as WorkoutDayDisplayTitle;

  expect(workoutDayLabel(workoutDay(1, "روز 1: سینه + پشت بازو", "Day 1: Chest + Triceps"), getDisplayTitle))
    .toBe("روز ۱: سینه + پشت بازو");
  expect(workoutDayLabel(workoutDay(1, "روز 1: سینه + پشت بازو", "Day 1: Chest + Triceps"), getDisplayTitle))
    .not.toContain("روز ۱: روز 1:");
  expect(workoutDayLabel(workoutDay(2, "روز ۲: پشت + جلو بازو", "Day 2: Back + Biceps"), getDisplayTitle))
    .toBe("روز ۲: پشت + جلو بازو");
  expect(workoutDayLabel(workoutDay(3, "سرشانه + پا", "Shoulders + Legs"), getDisplayTitle))
    .toBe("روز ۳: سرشانه + پا");
  const englishFallbackLabel = workoutDayLabel(workoutDay(4, null, "Day 4: Upper Body"), getDisplayTitle);
  expect(englishFallbackLabel).toBe("روز ۴: Upper Body");
  expect(englishFallbackLabel.match(/روز|Day/gu)).toHaveLength(1);

  expect(source).toContain("export function getWorkoutDayDisplayTitle(day: WorkoutDay): string");
  expect(source).toContain("const title = (day.title_fa || day.title_en).trim()");
  expect(source).toContain("/^(?:روز|Day)\\s+[0-9۰-۹٠-٩]+\\s*:\\s*/u");
  expect(card.match(/getWorkoutDayDisplayTitle\(day\)/gu)).toHaveLength(1);
  expect(card).toContain("accessibilityLabel={`روز ${formatPersianNumber(day.day_number, { maximumFractionDigits: 0 })}: ${displayTitle}`}");
  expect(card).not.toContain("day.title_fa || day.title_en");
  expect(card).toContain("روز {formatPersianNumber(day.day_number, { maximumFractionDigits: 0 })}: {displayTitle}");
});

it("uses the web-like workout page hierarchy without cinematic overview components", async () => {
  const source = await readFile(new URL("./WorkoutPlansScreen.tsx", import.meta.url), "utf8");

  expect(source).not.toContain("CinematicSurface");
  expect(source).not.toContain("MetricStrip");
  expect(source).not.toContain("ScreenHeader");
  expect(source).toContain("برنامه تمرینی من");
  expect(source).toContain("durationBadge");
  expect(source).toContain("contextStrip");
  expect(source).toContain("index > 0 && styles.contextCellDivided");
  expect(source).toContain('flex: 1');
  expect(source).toContain("برنامه فعلی");
  expect(source).toContain("روزهای تمرین");
  expect(source).toContain("زمان جلسه");
  expect(source).toContain("CoachReviewBanner");
  expect(source).toContain("reviewBanner");
  expect(source).toContain("function PlanOverview");
  expect(source).toContain('testID={`workout-plan-overview-${plan.id}`}');
  expect(source).toContain('testID={`workout-plan-view-${plan.id}`}');
  expect(source).toContain("GenerationMethodSelector");
  expect(source).toContain("SegmentedControl");
  expect(source).toContain("می‌خوای برنامه‌ات چطور ساخته بشه؟");
  expect(source).toContain("هوش مصنوعی");
  expect(source).toContain("موتور داخلی");
  expect(source).toContain("برنامه هفتگی");
  expect(source).toContain("روزهای تمرین تو");
  expect(source).toContain("به‌روزرسانی برنامه");
  expect(source).not.toContain("برنامه شخصی تو");
  expect(source).not.toContain("برنامهٔ تمرینی هفتگی");
  expect(source).not.toContain("نکات ایمنی برنامه");
  expect(source).not.toContain("plan.warnings.join");
  expect(source).not.toContain("warnings.join");
  expect(source).toContain("getUserVisibleWorkoutWarnings");
  expect(source).toContain("createProfileApi(auth.request)");
  expect(source).toContain("profileApi.getProfile");
  expect(source).toContain("profileApi.updateProfile");
  expect(source).toContain("setGenerationMethod(previousMethod)");
  expect(source).toContain("disabled={saving}");
  expect(source).toContain("setGenerationMethodError");
  expect(source).toContain("queryClient.setQueryData(profileKeys.current(), profile)");

  const screenStart = source.indexOf("export function WorkoutPlansScreen");
  const renderStart = source.indexOf("  return (", screenStart);
  const renderEnd = source.indexOf("\n  );\n}\n\nfunction PlanContextStrip", renderStart);
  expect(screenStart).toBeGreaterThanOrEqual(0);
  expect(renderStart).toBeGreaterThan(screenStart);
  expect(renderEnd).toBeGreaterThan(renderStart);

  const renderBlock = source.slice(renderStart, renderEnd);
  const hierarchy = [
    '<View testID="workout-plan-controls"',
    "<GenerationMethodSelector",
    "<PlanOverview",
    "<WorkoutExecutionGuide",
    "<CoachReviewBanner",
    "<PlanView",
    "<WorkoutPlanTools",
    "<WorkoutHistory",
  ];
  const positions = hierarchy.map((marker) => renderBlock.indexOf(marker));
  expect(positions.every((position) => position >= 0)).toBe(true);
  expect(positions).toEqual([...positions].sort((left, right) => left - right));
  expect(renderBlock.match(/<PlanView/g)).toHaveLength(1);
  expect(renderBlock).toContain("plan={displayedPlan}");
  expect(renderBlock).not.toContain("pendingPlanSection");

  const overviewStart = source.indexOf("function PlanOverview");
  const overviewEnd = source.indexOf("function PlanContextStrip", overviewStart);
  const overview = source.slice(overviewStart, overviewEnd);
  const overviewHierarchy = [
    "styles.pageHeader",
    "<PlanContextStrip",
  ];
  const overviewPositions = overviewHierarchy.map((marker) => overview.indexOf(marker));
  expect(overviewPositions.every((position) => position >= 0)).toBe(true);
  expect(overviewPositions).toEqual([...overviewPositions].sort((left, right) => left - right));

  const planViewStart = source.indexOf("function PlanView");
  const planViewEnd = source.indexOf("function ", planViewStart + "function PlanView".length);
  const planView = source.slice(planViewStart, planViewEnd);
  expect(planView).not.toContain("generationPending");
  expect(planView).not.toContain("onGenerate");
});

it("maps only supported warnings and filters internal warning codes", () => {
  const getUserVisibleWorkoutWarnings = (workoutModel as typeof workoutModel & {
    getUserVisibleWorkoutWarnings?: (warnings: readonly string[] | undefined) => string[];
  }).getUserVisibleWorkoutWarnings;

  expect(typeof getUserVisibleWorkoutWarnings).toBe("function");
  if (getUserVisibleWorkoutWarnings === undefined) return;

  const visible = getUserVisibleWorkoutWarnings([
    "SESSION_DURATION_EXTENDED_TO_PRESERVE_CORE",
    "SOFT_WEEKLY_VOLUME_BELOW_MINIMUM",
    "PLANNED_VOLUME_REDUCED_DURING_SESSION_FIT",
  ]);

  expect(visible).toEqual(["برای حفظ اثربخشی برنامه، لطفاً زمان تمرین خود را کمی افزایش دهید."]);
  expect(visible.join("\n")).not.toContain("SOFT_WEEKLY_VOLUME_BELOW_MINIMUM");
  expect(visible.join("\n")).not.toContain("PLANNED_VOLUME_REDUCED_DURING_SESSION_FIT");
});

it("keeps expanded exercise details as separate web-parity stats and actions", async () => {
  const source = await readFile(new URL("./WorkoutPlansScreen.tsx", import.meta.url), "utf8");
  const row = source.slice(source.indexOf("function WorkoutExerciseRow"), source.indexOf("function WorkoutHistory"));

  expect(source).toContain("function WorkoutExerciseRow");
  expect(row).toContain("exercise.sets");
  expect(row).toContain("exercise.reps_min");
  expect(row).toContain("exercise.reps_max");
  expect(row).toContain("exercise.duration_min_seconds");
  expect(row).toContain("exercise.duration_max_seconds");
  expect(row).toContain("exercise.rest_seconds");
  expect(row).toContain("exercise.rir");
  expect(row).toContain("exercise.alternatives");
  expect(row).toContain("ست");
  expect(row).toContain("تکرار");
  expect(row).toContain("زمان");
  expect(row).toContain("استراحت");
  expect(row).toContain("RIR");
  expect(row).toContain("مشاهده جزئیات حرکت");
  expect(row).toContain("حرکت جایگزین");
  expect(row).toContain("styles.exerciseStatsRow");
  expect(row).toContain("styles.exerciseStatLabel");
  expect(row).toContain("styles.exerciseStatValue");
  expect(row).toContain("styles.exerciseAction");
  expect(row).toContain("styles.exerciseActionText");
  expect(row).toContain("canReplace");
  expect(row).toContain("onOpen();");
  expect(row).toContain("<WorkoutExerciseReplacementFlow item={exercise}");
  expect(row).toContain("event.stopPropagation()");
  expect(source).not.toContain("formatExerciseMetadata");
  expect(source).not.toContain("formatWorkoutPrescription(exercise)");
  expect(row).not.toContain('style={styles.exerciseStats}');
  expect(source).toContain("exerciseStatsRow:");
  expect(source).toContain("exerciseStatLabel:");
  expect(source).toContain("exerciseStatValue:");
  expect(source).toContain('textDecorationLine: "underline"');
  expect(source).toContain("onOpenExercise");
  expect(source).toContain('name={expanded ? "chevronUp" : "chevronDown"}');
  expect(source).toContain("accessibilityState={{ expanded, selected: focus }}");
  expect(source).not.toContain("statusStack");
});

it("keeps cycle, check-in, replacement, and completion behavior secondary to the plan", async () => {
  const source = await readFile(new URL("./WorkoutCyclePanel.tsx", import.meta.url), "utf8");
  const summary = source.slice(source.indexOf("function CycleSummary"), source.indexOf("function WeeklyCheckInPanel"));

  expect(summary).not.toContain("CinematicSurface");
  expect(summary).not.toContain("MetricStrip");
  expect(summary).toContain("summaryCard");
  expect(source).toContain("WeeklyCheckInPanel");
  expect(source).not.toContain("ReplacementPanel");
  expect(source).toContain("WorkoutExerciseReplacementFlow");
  expect(source).toContain("useCompletionFeedbackController");
  expect(source).toContain("CompletionFeedbackToolCell");
  expect(source).toContain("CompletionFeedbackDetails");
  expect(source).not.toMatch(/<CompletionFeedbackPanel\b/);
  expect(source).toContain("api.getWeeklyCheckIn");
  expect(source).toContain("api.recordReplacement");
  expect(source).toContain("api.getCompletionFeedback");
  expect(source).toContain("WorkoutTimelineCard");
  expect(source).toContain("timelineCardProps");
});

it("moves completion feedback into the reusable plan-tools controller", async () => {
  const cycleSource = await readFile(new URL("./WorkoutCyclePanel.tsx", import.meta.url), "utf8");
  const plansSource = await readFile(new URL("./WorkoutPlansScreen.tsx", import.meta.url), "utf8");

  expect(cycleSource).toContain("useCompletionFeedbackController");
  expect(cycleSource).toContain("CompletionFeedbackToolCell");
  expect(cycleSource).toContain("CompletionFeedbackDetails");
  expect(cycleSource).toContain("api.saveCompletionFeedback");
  expect(cycleSource).not.toMatch(/<CompletionFeedbackPanel\b/);
  expect(plansSource).not.toContain("<CompletionFeedbackPanel");
  expect(plansSource).not.toContain("نسخهٔ PDF");
  expect(plansSource).not.toContain("ذخیرهٔ PDF برای استفاده آفلاین");
  expect(plansSource).not.toContain("کتابخانه حرکات");
});

it("keeps plan tools in explicit RTL source order before workout history", async () => {
  const source = await readFile(new URL("./WorkoutPlansScreen.tsx", import.meta.url), "utf8");
  const cycleSource = await readFile(new URL("./WorkoutCyclePanel.tsx", import.meta.url), "utf8");
  const renderStart = source.indexOf("  return (", source.indexOf("export function WorkoutPlansScreen"));
  const renderEnd = source.indexOf("\n  );\n}\n\nfunction PlanContextStrip", renderStart);
  const renderBlock = source.slice(renderStart, renderEnd);
  const toolsStart = source.indexOf("function WorkoutPlanTools");
  const toolsEnd = source.indexOf("function ", toolsStart + "function WorkoutPlanTools".length);
  const tools = source.slice(toolsStart, toolsEnd);

  expect(renderBlock.indexOf("<WorkoutPlanTools")).toBeGreaterThanOrEqual(0);
  expect(renderBlock.indexOf("<WorkoutPlanTools")).toBeLessThan(renderBlock.indexOf("<WorkoutHistory"));
  expect(tools.indexOf("<WorkoutPdfTool")).toBeLessThan(tools.indexOf("<CompletionFeedbackToolCell"));
  expect(tools.indexOf("<CompletionFeedbackToolCell")).toBeLessThan(tools.indexOf("Body Analysis"));
  expect(tools).toContain('direction: "rtl"');
  expect(tools).toContain('flexDirection: "row"');
  expect(tools).toContain("borderRightWidth");
  expect(tools).toContain('router.push("/member/body-analysis-history")');
  expect(tools).toContain("دانلود PDF");
  expect(tools).toContain("ابزارهای برنامه");
  expect(source).toContain("دریافت نسخه فارسی برنامه");
  expect(cycleSource).toContain("بازخورد پایان دوره");
});

it("keeps the four context cells viable at the required phone widths", async () => {
  const source = await readFile(new URL("./WorkoutPlansScreen.tsx", import.meta.url), "utf8");
  const contextStrip = source.slice(source.indexOf("function PlanContextStrip"), source.indexOf("function CoachReviewBanner"));
  expect(contextStrip.match(/\{ label:/g)).toHaveLength(4);
  expect(contextStrip).toContain('label: "پیش‌برنامه"');
  expect(contextStrip).toContain("plan.generation_source");
  expect(contextStrip).not.toContain('label: "دوره"');

  for (const width of [360, 390, 430]) {
    const contentWidth = getResponsiveLayout(width, 844).contentWidth;
    expect(contentWidth / 4 - 8).toBeGreaterThanOrEqual(74);
  }
  expect(source).toContain("styles.contextCell");
  expect(source).toContain("minWidth: 0");
  expect(source).toContain('width: "100%"');
});

it("keeps session duration compact and removes only stale informational notices", async () => {
  const source = await readFile(new URL("./WorkoutPlansScreen.tsx", import.meta.url), "utf8");

  expect(source).toContain('`${formatPersianNumber(averageDuration, { maximumFractionDigits: 0 })} دقیقه`');
  expect(source).not.toContain("برای هر جلسه");
  expect(source).not.toContain("این برنامه از حافظهٔ آفلاین خوانده شده و ممکن است تازه‌ترین نسخه نباشد.");
  expect(source).not.toContain("اطلاعات این برنامه قدیمی است؛ قبل از اجرا وضعیت آنلاین را بررسی کن.");
  expect(source).toContain("الان آفلاینی. آخرین نسخه ذخیره‌شده برنامه‌ات رو می‌بینی.");
});

it("keeps video preview separate from the exercise detail action", async () => {
  const source = await readFile(new URL("./WorkoutPlansScreen.tsx", import.meta.url), "utf8");
  const row = source.slice(source.indexOf("function WorkoutExerciseRow"), source.indexOf("function WorkoutHistory"));

  expect(row).toContain('exercise.exercise.media_type === "video"');
  expect(row).toContain("onTogglePreview(exercise.id)");
  expect(row).toContain("onOpen();");
  expect(row).toContain("<WorkoutExerciseReplacementFlow item={exercise}");
  expect(row).not.toContain('label="راهنما"');
});

it("keeps workout media first inside the RTL screen hierarchy", async () => {
  const source = await readFile(new URL("./WorkoutPlansScreen.tsx", import.meta.url), "utf8");

  expect(source).toMatch(/<Screen contentWidth="reading"/);
  expect(source).toContain('writingDirection: "rtl"');
  expect(source).toMatch(/<View style=\{styles\.exerciseRow\}>[\s\S]*?<ExerciseMedia[\s\S]*?<View style=\{styles\.exerciseCopy\}>/);
});

it("uses native RTL ordering for workout summaries and actions", async () => {
  const plansSource = await readFile(new URL("./WorkoutPlansScreen.tsx", import.meta.url), "utf8");
  const cycleSource = await readFile(new URL("./WorkoutCyclePanel.tsx", import.meta.url), "utf8");

  expect(plansSource).toMatch(/<Screen contentWidth="reading"/);
  expect(cycleSource).toContain('writingDirection: "rtl"');
  expect(plansSource).toContain('name={expanded ? "chevronUp" : "chevronDown"}');
  expect(plansSource).toContain('textAlign: "auto"');
});

it("shows alternatives independently of executability and keeps the web action order", async () => {
  const source = await readFile(new URL("./WorkoutPlansScreen.tsx", import.meta.url), "utf8");
  const row = source.slice(source.indexOf("function WorkoutExerciseRow"), source.indexOf("function WorkoutHistory"));

  expect(row).toContain("exercise.alternatives.length > 0");
  expect(row).not.toContain("onStartReplacement && exercise.alternatives.length > 0");
  expect(row).toContain("styles.exerciseAction");
  expect(row).toContain("styles.exerciseActionText");
  expect(row.indexOf("actionCopy.detail")).toBeLessThan(row.indexOf("actionCopy.alternatives"));
  expect(source).toContain('detail: "View exercise details"');
  expect(source).toContain('alternatives: "View alternatives"');
  expect(source).toContain("ReadOnlyAlternativeList");
  expect(source).toContain("alternative.reason_en");
  expect(source).toContain("alternative.reason_fa");
});

it("keeps executable replacement inline and blocks non-executable submission", async () => {
  const source = await readFile(new URL("./WorkoutPlansScreen.tsx", import.meta.url), "utf8");

  expect(source).toContain("<WorkoutExerciseReplacementFlow item={exercise}");
  expect(source).not.toContain("replacementRequest");
  expect(source).toContain("canReplace={executable && !pending && !plan.is_preview}");
  expect(source).toContain("!canReplace && alternativesExpanded");
  expect(source).toContain("setAlternativesExpanded");
  expect(source).toContain("onOpenAlternative");
});

it("places one execution guide before the timeline and keeps rows free of general guidance", async () => {
  const source = await readFile(new URL("./WorkoutPlansScreen.tsx", import.meta.url), "utf8");
  expect(source.match(/<WorkoutExecutionGuide /g)).toHaveLength(1);
  expect(source.indexOf("<WorkoutExecutionGuide ")).toBeGreaterThan(source.indexOf("<PlanOverview "));
  expect(source.indexOf("<WorkoutExecutionGuide ")).toBeLessThan(source.indexOf("<WorkoutTimelineCard\n"));
  const row = source.slice(source.indexOf("function WorkoutExerciseRow"), source.indexOf("function ReadOnly", source.indexOf("function WorkoutExerciseRow")));
  expect(row).not.toContain("workoutGuidance(");
  expect(row).toContain("notes_fa");
});
