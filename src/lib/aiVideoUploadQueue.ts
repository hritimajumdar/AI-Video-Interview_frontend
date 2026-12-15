import {
  initAiVideoChunkUpload,
  putAiVideoChunk,
  getAiVideoUploadStatus,
  finalizeAiVideoChunkUpload,
  completeAiVideoSession,
  abortAiVideoUpload,
  AiVideoCompleteError,
  AI_VIDEO_CODE_UPLOAD_NOT_FOUND,
  AI_VIDEO_CODE_UPLOAD_INCOMPLETE,
  AI_VIDEO_CODE_UPLOAD_FINALIZING,
  AI_VIDEO_CODE_UPLOAD_BUSY,
  type AiVideoCompleteResponse,
  type AiVideoUploadInit,
} from "@/lib/aiVideoInterviewApi";

export const AI_VIDEO_CHUNK_SIZE = 1024 * 1024;
export const AI_VIDEO_RESUMABLE_THRESHOLD = 8 * 1024 * 1024;
/** Raised locally (not by the server) so the page can offer "resume" instead of "failed". */
export const AI_VIDEO_CODE_OFFLINE = "UPLOAD_OFFLINE";
export const AI_VIDEO_CODE_STALLED = "UPLOAD_STALLED";

const CHUNK_TIMEOUT_MS = 30_000;
const CHUNK_RETRIES = 5;
const FINALIZE_TIMEOUT_MS = 5 * 60_000;
const FINALIZE_RETRIES = 6;
const FINALIZE_POLL_WINDOW_MS = 20 * 60_000;
/** No chunk stored for this long: stop and let the candidate resume. */
const STALL_MS = 90_000;
/** Starts over at most this many times when the server no longer knows the upload. */
const MAX_REINIT_CYCLES = 2;
/** The single-request upload has no progress to watch, so it keeps a total cap. */
const LEGACY_TIMEOUT_MS = 10 * 60_000;
const LEGACY_MAX_VIDEO_BYTES = 500 * 1024 * 1024;

/** Pure: how many chunks + byte range per index. */
export function slicePlan(totalBytes: number, chunkSize = AI_VIDEO_CHUNK_SIZE): { totalChunks: number; chunkSize: number } {
  const size = Math.max(1, Math.floor(chunkSize));
  return { totalChunks: Math.ceil(totalBytes / size), chunkSize: size };
}

/** Pure: indexes the server still needs. */
export function missingIndexes(totalChunks: number, received: number[]): number[] {
  const have = new Set(received);
  const out: number[] = [];
  for (let i = 0; i < totalChunks; i += 1) if (!have.has(i)) out.push(i);
  return out;
}

function abortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error) return reason;
  const err = new Error("Upload cancelled");
  err.name = "AbortError";
  return err;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** A signal that fires when `parent` aborts or `ms` elapses. */
function withTimeout(parent: AbortSignal | undefined, ms: number, message = "Upload request timed out."): { signal: AbortSignal; dispose: () => void } {
  const ctrl = new AbortController();
  const onParent = () => ctrl.abort(parent?.reason);
  if (parent?.aborted) ctrl.abort(parent.reason);
  else parent?.addEventListener("abort", onParent, { once: true });
  const timer = setTimeout(() => ctrl.abort(new AiVideoCompleteError(message)), ms);
  return {
    signal: ctrl.signal,
    dispose: () => {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onParent);
    },
  };
}

function assertOnline(): void {
  if (typeof navigator !== "undefined" && "onLine" in navigator && !navigator.onLine) {
    throw new AiVideoCompleteError("You're offline. Reconnect and the upload resumes where it stopped.", { code: AI_VIDEO_CODE_OFFLINE });
  }
}

function isRetryable(err: unknown): boolean {
  if (!(err instanceof AiVideoCompleteError)) return !isAbortError(err);
  if (err.code === AI_VIDEO_CODE_OFFLINE) return false;
  if (err.code === AI_VIDEO_CODE_UPLOAD_FINALIZING || err.code === AI_VIDEO_CODE_UPLOAD_BUSY) return true;
  return err.retryable;
}

