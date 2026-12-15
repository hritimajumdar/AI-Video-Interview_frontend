# Tasks — 2026-12-15-ui-interview-pip-layout

**Status:** approved (2026-12-15, by user)

## Goal

Make the candidate camera the primary full-bleed view in the live interview room and move the AI interviewer (Pratiksha) into a small bottom-right picture-in-picture overlay.

## Success criteria

- Candidate video fills the main interview area (remaining space between header and controls) at 375/768/1024/1440/1920.
- AI bot appears as a small bottom-right PiP overlay (compact avatar + name + connection state), not a 50/50 column.
- Header, recording badge, captions overlay, camera-off fallback, "(You)" label, and LiveKit controls still render/behave as before.
- No new deps; no LiveKit/recording/captions logic changes.
- `npm run build` passes.

## Skills applied

- `hirebot-fe-workflow` (scope/plan/approve/execute/verify/report)
- `hirebot-fe-design-ui` (layout direction, responsive dials)
- `hirebot-fe-coding-standards` (minimal/reuse/no speculative code)
- `hirebot-fe-verify-ui` (final visual check; limited by live-session requirement)

## Steps

- [x] 1. Update `AiVideoLiveRoom.tsx` layout: replace 2-column grid with a single relative stage where candidate video is full-bleed (`object-fit: cover`, mirrored) and keeps existing ref/labels/fallback.
- [x] 2. Render the AI interviewer as a compact absolute PiP card (bottom-right, rounded, bordered, shadow) showing orb/avatar, "Pratiksha"/connecting state, and role line; responsive size (smaller on mobile) with safe margins so it doesn't cover controls/captions.
- [x] 3. Keep captions overlay behavior intact (centered above controls) and confirm no overlap with PiP at 375px width. (Adjusted: captions moved inside stage, left-aligned bottom; candidate name tag moved top-left to avoid overlap.)
- [x] 4. Run verification (`npm run build`; `npx tsc --noEmit` if needed). Record results.
- [x] 5. Visual verify: attempt screenshots via dev server/Playwright for the reachable states; document live-room screenshot limitation (requires real token/LiveKit). Do a code-level responsive sanity check at target widths.
- [x] 6. Docs sync (confirm README unchanged; no scripts/env/deps/structure changes). Update tracking/report and mark done.

## Files expected to change

| Path | Change |
|------|--------|
| `src/components/ai-video/AiVideoLiveRoom.tsx` | Layout restructure only (candidate main stage + bot PiP overlay) |
| `src/components/ai-video/AiVideoCaptionsOverlay.tsx` | Small position tweak to avoid PiP overlap (left-aligned, inside stage) |
| `agent-tracking/*` | Scope/research/plan/progress/report records |

## Design notes

- **Design read:** Recruiters/candidates in a live AI interview on laptop or phone. Job of screen: keep candidate clearly visible while showing the AI interviewer is present/connected. Mood: calm, focused, professional.
- **Dials:** Variance 3, Motion 2, Density 5 (matches existing dark product UI).
- **Direction:** small change inside existing design system (skip 2–3 new directions). Keep existing dark palette (`#0f1f3d` bg, `#00c9a7` accent, existing borders/shadows), existing header/controls/captions.
- **Components reused:** `AiVideoCaptionsOverlay`, `VoiceAssistantControlBar`, `useInterviewCompositorRecorder`, `useAiVideoCaptions`, existing call-shell styles.
- **Components added:** none.
- **States:** connecting (spinner/orb + "Connecting…"), connected (orb + "Pratiksha"/"AI Interviewer"), camera unavailable fallback, recording badge, caption present/absent. All preserved.
- **Viewports:** 375 / 768 / 1024 / 1440 / 1920, dark-only.

## Risks and mitigations

| Risk | Mitigation |
|------|------------|
| PiP overlaps captions on small screens | PiP uses small size + bottom-right margin; captions moved inside stage left-aligned with max-width leaving room for PiP; name tag moved top-left |
| Recorder breaks if video element/ref changes | Kept same `videoRef` and video element; only layout changes |
| Live room not screenshot-able without real session | Build/tsc verified; limitation documented; manual screenshot command provided |

## Delivery and rollback

- **Blast radius:** Live AI video interview room only (`/ai-video-interview/:token` connected state).
- **Rollout:** Plain deploy.
- **Rollback recipe:** Revert `AiVideoLiveRoom.tsx` and `AiVideoCaptionsOverlay.tsx` layout changes; no deps/env/contract changes.

## Verification

| Command | Expected | Result |
|---------|----------|--------|
| `npm run build` | Pass | PASS (built in 5.18s; pre-existing chunk-size warning) |
| `npx tsc --noEmit` | Pass | FAIL on pre-existing unrelated files only; no errors in changed files |
| Manual/code responsive check | Candidate main, bot PiP bottom-right at 375–1920 | Code-reviewed: stage is 1fr full-bleed; PiP uses `clamp(132px,18vw,220px)` bottom-right; captions constrained to left side |

## Plan changes after first draft

- Added small captions/name-tag placement adjustment to prevent overlap with bottom-right PiP (within approved scope).
