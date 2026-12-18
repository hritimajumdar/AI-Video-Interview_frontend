# Plan

**Status:** approved (2026-12-18, by user instruction to complete implementation)

## Goal
Draw the live Siri orb canvas into the interview compositor so the recorded WebM shows the animated orb instead of the synthetic bot icon.

## Steps
- [x] Inspect compositor, live room, orb renderer/canvas, recording lifecycle.
- [x] Enable `preserveDrawingBuffer: true` in `SiriOrbCanvas.tsx`.
- [x] Add `drawOrbIntoCompositor()` helper + `botOrbCanvasRef` handling in `useInterviewCompositorRecorder.ts`; draw orb canvas clipped to existing orb circle, fallback to existing synthetic icon when canvas null/unready/context-lost.
- [x] Keep audio mixing, MediaRecorder, pause/resume/stop, upload lifecycle unchanged.
- [x] Add tests for orb canvas drawn, null canvas fallback, late-available canvas, context loss, drawImage throw.
- [x] Run tests + build + typecheck.

## Files expected to change
- `src/components/ai-video/SiriOrbCanvas.tsx` (preserveDrawingBuffer)
- `src/components/ai-video/useInterviewCompositorRecorder.ts` (draw orb canvas + fallback)
- `src/components/ai-video/useInterviewCompositorRecorder.test.ts` (new tests)

## Risks / rollback
- WebGL drawImage black frames mitigated by preserveDrawingBuffer + context-lost fallback. Rollback: revert the two source files.
