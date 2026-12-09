import { createMessageRequestId } from "@fitician/core";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { AppIcon, Button, Media, Notice, Sheet, TextField } from "../ui/components";
import { formatPersianNumber } from "../ui/locale";
import { mobileRequestErrorMessage } from "../ui/requestState";
import { RTL_ROW, RTL_TEXT } from "../ui/rtl";
import { fiticianTokens } from "../ui/tokens";
import { PrivateReviewVideoPlayer } from "./PrivateReviewVideoPlayer";
import type { WorkoutPlan } from "./workoutApi";
import type { WorkoutReviewApi, WorkoutReviewVideoItem, WorkoutReviewVideoList } from "./workoutReviewApi";

type SelectedClip = {
  readonly durationSeconds: number | null;
  readonly name: string;
  readonly type: string;
  readonly uri: string;
};

export function CoachVideoReviewSection({
  plan,
  reviewApi,
}: {
  readonly plan: WorkoutPlan;
  readonly reviewApi: WorkoutReviewApi;
}) {
  const [listData, setListData] = useState<WorkoutReviewVideoList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedExerciseId, setSelectedExerciseId] = useState("");
  const [selectedClip, setSelectedClip] = useState<SelectedClip | null>(null);
  const [memberNote, setMemberNote] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const requestIdRef = useRef<string | null>(null);

  const exerciseOptions = useMemo(
    () => plan.days.flatMap((day) =>
      day.exercises.map((item) => ({
        dayNumber: day.day_number,
        id: item.id,
        label: `روز ${formatPersianNumber(day.day_number)} · ${item.exercise.name_fa}`,
      })),
    ),
    [plan.days],
  );

  useEffect(() => {
    setSelectedExerciseId((current) =>
      exerciseOptions.some((option) => option.id === current)
        ? current
        : (exerciseOptions[0]?.id ?? ""),
    );
  }, [exerciseOptions]);

  useEffect(() => {
    if (!reviewApi.listPlanVideos) return undefined;
    let active = true;
    setLoadError(null);
    void reviewApi.listPlanVideos(plan.id)
      .then((loaded) => {
        if (active) setListData(loaded);
      })
      .catch((cause: unknown) => {
        if (active) {
          setLoadError(mobileRequestErrorMessage(cause, "لیست ویدئوها دریافت نشد.", { audience: "member", context: "workout" }));
        }
      });
    return () => { active = false; };
  }, [plan.id, reviewApi]);

  function openModal() {
    setUploadError(null);
    setModalOpen(true);
    if (reviewApi.listPlanVideos) {
      void reviewApi.listPlanVideos(plan.id)
        .then((loaded) => {
          setListData(loaded);
          setLoadError(null);
        })
        .catch(() => undefined);
    }
  }

  function closeModal() {
    if (uploading) return;
    setModalOpen(false);
    setSelectedClip(null);
    setMemberNote("");
    setUploadError(null);
    requestIdRef.current = null;
  }

  async function pickClip() {
    setUploadError(null);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        allowsMultipleSelection: false,
        mediaTypes: ["videos"],
        quality: 0.7,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const mime = asset.mimeType ?? "video/mp4";
      const fileName = asset.fileName ?? `clip.${mime === "video/quicktime" ? "mov" : "mp4"}`;
      const durationSec = typeof asset.duration === "number" && asset.duration > 0
        ? Math.ceil(asset.duration > 1000 ? asset.duration / 1000 : asset.duration)
        : null;
      setSelectedClip({
        durationSeconds: durationSec,
        name: fileName,
        type: mime,
        uri: asset.uri,
      });
      requestIdRef.current = createMessageRequestId();
    } catch {
      setUploadError("انتخاب ویدئو انجام نشد. دوباره امتحان کن.");
    }
  }

  async function submitVideo() {
    if (!selectedClip || !selectedExerciseId || uploading || !reviewApi.uploadPlanVideo) return;
    if (!listData?.coach_assigned) return;
    if (requestIdRef.current === null) requestIdRef.current = createMessageRequestId();
    setUploading(true);
    setUploadError(null);
    try {
      const created = await reviewApi.uploadPlanVideo(plan.id, {
        durationSeconds: selectedClip.durationSeconds,
        file: {
          name: selectedClip.name,
          type: selectedClip.type,
          uri: selectedClip.uri,
        },
        memberNote,
        requestId: requestIdRef.current,
        workoutPlanExerciseId: selectedExerciseId,
      });
      setListData((current) => current === null
        ? {
            coach_assigned: true,
            items: [created],
            max_bytes: 30 * 1024 * 1024,
            max_duration_seconds: 45,
            review_id: created.review_id,
          }
        : {
            ...current,
            items: [created, ...current.items.filter((item) => item.id !== created.id)],
          });
      setSelectedClip(null);
      setMemberNote("");
      requestIdRef.current = null;
      setModalOpen(false);
    } catch (cause: unknown) {
      setUploadError(mobileRequestErrorMessage(cause, "ارسال ویدئو ناموفق بود. دوباره امتحان کن.", { audience: "member", context: "workout" }));
    } finally {
      setUploading(false);
    }
  }

  async function removeVideo(video: WorkoutReviewVideoItem) {
    if (!reviewApi.deleteVideo || deletingId === video.id) return;
    setDeletingId(video.id);
    try {
      await reviewApi.deleteVideo(video.id);
      setListData((current) => current === null
        ? current
        : { ...current, items: current.items.filter((item) => item.id !== video.id) });
    } catch (cause: unknown) {
      setLoadError(mobileRequestErrorMessage(cause, "حذف ویدئو ناموفق بود.", { audience: "member", context: "workout" }));
    } finally {
      setDeletingId(null);
    }
  }

  const items = listData?.items ?? [];
  const coachAssigned = listData?.coach_assigned === true;

  return (
    <View style={styles.section} testID="workout-video-review-section">
      <Pressable
        accessibilityRole="button"
        onPress={openModal}
        style={({ pressed }) => [styles.trigger, pressed && styles.triggerPressed]}
      >
        <AppIcon color={fiticianTokens.colors.aqua} name="progress" size={18} />
        <Text style={styles.triggerText}>ارسال ویدئو برای بررسی مربی</Text>
        {items.length > 0 ? (
          <View style={styles.countBadge}>
            <Text style={styles.countText}>{formatPersianNumber(items.length)}</Text>
          </View>
        ) : null}
      </Pressable>

      {loadError ? <Notice compact message={loadError} variant="warning" /> : null}

      {items.map((video) => (
        <View key={video.id} style={styles.itemCard} testID={`member-video-${video.id}`}>
          <View style={styles.itemHeader}>
            <Text style={styles.itemTitle}>روز {formatPersianNumber(video.day_number)} · {video.exercise_name_fa}</Text>
            <Text style={video.status === "reviewed" ? styles.statusReviewed : styles.statusPending}>
              {video.status === "reviewed" ? "پاسخ مربی ثبت شد" : "در انتظار بررسی مربی"}
            </Text>
          </View>
          {video.member_note ? <Text style={styles.muted}>{video.member_note}</Text> : null}
          <PrivateReviewVideoPlayer
            accessibilityLabel={`ویدئوی ${video.exercise_name_fa}`}
            contentPath={video.content_path}
            contentType={video.content_type}
            videoId={video.id}
          />
          {video.coach_replies.map((reply) => (
            <View key={reply.id} style={styles.replyBox}>
              <Text style={styles.replyBadge}>پاسخ مربی</Text>
              <Text style={styles.replyBody}>{reply.body}</Text>
            </View>
          ))}
          <View style={styles.itemActions}>
            <Button
              disabled={deletingId === video.id}
              label={deletingId === video.id ? "در حال حذف…" : "حذف"}
              onPress={() => void removeVideo(video)}
              variant="ghost"
            />
          </View>
        </View>
      ))}

      <Sheet
        closeLabel="بستن"
        onClose={closeModal}
        title="ارسال ویدئو برای بررسی مربی"
        visible={modalOpen}
      >
        {!coachAssigned ? (
          <Text style={styles.muted}>
            هنوز مربی به برنامه‌ات اختصاص داده نشده. بعد از تخصیص، می‌تونی ویدئو بفرستی.
          </Text>
        ) : (
          <View style={styles.modalBody}>
            <Text style={styles.fieldLabel}>انتخاب حرکت</Text>
            <View style={styles.exerciseList}>
              {exerciseOptions.map((option) => (
                <Pressable
                  key={option.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selectedExerciseId === option.id }}
                  onPress={() => {
                    setSelectedExerciseId(option.id);
                    if (selectedClip) requestIdRef.current = createMessageRequestId();
                  }}
                  style={[
                    styles.exerciseOption,
                    selectedExerciseId === option.id && styles.exerciseOptionSelected,
                  ]}
                >
                  <Text style={styles.exerciseOptionText}>{option.label}</Text>
                </Pressable>
              ))}
            </View>
            <Button
              disabled={uploading}
              label={selectedClip ? `تغییر کلیپ (${selectedClip.name})` : "انتخاب کلیپ"}
              onPress={() => void pickClip()}
              variant="secondary"
            />
            {selectedClip ? (
              <View style={styles.previewBox}>
                <Media
                  accessibilityLabel={`پیش‌نمایش ${selectedClip.name}`}
                  contentFit="contain"
                  kind="video"
                  muted={false}
                  nativeControls
                  source={{ uri: selectedClip.uri }}
                  style={styles.previewVideo}
                />
                <Text style={styles.muted}>
                  پیش‌نمایش فایل: {selectedClip.name}
                  {selectedClip.durationSeconds ? ` · ${formatPersianNumber(selectedClip.durationSeconds)} ثانیه` : ""}
                </Text>
              </View>
            ) : null}
            <TextField
              editable={!uploading}
              label="توضیح کوتاه (اختیاری)"
              maxLength={500}
              multiline
              onChangeText={setMemberNote}
              value={memberNote}
            />
            {uploadError ? <Notice compact message={uploadError} variant="danger" /> : null}
            <Button
              disabled={uploading || !selectedClip || !selectedExerciseId}
              label={uploading ? "در حال ارسال…" : "ارسال ویدئو"}
              loading={uploading}
              onPress={() => void submitVideo()}
            />
          </View>
        )}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  countBadge: { backgroundColor: fiticianTokens.colors.aquaAtmosphere, borderRadius: fiticianTokens.radii.pill, minWidth: 24, paddingHorizontal: 8, paddingVertical: 2 },
  countText: { color: fiticianTokens.colors.aqua, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.xs, fontWeight: fiticianTokens.typography.fontWeight.bold, textAlign: "center" },
  exerciseList: { gap: fiticianTokens.spacing[2] },
  exerciseOption: { borderColor: fiticianTokens.colors.line, borderRadius: fiticianTokens.radii.small, borderWidth: 1, paddingHorizontal: fiticianTokens.spacing[3], paddingVertical: fiticianTokens.spacing[2] },
  exerciseOptionSelected: { backgroundColor: fiticianTokens.colors.aquaAtmosphere, borderColor: fiticianTokens.colors.aqua },
  exerciseOptionText: { ...RTL_TEXT, color: fiticianTokens.colors.ink, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.sm },
  fieldLabel: { ...RTL_TEXT, color: fiticianTokens.colors.muted, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.xs },
  itemActions: { alignItems: "flex-start" },
  itemCard: { backgroundColor: fiticianTokens.colors.surfaceSubtle, borderColor: fiticianTokens.colors.line, borderRadius: fiticianTokens.radii.medium, borderWidth: 1, gap: fiticianTokens.spacing[2], padding: fiticianTokens.spacing[3] },
  itemHeader: { ...RTL_ROW, alignItems: "center", justifyContent: "space-between", gap: fiticianTokens.spacing[2] },
  itemTitle: { ...RTL_TEXT, color: fiticianTokens.colors.ink, flex: 1, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.sm, fontWeight: fiticianTokens.typography.fontWeight.bold },
  modalBody: { gap: fiticianTokens.spacing[3] },
  muted: { ...RTL_TEXT, color: fiticianTokens.colors.muted, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.sm, lineHeight: 22 },
  previewBox: { gap: fiticianTokens.spacing[2] },
  previewVideo: { borderRadius: fiticianTokens.radii.small, height: 180, width: "100%" },
  replyBadge: { ...RTL_TEXT, color: fiticianTokens.colors.aqua, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.xs, fontWeight: fiticianTokens.typography.fontWeight.bold },
  replyBody: { ...RTL_TEXT, color: fiticianTokens.colors.ink, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.sm, lineHeight: 22 },
  replyBox: { backgroundColor: fiticianTokens.colors.surface, borderColor: fiticianTokens.colors.line, borderRadius: fiticianTokens.radii.small, borderRightColor: fiticianTokens.colors.aqua, borderRightWidth: 2, borderWidth: 1, gap: fiticianTokens.spacing[1], padding: fiticianTokens.spacing[2] },
  section: { gap: fiticianTokens.spacing[2] },
  statusPending: { ...RTL_TEXT, color: fiticianTokens.colors.amber, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.xs, fontWeight: fiticianTokens.typography.fontWeight.bold },
  statusReviewed: { ...RTL_TEXT, color: fiticianTokens.colors.aqua, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.xs, fontWeight: fiticianTokens.typography.fontWeight.bold },
  trigger: { ...RTL_ROW, alignItems: "center", backgroundColor: fiticianTokens.colors.surfaceSubtle, borderColor: fiticianTokens.colors.line, borderRadius: fiticianTokens.radii.medium, borderWidth: 1, gap: fiticianTokens.spacing[3], minHeight: 50, paddingHorizontal: fiticianTokens.spacing[3], paddingVertical: fiticianTokens.spacing[2] },
  triggerPressed: { backgroundColor: fiticianTokens.colors.surfaceInteractive },
  triggerText: { ...RTL_TEXT, color: fiticianTokens.colors.ink, flex: 1, fontFamily: fiticianTokens.typography.fontFamily.bodyPersian, fontSize: fiticianTokens.typography.fontSize.sm, fontWeight: fiticianTokens.typography.fontWeight.medium },
});
