export type GenerationProductKind = "nutrition" | "workout";

export type GenerationStageCopy = {
  readonly minPercent: number;
  readonly fa: string;
  readonly en: string;
};

export type GenerationStageConfig = {
  readonly stages: readonly GenerationStageCopy[];
  readonly complete: { readonly fa: string; readonly en: string };
  readonly footnote: { readonly fa: string; readonly en: string };
};

export const NUTRITION_GENERATION_STAGE_COPY: readonly GenerationStageCopy[] = [
  {
    minPercent: 0,
    fa: "دارم اطلاعات و شرایط ایمنی‌ات رو بررسی می‌کنم تا یه برنامهٔ خفن برات بسازم 🔍✨",
    en: "Checking your profile and safety details to build a great plan 🔍✨",
  },
  {
    minPercent: 10,
    fa: "بذار ببینم بودجه‌ات چقدره و قیمت مواد غذایی چطوره 💰🛒",
    en: "Checking your budget and verified food prices 💰🛒",
  },
  {
    minPercent: 20,
    fa: "دارم غذاها و وعده‌هایی که با ذائقه و محدودیت‌هات می‌سازه رو جدا می‌کنم 🥗👌",
    en: "Filtering foods and meals that fit your preferences and constraints 🥗👌",
  },
  {
    minPercent: 30,
    fa: "بذار خیلی دقیق و علمی مقدار پروتئین، کربوهیدرات، چربی و ریزمغذی‌هات رو حساب کنم 🧬📊",
    en: "Calculating your protein, carbs, fats, and micronutrients accurately 🧬📊",
  },
  {
    minPercent: 40,
    fa: "دارم کالری روزانه‌ات رو بر اساس هدف و فعالیتت حساب می‌کنم 🔥🎯",
    en: "Calculating your daily calorie target from your goal and activity 🔥🎯",
  },
  {
    minPercent: 50,
    fa: "بذار یه برنامهٔ خفن و قابل‌اجرا برات بچینم 🍽️💪",
    en: "Putting together a great, realistic weekly plan for you 🍽️💪",
  },
  {
    minPercent: 60,
    fa: "دارم کالری، پروتئین و کربوهیدرات رو بین وعده‌های روزانه تقسیم می‌کنم ⚖️🥩",
    en: "Distributing daily calories, protein, and carbs across your meals ⚖️🥩",
  },
  {
    minPercent: 70,
    fa: "ریزمغذی‌ها و کیفیت وعده‌ها رو هم دارم دقیق حساب می‌کنم 🥑✨",
    en: "Fine-tuning micronutrients and meal quality 🥑✨",
  },
  {
    minPercent: 80,
    fa: "ببینم چه برنامه‌ای شد؛ دارم بهترین ترکیب رو با بودجه‌ات آماده می‌کنم 😍📋",
    en: "Checking how the plan looks and balancing cost with quality 😍📋",
  },
  {
    minPercent: 90,
    fa: "بذار یه بار دیگه از اول چک کنم هیچی جا نمونه 🧐✅",
    en: "Double-checking everything from the top so nothing is missed 🧐✅",
  },
];

export const NUTRITION_GENERATION_COMPLETE_COPY = {
  fa: "ببین چه برنامه‌ای برات نوشتم! 🎉🥗",
  en: "Look at the plan I built for you! 🎉🥗",
} as const;

export const NUTRITION_GENERATION_FOOTNOTE_COPY = {
  fa: "ساخت برنامهٔ اختصاصی‌ات ممکنه یه کم طول بکشه.",
  en: "Building your personal plan may take a moment.",
} as const;

export const WORKOUT_GENERATION_STAGE_COPY: readonly GenerationStageCopy[] = [
  {
    minPercent: 0,
    fa: "دارم اطلاعاتتو بررسی می‌کنم تا یه برنامهٔ خفن برات بنویسم 😍💪",
    en: "Checking your profile details to write an awesome workout plan 😍💪",
  },
  {
    minPercent: 20,
    fa: "بذار ببینم چند روز تو هفته می‌تونی تمرین کنی و بهترین سیستم تمرینی برای تو چیه 🤔",
    en: "Checking how many days a week you can train and picking the best split 🤔",
  },
  {
    minPercent: 40,
    fa: "خب حالا ببینم چه آسیب‌ها و محدودیت‌هایی داری 🫢",
    en: "Checking your injuries and movement limitations carefully 🫢",
  },
  {
    minPercent: 60,
    fa: "دارم یه برنامهٔ خفن برات می‌نویسم 💯🪄",
    en: "Writing an awesome workout program tailored to you 💯🪄",
  },
  {
    minPercent: 80,
    fa: "یه بار دیگه از اول همه‌چی رو مرور کنم مطمئن بشم این بهترین برنامهٔ ممکنه برای تو 🧐",
    en: "Reviewing everything from the start to make sure it's your best possible plan 🧐",
  },
];

export const WORKOUT_GENERATION_COMPLETE_COPY = {
  fa: "عجب برنامه‌ای شد 😍",
  en: "What an awesome plan 😍",
} as const;

