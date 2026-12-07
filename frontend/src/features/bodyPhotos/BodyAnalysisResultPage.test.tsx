import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import type { BodyAnalysis, BodyPhotoSession } from "./types";

const api = vi.hoisted(() => ({
  getBodyPhotoSession: vi.fn(),
  getBodyPhotoAnalysis: vi.fn(),
  getBodyPhotoComparison: vi.fn(),
  getBodyProgressTimeline: vi.fn().mockResolvedValue({ schema_version: "1.0", items: [] }),
  startBodyPhotoAnalysis: vi.fn(),
  retryBodyPhotoAnalysis: vi.fn(),
}));

vi.mock("./api", () => api);

import { BodyAnalysisResultPage } from "./BodyAnalysisResultPage";

const session: BodyPhotoSession = {
  id: "session-2",
  purpose: "progress_check",
  state: "review_pending",
  photos: (["front", "side", "back"] as const).map((view) => ({
    id: `photo-${view}`,
    view,
    mime_type: "image/jpeg",
    byte_size: 120_000,
    width: 1200,
    height: 1800,
    content_url: `/api/v1/body-photo-sessions/session-2/photos/${view}/content`,
    created_at: "2026-08-03T10:00:00Z",
    updated_at: "2026-08-03T10:00:00Z",
  })),
  operational_processing_consent: {
    granted: true,
    version: "body-photo-processing-v1",
    recorded_at: "2026-08-03T10:00:00Z",
  },
  model_training_consent: null,
  submitted_at: "2026-08-03T10:00:00Z",
  created_at: "2026-08-03T10:00:00Z",
  updated_at: "2026-08-03T10:00:00Z",
};

const analysis: BodyAnalysis = {
  id: "analysis-2",
  session_id: session.id,
  revision: 1,
  status: "review_pending",
  provider: "openrouter",
  model_id: "vision-model",
  schema_version: "1.0",
  result_version: 1,
  result_source: "ai",
  normalized_result: {
    schema_version: "1.0",
    overall_confidence: 0.81,
    findings: [
      {
        body_area: "arms",
        classification: "strength",
        severity: null,
        confidence: 0.88,
        supporting_views: ["front", "back"],
        explanation: "Arm development appears visually balanced relative to the torso.",
        limitations: [],
        suggested_training_emphasis: [],
        medical_review_recommended: false,
      },
      {
        body_area: "calves",
        classification: "mild_lag",
        severity: 0.52,
        confidence: 0.77,
        supporting_views: ["side", "back"],
        explanation: "Calves appear relatively less developed in the available views.",
        limitations: ["lighting"],
        suggested_training_emphasis: ["calves"],
        medical_review_recommended: false,
      },
      {
        body_area: "shoulders",
        classification: "clear_lag",
        severity: 0.78,
        confidence: 0.86,
        supporting_views: ["front", "back"],
        explanation: "Shoulders appear relatively lagging in visible proportion.",
        limitations: [],
        suggested_training_emphasis: ["lateral_deltoid", "rear_deltoid"],
        medical_review_recommended: false,
      },
      {
        body_area: "hamstrings",
        classification: "uncertain",
        severity: null,
        confidence: 0.39,
        supporting_views: ["side", "back"],
        explanation: "The area is not visible clearly enough.",
        limitations: ["clothing_occlusion"],
        suggested_training_emphasis: [],
        medical_review_recommended: false,
      },
    ],
    summary: {
      visible_strengths: ["arms"],
      priority_areas: ["shoulders"],
      moderate_attention_areas: ["calves"],
      uncertain_areas: ["hamstrings"],
    },
    requires_coach_review: true,
    requires_doctor_review: true,
  },
  overall_confidence: 0.81,
  coach_review: {
    role: "coach",
    decision: "approved",
    reviewed_at: "2026-08-03T12:00:00Z",
    reviewed_result_version: 1,
  },
  doctor_review: {
    role: "doctor",
    decision: null,
    reviewed_at: null,
    reviewed_result_version: null,
  },
  fully_reviewed: false,
  unverified_warning: true,
  error_code: null,
  safe_error_message: null,
  photo_validation: null,
  created_at: "2026-08-03T10:00:00Z",
  completed_at: "2026-08-03T10:01:00Z",
  visual_result: {
    assessment_status: "complete",
    photo_quality: {
      front: { usable: true, issues_fa: [] },
      side: { usable: true, issues_fa: [] },
      back: { usable: true, issues_fa: [] },
      global_limitations_fa: [],
    },
    overall_assessment: {
      development_pattern: "mixed",
      shoulder_to_waist_taper: "moderate",
      upper_lower_balance: "balanced",
      summary_fa: "Visible proportions were reviewed across the three available views.",
    },
    goal_suggestion: {
      suggested_goal: "build_muscle",
      reasoning_fa: "The current goal and visible proportions support a muscle-building focus.",
      inputs_unavailable_fa: ["Shoulder circumference was not recorded."],
    },
    findings: ([
      "shoulders", "chest", "back", "lats", "arms", "forearms", "waist_midsection",
      "glutes", "quads", "hamstrings", "calves", "symmetry", "visible_alignment_or_posture",
    ] as const).map((area) => ({
      area,
      front: { rating: "average" as const, evidence_fa: "Front view is usable for a visual comparison." },
      side: { rating: "average" as const, evidence_fa: "Side view is usable for a visual comparison." },
      back: { rating: "average" as const, evidence_fa: "Back view is usable for a visual comparison." },
      overall_rating: area === "lats" ? "focus_priority" as const : "average" as const,
      overall_summary_fa: "This area is assessed relative to the visible physique.",
      confidence: 0.8,
      suggested_training_emphasis: area === "lats" ? ["lat_width"] : [],
    })),
    medical_review_recommended: false,
    human_coach_review_required: true,
    human_doctor_review_required: true,
    provisional_notice_fa: "This assessment is provisional.",
  },
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/body-progress/session-2"]}>
      <Routes>
        <Route path="/body-progress/:sessionId" element={<BodyAnalysisResultPage />} />
        <Route path="/workout-plan" element={<h1>Workout plan destination</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage("en");
  api.getBodyPhotoSession.mockResolvedValue(session);
  api.getBodyPhotoAnalysis.mockResolvedValue(analysis);
  api.getBodyPhotoComparison.mockResolvedValue(null);
});

