import { useCallback, useEffect, useRef, useState } from "react";
import { useMaybeRoomContext } from "@livekit/components-react";
import {
  ParticipantKind,
  RoomEvent,
  Track,
  type Participant,
  type RemoteAudioTrack,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type Room,
} from "livekit-client";
import {
  DEFAULT_BOT_AUDIO_VISUALIZER_CONFIG,
  clamp01,
  computeBands,
  computeRms,
  createEmptySnapshot,
  lerp,
  nextSpeakingState,
  type AudioAnalysisSnapshot,
  type BotAudioVisualizerConfig,
  type SpeakingState,
} from "./botAudioAnalysis";

export type BotAudioVisualizerStatus = "idle" | "no-agent" | "no-audio-track" | "analyzing" | "error";

export type UseBotAudioVisualizerOptions = {
  /** Room to read from. Defaults to the current LiveKit room context. */
  room?: Room | null;
  /**
   * Optional agent identity to disambiguate when multiple remote participants
   * exist. When omitted, the first agent participant (isAgent/kind) is used.
   */
  participantIdentity?: string;
  /** Analysis tuning. Merged with defaults. */
  config?: Partial<BotAudioVisualizerConfig>;
};

export type BotAudioVisualizerResult = {
  isAudioAvailable: boolean;
  isSpeaking: boolean;
  amplitude: number;
  rms: number;
  bass: number;
  mid: number;
  treble: number;
  frequencyData: Uint8Array;
  error: string | null;
  /** Coarse lifecycle status for diagnostics/UI. */
  status: BotAudioVisualizerStatus;
  /**
   * Live metrics updated every animation frame without React rerenders.
   * Preferred consumer for a future Three.js/WebGL orb.
   */
  metricsRef: React.MutableRefObject<AudioAnalysisSnapshot>;
  /** Returns the latest metrics snapshot (same object as metricsRef.current). */
  getSnapshot: () => AudioAnalysisSnapshot;
};

type AgentAudioSelection = {
  participant: RemoteParticipant;
  publication: RemoteTrackPublication;
  track: RemoteAudioTrack;
  mediaStreamTrack: MediaStreamTrack;
};

function isAgentParticipant(participant: Participant): participant is RemoteParticipant {
  if (participant.isLocal) return false;
  // `isAgent` is the stable LiveKit client signal; kind is a fallback.
  const maybeAgent = participant as Participant & { isAgent?: boolean; kind?: ParticipantKind };
  return maybeAgent.isAgent === true || maybeAgent.kind === ParticipantKind.AGENT;
}

function isUsableAudioPublication(publication: RemoteTrackPublication): boolean {
  if (publication.kind !== Track.Kind.Audio) return false;
  const track = publication.track;
  if (!track || track.kind !== Track.Kind.Audio) return false;
  const mediaStreamTrack = track.mediaStreamTrack;
  return !!mediaStreamTrack && mediaStreamTrack.readyState !== "ended";
}

function pickAgentAudioTrack(room: Room, participantIdentity?: string): AgentAudioSelection | null {
  const remoteParticipants = Array.from(room.remoteParticipants.values());
  const agents = remoteParticipants.filter(isAgentParticipant);
  const candidates = participantIdentity
    ? agents.filter((p) => p.identity === participantIdentity)
    : agents;

  // Prefer an explicitly identified agent; if identity was given but not found,
  // fall back to no selection (do not guess another participant).
  if (participantIdentity && candidates.length === 0) {
    return null;
  }

  for (const participant of candidates) {
    // Prefer microphone audio; fall back to any subscribed audio track.
    const publications = Array.from(participant.audioTrackPublications.values()) as RemoteTrackPublication[];
    const mic = publications.find((pub) => pub.source === Track.Source.Microphone && isUsableAudioPublication(pub));
    const anyAudio = mic ?? publications.find((pub) => isUsableAudioPublication(pub));
    if (!anyAudio || !anyAudio.track) continue;
    const track = anyAudio.track as RemoteAudioTrack;
    const mediaStreamTrack = track.mediaStreamTrack;
    if (!mediaStreamTrack) continue;
    return { participant, publication: anyAudio, track, mediaStreamTrack };
  }

  return null;
}

function closeAudioContext(ctx: AudioContext | null) {
  if (!ctx) return;
  if (ctx.state !== "closed") {
    void ctx.close().catch(() => {
      // Ignore close errors during teardown (e.g. already closing).
    });
  }
}

