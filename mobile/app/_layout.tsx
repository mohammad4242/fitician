import "../platform/sentry";
import { useEffect, useMemo, useRef } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import * as Notifications from "expo-notifications";
import { Stack, usePathname } from "expo-router";
import { InteractionManager, StyleSheet, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { createMobileQueryClient } from "../data/queryClient";
import { MobileQueryCacheBoundary } from "../data/MobileQueryCacheBoundary";
import { MobileAuthProvider, useMobileAuth } from "../auth/MobileAuthProvider";
import { EntitlementProvider } from "../entitlements/EntitlementProvider";
import { logMobileRuntimeConfiguration } from "../config/nativeRuntimeConfig";
import { E2ERoleNavigator } from "../e2e/RoleNavigator";
import { connectivityMonitor } from "../platform/connectivity";
import { flushMobileClientDiagnostics } from "../platform/clientDiagnostics";
import {
  completeMobileColdStart,
  mobilePerformanceRecorder,
  type PerformanceMeasurement,
} from "../platform/performance";
import {
  getNativePushToken,
  nativePushTokenFromDevicePushToken,
  prepareNotifications,
} from "../notifications/notificationPermission";
import { createNotificationApi } from "../notifications/notificationApi";
import { registerNotifications } from "../notifications/notificationRegistration";
import { configureNotificationRuntime } from "../notifications/notificationRuntime";
import { NotificationRoutingBootstrap } from "../notifications/NotificationRoutingBootstrap";
import { MobileRouteStateProviderFromAuth } from "../ui/navigation/RouteGuards";
import { AndroidBackBehaviorProvider } from "../ui/navigation/BackBehaviorProvider";
import { AndroidStartupSplash } from "../ui/navigation/AndroidStartupSplash";
import { RTL_LAYOUT, configureFiticianRtl } from "../ui/rtl";
import "../platform/backgroundSync";

const queryClient = createMobileQueryClient();
configureFiticianRtl();
configureNotificationRuntime();

function NotificationPermissionBootstrap() {
  const auth = useMobileAuth();
  const notificationApi = useMemo(() => createNotificationApi(auth.request), [auth.request]);

  useEffect(() => {
    if (auth.status !== "signed_in") {
      return;
    }
    let active = true;
    const registerToken = async ({ provider, token }: { provider: "fcm" | "apns"; token: string }) => {
      if (!active) return;
      await notificationApi.registerCurrentDevice(token, provider);
    };
    const tokenSubscription = Notifications.addPushTokenListener((token) => {
      const nativeToken = nativePushTokenFromDevicePushToken(token);
      if (nativeToken === null) return;
      void registerToken(nativeToken).catch(() => undefined);
    });
    void registerNotifications({
      prepare: prepareNotifications,
      getToken: getNativePushToken,
      register: registerToken,
    }).catch(() => undefined);
    return () => {
      active = false;
      tokenSubscription.remove();
    };
  }, [auth.status, notificationApi]);

  return null;
}

function ScreenTransitionPerformanceBootstrap() {
  const pathname = usePathname();
  const previousPathname = useRef(pathname);
  const pendingMeasurement = useRef<(() => PerformanceMeasurement) | null>(null);

  useEffect(() => {
    if (previousPathname.current === pathname) {
      return undefined;
    }
    previousPathname.current = pathname;
    const complete = mobilePerformanceRecorder.start("screen_transition");
    pendingMeasurement.current = complete;
    const task = InteractionManager.runAfterInteractions(() => {
      if (pendingMeasurement.current === complete) {
        pendingMeasurement.current = null;
        complete();
      }
    });
    return () => {
      task.cancel();
      if (pendingMeasurement.current === complete) {
        pendingMeasurement.current = null;
        complete();
      }
    };
  }, [pathname]);

  return null;
}

export default function RootLayout() {
  useEffect(() => {
    completeMobileColdStart();
    logMobileRuntimeConfiguration();
    connectivityMonitor.start();
    const unsubscribeDiagnostics = connectivityMonitor.subscribe((state) => {
      if (state.isOnline) void flushMobileClientDiagnostics();
    });
    return () => {
      unsubscribeDiagnostics();
      connectivityMonitor.stop();
    };
  }, []);

  return (
    <SafeAreaProvider>
      <View style={[styles.appRoot, RTL_LAYOUT]}>
        <ScreenTransitionPerformanceBootstrap />
        <MobileAuthProvider>
          <E2ERoleNavigator />
          <NotificationPermissionBootstrap />
          <NotificationRoutingBootstrap />
          <EntitlementProvider>
            <MobileRouteStateProviderFromAuth>
              <AndroidBackBehaviorProvider>
                <QueryClientProvider client={queryClient}>
                  <MobileQueryCacheBoundary>
                    <Stack screenOptions={{ headerShown: false }} />
                  </MobileQueryCacheBoundary>
                </QueryClientProvider>
              </AndroidBackBehaviorProvider>
            </MobileRouteStateProviderFromAuth>
          </EntitlementProvider>
          <AndroidStartupSplash />
        </MobileAuthProvider>
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  appRoot: {
    flex: 1,
  },
});
