import { useEffect, useRef, useState } from "react";
import { SiriVoiceOrb } from "@/components/ai-video/SiriVoiceOrb";
import type { AudioAnalysisSnapshot } from "@/components/ai-video/botAudioAnalysis";
import type { SiriOrbVisualState } from "@/components/ai-video/orbAnimationConfig";

function makeSnapshot(overrides: Partial<AudioAnalysisSnapshot> = {}): AudioAnalysisSnapshot {
  return {
    isAudioAvailable: true,
    isSpeaking: false,
    amplitude: 0,
    rms: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    frequencyData: new Uint8Array(0),
    error: null,
    ...overrides,
  };
}

export default function OrbPreviewPage() {
  const [mode, setMode] = useState<SiriOrbVisualState>("listening");
  const [simulateSpeaking, setSimulateSpeaking] = useState(false);
  const metricsRef = useRef<AudioAnalysisSnapshot>(makeSnapshot());
  const rafRef = useRef(0);

  useEffect(() => {
    const tick = (t: number) => {
      rafRef.current = requestAnimationFrame(tick);
      const sec = t / 1000;
      if (simulateSpeaking) {
        // Synthetic speech-like envelope: bursts of energy with varying bands.
        const phrase = (Math.sin(sec * 0.55) + 1) / 2; // slow phrase envelope
        const syllable = Math.max(0, Math.sin(sec * 7.5)) * Math.max(0, Math.sin(sec * 3.2));
        const energy = phrase * (0.25 + 0.75 * syllable);
        const bass = 0.25 + 0.55 * energy * (0.7 + 0.3 * Math.sin(sec * 2.1));
        const mid = 0.15 + 0.7 * energy * (0.6 + 0.4 * Math.sin(sec * 4.3 + 0.4));
        const treble = 0.08 + 0.55 * energy * (0.5 + 0.5 * Math.sin(sec * 9.5 + 1.1));
        const rms = (bass * 0.45 + mid * 0.35 + treble * 0.2) * (0.8 + 0.2 * Math.sin(sec * 11));
        const amplitude = Math.min(1, rms * 1.2 + energy * 0.2);
        metricsRef.current = makeSnapshot({
          isAudioAvailable: true,
          isSpeaking: energy > 0.08,
          amplitude: amplitude * 0.25, // Real speech RMS peaks near 0.25.
          rms,
          bass,
          mid,
          treble,
        });
      } else {
        // Silent but available (idle breathing only).
        const prev = metricsRef.current;
        const decay = (v: number) => v * 0.92;
        metricsRef.current = makeSnapshot({
          isAudioAvailable: true,
          isSpeaking: false,
          amplitude: decay(prev.amplitude),
          rms: decay(prev.rms),
          bass: decay(prev.bass),
          mid: decay(prev.mid),
          treble: decay(prev.treble),
        });
      }
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [simulateSpeaking]);

  useEffect(() => {
    if (simulateSpeaking) setMode("speaking");
  }, [simulateSpeaking]);

  return (
    <main
      style={{
        minHeight: "100vh",
        background: "radial-gradient(ellipse at top, #14264d 0%, #0a1224 45%, #050912 100%)",
        color: "#e2e8f0",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 24,
        padding: 24,
        fontFamily: "Inter, Arial, sans-serif",
      }}
    >
      <div style={{ textAlign: "center" }}>
        <p style={{ margin: 0, fontSize: 12, letterSpacing: 2, textTransform: "uppercase", color: "#8fb0d8" }}>
          Preview
        </p>
        <h1 style={{ margin: "8px 0 0", fontSize: 28, fontWeight: 700 }}>Interviewer orb</h1>
        <p style={{ margin: "8px 0 0", color: "#9fb2cc", fontSize: 14 }}>
          Reusable 3D orb driven by bot-audio metrics (synthetic simulation here).
        </p>
      </div>

      <div
        style={{
          width: "min(320px, 70vw)",
          aspectRatio: "1 / 1",
          borderRadius: "50%",
          padding: 10,
          background: "radial-gradient(circle at 30% 25%, rgba(77,232,255,0.08), rgba(0,0,0,0) 60%)",
        }}
      >
        <SiriVoiceOrb
          metricsRef={metricsRef}
          visualState={mode}
          ariaLabel="AI voice orb preview"
          style={{ width: "100%", height: "100%" }}
        />
      </div>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
        {(["connecting", "listening", "thinking", "speaking", "disconnected"] as SiriOrbVisualState[]).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => { setMode(m); if (m !== "speaking") setSimulateSpeaking(false); }}
            style={{
              padding: "10px 16px",
              borderRadius: 10,
              border: "1px solid rgba(255,255,255,0.16)",
              background: mode === m ? "#4de8ff" : "rgba(255,255,255,0.06)",
              color: mode === m ? "#08111f" : "#e2e8f0",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {m}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setSimulateSpeaking((v) => !v)}
          style={{
            padding: "10px 16px",
            borderRadius: 10,
            border: "1px solid rgba(255,255,255,0.16)",
            background: simulateSpeaking ? "#a78bfa" : "rgba(255,255,255,0.06)",
            color: simulateSpeaking ? "#08111f" : "#e2e8f0",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {simulateSpeaking ? "Simulating speech (on)" : "Simulate speech"}
        </button>
      </div>

      <p style={{ margin: 0, fontSize: 12, color: "#7f95b3" }}>
        Mode: <strong style={{ color: "#cfe3fb" }}>{mode}</strong> · Metrics: synthetic ref (no mic, no LiveKit)
      </p>
    </main>
  );
}
