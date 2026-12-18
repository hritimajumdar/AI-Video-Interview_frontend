# Tasks — 2026-12-18-ui-siri-voice-orb

**Status:** approved (2026-12-18, by user — defaults: preview route Yes, disabled=static, vitest minimal, direction A Aurora Core)

## Goal

Build a reusable, premium Siri-inspired 3D voice orb (Three.js + custom GLSL) that reads Phase 1 bot-audio metrics (`metricsRef`/`getSnapshot`) and animates in real time. No interview UI replacement (Phase 3).

## Skill chain

`hirebot-fe-workflow` -> `hirebot-fe-design-ui` (direction + critique) -> `hirebot-fe-verify-ui` (screenshots) -> report. `hirebot-fe-coding-standards` always on.

## Design proposal (summary)

- Direction: **A "Aurora Core" (recommended)** — deep blue/cyan/violet body, magenta fresnel/rim on peaks, soft white-cyan specular highlights. Calm premium, readable at PiP size.
- Dials: Variance 5 / Motion 5 / Density 2.
- Fallback (no WebGL / reduced-motion): calm static/low-motion gradient orb (CSS/canvas fallback) with accessible label.

## Steps (execute only after explicit approval)

- [ ] 1. **Deps/config (approved prerequisite)**
  - Install `three` (direct). Use built-in TS types if present; add `@types/three` only if required.
  - Add `src/vite-env.d.ts` (Vite client types + `*.glsl?raw` module decl) so `.glsl` imports typecheck without a plugin.
  - If tests approved: add `vitest`, `@testing-library/react`, `@testing-library/dom`, `jsdom` devDeps + `test` script. (No runtime deps.)

- [ ] 2. **Orb config + shader modules** (`src/components/ai-video/orbAnimationConfig.ts`, `src/components/ai-video/shaders/orbVertexShader.glsl`, `src/components/ai-video/shaders/orbFragmentShader.glsl`)
  - Config: palette, speeds, deformation/glow/sensitivity, DPR cap, quality settings, reduced-motion flag handling.
  - Vertex GLSL: simplex/3D noise (or equivalent) displacement; bass -> large body deformation; mid -> surface waves; amplitude/rms -> expansion/breath; smooth time-based idle motion. No abrupt jumps.
  - Fragment GLSL: layered blue/cyan/violet/magenta gradient, Fresnel rim, iridescent/specular highlights, soft inner glow; treble -> shimmer/highlight intensity; speaking emphasis. Uniforms: `uTime,uAmplitude,uRms,uBass,uMid,uTreble,uSpeaking,uResolution,uPixelRatio` (+ small extras like `uIdle`/`uMode` if useful).

- [ ] 3. **Renderer core** (`src/components/ai-video/SiriOrbCanvas.tsx`)
  - Create scene/camera/renderer/material/icosphere (or sphere with sufficient segments) once.
  - rAF loop reads `metricsRef.current` or `getSnapshot()` (no React state per frame). Smooth metric interpolation (lerp) inside loop; clamp values.
  - Handles resize (ResizeObserver), DPR cap, visibility, WebGL context lost/restored.
  - `mode`: `idle` (subtle motion), `speaking` (audio-reactive), `disabled` (static frame, no rAF).
  - `prefers-reduced-motion`: calm static/very slow frame.
  - Full cleanup: cancel rAF, disconnect observer, dispose geometry/material/renderer, force lose context if needed.
  - No per-frame allocations (reuse uniforms/vectors).

- [ ] 4. **React wrapper** (`src/components/ai-video/SiriVoiceOrb.tsx`)
  - Props: `metricsRef?`, `getSnapshot?`, `mode? ('idle'|'speaking'|'disabled')`, `size?`/`className?`/`style?`, `ariaLabel?`, `config?` (partial). Clean TS interface.
  - Renders container + canvas; mounts renderer; passes metric source by ref (not state). WebGL fallback UI (simple CSS gradient orb) when unavailable.
  - Strict Mode safe (idempotent mount/cleanup).

- [ ] 5. **Isolated preview route (dev verification, no interview impact)** (approved prerequisite)
  - Add `src/pages/OrbPreviewPage.tsx` (standalone dark page) with synthetic metric driver (sine/noise) + toggles: idle/speaking/disabled, simulate speech.
  - Add route `/orb-preview` in `src/App.tsx` only. No changes to `AiVideoInterviewPage` / `AiVideoLiveRoom` / recording.

- [ ] 6. **Tests (if approved)**
  - Pure unit tests for config/clamping/mapping helpers and component mount/unmount (WebGL mocked) with vitest + RTL.
  - Verify no per-frame React render (render count stable).

- [ ] 7. **Verify & report**
  - Run `npx tsc --noEmit`, `npm run build`, tests (if added).
  - Manual preview at `/orb-preview` (idle/speaking/disabled/reduced-motion/fallback). Capture screenshots via Playwright if available; otherwise provide exact preview steps.
  - Record results in progress/report. Confirm constraints met.

## Files expected to change/add

- Add: `src/components/ai-video/SiriVoiceOrb.tsx`
- Add: `src/components/ai-video/SiriOrbCanvas.tsx`
- Add: `src/components/ai-video/orbAnimationConfig.ts`
- Add: `src/components/ai-video/shaders/orbVertexShader.glsl`
- Add: `src/components/ai-video/shaders/orbFragmentShader.glsl`
- Add: `src/vite-env.d.ts` (type decl for Vite + glsl?raw)
- Add: `src/pages/OrbPreviewPage.tsx` (dev preview only)
- Modify: `src/App.tsx` (add `/orb-preview` route only)
- Modify: `package.json` / lockfile (add `three` and any approved dev test deps)
- Add (if tests approved): `vitest.config.ts` / test files under `src/components/ai-video/`

No changes: `AiVideoLiveRoom.tsx`, `AiVideoInterviewPage.tsx`, `useBotAudioVisualizer.ts`, `botAudioAnalysis.ts`, compositor/recording, captions, backend.

## Risks / rollback

- Three.js bundle size increase (isolated to orb route/component; acceptable). Rollback = remove files + dep.
- WebGL unavailable: CSS fallback.
- GLSL compile/runtime differences: log error and show fallback.
- If preview route not wanted, skip step 5 and verify via unit tests + build only.

## Verification

- `npx tsc --noEmit` (no new errors introduced)
- `npm run build`
- `npm test` / `npx vitest run` (if approved)
- Preview `/orb-preview`: idle animates, speaking reacts to simulated metrics, disabled static, resize ok.
- Confirm no changes to interview files/audio path.
