# Research — 2026-12-18-ui-siri-voice-orb

## Stack (confirmed)

- Vite 5.4.19 + React 18.3.1 + TypeScript 5.8.3 (`tsconfig strict: false`, `noEmit`).
- Styling: Tailwind 3.4.17 present; ai-video components mostly use inline styles; web-call uses plain CSS (`src/components/web-call/styles.css`).
- Router: react-router-dom v6 (`src/App.tsx` routes: `/`, `/ai-video-interview/:token`, `*` redirect).
- No test runner, no vitest/jest config, no existing *.test.* files.
- No Three.js / R3F. No GLSL loader/plugin. No `vite-env.d.ts`.
- Alias: `@/*` -> `src/*`.

## Relevant existing code (read)

- `src/components/ai-video/botAudioAnalysis.ts` — pure metrics (RMS/bands/speaking hysteresis). Exports `AudioAnalysisSnapshot` (has `amplitude,rms,bass,mid,treble,isSpeaking,frequencyData,isAudioAvailable,error`), `clamp01`, `lerp`, config/defaults.
- `src/components/ai-video/useBotAudioVisualizer.ts` — Phase 1 hook. Returns `{ isAudioAvailable,isSpeaking,amplitude,rms,bass,mid,treble,frequencyData,error,status,metricsRef,getSnapshot }`. Metrics updated in rAF via `metricsRef.current` (no per-frame React state). Reads only remote agent audio track; does not connect to destination; cleans up.
- `src/components/ai-video/AiVideoLiveRoom.tsx` — currently renders Pratiksha video PiP (talking/listening clips). No orb. Uses inline styles. Must remain unchanged.
- `src/pages/AiVideoInterviewPage.tsx` — owns LiveKit room lifecycle; passes localStream/session/opfsKey/recorder. Must remain unchanged.
- `src/App.tsx` — simple Routes; safe place to add an isolated dev preview route (no interview lifecycle impact).

## Reuse inventory

- Reuse `AudioAnalysisSnapshot` type from `./botAudioAnalysis` for the orb's metrics input (no duplicated type).
- Reuse `clamp01`/`lerp` pattern (or small local helpers) — keep orb self-contained but consistent.
- No existing 3D/canvas/animation component to extend.

## Structure decision

AGENTS "Project structure" section is empty. New files will be placed under the existing `src/components/ai-video/` area (consistent with current feature grouping) with a small `shaders/` subfolder as suggested. No folder move/refactor.

## Build baseline (to confirm during implementation)

- Scripts: `npm run dev`, `npm run build` (`vite build`), `npm run preview`. No typecheck script; use `npx tsc --noEmit`.
- Known risk: `strict: false` but we should not introduce type errors.

## Design read (Step 1)

- **Product/user:** Recruiter-facing AI video interview product; candidate sees the interviewer presence. Orb will sit inside a small circular PiP (80-120px) on a dark navy/black interview UI — must read clearly at small size and feel premium/trustworthy.
- **Job of this screen/component:** Communicate "the AI is alive/listening/speaking" through a calm, high-quality, audio-reactive presence. Not a gimmick.
- **Mood:** calm, premium, alive.

Dials (component, PiP context): Variance 5 (distinctive but not weird), Motion 5 (fluid organic, not chaotic), Density 2 (single focused object).

## Design directions (2–3)

A. **Aurora Core (recommended)** — balanced blue/cyan/violet with magenta rim accents. Cool luminous core, warm magenta fresnel edge only on peaks. Reads "Siri-like" and professional; works at small PiP size. Motion: smooth breathing idle + clear speaking swell.
B. **Cyan Glass** — cooler palette (deep blue -> cyan -> white-cyan highlights), minimal magenta. More "tech/clinical", very clean, slightly less playful.
C. **Plasma Bloom** — stronger magenta/violet presence with cyan highlights. More expressive/dramatic; risks feeling less neutral for interviews.

Recommendation: **A Aurora Core** — matches requested palette, highest clarity at small size, premium without distraction.

## Risks / notes

- `.glsl` raw imports need a TS declaration (`src/vite-env.d.ts` or `src/types/glsl.d.ts`) since none exists; Vite handles `?raw` natively (no plugin dep).
- `three` ships its own types in modern versions; avoid installing conflicting `@types/three` unless needed.
- No test runner exists; adding vitest is dev-only but touches package.json/scripts (needs approval). Pure math can also be verified by typecheck/build + manual preview.
- WebGL unavailable in some environments -> need DOM/CSS fallback.
- Reduced motion -> render a calm static/slow frame. 