it("shows protected thumbnails, confidence, four labeled finding groups, and review states", async () => {
  renderPage();

  expect(await screen.findByRole("heading", { name: /body analysis/i })).toBeInTheDocument();
  expect(screen.getAllByRole("img", { name: /anonymized/i })).toHaveLength(3);
  expect(screen.getByText("81%")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: /visible strengths/i })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: /needs attention/i })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: /priority areas/i })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: /not enough information/i })).toBeInTheDocument();
  expect(screen.getByLabelText(/coach review approved/i)).toBeInTheDocument();
  expect(screen.getByLabelText(/doctor review pending/i)).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(/not yet been approved by both/i);
  expect(screen.getByRole("link", { name: /view workout plan/i })).toHaveAttribute("href", "/workout-plan");
});

it("maps only real analysis findings onto the body interface", async () => {
  renderPage();

  const bodyMap = await screen.findByRole("region", { name: "Body findings map" });
  expect(within(bodyMap).getAllByRole("listitem")).toHaveLength(4);
  expect(within(bodyMap).getByText("Shoulders")).toBeInTheDocument();
  expect(within(bodyMap).getByText("Arms")).toBeInTheDocument();
  expect(within(bodyMap).queryByText("Chest")).not.toBeInTheDocument();
});

it("shows the v3 goal suggestion and three-view assessment checklist", async () => {
  renderPage();

  expect(await screen.findByRole("heading", { name: "Muscle-building focus" })).toBeInTheDocument();
  expect(screen.getByText(/shoulder circumference was not recorded/i)).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: /three-view checklist/i })).toBeInTheDocument();
  expect(screen.getAllByText(/front/i).length).toBeGreaterThan(1);
  expect(screen.getByText(/focus priority/i)).toBeInTheDocument();
});

it("shows limitations and never presents a medical diagnosis", async () => {
  renderPage();

  expect(await screen.findByText(/lighting/i)).toBeInTheDocument();
  expect(screen.getByText(/does not diagnose/i)).toBeInTheDocument();
  expect(screen.queryByText(/diagnosed/i)).not.toBeInTheDocument();
});

it("starts a submitted session that has no analysis and shows progress", async () => {
  api.getBodyPhotoSession.mockResolvedValue({ ...session, state: "queued" });
  api.getBodyPhotoAnalysis.mockResolvedValue(null);
  api.startBodyPhotoAnalysis.mockResolvedValue({ ...analysis, status: "queued", normalized_result: null });
  renderPage();

  await waitFor(() => expect(api.startBodyPhotoAnalysis).toHaveBeenCalledWith("session-2"));
  expect(await screen.findByRole("status")).toHaveTextContent(/queued/i);
});

