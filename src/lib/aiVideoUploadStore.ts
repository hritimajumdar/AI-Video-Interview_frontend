/**
 * Offline-synced persistence for a pending AI-video recording.
 *
 * OPFS-first, IndexedDB as metadata + fallback:
 * - Video bytes live in the Origin Private File System (one file per token),
 *   so large recordings survive reloads/crashes without IDB blob limits.
 * - IndexedDB keeps only the small metadata row (token, transcript, mime,
 *   size, opfs flag). Legacy rows that still embed `videoBlob` keep loading.
 * - When OPFS is unavailable ( jsdom, old Safari, denied storage ) every
 *   function falls back to the legacy whole-blob-in-IDB behaviour, and when
 *   neither storage exists everything degrades to a no-throw in-memory miss —
 *   the page ref still retries within the session.
 */

const DB_NAME = "hirebot-ai-video";
const STORE = "pending-uploads";

export interface PendingRecord {
  token: string;
  videoBlob?: Blob;
  transcriptText: string;
  updatedAt: number;
  /** Stable identity of this recording across reloads and retries (sent to the server on init). */
  recordingId?: string;
}

/**
 * A pending recording is recoverable until its link stops accepting it: the
 * token lasts 24 h and a candidate who joined before expiry gets a further
 * 2 h grace. 48 h leaves comfortable margin, so nothing recoverable is swept.
 */
export const PENDING_RECORDING_MAX_AGE_MS = 48 * 60 * 60 * 1000;

let fallbackIdCounter = 0;

/** A fresh recording id: 32 hex chars, accepted by the backend's id pattern. */
export function newRecordingId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID().replace(/-/g, "");
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    fallbackIdCounter += 1;
    return `rec${Date.now().toString(36)}${fallbackIdCounter.toString(36)}`;
  }
}

interface StoredMeta {
  token: string;
  transcriptText: string;
  updatedAt: number;
  /** True when the video bytes live in OPFS under opfsFileName(token). */
  opfs?: boolean;
  mimeType?: string;
  size?: number;
  recordingId?: string;
  /** Legacy inline blob (pre-OPFS rows) — read, then migrated on next save. */
  videoBlob?: Blob;
}

// ---------------------------------------------------------------------------
// OPFS helpers (exported for tests + the live recorder streaming path)
// ---------------------------------------------------------------------------

/** True when the OPFS root is reachable from this context. */
export function isOpfsSupported(): boolean {
  try {
    const nav = globalThis.navigator as Navigator & { storage?: { getDirectory?: unknown } };
    return typeof nav?.storage?.getDirectory === "function";
  } catch {
    return false;
  }
}

/** Deterministic OPFS file name for an admission token (sanitised, bounded). */
export function opfsFileName(token: string): string {
  const safe = String(token || "pending").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80) || "pending";
  return `ai-video-${safe}.webm`;
}

async function opfsDir(): Promise<FileSystemDirectoryHandle> {
  const nav = globalThis.navigator as Navigator & { storage: { getDirectory: () => Promise<FileSystemDirectoryHandle> } };
  return nav.storage.getDirectory();
}

/** Whole-file write (used at submit time for the assembled recording). */
export async function writeOpfsVideo(token: string, blob: Blob): Promise<void> {
  const dir = await opfsDir();
  const handle = await dir.getFileHandle(opfsFileName(token), { create: true });
  const writable = await handle.createWritable();
  try {
    await writable.write(blob);
  } finally {
    await writable.close();
  }
}

/** Whole-file read; null when OPFS is off or the file is gone (evicted). */
export async function readOpfsVideo(token: string, mimeType?: string): Promise<Blob | null> {
  if (!isOpfsSupported()) return null;
  try {
    const dir = await opfsDir();
    const handle = await dir.getFileHandle(opfsFileName(token), { create: false });
    const file = await handle.getFile();
    if (!file || file.size === 0) return null;
    if (mimeType && file.type !== mimeType) return new Blob([file], { type: mimeType });
    return file;
  } catch {
    return null;
  }
}

/** Best-effort delete (finalize success, new recording, stale GC). */
export async function deleteOpfsVideo(token: string): Promise<void> {
  if (!isOpfsSupported()) return;
  try {
    const dir = await opfsDir();
    await dir.removeEntry(opfsFileName(token));
  } catch {
    // Missing file / denied storage: nothing to clean.
  }
}

