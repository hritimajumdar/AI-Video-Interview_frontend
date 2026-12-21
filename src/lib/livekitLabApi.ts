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
