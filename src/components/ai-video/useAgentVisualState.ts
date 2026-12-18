import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConnectionState, useVoiceAssistant } from "@livekit/components-react";
import { ConnectionState, type Room } from "livekit-client";
import type { BotAudioVisualizerResult } from "./useBotAudioVisualizer";
import {
  AGENT_VISUAL_STATE_PRIORITY,
  createInitialAgentVisualStateSnapshot,
  DEFAULT_AGENT_VISUAL_STATE_CONFIG,
  type AgentVisualState,
  type AgentVisualStateConfig,
  type AgentVisualStateSnapshot,
  type AgentVisualStateSource,
} from "./aiVideoVisualState.types";

export type UseAgentVisualStateOptions = {
  /**
   * Optional room. Not required because we use LiveKit hooks, but accepted for
   * API clarity / future use.
   */
  room?: Room | null;
  /**
   * Phase 1 visualizer output. The hook reads speaking state from this source
   * (no second analyser is created).
   */
  audio: Pick<BotAudioVisualizerResult, "isSpeaking" | "isAudioAvailable" | "metricsRef" | "getSnapshot">;
  config?: Partial<AgentVisualStateConfig>;
};

export type UseAgentVisualStateResult = AgentVisualStateSnapshot & {
  /** Ref updated on every state evaluation (safe for rAF consumers). */
  visualStateRef: React.MutableRefObject<AgentVisualStateSnapshot>;
};

type ResolvedCandidate = {
  state: AgentVisualState;
  reason: string;
  source: AgentVisualStateSource;
};

function isRoomConnected(state: ConnectionState): boolean {
  return state === ConnectionState.Connected;
}

function isRoomConnecting(state: ConnectionState): boolean {
  return (
    state === ConnectionState.Connecting ||
    state === ConnectionState.Reconnecting ||
    state === ConnectionState.SignalReconnecting
  );
}

export function resolveAgentVisualState(input: {
  roomConnectionState: ConnectionState;
  agentState: string | undefined;
  agentPresent: boolean;
  audioSpeaking: boolean;
  audioAvailable: boolean;
}): ResolvedCandidate {
  const { roomConnectionState, agentState, agentPresent, audioSpeaking, audioAvailable } = input;

  if (roomConnectionState === ConnectionState.Disconnected) {
    return { state: "disconnected", reason: "room-disconnected", source: "livekit-connection" };
  }

  if (isRoomConnecting(roomConnectionState)) {
    const reason =
      roomConnectionState === ConnectionState.Reconnecting
        ? "room-reconnecting"
        : roomConnectionState === ConnectionState.SignalReconnecting
          ? "room-signal-reconnecting"
          : "room-connecting";
    return { state: "connecting", reason, source: "livekit-connection" };
  }

  // Room is connected from here on.
  if (!agentPresent) {
    return { state: "connecting", reason: "waiting-for-agent", source: "livekit-agent-state" };
  }

  // Agent lifecycle signals from useVoiceAssistant().
  if (agentState === "failed") {
    return { state: "disconnected", reason: "agent-failed", source: "livekit-agent-state" };
  }

  if (
    agentState === "disconnected" ||
    agentState === "connecting" ||
    agentState === "initializing" ||
    agentState === "pre-connect-buffering"
  ) {
    return { state: "connecting", reason: `agent-${agentState}`, source: "livekit-agent-state" };
  }

  // Speaking is driven by actual bot audio (Phase 1). Require audio availability.
  // This prevents candidate-mic-only situations from ever showing speaking.
  if (audioAvailable && audioSpeaking) {
    return { state: "speaking", reason: "bot-audio-speaking", source: "bot-audio" };
  }

  // Thinking is a verified LiveKit agent SDK lifecycle signal (agent attributes).
  // We only trust it when explicitly reported by the agent; silence alone does NOT
  // become "thinking".
  if (agentState === "thinking") {
    return { state: "thinking", reason: "agent-thinking", source: "livekit-agent-state" };
  }

  // listening / idle / unknown-but-connected fall back to listening.
  if (agentState === "speaking" && !audioAvailable) {
    // Agent reports speaking but Phase 1 has no usable audio track yet.
    // Keep listening to avoid a fake "speaking" animation with no audio data.
    return { state: "listening", reason: "agent-speaking-no-audio", source: "fallback" };
  }

  if (agentState === "listening" || agentState === "idle" || agentState === "speaking") {
    // "speaking" with audioAvailable but !audioSpeaking means audio dipped below
    // hysteresis; Phase 1 already applies debounce, so trust it and show listening.
    return { state: "listening", reason: `agent-${agentState}`, source: "livekit-agent-state" };
  }

  if (isRoomConnected(roomConnectionState)) {
    return { state: "listening", reason: "room-connected-fallback", source: "fallback" };
  }

  return { state: "connecting", reason: "unknown", source: "fallback" };
}

