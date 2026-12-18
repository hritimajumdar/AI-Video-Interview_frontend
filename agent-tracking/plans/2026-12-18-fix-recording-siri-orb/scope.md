# Scope

## User request (verbatim)

Phase 5 — Integrate the Live Siri Orb into the Interview Recording. Replace the synthetic bot icon in the recording compositor with the actual animated Siri orb. Preserve layout/audio/lifecycle. Handle WebGL capture reliability, fallback when canvas unavailable, tests, build/typecheck, final report.

## Agreed scope
- Replace synthetic bot icon in `useInterviewCompositorRecorder.ts` with live Siri orb canvas drawn from `botOrbCanvasRef`.
- Preserve compositor layout, candidate video, captions, audio mixing, MediaRecorder lifecycle, upload flow.
- Handle WebGL preserveDrawingBuffer/fallback/context loss.
- Add/update tests, run existing tests + build (+ typecheck if available).
- No UI redesign, no backend/LiveKit/TTS changes, no new audio analyser/recorder.

## Constraints / defaults
- Real code evidence; no duplicate recording infrastructure.
- Minimal diff; reuse existing orb canvas/ref.
- User explicitly asked to complete implementation in this phase (approval granted by instruction).
