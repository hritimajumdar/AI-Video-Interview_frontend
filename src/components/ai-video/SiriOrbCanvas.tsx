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
  type SiriOrbConfig,
  type SiriOrbMode,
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
  metrics?: OrbMetricsSource;
  reducedMotion?: boolean;
};

export type OrbRendererHandle = {
  setMode: (mode: SiriOrbMode) => void;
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

  let lastTimeMs = 0;
  let startMs = 0;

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

  const updateMetrics = (dt: number) => {
    const snap = readSnapshot(metricsSource);
    const isDisabled = mode === "disabled";
    const isSpeakingMode = mode === "speaking";

    // In idle mode we keep only a very gentle response (orb stays alive but calm).
    const reactivity = isDisabled ? 0 : isSpeakingMode ? 1 : 0.25;
    const targetAmp = isDisabled ? 0 : clamp01(snap.amplitude) * reactivity;
    const targetRms = isDisabled ? 0 : clamp01(snap.rms) * reactivity;
    const targetBass = isDisabled ? 0 : clamp01(snap.bass) * reactivity;
    const targetMid = isDisabled ? 0 : clamp01(snap.mid) * reactivity;
    const targetTreble = isDisabled ? 0 : clamp01(snap.treble) * reactivity;
    const speakingSignal = snap.isSpeaking ? 1 : clamp01(snap.rms) > 0.015 ? 0.6 : 0;
    const targetSpeaking = isDisabled ? 0 : speakingSignal * reactivity;

    // Frame-rate independent smoothing.
    const k = 1 - Math.pow(1 - cfg.metricSmoothing, Math.max(1, dt * 60));
    smoothed.amplitude = lerp(smoothed.amplitude, targetAmp, k);
    smoothed.rms = lerp(smoothed.rms, targetRms, k);
    smoothed.bass = lerp(smoothed.bass, targetBass, k);
    smoothed.mid = lerp(smoothed.mid, targetMid, k);
    smoothed.treble = lerp(smoothed.treble, targetTreble, k);
    smoothed.speaking = lerp(smoothed.speaking, targetSpeaking, k);

    uniforms.uAmplitude.value = smoothed.amplitude;
    uniforms.uRms.value = smoothed.rms;
    uniforms.uBass.value = smoothed.bass;
    uniforms.uMid.value = smoothed.mid;
    uniforms.uTreble.value = smoothed.treble;
    uniforms.uSpeaking.value = smoothed.speaking;

    uniforms.uIdle.value = isSpeakingMode ? 0.35 : 1.0;
  };

  const renderFrame = (timeMs: number) => {
    if (disposed || contextLost) return;
    if (!startMs) startMs = timeMs;
    const dt = lastTimeMs ? Math.min(0.05, (timeMs - lastTimeMs) / 1000) : 1 / 60;
    lastTimeMs = timeMs;

    const elapsed = (timeMs - startMs) / 1000;
    // Speed: idle is slow, speaking is a bit faster; reduced motion freezes time progression.
    const speed = reducedMotion ? 0 : mode === "speaking" ? cfg.speakingSpeed : cfg.idleSpeed;
    // Advance time manually so reduced-motion can be static.
    uniforms.uTime.value += dt * speed;

    // Add a tiny baseline time for initial shape even when "static".
    if (reducedMotion && uniforms.uTime.value === 0) {
      uniforms.uTime.value = 0.001;
    }

    updateMetrics(dt);

    // Gentle rotation for life (disabled/reduced-motion: none).
    if (!reducedMotion && mode !== "disabled") {
      mesh.rotation.y = elapsed * 0.12;
      mesh.rotation.x = Math.sin(elapsed * 0.2) * 0.06;
    }

    renderer.render(scene, camera);
  };

  const shouldAnimate = () => !disposed && !contextLost && !reducedMotion && mode !== "disabled";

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
    // If switching to disabled or reduced-motion, ensure we render once then stop.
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

  return { setMode, setMetricsSource, setReducedMotion, resize, dispose };
}
