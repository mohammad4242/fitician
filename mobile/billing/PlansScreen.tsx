import { useEffect, useMemo, useRef, useState } from "react";
import { AppState, LayoutAnimation, Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import * as SecureStore from "expo-secure-store";

import {
  ApiError,
  billingCategories,
  defaultBillingCategory,
  getBodyAnalysisQuotaEstimate,
  groupBillingOffers,
  isBillingPackageCode,
  packagesForBillingCategory,
  planProductForEntitlement,
  planUpgradeMessages,
  planUpgradeReason,
  type BillingCategory,
  type BillingPackageCode,
  type EntitlementSnapshot,
} from "@fitician/core";
import fa from "@fitician/core/i18n/fa";
import { formatTehranDate } from "@fitician/core";
import type { BillingOffer, BillingOrder, PaymentProviderCode } from "@fitician/core/billing";

import { nutritionKeys, programTimelineKeys, workoutKeys } from "../data/queryKeys";
import { useMobileAuth } from "../auth/MobileAuthProvider";
import { getMobileRuntimeConfig } from "../config/nativeRuntimeConfig";
import { useMobileEntitlements } from "../entitlements/EntitlementProvider";
import { AppIcon, Button, Card, Notice, PageHeading, Sheet, Skeleton } from "../ui/components";
import { Screen } from "../ui/layout";
import { mobileRequestErrorMessage } from "../ui/requestState";
import { RTL_ROW, RTL_TEXT } from "../ui/rtl";
import { fiticianTokens } from "../ui/tokens";
import type { NativePickerIntent, PickerOrigin } from "./PlanPicker";
import { createBillingApi } from "./billingApi";
import { createPaymentRecovery, externalBillingAllowed } from "./paymentRecovery";
import { createPurchaseService } from "./purchaseService";

const billing = fa.translation.billing;
const purchaseKeyStore = { get: SecureStore.getItemAsync, set: SecureStore.setItemAsync };
type PaymentMessage = "success" | "pending" | "failed" | "cancelled" | "expired" | "previous";
type CheckoutAvailability = PaymentProviderCode | "disabled" | "loading" | "unavailable";

function paymentMessage(status: BillingOrder["status"]): PaymentMessage {
  if (status === "cancelled" || status === "expired" || status === "failed") return status;
  return status === "paid" || status === "refunded" ? "previous" : "pending";
}

function providerUnavailable() {
  return new ApiError(503, "Payment provider unavailable", null, "BILLING_PROVIDER_UNAVAILABLE");
}
const packageDetails = {
  training: billing.packageDetails.training,
  training_coach: billing.packageDetails.trainingCoach,
  nutrition: billing.packageDetails.nutrition,
  nutrition_physician: billing.packageDetails.nutritionPhysician,
  complete: billing.packageDetails.complete,
  complete_care: billing.packageDetails.completeCare,
} as const;
const packageIcons = {
  training: "training",
  training_coach: "profile",
  nutrition: "nutrition",
  nutrition_physician: "doctor",
  complete: "flash",
  complete_care: "shield",
} as const;

function parsePurchaseReturn(value: string) {
  try {
    const target = JSON.parse(value) as { product?: unknown; planId?: unknown };
    if ((target.product === "training" || target.product === "nutrition") && typeof target.planId === "string") {
      return { product: target.product, planId: target.planId };
    }
  } catch {
    // A previous app version or interrupted checkout can leave no return destination.
  }
  return null;
}

type EmbeddedPicker = {
  intent: NativePickerIntent;
  visible: boolean;
  onClose: () => void;
  onReturn: (intent: NativePickerIntent | null) => void;
  onPending: (pending: boolean) => void;
};

export function nativePickerOrderKey(userId: string, origin: PickerOrigin) {
  return `billing-picker-order-${userId}-${origin}`;
}

export async function recoverPickerIntent(userId: string, origin: PickerOrigin) {
  const orderId = await purchaseKeyStore.get(nativePickerOrderKey(userId, origin));
  if (!orderId) return null;
  const raw = await purchaseKeyStore.get(`billing-return-${userId}-${orderId}`);
  if (!raw) return null;
  const intent = JSON.parse(raw) as NativePickerIntent;
  return intent.origin === origin && typeof intent.operationId === "string" ? intent : null;
}

export function PlansScreen({ embedded }: { embedded?: EmbeddedPicker } = {}) {
  const auth = useMobileAuth();
  const { snapshot, paymentStatus, refresh, refreshAndWait = refresh } = useMobileEntitlements();
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ required?: string; planId?: string; reason?: string }>();
  const product = embedded?.intent.product ?? planProductForEntitlement(params.required);
  const reason = embedded?.intent.reason ?? planUpgradeReason(params.reason);
  const planId = typeof params.planId === "string" && params.planId.length > 0 ? params.planId : null;
  const intent = embedded?.intent;
  const returnTarget = useMemo(() => intent ?? (product === null || planId === null ? null : { product, planId }), [intent, product, planId]);

  const api = useMemo(() => createBillingApi(auth.request), [auth.request]);
  const purchaseService = useMemo(() => createPurchaseService(api, (url) => Linking.openURL(url)), [api]);
  const userId = auth.user?.id;
  const returnOrderKey = userId ? (intent
    ? nativePickerOrderKey(userId, intent.origin) : `billing-preview-order-${userId}`) : null;
  const onReturn = embedded?.onReturn;
  const recovery = useMemo(() => userId ? createPaymentRecovery(api, purchaseKeyStore, userId) : null, [api, userId]);
  const runtime = getMobileRuntimeConfig();
  const externalAllowed = externalBillingAllowed(
    Platform.OS, runtime.externalBillingEnabled === true, runtime.billingDistribution ?? "store",
  );
  const canUseFake = runtime.environment === "development";
  const [discoveredProvider, setDiscoveredProvider] = useState<CheckoutAvailability>("loading");
  const [checkoutError, setCheckoutError] = useState<unknown>(null);
  const [offers, setOffers] = useState<BillingOffer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown | null>(null);
  const [busyOffer, setBusyOffer] = useState<string | null>(null);
  const purchaseInFlight = useRef(false);
  const openedOrder = useRef<{ userId: string; orderId: string } | null>(null);
  const [verifiedOrder, setVerifiedOrder] = useState<string | null>(null);

  const [purchaseMessage, setMessage] = useState<PaymentMessage | null>(null);
  const message = purchaseMessage ?? (embedded ? null : paymentStatus === "verified" ? "success" : paymentStatus);
  const initialCategory = product ?? defaultBillingCategory(snapshot?.primary_package);
  const [category, setCategory] = useState<BillingCategory>(initialCategory);
  const [selectedDurations, setSelectedDurations] = useState<Partial<Record<BillingPackageCode, BillingOffer["duration_weeks"]>>>({});
  const [expandedPackages, setExpandedPackages] = useState<Partial<Record<BillingPackageCode, boolean>>>({});
  const provider = externalAllowed ? discoveredProvider : canUseFake ? "fake" : "disabled";

  useEffect(() => {
    if (verifiedOrder === null || !userId) return;
    let active = true;
    void (async () => {
      await refreshAndWait();
      if (!active) return;
      const saved = await purchaseKeyStore.get(`billing-return-${userId}-${verifiedOrder}`).catch(() => null);
      const target = saved === null ? returnTarget : parsePurchaseReturn(saved);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: workoutKeys.all }),
        queryClient.invalidateQueries({ queryKey: nutritionKeys.all }),
        queryClient.invalidateQueries({ queryKey: programTimelineKeys.all }),
      ]);
      if (!active || target === null) return;
      if (saved !== null) {
        if (returnOrderKey !== null) void purchaseKeyStore.set(returnOrderKey, "").catch(() => {});
        void purchaseKeyStore.set(`billing-return-${userId}-${verifiedOrder}`, "").catch(() => {});
      }
      if (intent) {
        onReturn?.(intent);
        return;
      }
      router.replace({
        pathname: target.product === "training" ? "/member/workouts" : "/member/nutrition-plan",
        params: { planId: target.planId ?? undefined },
      });
    })();
    return () => { active = false; };
  }, [intent, onReturn, queryClient, refreshAndWait, returnOrderKey, returnTarget, router, userId, verifiedOrder]);

  useEffect(() => { setCategory(initialCategory); }, [initialCategory]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void api.getOffers().then((result) => {
      if (!active) return;
      setOffers(result);
      setError(null);
    }).catch((loadError: unknown) => {
      if (active) setError(loadError);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [api]);

  useEffect(() => {
    if (!externalAllowed) return;
    let active = true;
    setDiscoveredProvider("loading");
    setCheckoutError(null);
    void api.getCheckoutMethods().then(({ providers }) => {
      if (!active) return;
      if (providers.includes("tetrapay")) setDiscoveredProvider("tetrapay");
      else if (canUseFake && providers.includes("fake")) setDiscoveredProvider("fake");
      else {
        setDiscoveredProvider("unavailable");
        setCheckoutError(providerUnavailable());
      }
    }).catch((cause: unknown) => {
      if (!active) return;
      setDiscoveredProvider("unavailable");
      setCheckoutError(cause);
    });
    return () => { active = false; };
  }, [api, canUseFake, externalAllowed]);

  useEffect(() => {
    if ((!externalAllowed && !intent) || !recovery) return;
    let active = true;
    let running = false;
    async function recoverPayment() {
      if (running || !recovery) return;
      running = true;
      try {
        const remembered = returnOrderKey === null
          ? null
          : await purchaseKeyStore.get(returnOrderKey).catch(() => null);
        const results = await recovery.recover();
        if (!active) return;
        const openedOrderId = openedOrder.current?.userId === userId ? openedOrder.current?.orderId : undefined;
        const orderId = openedOrderId ?? (remembered || undefined);
        const result = orderId ? results.find((payment) => payment.order_id === orderId) : results[0];
        if (result) {
          setMessage(result.verified ? "success" : paymentMessage(result.order_status));
          if (result.verified && (orderId !== undefined || !returnTarget)) {
            setVerifiedOrder(result.order_id);
          } else if (orderId && ["failed", "cancelled", "expired"].includes(result.order_status)) {
            await finishFailedPurchase(orderId);
          }
        } else if (orderId) {
          const order = await api.getOrder(orderId);
          if (active && (openedOrder.current?.orderId ?? remembered) === orderId) {
            setMessage(order.status === "paid" ? "success" : paymentMessage(order.status));
            if (order.status === "paid") setVerifiedOrder(orderId);
            else if (["failed", "cancelled", "expired"].includes(order.status)) await finishFailedPurchase(orderId);
          }
        }
      } catch {
        // Keep the payment pending while verification is unreachable.
      } finally {
        if (active) void refresh();
        running = false;
      }
    }
    void recoverPayment();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void recoverPayment();
    });
    return () => { active = false; subscription.remove(); };
  }, [api, externalAllowed, intent, recovery, refresh, returnOrderKey, returnTarget, userId]);

  async function finishFailedPurchase(orderId: string) {
    if (!intent || !userId || !returnOrderKey) return;
    await Promise.all([
      purchaseKeyStore.set(returnOrderKey, ""),
      purchaseKeyStore.set(`billing-return-${userId}-${orderId}`, ""),
    ]);
    onReturn?.(null);
  }

  async function buy(offer: BillingOffer) {
    if (!offer.is_available || purchaseInFlight.current || !recovery
      || (provider !== "tetrapay" && provider !== "fake")) return;
    purchaseInFlight.current = true;
    embedded?.onPending(true);
    setBusyOffer(offer.offer_code);
    setMessage(null);
    setError(null);
    let pending = false;
    try {
      const { orderStatus, checkout } = await recovery.begin(offer.offer_code, provider);
      if (!checkout) {
        void refresh();
        setMessage(paymentMessage(orderStatus));
        return;
      }
      if ((checkout.provider === "tetrapay" || intent) && userId) {
        openedOrder.current = { orderId: checkout.order_id, userId };
        if (returnTarget !== null && returnOrderKey !== null) {
          await purchaseKeyStore.set(`billing-return-${userId}-${checkout.order_id}`, JSON.stringify({ ...returnTarget, offerCode: offer.offer_code }));
          await purchaseKeyStore.set(returnOrderKey, checkout.order_id);
        }
        pending = true;
        setMessage("pending");
      }
      const result = await purchaseService.completeCheckout(checkout);
      if (result?.verified && result.order_id === checkout.order_id) {
        setVerifiedOrder(result.order_id);
        setMessage("success");
      } else if (result) {
        setMessage(paymentMessage(result.order_status));
        if (["failed", "cancelled", "expired"].includes(result.order_status)) await finishFailedPurchase(result.order_id);
      } else if (checkout.provider !== "tetrapay") {
        setMessage("pending");
      }
    } catch (purchaseError) {
      setMessage(null);
      setError(purchaseError);
    } finally {
      purchaseInFlight.current = false;
      if (!pending) embedded?.onPending(false);
      setBusyOffer(null);
    }
  }

  const groupedOffers = useMemo(() => groupBillingOffers(offers), [offers]);
  const visiblePackages = packagesForBillingCategory[category].filter((code) => groupedOffers.has(code));

  const content = (
    <>
      {embedded ? <Text style={styles.pickerCopy}>{reason ? planUpgradeMessages.fa[reason] : billing.pricingSubtitle}</Text>
        : <PageHeading eyebrow={billing.plans} supportingText={reason === null ? billing.pricingSubtitle : planUpgradeMessages.fa[reason]} title={billing.choosePlan} />}

      {snapshot ? <CurrentPackageCard snapshot={snapshot} /> : null}
      <View accessibilityRole="tablist" style={styles.categorySelector}>
        {billingCategories.map((item) => {
          const selected = item === category;
          return (
            <Pressable
              accessibilityLabel={billing.categories[item]}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              key={item}
              onPress={() => setCategory(item)}
              style={({ pressed }) => [styles.categoryButton, selected && styles.categoryButtonSelected, pressed && styles.pressed]}
            >
              <Text style={[styles.categoryLabel, selected && styles.categoryLabelSelected]}>{billing.categories[item]}</Text>
            </Pressable>
          );
        })}
      </View>
      {message === "success" ? <Notice message={billing.accessActive} variant="success" /> : null}
      {message === "pending" ? <Notice message={billing.paymentPending} variant="info" /> : null}
      {message === "failed" ? <Notice message={billing.paymentFailed} variant="danger" /> : null}
      {message === "cancelled" ? <Notice message="پرداخت لغو شد" variant="info" /> : null}
      {message === "expired" ? <Notice message="مهلت پرداخت تمام شد" variant="info" /> : null}
      {message === "previous" ? <Notice message="سفارش قبلیت ثبت شده. وضعیت اشتراکت رو بررسی کن." variant="info" /> : null}
      {error !== null ? <Notice message={mobileRequestErrorMessage(error, billing.loadError, { audience: "member", context: "billing" })} variant="danger" /> : null}
      {checkoutError !== null ? <Notice message={mobileRequestErrorMessage(checkoutError, billing.loadError, { audience: "member", context: "billing" })} variant="danger" /> : null}
      {provider === "disabled" ? <Notice message="خرید در این نسخه فعال نیست" variant="info" /> : null}
      {loading ? <Skeleton accessibilityLabel={billing.loading} height={180} /> : null}
      {!loading && !error && offers.length === 0 ? <Notice message={billing.noOffers} variant="info" /> : null}
      {!loading && visiblePackages.length > 0 ? (
        <View style={styles.offerList}>
          {visiblePackages.map((packageCode) => {
            const packageOffers = groupedOffers.get(packageCode) ?? [];
            const selectedDuration = selectedDurations[packageCode] ?? packageOffers[0]?.duration_weeks;
            const selectedOffer = packageOffers.find((item) => item.duration_weeks === selectedDuration) ?? packageOffers[0];
            if (!selectedOffer) return null;
            return (
              <PackageCard
                active={snapshot?.primary_package === packageCode}
                busyOffer={busyOffer}
                canBuy={provider === "fake" || provider === "tetrapay"}
                expanded={expandedPackages[packageCode] ?? false}
                key={packageCode}
                offers={packageOffers}
                onBuy={(item) => void buy(item)}
                onSelectDuration={(duration) => setSelectedDurations((current) => ({ ...current, [packageCode]: duration }))}
                onToggleFeatures={() => {
                  LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                  setExpandedPackages((current) => ({ ...current, [packageCode]: !current[packageCode] }));
                }}
                packageCode={packageCode}
                selectedOffer={selectedOffer}
              />
            );
          })}
        </View>
      ) : null}
      {!embedded && <Button label={billing.purchaseHistory} onPress={() => router.push("/member/billing-history")} variant="secondary" />}
    </>
  );
  return embedded
    ? <Sheet backdropCloseLabel="بستن از پس‌زمینه" onClose={embedded.onClose} title="بسته‌ای که به هدفت می‌خوره رو انتخاب کن" visible={embedded.visible}>
        <View style={styles.screen}>{content}</View>
      </Sheet>
    : <Screen contentWidth="reading" contentContainerStyle={styles.screen}>{content}</Screen>;
}

