import { BASE_URL, getPublicHeaders, handlePublicResponse, publicFetch } from "@/api/base";

export interface AiVideoSessionInfo {
  success: boolean;
  candidateId: string;
  candidateName: string;
  jobTitle: string;
  roomId: string;
  mustSkills: string[];
  goodSkills: string[];
  status: string;
  expiresAt?: string;
  mode?: 'webrtc' | 'google_meet';
  meetUrl?: string | null;
  companyName?: string | null;
  hiringClientName?: string | null;
}

export interface AiVideoJoinResponse {
  success: boolean;
  token: string;
  wsUrl: string;
  candidateName: string;
  jobTitle: string;
  companyName?: string | null;
  hiringClientName?: string | null;
}

export interface InterviewCompanyDisplay {
  tenant: string;
  client: string;
}

function oneLineName(value: unknown): string {
  return String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export function resolveInterviewCompany(source: { companyName?: string | null; hiringClientName?: string | null; }): InterviewCompanyDisplay {
  const tenant = oneLineName(source?.companyName);
  const rawClient = oneLineName(source?.hiringClientName);
  const client = rawClient && tenant && rawClient.toLowerCase() !== tenant.toLowerCase() ? rawClient : '';
  return { tenant, client };
}

export interface AiMeetJoinResponse {
  success: boolean;
  meetUrl: string;
  botDispatched: boolean;
  candidateName?: string;
  jobTitle?: string;
}

export interface AiVideoCompleteResponse {
  success: boolean;
  score: number;
  verdict: 'Pass' | 'Fail' | 'Hold';
  videoDriveUrl?: string;
  transcriptDriveUrl?: string;
  videoS3Key?: string | null;
  transcriptS3Key?: string | null;
}

export interface AiVideoMediaNotReady {
  success: false;
  notReady: true;
  code: 'MEDIA_NOT_READY';
  state: string;
  sourceId?: string;
}

export const AI_VIDEO_CODE_QUESTIONS_NOT_READY = 'AI_INTERVIEW_QUESTIONS_NOT_READY';
export const AI_VIDEO_CODE_ROOM_UNAVAILABLE = 'AI_INTERVIEW_ROOM_UNAVAILABLE';
export const AI_VIDEO_CODE_EVIDENCE_MISSING = 'AI_INTERVIEW_EVIDENCE_MISSING';
export const AI_VIDEO_CODE_SESSION_REPLACED = 'AI_INTERVIEW_SESSION_REPLACED';

export class AiVideoRequestError extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(message: string, { status, code = null }: { status: number; code?: string | null }) {
    super(message);
    this.name = 'AiVideoRequestError';
    this.status = status;
    this.code = code;
  }
}

async function handleAiVideoResponse(res: Response) {
  if (res.ok) return res.json();
  const body = (await res.json().catch(() => null)) as { message?: unknown; error?: unknown; code?: unknown } | null;
  const message =
    (typeof body?.message === 'string' && body.message) ||
    (typeof body?.error === 'string' && body.error) ||
    `Request failed (${res.status})`;
  throw new AiVideoRequestError(message, { status: res.status, code: typeof body?.code === 'string' ? body.code : null });
}

export async function getAiVideoSession(token: string): Promise<AiVideoSessionInfo> {
  const res = await publicFetch(`${BASE_URL}/ai-video-interview/session/${encodeURIComponent(token)}`, { headers: getPublicHeaders() });
  return handleAiVideoResponse(res);
}

export async function joinAiVideoSession(token: string): Promise<AiVideoJoinResponse> {
  const res = await publicFetch(`${BASE_URL}/ai-video-interview/join/${encodeURIComponent(token)}`, { method: "POST", headers: getPublicHeaders() });
  return handleAiVideoResponse(res);
}

