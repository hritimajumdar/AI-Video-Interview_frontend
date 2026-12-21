# HireBot AI Interview Lab — Frontend (Real VoiceKit/LiveKit)

Self-running frontend for the AI video interview feature. It uses the same LiveKit/VoiceKit UI flow as production (lobby, LiveKit room, Pratiksha AI interviewer audio, live captions, canvas compositor recording, resumable upload).

## Setup

```bash
npm install
copy .env.example .env
npm run dev
```

Frontend: `http://localhost:5173`

## Run flow

1. Start the lab backend (`HireBot_AI_Interview_Lab_Backend`) on port 4010.
2. Configure backend `.env` with real VoiceKit/LiveKit values.
3. Start this frontend.
4. Open `http://localhost:5173` and create a session, or open an existing link:
   `http://localhost:5173/ai-video-interview/<token>`

## Real integration

- The frontend requests a session and join token from the lab backend.
- The backend mints a **real VoiceKit** token and returns `token + wsUrl`.
- The frontend connects to LiveKit using `@livekit/components-react` / `livekit-client`.
- The AI interviewer (Pratiksha / VoiceKit assistant) speaks through LiveKit room audio.
- The frontend records a 1280x720 composite (Pratiksha panel + candidate camera + mixed audio) and uploads it to the backend.

## Notes

- Browser will ask for camera/microphone permissions.
- For real interviews, use HTTPS/WSS and real credentials.
- No production tenant auth/Mongo/S3 is required in this lab.

## Independent LiveKit Lab (Phase 3C-B)

Separate test mode for screen-share publishing to an independent LiveKit room (no VoiceKit, no AI interview flow).

- Route: http://localhost:5173/livekit-lab
- Creates a lab session via backend POST /api/lab/livekit/sessions
- Connects to the returned LiveKit wsUrl + candidate token
- Reuses the existing screen-share hook to publish a Track.Source.ScreenShare track
- Does not call VoiceKit join endpoints

Use this with the Python Screen Intelligence observer (Phase 3C-B) to verify screen-share frames are received.
