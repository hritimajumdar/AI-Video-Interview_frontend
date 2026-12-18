import { useEffect, useRef } from "react";
import {
  useConnectionState,
  useRoomContext,
  useVoiceAssistant,
} from "@livekit/components-react";
import { VoiceAssistantControlBar } from "@livekit/components-react/prefabs";
import "@livekit/components-styles";
import { Bot, Camera, RefreshCw, ShieldCheck, Radio } from "lucide-react";
import type { AiVideoSessionInfo } from "@/lib/aiVideoInterviewApi";
import { resolveInterviewCompany } from "@/lib/aiVideoInterviewApi";
import { useInterviewCompositorRecorder, type RecordingResult } from "./useInterviewCompositorRecorder";
import { useAiVideoCaptions } from "./useAiVideoCaptions";
import { AiVideoCaptionsOverlay } from "./AiVideoCaptionsOverlay";

const TALKING_CLIP_SRC = "/PratikshaTalking.mp4";
const TALKING_CLIP_FRAGMENT_START = 1;
const TALKING_CLIP_FRAGMENT_END = 5;
const LISTENING_CLIP_SRC = "/PratikshaListening.mp4";

type AiVideoLiveRoomProps = {
  session: AiVideoSessionInfo;
  localStream: MediaStream | null;
  connecting?: boolean;
  /** Admission token used as the OPFS staging key for the recording. */
  opfsKey?: string | null;
  onRegisterRecorder?: (controller: { stop: () => Promise<RecordingResult> }) => void;
};

type ClipPlaybackOptions = {
  mode: "boomerang" | "loopRange";
  start?: number;
  end?: number;
};

/**
 * Plays a muted clip either as a full boomerang loop (forward then reverse),
 * or as a forward loop over a specific [start, end] fragment.
 */
