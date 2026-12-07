import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { beforeEach, expect, jest, test } from "@jest/globals";
import { AppState, Linking, type AppStateStatus } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

jest.mock("expo-file-system", () => ({ File: class {} }));
jest.mock("expo-image-picker", () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock("expo-video", () => ({ VideoView: () => null, useVideoPlayer: () => ({}) }));
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("react-native-worklets", () => ({ scheduleOnRN: jest.fn() }));
jest.mock("react-native-vision-camera", () => ({
  Camera: jest.fn(() => null),
  useCameraDevice: jest.fn(() => undefined),
  useCameraPermission: jest.fn(() => ({ canRequestPermission: true, hasPermission: false, requestPermission: jest.fn() })),
  useFrameOutput: jest.fn(() => ({})),
  usePhotoOutput: jest.fn(() => ({ capturePhotoToFile: jest.fn() })),
}));
jest.mock("../ui/navigation/BackBehaviorProvider", () => ({ useAndroidBackHandler: jest.fn() }));
jest.mock("./nativeBodyVision", () => ({ getNativeBodyVision: jest.fn(() => null), validateNativeBodyVisionResult: jest.fn() }));
jest.mock("./nativeGhostPhotoRenderer", () => ({ renderNativeGhostPhoto: jest.fn() }));

import { BodyPhotoCapture } from "./BodyPhotoCapture";
import { launchImageLibraryAsync } from "expo-image-picker";
import { Camera, useCameraDevice, useCameraPermission } from "react-native-vision-camera";
import { renderNativeGhostPhoto } from "./nativeGhostPhotoRenderer";
import type { BodyPhotoCapturedAsset } from "./cameraCapture";
import { ApiError } from "@fitician/core";

const selectedLibraryAsset = {
  height: 2400,
  mimeType: "image/jpeg",
  uri: "file:///cache/body-source.jpg",
  width: 1600,
};

const renderedAsset: BodyPhotoCapturedAsset = {
  height: 1656,
  mimeType: "image/jpeg",
  privacyCropApplied: true,
  source: "library",
  uri: "file:///cache/body-edited.jpg",
  width: 1200,
};

const noopCapture = jest.fn<(asset: BodyPhotoCapturedAsset) => void>();

function renderCapture(
  onCaptured: (asset: BodyPhotoCapturedAsset) => void | Promise<void> = noopCapture,
  options: { readonly initialCaptureMode?: "camera" | "library" } = {},
) {
  return render(
    <SafeAreaProvider initialMetrics={{
      frame: { height: 800, width: 390, x: 0, y: 0 },
      insets: { bottom: 0, left: 0, right: 0, top: 0 },
    }}>
      <BodyPhotoCapture
        completedViews={["front"]}
        initialCaptureMode={options.initialCaptureMode}
        onCancel={jest.fn()}
        onCaptured={onCaptured}
        sex="male"
        view="side"
      />
    </SafeAreaProvider>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
});

test("matches the web upload-first capture hierarchy", () => {
  renderCapture();

  expect(screen.getByRole("header", { name: "عکس‌های استاندارد بدن را اضافه کن" })).toBeTruthy();
  expect(screen.getByLabelText("لباس و پوشش مناسب")).toBeTruthy();
  expect(screen.getByLabelText("مراحل ثبت عکس")).toBeTruthy();
  expect(screen.getByLabelText("نمای نیمرخ، مرحله فعلی")).toBeTruthy();
  expect(screen.getByLabelText("نمای روبه‌رو، انجام‌شده")).toBeTruthy();
  expect(screen.getByLabelText("راهنمای کادر عکس Ghost")).toBeTruthy();
  expect(screen.getAllByText("عکس را زیر راهنمای Ghost قرار بده").length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "استفاده از دوربین راهنما" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "بارگذاری عکس نیمرخ" })).toBeTruthy();
  expect(screen.queryByRole("radio", { name: "دوربین" })).toBeNull();
  expect(screen.queryByRole("radio", { name: "انتخاب عکس" })).toBeNull();
  expect(screen.queryByText("دسترسی دوربین لازم است")).toBeNull();
});

test("opens the web-parity editor after a gallery selection and keeps Ghost resizing independent", async () => {
  jest.mocked(launchImageLibraryAsync).mockResolvedValue({
    canceled: false,
    assets: [selectedLibraryAsset],
  });
  jest.mocked(renderNativeGhostPhoto).mockResolvedValue(renderedAsset);

  renderCapture();
  fireEvent.press(screen.getByRole("button", { name: "بارگذاری عکس نیمرخ" }));

  await waitFor(() => expect(screen.getByLabelText("ویرایشگر کادر عکس")).toBeTruthy());
  expect(screen.getByText("عکس را در قالب قرار بده")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "کوچک‌تر کردن Ghost" }));
  expect(screen.getByRole("button", { name: "کوچک‌تر کردن Ghost" })).toBeTruthy();
  expect(renderNativeGhostPhoto).not.toHaveBeenCalled();

  fireEvent.press(screen.getByRole("button", { name: "بزرگ‌نمایی عکس" }));
  fireEvent.press(screen.getByRole("button", { name: "چرخش عکس به راست" }));

  fireEvent.press(screen.getByRole("button", { name: "استفاده از این عکس" }));
  await waitFor(() => expect(renderNativeGhostPhoto).toHaveBeenCalledWith(expect.objectContaining({
    ghostScale: 0.95,
    source: "library",
    transform: expect.objectContaining({ rotation: 1, scale: 1.1 }),
    uri: selectedLibraryAsset.uri,
    view: "side",
  })));
  await waitFor(() => expect(noopCapture).toHaveBeenCalledWith(renderedAsset));
});

