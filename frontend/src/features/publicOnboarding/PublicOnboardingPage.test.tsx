import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getProfileBirthDateBounds } from "@fitician/core/profile-validation";

const auth = vi.hoisted(() => ({
  register: vi.fn(),
  login: vi.fn(),
  loginWithPhone: vi.fn(),
  loginWithGoogle: vi.fn(),
}));

const authApi = vi.hoisted(() => ({ sendPhoneOtp: vi.fn() }));

vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({ ...auth, user: null, loading: false, startupError: false }),
}));

vi.mock("../auth/api", () => authApi);

vi.mock("../auth/GoogleSignInButton", async () => {
  const actual = await vi.importActual<typeof import("../auth/GoogleSignInButton")>(
    "../auth/GoogleSignInButton",
  );
  return {
    ...actual,
    GoogleSignInButton: ({
      onCredential,
      disabled,
    }: {
      onCredential: (credential: string) => void;
      disabled: boolean;
    }) => (
      <button type="button" disabled={disabled} onClick={() => onCredential("signed-google-token")}>
        Google
      </button>
    ),
  };
});

vi.mock("./onboardingDraft", async () => {
  const actual = await vi.importActual<typeof import("./onboardingDraft")>("./onboardingDraft");
  return { ...actual, hydrateOnboardingDraft: vi.fn().mockResolvedValue(undefined) };
});

import { PublicOnboardingPage } from "./PublicOnboardingPage";
import i18n from "../../i18n";
import * as onboardingDraft from "./onboardingDraft";

beforeEach(async () => {
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "fitician-client-id.apps.googleusercontent.com");
  auth.register.mockResolvedValue(undefined);
  auth.login.mockResolvedValue(undefined);
  auth.loginWithPhone.mockResolvedValue(undefined);
  auth.loginWithGoogle.mockResolvedValue(undefined);
  authApi.sendPhoneOtp.mockResolvedValue({ message: "accepted", retry_after_seconds: 60 });
  await i18n.changeLanguage("fa");
});

afterEach(() => vi.unstubAllGlobals());

function seedReadyTrainingDraft() {
  sessionStorage.setItem("fitsho:onboarding-draft:v1", JSON.stringify({
    mode: "training",
    training: {
      display_name: "محمد", birth_date: "2000-05-14", sex: "male", height_cm: 178,
      current_weight_kg: 76, shoulder_circumference_cm: null, waist_circumference_cm: null,
      hip_circumference_cm: null, fitness_goal: "build_muscle", experience_level: "beginner",
      training_days_per_week: 3, training_location: "gym", home_training_setup: null,
      session_duration_minutes: 60, training_cautions: [], plan_duration_weeks: 4,
    },
    readyForAuth: true,
  }));
}

async function choosePersianBirthDate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "تاریخ تولد" }));
  await user.click(screen.getByRole("option", { name: "۲۵" }));
  await user.click(screen.getByRole("option", { name: "اردیبهشت" }));
  await user.click(screen.getByRole("option", { name: "۱۳۷۹" }));
  await user.click(screen.getByRole("button", { name: "انتخاب" }));
}

async function chooseTrainingMode(user: ReturnType<typeof userEvent.setup>, language: "fa" | "en" = "fa") {
  await user.click(screen.getByRole("button", { name: language === "fa" ? "برنامه تمرینی" : "Training plan" }));
  await user.click(screen.getByRole("button", { name: language === "fa" ? "ادامه" : "Continue" }));
}

async function goToBirthDateQuestion(user: ReturnType<typeof userEvent.setup>) {
  await chooseTrainingMode(user);
  await user.type(screen.getByRole("textbox", { name: "چی صدات کنم؟" }), "سارا");
  await user.click(screen.getByRole("button", { name: "ادامه" }));
}

async function setEnglishBirthDate(value: string) {
  await i18n.changeLanguage("en");
  fireEvent.change(screen.getByLabelText("Birth date"), { target: { value } });
  await i18n.changeLanguage("fa");
}

