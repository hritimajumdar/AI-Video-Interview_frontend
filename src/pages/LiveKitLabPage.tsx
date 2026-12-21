import { useCallback, useMemo, useState } from "react";
import { LiveKitRoom, RoomAudioRenderer, useConnectionState, useLocalParticipant, useRoomContext } from "@livekit/components-react";
import "@livekit/components-styles";
import { AlertCircle, Camera, CameraOff, MonitorOff, MonitorUp, Radio } from "lucide-react";
import {
  createLiveKitLabSession,
  endLiveKitLabSession,
  type CreateLiveKitLabSessionResponse,
} from "@/lib/livekitLabApi";
import { useScreenShare } from "@/components/ai-video/useScreenShare";
import "@/components/web-call/styles.css";

type UiState =
  | { kind: "idle" }
  | { kind: "creating" }
  | { kind: "ready"; data: CreateLiveKitLabSessionResponse }
  | { kind: "error"; message: string };

function LabRoomInner({
  session,
  onLeave,
}: {
  session: CreateLiveKitLabSessionResponse;
  onLeave: () => void;
}) {
  const room = useRoomContext();
  const connectionState = useConnectionState();
  const { localParticipant, isCameraEnabled } = useLocalParticipant();
  const [cameraError, setCameraError] = useState<string | null>(null);
  const {
    startScreenShare,
    stopScreenShare,
    isScreenSharing,
    screenShareStatus,
    screenVideoRef,
    screenShareError,
  } = useScreenShare();

  const isConnected = connectionState === "connected";
  const isStarting = screenShareStatus === "starting";

  const handleShareClick = async () => {
    if (isScreenSharing) {
      await stopScreenShare();
    } else {
      await startScreenShare();
    }
  };

  const handleCameraClick = async () => {
    setCameraError(null);
    try {
      await localParticipant.setCameraEnabled(!isCameraEnabled);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : "Camera toggle failed.");
    }
  };

  const handleLeave = async () => {
    try {
      await stopScreenShare();
    } catch {
      // best effort
    }
    // Mark the lab session ended so the observer runner can exit gracefully.
    // Best-effort: leaving the room should still work even if this call fails.
    if (session.sessionControlKey) {
      try {
        await endLiveKitLabSession(session.sessionId, session.sessionControlKey);
      } catch {
        // ignore; observer will remain until session is ended by controller
      }
    }
    try {
      room.disconnect();
    } catch {
      // ignore
    }
    onLeave();
  };

  return (
    <main className="web-call-root call-shell" style={{ display: "grid", gridTemplateRows: "auto 1fr auto", background: "#0f1f3d" }}>
      <header className="call-header" style={{ padding: "20px 28px", borderBottom: "1px solid #ffffff12", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
        <div>
          <div style={{ color: "#e2e8f0", fontWeight: 700 }}>Independent LiveKit Lab (Screen Share Test)</div>
          <div style={{ color: "#94a3b8", fontSize: 12, marginTop: 4 }}>
            Session: <code>{session.sessionId}</code> · Room: <code>{session.roomName}</code> · Identity: <code>{session.candidate.identity}</code>
          </div>
        </div>
        <div className="connection" aria-live="polite" style={{ display: "flex", alignItems: "center", gap: 8, color: "#cbd5e1" }}>
          <Radio size={15} />
          <span>{isConnected ? "Connected" : "Connecting"}</span>
        </div>
      </header>

      <div style={{ minHeight: 0, padding: 20, display: "grid", gap: 16, alignContent: "start" }}>
        <div style={{ background: "#0b1730", border: "1px solid #ffffff14", borderRadius: 12, padding: 16, color: "#cbd5e1" }}>
          <p style={{ margin: 0, lineHeight: 1.5 }}>
            This mode connects to an independent LiveKit room (no VoiceKit). Use <strong>Share Screen</strong> to publish a screen-share track.
            The Python Screen Intelligence observer should join the same room and receive only screen-share frames.
          </p>
        </div>

        <div style={{ background: "#050b14", border: "1px solid #ffffff14", borderRadius: 12, minHeight: 360, position: "relative", overflow: "hidden" }}>
          <video
            ref={screenVideoRef}
            autoPlay
            playsInline
            muted
            data-testid="lab-screen-share-video"
            style={{ width: "100%", height: "100%", minHeight: 360, objectFit: "contain", background: "#050b14", display: "block" }}
          />
          {!isScreenSharing && (
            <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "#94a3b8", textAlign: "center", padding: 24 }}>
              <div>
                <MonitorUp size={36} style={{ marginBottom: 10 }} />
                <div>No screen share active.</div>
                <div style={{ fontSize: 12, marginTop: 6 }}>Click "Share Screen" and pick a window/screen.</div>
              </div>
            </div>
          )}
          <div style={{ position: "absolute", top: 12, left: 12, background: "rgba(0,0,0,0.6)", color: "#e2e8f0", fontSize: 12, padding: "6px 10px", borderRadius: 999, border: "1px solid #ffffff18" }}>
            Screen share: {screenShareStatus}
          </div>
        </div>

        {screenShareError && (
          <div role="alert" style={{ color: "#fca5a5", background: "#7f1d1d33", border: "1px solid #f8717144", padding: 12, borderRadius: 8 }}>
            {screenShareError}
          </div>
        )}
        {cameraError && (
          <div role="alert" style={{ color: "#fca5a5", background: "#7f1d1d33", border: "1px solid #f8717144", padding: 12, borderRadius: 8 }}>
            {cameraError}
          </div>
        )}
      </div>

      <div style={{ padding: "18px 28px 24px", borderTop: "1px solid #ffffff10", display: "flex", alignItems: "center", justifyContent: "center", gap: 12, flexWrap: "wrap" }}>
        <button
          type="button"
          onClick={() => void handleCameraClick()}
          disabled={!isConnected}
          aria-pressed={isCameraEnabled}
          data-testid="lab-camera-toggle"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "10px 16px",
            borderRadius: 10,
            border: "1px solid " + (isCameraEnabled ? "rgba(74,222,128,0.45)" : "rgba(148,163,184,0.28)"),
            background: isCameraEnabled ? "rgba(34,197,94,0.14)" : "rgba(15,23,42,0.55)",
            color: isCameraEnabled ? "#86efac" : "#e2e8f0",
            fontWeight: 600,
            cursor: !isConnected ? "not-allowed" : "pointer",
            opacity: !isConnected ? 0.7 : 1,
          }}
        >
          {isCameraEnabled ? <Camera size={16} /> : <CameraOff size={16} />}
          <span>{isCameraEnabled ? "Camera On" : "Enable Camera"}</span>
        </button>
        <button
          type="button"
          onClick={() => void handleShareClick()}
          disabled={!isConnected || isStarting}
          aria-pressed={isScreenSharing}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "10px 16px",
            borderRadius: 10,
            border: "1px solid " + (isScreenSharing ? "rgba(248,113,113,0.45)" : "rgba(148,163,184,0.28)"),
            background: isScreenSharing ? "rgba(239,68,68,0.14)" : "rgba(15,23,42,0.55)",
            color: isScreenSharing ? "#fca5a5" : "#e2e8f0",
            fontWeight: 600,
            cursor: !isConnected || isStarting ? "not-allowed" : "pointer",
            opacity: !isConnected || isStarting ? 0.7 : 1,
          }}
        >
          {isScreenSharing ? <MonitorOff size={16} /> : <MonitorUp size={16} />}
          <span>{isStarting ? "Starting share..." : isScreenSharing ? "Stop Sharing" : "Share Screen"}</span>
        </button>
        <button
          type="button"
          onClick={() => void handleLeave()}
          style={{ padding: "10px 16px", borderRadius: 10, border: "1px solid #ffffff22", background: "#1f2937", color: "#fff", fontWeight: 600, cursor: "pointer" }}
        >
          Leave Lab Room
        </button>
      </div>
    </main>
  );
}