export async function postAiVideoTranscript(
  token: string,
  payload: { text: string; segmentId?: string; timestamp?: string; source?: string },
): Promise<{ success: boolean; ignored?: boolean; reason?: string }> {
  const res = await publicFetch(`${BASE_URL}/ai-video-interview/transcript/${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getPublicHeaders() },
    body: JSON.stringify(payload),
  });
  return handleAiVideoResponse(res);
}

export async function joinAiMeetSession(token: string): Promise<AiMeetJoinResponse> {
  const res = await publicFetch(`${BASE_URL}/ai-video-interview/join-meet/${encodeURIComponent(token)}`, { method: "POST", headers: getPublicHeaders() });
  return handlePublicResponse(res);
}

export class AiVideoCompleteError extends Error {
  readonly status: number | null;
  readonly code: string | null;
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  constructor(message: string, { status = null, code = null, retryAfterMs = null }: { status?: number | null; code?: string | null; retryAfterMs?: number | null } = {}) {
    super(message);
    this.name = 'AiVideoCompleteError';
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
    this.retryable = status === null || status === 408 || status === 429 || status >= 500;
  }
}

export async function completeAiVideoSession(
  token: string,
  payload: { videoBlob?: Blob; transcriptText: string },
  signal?: AbortSignal,
): Promise<AiVideoCompleteResponse> {
  const formData = new FormData();
  if (payload.videoBlob) {
    const mimeType = payload.videoBlob.type || 'video/mp4';
    const ext = mimeType.includes('webm') ? '.webm' : '.mp4';
    formData.append('video', payload.videoBlob, `ai-interview-recording${ext}`);
  }
  formData.append('transcriptText', payload.transcriptText);
  let res: Response;
  try {
    res = await publicFetch(`${BASE_URL}/ai-video-interview/complete/${encodeURIComponent(token)}`, { method: "POST", body: formData, signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new AiVideoCompleteError(err instanceof Error && err.message ? err.message : 'Network error while saving the interview.');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: unknown; error?: unknown; code?: unknown } | null;
    const message = (typeof body?.message === 'string' && body.message) || (typeof body?.error === 'string' && body.error) || `Request failed (${res.status})`;
    throw new AiVideoCompleteError(message, { status: res.status, code: typeof body?.code === 'string' ? body.code : null });
  }
  return res.json();
}

export interface AiVideoUploadInit {
  uploadId: string;
  chunkSize: number;
  totalChunks: number;
  received: number[];
  totalBytes?: number;
  resumed?: boolean;
}

export const AI_VIDEO_CODE_UPLOAD_NOT_FOUND = 'AI_UPLOAD_NOT_FOUND';
export const AI_VIDEO_CODE_UPLOAD_INCOMPLETE = 'AI_UPLOAD_INCOMPLETE';
export const AI_VIDEO_CODE_UPLOAD_FINALIZING = 'AI_UPLOAD_FINALIZING';
export const AI_VIDEO_CODE_UPLOAD_BUSY = 'AI_UPLOAD_BUSY';

async function uploadRequest<T>(path: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await publicFetch(`${BASE_URL}/ai-video-interview/upload/${path}`, init);
  } catch (err) {
    if (init.signal?.aborted) throw err;
    throw new AiVideoCompleteError(err instanceof Error && err.message ? err.message : 'Network error while saving the interview.');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: unknown; error?: unknown; code?: unknown; received?: unknown; retryAfter?: unknown } | null;
    const message = (typeof body?.message === 'string' && body.message) || (typeof body?.error === 'string' && body.error) || `Request failed (${res.status})`;
    const retryAfterHeader = res.headers.get('Retry-After');
    const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : (typeof body?.retryAfter === 'number' ? body.retryAfter * 1000 : null);
    const err = new AiVideoCompleteError(message, { status: res.status, code: typeof body?.code === 'string' ? body.code : null, retryAfterMs: Number.isFinite(retryAfterMs as number) ? retryAfterMs : null });
    if (Array.isArray(body?.received)) (err as any).received = body.received;
    throw err;
  }
  return res.json();
}

export async function initAiVideoChunkUpload(token: string, payload: { totalBytes: number; chunkSize?: number; mimeType: string; recordingId: string }, signal?: AbortSignal): Promise<AiVideoUploadInit> {
  return uploadRequest(`${encodeURIComponent(token)}/init`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal });
}

export async function putAiVideoChunk(token: string, uploadId: string, index: number, chunk: Blob, signal?: AbortSignal): Promise<void> {
  await uploadRequest(`${encodeURIComponent(token)}/${encodeURIComponent(uploadId)}/chunk/${index}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: chunk, signal });
}

export async function getAiVideoUploadStatus(token: string, uploadId: string, signal?: AbortSignal): Promise<AiVideoUploadInit> {
  return uploadRequest(`${encodeURIComponent(token)}/${encodeURIComponent(uploadId)}/status`, { method: 'GET', signal });
}

export async function finalizeAiVideoChunkUpload(token: string, uploadId: string, payload: { transcriptText: string; videoMimeType?: string | null }, signal?: AbortSignal): Promise<AiVideoCompleteResponse> {
  return uploadRequest(`${encodeURIComponent(token)}/${encodeURIComponent(uploadId)}/finalize`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal });
}

export async function abortAiVideoUpload(token: string, uploadId: string, signal?: AbortSignal): Promise<void> {
  await uploadRequest(`${encodeURIComponent(token)}/${encodeURIComponent(uploadId)}`, { method: 'DELETE', signal });
}
