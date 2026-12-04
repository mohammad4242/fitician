import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ApiError } from "../../shared/apiClient";

const adminApi = vi.hoisted(() => ({ createAdminExercise: vi.fn() }));
vi.mock("./api", () => adminApi);
vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "1", email: "admin@example.com", created_at: "2026-07-27", is_admin: true },
    logout: vi.fn(),
  }),
}));

import { AdminExerciseNewPage } from "./AdminExerciseNewPage";

beforeEach(() => {
  adminApi.createAdminExercise.mockReset();
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:preview");
    static revokeObjectURL = vi.fn();
  });
});

afterEach(() => vi.unstubAllGlobals());

it("renders bilingual fields, placeholder, and RTL/LTR directions", async () => {
  const user = userEvent.setup();
  renderPage();
  await openSection(user, "هویت حرکت");

  expect(screen.getByLabelText("نام انگلیسی")).toHaveAttribute("dir", "ltr");
  expect(screen.getByLabelText("نام فارسی")).toHaveAttribute("dir", "rtl");
  await openSection(user, "رسانه و مالکیت");
  expect(screen.getByRole("img", { name: /نمایش حرکت/ })).toHaveAttribute(
    "src", "/exercises/exercise-placeholder.svg",
  );
});

it("suggests an editable slug and filters muscles by region", async () => {
  const user = userEvent.setup();
  renderPage();

  await openSection(user, "هویت حرکت");
  await user.type(screen.getByLabelText("نام انگلیسی"), "Incline Push Up");
  expect(screen.getByLabelText("شناسه پایدار")).toHaveValue("incline-push-up");
  await openSection(user, "هدف و تجهیزات");
  await user.selectOptions(screen.getByLabelText("ناحیه بدن"), "upper_body");
  expect(screen.getByLabelText("عضله اصلی")).toContainHTML("chest");
  expect(screen.getByLabelText("عضله اصلی")).not.toContainHTML("quadriceps");
});

it("prefills the selected library category and keeps it editable", async () => {
  const user = userEvent.setup();
  renderPage(
    "/admin/exercises/new?body_region=lower_body&primary_muscle=quadriceps&muscle_focus=vasti&return_to=%2Fexercises%3Fbody_region%3Dlower_body%26primary_muscle%3Dquadriceps%26muscle_focus%3Dvasti%26search%3Dsquat",
  );

  await openSection(user, "هدف و تجهیزات");
  expect(screen.getByLabelText("ناحیه بدن")).toHaveValue("lower_body");
  expect(screen.getByLabelText("عضله اصلی")).toHaveValue("quadriceps");
  expect(screen.queryByLabelText("بخش هدف عضله")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: /بازگشت/ })).toHaveAttribute(
    "href",
    "/exercises?body_region=lower_body&primary_muscle=quadriceps&muscle_focus=vasti&search=squat",
  );

  await user.selectOptions(screen.getByLabelText("ناحیه بدن"), "core");
  await user.selectOptions(screen.getByLabelText("عضله اصلی"), "abs");
  expect(screen.getByLabelText("عضله اصلی")).toHaveValue("abs");
  expect(screen.getByLabelText("بخش هدف عضله")).toHaveValue("");
});

it("allows a review record to leave anatomy unassigned and add a cardio label", async () => {
  const user = userEvent.setup();
  renderPage();

  await openSection(user, "اطلاعات برنامه‌سازی");
  await user.click(screen.getByLabelText("نیازمند بازبینی"));
  await user.click(screen.getByLabelText("هوازی"));
  expect(screen.getByLabelText("هوازی")).toBeChecked();
  await openSection(user, "هدف و تجهیزات");

  expect(screen.getByLabelText("ناحیه بدن")).toBeDisabled();
  expect(screen.getByLabelText("عضله اصلی")).not.toBeRequired();
});

