import { useEffect, useState, type RefObject } from "react";
import type {
  WorkoutGenerationAction,
  WorkoutGenerationFeedback,
} from "@fitician/core/workouts";

type Props = {
  feedback: WorkoutGenerationFeedback;
  language: "fa" | "en";
  actionDisabled?: boolean;
  onAction?: (action: WorkoutGenerationAction) => void;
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

export function WorkoutGenerationNotice({
  feedback,
  language,
  actionDisabled = false,
  onAction,
  noticeRef,
  className,
}: Props) {
  const [copied, setCopied] = useState(false);
  const labels = copyLabels[language];
  const isInformational = feedback.variant === "info" || feedback.variant === "success";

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
      role={isInformational ? "status" : "alert"}
      tabIndex={-1}
      data-feedback-kind={feedback.kind}
      data-feedback-variant={feedback.variant}
      className={[
        "workout-generation-notice",
        `workout-generation-notice--${feedback.variant}`,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <p className="workout-generation-notice__message">{feedback.message}</p>
      {feedback.detail ? (
        <p className="workout-generation-notice__detail">{feedback.detail}</p>
      ) : null}

      {feedback.trackingId ? (
        <div className="workout-generation-notice__tracking">
          <span>{labels.trackingLabel}</span>
          <code dir="ltr" data-testid="workout-generation-tracking-id">
            {feedback.trackingId}
          </code>
          <button
            type="button"
            className="workout-generation-notice__copy"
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
        <div className="workout-generation-notice__actions">
          <button
            type="button"
            className="workout-generation-notice__action"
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
