export type AudioBands = {
  bass: number;
  mid: number;
  treble: number;
};

export type AudioAnalysisSnapshot = {
  isAudioAvailable: boolean;
  isSpeaking: boolean;
  amplitude: number;
  rms: number;
  bass: number;
  mid: number;
  treble: number;
  frequencyData: Uint8Array;
  error: string | null;
};

export type BotAudioVisualizerConfig = {
  /** FFT size for AnalyserNode. Must be power of two. */
  fftSize: number;
  /** Analyser smoothingTimeConstant (0-1). We also apply our own smoothing. */
  analyserSmoothingTimeConstant: number;
  /** Exponential smoothing factor for output metrics (0-1). Higher = smoother/slower. */
  smoothing: number;
  /** RMS level above which speaking turns on (0-1). */
  speakingOnThreshold: number;
  /** RMS level below which speaking turns off (0-1). Must be <= speakingOnThreshold. */
  speakingOffThreshold: number;
  /** Minimum ms to keep speaking state on after it activates (debounce brief pauses). */
  minSpeakingMs: number;
  /** Bass range upper bound in Hz. */
  bassMaxHz: number;
  /** Mid range upper bound in Hz. */
  midMaxHz: number;
  /** Treble range upper bound in Hz (clamped to Nyquist). */
  trebleMaxHz: number;
};

export const DEFAULT_BOT_AUDIO_VISUALIZER_CONFIG: BotAudioVisualizerConfig = {
  fftSize: 2048,
  analyserSmoothingTimeConstant: 0.2,
  smoothing: 0.82,
  speakingOnThreshold: 0.025,
  speakingOffThreshold: 0.015,
  minSpeakingMs: 180,
  bassMaxHz: 250,
  midMaxHz: 2000,
  trebleMaxHz: 8000,
};

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function lerp(previous: number, next: number, smoothing: number): number {
  const s = clamp01(smoothing);
  return previous * s + next * (1 - s);
}

/**
 * RMS amplitude from a byte time-domain waveform (0-255, 128 = silence).
 * Returns a normalized value in 0..1.
 */
export function computeRms(timeDomain: Uint8Array): number {
  if (timeDomain.length === 0) return 0;
  let sumSquares = 0;
  for (let i = 0; i < timeDomain.length; i++) {
    const centered = (timeDomain[i] - 128) / 128;
    sumSquares += centered * centered;
  }
  return clamp01(Math.sqrt(sumSquares / timeDomain.length));
}

function hzToBin(hz: number, sampleRate: number, fftSize: number, maxBin: number): number {
  if (sampleRate <= 0 || fftSize <= 0) return 0;
  const raw = Math.round((hz * fftSize) / sampleRate);
  return Math.max(0, Math.min(maxBin, raw));
}

function averageFrequencyRange(
  frequencyData: Uint8Array,
  startBin: number,
  endBin: number,
): number {
  const start = Math.max(0, Math.min(frequencyData.length, startBin));
  const end = Math.max(start + 1, Math.min(frequencyData.length, endBin));
  let sum = 0;
  let count = 0;
  for (let i = start; i < end; i++) {
    sum += frequencyData[i];
    count++;
  }
  if (count === 0) return 0;
  // Byte frequency data is 0-255.
  return clamp01(sum / (count * 255));
}

/**
 * Compute normalized bass/mid/treble energies from byte frequency data.
 * Bin mapping is derived from the actual sample rate and FFT size so values are
 * stable across devices.
 */
export function computeBands(
  frequencyData: Uint8Array,
  sampleRate: number,
  fftSize: number,
  config: Pick<BotAudioVisualizerConfig, "bassMaxHz" | "midMaxHz" | "trebleMaxHz"> = DEFAULT_BOT_AUDIO_VISUALIZER_CONFIG,
): AudioBands {
  if (frequencyData.length === 0) return { bass: 0, mid: 0, treble: 0 };
  const maxBin = frequencyData.length; // exclusive upper bound
  const bassEnd = Math.max(1, hzToBin(config.bassMaxHz, sampleRate, fftSize, maxBin));
  const midEnd = Math.max(bassEnd + 1, hzToBin(config.midMaxHz, sampleRate, fftSize, maxBin));
  const trebleEnd = Math.max(midEnd + 1, hzToBin(config.trebleMaxHz, sampleRate, fftSize, maxBin));

  return {
    bass: averageFrequencyRange(frequencyData, 0, bassEnd),
    mid: averageFrequencyRange(frequencyData, bassEnd, midEnd),
    treble: averageFrequencyRange(frequencyData, midEnd, trebleEnd),
  };
}

export type SpeakingState = {
  isSpeaking: boolean;
  lastSpokeAtMs: number;
};

/**
 * Hysteresis-based speaking detection to avoid flicker during brief pauses.
 */
export function nextSpeakingState(
  prev: SpeakingState,
  rms: number,
  nowMs: number,
  config: Pick<BotAudioVisualizerConfig, "speakingOnThreshold" | "speakingOffThreshold" | "minSpeakingMs">,
): SpeakingState {
  const on = Math.max(0, config.speakingOnThreshold);
  const off = Math.min(on, Math.max(0, config.speakingOffThreshold));

  if (!prev.isSpeaking) {
    if (rms >= on) {
      return { isSpeaking: true, lastSpokeAtMs: nowMs };
    }
    return prev;
  }

  if (rms >= off) {
    return { isSpeaking: true, lastSpokeAtMs: nowMs };
  }

  if (nowMs - prev.lastSpokeAtMs < config.minSpeakingMs) {
    return prev;
  }

  return { isSpeaking: false, lastSpokeAtMs: prev.lastSpokeAtMs };
}

export function createEmptySnapshot(frequencyBinCount = 0): AudioAnalysisSnapshot {
  return {
    isAudioAvailable: false,
    isSpeaking: false,
    amplitude: 0,
    rms: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    frequencyData: new Uint8Array(frequencyBinCount),
    error: null,
  };
}