function shiftIsoDate(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

it("uses English on the first public onboarding screen when English is selected", async () => {
  await i18n.changeLanguage("en");
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  expect(screen.getByRole("heading", { name: "What would you like help with?" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Training plan" })).toBeInTheDocument();
});

it("renders the shared real brand logo in the onboarding header", () => {
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  expect(screen.getByRole("link", { name: "فیتیشن" })).toHaveAttribute("href", "/");
  expect(screen.getByTestId("onboarding-brand-logo")).toHaveClass("fitician-brand-logo");
  expect(screen.getByTestId("onboarding-brand-logo")).toHaveAttribute("src", expect.stringContaining("fitician-logo-horizontal"));
  expect(document.querySelector(".brand-mark__pulse")).not.toBeInTheDocument();
});

it("keeps English and asks one shared-profile question per screen", async () => {
  const user = userEvent.setup();
  await i18n.changeLanguage("en");
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  await chooseTrainingMode(user, "en");
  expect(screen.getByRole("heading", { name: "What should we call you?" })).toBeInTheDocument();
  expect(screen.queryByLabelText("Birth date")).not.toBeInTheDocument();
  await user.type(screen.getByLabelText("Display name"), "Alex");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getByRole("heading", { name: "When were you born?" })).toBeInTheDocument();
  expect(screen.getByLabelText("Birth date")).toHaveAttribute("type", "date");
});

it("groups height and weight with the selected valid ranges and auto-advances sex", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  await chooseTrainingMode(user);
  await user.type(screen.getByRole("textbox", { name: "چی صدات کنم؟" }), "سارا");
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  await choosePersianBirthDate(user);
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  expect(screen.getByRole("heading", { name: "جنسیتت چیه؟" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "ادامه" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "زن" }));

  expect(await screen.findByLabelText("قد")).toBeInTheDocument();
  expect(screen.getByLabelText("قد")).toHaveAttribute("min", "120");
  expect(screen.getByLabelText("قد")).toHaveAttribute("max", "230");
  expect(screen.getByLabelText("وزن")).toHaveAttribute("min", "35");
  expect(screen.getByLabelText("وزن")).toHaveAttribute("max", "300");
  await user.type(screen.getByLabelText("قد"), "130");
  await user.type(screen.getByLabelText("وزن"), "36");
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  expect(screen.getByLabelText("قد و وزنم درسته.")).toBeInTheDocument();
  await user.click(screen.getByLabelText("قد و وزنم درسته."));
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  expect(await screen.findByRole("button", { name: "کاهش وزن" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "افزایش وزن" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "چربی‌سوزی" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "عضله‌سازی" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "چربی‌سوزی + عضله‌سازی" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "ادامه" })).not.toBeInTheDocument();
});

it("keeps an under-18 user on the birth-date question with an actionable error", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  await goToBirthDateQuestion(user);
  await setEnglishBirthDate(shiftIsoDate(getProfileBirthDateBounds(new Date()).max, 1));
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  expect(screen.getByRole("heading", { name: "کی به دنیا اومدی؟" })).toBeInTheDocument();
  expect(screen.getByText("برای استفاده از فیتیشن باید حداقل ۱۸ سال داشته باشی.")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "جنسیتت چیه؟" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "هدفت از تمرین چیه؟" })).not.toBeInTheDocument();
});

it("shows the invalid birth-date error before leaving the birth-date question", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  await goToBirthDateQuestion(user);
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  expect(screen.getByRole("heading", { name: "کی به دنیا اومدی؟" })).toBeInTheDocument();
  expect(screen.getByText("تاریخ تولدت درست نیست.")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "جنسیتت چیه؟" })).not.toBeInTheDocument();
});

it("accepts an exact 18th birthday before advancing to sex", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  await goToBirthDateQuestion(user);
  await setEnglishBirthDate(getProfileBirthDateBounds(new Date()).max);
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  expect(screen.getByRole("heading", { name: "جنسیتت چیه؟" })).toBeInTheDocument();
});

