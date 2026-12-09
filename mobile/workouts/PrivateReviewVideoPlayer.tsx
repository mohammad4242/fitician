import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useMobileAuth } from "../auth/MobileAuthProvider";
import { PrivateMediaClient } from "../media/privateMedia";
import { ExpoPrivateMediaStore } from "../media/privateMediaStore";
import { Button, Media } from "../ui/components";
import { RTL_TEXT } from "../ui/rtl";
import { fiticianTokens } from "../ui/tokens";

function videoExtension(contentType: string): string {
  const normalized = contentType.toLowerCase();
  if (normalized.includes("quicktime")) return "mov";
  if (normalized.includes("webm")) return "webm";
  return "mp4";
}

export function PrivateReviewVideoPlayer({
  accessibilityLabel,
  contentPath,
  contentType,
  videoId,
}: {
  readonly accessibilityLabel: string;
  readonly contentPath: string;
  readonly contentType: string;
  readonly videoId: string;
}) {
  const auth = useMobileAuth();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const client = useMemo(() => {
    const userId = auth.user?.id;
    if (!userId || typeof auth.download !== "function") return null;
    return new PrivateMediaClient({
      authClient: { download: auth.download },
      storage: new ExpoPrivateMediaStore(),
      userId,
    });
  }, [auth.download, auth.user?.id]);

  async function togglePlayback() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (localUri !== null) return;
    if (client === null) {
      setError("پخش این ویدئو در این وضعیت ممکن نیست.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const safeId = videoId.replace(/[^A-Za-z0-9._-]/gu, "_");
      const stored = await client.download({
        fileName: `review-video-${safeId}.${videoExtension(contentType)}`,
        path: contentPath,
      });
      setLocalUri(stored.uri);
    } catch {
      setError("پخش ویدئو ناموفق بود. دوباره امتحان کن.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <View style={styles.container}>
      <Button
        disabled={loading}
        label={open ? "بستن ویدئو" : loading ? "در حال دریافت…" : "پخش ویدئو"}
        loading={loading}
        onPress={() => void togglePlayback()}
        variant="ghost"
      />
      {open && error ? <Text style={styles.error}>{error}</Text> : null}
      {open && localUri ? (
        <Media
          accessibilityLabel={accessibilityLabel}
          contentFit="contain"
          kind="video"
          muted={false}
          nativeControls
          source={{ uri: localUri }}
          style={styles.player}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: fiticianTokens.spacing[2] },
  error: {
    ...RTL_TEXT,
    color: fiticianTokens.colors.coral,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
  },
  player: {
    borderRadius: fiticianTokens.radii.small,
    height: 210,
    width: "100%",
  },
});
