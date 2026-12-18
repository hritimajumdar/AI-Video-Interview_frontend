import { useEffect, useMemo, useRef, useState } from "react";
import type { AudioAnalysisSnapshot } from "./botAudioAnalysis";
import {
  DEFAULT_SIRI_ORB_CONFIG,
  resolveOrbMode,
  type SiriOrbConfig,
  type SiriOrbMode,
  type SiriOrbVisualState,
} from "./orbAnimationConfig";
import { createOrbRenderer, type OrbRendererHandle } from "./SiriOrbCanvas";

export type SiriVoiceOrbProps = {
  /** Ref to live bot audio metrics (preferred for rAF reads, no React rerenders). */
  metricsRef?: React.RefObject<AudioAnalysisSnapshot | null | undefined>;
  /** Optional snapshot getter (same contract as Phase 1 hook). */
  getSnapshot?: () => AudioAnalysisSnapshot | null | undefined;
  /** Visual mode. Defaults to "idle". Preserved for backward compat. */
  mode?: SiriOrbMode;
  /**
   * Phase 3 agent visual state. When provided, takes precedence over `mode`.
   * Maps LiveKit agent lifecycle to orb visuals.
   */
  visualState?: SiriOrbVisualState | null;
  /** Container class name. */
  className?: string;
  /** Container inline style (width/height etc.). */
  style?: React.CSSProperties;
  /** Accessible label for the orb. */
  ariaLabel?: string;
  /** Optional config overrides. */
  config?: Partial<SiriOrbConfig>;
  /**
   * Optional external ref that receives the internal WebGL canvas element.
   * Exposed for the recording compositor (Phase 5) so it can draw the live orb
   * without coupling to component internals. Null when WebGL is unavailable.
   */
  canvasRef?: React.MutableRefObject<HTMLCanvasElement | null>;
};

function canUseWebGL(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function SiriVoiceOrb({
  metricsRef,
  getSnapshot,
  mode = "idle",
  visualState = null,
  className,
  style,
  ariaLabel = "AI voice orb",
  config,
  canvasRef: externalCanvasRef,
}: SiriVoiceOrbProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<OrbRendererHandle | null>(null);
  const metricsSourceRef = useRef({ metricsRef, getSnapshot });
  metricsSourceRef.current = { metricsRef, getSnapshot };

  const [webglOk, setWebglOk] = useState<boolean>(() => canUseWebGL());
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => prefersReducedMotion());

  const mergedConfig = useMemo(() => ({ ...DEFAULT_SIRI_ORB_CONFIG, ...(config ?? {}) }), [config]);
  const resolved = resolveOrbMode({ visualState, mode });

  // Listen for reduced-motion preference changes.
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReducedMotion(mql.matches);
    onChange();
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    }
    mql.addListener(onChange);
    return () => mql.removeListener(onChange);
  }, []);

  // Create/dispose renderer.
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || !webglOk) {
      if (externalCanvasRef) externalCanvasRef.current = null;
      return;
    }
    if (externalCanvasRef) externalCanvasRef.current = canvas;

    let handle: OrbRendererHandle | null = null;
    try {
      handle = createOrbRenderer({
        canvas,
        config: mergedConfig,
        mode,
        visualState,
        reducedMotion,
        metrics: {
          metricsRef: metricsSourceRef.current.metricsRef,
          getSnapshot: metricsSourceRef.current.getSnapshot,
        },
      });
      rendererRef.current = handle;
    } catch (err) {
      console.warn("[SiriVoiceOrb] WebGL renderer init failed, using fallback.", err);
      rendererRef.current = null;
      setWebglOk(false);
      return;
    }

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !handle) return;
      const { width, height } = entry.contentRect;
      const dpr = window.devicePixelRatio || 1;
      handle.resize(width, height, dpr);
    });
    ro.observe(container);

    // Initial size.
    const rect = container.getBoundingClientRect();
    handle.resize(rect.width || 200, rect.height || 200, window.devicePixelRatio || 1);

    return () => {
      ro.disconnect();
      handle?.dispose();
      if (rendererRef.current === handle) rendererRef.current = null;
      if (externalCanvasRef && externalCanvasRef.current === canvas) {
        externalCanvasRef.current = null;
      }
    };
    // mergedConfig identity changes only when config prop changes; mode/reducedMotion synced below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglOk, mergedConfig]);

  // Sync mode without recreating renderer.
  useEffect(() => {
    rendererRef.current?.setMode(mode);
  }, [mode]);

  // Sync visual state without recreating renderer.
  useEffect(() => {
    rendererRef.current?.setVisualState(visualState ?? null);
  }, [visualState]);

  // Sync reduced motion.
  useEffect(() => {
    rendererRef.current?.setReducedMotion(reducedMotion);
  }, [reducedMotion]);

  // Keep metrics source current (ref object identity is stable from hook, but getter may change).
  useEffect(() => {
    rendererRef.current?.setMetricsSource({ metricsRef, getSnapshot });
  }, [metricsRef, getSnapshot]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        overflow: "hidden",
        borderRadius: "50%",
        background:
          "radial-gradient(60% 60% at 40% 35%, rgba(77,232,255,0.25), rgba(26,75,255,0.12) 45%, rgba(15,23,61,0.0) 75%)",
        ...style,
      }}
      role="img"
      aria-label={ariaLabel}
      data-orb-mode={mode}
      data-orb-visual-state={visualState ?? undefined}
      data-orb-resolved={resolved}
      data-orb-renderer={webglOk ? "webgl" : "fallback"}
    >
      {webglOk ? (
        <canvas
          ref={canvasRef}
          style={{ width: "100%", height: "100%", display: "block" }}
        />
      ) : (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: "10%",
            borderRadius: "50%",
            background:
              "radial-gradient(65% 65% at 35% 30%, #7df2ff 0%, #4a7dff 28%, #7a4bff 52%, #ff4fd8 78%, #1a1f4a 100%)",
            boxShadow: "0 0 40px rgba(77,232,255,0.35), 0 0 80px rgba(139,92,246,0.25)",
            transform: resolved === "disconnected" ? "scale(0.96)" : "scale(1)",
            opacity: resolved === "disconnected" ? 0.35 : resolved === "connecting" ? 0.75 : 1,
            transition: "transform 300ms ease, opacity 300ms ease",
          }}
        />
      )}
      {/* Subtle outer halo for depth (works for both WebGL and fallback) */}
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: "50%",
          boxShadow:
            "inset 0 0 30px rgba(77,232,255,0.12), inset 0 0 60px rgba(139,92,246,0.10)",
          pointerEvents: "none",
        }}
      />
    </div>
  );
}

export default SiriVoiceOrb;