function useClipPlayback(
  ref: React.RefObject<HTMLVideoElement>,
  options: ClipPlaybackOptions,
) {
  useEffect(() => {
    const video = ref.current;
    if (!video) return;

    const start = options.start ?? 0;
    const end = options.end;

    let direction: 1 | -1 = 1;
    let rafId = 0;
    let lastTs = 0;

    const stopRaf = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastTs = 0;
    };

    const ensureStart = () => {
      if (!Number.isFinite(video.currentTime) || video.currentTime < start) {
        video.currentTime = start;
      }
      if (end != null && video.currentTime >= end) {
        video.currentTime = start;
      }
    };

    const playForward = () => {
      direction = 1;
      lastTs = 0;
      if (options.mode === "loopRange") ensureStart();
      const p = video.play();
      if (p && typeof (p as Promise<void>).catch === "function") {
        void (p as Promise<void>).catch(() => {});
      }
      if (!rafId) rafId = requestAnimationFrame(tick);
    };

    const beginReverse = () => {
      if (options.mode !== "boomerang") return;
      if (direction === -1) return;
      if (!Number.isFinite(video.duration) || video.duration <= 0) return;

      direction = -1;
      lastTs = 0;
      video.pause();

      const rangeEnd = end ?? video.duration;
      if (video.currentTime >= rangeEnd - 0.02) {
        video.currentTime = Math.max(start, rangeEnd - 0.03);
      }

      if (!rafId) rafId = requestAnimationFrame(tick);
    };

    const tick = (ts: number) => {
      const el = ref.current;
      if (!el) {
        rafId = 0;
        return;
      }

      const rangeEnd = end ?? el.duration;

      if (options.mode === "loopRange") {
        if (Number.isFinite(rangeEnd) && rangeEnd > start) {
          if (el.currentTime < start) {
            el.currentTime = start;
          } else if (el.currentTime >= rangeEnd - 0.02) {
            // Loop the fragment instantly.
            el.currentTime = start;
            if (el.paused) {
              const p = el.play();
              if (p && typeof (p as Promise<void>).catch === "function") {
                void (p as Promise<void>).catch(() => {});
              }
            }
          }
        }
      } else if (direction === 1) {
        // Watch end of forward playback with frame precision for an instant turnaround.
        if (Number.isFinite(rangeEnd) && rangeEnd > start && rangeEnd - el.currentTime <= 0.05) {
          beginReverse();
        }
      } else {
        if (!lastTs) lastTs = ts;
        const dt = Math.min((ts - lastTs) / 1000, 0.08);
        lastTs = ts;

        const nextTime = el.currentTime - dt;
        if (nextTime <= start + 0.02) {
          el.currentTime = start;
          direction = 1;
          lastTs = 0;
          const p = el.play();
          if (p && typeof (p as Promise<void>).catch === "function") {
            void (p as Promise<void>).catch(() => {});
          }
        } else {
          el.currentTime = nextTime;
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    const onEnded = () => {
      if (options.mode === "loopRange") {
        video.currentTime = start;
        playForward();
        return;
      }
      beginReverse();
    };

    const onLoaded = () => {
      if (options.mode === "loopRange") ensureStart();
      if (video.paused) {
        playForward();
      } else if (!rafId) {
        rafId = requestAnimationFrame(tick);
      }
    };

    video.addEventListener("ended", onEnded);
    video.addEventListener("loadeddata", onLoaded);
    video.addEventListener("canplay", onLoaded);

    if (video.readyState >= 2) {
      onLoaded();
    } else {
      playForward();
      video.load();
    }

    return () => {
      stopRaf();
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("loadeddata", onLoaded);
      video.removeEventListener("canplay", onLoaded);
    };
  }, [ref, options.mode, options.start, options.end]);
}

/**
 * In-room UI for the AI Video Interview.
 * Layout: candidate full view + AI interviewer PiP (bottom-right).
 * The PiP plays Pratiksha clips: talking (1s-5s fragment loop) when the bot
 * speaks, listening (boomerang loop) when the candidate speaks or when neither speaks.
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

  // Bot speaking state (agent). Clip rule:
  // - bot speaking => talking clip
  // - candidate speaking or neither speaking => listening clip (default)
  const { state: agentState } = useVoiceAssistant();
  const isBotSpeaking = agentState === "speaking";
  const showTalkingClip = isConnected && isBotSpeaking;

  const talkingVideoRef = useRef<HTMLVideoElement>(null);
  const listeningVideoRef = useRef<HTMLVideoElement>(null);
  useClipPlayback(talkingVideoRef, {
    mode: "loopRange",
    start: TALKING_CLIP_FRAGMENT_START,
    end: TALKING_CLIP_FRAGMENT_END,
  });
  useClipPlayback(listeningVideoRef, { mode: "boomerang" });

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
            width: "clamp(80px, 10vw, 120px)",
            aspectRatio: "1 / 1",
            borderRadius: "50%",
            overflow: "hidden",
            background: "linear-gradient(180deg, #13284a 0%, #0f1f3d 100%)",
            border: "2px solid #ffffff24",
            boxShadow: isConnected
              ? "0 0 0 3px #00c9a722, 0 10px 28px rgba(0,0,0,0.35)"
              : "0 10px 28px rgba(0,0,0,0.35)",
            zIndex: 3,
          }}
        >
          {/* Talking (1s-5s loop) when bot speaks; listening boomerang otherwise. */}
          <video
            ref={talkingVideoRef}
            src={TALKING_CLIP_SRC}
            muted
            autoPlay
            playsInline
            preload="auto"
            aria-hidden={!showTalkingClip}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: "40% 50%",
              display: "block",
              opacity: showTalkingClip ? 1 : 0,
              transition: "opacity 180ms ease-in-out",
            }}
          />
          <video
            ref={listeningVideoRef}
            src={LISTENING_CLIP_SRC}
            muted
            autoPlay
            playsInline
            preload="auto"
            aria-hidden={showTalkingClip}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: "40% 50%",
              display: "block",
              opacity: showTalkingClip ? 0 : 1,
              transition: "opacity 180ms ease-in-out",
            }}
          />

          {/* Subtle ring/glow overlay so the circular PiP keeps its depth */}
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              inset: 0,
              borderRadius: "50%",
              boxShadow: isConnected ? "inset 0 0 0 2px #00c9a733" : "inset 0 0 0 2px #ffffff14",
              pointerEvents: "none",
            }}
          />

          {/* Connecting overlay (keeps current feedback while room secures) */}
          {!isConnected && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: "rgba(15, 31, 61, 0.35)",
                color: "#cbd5e1",
                pointerEvents: "none",
              }}
            >
              <RefreshCw className="spin" size={22} strokeWidth={1.5} />
            </div>
          )}

          {/* Name label overlay */}
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              padding: "18px 6px 8px",
              background: "linear-gradient(180deg, rgba(10,22,40,0) 0%, rgba(10,22,40,0.78) 100%)",
              textAlign: "center",
              pointerEvents: "none",
            }}
          >
            <p
              style={{
                color: "#fff",
                fontWeight: 700,
                fontSize: "0.68rem",
                margin: 0,
                lineHeight: 1.2,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {isConnected ? "Pratiksha" : "Connecting..."}
            </p>
            <p
              style={{
                color: "#d7e3f3",
                fontSize: "0.56rem",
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