it("accepts an exact 100th birthday before advancing to sex", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  await goToBirthDateQuestion(user);
  await setEnglishBirthDate(getProfileBirthDateBounds(new Date()).min);
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  expect(screen.getByRole("heading", { name: "جنسیتت چیه؟" })).toBeInTheDocument();
});

it("keeps an over-100 user on the birth-date question with an out-of-range error", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  await goToBirthDateQuestion(user);
  await setEnglishBirthDate(shiftIsoDate(getProfileBirthDateBounds(new Date()).min, -1));
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  expect(screen.getByRole("heading", { name: "کی به دنیا اومدی؟" })).toBeInTheDocument();
  expect(screen.getByText("تاریخ تولدت باید با سن ۱۸ تا ۱۰۰ سال جور دربیاد.")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "جنسیتت چیه؟" })).not.toBeInTheDocument();
});

it("shows the age-bounded years and today's year for a new birth date", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  await goToBirthDateQuestion(user);
  await user.click(screen.getByRole("button", { name: "تاریخ تولد" }));

  const options = Array.from(
    screen.getByRole("listbox", { name: "تاریخ تولد - سال" }).querySelectorAll("[role=option]"),
  ).map((option) => option.getAttribute("data-value"));
  expect(options).not.toContain("1300");
  expect(options).not.toContain("1500");
  expect(Number(options[0])).toBeGreaterThan(1300);
  expect(Number(options.at(-1))).toBeLessThan(1500);
});

it.each([
  { reducedMotion: false, asset: "F-goal.gif" },
  { reducedMotion: true, asset: "F-goal-poster.webp" },
])("keeps the goal selection with $asset", async ({ reducedMotion, asset }) => {
  vi.stubGlobal("matchMedia", () => ({ matches: reducedMotion }));
  const user = userEvent.setup();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  await chooseTrainingMode(user);
  await user.type(screen.getByRole("textbox", { name: "چی صدات کنم؟" }), "سارا");
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  await choosePersianBirthDate(user);
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  await user.click(screen.getByRole("button", { name: "زن" }));

  await user.type(await screen.findByLabelText("قد"), "165");
  await user.type(screen.getByLabelText("وزن"), "62");
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  const heading = await screen.findByRole("heading", { name: "هدفت از تمرین چیه؟" });
  const illustration = screen.getByAltText("فیتیشن کنار هدف و سه سیلوئت بدن");
  const goal = screen.getByRole("button", { name: "عضله‌سازی" });
  expect(heading.compareDocumentPosition(illustration) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(illustration.compareDocumentPosition(goal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(illustration).toHaveAttribute("src", expect.stringContaining(asset));
  expect(screen.queryByRole("button", { name: "ادامه" })).not.toBeInTheDocument();

  fireEvent.click(goal);
  expect(goal).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByAltText("فیتیشن کنار هدف و سه سیلوئت بدن")).toBe(illustration);
  expect(await screen.findByRole("heading", { name: "چقدر تجربه تمرین داری؟" })).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "برگشت" }));
  await user.click(await screen.findByRole("button", { name: "ادامه" }));
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  await user.click(screen.getByRole("button", { name: "زن" }));
  await screen.findByLabelText("قد");
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  expect(screen.getByRole("button", { name: "عضله‌سازی" })).toHaveAttribute("aria-pressed", "true");
});

it("preserves previously selected value on back navigation without auto-advancing", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  await chooseTrainingMode(user);
  await user.type(screen.getByRole("textbox", { name: "چی صدات کنم؟" }), "سارا");
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  await choosePersianBirthDate(user);
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  await user.click(screen.getByRole("button", { name: "مرد" }));
  expect(await screen.findByLabelText("قد")).toBeInTheDocument();

  // Go back to sex question using compact top back button
  await user.click(screen.getByRole("button", { name: "برگشت" }));
  expect(await screen.findByRole("heading", { name: "جنسیتت چیه؟" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "مرد" })).toHaveClass("is-selected");
  // Still on sex screen; did not auto-advance merely because answer exists
  expect(screen.queryByLabelText("قد")).not.toBeInTheDocument();
});