export function useAgentVisualState(options: UseAgentVisualStateOptions): UseAgentVisualStateResult {
  const { audio, config } = options;
  const cfg = useMemo<AgentVisualStateConfig>(
    () => ({ ...DEFAULT_AGENT_VISUAL_STATE_CONFIG, ...(config ?? {}) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config?.speakingHoldMs, config?.speakingEnterMs, config?.disconnectedDelayMs],
  );

  const roomConnectionState = useConnectionState();
  const { state: agentState, agent } = useVoiceAssistant();
  const agentPresent = !!agent;
  const agentStateStr = agentState as string | undefined;

  const [snapshot, setSnapshot] = useState<AgentVisualStateSnapshot>(() => createInitialAgentVisualStateSnapshot());
  const snapshotRef = useRef<AgentVisualStateSnapshot>(snapshot);
  // Tick forces re-evaluation so time-based holds (speaking hold / debounce) expire.
  const [tick, setTick] = useState(0);

  // Timing refs for debounce/hysteresis.
  const speakingCandidateSinceRef = useRef<number | null>(null);
  const lastSpeakingAtRef = useRef<number>(0);
  const disconnectedCandidateSinceRef = useRef<number | null>(null);
  const prevVisualStateRef = useRef<AgentVisualState>("connecting");

  const commit = useCallback((next: AgentVisualStateSnapshot) => {
    snapshotRef.current = next;
    setSnapshot((prev) => {
      if (
        prev.visualState === next.visualState &&
        prev.isConnected === next.isConnected &&
        prev.isSpeaking === next.isSpeaking &&
        prev.isListening === next.isListening &&
        prev.isThinking === next.isThinking &&
        prev.transitionReason === next.transitionReason &&
        prev.source === next.source
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const now = Date.now();
    const raw = resolveAgentVisualState({
      roomConnectionState,
      agentState: agentStateStr,
      agentPresent,
      audioSpeaking: audio.isSpeaking,
      audioAvailable: audio.isAudioAvailable,
    });

    let nextState: AgentVisualState = raw.state;
    let reason = raw.reason;
    let source = raw.source;

    // Debounce disconnected to avoid flicker on momentary reconnect glitches.
    if (raw.state === "disconnected") {
      if (disconnectedCandidateSinceRef.current == null) {
        disconnectedCandidateSinceRef.current = now;
      }
      const elapsed = now - disconnectedCandidateSinceRef.current;
      if (elapsed < cfg.disconnectedDelayMs && prevVisualStateRef.current !== "disconnected") {
        // Hold previous non-disconnected state briefly.
        nextState = prevVisualStateRef.current;
        reason = `${raw.reason}-pending`;
        source = raw.source;
      }
    } else {
      disconnectedCandidateSinceRef.current = null;
    }

    // Speaking enter/exit hysteresis (on top of Phase 1's own hysteresis).
    if (nextState === "speaking") {
      if (speakingCandidateSinceRef.current == null) {
        speakingCandidateSinceRef.current = now;
      }
      const elapsed = now - speakingCandidateSinceRef.current;
      if (elapsed < cfg.speakingEnterMs && prevVisualStateRef.current !== "speaking") {
        // Too brief to commit; fall back to listening/thinking based on agent.
        nextState = agentStateStr === "thinking" ? "thinking" : "listening";
        reason = "speaking-enter-debounce";
        source = "bot-audio";
      } else {
        lastSpeakingAtRef.current = now;
      }
    } else {
      speakingCandidateSinceRef.current = null;
      // Hold speaking briefly to avoid flicker on short pauses.
      if (prevVisualStateRef.current === "speaking" && nextState !== "disconnected" && nextState !== "connecting") {
        const sinceSpoke = now - lastSpeakingAtRef.current;
        // Only hold if the raw audio dropped (not an explicit disconnect/connecting).
        if (raw.state !== "speaking" && sinceSpoke < cfg.speakingHoldMs) {
          nextState = "speaking";
          reason = "speaking-hold";
          source = "bot-audio";
        }
      }
    }

    prevVisualStateRef.current = nextState;

    const next: AgentVisualStateSnapshot = {
      visualState: nextState,
      isConnected: isRoomConnected(roomConnectionState) && agentPresent && agentStateStr !== "failed" && agentStateStr !== "disconnected",
      isSpeaking: nextState === "speaking",
      isListening: nextState === "listening",
      isThinking: nextState === "thinking",
      transitionReason: reason,
      source,
      changedAtMs: now,
    };

    commit(next);
  }, [
    roomConnectionState,
    agentStateStr,
    agentPresent,
    audio.isSpeaking,
    audio.isAudioAvailable,
    cfg.disconnectedDelayMs,
    cfg.speakingEnterMs,
    cfg.speakingHoldMs,
    commit,
    tick,
  ]);

  // Re-evaluate periodically while in a time-debounced state so holds expire
  // without needing another external event.
  useEffect(() => {
    const id = window.setInterval(() => {
      const current = snapshotRef.current;
      if (
        current.transitionReason === "speaking-hold" ||
        current.transitionReason === "speaking-enter-debounce" ||
        current.transitionReason.endsWith("-pending")
      ) {
        setTick((t) => t + 1);
      }
    }, 50);
    return () => window.clearInterval(id);
  }, []);

  return {
    ...snapshot,
    visualStateRef: snapshotRef,
  };
}