it("keeps anonymized photos available when analysis cannot start", async () => {
  api.getBodyPhotoSession.mockResolvedValue({ ...session, state: "queued" });
  api.getBodyPhotoAnalysis.mockResolvedValue(null);
  api.startBodyPhotoAnalysis.mockRejectedValue(new Error("not configured"));
  renderPage();

  expect(await screen.findAllByRole("img", { name: /anonymized/i })).toHaveLength(3);
  expect(screen.getByText(/workout plan is still available/i)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /retry analysis/i })).toBeInTheDocument();
});

it("renders the stored comparison without fetching prior analyses", async () => {
  api.getBodyPhotoComparison.mockResolvedValue({
    id: "comparison-1",
    previous_session_id: "session-1",
    current_session_id: "session-2",
    previous_result_version_id: "version-1",
    current_result_version_id: "version-2",
    comparison_version: 1,
    schema_version: "1.0",
    normalized_result: {
      schema_version: "1.0",
      overall_confidence: 0.8,
      previous_session_id: "session-1",
      current_session_id: "session-2",
      previous_result_version_id: "version-1",
      current_result_version_id: "version-2",
      areas: [{
        body_area: "shoulders",
        state: "improved",
        previous_classification: "clear_lag",
        current_classification: "mild_lag",
        change_confidence: 0.8,
        supporting_views: ["front", "back"],
        explanation: "The standardized visible observation changed.",
        limitations: [],
      }],
      summary: "Visible shoulder observation improved.",
    },
    quality_snapshot: {},
    context_snapshot: { user_reported_measurement_changes: {} },
    created_at: "2026-08-03T10:02:00Z",
  });
  renderPage();

  expect(await screen.findByRole("heading", { name: /progress comparison/i })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: /biggest change/i })).toBeInTheDocument();
  expect(screen.getByText(/biggest positive change/i)).toBeInTheDocument();
  expect(api.getBodyPhotoAnalysis).toHaveBeenCalledTimes(1);
  expect(api.getBodyPhotoComparison).toHaveBeenCalledWith("session-2");
});

it("offers a retry for failed analysis and preserves a safe error message", async () => {
  const user = userEvent.setup();
  api.getBodyPhotoAnalysis.mockResolvedValue({
    ...analysis,
    status: "failed",
    normalized_result: null,
    overall_confidence: null,
    safe_error_message: "Body analysis could not be completed. Please retry later.",
  });
  api.retryBodyPhotoAnalysis.mockResolvedValue({ ...analysis, status: "queued", normalized_result: null });
  renderPage();

  await user.click(await screen.findByRole("button", { name: /retry analysis/i }));

  expect(api.retryBodyPhotoAnalysis).toHaveBeenCalledWith("session-2");
  expect(await screen.findByRole("status")).toHaveTextContent(/queued/i);
});

it("explains when the selected model returned an invalid analysis response", async () => {
  api.getBodyPhotoAnalysis.mockResolvedValue({
    ...analysis,
    status: "failed",
    normalized_result: null,
    overall_confidence: null,
    error_code: "invalid_output",
    safe_error_message: "Body analysis could not be completed. Please retry later.",
  });
  renderPage();

  expect(await screen.findByRole("alert")).toHaveTextContent(
    /selected AI model returned an invalid analysis response/i,
  );
});

it("uses shared localized copy for a persisted Agent network failure", async () => {
  api.getBodyPhotoAnalysis.mockResolvedValue({
    ...analysis,
    status: "failed",
    normalized_result: null,
    overall_confidence: null,
    error_code: "agent_network_unavailable",
    safe_error_message: "provider failure detail",
  });
  renderPage();

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "International internet is unavailable",
  );
  expect(screen.getByRole("alert")).not.toHaveTextContent("provider failure detail");
});

it("shows persisted Agent network status while body analysis remains queued", async () => {
  api.getBodyPhotoAnalysis.mockResolvedValue({
    ...analysis,
    status: "queued",
    error_code: "agent_network_unavailable",
    safe_error_message: "اینترنت بین‌الملل در دسترس نیست",
  });
  renderPage();

  expect(await screen.findByText("International internet is unavailable")).toBeInTheDocument();
});

it("shows view-specific retake reasons when photo validation rejects an upload", async () => {
  api.getBodyPhotoAnalysis.mockResolvedValue({
    ...analysis,
    status: "failed",
    normalized_result: null,
    overall_confidence: null,
    photo_validation: {
      accepted: false,
      confidence: 0.94,
      issues: [{ view: "front", reasons: ["full_body_not_visible", "low_lighting"] }],
    },
  });
  renderPage();

  const alert = await screen.findByRole("alert");

  expect(alert).toHaveTextContent("Front: Show your full body in the frame");
  expect(alert).toHaveTextContent("Use brighter, even lighting");
});

