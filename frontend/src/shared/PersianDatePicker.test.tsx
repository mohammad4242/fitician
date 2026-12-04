import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import i18n from "../i18n";
import { PersianDatePicker } from "./PersianDatePicker";
import { PersianDateTimePicker } from "./PersianDateTimePicker";

afterEach(async () => {
  vi.useRealTimers();
  await i18n.changeLanguage("fa");
});

it("opens an empty birth-date wheel on today's date in Tehran while preserving age validation", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2024-03-19T21:00:00Z"));
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<PersianDatePicker label="تاریخ تولد" max="2006-03-20" maxError="سن کمتر از ۱۸ سال" min="1924-03-20" onChange={onChange} value="" variant="birth-date" />);

  await user.click(screen.getByRole("button", { name: "تاریخ تولد" }));
  expect(screen.getByText("تاریخ جدید")).toBeInTheDocument();
  expect(screen.getAllByRole("listbox").map((wheel) => wheel.getAttribute("aria-label")))
    .toEqual(["تاریخ تولد - سال", "تاریخ تولد - ماه", "تاریخ تولد - روز"]);
  for (const name of ["۱۴۰۳", "فروردین", "۱"]) {
    expect(screen.getByRole("option", { name, selected: true })).toBeInTheDocument();
  }
  await user.click(screen.getByRole("button", { name: "انتخاب" }));
  expect(screen.getByRole("alert")).toHaveTextContent("سن کمتر از ۱۸ سال");
  expect(onChange).not.toHaveBeenCalled();
});

it("clamps the day when moving out of a leap year and restores the saved date after cancel", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<PersianDatePicker label="تاریخ تولد" onChange={onChange} value="2009-03-20" variant="birth-date" />);

  const trigger = screen.getByRole("button", { name: "تاریخ تولد" });
  await user.click(trigger);
  expect(screen.getByRole("option", { name: "۳۰", selected: true })).toBeInTheDocument();
  await user.click(screen.getByRole("option", { name: "۱۳۸۸" }));
  expect(screen.queryByRole("option", { name: "۳۰" })).not.toBeInTheDocument();
  expect(screen.getByRole("option", { name: "۲۹", selected: true })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "انصراف" }));
  expect(onChange).not.toHaveBeenCalled();
  await user.click(trigger);
  expect(screen.getByRole("option", { name: "۳۰", selected: true })).toBeInTheDocument();
  await user.click(screen.getByRole("option", { name: "فروردین" }));
  await user.click(screen.getByRole("option", { name: "۲۵" }));
  await user.click(screen.getByRole("button", { name: "انتخاب" }));
  expect(onChange).toHaveBeenCalledWith("2008-04-13");
});

it("shows an ISO date as a Jalali date in Persian", () => {
  render(<PersianDatePicker ariaLabel="تاریخ تولد" label="تاریخ تولد" onChange={() => undefined} value="2026-09-14" />);

  expect(screen.getByRole("button", { name: "تاریخ تولد" })).toHaveTextContent("۲۳ شهریور ۱۴۰۵");
  expect(screen.queryByDisplayValue("2026-09-14")).not.toBeInTheDocument();
});

it("selects a Jalali date and returns the Gregorian ISO date", async () => {
  const user = userEvent.setup();
  let nextValue = "";
  render(<PersianDatePicker ariaLabel="تاریخ" onChange={(value) => { nextValue = value; }} value="2026-09-14" />);

  await user.click(screen.getByRole("button", { name: "تاریخ" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "تاریخ - روز" }), "24");
  await user.click(screen.getByRole("button", { name: "انتخاب" }));

  expect(nextValue).toBe("2026-09-15");
});

it("enforces date bounds and supports clearing", async () => {
  const user = userEvent.setup();
  let nextValue = "2026-09-14";
  const { rerender } = render(
    <PersianDatePicker
      ariaLabel="تاریخ"
      label="تاریخ"
      max="2026-09-20"
      min="2026-09-15"
      onChange={(value) => { nextValue = value; }}
      value={nextValue}
    />,
  );

  await user.click(screen.getByRole("button", { name: "تاریخ" }));
  await user.click(screen.getByRole("button", { name: "انتخاب" }));
  expect(screen.getByRole("alert")).toHaveTextContent("تاریخ معتبر");

  rerender(<PersianDatePicker ariaLabel="تاریخ" onChange={(value) => { nextValue = value; }} value={nextValue} />);
  await user.click(screen.getByRole("button", { name: "تاریخ" }));
  await user.click(screen.getByRole("button", { name: "پاک کردن" }));
  expect(nextValue).toBe("");
});