/**
 * Incremental append of one MediaRecorder timeslice. Best-effort and
 * never throws — recording must never break because persistence did.
 * Falls back to read-modify-write when positional writes are unsupported.
 */
export function appendOpfsVideoChunk(token: string, chunk: Blob): Promise<void> {
  if (!chunk || chunk.size === 0 || !isOpfsSupported()) return Promise.resolve();
  // One writer at a time per file: overlapping read-size/append cycles would
  // read the same size and overwrite each other's bytes.
  const previous = appendQueues.get(token) ?? Promise.resolve();
  const next = previous.then(() => appendNow(token, chunk));
  appendQueues.set(token, next);
  void next.then(() => { if (appendQueues.get(token) === next) appendQueues.delete(token); });
  return next;
}

const appendQueues = new Map<string, Promise<void>>();

async function appendNow(token: string, chunk: Blob): Promise<void> {
  try {
    const dir = await opfsDir();
    const handle = await dir.getFileHandle(opfsFileName(token), { create: true });
    let existingSize = 0;
    try {
      existingSize = (await handle.getFile()).size;
    } catch {
      existingSize = 0;
    }
    const writable = await handle.createWritable({ keepExistingData: true } as FileSystemCreateWritableOptions);
    try {
      const anyWritable = writable as FileSystemWritableFileStream & {
        write?: (data: unknown) => Promise<void>;
        seek?: (pos: number) => Promise<void>;
      };
      let wrote = false;
      if (typeof anyWritable.seek === "function") {
        try {
          await anyWritable.seek(existingSize);
          await anyWritable.write(chunk);
          wrote = true;
        } catch {
          wrote = false;
        }
      } else {
        try {
          await anyWritable.write({ type: "write", position: existingSize, data: chunk } as unknown as Blob);
          wrote = true;
        } catch {
          wrote = false;
        }
      }
      if (!wrote) {
        // Old engine without positional writes: rewrite whole file.
        const prev = existingSize > 0 ? await handle.getFile().catch(() => null) : null;
        const mime = chunk.type || (prev as File | null)?.type || "video/webm";
        await anyWritable.write(new Blob(prev ? [prev, chunk] : [chunk], { type: mime }));
      }
    } finally {
      await writable.close();
    }
  } catch {
    // Persistence is best-effort; the in-memory chunks still upload this session.
  }
}

/** Fire-and-forget mirror used by the live recorder's ondataavailable. */
export function stageOpfsVideoChunk(token: string | null | undefined, chunk: Blob): void {
  if (!token) return;
  void appendOpfsVideoChunk(token, chunk);
}

/** Drop a stale staging file when a fresh recording starts. */
export function resetOpfsVideo(token: string | null | undefined): void {
  if (!token) return;
  void deleteOpfsVideo(token);
}

// ---------------------------------------------------------------------------
// IndexedDB metadata (small rows only once OPFS takes the bytes)
// ---------------------------------------------------------------------------

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "token" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (err) {
      reject(err);
    }
  });
}

async function putMeta(meta: StoredMeta): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(meta);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

