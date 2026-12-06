import { useLocalSearchParams } from "expo-router";
import { Text } from "react-native";
import { ConversationPanel } from "../communication/ConversationPanel";
import { RouteGuard } from "../ui/navigation/RouteGuards";
import { Screen } from "../ui/layout";
import { fiticianTokens } from "../ui/tokens";
export default function ConversationRoute() {
  const { kind, reviewId } = useLocalSearchParams<{ kind: string; reviewId: string }>();
  return <RouteGuard kind="account"><Screen>{(kind === "workout" || kind === "nutrition") && typeof reviewId === "string" ? <ConversationPanel initiallyOpen kind={kind} reviewId={reviewId} /> : <Text style={{ color: fiticianTokens.colors.ink }}>گفت‌وگو پیدا نشد.</Text>}</Screen></RouteGuard>;
}