it("supports repeatable instructions and safety notes plus multi-select choices", async () => {
  const user = userEvent.setup();
  renderPage();

  await openSection(user, "آموزش و ایمنی");
  await user.click(screen.getByRole("button", { name: "افزودن مرحله انگلیسی" }));
  await user.click(screen.getByRole("button", { name: "افزودن نکته فارسی" }));
  await openSection(user, "هدف و تجهیزات");
  await user.click(screen.getByLabelText("وزن بدن"));
  await user.selectOptions(screen.getByLabelText("ناحیه بدن"), "upper_body");
  await user.click(screen.getByLabelText("عضله فرعی: پشت بازو"));

  expect(screen.getByLabelText("وزن بدن")).toBeChecked();
  expect(screen.getByLabelText("عضله فرعی: پشت بازو")).toBeChecked();
  await openSection(user, "آموزش و ایمنی");
  expect(screen.getByLabelText("مرحله انگلیسی ۴")).toBeInTheDocument();
  expect(screen.getByLabelText("نکته فارسی ۲")).toBeInTheDocument();
});

it("previews GIF and video selections without autoplay", async () => {
  const user = userEvent.setup();
  renderPage();
  await openSection(user, "رسانه و مالکیت");
  const input = screen.getByLabelText("فایل GIF یا ویدئو");
  fireEvent.change(input, {
    target: { files: [new File(["GIF89a"], "demo.gif", { type: "image/gif" })] },
  });
  expect(screen.getByRole("img", { name: /نمایش حرکت/ })).toHaveAttribute("src", "blob:preview");

  fireEvent.change(input, {
    target: { files: [new File(["video"], "demo.mp4", { type: "video/mp4" })] },
  });
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview");
  const video = screen.getByLabelText(/نمایش حرکت/);
  expect(video.tagName).toBe("VIDEO");
  expect(video).not.toHaveAttribute("autoplay");
});

it("submits male and female videos from separate media galleries", async () => {
  adminApi.createAdminExercise.mockResolvedValue({ id: "created-id" });
  const user = userEvent.setup();
  renderPage();
  await fillMinimumForm(user);
  await openSection(user, "ویدئوهای زن و مرد");
  const maleVideo = new File(["video"], "male.mp4", { type: "video/mp4" });
  const femaleVideo = new File(["video"], "female.mp4", { type: "video/mp4" });

  await user.click(screen.getByRole("button", { name: "افزودن ویدئو" }));
  await user.upload(screen.getByLabelText("فایل ویدئوی ۱"), maleVideo);
  await user.click(screen.getByRole("tab", { name: "زن" }));
  await user.click(screen.getByRole("button", { name: "افزودن ویدئو" }));
  await user.upload(screen.getByLabelText("فایل ویدئوی ۱"), femaleVideo);
  await user.click(screen.getByRole("button", { name: "ذخیره حرکت" }));

  expect(adminApi.createAdminExercise).toHaveBeenCalledWith(
    expect.objectContaining({
      media_assets: [
        expect.objectContaining({ presentation: "male", role: "video", sort_order: 0, upload_index: 0 }),
        expect.objectContaining({ presentation: "female", role: "video", sort_order: 0, upload_index: 1 }),
      ],
    }),
    null,
    [maleVideo, femaleVideo],
  );
});

it("announces validation errors and does not submit an empty form", async () => {
  const user = userEvent.setup();
  renderPage();
  await user.click(screen.getByRole("button", { name: "ذخیره حرکت" }));

  expect(screen.getByRole("alert")).toHaveTextContent("فیلدهای مشخص‌شده");
  await openSection(user, "هدف و تجهیزات");
  expect(screen.getByText(/حداقل یک وسیله را انتخاب کنید/)).toBeInTheDocument();
  expect(adminApi.createAdminExercise).not.toHaveBeenCalled();
});

it("shows loading then navigates after successful submission", async () => {
  let resolveRequest: (value: object) => void = () => undefined;
  adminApi.createAdminExercise.mockImplementation(
    () => new Promise((resolve) => { resolveRequest = resolve; }),
  );
  const user = userEvent.setup();
  renderPage();
  await fillMinimumForm(user);
  await user.click(screen.getByRole("button", { name: "ذخیره حرکت" }));
  expect(screen.getByRole("button", { name: "در حال ذخیره…" })).toBeDisabled();
  resolveRequest({ id: "created-id" });
  expect(await screen.findByText("LIST PAGE")).toBeInTheDocument();
});

