# Report — 2026-12-18-ui-siri-voice-orb (Phase 2 Siri Voice Orb)

## Summary
Built a reusable Siri-inspired 3D voice orb (Three.js + custom GLSL) driven by Phase 1 bot-audio metrics (`metricsRef`/`getSnapshot`). Includes a dev-only preview route for visual verification. No interview UI/recording/audio code changed.

## Dependencies installed
- `three@0.187.0` (runtime)
- `@types/three@^0.187.0` (dev, types)
- `vitest@2.1.8`, `@testing-library/react`, `@testing-library/dom`, `jsdom` (dev, tests only)

## Files created
- `src/components/ai-video/SiriVoiceOrb.tsx` — React wrapper (props, fallback, resize observer, lifecycle).
- `src/components/ai-video/SiriOrbCanvas.tsx` — Three.js renderer/scene/camera/material/rAF loop/cleanup.
- `src/components/ai-video/orbAnimationConfig.ts` — config, palette, helpers (`clamp01/lerp/hexToRgb01`).
- `src/components/ai-video/shaders/orbVertexShader.glsl` — vertex displacement shader.
- `src/components/ai-video/shaders/orbFragmentShader.glsl` — fragment color/lighting shader.
- `src/vite-env.d.ts` — Vite client + `*.glsl?raw` module declarations.
- `src/pages/OrbPreviewPage.tsx` — dev-only preview page (synthetic metric driver).
- `src/components/ai-video/SiriVoiceOrb.test.tsx` — unit/mount tests.
- `vitest.config.ts` — minimal vitest config.

## Files modified
- `src/App.tsx` — added `/orb-preview` route only.
- `package.json` — added `three` dep, dev test deps, `test`/`typecheck` scripts.

## Not changed (confirmed)
- `src/components/ai-video/AiVideoLiveRoom.tsx` (unchanged)
- `src/pages/AiVideoInterviewPage.tsx` (unchanged)
- `src/components/ai-video/useBotAudioVisualizer.ts` (unchanged)
- `src/components/ai-video/botAudioAnalysis.ts` (unchanged)
- compositor/recording/captions/backend/LiveKit/audio playback (unchanged)

## Shader architecture
- **Vertex (`orbVertexShader.glsl`)**: Ashima-style 3D simplex noise + fbm. Displaces sphere normals organically.
  - idle breathing (slow sine + fbm)
  - bass -> large body deformation (`bassWarp`)
  - mid -> surface waves (higher-frequency noise layers)
  - amplitude/rms + speaking -> overall expansion
  - computes world normal/Fresnel for fragment.
- **Fragment (`orbFragmentShader.glsl`)**: layered blue/cyan/violet/magenta gradient by normal/displacement/flow.
  - Fresnel rim (magenta/cyan/violet mix)
  - soft inner glow + two-light diffuse/specular
  - treble -> shimmer/specular intensity
  - speaking/amplitude -> rim/glow emphasis
  - tone clamped for dark background.
- Uniforms: `uTime,uAmplitude,uRms,uBass,uMid,uTreble,uSpeaking,uIdle,uResolution,uPixelRatio,uColorCore,uColorCyan,uColorViolet,uColorMagenta,uColorHighlight`.

## Audio metric mapping
- `amplitude` -> overall expansion + slight glow contribution.
- `rms` -> general intensity/inner luminosity.
- `bass` -> large fluid body deformation.
- `mid` -> surface wave movement.
- `treble` -> fine shimmer/specular highlights.
- `isSpeaking` (smoothed signal) -> speaking emphasis (glow/rim/speed).
- Metrics read from `getSnapshot()`/`metricsRef.current` inside rAF (no React state per frame). Frame-rate-independent lerp smoothing applied in renderer. Idle mode dampens reactivity to 25% for calm life; speaking mode uses full reactivity.

## Renderer & performance
- Single `WebGLRenderer` + one `SphereGeometry` + one `ShaderMaterial` per orb instance.
- rAF loop; no per-frame object allocations (reuses uniforms/vectors/material/geometry).
- `ResizeObserver` + DPR cap (`maxDpr: 2`).
- `disabled` mode: renders static frame, stops rAF. `prefers-reduced-motion`: renders calm static frame (no continuous animation).
- WebGL context loss/restored handlers.
- WebGL unavailable -> CSS gradient fallback (no crash).

## Cleanup / fallback
- Cleanup: cancel rAF, disconnect ResizeObserver, remove context listeners, dispose geometry/material/renderer, `WEBGL_lose_context` when available.
- React Strict Mode safe (effect mount/cleanup recreates renderer cleanly).
- Fallback: `canUseWebGL()` gate + try/catch init -> static CSS orb fallback.

## Tests / verification
- `npm run test` (vitest): **PASS** (1 file, 5 tests).
- `npm run build`: **PASS** (vite production build).
- `npx tsc --noEmit`: **fails on pre-existing unrelated errors only**:
  - `src/components/ai-video/AiVideoInterviewComplete.tsx` missing `@/components/ui/button` (pre-existing)
  - `src/components/ai-video/useAiVideoCaptions.ts` `[].at()` lib target (pre-existing)
  - No errors in new orb files.

## Preview method
1. `npm run dev`
2. Open `http://localhost:5173/orb-preview`
3. Use buttons: `idle` / `speaking` / `disabled` and `Simulate speech` (synthetic metrics; no mic/LiveKit).
4. Verify resize by resizing window; verify reduced-motion via OS setting.

## Known limitations
- Visual tuning is a first-pass "Aurora Core" preset; may need small palette/intensity tweaks after designer review.
- No automated browser screenshot in this CLI run; preview route provided for manual/Playwright capture.
- Bundle warning is pre-existing/overall (three adds size; can be code-split later if needed).
- Orb not yet wired into `AiVideoLiveRoom` PiP (Phase 3 by design).

## Explicit confirmations
- Existing LiveKit audio playback remains unchanged (no audio code touched; orb reads metrics only).
- The candidate microphone does not drive the orb (Phase 1 hook reads remote agent track only; preview uses synthetic data).
- Existing interview UI and recording code remain unchanged.
- Orb is ready for Phase 3 integration (reusable component accepts `metricsRef/getSnapshot` from `useBotAudioVisualizer`). 
