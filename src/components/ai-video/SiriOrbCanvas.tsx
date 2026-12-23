import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  CustomBlending,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  Points,
  Scene,
  ShaderMaterial,
  WebGLRenderer,
} from "three";
import type { AudioAnalysisSnapshot } from "./botAudioAnalysis";
import {
  orbTargets,
  resolveOrbMode,
  type SiriOrbMode,
  type SiriOrbResolvedMode,
  type SiriOrbVisualState,
} from "./orbAnimationConfig";
import orbCommon from "./shaders/orbCommon.glsl?raw";
import orbFragmentShader from "./shaders/orbFragmentShader.glsl?raw";
import orbDustVertexShader from "./shaders/orbDustVertexShader.glsl?raw";

const MAX_DPR = 2;
/** The picture-in-picture is small, so draw at least this many pixels and let the browser scale down. */
const MIN_CANVAS_PX = 360;
const DUST_COUNT = 5200;
const TURN = Math.PI * 2;

const QUAD_VERTEX_SHADER = `varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DUST_FRAGMENT_SHADER = `precision highp float;
varying vec3 vC;
varying float vA;
void main() {
  float a = smoothstep(0.5, 0.08, length(gl_PointCoord - 0.5)) * vA;
  gl_FragColor = vec4(vC * a, a * 0.6);
}`;

/** Evenly spread points on a unit sphere, each with a random seed for size and drift. */
function createDustGeometry(): BufferGeometry {
  const positions = new Float32Array(DUST_COUNT * 3);
  const seeds = new Float32Array(DUST_COUNT);
  for (let i = 0; i < DUST_COUNT; i++) {
    const y = 1 - (2 * (i + 0.5)) / DUST_COUNT;
    const ring = Math.sqrt(1 - y * y);
    const angle = i * 2.399963 + Math.random() * 0.5;
    positions.set([Math.cos(angle) * ring, y, Math.sin(angle) * ring], i * 3);
    seeds[i] = Math.random();
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("seed", new BufferAttribute(seeds, 1));
  return geometry;
}

export type OrbMetricsSource = {
  metricsRef?: React.RefObject<AudioAnalysisSnapshot | null | undefined>;
  getSnapshot?: () => AudioAnalysisSnapshot | null | undefined;
};

export type OrbRendererOptions = {
  canvas: HTMLCanvasElement;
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
  let mode: SiriOrbMode = options.mode ?? "idle";
  let visualState: SiriOrbVisualState | null | undefined = options.visualState ?? null;
  let metricsSource: OrbMetricsSource = options.metrics ?? {};
  let reducedMotion = options.reducedMotion ?? false;
  let disposed = false;
  let rafId = 0;
  let contextLost = false;

  const scene = new Scene();
  // Both shaders write clip-space positions directly, so the camera is only a placeholder.
  const camera = new Camera();

  const renderer = new WebGLRenderer({
    canvas: options.canvas,
    antialias: false,
    alpha: true,
    powerPreference: "high-performance",
    // Preserve the drawing buffer so the recording compositor can drawImage()
    // this canvas into its 2D context. The orb is small,
    // so the extra GPU memory/overhead is negligible.
    preserveDrawingBuffer: true,
  });
  renderer.setClearColor(0x000000, 0);

  const uniforms = {
    uTime: { value: 0 },
    uVoice: { value: 0 },
    uLevel: { value: 0 },
    uBass: { value: 0 },
    uSun: { value: 0 },
    uDim: { value: 1 },
    uPointScale: { value: 1 },
  };

  const body = new Mesh(
    new PlaneGeometry(2, 2),
    new ShaderMaterial({
      uniforms,
      vertexShader: QUAD_VERTEX_SHADER,
      fragmentShader: orbCommon + orbFragmentShader,
      transparent: true,
      depthTest: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
    }),
  );
  const dust = new Points(
    createDustGeometry(),
    new ShaderMaterial({
      uniforms,
      vertexShader: orbCommon + orbDustVertexShader,
      fragmentShader: DUST_FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneFactor,
    }),
  );
  dust.renderOrder = 1;
  for (const object of [body, dust]) {
    object.frustumCulled = false;
    scene.add(object);
  }

  let lastTimeMs = 0;
  let startMs = 0;

  const resolvedMode = (): SiriOrbResolvedMode => resolveOrbMode({ visualState, mode });

  const applySize = (width: number, height: number, dpr: number) => {
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    const pixelRatio = Math.max(MIN_CANVAS_PX / safeW, Math.min(MAX_DPR, Math.max(1, dpr || 1)));
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(safeW, safeH, false);
    uniforms.uPointScale.value = Math.max(1, (safeW * pixelRatio) / 440);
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

  const renderFrame = (timeMs: number) => {
    if (disposed || contextLost) return;
    if (!startMs) startMs = timeMs;
    const dt = lastTimeMs ? Math.min(0.05, (timeMs - lastTimeMs) / 1000) : 1 / 60;
    lastTimeMs = timeMs;

    const m = resolvedMode();
    // A still frame uses a fixed voice level instead of whatever the last syllable was.
    const metrics = reducedMotion ? { amplitude: 0.15, bass: 0.5 } : readSnapshot(metricsSource);
    const target = orbTargets(m, metrics, reducedMotion ? 0 : (timeMs - startMs) / 1000);

    if (reducedMotion || m === "disabled") {
      // Only one frame is drawn, so jump straight to the target.
      uniforms.uLevel.value = target.level;
      uniforms.uBass.value = target.bass;
      uniforms.uDim.value = target.dim;
      uniforms.uSun.value = 0;
      renderer.render(scene, camera);
      return;
    }

    // Fast attack and slow release, so syllables hit crisply and fade softly.
    const ease = (uniform: { value: number }, to: number, attack: number, release: number) => {
      uniform.value += (to - uniform.value) * (1 - Math.exp(-dt * (to > uniform.value ? attack : release)));
    };
    ease(uniforms.uLevel, target.level, 30, 12);
    ease(uniforms.uBass, target.bass, 14, 6);
    ease(uniforms.uDim, target.dim, 6, 6);

    uniforms.uTime.value += dt * target.speed;
    if (target.speed > 0) uniforms.uVoice.value += dt * (0.6 + 2.2 * uniforms.uLevel.value);

    // The sunrise circles the orb while thinking, then carries on round to its resting place.
    const sun = uniforms.uSun;
    if (m === "thinking") sun.value += dt * 1.5;
    else ease(sun, Math.ceil(sun.value / TURN - 0.02) * TURN, 2.2, 2.2);

    renderer.render(scene, camera);
  };

  const shouldAnimate = () => {
    if (disposed || contextLost || reducedMotion) return false;
    const m = resolvedMode();
    if (m === "disabled") return false;
    if (m === "disconnected") return uniforms.uDim.value > 0.205; // animate fade, then stop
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
    for (const object of [body, dust]) {
      object.geometry.dispose();
      object.material.dispose();
    }
    renderer.dispose();
    // Do not force a context loss here: React StrictMode remounts on the same canvas.
  };

  return { setMode, setVisualState, setMetricsSource, setReducedMotion, resize, dispose };
}
