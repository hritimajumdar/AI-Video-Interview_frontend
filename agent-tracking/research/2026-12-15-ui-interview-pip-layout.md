# Research — 2026-12-15-ui-interview-pip-layout

## Stack
- Vite SPA (`vite@^5.4.19`), React 18, TypeScript strict-ish (per tsconfig), Tailwind v3.4.17 + PostCSS.
- Router: `react-router-dom@^6.30.1`.
- UI: no component library; bespoke components + inline styles; icons `lucide-react`.
- Real-time: LiveKit (`@livekit/components-react`, `livekit-client`).
- Tests/lint/format: no test runner, ESLint, or Prettier scripts configured in `package.json` (only dev/build/preview). `tsc` available via dependency.

## Project structure
- `AGENTS.md` has no project structure recorded (empty section). Task does not move files; change is localized to one existing component.
- Relevant files:
  - `src/components/ai-video/AiVideoLiveRoom.tsx` — live in-call layout (target).
  - `src/components/ai-video/AiVideoCaptionsOverlay.tsx` — absolute bottom caption overlay (must remain visible).
  - `src/components/ai-video/useInterviewCompositorRecorder.ts` — uses `candidateVideoRef`; ref/element must remain.
  - `src/pages/AiVideoInterviewPage.tsx` — mounts `AiVideoLiveRoom` inside `LiveKitRoom`; passes `localStream`, recorder controller.
  - `src/components/web-call/styles.css` — shared call styles (`web-call-root`, `call-shell`, `caller__halo`, `livekit-controls`).

## Reuse inventory
- Reuse existing `AiVideoCaptionsOverlay`, `VoiceAssistantControlBar`, `useAiVideoCaptions`, `useInterviewCompositorRecorder`.
- Reuse existing dark palette/classes (`web-call-root call-shell`, `caller__halo`) and inline-style pattern already used by this screen.
- No new component needed; layout change is confined to `AiVideoLiveRoom.tsx`.

## Before screenshots
- Not capturable in this environment: live room requires a valid interview session token + LiveKit connection. The loading/error/lobby states are reachable but not the target connected layout.
- Baseline reference: current code renders a 2-column grid (`gridTemplateColumns: "1fr 1fr"`) with bot orb left and candidate video right.

## Baseline
- `npm run build` / `tsc --noEmit` to be recorded during execution (no lint/test scripts configured).

## README gaps
- README exists but was not audited deeply for this small UI-only change; will confirm no scripts/env/structure changes needed (none expected).

## Design research
- Small layout change inside existing design system (per hirebot-fe-design-ui: skip new directions).
- Pattern: video-call primary-self-view with small bot/avatar PiP (common interview-call mental model). Bot state ("Connected/Connecting", recording badge) must remain legible.
- Dials: Variance 3, Motion 2, Density 5.
