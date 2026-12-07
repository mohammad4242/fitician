import { ApiError, type TransportRequest } from "@fitician/core";
import type {
  NutritionProfile,
  NutritionProfileInput,
  SafetyDecision,
  SafetyProfileInput,
  SafetyProfileResponse,
} from "@fitician/core/nutrition";
import type {
  Profile,
  ProfilePatch,
  SharedProfile,
  SharedProfileInput,
} from "@fitician/core/profile";
import type { TimezoneResponse, TimezoneUpdateRequest } from "@fitician/core/program-timeline";

export type AuthenticatedProfileRequest = <TResponse>(request: TransportRequest) => Promise<TResponse>;

export interface ProfileApi {
  getNutritionProfile(): Promise<NutritionProfile | null>;
  getProfile(): Promise<Profile | null>;
  getSafetyProfile(): Promise<SafetyProfileResponse | null>;
  getSharedProfile(): Promise<SharedProfile | null>;
  saveNutritionProfile(input: NutritionProfileInput): Promise<NutritionProfile>;
  saveSafetyProfile(input: SafetyProfileInput): Promise<SafetyDecision>;
  saveSharedProfile(input: SharedProfileInput): Promise<SharedProfile>;
  updateProfile(patch: ProfilePatch): Promise<Profile>;
  updateTimezone(timezone: string): Promise<TimezoneResponse>;
}

const profilePath = "/api/v1/profile";
const nutritionPath = "/api/v1/nutrition";

function jsonBody(value: object): TransportRequest["body"] {
  return value as TransportRequest["body"];
}

async function optional<TResponse>(
  request: AuthenticatedProfileRequest,
  path: string,
): Promise<TResponse | null> {
  try {
    return await request<TResponse>({ method: "GET", path });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function createProfileApi(request: AuthenticatedProfileRequest): ProfileApi {
  return {
    getNutritionProfile: () => optional<NutritionProfile>(request, `${nutritionPath}/profile`),
    getProfile: () => optional<Profile>(request, profilePath),
    getSafetyProfile: () => optional<SafetyProfileResponse>(request, `${nutritionPath}/safety/profile`),
    getSharedProfile: () => optional<SharedProfile>(request, `${profilePath}/shared`),
    saveNutritionProfile: (input) => request<NutritionProfile>({
      body: jsonBody(input),
      method: "PUT",
      path: `${nutritionPath}/profile`,
    }),
    saveSafetyProfile: (input) => request<SafetyDecision>({
      body: jsonBody(input),
      method: "PUT",
      path: `${nutritionPath}/safety`,
    }),
    saveSharedProfile: (input) => request<SharedProfile>({
      body: jsonBody(input),
      method: "PUT",
      path: `${profilePath}/shared`,
    }),
    updateProfile: (patch) => request<Profile>({
      body: jsonBody(patch),
      method: "PATCH",
      path: profilePath,
    }),
    updateTimezone: (timezone) => request<TimezoneResponse>({
      body: jsonBody({ timezone } satisfies TimezoneUpdateRequest),
      method: "PUT",
      path: `${profilePath}/timezone`,
    }),
  };
}