function createAnalyserNodes(
  audioContext: AudioContext,
  mediaStreamTrack: MediaStreamTrack,
  config: BotAudioVisualizerConfig,
): { source: MediaStreamAudioSourceNode; analyser: AnalyserNode } {
  // Clone into a dedicated MediaStream so we never affect the original track's
  // playback graph managed by LiveKit/RoomAudioRenderer.
  const source = audioContext.createMediaStreamSource(new MediaStream([mediaStreamTrack]));
  const analyser = audioContext.createAnalyser();
  analyser.fftSize = config.fftSize;
  analyser.smoothingTimeConstant = clamp01(config.analyserSmoothingTimeConstant);
  analyser.minDecibels = -90;
  analyser.maxDecibels = -10;
  source.connect(analyser);
  // IMPORTANT: do NOT connect analyser to audioContext.destination.
  return { source, analyser };
}

/**
 * Reads the LiveKit AI agent's remote audio track and exposes real-time,
 * normalised audio metrics for visualisation (e.g. a future orb shader).
 *
 * Safety/perf notes:
 * - Uses only the agent's remote audio track (never the local candidate mic).
 * - Does not connect Web Audio nodes to destination (no duplicate playback).
 * - Updates rapidly changing metrics in refs; React state only for coarse status.
 * - Cleans up RAF, nodes, and AudioContext on track change/unmount/Strict Mode.
 */
