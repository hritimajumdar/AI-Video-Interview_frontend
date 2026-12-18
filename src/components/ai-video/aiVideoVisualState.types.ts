export type AgentVisualState =
  | "connecting"
  | "listening"
  | "thinking"
  | "speaking"
  | "disconnected";

export type AgentVisualStateSource =
  | "livekit-connection"
  | "livekit-agent-state"
  | "bot-audio"
  | "fallback"
  | "manual";

export type AgentVisualStateSnapshot = {
  /** Current visual state driving the orb. */
  visualState: AgentVisualState;
  /** True when the LiveKit room is connected. */
  isConnected: boolean;
  /** True when the agent is speaking (audio-driven). */
  isSpeaking: boolean;
  /** True when the agent is waiting for candidate input. */
  isListening: boolean;
  /** True when the agent is processing/generating a response. */
  isThinking: boolean;
  /** Human-readable reason for the last transition (diagnostics). */
  transitionReason: string;
  /** The source that produced the transition. */
  source: AgentVisualStateSource;
  /** Monotonic timestamp (ms, performance.now) of the last transition. */
  changedAtMs: number;
};

export type AgentVisualStateConfig = {
  /**
   * Minimum time to keep "speaking" before allowing a drop to listening/thinking.
   * This is an extra guard on top of the Phase 1 analyser hysteresis to prevent
   * visible flicker when audio briefly dips between words.
   */
  speakingHoldMs: number;
  /**
   * Delay before entering "speaking" after audio becomes active. Small value
   * avoids flashing on transient noise.
   */
  speakingEnterMs: number;
  /**
   * Delay before showing "disconnected" after a connection drop. Prevents a
   * momentary reconnect glitch from fading the orb.
   */
  disconnectedDelayMs: number;
};

export const DEFAULT_AGENT_VISUAL_STATE_CONFIG: AgentVisualStateConfig = {
  speakingHoldMs: 220,
  speakingEnterMs: 60,
  disconnectedDelayMs: 350,
};

export const AGENT_VISUAL_STATE_PRIORITY: Record<AgentVisualState, number> = {
  disconnected: 5,
  connecting: 4,
  speaking: 3,
  thinking: 2,
  listening: 1,
};

export function createInitialAgentVisualStateSnapshot(
  nowMs = 0,
): AgentVisualStateSnapshot {
  return {
    visualState: "connecting",
    isConnected: false,
    isSpeaking: false,
    isListening: false,
    isThinking: false,
    transitionReason: "initializing",
    source: "fallback",
    changedAtMs: nowMs,
  };
}
