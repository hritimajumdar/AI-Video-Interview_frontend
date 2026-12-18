# Progress

- Inspected `useInterviewCompositorRecorder.ts` (1280x720 canvas, rAF render loop, drawBotIcon synthetic orb at left card center orbCx/orbCy radius 60; MediaRecorder canvas.captureStream(30) + mixed audio dest; start 1s timeslices + OPFS stage; stop flushes/requestData/stop, assembles Blob, releases tracks/AudioContext).
- Inspected `AiVideoLiveRoom.tsx`: passes `botOrbCanvasRef={orbCanvasRef}` to recorder (hook point) and to `SiriVoiceOrb`.
- Inspected `SiriOrbCanvas.tsx`: Three.js WebGLRenderer with no `preserveDrawingBuffer` (capture risk); has webglcontextlost/restored handlers.
- Inspected `SiriVoiceOrb.tsx`: exposes internal canvas via external `canvasRef`, sets null on fallback/unmount.
- Change: enabled `preserveDrawingBuffer: true` in `SiriOrbCanvas.tsx` (small orb, negligible perf).
- Change: added `drawOrbIntoCompositor()` (exported for test) and `isDrawableOrbCanvas()`; recorder reads `botOrbCanvasRef` per frame and draws orb canvas clipped to existing circle, else falls back to existing gradient+drawBotIcon. Border/rings/position/size preserved.
- Added `useInterviewCompositorRecorder.test.ts` covering draw, null, zero-size, context-lost, drawImage throw, late-available canvas.
- Audio mixing/MediaRecorder/lifecycle code paths unchanged (no diff outside orb draw block + prop destructure). 
