import { useLocalSearchParams } from "expo-router";

import { ProfileScreen, type ProfileSection } from "../../../profile/ProfileScreen";

export default function MemberProfileRoute() {
  const { section } = useLocalSearchParams<{ section?: string }>();
  const initialSection: ProfileSection | undefined =
    section === "personal" || section === "training" || section === "nutrition"
      ? section
      : undefined;
  return <ProfileScreen initialSection={initialSection} />;
}