export function useBotAudioVisualizer(
  options: UseBotAudioVisualizerOptions = {},
): BotAudioVisualizerResult {
  const contextRoom = useMaybeRoomContext();
  const room = options.room ?? contextRoom ?? null;
  const participantIdentity = options.participantIdentity;

  const configRef = useRef<BotAudioVisualizerConfig>({
    ...DEFAULT_BOT_AUDIO_VISUALIZER_CONFIG,
    ...(options.config ?? {}),
  });
  configRef.current = { ...DEFAULT_BOT_AUDIO_VISUALIZER_CONFIG, ...(options.config ?? {}) };

  const metricsRef = useRef<AudioAnalysisSnapshot>(createEmptySnapshot());
  const [state, setState] = useState<{
    isAudioAvailable: boolean;
    isSpeaking: boolean;
    error: string | null;
    status: BotAudioVisualizerStatus;
  }>({
    isAudioAvailable: false,
    isSpeaking: false,
    error: null,
    status: "idle",
  });

  // Keep latest selection in a ref for event handlers without re-subscribing.
  const selectionKeyRef = useRef<string | null>(null);

  const setCoarseState = useCallback((next: typeof state) => {
    setState((prev) => {
      if (
        prev.isAudioAvailable === next.isAudioAvailable &&
        prev.isSpeaking === next.isSpeaking &&
        prev.error === next.error &&
        prev.status === next.status
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    let rafId = 0;
    let audioContext: AudioContext | null = null;
    let sourceNode: MediaStreamAudioSourceNode | null = null;
    let analyserNode: AnalyserNode | null = null;
    let timeDomain: Uint8Array<ArrayBuffer> | null = null;
    let frequencyData: Uint8Array<ArrayBuffer> | null = null;
    let trackEndedCleanup: (() => void) | null = null;
    let smoothedRms = 0;
    let smoothedBass = 0;
    let smoothedMid = 0;
    let smoothedTreble = 0;
    let speakingState: SpeakingState = { isSpeaking: false, lastSpokeAtMs: 0 };
    let lastStateCommitMs = 0;

    const resetMetrics = (error: string | null, status: BotAudioVisualizerStatus, available: boolean) => {
      const empty = createEmptySnapshot(analyserNode?.frequencyBinCount ?? 0);
      empty.error = error;
      empty.isAudioAvailable = available;
      metricsRef.current = empty;
      smoothedRms = 0;
      smoothedBass = 0;
      smoothedMid = 0;
      smoothedTreble = 0;
      speakingState = { isSpeaking: false, lastSpokeAtMs: 0 };
      setCoarseState({ isAudioAvailable: available, isSpeaking: false, error, status });
    };

    const stopAnalysis = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (trackEndedCleanup) {
        trackEndedCleanup();
        trackEndedCleanup = null;
      }
      if (sourceNode) {
        try {
          sourceNode.disconnect();
        } catch {
          // ignore
        }
        sourceNode = null;
      }
      if (analyserNode) {
        try {
          analyserNode.disconnect();
        } catch {
          // ignore
        }
        analyserNode = null;
      }
      closeAudioContext(audioContext);
      audioContext = null;
      timeDomain = null;
      frequencyData = null;
    };

    const commitCoarseState = (available: boolean, speaking: boolean, error: string | null, status: BotAudioVisualizerStatus) => {
      const now = performance.now();
      // Avoid per-frame React updates; commit only on meaningful change or low-rate heartbeat.
      const prev = metricsRef.current;
      const changed =
        prev.isAudioAvailable !== available ||
        prev.isSpeaking !== speaking ||
        prev.error !== error;
      if (changed || now - lastStateCommitMs > 500) {
        lastStateCommitMs = now;
        setCoarseState({ isAudioAvailable: available, isSpeaking: speaking, error, status });
      }
    };

    const tick = () => {
      if (cancelled) return;
      rafId = requestAnimationFrame(tick);
      if (!analyserNode || !timeDomain || !frequencyData) return;

      const cfg = configRef.current;
      analyserNode.getByteTimeDomainData(timeDomain);
      analyserNode.getByteFrequencyData(frequencyData);

      const rawRms = computeRms(timeDomain);
      const bands = computeBands(frequencyData, audioContext?.sampleRate ?? 48000, analyserNode.fftSize, cfg);

      smoothedRms = lerp(smoothedRms, rawRms, cfg.smoothing);
      smoothedBass = lerp(smoothedBass, bands.bass, cfg.smoothing);
      smoothedMid = lerp(smoothedMid, bands.mid, cfg.smoothing);
      smoothedTreble = lerp(smoothedTreble, bands.treble, cfg.smoothing);

      // Amplitude is a slightly more responsive scalar than smoothed RMS.
      const amplitude = clamp01(Math.max(smoothedRms, rawRms * 0.85));

      const nowMs = performance.now();
      speakingState = nextSpeakingState(speakingState, smoothedRms, nowMs, cfg);

      // Copy frequency data so consumers can read a stable snapshot if needed.
      const frequencyCopy = new Uint8Array(frequencyData);

      metricsRef.current = {
        isAudioAvailable: true,
        isSpeaking: speakingState.isSpeaking,
        amplitude,
        rms: smoothedRms,
        bass: smoothedBass,
        mid: smoothedMid,
        treble: smoothedTreble,
        frequencyData: frequencyCopy,
        error: null,
      };

      commitCoarseState(true, speakingState.isSpeaking, null, "analyzing");
    };

    const startForSelection = async (selection: AgentAudioSelection) => {
      stopAnalysis();
      if (cancelled) return;

      const cfg = configRef.current;
      try {
        const AudioContextClass =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioContextClass) {
          throw new Error("AudioContext is not supported in this browser.");
        }
        audioContext = new AudioContextClass();
        if (cancelled) {
          closeAudioContext(audioContext);
          audioContext = null;
          return;
        }

        // Resume if suspended (autoplay policies). This is safe to attempt; it
        // will succeed once the user has interacted with the page.
        if (audioContext.state === "suspended") {
          void audioContext.resume().catch(() => {
            // Non-fatal: analysis will start producing data once resumed.
          });
        }

        const nodes = createAnalyserNodes(audioContext, selection.mediaStreamTrack, cfg);
        sourceNode = nodes.source;
        analyserNode = nodes.analyser;
        timeDomain = new Uint8Array(new ArrayBuffer(analyserNode.fftSize));
        frequencyData = new Uint8Array(new ArrayBuffer(analyserNode.frequencyBinCount));

        // If the media track ends unexpectedly, re-sync to pick up a replacement.
        const onEnded = () => {
          if (!cancelled) syncSelection();
        };
        selection.mediaStreamTrack.addEventListener("ended", onEnded);
        trackEndedCleanup = () => {
          selection.mediaStreamTrack.removeEventListener("ended", onEnded);
        };

        // Prime the snapshot so consumers see availability immediately.
        metricsRef.current = {
          ...createEmptySnapshot(analyserNode.frequencyBinCount),
          isAudioAvailable: true,
        };
        setCoarseState({ isAudioAvailable: true, isSpeaking: false, error: null, status: "analyzing" });

        rafId = requestAnimationFrame(tick);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to initialize bot audio analyser.";
        stopAnalysis();
        resetMetrics(message, "error", false);
      }
    };

    const syncSelection = () => {
      if (cancelled) return;
      if (!room) {
        selectionKeyRef.current = null;
        stopAnalysis();
        resetMetrics(null, "idle", false);
        return;
      }

      const selection = pickAgentAudioTrack(room, participantIdentity);
      if (!selection) {
        const hasAgent = Array.from(room.remoteParticipants.values()).some(isAgentParticipant);
        selectionKeyRef.current = null;
        stopAnalysis();
        resetMetrics(null, hasAgent ? "no-audio-track" : "no-agent", false);
        return;
      }

      const key = `${selection.participant.identity}|${selection.publication.trackSid}|${selection.mediaStreamTrack.id}`;
      if (key === selectionKeyRef.current && analyserNode && audioContext) {
        return;
      }
      selectionKeyRef.current = key;
      void startForSelection(selection);
    };

    syncSelection();

    if (!room) {
      return () => {
        cancelled = true;
        stopAnalysis();
      };
    }

    const onTrackSubscribed = (_track: RemoteTrack, _pub: RemoteTrackPublication, participant: RemoteParticipant) => {
      if (participantIdentity && participant.identity !== participantIdentity) return;
      if (isAgentParticipant(participant) || !participantIdentity) {
        syncSelection();
      }
    };

    const onTrackUnsubscribed = (_track: RemoteTrack, _pub: RemoteTrackPublication, participant: RemoteParticipant) => {
      if (participantIdentity && participant.identity !== participantIdentity) return;
      if (isAgentParticipant(participant) || !participantIdentity) {
        syncSelection();
      }
    };

    const onParticipantDisconnected = (participant: RemoteParticipant) => {
      if (participantIdentity && participant.identity !== participantIdentity) return;
      if (isAgentParticipant(participant) || !participantIdentity) {
        syncSelection();
      }
    };

    const onParticipantConnected = (participant: RemoteParticipant) => {
      if (participantIdentity && participant.identity !== participantIdentity) return;
      if (isAgentParticipant(participant) || !participantIdentity) {
        syncSelection();
      }
    };

    const onPublicationChanged = (_publication: unknown, participant: Participant) => {
      if (participantIdentity && participant.identity !== participantIdentity) return;
      if (isAgentParticipant(participant) || !participantIdentity) {
        syncSelection();
      }
    };

    room.on(RoomEvent.TrackSubscribed, onTrackSubscribed);
    room.on(RoomEvent.TrackUnsubscribed, onTrackUnsubscribed);
    room.on(RoomEvent.ParticipantDisconnected, onParticipantDisconnected);
    room.on(RoomEvent.ParticipantConnected, onParticipantConnected);
    room.on(RoomEvent.TrackPublished, onPublicationChanged);
    // Re-sync on mute/unmute; media availability can change across reconnects.
    room.on(RoomEvent.TrackMuted, onPublicationChanged);
    room.on(RoomEvent.TrackUnmuted, onPublicationChanged);

    return () => {
      cancelled = true;
      room.off(RoomEvent.TrackSubscribed, onTrackSubscribed);
      room.off(RoomEvent.TrackUnsubscribed, onTrackUnsubscribed);
      room.off(RoomEvent.ParticipantDisconnected, onParticipantDisconnected);
      room.off(RoomEvent.ParticipantConnected, onParticipantConnected);
      room.off(RoomEvent.TrackPublished, onPublicationChanged);
      room.off(RoomEvent.TrackMuted, onPublicationChanged);
      room.off(RoomEvent.TrackUnmuted, onPublicationChanged);
      selectionKeyRef.current = null;
      stopAnalysis();
    };
  }, [room, participantIdentity, setCoarseState]);

  const getSnapshot = useCallback(() => metricsRef.current, []);

  // Expose the named metrics as getters so consumers can destructure top-level
  // fields but still read live values from the ref (no per-frame rerenders).
  const result: BotAudioVisualizerResult = {
    isAudioAvailable: state.isAudioAvailable,
    isSpeaking: state.isSpeaking,
    error: state.error,
    status: state.status,
    metricsRef,
    getSnapshot,
    amplitude: 0,
    rms: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    frequencyData: metricsRef.current.frequencyData,
  };

  Object.defineProperties(result, {
    amplitude: { enumerable: true, get: () => metricsRef.current.amplitude },
    rms: { enumerable: true, get: () => metricsRef.current.rms },
    bass: { enumerable: true, get: () => metricsRef.current.bass },
    mid: { enumerable: true, get: () => metricsRef.current.mid },
    treble: { enumerable: true, get: () => metricsRef.current.treble },
    frequencyData: { enumerable: true, get: () => metricsRef.current.frequencyData },
  });

  return result;
}

export type { AudioAnalysisSnapshot, BotAudioVisualizerConfig } from "./botAudioAnalysis";
export { DEFAULT_BOT_AUDIO_VISUALIZER_CONFIG } from "./botAudioAnalysis";