it("prevents double-tap from skipping questions on single-choice options", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  await chooseTrainingMode(user);
  await user.type(screen.getByRole("textbox", { name: "چی صدات کنم؟" }), "سارا");
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  await choosePersianBirthDate(user);
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  // Rapid double-click on sex option
  const femaleBtn = screen.getByRole("button", { name: "زن" });
  await user.click(femaleBtn);
  await user.click(femaleBtn);

  // Advances to question 3 (height/weight), NOT question 4 (goal)
  expect(await screen.findByLabelText("قد")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "هدفت از تمرین چیه؟" })).not.toBeInTheDocument();
});


it.each(["برنامه تمرینی", "برنامه تغذیه", "تمرین و تغذیه"])("keeps the active back action in the shared header for %s", async (mode) => {
  const user = userEvent.setup();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  const header = screen.getByRole("banner");
  expect(within(header).getByTestId("onboarding-brand-logo")).toBeInTheDocument();
  expect(within(header).queryByRole("button", { name: /برگشت|بازگشت/u })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: mode }));
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  await user.type(await screen.findByRole("textbox", { name: /چی صدات کنم|نام نمایشی/u }), "سارا");
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  expect(screen.getByRole("progressbar")).toBeInTheDocument();
  const back = within(header).getByRole("button", { name: /برگشت|بازگشت/u });
  expect(document.querySelector(".guided-question__nav")).toBeNull();
  await user.click(back);
  expect(screen.getByRole("textbox", { name: /چی صدات کنم|نام نمایشی/u })).toHaveValue("سارا");
});

it("keeps the logo and existing edit action on the account handoff", () => {
  seedReadyTrainingDraft();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);
  const header = screen.getByRole("banner");
  expect(within(header).getByTestId("onboarding-brand-logo")).toBeInTheDocument();
  expect(within(header).queryByRole("button")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /ویرایش/u })).toBeInTheDocument();
});

it("starts with product mode and marks the combined path as recommended", () => {
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  expect(screen.getByRole("heading", { name: "سلام، خوش اومدی!" })).toBeInTheDocument();
  expect(screen.getByText("قراره با هم یه برنامه مخصوص خودت بسازیم.")).toBeInTheDocument();
  expect(screen.getByText("پیشنهاد فیتیشن برای تو")).toBeInTheDocument();
  expect(screen.queryByLabelText("ایمیل")).not.toBeInTheDocument();
});

it("offers the three product paths inside the hero", () => {
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  const hero = within(screen.getByTestId("onboarding-mode-hero"));
  expect(hero.getAllByRole("button")).toHaveLength(3);
  for (const name of ["برنامه تمرینی", "برنامه تغذیه", "تمرین و تغذیه"]) {
    expect(hero.getByRole("button", { name })).toBeVisible();
  }
});

it("offers only balanced female and male choices on the gender step", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  await chooseTrainingMode(user);
  await user.type(screen.getByRole("textbox", { name: "چی صدات کنم؟" }), "سارا");
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  await choosePersianBirthDate(user);
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  const female = screen.getByRole("button", { name: "زن" });
  const male = screen.getByRole("button", { name: "مرد" });
  expect(female.parentElement).toHaveClass("guided-choice-grid--sex");
  expect(male.parentElement).toBe(female.parentElement);
  expect(screen.queryByRole("button", { name: "سایر" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "ترجیح می‌دهم نگویم" })).not.toBeInTheDocument();
});

it("lets the user go back from the first question to mode selection", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  await chooseTrainingMode(user);
  expect(screen.getByRole("textbox", { name: "چی صدات کنم؟" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "برگشت" }));
  expect(screen.getByRole("heading", { name: "سلام، خوش اومدی!" })).toBeInTheDocument();
});

