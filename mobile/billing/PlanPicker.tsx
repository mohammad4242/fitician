import { createCorrelationId, type PlanUpgradeIntent } from "@fitician/core";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";

import { type ScrollView, type ScrollViewProps } from "react-native";

import { useMobileAuth } from "../auth/MobileAuthProvider";
import { PlansScreen, recoverPickerIntent } from "./PlansScreen";

export type PickerOrigin = "training" | "nutrition" | "nutrition-plan";
export type NativePickerIntent = PlanUpgradeIntent & { origin: PickerOrigin; scrollY: number };

export function usePlanPickerScroll() {
  const offset = useRef(0);
  const scrollRef = useRef<ScrollView>(null);
  const onScroll: NonNullable<ScrollViewProps["onScroll"]> = (event) => {
    offset.current = event.nativeEvent.contentOffset.y;
  };
  return { offset, scrollRef, onScroll };
}

export type PickerScroll = ReturnType<typeof usePlanPickerScroll>;

type OpenIntent = Omit<PlanUpgradeIntent, "operationId"> & { operationId?: string };

const Picker = createContext<{
  openPicker: (intent: OpenIntent) => void;
  returned: PlanUpgradeIntent | null;
}>({ openPicker: () => undefined, returned: null });

export function usePlanPicker() {
  return useContext(Picker);
}

export function PlanPickerProvider({ children, product, origin = product, scroll }: {
  children: ReactNode;
  product: PlanUpgradeIntent["product"];
  origin?: PickerOrigin;
  scroll?: PickerScroll;
}) {
  const { user } = useMobileAuth();
  const userId = user?.id;
  const [intent, setIntent] = useState<NativePickerIntent | null>(null);
  const [visible, setVisible] = useState(false);
  const paymentPending = useRef(false);
  const [returned, setReturned] = useState<PlanUpgradeIntent | null>(null);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void recoverPickerIntent(userId, origin).then((pending) => {
      if (active && pending) {
        paymentPending.current = true;
        setIntent((current) => current ?? pending);
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [origin, userId]);

  const restoreOffset = scroll?.scrollRef;
  const onReturn = useCallback((completed: NativePickerIntent | null) => {
    paymentPending.current = false;
    if (completed) {
      requestAnimationFrame(() => restoreOffset?.current?.scrollTo({ y: completed.scrollY, animated: false }));
    }
    setVisible(false);
    setReturned(completed);
    setIntent(null);
  }, [restoreOffset]);

  return (
    <Picker.Provider value={{
      returned,
      openPicker: (next) => {
        setReturned(null);
        if (!paymentPending.current || !intent) {
          setIntent({ ...next, origin, scrollY: scroll?.offset.current ?? 0, operationId: next.operationId ?? createCorrelationId() });
        }
        setVisible(true);
      },
    }}>
      {children}
      {intent && <PlansScreen key={intent.operationId} embedded={{
        intent, visible, onReturn,
        onPending: (pending) => { paymentPending.current = pending; },
        onClose: () => {
          setVisible(false);
          if (!paymentPending.current) setIntent(null);
        },
      }} />}
    </Picker.Provider>
  );
}