/** The legacy single-request upload, bounded so the spinner always settles. */
async function legacyComplete(
  token: string,
  payload: { videoBlob?: Blob; transcriptText: string },
  signal?: AbortSignal,
): Promise<AiVideoCompleteResponse> {
  if (signal?.aborted) throw abortError(signal);
  if ((payload.videoBlob?.size ?? 0) > LEGACY_MAX_VIDEO_BYTES) {
    throw new AiVideoCompleteError("The resumable upload is unavailable. Try again to resume.");
  }
  const { signal: bounded, dispose } = withTimeout(signal, LEGACY_TIMEOUT_MS);
  try {
    return await completeAiVideoSession(token, payload, bounded);
  } catch (err) {
    if (signal?.aborted) throw err;
    if (bounded.aborted) throw new AiVideoCompleteError("Upload timed out. Retry to resume where it stopped.");
    throw err;
  } finally {
    dispose();
  }
}

/** Server-suggested wait when it sent one, else capped exponential backoff. */
function retryDelay(err: unknown, attempt: number, capMs: number, baseMs: number): number {
  if (err instanceof AiVideoCompleteError && err.retryAfterMs) return err.retryAfterMs;
  return Math.min(capMs, baseMs * 2 ** attempt);
}

export interface ResumableProgress {
  done: number;
  total: number;
  percent: number;
}

export interface ResumableOptions {
  /** Stable id of this recording; lets the server give back the same upload after a reload or retry. */
  recordingId: string;
  signal?: AbortSignal;
  onProgress?: (p: ResumableProgress) => void;
}

class UploadRun {
  private lastProgressAt = Date.now();
  private lastUploadId: string | null = null;

  constructor(
    private readonly token: string,
    private readonly blob: Blob,
    private readonly transcriptText: string,
    private readonly opts: ResumableOptions,
  ) {}

  private report(received: number[], totalChunks: number): void {
    this.opts.onProgress?.({ done: received.length, total: totalChunks, percent: Math.round((received.length / totalChunks) * 100) });
  }

  private throwIfStalled(): void {
    if (Date.now() - this.lastProgressAt > STALL_MS) {
      throw new AiVideoCompleteError("The upload stopped making progress. Resume to continue where it stopped.", { code: AI_VIDEO_CODE_STALLED });
    }
  }

