import { useEffect, useRef, useState, useCallback } from "react";
import { Room, RoomEvent, Track, RemoteTrack, Participant } from "livekit-client";
import type { AiVideoSessionInfo } from "@/lib/aiVideoInterviewApi";
import { resolveInterviewCompany } from "@/lib/aiVideoInterviewApi";
import { stageOpfsVideoChunk, resetOpfsVideo } from "@/lib/aiVideoUploadStore";
import { newFinalSegments } from "./transcriptSegments";

export interface RecordingResult {
  videoBlob?: Blob;
  transcriptText: string;
}

export interface UseInterviewCompositorRecorderProps {
  session: AiVideoSessionInfo;
  localStream: MediaStream | null;
  candidateVideoRef: React.RefObject<HTMLVideoElement | null>;
  room?: Room | null;
  isConnected: boolean;
  /** Admission token: MediaRecorder slices are mirrored to OPFS under this key. */
  opfsKey?: string | null;
  /**
   * Phase 5 hook point: live orb canvas element (SiriVoiceOrb) to be drawn into
   * the compositor in place of the synthetic bot icon. Not used in Phase 4.
   */
  botOrbCanvasRef?: React.RefObject<HTMLCanvasElement | null>;
  /**
   * Active screen-share video element (Phase 2C). When it has a ready frame,
   * the compositor renders it as the primary content and the webcam as PiP.
   */
  screenShareVideoRef?: React.RefObject<HTMLVideoElement | null>;
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  if (typeof ctx.roundRect === "function") {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  } else {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
}

/**
 * Draws a clean, stylized robot face on the canvas
 */
function drawBotIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, color = "#00c9a7") {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Antenna
  ctx.beginPath();
  ctx.moveTo(cx, cy - 34);
  ctx.lineTo(cx, cy - 24);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy - 36, 3, 0, Math.PI * 2);
  ctx.fill();

  // Head outer
  drawRoundedRect(ctx, cx - 28, cy - 22, 56, 44, 10);
  ctx.stroke();

  // Ears
  ctx.beginPath();
  ctx.moveTo(cx - 32, cy - 6);
  ctx.lineTo(cx - 28, cy - 6);
  ctx.moveTo(cx + 28, cy - 6);
  ctx.lineTo(cx + 32, cy - 6);
  ctx.stroke();

  // Eyes
  ctx.beginPath();
  ctx.arc(cx - 10, cy - 4, 4, 0, Math.PI * 2);
  ctx.arc(cx + 10, cy - 4, 4, 0, Math.PI * 2);
  ctx.fill();

  // Smile / mouth line
  ctx.beginPath();
  ctx.moveTo(cx - 10, cy + 10);
  ctx.lineTo(cx + 10, cy + 10);
  ctx.stroke();

  ctx.restore();
}

function isDrawableOrbCanvas(canvas: HTMLCanvasElement | null | undefined): canvas is HTMLCanvasElement {
  if (!canvas) return false;
  if (canvas.width <= 0 || canvas.height <= 0) return false;
  try {
    const gl =
      (canvas.getContext("webgl2") as WebGL2RenderingContext | null) ||
      (canvas.getContext("webgl") as WebGLRenderingContext | null);
    if (gl && typeof gl.isContextLost === "function" && gl.isContextLost()) return false;
  } catch {
    // If context probing fails, fall back to the dimension check only.
  }
  return true;
}

export function isDrawableVideo(video: HTMLVideoElement | null | undefined): video is HTMLVideoElement {
  if (!video) return false;
  if (video.readyState < 2) return false;
  if (video.videoWidth <= 0 || video.videoHeight <= 0) return false;
  return true;
}

export function computeContainRect(
  sourceW: number,
  sourceH: number,
  x: number,
  y: number,
  w: number,
  h: number,
): { dx: number; dy: number; dw: number; dh: number } {
  const scale = Math.min(w / sourceW, h / sourceH);
  const dw = sourceW * scale;
  const dh = sourceH * scale;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  return { dx, dy, dw, dh };
}

/**
 * Draw a video inside a box using "contain" fit (no stretching/distortion),
 * centered and letterboxed. Returns the drawn rect.
 */
export function drawVideoContain(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  x: number,
  y: number,
  w: number,
  h: number,
): { dx: number; dy: number; dw: number; dh: number } {
  const rect = computeContainRect(video.videoWidth, video.videoHeight, x, y, w, h);
  ctx.drawImage(video, rect.dx, rect.dy, rect.dw, rect.dh);
  return rect;
}

export const SCREEN_SHARE_LAYOUT = {
  canvas: { width: 1280, height: 720 },
  screen: { x: 35, y: 86, w: 940, h: 560 },
  webcam: { x: 995, y: 86, w: 250, h: 190 },
  orb: { x: 995, y: 296, w: 250, h: 350 },
} as const;

