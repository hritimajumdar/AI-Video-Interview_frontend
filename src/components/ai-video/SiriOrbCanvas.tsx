import {
  Color,
  Mesh,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  WebGLRenderer,
} from "three";
import type { AudioAnalysisSnapshot } from "./botAudioAnalysis";
import {
  DEFAULT_SIRI_ORB_CONFIG,
  clamp01,
  hexToRgb01,
  lerp,
  resolveOrbMode,
  type SiriOrbConfig,
  type SiriOrbMode,
  type SiriOrbResolvedMode,
  type SiriOrbVisualState,
} from "./orbAnimationConfig";
import orbVertexShader from "./shaders/orbVertexShader.glsl?raw";
import orbFragmentShader from "./shaders/orbFragmentShader.glsl?raw";

export type OrbMetricsSource = {
  metricsRef?: React.RefObject<AudioAnalysisSnapshot | null | undefined>;
  getSnapshot?: () => AudioAnalysisSnapshot | null | undefined;
};

export type OrbRendererOptions = {
  canvas: HTMLCanvasElement;
  config?: Partial<SiriOrbConfig>;
  mode?: SiriOrbMode;
  /** Phase 3: agent visual state. When provided, takes precedence over mode. */
  visualState?: SiriOrbVisualState | null;
  metrics?: OrbMetricsSource;
  reducedMotion?: boolean;
};

export type OrbRendererHandle = {
  setMode: (mode: SiriOrbMode) => void;
  /** Phase 3: update the agent visual state without recreating the renderer. */
  setVisualState: (state: SiriOrbVisualState | null | undefined) => void;
  setMetricsSource: (metrics: OrbMetricsSource) => void;
  setReducedMotion: (value: boolean) => void;
  resize: (width: number, height: number, dpr: number) => void;
  dispose: () => void;
};

type SmoothedMetrics = {
  amplitude: number;
  rms: number;
  bass: number;
  mid: number;
  treble: number;
  speaking: number;
};

const EMPTY_SNAPSHOT: AudioAnalysisSnapshot = {
  isAudioAvailable: false,
  isSpeaking: false,
  amplitude: 0,
  rms: 0,
  bass: 0,
  mid: 0,
  treble: 0,
  frequencyData: new Uint8Array(0),
  error: null,
};

function readSnapshot(source: OrbMetricsSource | undefined): AudioAnalysisSnapshot {
  if (!source) return EMPTY_SNAPSHOT;
  const snap = source.getSnapshot?.() ?? source.metricsRef?.current;
  return snap ?? EMPTY_SNAPSHOT;
}