  private async putChunk(upload: AiVideoUploadInit, index: number): Promise<void> {
    const start = index * upload.chunkSize;
    const chunk = this.blob.slice(start, start + upload.chunkSize, this.blob.type);
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < CHUNK_RETRIES; attempt += 1) {
      assertOnline();
      this.throwIfStalled();
      const { signal, dispose } = withTimeout(this.opts.signal, CHUNK_TIMEOUT_MS);
      try {
        await putAiVideoChunk(this.token, upload.uploadId, index, chunk, signal);
        this.lastProgressAt = Date.now();
        return;
      } catch (err) {
        this.rethrowUnlessRetryable(err);
        lastErr = err;
        await sleep(retryDelay(err, attempt, 5000, 500), this.opts.signal);
      } finally {
        dispose();
      }
    }
    throw lastErr instanceof Error ? lastErr : new AiVideoCompleteError("Upload interrupted. Retry to resume.");
  }

  /** Cancellation and refusals end the attempt; anything else is worth another try. */
  private rethrowUnlessRetryable(err: unknown): void {
    if (this.opts.signal?.aborted) throw abortError(this.opts.signal);
    if (err instanceof AiVideoCompleteError && !isRetryable(err)) throw err;
  }

  private async sendMissing(upload: AiVideoUploadInit, received: number[]): Promise<void> {
    let have = received;
    this.report(have, upload.totalChunks);
    for (const index of missingIndexes(upload.totalChunks, have)) {
      await this.putChunk(upload, index);
      have = [...have, index];
      this.report(have, upload.totalChunks);
    }
  }

  private async finalizeOnce(upload: AiVideoUploadInit, mimeType: string, parent?: AbortSignal): Promise<AiVideoCompleteResponse> {
    const { signal, dispose } = withTimeout(parent, FINALIZE_TIMEOUT_MS);
    try {
      return await finalizeAiVideoChunkUpload(this.token, upload.uploadId, { transcriptText: this.transcriptText, videoMimeType: mimeType }, signal);
    } finally {
      dispose();
    }
  }

  private async resendMissing(upload: AiVideoUploadInit): Promise<void> {
    const status = await getAiVideoUploadStatus(this.token, upload.uploadId, this.opts.signal);
    await this.sendMissing(upload, status.received ?? []);
  }

  private async finalize(upload: AiVideoUploadInit, mimeType: string): Promise<AiVideoCompleteResponse> {
    let resent = false;
    let lastErr: unknown = null;
    let attempts = 0;
    let polling: ReturnType<typeof withTimeout> | undefined;
    try {
      while (attempts < FINALIZE_RETRIES) {
        assertOnline();
        const signal = polling?.signal ?? this.opts.signal;
        try {
          return await this.finalizeOnce(upload, mimeType, signal);
        } catch (err) {
          if (signal?.aborted) throw abortError(signal);
          lastErr = err;
          if (err instanceof AiVideoCompleteError && err.status === 409 && err.code === AI_VIDEO_CODE_UPLOAD_FINALIZING) {
            polling ??= withTimeout(this.opts.signal, FINALIZE_POLL_WINDOW_MS, "Your recording is still being processed. Try again to check its status.");
            await sleep(err.retryAfterMs ?? 5000, polling.signal);
            continue;
          }
          const attempt = attempts++;
          if (!resent && err instanceof AiVideoCompleteError && err.code === AI_VIDEO_CODE_UPLOAD_INCOMPLETE) {
            resent = true;
            await this.resendMissing(upload);
            continue;
          }
          this.rethrowUnlessRetryable(err);
          await sleep(retryDelay(err, attempt, 8000, 1000), signal);
        }
      }
      throw lastErr instanceof Error ? lastErr : new AiVideoCompleteError("Could not finish saving the interview. Retry to resume.");
    } finally {
      polling?.dispose();
    }
  }

  async run(): Promise<AiVideoCompleteResponse> {
    const mimeType = this.blob.type || "video/webm";
    for (let cycle = 0; cycle <= MAX_REINIT_CYCLES; cycle += 1) {
      assertOnline();
      this.lastProgressAt = Date.now();
      const upload = await initAiVideoChunkUpload(
        this.token,
        { totalBytes: this.blob.size, mimeType, chunkSize: AI_VIDEO_CHUNK_SIZE, recordingId: this.opts.recordingId },
        this.opts.signal,
      );
      this.lastUploadId = upload.uploadId;
      try {
        await this.sendMissing(upload, upload.received ?? []);
        return await this.finalize(upload, mimeType);
      } catch (err) {
        if (err instanceof AiVideoCompleteError && err.code === AI_VIDEO_CODE_UPLOAD_NOT_FOUND) continue;
        throw err;
      }
    }
    const result = await legacyComplete(this.token, { videoBlob: this.blob, transcriptText: this.transcriptText }, this.opts.signal);
    // The single POST succeeded, so whatever the chunk path left on the server is garbage.
    if (this.lastUploadId) void abortAiVideoUpload(this.token, this.lastUploadId);
    return result;
  }
}

/**
 * Resumable upload: init -> PUT the chunks the server lacks -> finalize.
 *
 * - Recordings under the threshold keep the legacy single POST.
 * - `init` is idempotent per `recordingId`, so a reload or retry resumes with
 *   the chunks already stored instead of starting over.
 * - A completed session answers finalize with the stored result, so a lost
 *   response is simply retried.
 * - When the server does not know the upload (old backend, another instance,
 *   restart) the upload starts again, twice at most. The legacy single POST
 *   handles recordings within its own file limit. Larger recordings stay in
 *   the browser for another resumable attempt.
 */
export async function completeAiVideoResumable(
  token: string,
  payload: { videoBlob?: Blob; transcriptText: string },
  opts: ResumableOptions,
): Promise<AiVideoCompleteResponse> {
  const { videoBlob, transcriptText } = payload;
  if (!videoBlob || videoBlob.size < AI_VIDEO_RESUMABLE_THRESHOLD) {
    return legacyComplete(token, payload, opts.signal);
  }
  try {
    return await new UploadRun(token, videoBlob, transcriptText, opts).run();
  } catch (err) {
    // An older backend may only support the legacy single POST.
    if (err instanceof AiVideoCompleteError && err.status === 404 && err.code !== AI_VIDEO_CODE_UPLOAD_NOT_FOUND) {
      return legacyComplete(token, payload, opts.signal);
    }
    throw err;
  }
}