it("keeps the generic Jalali year range when no bounds are provided", async () => {
  const user = userEvent.setup();
  render(<PersianDatePicker ariaLabel="تاریخ" onChange={() => undefined} value="2026-09-14" />);

  await user.click(screen.getByRole("button", { name: "تاریخ" }));
  const options = Array.from(
    screen.getByRole("combobox", { name: "تاریخ - سال" }).querySelectorAll("option"),
  ).map((option) => option.value);

  expect(options).toHaveLength(201);
  expect(options[0]).toBe("1300");
  expect(options.at(-1)).toBe("1500");
});

it("limits Jalali years to supplied bounds without retaining the generic extremes", async () => {
  const user = userEvent.setup();
  render(
    <PersianDatePicker
      ariaLabel="تاریخ تولد"
      max="2008-09-18"
      min="1926-09-18"
      onChange={() => undefined}
      value="2026-09-14"
    />,
  );

  await user.click(screen.getByRole("button", { name: "تاریخ تولد" }));
  const options = Array.from(
    screen.getByRole("combobox", { name: "تاریخ - سال" }).querySelectorAll("option"),
  ).map((option) => option.value);

  expect(options).toHaveLength(83);
  expect(options[0]).toBe("1305");
  expect(options.at(-1)).toBe("1387");
  expect(options).not.toContain("1300");
  expect(options).not.toContain("1500");
});

it("shows custom errors for candidates outside the lower and upper bounds", async () => {
  const user = userEvent.setup();
  const { unmount } = render(
    <PersianDatePicker
      ariaLabel="تاریخ"
      max="2026-09-20"
      min="2026-09-15"
      minError="تاریخ از حد قدیمی‌تر است"
      onChange={() => undefined}
      value="2026-09-14"
    />,
  );

  await user.click(screen.getByRole("button", { name: "تاریخ" }));
  await user.click(screen.getByRole("button", { name: "انتخاب" }));
  expect(screen.getByRole("alert")).toHaveTextContent("تاریخ از حد قدیمی‌تر است");

  unmount();
  render(
    <PersianDatePicker
      ariaLabel="تاریخ"
      max="2026-09-20"
      min="2026-09-15"
      maxError="تاریخ از حد جدیدتر است"
      onChange={() => undefined}
      value="2026-09-21"
    />,
  );

  await user.click(screen.getByRole("button", { name: "تاریخ" }));
  await user.click(screen.getByRole("button", { name: "انتخاب" }));
  expect(screen.getByRole("alert")).toHaveTextContent("تاریخ از حد جدیدتر است");
});

it("supports keyboard closing and accessible dialog state", async () => {
  const user = userEvent.setup();
  render(<PersianDatePicker ariaLabel="تاریخ" onChange={() => undefined} value="" />);

  const trigger = screen.getByRole("button", { name: "تاریخ" });
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  await user.click(trigger);
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  await user.keyboard("{Escape}");
  expect(trigger).toHaveAttribute("aria-expanded", "false");
});

it("interprets Persian datetime input in Asia/Tehran and ignores the device timezone", async () => {
  const user = userEvent.setup();
  let nextValue: string | null = null;
  render(
    <PersianDateTimePicker
      ariaLabel="زمان"
      label="زمان"
      onChange={(value) => { nextValue = value; }}
      value="2026-09-14T15:00:00.000Z"
    />,
  );

  await user.click(screen.getByRole("button", { name: "زمان" }));
  expect(screen.getByRole("spinbutton", { name: "ساعت" })).toHaveValue(18);
  const hourInput = screen.getByRole("spinbutton", { name: "ساعت" });
  await user.clear(hourInput);
  await user.type(hourInput, "19");
  await user.click(screen.getByRole("button", { name: "انتخاب" }));

  expect(nextValue).toBe("2026-09-14T16:00:00.000Z");
});

it("keeps the English branch Gregorian", async () => {
  await i18n.changeLanguage("en");
  const onChange = (value: string) => value;
  render(
    <PersianDatePicker
      ariaLabel="Birth date"
      max="2008-09-18"
      min="1926-09-18"
      onChange={onChange}
      value="2000-09-14"
    />,
  );

  expect(screen.getByDisplayValue("2000-09-14")).toHaveAttribute("type", "date");
  expect(screen.getByDisplayValue("2000-09-14")).toHaveAttribute("min", "1926-09-18");
  expect(screen.getByDisplayValue("2000-09-14")).toHaveAttribute("max", "2008-09-18");
});

it("cancels without changing the value", async () => {
  const user = userEvent.setup();
  let nextValue = "2026-09-14";
  render(
    <PersianDatePicker
      ariaLabel="تاریخ"
      onChange={(value) => { nextValue = value; }}
      value={nextValue}
    />,
  );

  await user.click(screen.getByRole("button", { name: "تاریخ" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "تاریخ - روز" }), "24");
  await user.click(screen.getByRole("button", { name: "لغو" }));

  expect(nextValue).toBe("2026-09-14");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
