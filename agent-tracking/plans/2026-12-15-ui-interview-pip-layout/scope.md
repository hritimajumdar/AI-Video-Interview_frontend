# Scope — 2026-12-15-ui-interview-pip-layout

- **Type:** ui
- **Requested by:** user
- **Date:** 2026-12-15

## Original request (verbatim)

> @hirebot-fe-design-ui I want to change the layout first The bot space will be small in the right bottom corner and cndidate will have remaining screen space
> (follow-up) "Yes do the recommended"

## Agreed scope

| Question | Answer |
|----------|--------|
| Target (pages / components / routes / diff) | `src/components/ai-video/AiVideoLiveRoom.tsx` only; lobby/complete unchanged |
| Depth (quick / standard / deep) | standard |
| Out of scope | Lobby/complete pages, LiveKit logic, recording/captions behavior, backend/API, new dependencies |
| Constraints | No new deps; keep LiveKit, recording, captions, disconnect flow unchanged; follow existing dark style/tokens |
| Success criteria | Candidate camera is the main full-bleed view; bot is a small bottom-right PiP overlay (compact avatar + name/status) visible at 375/768/1024/1440/1920; header/controls/captions still work; no horizontal overflow; no console errors introduced |
| Report format (HTML / MD) | HTML |
| Target devices + themes | 375 / 768 / 1024 / 1440 / 1920 · dark-only (component is dark-only) |
| Design direction (reference sites, dials) | Existing HireBot dark interview-room system; small layout change (skip new directions). Dials: Variance 3, Motion 2, Density 5. |
| Backend endpoints used (OpenAPI URL) | n/a |
| Spec (feature / change) | n/a |
| Type-specific answers | PiP: bottom-right overlay, rounded border/shadow, ~220x160 desktop / ~132x100 mobile, shows Pratiksha avatar + name/connected state. Candidate: full remaining area, mirrored, "(You)" label kept. |

## Assumptions confirmed with the user

- User confirmed "use recommended" defaults for all scope questions (2026-12-15).

## Clarification log

| Question asked | User's answer |
|----------------|---------------|
| 1-8 scope questions (target, PiP content/size, candidate view, mobile, devices/themes, constraints/success, report) | "Yes do the recommended" |
