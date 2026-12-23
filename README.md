# HireBot interview frontend

## Screen lab without VoiceKit

1. Use Node 24.15+ and run `npm ci` then `npm run dev` in the backend and frontend.
2. Open http://localhost:5173/screen-lab in a desktop browser. Choose **Live vision model** for real analysis using the backend key, or **Simulation** for fixed SQL answers.
3. Select **Run sample** or **Share window**. Only share content you are allowed to send to the provider. The preview stays local until Start.
4. Click **Start analysis**. The first image is sent immediately, then the browser checks every second by default. Set `SCREEN_CAPTURE_INTERVAL_MS` in the backend environment to change this.
5. Click **Get question**. WAIT means nothing is ready. When a question appears, check the confirmation box if you asked it. The next Get question sends that confirmation.
6. Click **Stop analysis**. Check the activity log and the live preview. No more images should be sent. Start again or click **Stop sharing** to close the preview.

VoiceKit alone speaks interview questions. The browser sends a readiness notification via LiveKit chat and displays assistant captions.

The panel runs only in Vite development mode. The real interview room starts AI analysis automatically when the candidate shares a window. Use localhost or HTTPS in the browser. The lab backend accepts the local panel on port 5173. Set `VITE_API_BASE_URL` to override `http://localhost:4010/api`.

## Where to read the code

- `src/pages/ScreenLab.tsx` renders the controls and activity log.
- `src/components/ai-video/useAnalysisControl.ts` listens to server events while sharing is allowed.
- `useScreenCapture.ts` starts the timer only when the server supplies a run ID. It skips identical images for up to 15 seconds and allows one upload at a time. Short events between checks may be missed.
- `src/lib/screenshot.ts` converts the video to a JPEG. `src/lib/screenApi.ts` handles requests and incoming events.
- `AiVideoLiveRoom.tsx` uses those same hooks with the existing shared video. Stopping the share stops analysis without ending the call or changing the interview recording.

## Full interview with VoiceKit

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
