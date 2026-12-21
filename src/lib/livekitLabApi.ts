import { BASE_URL, getPublicHeaders, publicFetch } from "@/api/base";

export interface LiveKitLabSession {
  sessionId: string;
  roomName: string;
  candidateName: string;
  jobTitle: string;
  createdAt?: string;
  status?: string;
}

export interface LiveKitLabCandidateConnection {
  identity: string;
  token: string;
  wsUrl: string;
}

export interface CreateLiveKitLabSessionResponse {
  success: boolean;
  sessionId: string;
  roomName: string;
  sessionControlKey?: string;
  candidate: LiveKitLabCandidateConnection;
  session: LiveKitLabSession;
}

export interface CandidateTokenResponse {
  success: boolean;
  sessionId: string;
  roomName: string;
  candidate: LiveKitLabCandidateConnection;
}

async function handle(res: Response) {
  if (res.ok) return res.json();
  const body = (await res.json().catch(() => null)) as { message?: string; error?: string; code?: string } | null;
  const message = body?.message || body?.error || `Request failed (${res.status})`;
  const err = new Error(message) as Error & { code?: string; status?: number };
  err.code = body?.code;
  err.status = res.status;
  throw err;
}

export async function createLiveKitLabSession(payload: {
  candidateName?: string;
  jobTitle?: string;
}): Promise<CreateLiveKitLabSessionResponse> {
  const res = await publicFetch(`${BASE_URL}/lab/livekit/sessions`, {
    method: "POST",
    headers: getPublicHeaders(),
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function getLiveKitLabCandidateToken(sessionId: string): Promise<CandidateTokenResponse> {
  const res = await publicFetch(`${BASE_URL}/lab/livekit/sessions/${encodeURIComponent(sessionId)}/candidate-token`, {
    method: "POST",
    headers: getPublicHeaders(),
  });
  return handle(res);
}

export async function endLiveKitLabSession(sessionId: string, sessionControlKey: string): Promise<{ success: boolean; session: LiveKitLabSession }> {
  const res = await publicFetch(`${BASE_URL}/lab/livekit/sessions/${encodeURIComponent(sessionId)}/end`, {
    method: "POST",
    headers: {
      ...getPublicHeaders(),
      "x-lab-session-control-key": sessionControlKey,
    },
    body: JSON.stringify({}),
  });
  return handle(res);
}

export interface ScreenIntelligenceContextResponse {
  success: boolean;
  unavailable?: boolean;
  reason?: string;
  context?: {
    session_id: string;
    session_active: boolean;
    screen_share_active: boolean;
    has_observation: boolean;
    observation_stale: boolean;
    stale_reason?: string | null;
    latest_observation_at?: string | null;
    latest_application_type?: string | null;
    latest_detected_application?: string | null;
    latest_content_category?: string | null;
    latest_visible_activity?: string | null;
    latest_confidence?: number | null;
    recent_meaningful_changes?: Array<{
      timestamp: string;
      change_type: string;
      detected_application?: string | null;
      visible_activity: string;
      confidence: number;
    }>;
    uncertainty_flags?: string[];
    confidence_notes?: string[];
  };
}

export async function getLiveKitLabScreenContext(
  sessionId: string,
  sessionControlKey: string,
): Promise<ScreenIntelligenceContextResponse> {
  const res = await publicFetch(`${BASE_URL}/lab/livekit/sessions/${encodeURIComponent(sessionId)}/screen-context`, {
    method: "GET",
    headers: {
      ...getPublicHeaders(),
      "x-lab-session-control-key": sessionControlKey,
    },
  });
  return handle(res);
}

export interface InterviewTurnPayload {
  transcriptText?: string;
  latestCandidateAnswer?: string;
  currentQuestion?: string;
  forceAsk?: boolean;
  allowRepeat?: boolean;
  source?: string;
  config?: {
    jdText?: string;
    roleSkills?: string[];
    candidateName?: string;
    jobTitle?: string;
    experienceLevel?: string;
    interviewDurationMinutes?: number;
  };
}

export interface InterviewDecisionResponse {
  success: boolean;
  decision: {
    session_id: string;
    generated_at: string;
    action: "ask" | "follow_up" | "wait" | "repeat_or_clarify" | "complete";
    should_speak: boolean;
    question?: string | null;
    question_type: string;
    reason: string;
    confidence: number;
    evidence: {
      screen_summary?: string | null;
      screen_application?: string | null;
      screen_activity?: string | null;
      screen_errors?: string[];
      screen_technical_context?: string[];
      transcript_excerpt?: string | null;
      jd_focus?: string[];
      uncertainty_flags?: string[];
      confidence_notes?: string[];
    };
    suggested_next_topics?: string[];
    evaluation_signals?: Record<string, unknown>;
    context_used?: Record<string, unknown>;
  };
  state: {
    sessionId: string;
    config: Record<string, unknown>;
    history: Array<{ role: "interviewer" | "candidate"; text: string; timestamp?: string; source?: string }>;
    evidence: Array<Record<string, unknown>>;
    updatedAt?: string | null;
  };
}

export async function configureLiveKitLabInterview(
  sessionId: string,
  sessionControlKey: string,
  config: InterviewTurnPayload["config"],
): Promise<{ success: boolean; sessionId: string; config: Record<string, unknown> }> {
  const res = await publicFetch(`${BASE_URL}/lab/livekit/sessions/${encodeURIComponent(sessionId)}/interview/configure`, {
    method: "POST",
    headers: {
      ...getPublicHeaders(),
      "x-lab-session-control-key": sessionControlKey,
    },
    body: JSON.stringify(config || {}),
  });
  return handle(res);
}

export async function postLiveKitLabInterviewTurn(
  sessionId: string,
  sessionControlKey: string,
  payload: InterviewTurnPayload,
): Promise<InterviewDecisionResponse> {
  const res = await publicFetch(`${BASE_URL}/lab/livekit/sessions/${encodeURIComponent(sessionId)}/interview/turn`, {
    method: "POST",
    headers: {
      ...getPublicHeaders(),
      "x-lab-session-control-key": sessionControlKey,
    },
    body: JSON.stringify(payload || {}),
  });
  return handle(res);
}

export async function getLiveKitLabInterviewState(
  sessionId: string,
  sessionControlKey: string,
): Promise<{ success: boolean; history: InterviewDecisionResponse["state"]["history"]; config: Record<string, unknown>; evidence: Array<Record<string, unknown>> }> {
  const res = await publicFetch(`${BASE_URL}/lab/livekit/sessions/${encodeURIComponent(sessionId)}/interview/state`, {
    method: "GET",
    headers: {
      ...getPublicHeaders(),
      "x-lab-session-control-key": sessionControlKey,
    },
  });
  return handle(res);
}

export async function resetLiveKitLabInterview(
  sessionId: string,
  sessionControlKey: string,
): Promise<{ success: boolean; sessionId: string }> {
  const res = await publicFetch(`${BASE_URL}/lab/livekit/sessions/${encodeURIComponent(sessionId)}/interview/reset`, {
    method: "POST",
    headers: {
      ...getPublicHeaders(),
      "x-lab-session-control-key": sessionControlKey,
    },
    body: JSON.stringify({}),
  });
  return handle(res);
}
