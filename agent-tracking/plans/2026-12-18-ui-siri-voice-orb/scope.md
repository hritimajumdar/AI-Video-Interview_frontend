# Scope — 2026-12-18-ui-siri-voice-orb

## User request (verbatim)

> # Phase 2 Implementation: Siri-Style 3D Voice Orb
> 
> You are working on my separate AI Video Interview Lab frontend project.
> 
> Implement Phase 2: Build a high-quality, Siri-inspired, real-time animated 3D voice orb using Three.js and custom GLSL shaders.
> 
> The orb will eventually replace the existing Pratiksha video PiP in the interview interface, but this phase should focus on building the reusable orb renderer and its audio-reactive behaviour.
> 
> Do not work on the main HireBot project.
> 
> (Full prompt captured in chat; key constraints reproduced below.)

Key constraints from request:
- Reusable orb renderer + audio-reactive behaviour only; no Phase 3 integration.
- Use Phase 1 hook real API (`metricsRef`, `getSnapshot()`, `amplitude/rms/bass/mid/treble/isSpeaking`).
- No backend/LiveKit token/VoiceKit/audio playback changes. No second AudioContext. No candidate mic analysis.
- No MuseTalk/Runway/Synthesia/external avatar services.
- No removal of captions/controls/recording. No interview UI replacement (unless minimal + justified).
- Install compatible `three` (+ `@types/three` if required). No R3F unless already used. No unnecessary deps.
- Suggested files: `SiriVoiceOrb.tsx`, `SiriOrbCanvas.tsx`, `orbAnimationConfig.ts`, `shaders/orbVertexShader.glsl`, `shaders/orbFragmentShader.glsl` (adjust if conventions differ).
- Visual: Siri-inspired fluid luminous organic 3D orb, blue/cyan/violet/magenta gradients, soft glow, iridescent, dark-bg compatible, professional.
- GLSL uniforms: `uTime,uAmplitude,uRms,uBass,uMid,uTreble,uSpeaking,uResolution,uPixelRatio` (+others if useful).
- Audio mapping: amplitude->expansion, rms->intensity, bass->large deformation, mid->surface waves, treble->shimmer/highlights, isSpeaking->speaking emphasis. Smooth, no jumps/flicker. Read metrics from ref/getSnapshot in rAF (no React state per frame). Idle retains subtle motion.
- Modes: `idle`, `speaking`, `disabled` (configurable props). Do not infer thinking/listening from silence.
- Performance/cleanup: single renderer, rAF, no per-frame allocations, DPR handling, responsive, adaptive quality, WebGL context loss handling, graceful fallback, prefers-reduced-motion, full cleanup, Strict Mode safe.
- Tests where practical; run relevant tests, typecheck, production build. Do not fix unrelated TS errors.

## Status

- Phase: plan drafted (awaiting approval)
- Type: ui (new reusable visual component)

## Questions / assumptions (to confirm before implementation)

1. **Preview route (recommended):** add a dev-only route `/orb-preview` that renders the orb standalone on a dark page with a "simulate speaking" toggle (synthetic metric driver, no LiveKit/mic). Safest way to verify/screenshot without touching interview flow. OK? (Alternative: no route, only component + unit tests.)
2. **Audio metric source API:** accept `metricsRef?: React.RefObject<AudioAnalysisSnapshot>` and/or `getSnapshot?: () => AudioAnalysisSnapshot` (matches Phase 1 hook) plus `mode`. No per-frame React state reads. OK?
3. **Sizing:** fills container (width/height 100%); container controls size/aspect (works for circular PiP and standalone). OK?
4. **`disabled` mode:** render a static (non-animated) frame (no rAF) vs hide. Recommend static frame. Which?
5. **Tests:** repo has no test runner. Recommended: add `vitest` + `@testing-library/react` + `jsdom` as devDeps for pure-math + mount/cleanup tests (no runtime deps). Or skip tests and rely on typecheck+build+manual preview. Preference?
6. **Design direction:** Siri-inspired blue/cyan/violet/magenta on dark bg (per spec). I propose 3 subtle variants in plan (A "Aurora" balanced, B "Cyan-core" cooler, C "Magenta-plasma" warmer) with A recommended. Pick A/B/C or "you choose".

## Constraints (confirmed)

- No backend / LiveKit token / VoiceKit / audio playback changes.
- No second AudioContext, no candidate mic analysis.
- No R3F, no unnecessary runtime deps.
- No captions/controls/recording removal; no interview UI replacement.
- No Phase 3.

## Success criteria

- Reusable `SiriVoiceOrb` renders premium fluid 3D orb (Three.js + custom GLSL) driven by Phase 1 metrics ref/getSnapshot (no per-frame React renders).
- Idle subtle motion; speaking reacts to amplitude/rms/bass/mid/treble; disabled static.
- Clean lifecycle (Strict Mode safe), resize-aware, DPR-capped, WebGL context loss fallback, prefers-reduced-motion respected.
- `npm run build` passes; typecheck passes (or existing errors documented). No unrelated errors fixed.
- Existing interview UI/recording/audio unchanged. Ready for Phase 3.