export default function LiveKitLabPage() {
  const [state, setState] = useState<UiState>({ kind: "idle" });
  const [candidateName, setCandidateName] = useState("Lab Candidate");
  const [jobTitle, setJobTitle] = useState("Screen Share Test");
  const [connect, setConnect] = useState(false);

  const createSession = useCallback(async () => {
    setState({ kind: "creating" });
    try {
      const data = await createLiveKitLabSession({ candidateName, jobTitle });
      setState({ kind: "ready", data });
      setConnect(true);
    } catch (err) {
      setState({ kind: "error", message: err instanceof Error ? err.message : "Failed to create lab session." });
    }
  }, [candidateName, jobTitle]);

  const leave = useCallback(() => {
    setConnect(false);
    setState({ kind: "idle" });
  }, []);

  const readyData = state.kind === "ready" ? state.data : null;
  const roomKey = useMemo(() => (readyData ? `${readyData.sessionId}:${readyData.candidate.identity}` : "none"), [readyData]);

  return (
    <div className="web-call-room">
      {state.kind !== "ready" && (
        <div style={{ maxWidth: 860, margin: "40px auto", padding: 24, fontFamily: "Inter, Arial, sans-serif" }}>
          <h1 style={{ marginBottom: 8 }}>Independent LiveKit Lab</h1>
          <p style={{ color: "#475569", marginTop: 0 }}>
            Creates an independent LiveKit room for screen-share testing. This does <strong>not</strong> use VoiceKit and does not start the AI interview flow.
          </p>
          <div style={{ display: "grid", gap: 12, background: "#fff", padding: 20, borderRadius: 12, border: "1px solid #e2e8f0" }}>
            <label>Candidate name<input value={candidateName} onChange={(e) => setCandidateName(e.target.value)} style={{ display: "block", width: "100%", padding: 10, marginTop: 4 }} /></label>
            <label>Test label<input value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} style={{ display: "block", width: "100%", padding: 10, marginTop: 4 }} /></label>
            <button
              onClick={() => void createSession()}
              disabled={state.kind === "creating"}
              style={{ padding: "12px 16px", background: "#1d4ed8", color: "#fff", border: 0, borderRadius: 8, fontWeight: 700, cursor: "pointer" }}
            >
              {state.kind === "creating" ? "Creating lab session..." : "Create independent LiveKit lab session"}
            </button>
            {state.kind === "error" && (
              <div role="alert" style={{ color: "#b91c1c", display: "flex", gap: 8, alignItems: "flex-start" }}>
                <AlertCircle size={18} />
                <span>{state.message}</span>
              </div>
            )}
          </div>
          <p style={{ marginTop: 16, color: "#64748b", fontSize: 13 }}>
            Requires backend LiveKit lab env vars. The observer token is never shown here.
          </p>
        </div>
      )}

      {state.kind === "ready" && readyData && (
        <LiveKitRoom
          key={roomKey}
          token={readyData.candidate.token}
          serverUrl={readyData.candidate.wsUrl}
          connect={connect}
          video={false}
          audio={false}
          data-lk-theme="default"
          style={{ height: "100%", width: "100%" }}
        >
          <LabRoomInner session={readyData} onLeave={leave} />
          <RoomAudioRenderer />
        </LiveKitRoom>
      )}

      {state.kind === "creating" && (
        <div style={{ position: "fixed", inset: 0, display: "none" }} aria-hidden="true" />
      )}
    </div>
  );
}
