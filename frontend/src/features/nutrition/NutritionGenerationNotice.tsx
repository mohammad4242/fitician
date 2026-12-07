import { useEffect, useState, type RefObject } from "react";
import type {
  NutritionGenerationAction,
  NutritionGenerationFeedback,
} from "@fitician/core/nutrition";

type Props = {
  feedback: NutritionGenerationFeedback;
  language: "fa" | "en";
  actionDisabled?: boolean;
  onAction?: (action: NutritionGenerationAction) => void;
  noticeRef?: RefObject<HTMLElement | null>;
  className?: string;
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
      // Fallback below for restricted Safari/PWA clipboard contexts.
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

export function NutritionGenerationNotice({
  feedback,
  language,
  actionDisabled = false,
  onAction,
  noticeRef,
  className,
}: Props) {
  const [copied, setCopied] = useState(false);
  const labels = copyLabels[language];

  useEffect(() => {
    setCopied(false);
  }, [feedback.trackingId]);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => {
      setCopied(false);
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function handleCopy() {
    if (!feedback.trackingId) return;
    const ok = await copyTrackingId(feedback.trackingId);
    if (ok) {
      setCopied(true);
    }
  }

  return (
    <section
      ref={noticeRef}
      role="alert"
      tabIndex={-1}
      data-feedback-kind={feedback.kind}
      data-feedback-variant={feedback.variant}
      className={[
        "nutrition-generation-notice",
        `nutrition-generation-notice--${feedback.variant}`,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <p className="nutrition-generation-notice__message">{feedback.message}</p>
      {feedback.detail ? (
        <p className="nutrition-generation-notice__detail">{feedback.detail}</p>
      ) : null}

      {feedback.trackingId ? (
        <div className="nutrition-generation-notice__tracking">
          <span>{labels.trackingLabel}</span>
          <code dir="ltr" data-testid="nutrition-generation-tracking-id">
            {feedback.trackingId}
          </code>
          <button
            type="button"
            className="nutrition-generation-notice__copy"
            onClick={() => {
              void handleCopy();
            }}
            aria-label={`${labels.copy} ${feedback.trackingId}`}
          >
            {copied ? labels.copied : labels.copy}
          </button>
        </div>
      ) : null}

      {feedback.action && onAction ? (
        <div className="nutrition-generation-notice__actions">
          <button
            type="button"
            className="nutrition-generation-notice__action"
            disabled={actionDisabled}
            onClick={() => onAction(feedback.action!)}
          >
            {feedback.action.label}
          </button>
        </div>
      ) : null}
    </section>
  );
}
