import { useEffect, useRef } from "react";
import { useConnectionState, useRoomContext } from "@livekit/components-react";
import { VoiceAssistantControlBar } from "@livekit/components-react/prefabs";
import "@livekit/components-styles";
import { Bot, Camera, MonitorOff, MonitorUp, Radio } from "lucide-react";
import type { AiVideoSessionInfo } from "@/lib/aiVideoInterviewApi";
import { postAiVideoTranscript } from "@/lib/aiVideoInterviewApi";
import { useInterviewCompositorRecorder, type RecordingResult } from "./useInterviewCompositorRecorder";
import { useAiVideoCaptions } from "./useAiVideoCaptions";
import { AiVideoCaptionsOverlay } from "./AiVideoCaptionsOverlay";
import { useBotAudioVisualizer } from "./useBotAudioVisualizer";
import { useAgentVisualState } from "./useAgentVisualState";
import { SiriVoiceOrb } from "./SiriVoiceOrb";
import { useAnalysisControl } from "./useAnalysisControl";
import { useScreenCapture } from "./useScreenCapture";
import { useScreenShare } from "./useScreenShare";
import type { AgentVisualState } from "./aiVideoVisualState.types";

type AiVideoLiveRoomProps = {
  session: AiVideoSessionInfo;
  localStream: MediaStream | null;
  connecting?: boolean;
  /** Admission token used as the OPFS staging key for the recording. */
  opfsKey?: string | null;
  interviewToken?: string | null;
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
  interviewToken = null,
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

  // Screen sharing (isolated; does not touch webcam/mic/recording).
  const {
    startScreenShare,
    stopScreenShare,
    isScreenSharing,
    screenShareStatus,
    screenVideoRef,
    screenVideoElementRef,
    screenShareError,
  } = useScreenShare();
  const access = isConnected && isScreenSharing ? interviewToken : null;
  const { control, connectionError } = useAnalysisControl(access);
  const announced = useRef({ id: '', ready: false, view: '', request: 0 });
  useEffect(() => {
    const previous = announced.current;
    const id = control?.id || '';
    const ready = !!control?.questionReady;
    const view = control?.view || '';
    const request = control?.describeRequest || 0;
    announced.current = { id, ready, view, request };
    if (!isConnected) return;
    let text = '';
    if (id && previous.id !== id) {
      text = 'Screen sharing started. Call start_screen_analysis now.';
    } else if (!id && previous.id) {
      text = 'My screen analysis session has ended. Please stop analysis now.';
    } else if (id && request && request !== previous.request) {
      text = 'Screen update: the candidate asked about screen visibility. Call get_screen_question now. Answer from the latest observation even on wait. Do not ask a coding question.';
    } else if (id && ((view && view !== previous.view) || (ready && !previous.ready))) {
      // Window changes matter even when a previous question is still waiting.
      text = `Screen update: ${view || 'follow-up ready'}. Call get_screen_question now. Use the latest snapshot. Do not read this status aloud.`;
    }
    if (text) {
      void room.localParticipant.sendText(text, { topic: 'lk.chat' }).catch(() => {
        console.warn('Could not send practical task status to the interview assistant.');
      });
    }
  }, [control?.id, control?.questionReady, control?.view, control?.describeRequest, isConnected, room]);
  const message = useScreenCapture(screenVideoElementRef, access, control);

  // Attach local camera stream to the self-view element.
  // Re-run when layout changes so the remounted video element gets the stream.
  useEffect(() => {
    const el = videoRef.current;
    if (el && localStream) {
      if (el.srcObject !== localStream) {
        el.srcObject = localStream;
      }
      void el.play?.().catch(() => {});
    }
  }, [localStream, isScreenSharing]);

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
    // Phase 2C: active screen-share video (drawn as primary when ready).
    screenShareVideoRef: screenVideoElementRef,
  });

  // Live bot captions from the agent's transcription stream
  const { liveAiText, lastAiText } = useAiVideoCaptions(room, {
    onFinalCandidateUtterance: (payload) => {
      if (!interviewToken) return;
      // Fire-and-forget: transcript reporting must never break captions/interview.
      void postAiVideoTranscript(interviewToken, {
        text: payload.text,
        segmentId: payload.segmentId,
        timestamp: payload.timestamp,
        source: 'livekit_transcription',
      }).catch(() => {
        // best-effort only
      });
    },
  });

  useEffect(() => {
    if (onRegisterRecorder) {
      onRegisterRecorder({ stop: stopRecording });
    }
  }, [onRegisterRecorder, stopRecording]);

  const isSpeaking = agentVisual.visualState === "speaking";
  const isDisconnected = agentVisual.visualState === "disconnected";
  const isScreenShareStarting = screenShareStatus === "starting";
  const showScreenShareControls = isConnected;

  const handleScreenShareClick = () => {
    if (isScreenSharing) {
      void stopScreenShare();
    } else {
      void startScreenShare();
    }
  };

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
            <b></b>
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
        {isScreenSharing ? (
          <div className="ai-video-screen-layout" style={{ display: "flex", width: "100%", height: "100%", minHeight: 0 }}>
            {/* Shared screen (main, ~75%) */}
            <section
              aria-label="Shared screen"
              style={{
                flex: "3 1 0",
                minWidth: 0,
                minHeight: 0,
                position: "relative",
                background: "#050b14",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 8,
              }}
            >
              <video
                ref={screenVideoRef}
                autoPlay
                playsInline
                muted
                data-testid="screen-share-video"
                style={{
                  width: "100%",
                  height: "100%",
                  display: "block",
                  objectFit: "contain",
                  background: "#050b14",
                  borderRadius: 8,
                }}
              />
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
                Shared Screen
              </div>
            </section>

            {/* Candidate webcam (secondary, ~25%) */}
            <section
              aria-label="Candidate camera"
              style={{
                flex: "1 1 240px",
                minWidth: 0,
                minHeight: 0,
                position: "relative",
                background: "#0a1628",
                borderLeft: "1px solid #ffffff12",
              }}
            >
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                data-testid="candidate-camera-video"
                style={{
                  width: "100%",
                  height: "100%",
                  display: "block",
                  objectFit: "cover",
                  transform: "scaleX(-1)", // mirror
                  background: "#0a1628",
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
                  <Camera size={32} />
                  <span style={{ fontSize: "0.8rem" }}>Camera unavailable</span>
                </div>
              )}
              <div
                style={{
                  position: "absolute",
                  top: 12,
                  left: 12,
                  background: "rgba(0,0,0,0.6)",
                  backdropFilter: "blur(6px)",
                  color: "#e2e8f0",
                  fontSize: "0.72rem",
                  padding: "5px 10px",
                  borderRadius: 20,
                  border: "1px solid #ffffff18",
                  zIndex: 2,
                }}
              >
                {session.candidateName} (You)
              </div>
            </section>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              data-testid="candidate-camera-video"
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
          </>
        )}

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
      <div style={{ padding: "18px 28px 24px", borderTop: "1px solid #ffffff10", display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
        {interviewToken && showScreenShareControls && (
          <div id="screen-analysis-notice" role="status" style={{ color: "#e2e8f0", fontSize: 13, textAlign: "center" }}>
            {isScreenSharing
              ? connectionError || message
              : "Sharing starts AI analysis of screenshots. Observations and questions are saved. Stop sharing to stop capture."}
          </div>
        )}
        {screenShareError && (
          <div role="alert" style={{ color: "#fca5a5", fontSize: "0.8rem", textAlign: "center", maxWidth: 520 }}>
            {screenShareError}
          </div>
        )}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12, flexWrap: "wrap" }}>
          {showScreenShareControls && (
            <button
              type="button"
              onClick={handleScreenShareClick}
              disabled={isScreenShareStarting}
              aria-describedby={interviewToken ? "screen-analysis-notice" : undefined}
              aria-pressed={isScreenSharing}
              aria-label={isScreenSharing ? "Stop sharing screen" : "Share your screen"}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "10px 16px",
                borderRadius: 10,
                border: "1px solid " + (isScreenSharing ? "rgba(248,113,113,0.45)" : "rgba(148,163,184,0.28)"),
                background: isScreenSharing ? "rgba(239,68,68,0.14)" : "rgba(15,23,42,0.55)",
                color: isScreenSharing ? "#fca5a5" : "#e2e8f0",
                fontSize: "0.86rem",
                fontWeight: 600,
                cursor: isScreenShareStarting ? "not-allowed" : "pointer",
                opacity: isScreenShareStarting ? 0.7 : 1,
              }}
            >
              {isScreenSharing ? <MonitorOff size={16} /> : <MonitorUp size={16} />}
              <span>{isScreenShareStarting ? "Starting share..." : isScreenSharing ? "Stop Sharing" : "Share Screen"}</span>
            </button>
          )}
          <div className="livekit-controls">
            <VoiceAssistantControlBar controls={{ microphone: true, leave: true }} />
          </div>
        </div>
      </div>

      <style>{`
        @media (max-width: 900px) {
          .ai-video-screen-layout {
            flex-direction: column !important;
          }
          .ai-video-screen-layout > section {
            flex: 1 1 50% !important;
            min-height: 180px;
            border-left: none !important;
          }
          .ai-video-screen-layout > section + section {
            border-top: 1px solid #ffffff12;
          }
        }
      `}</style>
    </main>
  );
}

