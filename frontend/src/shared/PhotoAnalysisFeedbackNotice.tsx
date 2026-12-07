import { useEffect, useState, type RefObject } from "react";
import type {
  PhotoAnalysisFeedback,
  PhotoAnalysisFeedbackAction,
} from "@fitician/core";

type Props = {
  feedback: PhotoAnalysisFeedback;
  locale?: "fa" | "en";
  actionDisabled?: boolean;
  onAction?: (action: PhotoAnalysisFeedbackAction) => void;
  noticeRef?: RefObject<HTMLElement | null>;
  className?: string;
  role?: "alert" | "status" | null;
};

const copyLabels = {
  fa: {
    trackingLabel: "شناسهٔ پیگیری:",
    copy: "کپی",
    copied: "کپی شد",
  },
  en: {
    trackingLabel: "Tracking ID:",
    copy: "Copy",
    copied: "Copied",
  },
} as const;

async function copyTrackingId(value: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fallback below for restricted iOS Safari / standalone PWA clipboard contexts.
    }
  }
  if (typeof document === "undefined" || typeof document.execCommand !== "function") {
    return false;
  }
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  document.body.appendChild(textarea);
  textarea.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  document.body.removeChild(textarea);
  return copied;
}

export function PhotoAnalysisFeedbackNotice({
  feedback,
  locale = "fa",
  actionDisabled = false,
  onAction,
  noticeRef,
  className,
  role,
}: Props) {
  const [copied, setCopied] = useState(false);
  const labels = copyLabels[locale];
  const resolvedRole = role === null ? undefined : (role ?? (feedback.variant === "info" ? "status" : "alert"));

  useEffect(() => {
    setCopied(false);
  }, [feedback.trackingId]);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 2200);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function handleCopy() {
    if (!feedback.trackingId) return;
    if (await copyTrackingId(feedback.trackingId)) {
      setCopied(true);
    }
  }

  return (
    <section
      ref={noticeRef}
      role={resolvedRole}
      aria-live={feedback.variant === "danger" ? "assertive" : "polite"}
      tabIndex={-1}
      data-feedback-category={feedback.category}
      data-feedback-code={feedback.code ?? undefined}
      data-feedback-variant={feedback.variant}
      className={[
        "photo-analysis-notice",
        `photo-analysis-notice--${feedback.variant}`,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <p className="photo-analysis-notice__message">{feedback.message}</p>
      {feedback.detail ? (
        <p className="photo-analysis-notice__detail">{feedback.detail}</p>
      ) : null}

      {feedback.trackingId ? (
        <div className="photo-analysis-notice__tracking">
          <span>{labels.trackingLabel}</span>
          <code dir="ltr" data-testid="photo-analysis-tracking-id">
            {feedback.trackingId}
          </code>
          <button
            type="button"
            className="photo-analysis-notice__copy"
            onClick={() => void handleCopy()}
          >
            {copied ? labels.copied : labels.copy}
          </button>
        </div>
      ) : null}

      {feedback.actions.length > 0 && onAction ? (
        <div className="photo-analysis-notice__actions">
          {feedback.actions.map((action, index) => (
            <button
              key={`${action.kind}-${index}`}
              type="button"
              disabled={actionDisabled}
              className={action.secondary
                ? "photo-analysis-notice__action photo-analysis-notice__action--secondary"
                : "photo-analysis-notice__action"}
              onClick={() => onAction(action)}
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
