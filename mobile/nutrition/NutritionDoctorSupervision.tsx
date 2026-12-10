import {
  createCommunicationApi,
  hasEligibleNutritionPhysicianPackage,
  type Conversation,
  type EntitlementSnapshot,
} from "@fitician/core";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";

import { useMobileAuth } from "../auth/MobileAuthProvider";
import { ConversationPanel } from "../communication/ConversationPanel";
import { AppIcon, Button, DisclosureCard } from "../ui/components";
import { formatPersianNumber } from "../ui/locale";
import { fiticianTokens } from "../ui/tokens";
import {
  createNutritionPlanApi,
  type PhysicianPlanChanges,
  type WeeklyPlan,
} from "./nutritionPlanApi";

const pendingStatuses = new Set([
  "pending",
  "pending_physician_review",
  "physician_review_in_progress",
  "awaiting_lab_information",
]);

export function NutritionDoctorSupervision({
  entitlementSnapshot = null,
  plan,
}: {
  readonly entitlementSnapshot?: EntitlementSnapshot | null;
  readonly plan: WeeklyPlan | null;
}) {
  const router = useRouter();
  const auth = useMobileAuth();
  const commApi = useMemo(() => createCommunicationApi(auth.request), [auth.request]);
  const planApi = useMemo(
    () => createNutritionPlanApi(auth.request, auth.download),
    [auth.download, auth.request],
  );
  const reviewRequired = plan !== null && plan.physician_review_required === true;
  const isPending = reviewRequired
    && !plan.physician_approved
    && (pendingStatuses.has(plan.review_status) || pendingStatuses.has(plan.lifecycle_status));
  const isApproved = reviewRequired && plan?.physician_approved === true;
  const approvalCopy = plan === null
    ? "پس از ساخت برنامه"
    : !reviewRequired
      ? "بررسی پزشک لازم نیست"
      : isPending
      ? "در انتظار تأیید پزشک"
      : isApproved
        ? "تأییدشده توسط پزشک"
        : "نیازمند بررسی";
  const guidanceCopy = plan?.physician_user_visible_notes
    ?? (!reviewRequired ? "این نسخه به بررسی پزشک نیاز ندارد" : isPending ? "پس از بررسی پزشک" : "راهنمایی ثبت نشده");

  const isEligible = !plan?.is_preview && (
    plan?.physician_supervision_eligible !== undefined
      ? plan.physician_supervision_eligible === true
      : hasEligibleNutritionPhysicianPackage(entitlementSnapshot)
  );

  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const [changesData, setChangesData] = useState<PhysicianPlanChanges | null>(null);
  const [changesLoading, setChangesLoading] = useState(false);
  const [changesError, setChangesError] = useState(false);
  const [changesAttempt, setChangesAttempt] = useState(0);

  useEffect(() => {
    setConversation(null);
    setChatOpen(false);
    setChangesOpen(false);
    setChangesData(null);
    setChangesLoading(false);
    setChangesError(false);
  }, [plan?.id]);

  useEffect(() => {
    if (!isEligible || !plan || plan.is_preview || !reviewRequired || !auth.user?.id) return undefined;
    let active = true;
    const loadConversation = async () => {
      try {
        const loaded = await commApi.conversation("nutrition", { planId: plan.id });
        if (active) setConversation(loaded);
      } catch {
        // Keep current status; chat drawer provides retry when opened.
      }
    };
    void loadConversation();
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void loadConversation();
    }, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [auth.user?.id, commApi, isEligible, plan?.id, plan?.is_preview, reviewRequired]);

  useEffect(() => {
    if (!isEligible || !changesOpen || !plan || !isApproved || !planApi.getPhysicianChanges) return undefined;
    if (changesData && changesData.plan_id === plan.id && !changesError) return undefined;
    let active = true;
    setChangesLoading(true);
    setChangesError(false);
    void planApi.getPhysicianChanges(plan.id)
      .then((result) => {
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
  }, [changesAttempt, changesOpen, isApproved, isEligible, plan?.id, planApi]);

  const chatAvailable = conversation?.available === true;
  const unreadCount = chatAvailable ? (conversation?.unread_count ?? 0) : 0;
  const physicianDisplayName = conversation?.specialist_display_name || plan?.physician_display_name || null;
  const chatSubtitle = !chatAvailable
    ? "بعد از اینکه پزشکت مشخص شد، می‌تونی از همین‌جا بهش پیام بدی."
    : physicianDisplayName
      ? physicianDisplayName
      : "گفت‌وگو با پزشک فعال است";
  const changesSubtitle = !isApproved
    ? "بعد از تأیید پزشکت، تغییرات برنامه رو اینجا می‌بینی."
    : "مشاهدهٔ تغییرات نسخهٔ تأییدشده";

  return (
    <DisclosureCard
      leading={<View style={styles.doctorIcon}><AppIcon color={fiticianTokens.colors.aqua} name="doctor" size={fiticianTokens.iconSize.lg} /></View>}
      style={styles.card}
      summary="خدمات و وضعیت بررسی پزشکی در یک نگاه"
      title="تحت نظر پزشک"
      trailing={plan && <Text style={[
        styles.pendingHeader,
        isApproved ? styles.approvedHeader : !reviewRequired && styles.optionalHeader,
      ]}>● {isApproved ? "تأیید پزشکی" : !reviewRequired ? "بدون نیاز به بررسی" : isPending ? "در انتظار پزشک" : approvalCopy}</Text>}
    >
      <View style={styles.itemGrid}>
        <DoctorItem
          icon="supplement"
          label="مکمل‌های من"
          onPress={() => router.push("/member/nutrition-supplements")}
          subtitle="دستورها و پیگیری مکمل‌ها"
          tag="تجویز و پیگیری"
          variant="supplements"
        />
        <DoctorItem
          icon="check"
          label="تأیید برنامه غذایی"
          pending={isPending}
          subtitle={approvalCopy}
          variant="approved"
        />
        {isEligible ? (
          <>
            <View style={styles.rowGroup} testID="physician-chat-row-group">
              <DoctorItem
                disabled={!chatAvailable}
                expanded={chatAvailable ? chatOpen : undefined}
                icon="feedback"
                label="ارتباط با پزشک"
                onPress={chatAvailable ? () => setChatOpen((value) => !value) : undefined}
                subtitle={chatSubtitle}
                unreadCount={unreadCount}
                variant="chat"
              />
              {chatOpen && chatAvailable && plan ? (
                <View style={styles.drawer} testID="physician-chat-drawer">
                  <ConversationPanel
                    embedded
                    initiallyOpen
                    kind="nutrition"
                    onConversationChange={(next) => { setConversation(next); }}
                    planId={plan.id}
                    unavailableMessage="بعد از اینکه پزشکت مشخص شد، می‌تونی از همین‌جا بهش پیام بدی."
                  />
                </View>
              ) : null}
            </View>

            <View style={styles.rowGroup} testID="physician-changes-row-group">
              <DoctorItem
                disabled={!isApproved || !plan}
                expanded={isApproved && plan ? changesOpen : undefined}
                icon="refresh"
                label="پزشک چه تغییراتی داد؟"
                onPress={isApproved && plan ? () => setChangesOpen((value) => !value) : undefined}
                subtitle={changesSubtitle}
                variant="changes"
              />
              {changesOpen && isApproved && plan ? (
                <View style={styles.drawer} testID="physician-changes-drawer">
                  {changesLoading ? (
                    <Text style={styles.drawerMuted}>در حال بررسی تغییرات…</Text>
                  ) : null}
                  {!changesLoading && changesError ? (
                    <View style={styles.errorRow}>
                      <Text style={styles.errorText}>دریافت تغییرات ناموفق بود.</Text>
                      <Button
                        label="تلاش دوباره"
                        onPress={() => setChangesAttempt((value) => value + 1)}
                        variant="ghost"
                      />
                    </View>
                  ) : null}
                  {!changesLoading && !changesError && changesData ? (
                    <>
                      {changesData.status === "pending_approval" ? (
                        <Text style={styles.drawerMuted}>
                          بعد از تأیید پزشکت، تغییرات برنامه رو اینجا می‌بینی.
                        </Text>
                      ) : null}
                      {changesData.status === "no_changes" ? (
                        <Text style={styles.drawerMuted}>
                          پزشکت برنامه رو بررسی کرد و تغییری نداد.
                        </Text>
                      ) : null}
                      {changesData.status === "baseline_unavailable" ? (
                        <Text style={styles.drawerMuted}>
                          جزئیات تغییرات این نسخه در دسترس نیست.
                        </Text>
                      ) : null}
                      {changesData.status === "changed" ? (
                        <View style={styles.changeList}>
                          {changesData.changes.map((item, idx) => (
                            <Text key={`${item.day_index}-${item.change_type}-${idx}`} style={styles.changeItem}>
                              • {item.summary_fa}
                            </Text>
                          ))}
                        </View>
                      ) : null}
                      {changesData.physician_note ? (
                        <View style={styles.noteBox}>
                          <Text style={styles.noteLabel}>یادداشت پزشک</Text>
                          <Text style={styles.noteBody}>{changesData.physician_note}</Text>
                        </View>
                      ) : null}
                    </>
                  ) : null}
                </View>
              ) : null}
            </View>
          </>
        ) : null}
        <DoctorItem
          icon="lab"
          label="آزمایشات من"
          onPress={() => router.push("/member/nutrition-labs")}
          subtitle="نتایج و سابقه بررسی"
          variant="labs"
        />
        <DoctorItem
          icon="document"
          label="راهنمایی‌های پزشک"
          subtitle={guidanceCopy}
          variant="guidance"
        />
      </View>
    </DisclosureCard>
  );
}

function DoctorItem({
  disabled = false,
  expanded,
  icon,
  label,
  onPress,
  pending = false,
  subtitle,
  tag,
  unreadCount = 0,
  variant,
}: {
  readonly disabled?: boolean;
  readonly expanded?: boolean;
  readonly icon: "check" | "document" | "feedback" | "lab" | "refresh" | "supplement";
  readonly label: string;
  readonly onPress?: () => void;
  readonly pending?: boolean;
  readonly subtitle: string;
  readonly tag?: string;
  readonly unreadCount?: number;
  readonly variant: "approved" | "changes" | "chat" | "guidance" | "labs" | "supplements";
}) {
  const iconColor = variant === "guidance"
    ? fiticianTokens.colors.amber
    : fiticianTokens.colors.aqua;
  const content = (
    <>
      <View style={[styles.itemIcon, styles[`itemIcon_${variant}`]]}>
        <AppIcon color={iconColor} name={icon} size={fiticianTokens.iconSize.md} />
      </View>
      <View style={styles.itemCopy}>
        <View style={styles.itemTitleRow}>
          <Text style={styles.itemTitle}>{label}</Text>
          {tag ? <Text style={styles.itemTag}>{tag}</Text> : null}
          {unreadCount > 0 ? (
            <View accessibilityLabel={`${unreadCount} پیام خوانده‌نشده`} style={styles.unreadBadge}>
              <Text style={styles.unreadText}>{formatPersianNumber(unreadCount)}</Text>
            </View>
          ) : null}
        </View>
        <Text style={[styles.itemSubtitle, pending && styles.pendingSubtitle]}>
          {pending ? "● " : ""}{subtitle}
        </Text>
      </View>
      {onPress ? (
        <AppIcon
          color={fiticianTokens.colors.muted}
          name={expanded === undefined ? "arrowLeft" : expanded ? "chevronUp" : "chevronDown"}
          size={fiticianTokens.iconSize.sm}
        />
      ) : null}
    </>
  );

  if (onPress) {
    return (
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ disabled, expanded }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [styles.item, disabled && styles.itemDisabled, pressed && styles.pressed]}
      >
        {content}
      </Pressable>
    );
  }
  return (
    <View
      accessibilityState={disabled ? { disabled: true } : undefined}
      style={[styles.item, disabled && styles.itemDisabled]}
    >
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  approvedHeader: { color: fiticianTokens.colors.success },
  changeItem: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 22,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  changeList: {
    gap: fiticianTokens.spacing[2],
  },
  drawer: {
    backgroundColor: fiticianTokens.colors.surface,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    gap: fiticianTokens.spacing[2],
    padding: fiticianTokens.spacing[3],
  },
  drawerMuted: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 22,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  errorRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    gap: fiticianTokens.spacing[2],
  },
  errorText: {
    color: fiticianTokens.colors.danger,
    flex: 1,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  noteBox: {
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.small,
    borderWidth: 1,
    gap: fiticianTokens.spacing[1],
    padding: fiticianTokens.spacing[2],
  },
  noteBody: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 20,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  noteLabel: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: 10,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  optionalHeader: { color: fiticianTokens.colors.muted },
  card: {
    backgroundColor: "rgba(9, 54, 51, 0.45)",
    borderColor: fiticianTokens.colors.line,
    marginBottom: fiticianTokens.spacing[1],
    padding: 0,
  },
  doctorIcon: {
    alignItems: "center",
    backgroundColor: "rgba(80, 223, 206, 0.14)",
    borderColor: "rgba(80, 223, 206, 0.3)",
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    height: 44,
    justifyContent: "center",
    width: 44,
  },
  item: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    flexDirection: "row",
    gap: fiticianTokens.spacing[3],
    minHeight: 72,
    paddingHorizontal: fiticianTokens.spacing[3],
    paddingVertical: fiticianTokens.spacing[3],
  },
  itemCopy: {
    flex: 1,
    gap: fiticianTokens.spacing[1],
    minWidth: 0,
  },
  itemDisabled: {
    opacity: 0.72,
  },
  itemGrid: {
    gap: fiticianTokens.spacing[2],
  },
  itemIcon: {
    alignItems: "center",
    borderRadius: fiticianTokens.radii.small,
    borderWidth: 1,
    height: 38,
    justifyContent: "center",
    width: 38,
  },
  itemIcon_approved: {
    backgroundColor: "rgba(102, 200, 159, 0.15)",
    borderColor: "rgba(102, 200, 159, 0.35)",
  },
  itemIcon_changes: {
    backgroundColor: "rgba(120, 190, 255, 0.15)",
    borderColor: "rgba(120, 190, 255, 0.35)",
  },
  itemIcon_chat: {
    backgroundColor: "rgba(80, 223, 206, 0.15)",
    borderColor: "rgba(80, 223, 206, 0.35)",
  },
  itemIcon_guidance: {
    backgroundColor: "rgba(242, 184, 91, 0.15)",
    borderColor: "rgba(242, 184, 91, 0.35)",
  },
  itemIcon_labs: {
    backgroundColor: "rgba(150, 160, 255, 0.15)",
    borderColor: "rgba(150, 160, 255, 0.35)",
  },
  itemIcon_supplements: {
    backgroundColor: "rgba(80, 223, 206, 0.12)",
    borderColor: "rgba(80, 223, 206, 0.3)",
  },
  itemTag: {
    backgroundColor: "rgba(80, 223, 206, 0.14)",
    borderColor: "rgba(80, 223, 206, 0.3)",
    borderRadius: fiticianTokens.radii.pill,
    borderWidth: 1,
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: 9,
    paddingHorizontal: fiticianTokens.spacing[2],
    paddingVertical: 1,
    textAlign: "center",
    writingDirection: "rtl",
  },
  itemTitle: {
    color: fiticianTokens.colors.ink,
    flexShrink: 1,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  itemTitleRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: fiticianTokens.spacing[2],
  },
  itemSubtitle: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 20,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  pendingHeader: {
    color: fiticianTokens.colors.danger,
    flexShrink: 1,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: 10,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  pendingSubtitle: {
    color: fiticianTokens.colors.danger,
  },
  pressed: {
    opacity: 0.82,
  },
  rowGroup: {
    gap: fiticianTokens.spacing[2],
  },
  unreadBadge: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.aqua,
    borderRadius: fiticianTokens.radii.pill,
    justifyContent: "center",
    minHeight: 20,
    minWidth: 20,
    paddingHorizontal: 6,
  },
  unreadText: {
    color: fiticianTokens.colors.canvas,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: 10,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
  },
});
