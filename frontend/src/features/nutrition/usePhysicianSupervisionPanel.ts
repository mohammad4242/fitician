import { type Conversation } from "@fitician/core";
import { useEffect, useState } from "react";

import { communicationApi } from "../communication/api";
import { getNutritionPhysicianChanges } from "./api";
import type { PhysicianPlanChanges } from "./types";

export function usePhysicianSupervisionPanel({
  planId,
  canReadConversation,
  canReadChanges,
}: {
  planId: string | null;
  canReadConversation: boolean;
  canReadChanges: boolean;
}) {
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const [changesData, setChangesData] = useState<PhysicianPlanChanges | null>(null);
  const [changesLoading, setChangesLoading] = useState(false);
  const [changesError, setChangesError] = useState(false);
  const [changesAttempt, setChangesAttempt] = useState(0);

  useEffect(() => {
    if (!canReadConversation || planId === null) return;
    let active = true;
    const loadConversation = async () => {
      try {
        const loaded = await communicationApi.conversation("nutrition", { planId });
        if (active) setConversation(loaded);
      } catch {
        // The conversation panel handles explicit retries.
      }
    };
    void loadConversation();
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden") void loadConversation();
    }, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [canReadConversation, planId]);

  const hasChanges = changesData?.plan_id === planId;
  useEffect(() => {
    if (!canReadChanges || !changesOpen || planId === null || hasChanges) return;
    let active = true;
    setChangesLoading(true);
    setChangesError(false);
    void getNutritionPhysicianChanges(planId)
      .then(result => {
        if (!active) return;
        setChangesData(result);
        setChangesLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setChangesError(true);
        setChangesLoading(false);
      });
    return () => { active = false; };
  }, [canReadChanges, changesOpen, planId, hasChanges, changesAttempt]);

  return {
    conversation, setConversation, chatOpen, setChatOpen, changesOpen, setChangesOpen,
    changesData: hasChanges ? changesData : null, changesLoading, changesError,
    retryChanges: () => setChangesAttempt(attempt => attempt + 1),
  };
}
