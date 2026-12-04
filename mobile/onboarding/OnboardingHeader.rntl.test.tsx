import { expect, jest, test } from "@jest/globals";
import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { OnboardingHeader } from "./OnboardingHeader";

jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));

test.each([320, 390])("centers branding independently of back and keeps a safe tap target at %i dp", (width) => {
  const onBack = jest.fn();
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, height: 800, width },
        insets: { top: 24, bottom: 24, left: 0, right: 12 },
      }}
    >
      <OnboardingHeader brandLabel="فیتیشن" brandTestID="test-brand" onBack={onBack} />
    </SafeAreaProvider>,
  );

  const header = screen.getByTestId("onboarding-header");
  expect(within(header).getByTestId("test-brand")).toBeTruthy();
  const back = within(header).getByRole("button", { name: "برگشت" });
  expect(StyleSheet.flatten(header.props.style)).toMatchObject({
    alignItems: "center",
    direction: "rtl",
    paddingHorizontal: 12,
  });
  const slots = header.children.flatMap((child) =>
    typeof child === "string" ? [] : [StyleSheet.flatten(child.props.style)],
  );
  expect(slots).toEqual([
    expect.objectContaining({ flex: 1, minWidth: 0 }),
    expect.objectContaining({ width: 128 }),
    expect.objectContaining({ flex: 1, minWidth: 0 }),
  ]);
  expect((width - 24 - 128) / 2).toBeGreaterThanOrEqual(44);
  expect(StyleSheet.flatten(back.props.style)).toMatchObject({ width: 44, height: 44 });
  fireEvent.press(back);
  expect(onBack).toHaveBeenCalledTimes(1);
});

test("keeps the same header on entry and handoff without adding a back action", () => {
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, height: 800, width: 320 },
        insets: { top: 24, bottom: 24, left: 0, right: 0 },
      }}
    >
      <OnboardingHeader brandLabel="فیتیشن" brandTestID="test-brand" />
    </SafeAreaProvider>,
  );

  const header = within(screen.getByTestId("onboarding-header"));
  expect(header.getByTestId("test-brand")).toBeTruthy();
  expect(header.queryByRole("button")).toBeNull();
});