type PackageCardProps = {
  readonly active: boolean;
  readonly busyOffer: string | null;
  readonly canBuy: boolean;
  readonly expanded: boolean;
  readonly offers: readonly BillingOffer[];
  readonly onBuy: (offer: BillingOffer) => void;
  readonly onSelectDuration: (duration: BillingOffer["duration_weeks"]) => void;
  readonly onToggleFeatures: () => void;
  readonly packageCode: BillingPackageCode;
  readonly selectedOffer: BillingOffer;
};

function PackageCard({ active, busyOffer, canBuy, expanded, offers, onBuy, onSelectDuration, onToggleFeatures, packageCode, selectedOffer }: PackageCardProps) {
  const details = packageDetails[packageCode];
  const quota = getBodyAnalysisQuotaEstimate(selectedOffer);
  const duration = durationLabel(selectedOffer.duration_weeks);
  const premium = packageCode === "complete_care";
  const featured = packageCode === "complete";

  return (
    <Card style={[styles.offerCard, active && styles.activeCard, featured && styles.featuredCard, premium && styles.premiumCard]} testID={`billing-package-${packageCode}`} variant={premium ? "raised" : "default"}>
      <View style={styles.cardTopline}>
        <View style={[styles.iconContainer, premium && styles.premiumIcon]}><AppIcon color={fiticianTokens.colors.aqua} name={packageIcons[packageCode]} /></View>
        <View style={styles.badgeRow}>
          {active ? <Badge label={billing.activeBadge} success /> : null}
          {details.badge ? <Badge label={details.badge} /> : null}
        </View>
      </View>
      <Text accessibilityRole="header" style={styles.packageName}>{details.name}</Text>
      <Text style={styles.packageSubtitle}>{details.subtitle}</Text>
      <Text style={styles.tagline}>{details.tagline}</Text>
      <View style={styles.features}>
        {(expanded ? details.features : details.features.slice(0, 4)).map((feature) => (
          <View key={feature} style={styles.featureRow}>
            <View style={styles.checkContainer}><AppIcon color={fiticianTokens.colors.aqua} name="check" size={13} /></View>
            <Text style={styles.featureText}>{feature}</Text>
          </View>
        ))}
      </View>
      {details.features.length > 4 ? (
        <Pressable accessibilityLabel={`${expanded ? billing.showFewerFeatures : billing.showAllFeatures} ${details.name}`} accessibilityRole="button" accessibilityState={{ expanded }} onPress={onToggleFeatures} style={({ pressed }) => [styles.featureToggle, pressed && styles.pressed]}>
          <Text style={styles.featureToggleText}>{expanded ? billing.showFewerFeatures : billing.showAllFeatures}</Text>
          <AppIcon color={fiticianTokens.colors.aqua} name={expanded ? "chevronUp" : "chevronDown"} size={18} />
        </Pressable>
      ) : null}
      <View style={styles.purchaseBlock}>
        <Text style={styles.durationEyebrow}>{billing.chooseDuration}</Text>
        <View style={styles.durationSelector}>
          {offers.map((offer) => {
            const label = durationLabel(offer.duration_weeks);
            const selected = offer.offer_code === selectedOffer.offer_code;
            return (
              <Pressable
                accessibilityLabel={interpolate(billing.selectedDuration, { duration: label, package: details.name })}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                key={offer.offer_code}
                onPress={() => onSelectDuration(offer.duration_weeks)}
                style={({ pressed }) => [styles.durationButton, selected && styles.durationButtonSelected, pressed && styles.pressed]}
              >
                <Text style={[styles.durationText, selected && styles.durationTextSelected]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
        {quota ? (
          <View style={styles.quotaHighlight}>
            <AppIcon color={fiticianTokens.colors.aqua} name="bodyAnalysis" size={18} />
            <Text style={styles.quotaText}>{interpolate(quota.windowDays === 7 ? billing.bodyAnalysisWeeklyQuota : billing.bodyAnalysisQuota, {
              limit: formatNumber(quota.limit), total: formatNumber(quota.estimatedTotal), windowDays: formatNumber(quota.windowDays),
            })}</Text>
          </View>
        ) : null}
        <Text style={styles.offerPrice}>{selectedOffer.price_irr === null || selectedOffer.currency === null ? billing.offerUnavailable : formatAmount(selectedOffer.price_irr, selectedOffer.currency)}</Text>
        {!selectedOffer.is_available ? <Text style={styles.unavailableText}>{billing.offerUnavailable}</Text> : null}
        <Button
          disabled={!canBuy || !selectedOffer.is_available || busyOffer !== null}
          label={interpolate(billing.buySelectedPackage, { duration, package: details.name })}
          loading={busyOffer === selectedOffer.offer_code}
          onPress={() => onBuy(selectedOffer)}
        >
          {billing.buy}
        </Button>
      </View>
    </Card>
  );
}

function CurrentPackageCard({ snapshot }: { readonly snapshot: EntitlementSnapshot }) {
  const now = Date.now();
  const expiry = snapshot.trial.active ? snapshot.trial.ends_at : snapshot.grants
    .filter((grant) => {
      const startsAt = Date.parse(grant.starts_at);
      const endsAt = grant.ends_at === null ? null : Date.parse(grant.ends_at);
      return grant.package_code === snapshot.primary_package && grant.revoked_at === null
        && startsAt <= now && (endsAt === null || endsAt > now);
    })
    .map((grant) => grant.ends_at)
    .filter((value): value is string => value !== null)
    .sort()
    .at(-1);
  const currentPackageName = isBillingPackageCode(snapshot.primary_package)
    ? packageDetails[snapshot.primary_package].name
    : packageLabel(snapshot.primary_package);
  return (
    <Card style={styles.accessCard} variant="hero">
      <View style={styles.currentIcon}><AppIcon color={fiticianTokens.colors.aqua} name="document" /></View>
      <View style={styles.currentCopy}><Text style={styles.accessEyebrow}>{billing.currentPlan}</Text><Text style={styles.accessTitle}>{currentPackageName}</Text></View>
      <View style={styles.currentStatus}><View style={styles.badgeRow}><Badge label={billing.activeBadge} success />{snapshot.trial.active ? <Badge label={billing.trialBadge} /> : null}</View>{expiry ? <Text style={styles.accessSubtitle}>{snapshot.trial.active ? billing.trialExpiration.replace("{{date}}", formatAccessDate(expiry)) : billing.accessEnds.replace("{{date}}", formatAccessDate(expiry))}</Text> : null}</View>
    </Card>
  );
}

function Badge({ label, success = false }: { readonly label: string; readonly success?: boolean }) {
  return <View style={[styles.badge, success && styles.badgeSuccess]}><Text style={[styles.badgeText, success && styles.badgeTextSuccess]}>{label}</Text></View>;
}

function packageLabel(code: EntitlementSnapshot["primary_package"]): string { return fa.translation.entitlements.packageLabels[code]; }
function durationLabel(duration: BillingOffer["duration_weeks"]): string { return duration === 4 ? billing.fourWeeks : duration === 6 ? billing.sixWeeks : billing.eightWeeks; }
function formatNumber(value: number): string { return new Intl.NumberFormat("fa-IR").format(value); }
function formatAmount(amount: number, currency: string): string { return `${formatNumber(amount)} ${currency}`; }
function formatAccessDate(value: string): string { try { return formatTehranDate(value); } catch { return value; } }
function interpolate(template: string, values: Readonly<Record<string, string>>): string { return Object.entries(values).reduce((result, [key, value]) => result.replace(`{{${key}}}`, value), template); }

const styles = StyleSheet.create({
  pickerCopy: { ...RTL_TEXT, color: fiticianTokens.colors.muted, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian },
  accessCard: { ...RTL_ROW, alignItems: "center", gap: fiticianTokens.spacing[3], marginTop: fiticianTokens.spacing[4] },
  accessEyebrow: { ...RTL_TEXT, color: fiticianTokens.colors.muted, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.xs },
  accessSubtitle: { ...RTL_TEXT, color: fiticianTokens.colors.muted, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.xs },
  accessTitle: { ...RTL_TEXT, color: fiticianTokens.colors.ink, fontFamily: fiticianTokens.typography.fontFamily.displayPersian, fontSize: fiticianTokens.typography.fontSize.lg },
  activeCard: { borderColor: fiticianTokens.colors.aqua },
  badge: { alignSelf: "flex-start", backgroundColor: fiticianTokens.colors.aquaAtmosphere, borderColor: fiticianTokens.colors.lineStrong, borderRadius: fiticianTokens.radii.pill, borderWidth: 1, paddingHorizontal: fiticianTokens.spacing[2], paddingVertical: fiticianTokens.spacing[1] },
  badgeRow: { ...RTL_ROW, flexWrap: "wrap", gap: fiticianTokens.spacing[1] },
  badgeSuccess: { backgroundColor: fiticianTokens.colors.successSurface, borderColor: fiticianTokens.colors.success },
  badgeText: { ...RTL_TEXT, color: fiticianTokens.colors.aqua, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.xs, fontWeight: fiticianTokens.typography.fontWeight.bold },
  badgeTextSuccess: { color: fiticianTokens.colors.success },
  cardTopline: { ...RTL_ROW, alignItems: "flex-start", justifyContent: "space-between" },
  categoryButton: { alignItems: "center", borderColor: "transparent", borderRadius: fiticianTokens.radii.pill, borderWidth: 1, flex: 1, minHeight: fiticianTokens.layout.minimumTouchTarget, justifyContent: "center" },
  categoryButtonSelected: { backgroundColor: fiticianTokens.colors.aqua, borderColor: fiticianTokens.colors.aqua },
  categoryLabel: { ...RTL_TEXT, color: fiticianTokens.colors.muted, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.sm, fontWeight: fiticianTokens.typography.fontWeight.bold },
  categoryLabelSelected: { color: fiticianTokens.colors.canvas },
  categorySelector: { ...RTL_ROW, backgroundColor: fiticianTokens.colors.surfaceSubtle, borderColor: fiticianTokens.colors.line, borderRadius: fiticianTokens.radii.pill, borderWidth: 1, gap: fiticianTokens.spacing[1], marginTop: fiticianTokens.spacing[4], padding: fiticianTokens.spacing[1] },
  checkContainer: { alignItems: "center", backgroundColor: fiticianTokens.colors.aquaAtmosphere, borderColor: fiticianTokens.colors.lineStrong, borderRadius: fiticianTokens.radii.pill, borderWidth: 1, height: 20, justifyContent: "center", marginTop: 2, width: 20 },
  currentCopy: { flex: 1, gap: fiticianTokens.spacing[1] },
  currentIcon: { alignItems: "center", backgroundColor: fiticianTokens.colors.aquaAtmosphere, borderRadius: fiticianTokens.radii.medium, height: 44, justifyContent: "center", width: 44 },
  currentStatus: { alignItems: "flex-end", gap: fiticianTokens.spacing[2] },
  durationButton: { alignItems: "center", backgroundColor: fiticianTokens.colors.surfaceSubtle, borderColor: fiticianTokens.colors.line, borderRadius: fiticianTokens.radii.small, borderWidth: 1, flex: 1, justifyContent: "center", minHeight: fiticianTokens.layout.minimumTouchTarget },
  durationButtonSelected: { backgroundColor: fiticianTokens.colors.aquaAtmosphere, borderColor: fiticianTokens.colors.aqua },
  durationEyebrow: { ...RTL_TEXT, color: fiticianTokens.colors.muted, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.xs },
  durationSelector: { ...RTL_ROW, gap: fiticianTokens.spacing[2] },
  durationText: { ...RTL_TEXT, color: fiticianTokens.colors.muted, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.sm, fontWeight: fiticianTokens.typography.fontWeight.bold },
  durationTextSelected: { color: fiticianTokens.colors.ink },
  featureRow: { ...RTL_ROW, alignItems: "flex-start", gap: fiticianTokens.spacing[2] },
  featureText: { ...RTL_TEXT, color: fiticianTokens.colors.muted, flex: 1, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.sm, lineHeight: 23 },
  featureToggle: { ...RTL_ROW, alignItems: "center", alignSelf: "flex-start", gap: fiticianTokens.spacing[1], minHeight: fiticianTokens.layout.minimumTouchTarget },
  featureToggleText: { ...RTL_TEXT, color: fiticianTokens.colors.aqua, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.sm, fontWeight: fiticianTokens.typography.fontWeight.bold },
  featuredCard: { backgroundColor: fiticianTokens.colors.infoSurface, borderColor: fiticianTokens.colors.lineStrong },
  features: { gap: fiticianTokens.spacing[2] },
  iconContainer: { alignItems: "center", backgroundColor: fiticianTokens.colors.aquaAtmosphere, borderColor: fiticianTokens.colors.lineStrong, borderRadius: fiticianTokens.radii.medium, borderWidth: 1, height: 48, justifyContent: "center", width: 48 },
  offerCard: { gap: fiticianTokens.spacing[3], overflow: "hidden" },
  offerList: { gap: fiticianTokens.spacing[4], marginVertical: fiticianTokens.spacing[4] },
  offerPrice: { color: fiticianTokens.colors.ink, fontFamily: fiticianTokens.typography.fontFamily.bodyEnglish, fontSize: fiticianTokens.typography.fontSize.h3, fontWeight: fiticianTokens.typography.fontWeight.extraBold, writingDirection: "ltr" },
  packageName: { ...RTL_TEXT, color: fiticianTokens.colors.ink, fontFamily: fiticianTokens.typography.fontFamily.displayPersian, fontSize: fiticianTokens.typography.fontSize.h2 },
  packageSubtitle: { ...RTL_TEXT, color: fiticianTokens.colors.muted, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.sm, lineHeight: 24 },
  premiumCard: { borderColor: fiticianTokens.colors.aqua, shadowColor: fiticianTokens.shadows.glow.color, shadowOffset: fiticianTokens.shadows.glow.offset, shadowOpacity: fiticianTokens.shadows.glow.opacity, shadowRadius: fiticianTokens.shadows.glow.radius },
  premiumIcon: { backgroundColor: fiticianTokens.colors.surfaceInteractive },
  pressed: { opacity: 0.82 },
  purchaseBlock: { borderTopColor: fiticianTokens.colors.line, borderTopWidth: 1, gap: fiticianTokens.spacing[3], paddingTop: fiticianTokens.spacing[4] },
  quotaHighlight: { ...RTL_ROW, alignItems: "center", backgroundColor: fiticianTokens.colors.infoSurface, borderColor: fiticianTokens.colors.lineStrong, borderRadius: fiticianTokens.radii.medium, borderWidth: 1, gap: fiticianTokens.spacing[2], padding: fiticianTokens.spacing[3] },
  quotaText: { ...RTL_TEXT, color: fiticianTokens.colors.ink, flex: 1, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.xs, lineHeight: 20 },
  screen: { gap: fiticianTokens.spacing[3] },
  tagline: { ...RTL_TEXT, color: fiticianTokens.colors.ink, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.sm, fontWeight: fiticianTokens.typography.fontWeight.bold, lineHeight: 24 },
  unavailableText: { ...RTL_TEXT, color: fiticianTokens.colors.muted, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.xs },
});
