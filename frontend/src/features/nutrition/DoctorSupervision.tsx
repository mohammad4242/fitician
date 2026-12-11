import { bilingualCopy } from "../../shared/useBilingualCopy";
import { hasEligibleNutritionPhysicianPackage, type EntitlementSnapshot } from "@fitician/core";
import { Link } from "react-router-dom";

import { ConversationPanel } from "../communication/ConversationPanel";
import type { WeeklyPlan } from "./types";
import { usePhysicianSupervisionPanel } from "./usePhysicianSupervisionPanel";

export function DoctorSupervision({
  entitlementSnapshot,
  language,
  plan,
}: {
  entitlementSnapshot: EntitlementSnapshot | null;
  language: "fa" | "en";
  plan: WeeklyPlan | null;
}) {
  const l = bilingualCopy(language === "en");
  const pendingStatuses = new Set(["pending", "pending_physician_review", "physician_review_in_progress", "awaiting_lab_information"]);
  const reviewRequired = plan?.physician_review_required === true;
  const isPending = reviewRequired
    && plan !== null
    && !plan.physician_approved
    && (pendingStatuses.has(plan.review_status) || pendingStatuses.has(plan.lifecycle_status));
  const isApproved = reviewRequired && plan?.physician_approved === true;
  const reviewTone = isApproved ? "approved" : reviewRequired ? "pending" : "optional";
  const approvalCopy = plan === null
    ? l("پس از ساخت برنامه", "After plan creation")
    : !reviewRequired
      ? l("نیازی به بررسی پزشک نیست", "No physician review required")
    : isPending
      ? l("در انتظار تأیید پزشک", "Pending physician approval")
      : isApproved
        ? l("تأییدشده توسط پزشک", "Physician approved")
        : l("نیازمند بررسی", "Review required");
  const guidanceCopy = plan?.physician_user_visible_notes
    ?? (!reviewRequired
      ? l("بررسی پزشک برای این برنامه لازم نیست", "Physician review is not required for this plan")
      : isPending
      ? l("پس از بررسی پزشک", "After physician review")
      : l("راهنمایی ثبت نشده", "No guidance recorded"));

  const isEligible = !plan?.is_preview && (
    plan?.physician_supervision_eligible !== undefined
      ? plan.physician_supervision_eligible === true
      : hasEligibleNutritionPhysicianPackage(entitlementSnapshot)
  );

  const {
    conversation, setConversation, chatOpen, setChatOpen,
    changesOpen, setChangesOpen, changesData, changesLoading, changesError, retryChanges,
  } = usePhysicianSupervisionPanel({
    planId: plan?.id ?? null,
    canReadConversation: isEligible && reviewRequired,
    canReadChanges: isEligible && isApproved,
  });

  const chatAvailable = conversation?.available === true;
  const unreadCount = chatAvailable ? (conversation?.unread_count ?? 0) : 0;
  const physicianDisplayName = conversation?.specialist_display_name || plan?.physician_display_name || null;
  const chatSubtitle = !chatAvailable
    ? l(
        "بعد از اینکه پزشکت مشخص شد، می‌تونی از همین‌جا بهش پیام بدی.",
        "Once your physician is assigned, you can message them right here.",
      )
    : physicianDisplayName
      ? physicianDisplayName
      : l("گفت‌وگو با پزشک فعال است", "Messaging with your physician is active");
  const changesSubtitle = !isApproved
    ? l(
        "بعد از تأیید پزشکت، تغییرات برنامه رو اینجا می‌بینی.",
        "After your physician approves your plan, you will see the changes here.",
      )
    : l("مشاهدهٔ تغییرات نسخهٔ تأییدشده", "View changes in the approved plan");

  return (
    <section className="nutrition-doctor-supervision" aria-labelledby="nutrition-doctor-title">
      <details className="nutrition-doctor-accordion">
        <summary className="nutrition-doctor-accordion__summary">
          <div className="nutrition-doctor-accordion__lead">
            <span className="nutrition-doctor-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="7" r="3" />
                <path d="M7 21v-3a5 5 0 0 1 10 0v3M4 13v3a3 3 0 0 0 6 0v-3M4 13V9M10 13V9M18 13v3" />
                <circle cx="18" cy="18" r="2" />
              </svg>
            </span>
            <div className="nutrition-doctor-accordion__titles">
              <h2 id="nutrition-doctor-title">{l("تحت نظر پزشک", "Doctor supervision")}</h2>
              <p>{l("خدمات و وضعیت بررسی پزشکی در یک نگاه", "Medical services and review status at a glance")}</p>
            </div>
          </div>
          <div className="nutrition-doctor-accordion__trailing">
            {plan !== null && (
              <span className={`nutrition-doctor-header-status is-${reviewTone}`}>
                <i />{isApproved ? l("تأیید پزشکی", "Approved") : !reviewRequired ? l("بدون نیاز به بررسی", "Review optional") : isPending ? l("در انتظار پزشک", "Pending physician") : approvalCopy}
              </span>
            )}
            <span className="nutrition-doctor-accordion__chevron" aria-hidden="true">▾</span>
          </div>
        </summary>
        <div className="nutrition-doctor-grid">
          <Link className="nutrition-doctor-item nutrition-doctor-item--link nutrition-doctor-item--supplements" to="/nutrition-supplements">
            <span className="nutrition-doctor-item__symbol nutrition-doctor-item__symbol--supplements" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z" />
                <path d="m8.5 8.5 7 7" />
              </svg>
            </span>
            <span className="nutrition-doctor-item__content">
              <span className="nutrition-doctor-item__header-row">
                <strong>{l("مکمل‌های من", "My supplements")}</strong>
                <span className="nutrition-doctor-item__tag">{l("تجویز و پیگیری", "Prescription")}</span>
              </span>
              <small>{l("دستورها و پیگیری مکمل‌ها", "Supplement orders and tracking")}</small>
            </span>
            <b className="nutrition-doctor-item__chevron" aria-hidden="true">‹</b>
          </Link>

          <article className="nutrition-doctor-item">
            <span className="nutrition-doctor-item__symbol nutrition-doctor-item__symbol--approved" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 6 9 17l-5-5" />
              </svg>
            </span>
            <span className="nutrition-doctor-item__content">
              <strong>{l("تأیید برنامه غذایی", "Nutrition plan approval")}</strong>
              <small className={isPending ? "nutrition-doctor-status--pending" : undefined}>
                {isPending && <i />}
                {approvalCopy}
              </small>
            </span>
          </article>

          {isEligible && (
            <>
              <div className="nutrition-doctor-row-group" data-testid="physician-chat-row-group">
                <button
                  type="button"
                  className={`nutrition-doctor-item nutrition-doctor-item--action${!chatAvailable ? " nutrition-doctor-item--disabled" : " nutrition-doctor-item--link"}`}
                  disabled={!chatAvailable}
                  aria-expanded={chatAvailable ? chatOpen : undefined}
                  onClick={() => { if (chatAvailable) setChatOpen((value) => !value); }}
                >
                  <span className="nutrition-doctor-item__symbol nutrition-doctor-item__symbol--chat" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                    </svg>
                  </span>
                  <span className="nutrition-doctor-item__content">
                    <span className="nutrition-doctor-item__header-row">
                      <strong>{l("ارتباط با پزشک", "Contact physician")}</strong>
                      {unreadCount > 0 && (
                        <span
                          className="nutrition-doctor-item__unread"
                          aria-label={l(`${unreadCount} پیام خوانده‌نشده`, `${unreadCount} unread messages`)}
                        >
                          {unreadCount.toLocaleString(language === "en" ? "en-US" : "fa-IR")}
                        </span>
                      )}
                    </span>
                    <small className="nutrition-doctor-item__subtitle-wrap">{chatSubtitle}</small>
                  </span>
                  {chatAvailable && (
                    <b className={`nutrition-doctor-item__chevron${chatOpen ? " is-open" : ""}`} aria-hidden="true">‹</b>
                  )}
                </button>
                {chatOpen && chatAvailable && plan && (
                  <div className="nutrition-doctor-drawer" data-testid="physician-chat-drawer">
                    <ConversationPanel
                      embedded
                      initiallyOpen
                      kind="nutrition"
                      onConversationChange={(next) => { if (next !== null) setConversation(next); }}
                      planId={plan.id}
                      unavailableMessage={l(
                        "بعد از اینکه پزشکت مشخص شد، می‌تونی از همین‌جا بهش پیام بدی.",
                        "Once your physician is assigned, you can message them right here.",
                      )}
                    />
                  </div>
                )}
              </div>

              <div className="nutrition-doctor-row-group" data-testid="physician-changes-row-group">
                {isApproved && plan ? (
                  <>
                    <button
                      type="button"
                      className="nutrition-doctor-item nutrition-doctor-item--action nutrition-doctor-item--link"
                      aria-expanded={changesOpen}
                      onClick={() => setChangesOpen((value) => !value)}
                    >
                      <span className="nutrition-doctor-item__symbol nutrition-doctor-item__symbol--changes" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M16 3h5v5" />
                          <path d="M4 20 21 3" />
                          <path d="M21 16v5h-5" />
                          <path d="M15 15 21 21" />
                          <path d="M4 4l5 5" />
                        </svg>
                      </span>
                      <span className="nutrition-doctor-item__content">
                        <strong>{l("پزشک چه تغییراتی داد؟", "What did the physician change?")}</strong>
                        <small className="nutrition-doctor-item__subtitle-wrap">{changesSubtitle}</small>
                      </span>
                      <b className={`nutrition-doctor-item__chevron${changesOpen ? " is-open" : ""}`} aria-hidden="true">‹</b>
                    </button>
                    {changesOpen && (
                      <div className="nutrition-doctor-drawer nutrition-doctor-changes" data-testid="physician-changes-drawer">
                        {changesLoading && (
                          <p className="nutrition-doctor-changes__status" role="status">
                            {l("در حال بررسی تغییرات…", "Loading changes…")}
                          </p>
                        )}
                        {!changesLoading && changesError && (
                          <div className="nutrition-doctor-changes__error" role="alert">
                            <p>{l("دریافت تغییرات ناموفق بود.", "Could not load physician changes.")}</p>
                            <button type="button" onClick={retryChanges}>
                              {l("تلاش دوباره", "Retry")}
                            </button>
                          </div>
                        )}
                        {!changesLoading && !changesError && changesData && (
                          <>
                            {changesData.status === "pending_approval" && (
                              <p className="nutrition-doctor-changes__status">
                                {l(
                                  "بعد از تأیید پزشکت، تغییرات برنامه رو اینجا می‌بینی.",
                                  "After your physician approves your plan, you will see the changes here.",
                                )}
                              </p>
                            )}
                            {changesData.status === "no_changes" && (
                              <p className="nutrition-doctor-changes__status">
                                {l(
                                  "پزشکت برنامه رو بررسی کرد و تغییری نداد.",
                                  "Your physician reviewed the plan and made no changes.",
                                )}
                              </p>
                            )}
                            {changesData.status === "baseline_unavailable" && (
                              <p className="nutrition-doctor-changes__status">
                                {l(
                                  "جزئیات تغییرات این نسخه در دسترس نیست.",
                                  "Change details are not available for this version.",
                                )}
                              </p>
                            )}
                            {changesData.status === "changed" && (
                              <ul className="nutrition-doctor-changes__list">
                                {changesData.changes.map((item, idx) => (
                                  <li key={`${item.day_index}-${item.change_type}-${idx}`}>
                                    {language === "en" ? item.summary_en : item.summary_fa}
                                  </li>
                                ))}
                              </ul>
                            )}
                            {changesData.physician_note && (
                              <div className="nutrition-doctor-changes__note">
                                <strong>{l("یادداشت پزشک", "Physician note")}</strong>
                                <p>{changesData.physician_note}</p>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <article className="nutrition-doctor-item nutrition-doctor-item--disabled" aria-disabled="true">
                    <span className="nutrition-doctor-item__symbol nutrition-doctor-item__symbol--changes" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M16 3h5v5" />
                        <path d="M4 20 21 3" />
                        <path d="M21 16v5h-5" />
                        <path d="M15 15 21 21" />
                        <path d="M4 4l5 5" />
                      </svg>
                    </span>
                    <span className="nutrition-doctor-item__content">
                      <strong>{l("پزشک چه تغییراتی داد؟", "What did the physician change?")}</strong>
                      <small className="nutrition-doctor-item__subtitle-wrap">{changesSubtitle}</small>
                    </span>
                  </article>
                )}
              </div>
            </>
          )}

          <Link className="nutrition-doctor-item nutrition-doctor-item--link" to="/nutrition-labs">
            <span className="nutrition-doctor-item__symbol nutrition-doctor-item__symbol--labs" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10 2v7.31a2 2 0 0 1-.37 1.17l-4.26 6.39A2 2 0 0 0 7 20h10a2 2 0 0 0 1.63-3.13l-4.26-6.39A2 2 0 0 1 14 9.31V2" />
                <path d="M8.5 2h7" />
                <path d="M7 16h10" />
              </svg>
            </span>
            <span className="nutrition-doctor-item__content">
              <strong>{l("آزمایشات من", "My lab tests")}</strong>
              <small>{l("نتایج و سابقه بررسی", "Results and review history")}</small>
            </span>
            <b className="nutrition-doctor-item__chevron" aria-hidden="true">‹</b>
          </Link>

          <article className="nutrition-doctor-item">
            <span className="nutrition-doctor-item__symbol nutrition-doctor-item__symbol--guidance" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <path d="M14 2v6h6" />
                <path d="M16 13H8" />
                <path d="M16 17H8" />
                <path d="M10 9H8" />
              </svg>
            </span>
            <span className="nutrition-doctor-item__content">
              <strong>{l("راهنمایی‌های پزشک", "Physician guidance")}</strong>
              <small>{guidanceCopy}</small>
            </span>
          </article>
        </div>
      </details>
    </section>
  );
}
