# Progress — 2026-12-15-ui-interview-pip-layout

## Log
- 2026-12-15: Registered hirebot-fe pack (`AGENTS.md`, `CLAUDE.md`, `.gitignore`). Created tracking (`INDEX.md`, scope/research/plan/progress).
- 2026-12-15: Scoped with user; user confirmed "use recommended" defaults. Scope recorded in `scope.md`.
- 2026-12-15: Plan written (`tasks.md`) and approved by user ("go ahead").
- 2026-12-15: Implemented layout change in `src/components/ai-video/AiVideoLiveRoom.tsx`.
  - Replaced 2-column grid (bot left / candidate right) with a single full-bleed candidate stage.
  - Candidate video now fills remaining space (`object-fit: cover`, mirrored), same `videoRef` used by recorder.
  - Bot moved to compact bottom-right PiP overlay (avatar + Pratiksha/Connecting state + AI Interviewer label + tenant when present), responsive width `clamp(132px, 18vw, 220px)`.
  - Kept header, recording badge, controls, captions, camera-unavailable fallback, and name label.
- 2026-12-15: Small overlap fix: moved candidate name tag to top-left and moved captions inside the stage (left-aligned, bottom) so they don't collide with the bottom-right PiP. Captions max-width leaves room for PiP.
- 2026-12-15: Verification.
  - `npm run build` — PASS (vite built successfully; existing chunk-size warning only).
  - `npx tsc --noEmit` — FAILS on pre-existing unrelated errors in `AiVideoInterviewComplete.tsx` (missing `@/components/ui/button`), `useAiVideoCaptions.ts` (`.at()` lib target), `config/env.ts` (`ImportMeta.env` typing). No errors in changed files.

## Decisions
- Small layout-only change; no new components/deps. Follow existing dark inline-style pattern.
- Bot PiP keeps avatar + name + connected state (compact) so interview state remains clear.
- Name tag moved to top-left to avoid conflict with captions/PiP (within scope, improves clarity).

## Out-of-scope observations
- `AGENTS.md` Project structure section is empty; run `hirebot-fe-structure-app` when placing/moving files in a future task.
- No lint/test scripts in package.json; only build/tsc available for verification.
- Pre-existing TS errors (`AiVideoInterviewComplete.tsx`, `useAiVideoCaptions.ts`, `config/env.ts`) should be cleaned up separately.
- Connected live-room screenshot automation needs a real interview token + LiveKit session; Playwright is not installed in this repo.

## Docs updated
- No README/env/deps/structure changes required for this layout-only change.
