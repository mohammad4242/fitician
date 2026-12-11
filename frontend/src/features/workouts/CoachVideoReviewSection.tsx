import { bilingualCopy } from "../../shared/useBilingualCopy";
import { createMessageRequestId } from "@fitician/core";
import { useEffect, useMemo, useRef, useState } from "react";

import { AppErrorNotice } from "../../shared/AppErrorNotice";
import { AppIcon } from "../../shared/AppIcon";
import {
  deleteMemberPlanVideo,
  listMemberPlanVideos,
  uploadMemberPlanVideo,
} from "../workoutReviews/api";
import type { WorkoutReviewVideoItem, WorkoutReviewVideoList } from "../workoutReviews/types";
import type { WorkoutPlan } from "./types";

type CoachVideoReviewSectionProps = {
  readonly isEnglish: boolean;
  readonly plan: WorkoutPlan;
};

export function CoachVideoReviewSection({ isEnglish, plan }: CoachVideoReviewSectionProps) {
  const l = bilingualCopy(isEnglish);
  const [listData, setListData] = useState<WorkoutReviewVideoList | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedExerciseId, setSelectedExerciseId] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [durationSeconds, setDurationSeconds] = useState<number | null>(null);
  const [memberNote, setMemberNote] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<unknown | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const requestIdRef = useRef<string | null>(null);

  const exerciseOptions = useMemo(
    () => plan.days.flatMap((day) =>
      day.exercises.map((item) => ({
        dayNumber: day.day_number,
        id: item.id,
        label: isEnglish
          ? `Day ${day.day_number} · ${item.exercise.name_en}`
          : `روز ${day.day_number.toLocaleString("fa-IR")} · ${item.exercise.name_fa}`,
      })),
    ),
    [isEnglish, plan.days],
  );

  useEffect(() => {
    setSelectedExerciseId((current) =>
      exerciseOptions.some((option) => option.id === current)
        ? current
        : (exerciseOptions[0]?.id ?? ""),
    );
  }, [exerciseOptions]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    void listMemberPlanVideos(plan.id)
      .then((loaded) => {
        if (!active) return;
        setListData(loaded);
      })
      .catch((cause: unknown) => {
        if (active) setLoadError(cause);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [plan.id]);

  useEffect(() => {
    if (selectedFile === null) {
      setPreviewUrl(null);
      setDurationSeconds(null);
      return undefined;
    }
    const url = typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
      ? URL.createObjectURL(selectedFile)
      : null;
    setPreviewUrl(url);
    return () => {
      if (url && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(url);
      }
    };
  }, [selectedFile]);

  function openModal() {
    setUploadError(null);
    setModalOpen(true);
    void listMemberPlanVideos(plan.id)
      .then((loaded) => {
        setListData(loaded);
        setLoadError(null);
      })
      .catch((cause: unknown) => setLoadError(cause));
  }

  function closeModal() {
    if (uploading) return;
    setModalOpen(false);
    setSelectedFile(null);
    setMemberNote("");
    setUploadError(null);
    requestIdRef.current = null;
  }

  function handleFileChange(file: File | null) {
    setSelectedFile(file);
    setDurationSeconds(null);
    setUploadError(null);
    requestIdRef.current = file ? createMessageRequestId() : null;
  }

  async function submitVideo() {
    if (!selectedFile || !selectedExerciseId || uploading) return;
    if (!listData?.coach_assigned) return;
    if (requestIdRef.current === null) {
      requestIdRef.current = createMessageRequestId();
    }
    setUploading(true);
    setUploadError(null);
    try {
      const created = await uploadMemberPlanVideo(plan.id, {
        file: selectedFile,
        workoutPlanExerciseId: selectedExerciseId,
        requestId: requestIdRef.current,
        durationSeconds,
        memberNote,
      });
      setListData((current) => current === null
        ? {
            review_id: created.review_id,
            coach_assigned: true,
            max_bytes: 30 * 1024 * 1024,
            max_duration_seconds: 45,
            items: [created],
          }
        : {
            ...current,
            items: [created, ...current.items.filter((item) => item.id !== created.id)],
          });
      setSelectedFile(null);
      setMemberNote("");
      requestIdRef.current = null;
      setModalOpen(false);
    } catch (cause: unknown) {
      setUploadError(cause);
    } finally {
      setUploading(false);
    }
  }

  async function removeVideo(video: WorkoutReviewVideoItem) {
    if (deletingId === video.id) return;
    setDeletingId(video.id);
    try {
      await deleteMemberPlanVideo(video.id);
      setListData((current) => current === null
        ? current
        : { ...current, items: current.items.filter((item) => item.id !== video.id) });
      if (playingId === video.id) setPlayingId(null);
    } catch (cause: unknown) {
      setLoadError(cause);
    } finally {
      setDeletingId(null);
    }
  }

  const items = listData?.items ?? [];
  const coachAssigned = listData?.coach_assigned === true;

  return (
    <section
      className="workout-video-review"
      data-testid="workout-video-review-section"
      aria-label={l("ارسال ویدئو برای بررسی مربی", "Send video for coach review")}
    >
      <button
        type="button"
        className="workout-video-review__trigger"
        onClick={openModal}
      >
        <span className="workout-video-review__icon" aria-hidden="true">
          <AppIcon name="progress" />
        </span>
        <span className="workout-video-review__label">
          {l("ارسال ویدئو برای بررسی مربی", "Send video for coach review")}
        </span>
        {items.length > 0 && (
          <span className="workout-video-review__count">
            {items.length.toLocaleString(isEnglish ? "en-US" : "fa-IR")}
          </span>
        )}
      </button>

      {loadError !== null && (
        <AppErrorNotice
          audience="member"
          context="workout"
          error={loadError}
          locale={isEnglish ? "en" : "fa"}
        />
      )}

      {!loading && items.length > 0 && (
        <ul className="workout-video-review__list">
          {items.map((video) => (
            <li key={video.id} className="workout-video-review__item" data-testid={`member-video-${video.id}`}>
              <div className="workout-video-review__item-head">
                <strong>
                  {isEnglish
                    ? `Day ${video.day_number} · ${video.exercise_name_en}`
                    : `روز ${video.day_number.toLocaleString("fa-IR")} · ${video.exercise_name_fa}`}
                </strong>
                <span className={`workout-video-review__status workout-video-review__status--${video.status}`}>
                  {video.status === "reviewed"
                    ? l("پاسخ مربی ثبت شد", "Coach replied")
                    : l("در انتظار بررسی مربی", "Awaiting coach review")}
                </span>
              </div>
              {video.member_note && <p className="workout-video-review__note">{video.member_note}</p>}
              <div className="workout-video-review__item-actions">
                <button
                  type="button"
                  onClick={() => setPlayingId((current) => current === video.id ? null : video.id)}
                >
                  {playingId === video.id ? l("بستن ویدئو", "Hide video") : l("پخش ویدئو", "Play video")}
                </button>
                <button
                  type="button"
                  disabled={deletingId === video.id}
                  onClick={() => void removeVideo(video)}
                >
                  {deletingId === video.id ? l("در حال حذف…", "Deleting…") : l("حذف", "Delete")}
                </button>
              </div>
              {playingId === video.id && (
                <video
                  className="workout-video-review__player"
                  controls
                  playsInline
                  preload="metadata"
                  src={video.content_path}
                />
              )}
              {video.coach_replies.length > 0 && (
                <div className="workout-video-review__replies">
                  {video.coach_replies.map((reply) => (
                    <aside key={reply.id} className="workout-video-review__reply">
                      <span className="workout-video-review__reply-badge">{l("پاسخ مربی", "Coach reply")}</span>
                      <p>{reply.body}</p>
                    </aside>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {modalOpen && (
        <div className="workout-delete-dialog-backdrop">
          <section
            className="workout-video-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="workout-video-modal-title"
          >
            <header className="workout-video-modal__header">
              <h2 id="workout-video-modal-title">
                {l("ارسال ویدئو برای بررسی مربی", "Send video for coach review")}
              </h2>
              <button
                type="button"
                className="workout-delete-dialog__close"
                aria-label={l("بستن", "Close")}
                disabled={uploading}
                onClick={closeModal}
              >
                ×
              </button>
            </header>

            {!coachAssigned ? (
              <p className="workout-video-modal__unassigned" role="status">
                {l(
                  "هنوز مربی به برنامه‌ات اختصاص داده نشده. بعد از تخصیص، می‌تونی ویدئو بفرستی.",
                  "No coach has been assigned to your program yet. Once assigned, you can upload a video.",
                )}
              </p>
            ) : (
              <div className="workout-video-modal__body">
                <label className="workout-video-modal__field">
                  <span>{l("انتخاب حرکت", "Select exercise")}</span>
                  <select
                    aria-label={l("انتخاب حرکت", "Select exercise")}
                    disabled={uploading}
                    value={selectedExerciseId}
                    onChange={(event) => {
                      setSelectedExerciseId(event.target.value);
                      if (selectedFile) requestIdRef.current = createMessageRequestId();
                    }}
                  >
                    {exerciseOptions.map((option) => (
                      <option key={option.id} value={option.id}>{option.label}</option>
                    ))}
                  </select>
                </label>

                <label className="workout-video-modal__field">
                  <span>{l("انتخاب کلیپ (MP4, MOV, WebM)", "Select clip (MP4, MOV, WebM)")}</span>
                  <input
                    aria-label={l("انتخاب کلیپ", "Select clip")}
                    type="file"
                    accept="video/mp4,video/quicktime,video/webm"
                    disabled={uploading}
                    onChange={(event) => handleFileChange(event.target.files?.[0] ?? null)}
                  />
                </label>

                {previewUrl && (
                  <video
                    className="workout-video-review__player"
                    controls
                    playsInline
                    src={previewUrl}
                    onLoadedMetadata={(event) => {
                      const seconds = event.currentTarget.duration;
                      if (Number.isFinite(seconds) && seconds > 0) {
                        setDurationSeconds(Math.ceil(seconds));
                      }
                    }}
                  />
                )}

                <label className="workout-video-modal__field">
                  <span>{l("توضیح کوتاه (اختیاری)", "Short note (optional)")}</span>
                  <textarea
                    aria-label={l("توضیح کوتاه", "Short note")}
                    rows={2}
                    maxLength={500}
                    disabled={uploading}
                    value={memberNote}
                    onChange={(event) => setMemberNote(event.target.value)}
                  />
                </label>

                <AppErrorNotice
                  audience="member"
                  context="workout"
                  error={uploadError}
                  locale={isEnglish ? "en" : "fa"}
                />

                <footer className="workout-video-modal__actions">
                  <button type="button" disabled={uploading} onClick={closeModal}>
                    {l("انصراف", "Cancel")}
                  </button>
                  <button
                    type="button"
                    className="workout-video-modal__submit"
                    disabled={uploading || !selectedFile || !selectedExerciseId}
                    onClick={() => void submitVideo()}
                  >
                    {uploading ? l("در حال ارسال…", "Uploading…") : l("ارسال ویدئو", "Send video")}
                  </button>
                </footer>
              </div>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
