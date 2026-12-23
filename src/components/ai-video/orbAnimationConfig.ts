export type SiriOrbMode = "idle" | "speaking" | "disabled";

/**
 * Visual states driven by the interview agent lifecycle (Phase 3).
 * Kept separate from SiriOrbMode for backward compat; the orb accepts either.
 */
export type SiriOrbVisualState = "connecting" | "listening" | "thinking" | "speaking" | "disconnected";

/**
 * Resolved internal mode the renderer understands.
 * - listening maps to the calm idle animation
 * - connecting/thinking/disconnected get distinct treatments
 */
export type SiriOrbResolvedMode = SiriOrbMode | "connecting" | "listening" | "thinking" | "disconnected";

export function resolveOrbMode(input: {
  visualState?: SiriOrbVisualState | null;
  mode?: SiriOrbMode;
}): SiriOrbResolvedMode {
  if (input.visualState) return input.visualState;
  return input.mode ?? "idle";
}

/** Speech RMS usually peaks near 0.25, so it needs gain to fill the 0-1 range. Raise it if the orb looks too calm. */
const VOICE_GAIN = 4.5;

export type OrbTargets = {
  /** Voice loudness: light, glow and dust. */
  level: number;
  /** Low-frequency energy: size. */
  bass: number;
  /** Overall brightness. */
  dim: number;
  /** Drift speed. */
  speed: number;
};

/** What the orb should move towards in each state. Only "speaking" follows the agent's voice. */
export function orbTargets(
  mode: SiriOrbResolvedMode,
  metrics: { amplitude: number; bass: number },
  clock: number,
): OrbTargets {
  switch (mode) {
    case "speaking": {
      // The curve lifts quiet speech so soft syllables still show.
      const level = clamp01(metrics.amplitude * VOICE_GAIN) ** 0.75;
      return { level, bass: clamp01(metrics.bass) * level, dim: 1, speed: 1.1 };
    }
    case "thinking":
      return { level: 0.16 + 0.1 * Math.sin(clock * 2.4), bass: 0.12, dim: 1, speed: 1.7 };
    case "connecting":
      return { level: 0.08 + 0.06 * Math.sin(clock * 1.2), bass: 0, dim: 0.75, speed: 0.4 };
    case "disconnected":
      return { level: 0, bass: 0, dim: 0.2, speed: 0 };
    case "disabled":
      return { level: 0, bass: 0, dim: 0.55, speed: 0 };
    default:
      return { level: 0.06 + 0.04 * Math.sin(clock * 1.5), bass: 0, dim: 1, speed: 0.6 };
  }
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