it("uses the v4 experience branch without falling back to legacy confidence or checklist UI", async () => {
  const v4 = {
    ...analysis,
    schema_version: "4.0",
    normalized_result: null,
    visual_result: null,
    overall_confidence: null,
    experience_result: {
      schema_version: "4.0",
      presentation_version: "body-analysis-experience-v2",
      assessment_status: "complete",
      input_snapshot: {
        captured_at: "2026-08-03T10:00:00Z",
        confirmed_at: "2026-08-03T10:00:00Z",
        profile_updated_at: "2026-08-03T09:00:00Z",
        measurement_id: "measurement-1",
        measurement_measured_at: "2026-08-03T09:00:00Z",
        sex: "female",
        height_cm: 165,
        weight_kg: 62,
        shoulder_circumference_cm: 100,
        waist_circumference_cm: 72,
        hip_circumference_cm: 98,
        selected_goal: "maintain_weight",
      },
      body_composition: {
        bmi: 22.8,
        estimated_body_fat_percent: 24.5,
        body_fat_estimation_method: "rfm",
        body_fat_is_estimate: true,
      },
      first_impression: {
        message_key: "body_analysis.first_impression.balanced",
        parameters: { areas: [] },
      },
      direction: {
        status: "aligned_with_current_goal",
        goal: "maintain_weight",
        reason_codes: ["current_goal_preserved"],
      },
      indicators: {
        upper_lower_balance: { status: "balanced", message_key: "body_analysis.indicators.upper_lower_balance", parameters: { state: "balanced" }, score_percent: 90 },
        visible_symmetry: { status: "no_clear_difference", message_key: "body_analysis.indicators.visible_symmetry", parameters: { state: "no_clear_difference" }, score_percent: 90 },
        muscle_balance: { status: "available", message_key: "body_analysis.indicators.muscle_balance", parameters: {}, score_percent: 88 },
        body_shape: { status: "available", message_key: "body_analysis.indicators.body_shape", parameters: {}, score_percent: 85 },
      },
      regions: Array.from(["shoulders", "chest", "back", "lats", "arms", "forearms", "waist_midsection", "glutes", "quads", "hamstrings", "calves"] as const, (area) => ({
        area,
        display_classification: "balanced" as const,
        insight_key: "body_analysis.insights.balanced",
        insight_parameters: {},
        supporting_views: ["front"] as const,
      })),
      review_notice_code: "review_pending",
    },
  } as BodyAnalysis;
  api.getBodyPhotoAnalysis.mockResolvedValue(v4);
  renderPage();

  expect(await screen.findByRole("heading", { name: "First look" })).toBeInTheDocument();
  expect(screen.queryByText(/overall confidence/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/three-view checklist/i)).not.toBeInTheDocument();
});

it("offers editing only for the rejected photo view", async () => {
  api.getBodyPhotoAnalysis.mockResolvedValue({
    ...analysis,
    status: "failed",
    normalized_result: null,
    overall_confidence: null,
    photo_validation: {
      accepted: false,
      confidence: 0.94,
      issues: [{ view: "side", reasons: ["wrong_view"] }],
    },
  });
  renderPage();

  const edit = await screen.findByRole("link", { name: /edit side photo/i });

  expect(edit).toHaveAttribute("href", "/body-progress/new?sessionId=session-2&view=side");
  expect(screen.queryByRole("link", { name: /edit front photo/i })).not.toBeInTheDocument();
});

it("checks status on uncertain polling failure without creating a duplicate analysis", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    await i18n.changeLanguage("fa");
    api.getBodyPhotoAnalysis
      .mockResolvedValueOnce({ ...analysis, status: "analyzing", normalized_result: null })
      .mockRejectedValueOnce(new DOMException("Timed out", "TimeoutError"))
      .mockResolvedValueOnce(analysis);
    renderPage();

    await waitFor(() => expect(api.getBodyPhotoAnalysis).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(3_000);

    expect(await screen.findByText("هنوز نتیجهٔ تحلیل رو نگرفتم ⏳")).toBeInTheDocument();
    expect(api.retryBodyPhotoAnalysis).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "بررسی وضعیت تحلیل" }));
    await waitFor(() => expect(api.getBodyPhotoAnalysis).toHaveBeenCalledTimes(3));
    expect(api.retryBodyPhotoAnalysis).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    await i18n.changeLanguage("en");
  }
});
