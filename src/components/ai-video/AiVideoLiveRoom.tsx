import { useEffect, useRef } from "react";
import { useConnectionState, useRoomContext } from "@livekit/components-react";
import { VoiceAssistantControlBar } from "@livekit/components-react/prefabs";
import "@livekit/components-styles";
import { Bot, Camera, RefreshCw, ShieldCheck, Radio } from "lucide-react";
import type { AiVideoSessionInfo } from "@/lib/aiVideoInterviewApi";
import { resolveInterviewCompany } from "@/lib/aiVideoInterviewApi";
import { useInterviewCompositorRecorder, type RecordingResult } from "./useInterviewCompositorRecorder";
import { useAiVideoCaptions } from "./useAiVideoCaptions";
import { AiVideoCaptionsOverlay } from "./AiVideoCaptionsOverlay";

type AiVideoLiveRoomProps = {
  session: AiVideoSessionInfo;
  localStream: MediaStream | null;
  connecting?: boolean;
  /** Admission token used as the OPFS staging key for the recording. */
  opfsKey?: string | null;
  onRegisterRecorder?: (controller: { stop: () => Promise<RecordingResult> }) => void;
};

/**
 * In-room UI for the AI Video Interview.
 * Layout: AI interviewer orb (left/top) + candidate camera self-view (right/bottom).
 * Audio is handled by <RoomAudioRenderer> in the parent (Pratiksha speaks via LiveKit).
 * Video is captured via a studio-grade 1280x720 canvas compositor combining Pratiksha's
 * reactive avatar orb, candidate's live camera, and mixed audio from both participants.
 */
export function AiVideoLiveRoom({
  session,
  localStream,
  connecting = false,
  opfsKey = null,
  onRegisterRecorder,
}: AiVideoLiveRoomProps) {
  const connectionState = useConnectionState();
  const isConnected = !connecting && connectionState === "connected";
  // Tenant + hiring-client names for the bot tile. Resolved from the session
  // payload (GET /session); the client shows only when it differs from the
  // tenant, and nothing renders when the tenant is unknown.
  const { tenant: tenantName, client: hiringClientName } = resolveInterviewCompany(session);
  const videoRef = useRef<HTMLVideoElement>(null);
  const room = useRoomContext();

  // Attach local camera stream to the self-view element
  useEffect(() => {
    if (videoRef.current && localStream) {
      videoRef.current.srcObject = localStream;
    }
  }, [localStream]);

  // Dual-participant composite recorder (both participants visible + mixed audio)
  const { isRecording, stopRecording } = useInterviewCompositorRecorder({
    session,
    localStream,
    candidateVideoRef: videoRef,
    room,
    isConnected,
    opfsKey,
  });

  // Live bot captions from the agent's transcription stream
  const { liveAiText, lastAiText } = useAiVideoCaptions(room);

  useEffect(() => {
    if (onRegisterRecorder) {
      onRegisterRecorder({ stop: stopRecording });
    }
  }, [onRegisterRecorder, stopRecording]);

  return (
    <main className="web-call-root call-shell" style={{ display: "grid", gridTemplateRows: "auto 1fr auto", background: "#0f1f3d", position: "relative" }}>
      {/* Header */}
      <header className="call-header" style={{ padding: "20px 28px", borderBottom: "1px solid #ffffff12", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div className="brand">
          <span className="brand-mark"><Bot size={16} /></span>
          <span>HireBot</span>
          <small>AI Video Interview</small>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          {isRecording && (
            <div style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              background: "rgba(239, 68, 68, 0.15)",
              border: "1px solid rgba(239, 68, 68, 0.35)",
              color: "#f87171",
              fontSize: "0.78rem",
              fontWeight: 600,
              padding: "4px 12px",
              borderRadius: 20,
            }}>
              <Radio size={14} className="animate-pulse" />
              <span>Full Screen & Mixed Audio Recording</span>
            </div>
          )}
          <div className="connection" aria-live="polite">
            <ShieldCheck size={15} />
            <span>{isConnected ? "Connected" : "Connecting"}</span>
            <b>•</b>
            <span>{isConnected ? "Live" : "Securing"}</span>
          </div>
        </div>
      </header>

      {/* Main area: candidate full view + bot PiP */}
      <div
        style={{
          position: "relative",
          minHeight: 0,
          overflow: "hidden",
          background: "#0a1628",
        }}
      >
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          style={{
            width: "100%",
            height: "100%",
            display: "block",
            objectFit: "cover",
            transform: "scaleX(-1)", // mirror
          }}
        />
        {!localStream && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              color: "#475569",
              background: "#0a1628",
            }}
          >
            <Camera size={40} />
            <span style={{ fontSize: "0.85rem" }}>Camera unavailable</span>
          </div>
        )}

        {/* Candidate name tag */}
        <div
          style={{
            position: "absolute",
            top: 16,
            left: 16,
            background: "rgba(0,0,0,0.6)",
            backdropFilter: "blur(6px)",
            color: "#e2e8f0",
            fontSize: "0.75rem",
            padding: "6px 12px",
            borderRadius: 20,
            border: "1px solid #ffffff18",
            zIndex: 2,
          }}
        >
          {session.candidateName} (You)
        </div>

        {/* AI interviewer PiP (bottom-right) */}
        <aside
          aria-label="AI interviewer"
          style={{
            position: "absolute",
            right: 20,
            bottom: 20,
            width: "clamp(96px, 12vw, 132px)",
            aspectRatio: "1 / 1",
            borderRadius: "50%",
            overflow: "hidden",
            background: "linear-gradient(180deg, #13284a 0%, #0f1f3d 100%)",
            border: "2px solid #ffffff24",
            boxShadow: isConnected ? "0 0 0 3px #00c9a722, 0 10px 28px rgba(0,0,0,0.35)" : "0 10px 28px rgba(0,0,0,0.35)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            textAlign: "center",
            padding: 10,
            zIndex: 3,
          }}
        >
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: "50%",
              display: "grid",
              placeItems: "center",
              background: isConnected ? "radial-gradient(circle, #0e3a5e 0%, #16305a 100%)" : "#16305a",
              border: "3px solid #ffffff12",
              boxShadow: isConnected ? "0 0 18px #00c9a740" : "none",
              transition: "box-shadow 0.3s ease",
              color: "#00c9a7",
              flexShrink: 0,
            }}
          >
            {isConnected ? (
              <Bot size={24} strokeWidth={1.5} color="#00c9a7" />
            ) : (
              <RefreshCw className="spin" size={20} strokeWidth={1.5} color="#4a90a4" />
            )}
          </div>
          <div style={{ minWidth: 0, width: "100%" }}>
            <p
              style={{
                color: "#fff",
                fontWeight: 700,
                fontSize: "0.72rem",
                margin: 0,
                lineHeight: 1.2,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {isConnected ? "Pratiksha" : "Connecting…"}
            </p>
            <p
              style={{
                color: "#94a3b8",
                fontSize: "0.6rem",
                margin: "2px 0 0",
                lineHeight: 1.2,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {isConnected ? "AI Interviewer" : "Setting up room"}
            </p>
          </div>
        </aside>

        {/* Live bot captions (hidden until the first transcription arrives) */}
        <AiVideoCaptionsOverlay caption={liveAiText || lastAiText} streaming={Boolean(liveAiText)} />
      </div>

      {/* Controls */}
      <div style={{ padding: "18px 28px 24px", borderTop: "1px solid #ffffff10", display: "flex", justifyContent: "center" }}>
        <div className="livekit-controls">
          <VoiceAssistantControlBar controls={{ microphone: true, leave: true }} />
        </div>
      </div>
    </main>
  );
}
