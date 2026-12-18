# Phase 5 — Live Siri Orb in Interview Recording (Report)

## Summary
Replaced the synthetic bot icon in the recording compositor with the live Siri orb canvas (`botOrbCanvasRef`) so the recorded WebM shows the animated orb in the existing bot area. Audio mixing, MediaRecorder, OPFS staging, and lifecycle were not changed.

## Files inspected
- `src/components/ai-video/useInterviewCompositorRecorder.ts` — compositor canvas (1280x720), rAF render loop, candidate draw, synthetic bot orb (`drawBotIcon` at orbCx/orbCy r=60), audio mix (AudioContext + MediaStreamDestination + mic/agent analysers), transcription capture, MediaRecorder (1s timeslice + OPFS `stageOpfsVideoChunk`), stop flush/assemble/release.
- `src/components/ai-video/AiVideoLiveRoom.tsx` — passes `botOrbCanvasRef={orbCanvasRef}` to recorder and `SiriVoiceOrb`; live layout candidate-full + orb PiP.
- `src/components/ai-video/SiriVoiceOrb.tsx` — exposes internal WebGL canvas via external `canvasRef`; null on WebGL fallback/unmount.
- `src/components/ai-video/SiriOrbCanvas.tsx` — Three.js WebGLRenderer (alpha), own rAF, context-lost/restored handlers.
- `src/components/ai-video/orbAnimationConfig.ts` — visual mode/state config.
- `src/components/ai-video/useBotAudioVisualizer.ts`, `src/components/ai-video/useAgentVisualState.ts` — confirmed no second analyser/audio path needed.

## Files changed
- `src/components/ai-video/SiriOrbCanvas.tsx` — added `preserveDrawingBuffer: true` to WebGLRenderer (with comment).
- `src/components/ai-video/useInterviewCompositorRecorder.ts` — destructures `botOrbCanvasRef`; added exported `drawOrbIntoCompositor()` + internal `isDrawableOrbCanvas()`; render loop draws orb canvas clipped to existing orb circle, falls back to existing gradient+`drawBotIcon` when unavailable.
- `src/components/ai-video/useInterviewCompositorRecorder.test.ts` — new tests.
- `agent-tracking/*` records for this task.

## How orb canvas is captured
- `AiVideoLiveRoom` owns `orbCanvasRef` and passes it to both `SiriVoiceOrb` (`canvasRef`) and `useInterviewCompositorRecorder` (`botOrbCanvasRef`) (existing Phase 5 hook point).
- `SiriVoiceOrb` sets `canvasRef.current` to the real `<canvas>` when WebGL renderer is active, clears it on fallback/unmount.
- The compositor reads `botOrbCanvasRef.current` every rAF frame (no second animation loop, no React state).

## WebGL drawing-buffer reliability
- Enabled `preserveDrawingBuffer: true` on the orb's Three.js `WebGLRenderer`. This keeps the WebGL buffer readable for 2D `drawImage()` capture.
- Perf evaluation: orb is a single small canvas (PiP clamp 80–120px CSS, <= ~240px @2x DPR), one WebGL context; preserveDrawingBuffer overhead is negligible at this size/rate. No other rendering path changed.
- `drawOrbIntoCompositor()` checks canvas exists, has non-zero size, and WebGL context is not lost (`isContextLost()`); on any failure/throw it returns false so the compositor draws the synthetic fallback.

## How compositor draws the orb
- Same render loop (`requestAnimationFrame(render)`), same 1280x720 canvas, same 30fps capture.
- At the existing bot orb position (`orbCx = leftCardX + cardW/2`, `orbCy = cardY + 230`, `orbRadius = 60`): attempts `drawOrbIntoCompositor(ctx, orbCanvas, orbCx, orbCy, orbRadius)`.
- On success: clips a circle and `ctx.drawImage(orbCanvas, cx-r, cy-r, d*2, d*2)`.
- On fallback: draws the previous radial-gradient circle + `drawBotIcon` (unchanged).
- Speaking rings, border stroke, status pill, name, candidate video, captions/overlays, header/footer remain unchanged.

## Fallback behavior
- `null` canvas (WebGL unavailable / not mounted / before ready): synthetic icon drawn.
- Zero-sized canvas: synthetic icon.
- WebGL context lost: synthetic icon until context restored and renderer draws again; next frame picks up canvas automatically.
- `drawImage` throw: caught, context restored, synthetic icon.
- No flicker/blank: every frame draws either the orb canvas or the synthetic fallback.

## Audio / lifecycle preservation (confirmed by code inspection)
- No changes to AudioContext creation, mic connection, agent track subscription, analyser wiring, destination mixing, transcription capture, OPFS staging, MediaRecorder creation/options/timeslice, ondataavailable, stop/flush/requestData, Blob assembly, track/AudioContext cleanup, or upload flow.
- No second MediaRecorder, no second audio path, no bot analyser connected to destination.

## Tests
- New: `src/components/ai-video/useInterviewCompositorRecorder.test.ts` (6 tests) — orb drawn/clipped; null fallback; zero-size fallback; context-lost fallback; drawImage-throw fallback; late-available canvas.
- Existing: `SiriVoiceOrb.test.tsx` (5 passed), `useAgentVisualState.test.tsx` (25 passed). No Phase 1 test file exists in `src/components/ai-video`.
- Command: `npx vitest run src/components/ai-video/SiriVoiceOrb.test.tsx src/components/ai-video/useAgentVisualState.test.tsx src/components/ai-video/useInterviewCompositorRecorder.test.ts`
- Result: **3 files passed, 36 tests passed**.

## Build / typecheck
- `npm run build`: **PASS** (vite production build, built in 11.01s; pre-existing chunk-size warning only).
- `npm run typecheck`: **FAIL (pre-existing, unrelated)** — `AiVideoInterviewComplete.tsx` missing `@/components/ui/button`; `useAiVideoCaptions.ts` uses `[].at()` with current lib target. No type errors in changed files (`useInterviewCompositorRecorder.ts`, `SiriOrbCanvas.tsx`).

## Real browser / LiveKit verification
- **Not run** (no running dev server + LiveKit agent/session in this environment). Code-path verification is by inspection + unit tests + build.

## Remaining limitations
- Real recording verification in a live LiveKit session is still needed (orb animation visible in recorded WebM, audio sync, pause/resume, upload completion).
- `preserveDrawingBuffer` increases WebGL buffer retention; acceptable for this small single canvas but worth confirming on low-end GPUs.
- The compositor's bot-area "speaking" rings still use the compositor's own agent analyser volume (not the orb's state) — this keeps existing behavior and is harmless; the orb itself animates from Phase 1 metrics.
- Pre-existing typecheck errors in unrelated files block `tsc --noEmit`.

## Production readiness
- **Code-complete for Phase 5 scope** (minimal, isolated change; tests/build pass for changed area). **Not fully production-confirmed** until a real browser + LiveKit recording is captured and the uploaded WebM is reviewed end-to-end.