it("starts at mode selection on re-entry when no profile answers were saved yet", () => {
  sessionStorage.setItem("fitician:onboarding-draft:v1", JSON.stringify({ mode: "training" }));
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  expect(screen.getByRole("heading", { name: "سلام، خوش اومدی!" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "چی صدات کنم؟" })).not.toBeInTheDocument();
});

it.each([
  "برنامه تمرینی",
  "برنامه تغذیه",
  "تمرین و تغذیه",
] as const)("advances from %s to the name question on continue", async (modeLabel) => {
  const user = userEvent.setup();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  await user.click(within(screen.getByTestId("onboarding-mode-hero")).getByRole("button", { name: modeLabel }));
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  expect(await screen.findByRole("heading", { name: "چی صدات کنم؟" })).toBeInTheDocument();
});

it("offers email, phone, and Google while keeping Apple upcoming", () => {
  seedReadyTrainingDraft();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  expect(screen.getByRole("heading", { name: "حالا حسابت رو بساز" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "ایمیل" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Google" })).toBeEnabled();
  expect(screen.getByRole("button", { name: /Apple/ })).toBeDisabled();
  expect(screen.getByRole("tab", { name: "موبایل" })).toBeEnabled();
  expect(screen.getByRole("tab", { name: "ایمیل" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tab", { name: "موبایل" })).toHaveAttribute("aria-selected", "false");
  expect(screen.getByText("جواب‌هات کجا می‌مونن؟")).toBeInTheDocument();
  expect(document.querySelector(".public-account-step__card")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "ویرایش" })).toBeInTheDocument();
});

it("keeps the Google provider and brand icon visible before client ID setup", () => {
  vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "");
  seedReadyTrainingDraft();
  render(<MemoryRouter><PublicOnboardingPage /></MemoryRouter>);

  expect(screen.getByRole("button", { name: "Google" })).toBeEnabled();
  expect(screen.getByRole("button", { name: /Apple/ })).toBeDisabled();
});

it("finishes the onboarding handoff with phone OTP", async () => {
  const user = userEvent.setup();
  seedReadyTrainingDraft();
  render(
    <MemoryRouter initialEntries={["/onboarding"]}>
      <Routes>
        <Route path="/onboarding" element={<PublicOnboardingPage />} />
        <Route path="/dashboard" element={<div>dashboard reached</div>} />
      </Routes>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole("tab", { name: "موبایل" }));
  await user.type(screen.getByLabelText("شماره موبایل"), "09123456789");
  await user.click(screen.getByRole("button", { name: "ارسال کد ورود" }));
  expect(await screen.findByLabelText("کد ورود")).toBeInTheDocument();

  await user.type(screen.getByLabelText("کد ورود"), "123456");
  await user.click(screen.getByRole("button", { name: "تأیید کد و ذخیره جواب‌ها" }));

  expect(auth.loginWithPhone).toHaveBeenCalledWith("09123456789", "123456");
  expect(onboardingDraft.hydrateOnboardingDraft).toHaveBeenCalledWith(
    expect.objectContaining({ mode: "training", readyForAuth: true }),
  );
  expect(await screen.findByText("dashboard reached")).toBeInTheDocument();
});

it("finishes the onboarding handoff with Google", async () => {
  const user = userEvent.setup();
  seedReadyTrainingDraft();
  render(
    <MemoryRouter initialEntries={["/onboarding"]}>
      <Routes>
        <Route path="/onboarding" element={<PublicOnboardingPage />} />
        <Route path="/dashboard" element={<div>dashboard reached</div>} />
      </Routes>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole("button", { name: "Google" }));

  expect(auth.loginWithGoogle).toHaveBeenCalledWith("signed-google-token");
  expect(onboardingDraft.hydrateOnboardingDraft).toHaveBeenCalledWith(
    expect.objectContaining({ mode: "training", readyForAuth: true }),
  );
  expect(await screen.findByText("dashboard reached")).toBeInTheDocument();
});