/**
 * Draw the live orb canvas into the compositor at the given circle. Returns
 * true when the orb canvas was drawn; false when the caller should draw the
 * synthetic fallback.
 */
export function drawOrbIntoCompositor(
  ctx: CanvasRenderingContext2D,
  orbCanvas: HTMLCanvasElement | null | undefined,
  cx: number,
  cy: number,
  radius: number,
): boolean {
  if (!isDrawableOrbCanvas(orbCanvas)) return false;
  try {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(orbCanvas, cx - radius, cy - radius, radius * 2, radius * 2);
    ctx.restore();
    return true;
  } catch {
    // drawImage can throw for a tainted or broken canvas; fall back safely.
    try {
      ctx.restore();
    } catch {
      // ignore restore errors
    }
    return false;
  }
}

export function useInterviewCompositorRecorder({
  session,
  localStream,
  candidateVideoRef,
  room,
  isConnected,
  opfsKey = null,
  botOrbCanvasRef,
  screenShareVideoRef,
}: UseInterviewCompositorRecorderProps) {
  const [isRecording, setIsRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const animFrameIdRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const agentAnalyserRef = useRef<AnalyserNode | null>(null);
  const candidateAnalyserRef = useRef<AnalyserNode | null>(null);
  const transcriptEntriesRef = useRef<Array<{ speaker: string; text: string; time: string }>>([]);
  const seenTranscriptionIdsRef = useRef<Set<string>>(new Set());
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasStreamRef = useRef<MediaStream | null>(null);
  const pulseAngleRef = useRef(0);

  // Latest props for long-lived callbacks, so the recording resources below
  // are not rebuilt when these change.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const localStreamRef = useRef(localStream);
  localStreamRef.current = localStream;
  const opfsKeyRef = useRef(opfsKey);
  opfsKeyRef.current = opfsKey;
  const screenShareVideoRefRef = useRef(screenShareVideoRef);
  screenShareVideoRefRef.current = screenShareVideoRef;

  // One recording per page visit: arm on the first connection and keep every
  // recording resource alive through Reconnecting/Reconnected/Disconnected.
  // They are released by stopRecording() or on unmount.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (isConnected) setArmed(true);
  }, [isConnected]);

  // 1a. One AudioContext + one mix destination for the whole recording
  useEffect(() => {
    if (!armed) return;
    try {
      const AudioContextClass =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioContextClass();
      if (audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
      }
      audioCtxRef.current = audioCtx;
      audioDestRef.current = audioCtx.createMediaStreamDestination();
    } catch (err) {
      console.warn("[useCompositeRecorder] AudioContext init failed:", err);
    }
    return () => {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      audioDestRef.current = null;
      agentAnalyserRef.current = null;
      candidateAnalyserRef.current = null;
      if (ctx && ctx.state !== "closed") ctx.close().catch(() => {});
    };
  }, [armed]);

  // 1b. Candidate microphone -> existing destination
  useEffect(() => {
    const audioCtx = audioCtxRef.current;
    const audioDest = audioDestRef.current;
    if (!armed || !audioCtx || !audioDest || !localStream) return;
    const micTrack = localStream.getAudioTracks()[0];
    if (!micTrack) return;
    try {
      const micSource = audioCtx.createMediaStreamSource(new MediaStream([micTrack]));
      micSource.connect(audioDest);
      const candAnalyser = audioCtx.createAnalyser();
      candAnalyser.fftSize = 64;
      micSource.connect(candAnalyser);
      candidateAnalyserRef.current = candAnalyser;
      return () => {
        micSource.disconnect();
        if (candidateAnalyserRef.current === candAnalyser) candidateAnalyserRef.current = null;
      };
    } catch (err) {
      console.warn("[useCompositeRecorder] Mic audio connection failed:", err);
    }
  }, [armed, localStream]);

  // 1c. Agent remote audio (including tracks re-subscribed after a reconnect)
  // -> the same destination, plus LiveKit transcription capture
  useEffect(() => {
    const audioCtx = audioCtxRef.current;
    const audioDest = audioDestRef.current;
    if (!armed || !room) return;

    const sources = new Map<MediaStreamTrack, MediaStreamAudioSourceNode>();
    const connectRemoteTrack = (track: MediaStreamTrack) => {
      if (!audioCtx || !audioDest || sources.has(track)) return;
      try {
        const remoteSource = audioCtx.createMediaStreamSource(new MediaStream([track]));
        remoteSource.connect(audioDest);
        const agentAnalyser = audioCtx.createAnalyser();
        agentAnalyser.fftSize = 64;
        remoteSource.connect(agentAnalyser);
        agentAnalyserRef.current = agentAnalyser;
        sources.set(track, remoteSource);
      } catch (err) {
        console.warn("[useCompositeRecorder] Remote audio connection failed:", err);
      }
    };

    room.remoteParticipants.forEach((participant: Participant) => {
      participant.trackPublications.forEach((pub) => {
        if (pub.track && pub.track.kind === Track.Kind.Audio) {
          connectRemoteTrack(pub.track.mediaStreamTrack);
        }
      });
    });

    const onTrackSubscribed = (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Audio) {
        connectRemoteTrack(track.mediaStreamTrack);
      }
    };

    const onTranscriptionReceived = (
      segments: Array<{ id?: string; text: string; final?: boolean; firstReceivedTime?: number }>,
      participant?: Participant,
    ) => {
      const speaker = participant?.name || (participant?.isAgent ? "Pratiksha" : sessionRef.current.candidateName);
      const now = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      // Final segments only, each committed once (see transcriptSegments).
      for (const seg of newFinalSegments(segments, seenTranscriptionIdsRef.current)) {
        transcriptEntriesRef.current.push({ speaker, text: seg.text, time: now });
      }
    };

    room.on(RoomEvent.TrackSubscribed, onTrackSubscribed);
    room.on(RoomEvent.TranscriptionReceived, onTranscriptionReceived);

    return () => {
      room.off(RoomEvent.TrackSubscribed, onTrackSubscribed);
      room.off(RoomEvent.TranscriptionReceived, onTranscriptionReceived);
      sources.forEach((src) => src.disconnect());
      sources.clear();
    };
  }, [armed, room]);

  // 2. Setup Canvas Compositor & MediaRecorder
  useEffect(() => {
    if (!armed) return;

    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    canvasRef.current = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let stopped = false;

    const render = () => {
      if (stopped) return;
      pulseAngleRef.current += 0.05;

      // Measure audio levels
      let agentVol = 0;
      if (agentAnalyserRef.current) {
        const data = new Uint8Array(agentAnalyserRef.current.frequencyBinCount);
        agentAnalyserRef.current.getByteFrequencyData(data);
        agentVol = data.reduce((a, b) => a + b, 0) / data.length;
      }

      let candVol = 0;
      if (candidateAnalyserRef.current) {
        const data = new Uint8Array(candidateAnalyserRef.current.frequencyBinCount);
        candidateAnalyserRef.current.getByteFrequencyData(data);
        candVol = data.reduce((a, b) => a + b, 0) / data.length;
      }

      const isAgentSpeaking = agentVol > 8;
      const isCandSpeaking = candVol > 10;

      // ── A. Background ──
      const bgGrad = ctx.createLinearGradient(0, 0, 0, 720);
      bgGrad.addColorStop(0, "#08101e");
      bgGrad.addColorStop(1, "#0d1b32");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, 1280, 720);

      // Subtle ambient lights
      ctx.fillStyle = isAgentSpeaking ? "rgba(0, 201, 167, 0.04)" : "rgba(14, 58, 94, 0.03)";
      ctx.beginPath();
      ctx.arc(327, 360, 260, 0, Math.PI * 2);
      ctx.fill();

      // ── B. Header Bar (Y: 0 to 70) ──
      ctx.fillStyle = "rgba(15, 31, 61, 0.9)";
      ctx.fillRect(0, 0, 1280, 68);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 68);
      ctx.lineTo(1280, 68);
      ctx.stroke();

      // Brand Logo & Title
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 18px 'Inter', sans-serif";
      ctx.fillText("HireBot", 40, 42);

      ctx.fillStyle = "#94a3b8";
      ctx.font = "14px 'Inter', sans-serif";
      ctx.fillText("•  AI Video Interview", 115, 42);

      // Role Pill (Center)
      const roleText = `${sessionRef.current.jobTitle || "Job Interview"}`;
      ctx.font = "600 13px 'Inter', sans-serif";
      const roleWidth = ctx.measureText(roleText).width;
      const pillW = Math.max(160, roleWidth + 28);
      const pillX = 640 - pillW / 2;

      ctx.fillStyle = "rgba(14, 58, 94, 0.6)";
      drawRoundedRect(ctx, pillX, 18, pillW, 32, 16);
      ctx.fill();
      ctx.strokeStyle = "rgba(56, 189, 248, 0.4)";
      ctx.stroke();

      ctx.fillStyle = "#38bdf8";
      ctx.fillText(roleText, pillX + 14, 39);

      // REC • LIVE Badge (Right)
      const isRedPulse = Math.sin(pulseAngleRef.current * 2) > 0;
      ctx.fillStyle = isRedPulse ? "#ef4444" : "#991b1b";
      ctx.beginPath();
      ctx.arc(1170, 36, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#ef4444";
      ctx.font = "bold 12px monospace";
      ctx.fillText("REC • LIVE", 1184, 40);

      // ── C. Main content (Y: 86 to 646, Height: 560) ──
      const cardY = 86;
      const cardH = 560;
      const { tenant: overlayTenant, client: overlayClient } = resolveInterviewCompany(sessionRef.current);
      const trunc = (value: string, max: number) =>
        value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;

      const screenVideoEl = screenShareVideoRefRef.current?.current ?? null;
      const showScreenShare = isDrawableVideo(screenVideoEl);

      if (showScreenShare && screenVideoEl) {
        // Screen-share layout: screen primary (~73%), webcam PiP + orb on the side.
        const { screen, webcam, orb } = SCREEN_SHARE_LAYOUT;
        const screenCardX = screen.x;
        const screenCardW = screen.w;
        const sideX = webcam.x;
        const sideW = webcam.w;
        const camCardH = webcam.h;
        const orbCardY = orb.y;
        const orbCardH = orb.h;

        // ── SCREEN SHARE (primary) ──
        drawRoundedRect(ctx, screenCardX, cardY, screenCardW, cardH, 18);
        ctx.fillStyle = "#050b14";
        ctx.fill();
        ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Screen video (contain fit, no distortion)
        const sPad = 10;
        const sX = screenCardX + sPad;
        const sY = cardY + 44;
        const sW = screenCardW - sPad * 2;
        const sH = cardH - 54;
        ctx.save();
        drawRoundedRect(ctx, sX, sY, sW, sH, 10);
        ctx.clip();
        ctx.fillStyle = "#050b14";
        ctx.fillRect(sX, sY, sW, sH);
        try {
          drawVideoContain(ctx, screenVideoEl, sX, sY, sW, sH);
        } catch {
          // A broken frame must not crash the render loop; next frame retries.
          ctx.fillStyle = "#0e1a2e";
          ctx.fillRect(sX, sY, sW, sH);
          ctx.textAlign = "center";
          ctx.fillStyle = "#94a3b8";
          ctx.font = "14px 'Inter', sans-serif";
          ctx.fillText("Screen share unavailable", sX + sW / 2, sY + sH / 2);
          ctx.textAlign = "left";
        }
        ctx.restore();

        // Screen-share label pill
        ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
        drawRoundedRect(ctx, screenCardX + 20, cardY + 14, 132, 26, 13);
        ctx.fill();
        ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
        ctx.stroke();
        ctx.fillStyle = "#7dd3fc";
        ctx.font = "bold 11px 'Inter', sans-serif";
        ctx.fillText("SHARED SCREEN", screenCardX + 34, cardY + 31);

        // ── WEBCAM PiP (secondary) ──
        drawRoundedRect(ctx, sideX, cardY, sideW, camCardH, 14);
        ctx.fillStyle = "#0a1628";
        ctx.fill();
        ctx.strokeStyle = isCandSpeaking ? "rgba(56, 189, 248, 0.6)" : "rgba(255, 255, 255, 0.12)";
        ctx.lineWidth = 1.5;
        ctx.stroke();

        const camPad = 8;
        const camX = sideX + camPad;
        const camY = cardY + 34;
        const camW = sideW - camPad * 2;
        const camH = camCardH - 42;
        const videoEl = candidateVideoRef.current;
        ctx.save();
        drawRoundedRect(ctx, camX, camY, camW, camH, 8);
        ctx.clip();
        ctx.fillStyle = "#0e1a2e";
        ctx.fillRect(camX, camY, camW, camH);
        if (isDrawableVideo(videoEl)) {
          try {
            // Mirror the webcam for natural self-view, preserving aspect ratio.
            ctx.translate(camX + camW, camY);
            ctx.scale(-1, 1);
            drawVideoContain(ctx, videoEl, 0, 0, camW, camH);
          } catch {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
          }
        } else {
          const candInitials = (sessionRef.current.candidateName || "C")
            .split(" ")
            .map((n) => n[0])
            .slice(0, 2)
            .join("")
            .toUpperCase();
          ctx.textAlign = "center";
          ctx.fillStyle = "#38bdf8";
          ctx.font = "bold 20px 'Inter', sans-serif";
          ctx.fillText(candInitials, camX + camW / 2, camY + camH / 2 + 8);
          ctx.textAlign = "left";
        }
        ctx.restore();

        // Webcam label
        ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
        drawRoundedRect(ctx, sideX + 12, cardY + 10, 84, 20, 10);
        ctx.fill();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.15)";
        ctx.stroke();
        ctx.fillStyle = "#e2e8f0";
        ctx.font = "bold 9px 'Inter', sans-serif";
        ctx.fillText("CANDIDATE", sideX + 22, cardY + 24);

        const camBadge = trunc(`${sessionRef.current.candidateName} (You)`, 28);
        ctx.font = "600 10px 'Inter', sans-serif";
        const camBadgeW = ctx.measureText(camBadge).width + 16;
        const camBadgeY = cardY + camCardH - 28;
        ctx.fillStyle = "rgba(10, 16, 28, 0.85)";
        drawRoundedRect(ctx, sideX + 12, camBadgeY, camBadgeW, 20, 10);
        ctx.fill();
        ctx.fillStyle = "#f8fafc";
        ctx.fillText(camBadge, sideX + 20, camBadgeY + 14);

        // ── ORB (compact, still visible) ──
        drawRoundedRect(ctx, sideX, orbCardY, sideW, orbCardH, 14);
        ctx.fillStyle = "#0f1f38";
        ctx.fill();
        ctx.strokeStyle = isAgentSpeaking ? "rgba(0, 201, 167, 0.5)" : "rgba(56, 189, 248, 0.25)";
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.fillStyle = "rgba(0, 201, 167, 0.12)";
        drawRoundedRect(ctx, sideX + 14, orbCardY + 14, 112, 22, 11);
        ctx.fill();
        ctx.strokeStyle = "rgba(0, 201, 167, 0.3)";
        ctx.stroke();
        ctx.fillStyle = "#00c9a7";
        ctx.font = "bold 10px 'Inter', sans-serif";
        ctx.fillText("AI INTERVIEWER", sideX + 24, orbCardY + 29);

        const orbCx = sideX + sideW / 2;
        const orbCy = orbCardY + 150;
        const orbRadius = 52;

        if (isAgentSpeaking) {
          const pulseFactor = Math.min(1.4, 1 + agentVol / 50);
          ctx.strokeStyle = "rgba(0, 201, 167, 0.25)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(orbCx, orbCy, 76 * pulseFactor, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = "rgba(0, 201, 167, 0.45)";
          ctx.beginPath();
          ctx.arc(orbCx, orbCy, 64 * pulseFactor, 0, Math.PI * 2);
          ctx.stroke();
        }

        const orbCanvas = botOrbCanvasRef?.current ?? null;
        const orbDrawn = drawOrbIntoCompositor(ctx, orbCanvas, orbCx, orbCy, orbRadius);
        if (!orbDrawn) {
          const orbGrad = ctx.createRadialGradient(orbCx - 12, orbCy - 12, 8, orbCx, orbCy, orbRadius);
          if (isAgentSpeaking) {
            orbGrad.addColorStop(0, "#00c9a7");
            orbGrad.addColorStop(0.3, "#0e3a5e");
            orbGrad.addColorStop(1, "#16305a");
          } else {
            orbGrad.addColorStop(0, "#1c4370");
            orbGrad.addColorStop(1, "#0d203c");
          }
          ctx.fillStyle = orbGrad;
          ctx.beginPath();
          ctx.arc(orbCx, orbCy, orbRadius, 0, Math.PI * 2);
          ctx.fill();
          drawBotIcon(ctx, orbCx, orbCy, isAgentSpeaking ? "#ffffff" : "#00c9a7");
        }

        ctx.strokeStyle = isAgentSpeaking ? "#00c9a7" : "rgba(56, 189, 248, 0.35)";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(orbCx, orbCy, orbRadius, 0, Math.PI * 2);
        ctx.stroke();

        const statusText = isAgentSpeaking ? "Speaking..." : "Listening to candidate...";
        ctx.font = "600 11px 'Inter', sans-serif";
        const statusWidth = ctx.measureText(statusText).width;
        const sPillW = statusWidth + 30;
        const sPillX = orbCx - sPillW / 2;
        const statusPillY = orbCy + 70;
        ctx.fillStyle = isAgentSpeaking ? "rgba(16, 185, 129, 0.15)" : "rgba(56, 189, 248, 0.12)";
        drawRoundedRect(ctx, sPillX, statusPillY, sPillW, 24, 12);
        ctx.fill();
        ctx.strokeStyle = isAgentSpeaking ? "rgba(16, 185, 129, 0.4)" : "rgba(56, 189, 248, 0.3)";
        ctx.stroke();
        ctx.fillStyle = isAgentSpeaking ? "#10b981" : "#38bdf8";
        ctx.beginPath();
        ctx.arc(sPillX + 14, statusPillY + 12, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = isAgentSpeaking ? "#10b981" : "#e0f2fe";
        ctx.fillText(statusText, sPillX + 24, statusPillY + 16);

        ctx.textAlign = "center";
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 18px 'Inter', sans-serif";
        ctx.fillText("Pratiksha", orbCx, orbCardY + 286);
        ctx.fillStyle = "#94a3b8";
        ctx.font = "12px 'Inter', sans-serif";
        ctx.fillText("Talent Acquisition Specialist", orbCx, orbCardY + 308);
        if (overlayTenant) {
          ctx.fillStyle = "#00c9a7";
          ctx.font = "600 11px 'Inter', sans-serif";
          ctx.fillText(trunc(overlayTenant, 30), orbCx, orbCardY + 330);
        }
        ctx.textAlign = "left";
      } else {
        // Webcam-only layout (existing behavior).
        const cardW = 585;
        const leftCardX = 35;
        const rightCardX = 660;

        // ── LEFT CARD: Pratiksha (AI Interviewer) ──
        drawRoundedRect(ctx, leftCardX, cardY, cardW, cardH, 18);
        ctx.fillStyle = "#0f1f38";
        ctx.fill();
        ctx.strokeStyle = isAgentSpeaking ? "rgba(0, 201, 167, 0.5)" : "rgba(56, 189, 248, 0.25)";
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Top pill: AI INTERVIEWER
        ctx.fillStyle = "rgba(0, 201, 167, 0.12)";
        drawRoundedRect(ctx, leftCardX + 24, cardY + 20, 130, 26, 13);
        ctx.fill();
        ctx.strokeStyle = "rgba(0, 201, 167, 0.3)";
        ctx.stroke();
        ctx.fillStyle = "#00c9a7";
        ctx.font = "bold 11px 'Inter', sans-serif";
        ctx.fillText("AI INTERVIEWER", leftCardX + 36, cardY + 37);

        // Central Orb for Pratiksha
        const orbCx = leftCardX + cardW / 2;
        const orbCy = cardY + 230;
        const orbRadius = 60;

        if (isAgentSpeaking) {
          // Pulsing voice rings
          const pulseFactor = Math.min(1.4, 1 + agentVol / 50);
          ctx.strokeStyle = "rgba(0, 201, 167, 0.25)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(orbCx, orbCy, 88 * pulseFactor, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = "rgba(0, 201, 167, 0.45)";
          ctx.beginPath();
          ctx.arc(orbCx, orbCy, 74 * pulseFactor, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Inner Orb Body: draw the live Siri orb canvas when available; fall back
        // to the synthetic bot icon when the canvas is missing/unavailable.
        const orbCanvas = botOrbCanvasRef?.current ?? null;
        const orbDrawn = drawOrbIntoCompositor(ctx, orbCanvas, orbCx, orbCy, orbRadius);
        if (!orbDrawn) {
          const orbGrad = ctx.createRadialGradient(orbCx - 15, orbCy - 15, 10, orbCx, orbCy, orbRadius);
          if (isAgentSpeaking) {
            orbGrad.addColorStop(0, "#00c9a7");
            orbGrad.addColorStop(0.3, "#0e3a5e");
            orbGrad.addColorStop(1, "#16305a");
          } else {
            orbGrad.addColorStop(0, "#1c4370");
            orbGrad.addColorStop(1, "#0d203c");
          }
          ctx.fillStyle = orbGrad;
          ctx.beginPath();
          ctx.arc(orbCx, orbCy, orbRadius, 0, Math.PI * 2);
          ctx.fill();
          drawBotIcon(ctx, orbCx, orbCy, isAgentSpeaking ? "#ffffff" : "#00c9a7");
        }

        // Orb border (kept for both live-canvas and fallback states).
        ctx.strokeStyle = isAgentSpeaking ? "#00c9a7" : "rgba(56, 189, 248, 0.35)";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(orbCx, orbCy, orbRadius, 0, Math.PI * 2);
        ctx.stroke();

        // Status Pill below Orb
        const statusPillY = orbCy + 82;
        const statusText = isAgentSpeaking ? "Speaking..." : "Listening to candidate...";
        ctx.font = "600 12px 'Inter', sans-serif";
        const statusWidth = ctx.measureText(statusText).width;
        const sPillW = statusWidth + 34;
        const sPillX = orbCx - sPillW / 2;

        ctx.fillStyle = isAgentSpeaking ? "rgba(16, 185, 129, 0.15)" : "rgba(56, 189, 248, 0.12)";
        drawRoundedRect(ctx, sPillX, statusPillY, sPillW, 28, 14);
        ctx.fill();
        ctx.strokeStyle = isAgentSpeaking ? "rgba(16, 185, 129, 0.4)" : "rgba(56, 189, 248, 0.3)";
        ctx.stroke();

        // Dot
        ctx.fillStyle = isAgentSpeaking ? "#10b981" : "#38bdf8";
        ctx.beginPath();
        ctx.arc(sPillX + 16, statusPillY + 14, 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = isAgentSpeaking ? "#10b981" : "#e0f2fe";
        ctx.fillText(statusText, sPillX + 26, statusPillY + 18);

        // Pratiksha Details
        ctx.textAlign = "center";
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 22px 'Inter', sans-serif";
        ctx.fillText("Pratiksha", orbCx, cardY + 410);

        ctx.fillStyle = "#94a3b8";
        ctx.font = "14px 'Inter', sans-serif";
        ctx.fillText("Talent Acquisition Specialist", orbCx, cardY + 438);

        if (overlayTenant) {
          ctx.fillStyle = "#00c9a7";
          ctx.font = "600 13px 'Inter', sans-serif";
          ctx.fillText(trunc(overlayTenant, 42), orbCx, cardY + 462);
        }
        if (overlayTenant && overlayClient) {
          ctx.fillStyle = "#94a3b8";
          ctx.font = "12px 'Inter', sans-serif";
          ctx.fillText(trunc(`On behalf of ${overlayClient}`, 46), orbCx, cardY + 482);
        }
        ctx.textAlign = "left";

        // ── RIGHT CARD: Candidate ──
        drawRoundedRect(ctx, rightCardX, cardY, cardW, cardH, 18);
        ctx.fillStyle = "#0a1628";
        ctx.fill();
        ctx.strokeStyle = isCandSpeaking ? "rgba(56, 189, 248, 0.6)" : "rgba(255, 255, 255, 0.12)";
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Candidate live video feed
        const videoEl = candidateVideoRef.current;
        const vPad = 12;
        const vX = rightCardX + vPad;
        const vY = cardY + 54;
        const vW = cardW - vPad * 2;
        const vH = cardH - 68;

        ctx.save();
        drawRoundedRect(ctx, vX, vY, vW, vH, 12);
        ctx.clip();

        if (isDrawableVideo(videoEl)) {
          // Draw candidate video mirrored horizontally
          ctx.translate(vX + vW, vY);
          ctx.scale(-1, 1);
          ctx.drawImage(videoEl, 0, 0, vW, vH);
        } else {
          // Fallback placeholder
          ctx.fillStyle = "#0e1a2e";
          ctx.fillRect(vX, vY, vW, vH);

          const candInitials = (sessionRef.current.candidateName || "C")
            .split(" ")
            .map((n) => n[0])
            .slice(0, 2)
            .join("")
            .toUpperCase();

          const cOrbCx = vX + vW / 2;
          const cOrbCy = vY + vH / 2 - 20;

          ctx.fillStyle = "rgba(56, 189, 248, 0.15)";
          ctx.beginPath();
          ctx.arc(cOrbCx, cOrbCy, 50, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "rgba(56, 189, 248, 0.4)";
          ctx.lineWidth = 2;
          ctx.stroke();

          ctx.textAlign = "center";
          ctx.fillStyle = "#38bdf8";
          ctx.font = "bold 28px 'Inter', sans-serif";
          ctx.fillText(candInitials, cOrbCx, cOrbCy + 10);

          ctx.fillStyle = "#94a3b8";
          ctx.font = "14px 'Inter', sans-serif";
          ctx.fillText("Connecting camera feed...", cOrbCx, cOrbCy + 75);
          ctx.textAlign = "left";
        }
        ctx.restore();

        // Candidate Top Pill
        ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
        drawRoundedRect(ctx, rightCardX + 24, cardY + 20, 100, 26, 13);
        ctx.fill();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.15)";
        ctx.stroke();
        ctx.fillStyle = "#e2e8f0";
        ctx.font = "bold 11px 'Inter', sans-serif";
        ctx.fillText("CANDIDATE", rightCardX + 36, cardY + 37);

        // Candidate Name Badge at bottom of video
        const badgeY = cardY + cardH - 52;
        const candBadgeText = `${sessionRef.current.candidateName} (Candidate)`;
        ctx.font = "600 13px 'Inter', sans-serif";
        const candBadgeW = ctx.measureText(candBadgeText).width + 30;

        ctx.fillStyle = "rgba(10, 16, 28, 0.85)";
        drawRoundedRect(ctx, rightCardX + 24, badgeY, candBadgeW, 32, 16);
        ctx.fill();
        ctx.strokeStyle = isCandSpeaking ? "rgba(56, 189, 248, 0.5)" : "rgba(255, 255, 255, 0.18)";
        ctx.stroke();

        ctx.fillStyle = "#f8fafc";
        ctx.fillText(candBadgeText, rightCardX + 38, badgeY + 20);
      }

      // ── D. Footer (Y: 660 to 720) ──
      ctx.fillStyle = "#64748b";
      ctx.font = "12px 'Inter', sans-serif";
      // Session-driven footer brand: tenant (plus client when distinct), or the
      // neutral platform brand when the tenant is unknown.
      const footerBrand = overlayTenant
        ? trunc(overlayClient ? `${overlayTenant} for ${overlayClient}` : `${overlayTenant} Talent Engine`, 72)
        : "HireBot";
      ctx.fillText(`Confidential  •  ${footerBrand}  •  AI Video Interview`, 40, 688);

      const dateStr = new Date().toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
      ctx.textAlign = "right";
      ctx.fillText(dateStr, 1240, 688);
      ctx.textAlign = "left";

      animFrameIdRef.current = requestAnimationFrame(render);
    };

    animFrameIdRef.current = requestAnimationFrame(render);

    // 3. Start MediaRecorder on the composite canvas stream + the one mixed
    // audio destination. This runs once per recording.
    const localStream = localStreamRef.current;
    let canvasStream: MediaStream | null = null;
    recordedChunksRef.current = [];
    // Fresh interview, fresh staging file: a previous interrupted upload for
    // this link is superseded, not appended to.
    resetOpfsVideo(opfsKeyRef.current);
    try {
      canvasStream = canvas.captureStream(30);
      canvasStreamRef.current = canvasStream;
      const mixedAudioTrack = audioDestRef.current?.stream?.getAudioTracks()[0];

      const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
      if (mixedAudioTrack) {
        tracks.push(mixedAudioTrack);
      } else if (localStream?.getAudioTracks()[0]) {
        tracks.push(localStream.getAudioTracks()[0]);
      }

      const compositeStream = new MediaStream(tracks);

      const mimeTypes = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];
      const mimeType = mimeTypes.find((m) => MediaRecorder.isTypeSupported(m)) || "";

      const recorder = new MediaRecorder(compositeStream, mimeType ? { mimeType } : undefined);
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          recordedChunksRef.current.push(e.data);
          // Crash-safe mirror: each timeslice lands in OPFS as it arrives,
          // so a killed tab still leaves a partial file for resume.
          stageOpfsVideoChunk(opfsKeyRef.current, e.data);
        }
      };

      recorder.start(1000);
      recorderRef.current = recorder;
      setIsRecording(true);
      console.log("[useCompositeRecorder] Composite recorder started (canvas 1280x720 + mixed audio)");
    } catch (err) {
      console.warn("[useCompositeRecorder] MediaRecorder failed on composite stream, using localStream fallback:", err);
      if (localStream) {
        try {
          const fallbackRecorder = new MediaRecorder(localStream);
          fallbackRecorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) {
              recordedChunksRef.current.push(e.data);
              stageOpfsVideoChunk(opfsKeyRef.current, e.data);
            }
          };
          fallbackRecorder.start(1000);
          recorderRef.current = fallbackRecorder;
          setIsRecording(true);
        } catch (fbErr) {
          console.error("[useCompositeRecorder] Fallback recorder failed:", fbErr);
        }
      }
    }

    return () => {
      stopped = true;
      if (animFrameIdRef.current) cancelAnimationFrame(animFrameIdRef.current);
      animFrameIdRef.current = null;
      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Already stopped; nothing to release.
        }
      }
      canvasStream?.getTracks().forEach((t) => t.stop());
      canvasStreamRef.current = null;
      canvasRef.current = null;
    };
  }, [armed, candidateVideoRef]);

  // 4. Stop Recording & Export
  const stopRecording = useCallback(async (): Promise<RecordingResult> => {
    if (animFrameIdRef.current) {
      cancelAnimationFrame(animFrameIdRef.current);
      animFrameIdRef.current = null;
    }

    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      await new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
        try {
          // Flush any buffered frame/audio chunks
          recorder.requestData();
          recorder.stop();
        } catch {
          resolve();
        }
        // Fallback resolution after 600ms in case onstop was delayed
        setTimeout(resolve, 600);
      });
    }

    // Convert ALL collected chunks into the final video Blob
    let videoBlob: Blob | undefined;
    const chunks = recordedChunksRef.current;
    if (chunks.length > 0) {
      const mimeType = chunks[0]?.type || "video/webm";
      videoBlob = new Blob(chunks, { type: mimeType });
      console.log(
        `[useCompositeRecorder] Successfully assembled videoBlob: ${videoBlob.size} bytes (${chunks.length} chunks, mime=${mimeType})`,
      );
    } else {
      console.warn("[useCompositeRecorder] No recorded video chunks were collected!");
    }

    // Format accumulated transcript
    const transcriptText = transcriptEntriesRef.current
      .map((entry) => `[${entry.time}] ${entry.speaker}: ${entry.text}`)
      .join("\n\n");

    // Release recording resources (render loop already cancelled above)
    try {
      canvasStreamRef.current?.getTracks().forEach((t) => t.stop());
      canvasStreamRef.current = null;
    } catch {
      // Track release is best-effort.
    }
    try {
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        audioCtxRef.current.close().catch(() => {});
      }
    } catch {
      // AudioContext cleanup is best-effort; a close failure is not fatal.
    }

    audioCtxRef.current = null;
    setIsRecording(false);
    return { videoBlob, transcriptText };
  }, []);

  return {
    isRecording,
    stopRecording,
    transcriptEntries: transcriptEntriesRef.current,
  };
}
