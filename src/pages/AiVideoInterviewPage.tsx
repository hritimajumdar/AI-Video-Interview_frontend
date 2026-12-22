import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { LiveKitRoom, RoomAudioRenderer } from "@livekit/components-react";
import { AlertCircle, CheckCircle2, RefreshCw } from "lucide-react";
import {
  getAiVideoSession,
  joinAiVideoSession,
  AiVideoCompleteError,
  AiVideoRequestError,
  AI_VIDEO_CODE_QUESTIONS_NOT_READY,
  AI_VIDEO_CODE_ROOM_UNAVAILABLE,
  AI_VIDEO_CODE_EVIDENCE_MISSING,
  AI_VIDEO_CODE_SESSION_REPLACED,
  type AiVideoSessionInfo,
  type AiVideoCompleteResponse,
} from "@/lib/aiVideoInterviewApi";
import { completeAiVideoResumable, isAbortError, AI_VIDEO_CODE_OFFLINE, AI_VIDEO_CODE_STALLED } from "@/lib/aiVideoUploadQueue";
import {
  savePendingRecording,
  loadPendingRecording,
  clearPendingRecording,
  sweepStalePendingRecordings,
  newRecordingId,
} from "@/lib/aiVideoUploadStore";
import { AiVideoLobby } from "@/components/ai-video/AiVideoLobby";
import { AiVideoInterviewComplete } from "@/components/ai-video/AiVideoInterviewComplete";
import { AiVideoLiveRoom } from "@/components/ai-video/AiVideoLiveRoom";
import "@/components/web-call/styles.css";

type PageState =
  | { kind: "loading" }
  | { kind: "lobby"; session: AiVideoSessionInfo }
  | { kind: "connecting"; session: AiVideoSessionInfo; liveKitToken: string; wsUrl: string }
  | { kind: "connected"; session: AiVideoSessionInfo; liveKitToken: string; wsUrl: string }
  | { kind: "uploading"; candidateName: string; jobTitle: string; done?: number; total?: number; percent?: number }
  | { kind: "paused"; candidateName: string; jobTitle: string; message: string }
  | { kind: "upload_failed"; message: string; retryable: boolean }
  | { kind: "capture_failed" }
  | { kind: "completed"; candidateName: string; jobTitle: string; result?: AiVideoCompleteResponse }
  | { kind: "error"; message: string; retryable?: boolean };

// Candidate-facing copy for the two refusals a candidate can act on. The first
// needs the recruiter (no retry); the second is transient (retry re-validates
// the link and returns to the lobby, so nothing was consumed).
const NOT_READY_MESSAGE = "Your interview isn't ready yet. Please contact your recruiter.";
const ROOM_UNAVAILABLE_MESSAGE = "We couldn't open the interview room. Please try again in a moment.";

function toErrorState(err: unknown, fallback: string): Extract<PageState, { kind: "error" }> {
  if (err instanceof AiVideoRequestError) {
    if (err.code === AI_VIDEO_CODE_QUESTIONS_NOT_READY) return { kind: "error", message: NOT_READY_MESSAGE };
    if (err.code === AI_VIDEO_CODE_ROOM_UNAVAILABLE) return { kind: "error", message: ROOM_UNAVAILABLE_MESSAGE, retryable: true };
  }
  return { kind: "error", message: err instanceof Error && err.message ? err.message : fallback };
}

// Nothing usable was captured (no recording, no transcript). This is a technical
// capture failure, not an interview result: nothing is submitted and the session
// stays open on the server, so the candidate can rejoin and record again.
function hasUsableEvidence(recording: { videoBlob?: Blob; transcriptText: string }): boolean {
  return (recording.videoBlob?.size ?? 0) > 0 || recording.transcriptText.trim().length > 0;
}

// The server will answer this recording the same way every time (link expired
// or replaced), so keeping it on the device helps nobody.
function isTerminalRejection(failure: AiVideoCompleteError): boolean {
  return failure.status === 403 || failure.code === AI_VIDEO_CODE_SESSION_REPLACED;
}

// The link itself is over: an expired or unknown token (403). A transient
// failure (network, 5xx) says nothing about the link and keeps the recording.
function isLinkOver(err: unknown): boolean {
  return err instanceof AiVideoRequestError && err.status === 403;
}

