import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { hide } from "expo-splash-screen";
import { Platform } from "react-native";
import { useMobileAuth } from "../../auth/MobileAuthProvider";
import { AndroidStartupSplash } from "./AndroidStartupSplash";

jest.mock("expo-splash-screen", () => ({ hide: jest.fn(), preventAutoHideAsync: jest.fn() }));
jest.mock("../../auth/MobileAuthProvider", () => ({ useMobileAuth: jest.fn() }));

const mockUseMobileAuth = jest.mocked(useMobileAuth);

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test("Android hands off to the loaded artwork and dismisses it once startup is ready", () => {
  jest.replaceProperty(Platform, "OS", "android");
  mockUseMobileAuth.mockReturnValue({ status: "loading" } as ReturnType<typeof useMobileAuth>);
  const { rerender } = render(<AndroidStartupSplash />);

  fireEvent(screen.getByTestId("android-startup-splash"), "layout");
  expect(hide).not.toHaveBeenCalled();

  fireEvent(screen.getByLabelText("Fitician · Fit with Science"), "loadEnd");
  expect(hide).toHaveBeenCalledTimes(1);
  act(() => jest.runOnlyPendingTimers());
  expect(screen.getByTestId("android-startup-splash")).toBeTruthy();

  mockUseMobileAuth.mockReturnValue({ status: "signed_in" } as ReturnType<typeof useMobileAuth>);
  rerender(<AndroidStartupSplash />);
  expect(screen.queryByTestId("android-startup-splash")).toBeNull();

  mockUseMobileAuth.mockReturnValue({ status: "loading" } as ReturnType<typeof useMobileAuth>);
  rerender(<AndroidStartupSplash />);
  expect(screen.queryByTestId("android-startup-splash")).toBeNull();
});

test("the full artwork stays visible briefly when Android startup finishes early", () => {
  jest.replaceProperty(Platform, "OS", "android");
  mockUseMobileAuth.mockReturnValue({ status: "signed_out" } as ReturnType<typeof useMobileAuth>);
  render(<AndroidStartupSplash />);

  fireEvent(screen.getByLabelText("Fitician · Fit with Science"), "loadEnd");
  expect(hide).not.toHaveBeenCalled();
  fireEvent(screen.getByTestId("android-startup-splash"), "layout");
  expect(hide).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId("android-startup-splash")).toBeTruthy();

  act(() => jest.runOnlyPendingTimers());
  expect(screen.queryByTestId("android-startup-splash")).toBeNull();
});

test("iOS keeps its existing startup experience", () => {
  jest.replaceProperty(Platform, "OS", "ios");
  render(<AndroidStartupSplash />);
  expect(screen.queryByTestId("android-startup-splash")).toBeNull();
  expect(hide).not.toHaveBeenCalled();
});
