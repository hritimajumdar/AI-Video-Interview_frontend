import { useEffect, useRef } from "react";
import { useConnectionState, useRoomContext } from "@livekit/components-react";
import { VoiceAssistantControlBar } from "@livekit/components-react/prefabs";
import "@livekit/components-styles";
import { Bot, Camera, Radio } from "lucide-react";
import type { AiVideoSessionInfo } from "@/lib/aiVideoInterviewApi";
import { useInterviewCompositorRecorder, type RecordingResult } from "./useInterviewCompositorRecorder";
import { useAiVideoCaptions } from "./useAiVideoCaptions";
import { AiVideoCaptionsOverlay } from "./AiVideoCaptionsOverlay";
import { useBotAudioVisualizer } from "./useBotAudioVisualizer";
import { useAgentVisualState } from "./useAgentVisualState";
import { SiriVoiceOrb } from "./SiriVoiceOrb";
import type { AgentVisualState } from "./aiVideoVisualState.types";

type AiVideoLiveRoomProps = {
  session: AiVideoSessionInfo;
  localStream: MediaStream | null;
  connecting?: boolean;
  /** Admission token used as the OPFS staging key for the recording. */
  opfsKey?: string | null;
  onRegisterRecorder?: (controller: { stop: () => Promise<RecordingResult> }) => void;
};

function formatAgentStateLabel(state: AgentVisualState, reason: string): string {
  if (state === "connecting") {
    return reason.includes("reconnecting") ? "Reconnecting" : "Connecting";
  }
  switch (state) {
    case "listening":
      return "Listening";
    case "thinking":
      return "Thinking";
    case "speaking":
      return "Speaking";
    case "disconnected":
      return "Disconnected";
    default:
      return "Connecting";
  }
}

/**
 * In-room UI for the AI Video Interview.
 * Layout: candidate full view + AI interviewer PiP (bottom-right).
 * The PiP renders a Siri-style audio-reactive orb driven by the agent's real
 * LiveKit audio (Phase 1) and lifecycle state (Phase 3).
 * Audio is handled by <RoomAudioRenderer> in the parent (Pratiksha speaks via LiveKit).
 * Video is captured via a studio-grade 1280x720 canvas compositor combining the
 * bot visual, candidate's live camera, and mixed audio from both participants.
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
  const videoRef = useRef<HTMLVideoElement>(null);
  const orbCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const room = useRoomContext();

  // Phase 1: real-time bot audio analysis (agent remote track only).
  const botAudio = useBotAudioVisualizer();

  // Phase 3: lifecycle visual state (connecting/listening/thinking/speaking/disconnected).
  const agentVisual = useAgentVisualState({ audio: botAudio });
  const stateLabel = formatAgentStateLabel(agentVisual.visualState, agentVisual.transitionReason);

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
    // Phase 5 will draw this canvas into the compositor; ref is stable.
    botOrbCanvasRef: orbCanvasRef,
  });

  // Live bot captions from the agent's transcription stream
  const { liveAiText, lastAiText } = useAiVideoCaptions(room);

  useEffect(() => {
    if (onRegisterRecorder) {
      onRegisterRecorder({ stop: stopRecording });
    }
  }, [onRegisterRecorder, stopRecording]);

  const isSpeaking = agentVisual.visualState === "speaking";
  const isDisconnected = agentVisual.visualState === "disconnected";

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
            <Radio size={15} />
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

        {/* AI interviewer PiP (bottom-right) - Siri orb */}
        <aside
          aria-label="AI interviewer"
          style={{
            position: "absolute",
            right: 20,
            bottom: 20,
            width: "clamp(80px, 10vw, 120px)",
            aspectRatio: "1 / 1",
            borderRadius: "50%",
            overflow: "hidden",
            background: "radial-gradient(70% 70% at 35% 30%, #142a52 0%, #0a162d 100%)",
            border: "2px solid #ffffff24",
            boxShadow: isSpeaking
              ? "0 0 0 3px #00c9a733, 0 0 28px rgba(77,232,255,0.28), 0 10px 28px rgba(0,0,0,0.35)"
              : isDisconnected
                ? "0 10px 28px rgba(0,0,0,0.35)"
                : "0 0 0 2px #00c9a718, 0 10px 28px rgba(0,0,0,0.35)",
            zIndex: 3,
            transition: "box-shadow 240ms ease, opacity 240ms ease",
            opacity: isDisconnected ? 0.72 : 1,
          }}
        >
          <SiriVoiceOrb
            canvasRef={orbCanvasRef}
            metricsRef={botAudio.metricsRef}
            getSnapshot={botAudio.getSnapshot}
            visualState={agentVisual.visualState}
            ariaLabel={`AI interviewer orb: ${stateLabel}`}
            style={{ width: "100%", height: "100%" }}
          />

          {/* Subtle ring overlay so the circular PiP keeps its depth */}
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              inset: 0,
              borderRadius: "50%",
              boxShadow: isSpeaking
                ? "inset 0 0 0 2px rgba(77,232,255,0.35)"
                : "inset 0 0 0 2px #ffffff14",
              pointerEvents: "none",
            }}
          />

          {/* Name + state label overlay */}
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              padding: "18px 6px 8px",
              background: "linear-gradient(180deg, rgba(10,22,40,0) 0%, rgba(10,22,40,0.82) 100%)",
              textAlign: "center",
              pointerEvents: "none",
            }}
          >
            <p
              style={{
                color: "#fff",
                fontWeight: 700,
                fontSize: "0.62rem",
                margin: 0,
                lineHeight: 1.2,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                letterSpacing: "0.01em",
              }}
            >
              Pratiksha
            </p>
            <p
              style={{
                color: isSpeaking ? "#7ee8d4" : "#d7e3f3",
                fontSize: "0.52rem",
                margin: "2px 0 0",
                lineHeight: 1.2,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                transition: "color 180ms ease",
              }}
              aria-live="polite"
            >
              {stateLabel}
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