type PendingRecording = { videoBlob?: Blob; transcriptText: string; recordingId: string };

function toCompleteError(err: unknown): AiVideoCompleteError {
  if (err instanceof AiVideoCompleteError) return err;
  const message = err instanceof Error && err.message ? err.message : "Could not save the interview.";
  return new AiVideoCompleteError(message);
}

export default function AiVideoInterviewPage() {
  const { token } = useParams<{ token: string }>();
  const cleanToken = token?.trim() || "";

  const [state, setState] = useState<PageState>({ kind: "loading" });
  const pausedRef = useRef(false);
  pausedRef.current = state.kind === "paused";

  // Stream ref & composite recording controller
  const localStreamRef = useRef<MediaStream | null>(null);
  const recordingControllerRef = useRef<{ stop: () => Promise<{ videoBlob?: Blob; transcriptText: string }> } | null>(null);
  // The finished recording, kept until the server accepts it so a failed
  // submission can be retried without restarting (or re-joining) the interview.
  const pendingRecordingRef = useRef<PendingRecording | null>(null);
  // Cancels in-flight upload requests when the page unmounts or a new attempt replaces them.
  const uploadAbortRef = useRef<AbortController | null>(null);
  const identityRef = useRef({ candidateName: "Candidate", jobTitle: "" });
  const submittingRef = useRef(false);
  const disconnectHandledRef = useRef(false);

  // 1. Validate session (on mount, and again when the candidate retries)
  const loadSession = useCallback(() => {
    if (!cleanToken) {
      setState({ kind: "error", message: "Invalid interview link. Please check the URL from your invitation." });
      return;
    }
    setState({ kind: "loading" });
    // Other links' leftovers past their age; this link's own recording is never swept.
    void sweepStalePendingRecordings(cleanToken);
    getAiVideoSession(cleanToken)
      .then((session) => {
        if (session.status === "completed") {
          // Already accepted by the server: nothing left to send.
          void clearPendingRecording(cleanToken);
          setState({ kind: "completed", candidateName: session.candidateName, jobTitle: session.jobTitle });
          return;
        }
        // Reload after an interrupted upload: the recording survived in OPFS
        // (IndexedDB holds the metadata). Offer resume instead of forcing
        // a re-interview.
        void loadPendingRecording(cleanToken).then((pending) => {
          if (pending && (pending.videoBlob?.size || pending.transcriptText?.trim())) {
            pendingRecordingRef.current = {
              videoBlob: pending.videoBlob,
              transcriptText: pending.transcriptText,
              recordingId: pending.recordingId || newRecordingId(),
            };
            identityRef.current = { candidateName: session.candidateName, jobTitle: session.jobTitle };
            setState({ kind: "upload_failed", message: "Your previous upload was interrupted. Retry to resume where it stopped — no need to redo the interview.", retryable: true });
          } else {
            setState({ kind: "lobby", session });
          }
        }).catch(() => setState({ kind: "lobby", session }));
      })
      .catch((err) => {
        if (isLinkOver(err)) void clearPendingRecording(cleanToken);
        setState(toErrorState(err, "Failed to load interview session."));
      });
  }, [cleanToken]);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  // 2. Lobby → start: store cam/mic, get VoiceKit token, connect
  const handleStart = useCallback(async (stream: MediaStream) => {
    if (state.kind !== "lobby") return;
    const session = state.session;

    localStreamRef.current = stream;
    identityRef.current = { candidateName: session.candidateName, jobTitle: session.jobTitle };
    disconnectHandledRef.current = false;
    pendingRecordingRef.current = null;

    // Get VoiceKit token
    try {
      const res = await joinAiVideoSession(cleanToken);
      // The join re-resolves the same display names for the mint; prefer them
      // when present so the room tile matches the spoken greeting.
      const sessionWithCompany = {
        ...session,
        companyName: res.companyName ?? session.companyName,
        hiringClientName: res.hiringClientName ?? session.hiringClientName,
      };
      setState({ kind: "connecting", session: sessionWithCompany, liveKitToken: res.token, wsUrl: res.wsUrl });
    } catch (err) {
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      setState(toErrorState(err, "Failed to connect to interview room."));
    }
  }, [state, cleanToken]);

  // 3. LiveKit connected
  const handleConnected = useCallback(() => {
    setState((prev) =>
      prev.kind === "connecting"
        ? { kind: "connected", session: prev.session, liveKitToken: prev.liveKitToken, wsUrl: prev.wsUrl }
        : prev
    );
  }, []);

  // 5. Submit the recording. "Completed" is shown only once the server accepted
  // it; any failure is surfaced, and the recording is kept for a retry.
  // Large videos go through the resumable chunk protocol (a reload or network
  // drop re-sends only the missing chunks); small ones keep the legacy POST.
  // Requests are cancelled with the page, and a stalled or offline upload
  // pauses instead of failing.
  const submitRecording = useCallback(async () => {
    const recording = pendingRecordingRef.current;
    if (!recording || submittingRef.current) return;
    submittingRef.current = true;
    const { candidateName, jobTitle } = identityRef.current;
    const abort = new AbortController();
    uploadAbortRef.current = abort;
    setState({ kind: "uploading", candidateName, jobTitle, done: 0, total: 1, percent: 0 });
    try {
      const result = await completeAiVideoResumable(cleanToken, recording, {
        recordingId: recording.recordingId,
        signal: abort.signal,
        onProgress: (prog) => setState({ kind: "uploading", candidateName, jobTitle, done: prog.done, total: prog.total, percent: prog.percent }),
      });
      pendingRecordingRef.current = null;
      void clearPendingRecording(cleanToken);
      setState({ kind: "completed", candidateName, jobTitle, result });
    } catch (err) {
      if (isAbortError(err) || abort.signal.aborted) return;
      console.error("[AiVideoInterview] Upload failed:", err);
      const failure = toCompleteError(err);
      if (failure.code === AI_VIDEO_CODE_EVIDENCE_MISSING) {
        // The server judged the capture empty: resending it cannot help.
        pendingRecordingRef.current = null;
        void clearPendingRecording(cleanToken);
        setState({ kind: "capture_failed" });
        return;
      }
      if (isTerminalRejection(failure)) {
        pendingRecordingRef.current = null;
        void clearPendingRecording(cleanToken);
        setState({ kind: "upload_failed", message: failure.message, retryable: false });
        return;
      }
      const offline = typeof navigator !== "undefined" && "onLine" in navigator && !navigator.onLine;
      if (failure.code === AI_VIDEO_CODE_OFFLINE || failure.code === AI_VIDEO_CODE_STALLED || offline) {
        const message = failure.code === AI_VIDEO_CODE_STALLED ? failure.message : "You're offline. Reconnect and the upload resumes where it stopped.";
        setState({ kind: "paused", candidateName, jobTitle, message });
        return;
      }
      setState({ kind: "upload_failed", message: failure.message, retryable: failure.retryable });
    } finally {
      if (uploadAbortRef.current === abort) uploadAbortRef.current = null;
      submittingRef.current = false;
    }
  }, [cleanToken]);

  // Leaving the page cancels any request in flight. Staged chunks stay on the
  // server (the recording is still on this device), so coming back resumes.
  useEffect(() => () => uploadAbortRef.current?.abort(), []);

  // Auto-resume when the browser reports back online while paused.
  useEffect(() => {
    const onOnline = () => {
      if (pausedRef.current && pendingRecordingRef.current && !submittingRef.current) void submitRecording();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [submitRecording]);

  // 4. LiveKit disconnected → stop composite recorder → submit the recording
  const handleDisconnected = useCallback(async () => {
    if (disconnectHandledRef.current) return;
    disconnectHandledRef.current = true;

    let videoBlob: Blob | undefined;
    let transcriptText = "";

    // 1. Stop dual-participant composite recorder FIRST, before unmounting the LiveKit room
    if (recordingControllerRef.current) {
      try {
        const recording = await recordingControllerRef.current.stop();
        videoBlob = recording.videoBlob;
        transcriptText = recording.transcriptText || "";
        console.log(`[AiVideoInterview] Composite recording finished: video=${videoBlob ? `${videoBlob.size} bytes` : "none"}, transcript=${transcriptText.length} chars`);
      } catch (recErr) {
        console.warn("[AiVideoInterview] Error stopping composite recorder:", recErr);
      }
    }
    recordingControllerRef.current = null;

    // 2. Stop all local camera/mic tracks
    localStreamRef.current?.getTracks().forEach((t) => t.stop());

    // Never submit an empty capture: it would be evaluated as a failed interview.
    if (!hasUsableEvidence({ videoBlob, transcriptText })) {
      console.warn("[AiVideoInterview] Nothing was captured; not submitting.");
      pendingRecordingRef.current = null;
      setState({ kind: "capture_failed" });
      return;
    }
    const recordingId = newRecordingId();
    pendingRecordingRef.current = { videoBlob, transcriptText, recordingId };
    void savePendingRecording({ token: cleanToken, videoBlob, transcriptText, updatedAt: Date.now(), recordingId });

    // 3. Upload to backend → storage + evaluation
    await submitRecording();
  }, [submitRecording, cleanToken]);

  const handleRoomError = useCallback(() => {
    setState((prev) =>
      prev.kind === "connecting" || prev.kind === "connected"
        ? { kind: "error", message: "Connection to the interview room was lost. Please try again." }
        : prev
    );
  }, []);

  // ── Render ─────────────────────────────────────────────────────────────────

  if (state.kind === "loading") {
    return (
      <div className="web-call-room">
        <div className="web-call-root call-shell" style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ textAlign: "center", color: "#94a3b8" }}>
            <RefreshCw className="spin" style={{ marginBottom: 12, color: "#22d3ee" }} size={40} />
            <p>Preparing your interview…</p>
          </div>
        </div>
      </div>
    );
  }

  if (state.kind === "error") {
    return (
      <div className="web-call-room">
        <div className="web-call-root call-shell" style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ textAlign: "center", color: "#f87171", maxWidth: 400 }}>
            <AlertCircle size={48} style={{ marginBottom: 12 }} />
            <h2 style={{ fontSize: "1.2rem", marginBottom: 8 }}>Unable to Join</h2>
            <p style={{ color: "#94a3b8", fontSize: "0.9rem" }}>{state.message}</p>
            {state.retryable && (
              <button
                type="button"
                onClick={loadSession}
                style={{ marginTop: 16, padding: "10px 20px", borderRadius: 10, background: "#22d3ee", color: "#0b0f19", fontWeight: 600, border: 0, cursor: "pointer" }}
              >
                Try again
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (state.kind === "upload_failed") {
    return (
      <div className="web-call-room">
        <div className="web-call-root call-shell" style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div role="alert" style={{ textAlign: "center", maxWidth: 420, padding: "0 16px" }}>
            <AlertCircle size={48} style={{ marginBottom: 12, color: "#f87171" }} />
            <h2 style={{ fontSize: "1.2rem", marginBottom: 8 }}>We couldn't save your interview</h2>
            <p style={{ color: "#94a3b8", fontSize: "0.9rem" }}>{state.message}</p>
            {state.retryable ? (
              <>
                <p style={{ color: "#94a3b8", fontSize: "0.8rem", marginTop: 8 }}>
                  Your recording is still on this device. Keep this window open and try again — you do not need to redo the interview.
                </p>
                <button
                  type="button"
                  onClick={() => { void submitRecording(); }}
                  style={{ marginTop: 16, padding: "10px 20px", borderRadius: 10, background: "#22d3ee", color: "#0b0f19", fontWeight: 600, border: 0, cursor: "pointer" }}
                >
                  Try again
                </button>
              </>
            ) : (
              <p style={{ color: "#94a3b8", fontSize: "0.8rem", marginTop: 8 }}>
                This submission can't be accepted. Please contact your recruiter.
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (state.kind === "capture_failed") {
    return (
      <div className="web-call-room">
        <div className="web-call-root call-shell" style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div role="alert" style={{ textAlign: "center", maxWidth: 420, padding: "0 16px" }}>
            <AlertCircle size={48} style={{ marginBottom: 12, color: "#f87171" }} />
            <h2 style={{ fontSize: "1.2rem", marginBottom: 8 }}>We couldn't capture your interview</h2>
            <p style={{ color: "#94a3b8", fontSize: "0.9rem" }}>
              A technical problem stopped your recording, so nothing was submitted. Your interview has not been completed or scored.
            </p>
            <p style={{ color: "#94a3b8", fontSize: "0.8rem", marginTop: 8 }}>
              Check that your camera and microphone are working, then rejoin to record the interview again.
            </p>
            <button
              type="button"
              onClick={loadSession}
              style={{ marginTop: 16, padding: "10px 20px", borderRadius: 10, background: "#22d3ee", color: "#0b0f19", fontWeight: 600, border: 0, cursor: "pointer" }}
            >
              Rejoin interview
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (state.kind === "paused") {
    return (
      <div className="web-call-room">
        <div className="web-call-root call-shell" style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div role="alert" style={{ textAlign: "center", maxWidth: 420, padding: "0 16px" }}>
            <AlertCircle size={48} style={{ marginBottom: 12, color: "#fbbf24" }} />
            <h2 style={{ fontSize: "1.2rem", marginBottom: 8 }}>Upload paused</h2>
            <p style={{ color: "#94a3b8", fontSize: "0.9rem" }}>{state.message}</p>
            <p style={{ color: "#94a3b8", fontSize: "0.8rem", marginTop: 8 }}>
              Keep this window open: the upload resumes where it stopped when you are back online. A copy of your recording is also kept on this device while your browser allows it.
            </p>
            <button
              type="button"
              onClick={() => { void submitRecording(); }}
              style={{ marginTop: 16, padding: "10px 20px", borderRadius: 10, background: "#22d3ee", color: "#0b0f19", fontWeight: 600, border: 0, cursor: "pointer" }}
            >
              Resume now
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (state.kind === "lobby") {
    return <AiVideoLobby session={state.session} onStart={handleStart} />;
  }

  if (state.kind === "uploading") {
    return (
      <div className="web-call-room">
        <div className="web-call-root call-shell" style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ textAlign: "center", color: "#94a3b8", maxWidth: 400 }}>
            <RefreshCw className="spin" style={{ marginBottom: 12, color: "#22d3ee" }} size={40} />
            <h2 style={{ color: "#fff", fontSize: "1.2rem", marginBottom: 8 }}>Saving Interview</h2>
            {state.total && state.total > 1 && (
              <p style={{ fontSize: "0.85rem", marginTop: 4 }}>Chunk {Math.min((state.done ?? 0) + 1, state.total)} of {state.total} ({state.percent ?? 0}%) — resumes where it stopped if interrupted.</p>
            )}
            {state.total && state.total > 1 && (
              <div style={{ height: 8, borderRadius: 4, background: "#1e293b", marginTop: 12, overflow: "hidden" }}>
                <div style={{ width: (state.percent ?? 0) + "%", height: "100%", background: "#22d3ee", transition: "width 0.3s" }} />
              </div>
            )}
            <p style={{ fontSize: "0.9rem" }}>Uploading your interview…</p>
            <p style={{ fontSize: "0.8rem", marginTop: 8 }}>Please keep this window open.</p>
          </div>
        </div>
      </div>
    );
  }

  if (state.kind === "completed") {
    return (
      <AiVideoInterviewComplete
        candidateName={state.candidateName}
        jobTitle={state.jobTitle}
        result={state.result}
      />
    );
  }

  // connecting | connected — LiveKit room active
  if (state.kind === "connecting" || state.kind === "connected") {
    return (
      <div className="web-call-room">
        <LiveKitRoom
          token={state.liveKitToken}
          serverUrl={state.wsUrl}
          connect={true}
          video={false}
          audio={true}
          onConnected={handleConnected}
          onDisconnected={handleDisconnected}
          onError={handleRoomError}
          data-lk-theme="default"
          style={{ height: "100%", width: "100%" }}
        >
          <AiVideoLiveRoom
            session={state.session}
            localStream={localStreamRef.current}
            connecting={state.kind === "connecting"}
            opfsKey={cleanToken}
            interviewToken={cleanToken}
            onRegisterRecorder={(ctrl) => {
              recordingControllerRef.current = ctrl;
            }}
          />
          <RoomAudioRenderer />
        </LiveKitRoom>
      </div>
    );
  }

  return null;
}