it("shows duplicate slug and retryable API failures", async () => {
  adminApi.createAdminExercise
    .mockRejectedValueOnce(new ApiError(409, "Exercise slug already exists", null, "EXERCISE_SLUG_ALREADY_EXISTS"))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ id: "created-id" });
  const user = userEvent.setup();
  renderPage();
  await fillMinimumForm(user);

  await user.click(screen.getByRole("button", { name: "ذخیره حرکت" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "این شناسه قبلاً استفاده شده است",
  );
  const slug = await screen.findByLabelText("شناسه پایدار");
  await user.clear(slug);
  await user.type(slug, "incline-push-up-2");
  await user.click(screen.getByRole("button", { name: "ذخیره حرکت" }));
  expect(await screen.findByRole("button", { name: "دوباره تلاش کنید" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "دوباره تلاش کنید" }));
  expect(await screen.findByText("LIST PAGE")).toBeInTheDocument();
});

it("shows safe admin diagnostics for a structured API failure", async () => {
  adminApi.createAdminExercise.mockRejectedValueOnce(
    new ApiError(503, "raw provider secret", null, "BODY_ANALYSIS_PROVIDER_UNAVAILABLE", {
      requestId: "corr-admin-exercise-1",
      meta: { retry_after_seconds: 30 },
    }),
  );
  const user = userEvent.setup();
  renderPage();
  await fillMinimumForm(user);

  await user.click(screen.getByRole("button", { name: "ذخیره حرکت" }));
  const alert = await screen.findByRole("alert");

  expect(alert).toHaveTextContent("سرویس ارائه‌دهنده تحلیل بدن در دسترس نیست");
  expect(alert).toHaveTextContent("کد خطا");
  expect(alert).toHaveTextContent("BODY_ANALYSIS_PROVIDER_UNAVAILABLE");
  expect(alert).toHaveTextContent("503");
  expect(alert).toHaveTextContent("corr-admin-exercise-1");
  expect(alert).not.toHaveTextContent("raw provider secret");
});

async function fillMinimumForm(user: ReturnType<typeof userEvent.setup>) {
  await openSection(user, "هویت حرکت");
  await user.type(screen.getByLabelText("نام انگلیسی"), "Incline Push Up");
  await user.type(screen.getByLabelText("نام فارسی"), "شنا شیب‌دار");
  await openSection(user, "هدف و تجهیزات");
  await user.selectOptions(screen.getByLabelText("ناحیه بدن"), "upper_body");
  await user.selectOptions(screen.getByLabelText("عضله اصلی"), "chest");
  await user.selectOptions(screen.getByLabelText("بخش هدف عضله"), "mid_chest");
  await user.click(screen.getByLabelText("وزن بدن"));
  await openSection(user, "آموزش و ایمنی");
  const digits = ["۱", "۲", "۳"];
  for (const [index, value] of ["Brace", "Lower", "Press"].entries()) {
    await user.type(screen.getByLabelText(`مرحله انگلیسی ${digits[index]}`), value);
    await user.type(screen.getByLabelText(`مرحله فارسی ${digits[index]}`), `مرحله ${index + 1}`);
  }
  await user.type(screen.getByLabelText("نکته انگلیسی ۱"), "Keep aligned");
  await user.type(screen.getByLabelText("نکته فارسی ۱"), "بدن هم‌راستا باشد");
}

async function openSection(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(await screen.findByRole("button", { name: title }));
}

function renderPage(path = "/admin/exercises/new") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/exercises/new" element={<AdminExerciseNewPage />} />
        <Route path="/exercises" element={<p>LIST PAGE</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

it("requires explicit public approval on new exercises", async () => {
  const user = userEvent.setup();
  renderPage();
  const approval = screen.getByRole("checkbox", { name: /تأیید انتشار عمومی/ });
  expect(approval).not.toBeChecked();
  await user.click(approval);
  expect(approval).toBeChecked();
});