async function getMeta(token: string): Promise<StoredMeta | null> {
  const db = await openDb();
  const value = await new Promise<StoredMeta | null>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(token);
    req.onsuccess = () => resolve((req.result as StoredMeta) ?? null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return value;
}

async function deleteMeta(token: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(token);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

// ---------------------------------------------------------------------------
// Public pending-recording API (signature unchanged for callers)
// ---------------------------------------------------------------------------

export async function savePendingRecording(record: PendingRecord): Promise<void> {
  const { token, videoBlob, transcriptText, updatedAt, recordingId } = record;
  const size = videoBlob?.size ?? 0;

  // Transcript-only (or empty): metadata row is enough.
  if (!videoBlob || size === 0) {
    try {
      await putMeta({ token, transcriptText, updatedAt, opfs: false, recordingId });
    } catch {
      // Private mode / no IDB: memory ref in the page still retries this session.
    }
    return;
  }

  // OPFS-first: bytes to a file, metadata row without the blob.
  if (isOpfsSupported()) {
    try {
      await writeOpfsVideo(token, videoBlob);
      await putMeta({
        token,
        transcriptText,
        updatedAt,
        opfs: true,
        mimeType: videoBlob.type || "video/webm",
        size,
        recordingId,
      });
      return;
    } catch {
      // Quota / denied OPFS: fall through to the legacy inline-blob row.
    }
  }

  try {
    await putMeta({ token, transcriptText, updatedAt, opfs: false, videoBlob, recordingId });
  } catch {
    // Private mode / no IDB: memory ref in the page still retries this session.
  }
}

export async function loadPendingRecording(token: string): Promise<PendingRecord | null> {
  let meta: StoredMeta | null;
  try {
    meta = await getMeta(token);
  } catch {
    return null;
  }
  if (!meta) return null;

  // OPFS row: hydrate the video from the file; a missing file still
  // returns the transcript so a video-less capture stays submittable.
  if (meta.opfs) {
    const videoBlob = await readOpfsVideo(token, meta.mimeType);
    return {
      token: meta.token,
      videoBlob: videoBlob ?? undefined,
      transcriptText: meta.transcriptText,
      updatedAt: meta.updatedAt,
      recordingId: meta.recordingId,
    };
  }

  // Legacy inline-blob row (or transcript-only).
  return {
    token: meta.token,
    videoBlob: meta.videoBlob,
    transcriptText: meta.transcriptText,
    updatedAt: meta.updatedAt,
    recordingId: meta.recordingId,
  };
}

export async function clearPendingRecording(token: string): Promise<void> {
  try {
    await deleteMeta(token);
  } catch {
    // Best-effort.
  }
  // Deterministic file name: safe to attempt even for legacy rows.
  await deleteOpfsVideo(token);
}

// ---------------------------------------------------------------------------
// Expiry sweep
// ---------------------------------------------------------------------------

async function listMeta(): Promise<StoredMeta[]> {
  const db = await openDb();
  const rows = await new Promise<StoredMeta[]>((resolve, reject) => {
    const req = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
    req.onsuccess = () => resolve((req.result as StoredMeta[]) ?? []);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return rows;
}

async function listOpfsRecordings(): Promise<Array<{ name: string; lastModified: number }>> {
  const dir = await opfsDir();
  const out: Array<{ name: string; lastModified: number }> = [];
  const iterable = dir as unknown as { values?: () => AsyncIterable<FileSystemHandle> };
  if (typeof iterable.values !== "function") return out;
  for await (const entry of iterable.values()) {
    if (entry.kind !== "file" || !/^ai-video-.*.webm$/.test(entry.name)) continue;
    try {
      out.push({ name: entry.name, lastModified: (await (entry as FileSystemFileHandle).getFile()).lastModified });
    } catch {
      // Removed while listing.
    }
  }
  return out;
}

/**
 * Drops pending recordings of OTHER links that are older than `maxAgeMs`:
 * metadata rows past their age, and OPFS files past their age that no row
 * still owns. The current link's entry is never touched here: it is only
 * cleared by the page on success, on a terminal rejection, or when the
 * session says the link is over. Best-effort and never throws.
 */
export async function sweepStalePendingRecordings(
  currentToken: string,
  now: number = Date.now(),
  maxAgeMs: number = PENDING_RECORDING_MAX_AGE_MS,
): Promise<void> {
  const cutoff = now - maxAgeMs;
  const owned = new Set<string>();
  try {
    for (const row of await listMeta()) {
      if (row.token === currentToken) {
        owned.add(opfsFileName(row.token));
        continue;
      }
      if (typeof row.updatedAt === "number" && row.updatedAt < cutoff) {
        await clearPendingRecording(row.token);
      } else {
        owned.add(opfsFileName(row.token));
      }
    }
  } catch {
    // No IndexedDB: rows cannot be listed, files below are still age-checked.
  }
  if (!isOpfsSupported()) return;
  try {
    const keep = opfsFileName(currentToken);
    for (const file of await listOpfsRecordings()) {
      if (file.name === keep || owned.has(file.name) || file.lastModified >= cutoff) continue;
      const dir = await opfsDir();
      await dir.removeEntry(file.name).catch(() => undefined);
    }
  } catch {
    // Best-effort.
  }
}