export function createOrbRenderer(options: OrbRendererOptions): OrbRendererHandle {
  const cfg: SiriOrbConfig = { ...DEFAULT_SIRI_ORB_CONFIG, ...(options.config ?? {}) };

  let mode: SiriOrbMode = options.mode ?? "idle";
  let visualState: SiriOrbVisualState | null | undefined = options.visualState ?? null;
  let metricsSource: OrbMetricsSource = options.metrics ?? {};
  let reducedMotion = options.reducedMotion ?? false;
  let disposed = false;
  let rafId = 0;
  let contextLost = false;

  const scene = new Scene();
  const camera = new PerspectiveCamera(45, 1, 0.1, 20);
  camera.position.set(0, 0, 3.2);

  const renderer = new WebGLRenderer({
    canvas: options.canvas,
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
    // Preserve the drawing buffer so the recording compositor can drawImage()
    // this canvas into its 2D context. The orb is small (<=240px at 2x DPR),
    // so the extra GPU memory/overhead is negligible.
    preserveDrawingBuffer: true,
  });
  renderer.setClearColor(0x000000, 0);

  const palette = cfg.palette;
  const uniforms = {
    uTime: { value: 0 },
    uAmplitude: { value: 0 },
    uRms: { value: 0 },
    uBass: { value: 0 },
    uMid: { value: 0 },
    uTreble: { value: 0 },
    uSpeaking: { value: 0 },
    uIdle: { value: 1 },
    uDim: { value: 1 },
    uResolution: { value: new Vector2(1, 1) },
    uPixelRatio: { value: 1 },
    uColorCore: { value: new Color(...hexToRgb01(palette.core)) },
    uColorCyan: { value: new Color(...hexToRgb01(palette.cyan)) },
    uColorViolet: { value: new Color(...hexToRgb01(palette.violet)) },
    uColorMagenta: { value: new Color(...hexToRgb01(palette.magenta)) },
    uColorHighlight: { value: new Color(...hexToRgb01(palette.highlight)) },
  };

  const material = new ShaderMaterial({
    uniforms,
    vertexShader: orbVertexShader,
    fragmentShader: orbFragmentShader,
    transparent: true,
  });

  const geometry = new SphereGeometry(cfg.radius, cfg.segments, cfg.segments);
  const mesh = new Mesh(geometry, material);
  scene.add(mesh);

  // Glow is handled in-fragment for performance (no extra passes).

  const smoothed: SmoothedMetrics = {
    amplitude: 0,
    rms: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    speaking: 0,
  };
  let smoothedDim = 1;
  let smoothedIdle = 1;

  let lastTimeMs = 0;
  let startMs = 0;

  const resolvedMode = (): SiriOrbResolvedMode => resolveOrbMode({ visualState, mode });

  const applySize = (width: number, height: number, dpr: number) => {
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    const safeDpr = Math.min(cfg.maxDpr, Math.max(1, dpr || 1));
    renderer.setPixelRatio(safeDpr);
    renderer.setSize(safeW, safeH, false);
    camera.aspect = safeW / safeH;
    camera.updateProjectionMatrix();
    uniforms.uResolution.value.set(safeW, safeH);
    uniforms.uPixelRatio.value = safeDpr;
  };

  // Initial size (caller should also call resize).
  applySize(options.canvas.clientWidth || 200, options.canvas.clientHeight || 200, window.devicePixelRatio || 1);

  const onContextLost = (event: Event) => {
    event.preventDefault();
    contextLost = true;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const onContextRestored = () => {
    contextLost = false;
    if (!disposed) schedule();
  };

  options.canvas.addEventListener("webglcontextlost", onContextLost as EventListener, false);
  options.canvas.addEventListener("webglcontextrestored", onContextRestored as EventListener, false);

  const updateMetrics = (dt: number, elapsed: number) => {
    const snap = readSnapshot(metricsSource);
    const m = resolvedMode();
    const isDisabled = m === "disabled";
    const isSpeakingMode = m === "speaking";
    const isConnecting = m === "connecting";
    const isThinking = m === "thinking";
    const isDisconnected = m === "disconnected";
    const isListening = m === "idle" || m === "listening";

    let targetAmp = 0;
    let targetRms = 0;
    let targetBass = 0;
    let targetMid = 0;
    let targetTreble = 0;
    let targetSpeaking = 0;
    let targetDim = 1;
    let targetIdle = 1;

    if (isDisabled) {
      targetDim = 0.55;
      targetIdle = 1;
    } else if (isDisconnected) {
      // Fade out / dim. No motion, no audio reactivity.
      targetDim = 0.2;
      targetIdle = 1;
    } else if (isConnecting) {
      // Slow gentle pulse/glow. No speaking deformation.
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 1.2);
      const pulse2 = 0.5 + 0.5 * Math.sin(elapsed * 0.7 + 0.8);
      targetAmp = 0.06 + pulse * 0.08;
      targetRms = 0.05 + pulse * 0.06;
      targetBass = 0.08 + pulse2 * 0.08;
      targetMid = 0.04 + pulse * 0.05;
      targetTreble = 0.02 + pulse2 * 0.03;
      targetSpeaking = 0.08 + pulse * 0.12;
      targetDim = 0.85;
      targetIdle = 1;
    } else if (isThinking) {
      // Distinct "processing" swirl/pulse: a bit more energy than listening,
      // but clearly not speech-reactive. No audio reactivity.
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.0);
      const swirl = 0.5 + 0.5 * Math.sin(elapsed * 1.3 + 1.1);
      targetAmp = 0.1 + pulse * 0.1;
      targetRms = 0.08 + pulse * 0.08;
      targetBass = 0.12 + swirl * 0.14;
      targetMid = 0.1 + pulse * 0.16;
      targetTreble = 0.06 + swirl * 0.12;
      targetSpeaking = 0.2 + pulse * 0.2;
      targetDim = 1;
      targetIdle = 0.7;
    } else if (isSpeakingMode) {
      // Full audio-reactive speaking.
      const reactivity = 1;
      targetAmp = clamp01(snap.amplitude) * reactivity;
      targetRms = clamp01(snap.rms) * reactivity;
      targetBass = clamp01(snap.bass) * reactivity;
      targetMid = clamp01(snap.mid) * reactivity;
      targetTreble = clamp01(snap.treble) * reactivity;
      const speakingSignal = snap.isSpeaking ? 1 : clamp01(snap.rms) > 0.015 ? 0.6 : 0;
      targetSpeaking = speakingSignal * reactivity;
      targetDim = 1;
      targetIdle = 0.35;
    } else if (isListening) {
      // Calm idle/listening with a very gentle response to ambient metrics.
      const reactivity = 0.25;
      targetAmp = clamp01(snap.amplitude) * reactivity;
      targetRms = clamp01(snap.rms) * reactivity;
      targetBass = clamp01(snap.bass) * reactivity;
      targetMid = clamp01(snap.mid) * reactivity;
      targetTreble = clamp01(snap.treble) * reactivity;
      const speakingSignal = snap.isSpeaking ? 1 : clamp01(snap.rms) > 0.015 ? 0.6 : 0;
      targetSpeaking = speakingSignal * reactivity;
      targetDim = 1;
      targetIdle = 1.0;
    }

    // Frame-rate independent smoothing.
    const k = 1 - Math.pow(1 - cfg.metricSmoothing, Math.max(1, dt * 60));
    smoothed.amplitude = lerp(smoothed.amplitude, targetAmp, k);
    smoothed.rms = lerp(smoothed.rms, targetRms, k);
    smoothed.bass = lerp(smoothed.bass, targetBass, k);
    smoothed.mid = lerp(smoothed.mid, targetMid, k);
    smoothed.treble = lerp(smoothed.treble, targetTreble, k);
    smoothed.speaking = lerp(smoothed.speaking, targetSpeaking, k);
    smoothedDim = lerp(smoothedDim, targetDim, k);
    smoothedIdle = lerp(smoothedIdle, targetIdle, k);

    uniforms.uAmplitude.value = smoothed.amplitude;
    uniforms.uRms.value = smoothed.rms;
    uniforms.uBass.value = smoothed.bass;
    uniforms.uMid.value = smoothed.mid;
    uniforms.uTreble.value = smoothed.treble;
    uniforms.uSpeaking.value = smoothed.speaking;
    uniforms.uDim.value = smoothedDim;
    uniforms.uIdle.value = smoothedIdle;
  };

  const renderFrame = (timeMs: number) => {
    if (disposed || contextLost) return;
    if (!startMs) startMs = timeMs;
    const dt = lastTimeMs ? Math.min(0.05, (timeMs - lastTimeMs) / 1000) : 1 / 60;
    lastTimeMs = timeMs;

    const elapsed = (timeMs - startMs) / 1000;
    const m = resolvedMode();
    // Speed: disconnected/disabled stop, connecting is slow, thinking a bit quicker, speaking fastest.
    let speed = cfg.idleSpeed;
    if (m === "speaking") speed = cfg.speakingSpeed;
    else if (m === "thinking") speed = cfg.idleSpeed * 1.6;
    else if (m === "connecting") speed = cfg.idleSpeed * 0.7;
    else if (m === "disconnected" || m === "disabled") speed = 0;
    if (reducedMotion) speed = 0;
    // Advance time manually so reduced-motion can be static.
    uniforms.uTime.value += dt * speed;

    // Add a tiny baseline time for initial shape even when "static".
    if (reducedMotion && uniforms.uTime.value === 0) {
      uniforms.uTime.value = 0.001;
    }

    updateMetrics(dt, elapsed);

    // Gentle rotation for life (disabled/disconnected/reduced-motion: none).
    if (!reducedMotion && m !== "disabled" && m !== "disconnected") {
      const rotSpeed = m === "thinking" ? 0.18 : m === "speaking" ? 0.14 : 0.12;
      mesh.rotation.y = elapsed * rotSpeed;
      mesh.rotation.x = Math.sin(elapsed * 0.2) * 0.06;
    }

    renderer.render(scene, camera);
  };

  const shouldAnimate = () => {
    if (disposed || contextLost || reducedMotion) return false;
    const m = resolvedMode();
    if (m === "disabled") return false;
    if (m === "disconnected") return smoothedDim > 0.205; // animate fade, then stop
    return true;
  };

  const tick = (timeMs: number) => {
    if (disposed || contextLost) return;
    renderFrame(timeMs);
    if (shouldAnimate()) {
      rafId = requestAnimationFrame(tick);
    } else {
      rafId = 0;
    }
  };

  const schedule = () => {
    if (rafId || disposed || contextLost) return;
    if (shouldAnimate()) {
      rafId = requestAnimationFrame(tick);
    } else {
      // Render a single static frame (disabled or reduced motion).
      renderFrame(performance.now());
    }
  };

  // Render initial frame.
  schedule();

  const setMode = (nextMode: SiriOrbMode) => {
    mode = nextMode;
    // Keep visualState as-is only if it was never set; if caller uses mode API,
    // visualState may still be authoritative. We don't clear it here.
    if (!shouldAnimate()) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      renderFrame(performance.now());
      return;
    }
    schedule();
  };

  const setVisualState = (next: SiriOrbVisualState | null | undefined) => {
    visualState = next ?? null;
    if (!shouldAnimate()) {
      // Still render a frame so the fade/transition target is applied.
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      renderFrame(performance.now());
      return;
    }
    schedule();
  };

  const setMetricsSource = (next: OrbMetricsSource) => {
    metricsSource = next;
  };

  const setReducedMotion = (value: boolean) => {
    reducedMotion = value;
    if (!shouldAnimate()) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      renderFrame(performance.now());
      return;
    }
    schedule();
  };

  const resize = (width: number, height: number, dpr: number) => {
    if (disposed) return;
    applySize(width, height, dpr);
    if (!shouldAnimate()) {
      renderFrame(performance.now());
    }
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    options.canvas.removeEventListener("webglcontextlost", onContextLost as EventListener, false);
    options.canvas.removeEventListener("webglcontextrestored", onContextRestored as EventListener, false);
    scene.remove(mesh);
    geometry.dispose();
    material.dispose();
    renderer.dispose();
    // Force context loss for aggressive cleanup in some browsers.
    const lose = renderer.getContext()?.getExtension?.("WEBGL_lose_context");
    lose?.loseContext?.();
  };

  return { setMode, setVisualState, setMetricsSource, setReducedMotion, resize, dispose };
}