export const WORKOUT_GENERATION_FOOTNOTE_COPY = {
  fa: "ساخت برنامهٔ اختصاصی‌ات ممکنه یه کم طول بکشه.",
  en: "Building your personal workout plan may take a moment.",
} as const;

export const GENERATION_FAILURE_STAGE_COPY = {
  fa: "ساخت برنامه انجام نشد",
  en: "Couldn't build your plan",
} as const;

const GENERATION_CONFIGS: Record<GenerationProductKind, GenerationStageConfig> = {
  nutrition: {
    complete: NUTRITION_GENERATION_COMPLETE_COPY,
    footnote: NUTRITION_GENERATION_FOOTNOTE_COPY,
    stages: NUTRITION_GENERATION_STAGE_COPY,
  },
  workout: {
    complete: WORKOUT_GENERATION_COMPLETE_COPY,
    footnote: WORKOUT_GENERATION_FOOTNOTE_COPY,
    stages: WORKOUT_GENERATION_STAGE_COPY,
  },
};

export function generationStageConfig(kind: GenerationProductKind): GenerationStageConfig {
  return GENERATION_CONFIGS[kind];
}

export function generationStageMessageForKind(
  kind: GenerationProductKind,
  percent: number,
  language: "fa" | "en" = "fa",
): string {
  const config = GENERATION_CONFIGS[kind];
  const clamped = Math.max(0, Math.min(100, Math.floor(percent)));
  if (clamped >= 100) return config.complete[language];
  let matched = config.stages[0]!;
  for (const stage of config.stages) {
    if (clamped >= stage.minPercent) matched = stage;
  }
  return matched[language];
}

type GenerationStepSchedule = {
  readonly initialMs: number;
  readonly middleMs: number;
  readonly finalMs: number;
};

const GENERATION_STEP_DELAYS: Record<GenerationProductKind, GenerationStepSchedule> = {
  nutrition: { initialMs: 360, middleMs: 520, finalMs: 840 },
  // Workout generation fills ~2.5x faster than nutrition.
  workout: { initialMs: 144, middleMs: 208, finalMs: 336 },
};

export function generationStepDelayMsForKind(
  kind: GenerationProductKind,
  currentPercent: number,
): number {
  const schedule = GENERATION_STEP_DELAYS[kind];
  if (currentPercent < 50) return schedule.initialMs;
  if (currentPercent < 85) return schedule.middleMs;
  return schedule.finalMs;
}

export function generationStepDelayMs(currentPercent: number): number {
  return generationStepDelayMsForKind("nutrition", currentPercent);
}

const GENERATION_FINISH_STEP_DELAY_MS = 18;
const GENERATION_COMPLETION_HOLD_MS = {
  error: 400,
  success: 700,
} as const;

export function generationFinishStepDelayMs(): number {
  return GENERATION_FINISH_STEP_DELAY_MS;
}

export function generationCompletionHoldMs(outcome: "success" | "error"): number {
  return GENERATION_COMPLETION_HOLD_MS[outcome];
}

export function formatGenerationPercent(percent: number, language: "fa" | "en" = "fa"): string {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  if (language === "en") return `${clamped}%`;
  return `${new Intl.NumberFormat("fa-IR").format(clamped)}٪`;
}

type RgbTuple = readonly [number, number, number];

const DARK_RING_STOPS: readonly { readonly at: number; readonly rgb: RgbTuple }[] = [
  { at: 0, rgb: [246, 120, 89] },
  { at: 35, rgb: [242, 184, 91] },
  { at: 70, rgb: [80, 223, 206] },
  { at: 100, rgb: [102, 200, 159] },
];

const LIGHT_RING_STOPS: readonly { readonly at: number; readonly rgb: RgbTuple }[] = [
  { at: 0, rgb: [220, 38, 38] },
  { at: 35, rgb: [217, 119, 6] },
  { at: 70, rgb: [13, 148, 136] },
  { at: 100, rgb: [21, 128, 61] },
];

export function generationRingColor(percent: number, scheme: "light" | "dark" = "dark"): string {
  const stops = scheme === "light" ? LIGHT_RING_STOPS : DARK_RING_STOPS;
  const clamped = Math.max(0, Math.min(100, percent));
  for (let index = 0; index < stops.length - 1; index += 1) {
    const start = stops[index]!;
    const end = stops[index + 1]!;
    if (clamped <= end.at) {
      const span = Math.max(1, end.at - start.at);
      const t = (clamped - start.at) / span;
      const r = Math.round(start.rgb[0] + (end.rgb[0] - start.rgb[0]) * t);
      const g = Math.round(start.rgb[1] + (end.rgb[1] - start.rgb[1]) * t);
      const b = Math.round(start.rgb[2] + (end.rgb[2] - start.rgb[2]) * t);
      return `rgb(${r}, ${g}, ${b})`;
    }
  }
  const last = stops[stops.length - 1]!.rgb;
  return `rgb(${last[0]}, ${last[1]}, ${last[2]})`;
}
