import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { ModeSelection } from "./ModeSelection";

afterEach(() => vi.unstubAllGlobals());

it("selects an option on the hero and submits only the current choice on continue", async () => {
  const onChoose = vi.fn();
  const user = userEvent.setup();
  render(<ModeSelection language="fa" onChoose={onChoose} />);

  const hero = screen.getByTestId("onboarding-mode-hero");
  const next = screen.getByRole("button", { name: "ادامه" });
  const training = within(hero).getByRole("button", { name: "برنامه تمرینی" });
  const both = within(hero).getByRole("button", { name: "تمرین و تغذیه" });
  expect(next).toBeDisabled();
  expect(hero).not.toContainElement(next);
  expect(within(both).getByText("پیشنهاد فیتیشن برای تو")).toBeInTheDocument();

  await user.click(training);
  expect(training).toHaveAttribute("aria-pressed", "true");
  await user.click(both);
  expect(training).toHaveAttribute("aria-pressed", "false");
  expect(both).toHaveAttribute("aria-pressed", "true");
  expect(onChoose).not.toHaveBeenCalled();

  await user.click(next);
  expect(onChoose).toHaveBeenCalledExactlyOnceWith("both");
});

it("loads only the first frame when reduced motion is enabled", () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  render(<ModeSelection language="fa" onChoose={vi.fn()} />);
  expect(screen.getByAltText("")).toHaveAttribute("src", expect.stringMatching(/F-first-poster\.webp/));
});

it("uses the first frame if the animation fails to load", () => {
  render(<ModeSelection language="fa" onChoose={vi.fn()} />);
  const hero = screen.getByTestId("onboarding-mode-hero");
  const animation = within(hero).getByAltText("");
  expect(animation.getAttribute("src")).toMatch(/F-first\.gif/);

  fireEvent.error(animation);
  const poster = within(hero).getByAltText("");
  expect(poster.getAttribute("src")).toMatch(/F-first-poster\.webp/);
  fireEvent.error(poster);
  expect(within(hero).queryByAltText("")).not.toBeInTheDocument();
  expect(within(hero).getAllByRole("button")).toHaveLength(3);
});
