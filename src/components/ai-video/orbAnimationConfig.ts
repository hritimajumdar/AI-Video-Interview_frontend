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

export type SiriOrbPalette = {
  core: string;
  cyan: string;
  violet: string;
  magenta: string;
  highlight: string;
};

export type SiriOrbConfig = {
  palette: SiriOrbPalette;
  /** Base sphere radius in scene units. */
  radius: number;
  /** Idle breathing speed multiplier. */
  idleSpeed: number;
  /** Speaking animation speed multiplier. */
  speakingSpeed: number;
  /** Base deformation amount at idle. */
  idleDeformation: number;
  /** Extra deformation contributed by bass energy. */
  bassDeformation: number;
  /** Extra surface wave amount contributed by mid energy. */
  midWave: number;
  /** Extra expansion contributed by amplitude/rms. */
  amplitudeExpansion: number;
  /** Treble-driven shimmer intensity. */
  trebleShimmer: number;
  /** Glow intensity baseline. */
  glowIntensity: number;
  /** Extra glow when speaking. */
  speakingGlow: number;
  /** Smoothing factor for metric interpolation inside rAF (0-1, higher = smoother/slower). */
  metricSmoothing: number;
  /** Max device pixel ratio to cap render cost. */
  maxDpr: number;
  /** Sphere detail (width/height segments). */
  segments: number;
};

export const DEFAULT_SIRI_ORB_CONFIG: SiriOrbConfig = {
  palette: {
    core: "#1a4bff",
    cyan: "#4de8ff",
    violet: "#8b5cf6",
    magenta: "#ff4fd8",
    highlight: "#d9fbff",
  },
  radius: 1,
  idleSpeed: 0.35,
  speakingSpeed: 1.1,
  idleDeformation: 0.12,
  bassDeformation: 0.28,
  midWave: 0.18,
  amplitudeExpansion: 0.18,
  trebleShimmer: 0.35,
  glowIntensity: 0.55,
  speakingGlow: 0.35,
  metricSmoothing: 0.12,
  maxDpr: 2,
  segments: 128,
};

export function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num) || full.length !== 6) return [1, 1, 1];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