test("keeps the editor open and shows a preparation error when the native renderer fails", async () => {
  jest.mocked(launchImageLibraryAsync).mockResolvedValue({
    canceled: false,
    assets: [selectedLibraryAsset],
  });
  jest.mocked(renderNativeGhostPhoto).mockRejectedValueOnce(new Error("native render failed"));

  renderCapture();
  fireEvent.press(screen.getByRole("button", { name: "بارگذاری عکس نیمرخ" }));
  await waitFor(() => expect(screen.getByLabelText("ویرایشگر کادر عکس")).toBeTruthy());
  fireEvent.press(screen.getByRole("button", { name: "استفاده از این عکس" }));

  await waitFor(() => expect(screen.getByText("این عکس آماده نشد. عکس دیگری انتخاب کن یا دوباره تلاش کن.")).toBeTruthy());
  expect(screen.getByLabelText("ویرایشگر کادر عکس")).toBeTruthy();
});

test("keeps the selected editor state and reports an upload failure separately", async () => {
  const onCaptured = jest.fn<(asset: BodyPhotoCapturedAsset) => Promise<void>>();
  onCaptured.mockRejectedValue(new ApiError(500, "upload rejected"));
  jest.mocked(launchImageLibraryAsync).mockResolvedValue({
    canceled: false,
    assets: [selectedLibraryAsset],
  });
  jest.mocked(renderNativeGhostPhoto).mockResolvedValue(renderedAsset);

  renderCapture(onCaptured);
  fireEvent.press(screen.getByRole("button", { name: "بارگذاری عکس نیمرخ" }));
  await waitFor(() => expect(screen.getByLabelText("ویرایشگر کادر عکس")).toBeTruthy());
  fireEvent.press(screen.getByRole("button", { name: "استفاده از این عکس" }));

  await waitFor(() => expect(screen.getByText("انجام این عملیات با خطای غیرمنتظره روبه‌رو شد. دوباره تلاش کنید.")).toBeTruthy());
  expect(screen.getByLabelText("ویرایشگر کادر عکس")).toBeTruthy();
  expect(onCaptured).toHaveBeenCalledWith(renderedAsset);
});

test("pauses the camera and cancels countdown when the app leaves the foreground", async () => {
  let onAppStateChange: ((nextState: AppStateStatus) => void) | undefined;
  const previousAppState = AppState.currentState;
  Object.defineProperty(AppState, "currentState", { configurable: true, value: "active" });
  const addEventListener = jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
    onAppStateChange = listener;
    return { remove: jest.fn() };
  });
  jest.mocked(useCameraPermission).mockReturnValue({
    canRequestPermission: true,
    hasPermission: true,
    requestPermission: jest.fn<() => Promise<boolean>>().mockResolvedValue(true),
    status: "authorized",
  });
  jest.mocked(useCameraDevice).mockReturnValue({ id: "front" } as never);
  const cameraCalls = (Camera as unknown as { mock: { calls: Array<unknown[]> } }).mock.calls;

  try {
    renderCapture(noopCapture, { initialCaptureMode: "camera" });
    await waitFor(() => expect(Camera).toHaveBeenCalled());
    expect(cameraCalls.at(-1)?.[0]).toEqual(expect.objectContaining({ isActive: true }));
    act(() => {
      const cameraProps = cameraCalls.at(-1)?.[0] as { onPreviewStarted?: () => void } | undefined;
      cameraProps?.onPreviewStarted?.();
    });
    fireEvent.press(screen.getByRole("button", { name: "شروع شمارش ۵ ثانیه‌ای" }));
    expect(screen.getByText("5")).toBeTruthy();

    await act(async () => {
      onAppStateChange?.("background");
    });

    expect(cameraCalls.at(-1)?.[0]).toEqual(expect.objectContaining({ isActive: false }));
    expect(screen.queryByText("در حال شمارش…")).toBeNull();
  } finally {
    addEventListener.mockRestore();
    Object.defineProperty(AppState, "currentState", { configurable: true, value: previousAppState });
  }
});

test("keeps editor gesture ownership while the photo is being dragged", async () => {
  jest.mocked(launchImageLibraryAsync).mockResolvedValue({
    canceled: false,
    assets: [selectedLibraryAsset],
  });

  renderCapture();
  fireEvent.press(screen.getByRole("button", { name: "بارگذاری عکس نیمرخ" }));
  const editor = await screen.findByLabelText("ویرایشگر کادر عکس");

  expect(editor.props.onResponderTerminationRequest?.()).toBe(false);
});

test("handles permanently denied camera permission with settings link and ignores gallery cancel", async () => {
  const settingsSpy = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
  jest.mocked(useCameraPermission).mockReturnValue({
    canRequestPermission: false,
    hasPermission: false,
    requestPermission: jest.fn<() => Promise<boolean>>().mockResolvedValue(false),
    status: "denied",
  });
  jest.mocked(launchImageLibraryAsync).mockResolvedValue({
    canceled: true,
    assets: [],
  } as never);

  try {
    renderCapture(noopCapture, { initialCaptureMode: "camera" });
    const notice = await screen.findByTestId("body-photo-permission-notice");
    expect(notice).toBeTruthy();
    expect(screen.getByText(/اجازهٔ دسترسی به دوربین داده نشد 🔒/)).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "رفتن به تنظیمات" }));
    expect(settingsSpy).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByRole("button", { name: "انتخاب از گالری" }));
    fireEvent.press(await screen.findByRole("button", { name: "بارگذاری عکس نیمرخ" }));
    await waitFor(() => expect(launchImageLibraryAsync).toHaveBeenCalled());
    expect(screen.queryByTestId("body-photo-library-feedback-notice")).toBeNull();
  } finally {
    settingsSpy.mockRestore();
  }
});
