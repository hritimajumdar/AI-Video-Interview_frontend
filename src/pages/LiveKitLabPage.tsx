import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LiveKitRoom, RoomAudioRenderer, useConnectionState, useLocalParticipant, useRoomContext } from "@livekit/components-react";
import "@livekit/components-styles";
import { AlertCircle, Camera, CameraOff, Mic, MicOff, MonitorOff, MonitorUp, Radio, Send, Volume2 } from "lucide-react";
import {
  createLiveKitLabSession,
  endLiveKitLabSession,
  getLiveKitLabScreenContext,
  configureLiveKitLabInterview,
  postLiveKitLabInterviewTurn,
  resetLiveKitLabInterview,
  type CreateLiveKitLabSessionResponse,
  type InterviewDecisionResponse,
  type ScreenIntelligenceContextResponse,
} from "@/lib/livekitLabApi";
import { useScreenShare } from "@/components/ai-video/useScreenShare";
import "@/components/web-call/styles.css";

type UiState =
  | { kind: "idle" }
  | { kind: "creating" }
  | { kind: "ready"; data: CreateLiveKitLabSessionResponse }
  | { kind: "error"; message: string };

function ScreenIntelligencePanel({ session }: { session: CreateLiveKitLabSessionResponse }) {
  const [data, setData] = useState<ScreenIntelligenceContextResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    const tick = async () => {
      if (!session.sessionControlKey) return;
      try {
        const res = await getLiveKitLabScreenContext(session.sessionId, session.sessionControlKey);
        if (!cancelled) {
          setData(res);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Screen intelligence unavailable");
      } finally {
        if (!cancelled) timer = window.setTimeout(tick, 3000);
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [session.sessionId, session.sessionControlKey]);

  const ctx = data?.context;
  return (
    <div style={{ background: "#0b1730", border: "1px solid #ffffff14", borderRadius: 12, padding: 16, color: "#cbd5e1" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", marginBottom: 8 }}>
        <strong style={{ color: "#e2e8f0" }}>Screen Intelligence (dev-only)</strong>
        <span style={{ fontSize: 12, color: "#94a3b8" }}>polling every 3s</span>
      </div>
      {error && <div style={{ color: "#fca5a5", fontSize: 12 }}>Unavailable: {error}</div>}
      {!error && !ctx && <div style={{ fontSize: 13, color: "#94a3b8" }}>No context yet.</div>}
      {ctx && (
        <div style={{ display: "grid", gap: 6, fontSize: 13 }}>
          <div>Session active: <strong>{String(ctx.session_active)}</strong> Â· Screen share active: <strong>{String(ctx.screen_share_active)}</strong></div>
          <div>Has observation: <strong>{String(ctx.has_observation)}</strong> Â· Stale: <strong>{String(ctx.observation_stale)}</strong></div>
          <div>Latest app: <strong>{ctx.latest_detected_application || ctx.latest_application_type || "unknown"}</strong> Â· Category: <strong>{ctx.latest_content_category || "unknown"}</strong></div>
          <div>Confidence: <strong>{typeof ctx.latest_confidence === "number" ? ctx.latest_confidence.toFixed(2) : "n/a"}</strong> Â· Last observation: <strong>{ctx.latest_observation_at || "n/a"}</strong></div>
          <div>Activity: <span style={{ color: "#e2e8f0" }}>{ctx.latest_visible_activity || "(none / low-confidence / stale)"}</span></div>
          {Array.isArray(ctx.uncertainty_flags) && ctx.uncertainty_flags.length > 0 && (
            <div>Uncertainty: {ctx.uncertainty_flags.join(", ")}</div>
          )}
          {Array.isArray(ctx.recent_meaningful_changes) && ctx.recent_meaningful_changes.length > 0 && (
            <div>
              <div style={{ marginBottom: 4, color: "#94a3b8" }}>Recent changes:</div>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {ctx.recent_meaningful_changes.slice(-3).reverse().map((c, i) => (
                  <li key={`${c.timestamp}-${i}`}>{c.change_type}: {c.visible_activity}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function speakText(
  text: string,
  onStatus?: (s: "queued" | "speaking_browser_tts" | "spoken_browser_tts" | "tts_error") => void,
) {
  if (typeof window === "undefined" || !("speechSynthesis" in window) || !text.trim()) {
    onStatus?.("tts_error");
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1;
    u.pitch = 1;
    u.lang = "en-US";
    u.onstart = () => onStatus?.("speaking_browser_tts");
    u.onend = () => onStatus?.("spoken_browser_tts");
    u.onerror = () => onStatus?.("tts_error");
    onStatus?.("queued");
    window.speechSynthesis.speak(u);
  } catch {
    onStatus?.("tts_error");
  }
}

function ScreenAwareInterviewPanel({ session }: { session: CreateLiveKitLabSessionResponse }) {
  const [jdText, setJdText] = useState("Looking for a software engineer who can explain code, debug issues, and discuss trade-offs clearly.");
  const [skillsText, setSkillsText] = useState("React, TypeScript, debugging, system design");
  const [currentQuestion, setCurrentQuestion] = useState("");
  const [transcriptDraft, setTranscriptDraft] = useState("");
  const [history, setHistory] = useState<Array<{ role: "interviewer" | "candidate"; text: string; timestamp?: string; source?: string }>>([]);
  const [decision, setDecision] = useState<InterviewDecisionResponse["decision"] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [autoAskOnFinal, setAutoAskOnFinal] = useState(false);
  const [deliveryStatus, setDeliveryStatus] = useState<"idle" | "generated" | "queued" | "speaking_browser_tts" | "spoken_browser_tts" | "tts_error" | "not_spoken" | "cancelled">("idle");
  const [lastDeliveredQuestion, setLastDeliveredQuestion] = useState<string>("");
  const [screenContextSummary, setScreenContextSummary] = useState<string>("No screen context fetched yet.");
  const recognitionRef = useRef<any>(null);
  const lastSpokenRef = useRef<string>("");

  useEffect(() => {
    const w = window as any;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    setSpeechSupported(Boolean(SR));
  }, []);

  const configPayload = useMemo(() => ({
    jdText,
    roleSkills: skillsText.split(",").map((s) => s.trim()).filter(Boolean),
    candidateName: session.session.candidateName,
    jobTitle: session.session.jobTitle,
  }), [jdText, skillsText, session.session.candidateName, session.session.jobTitle]);

  const configure = useCallback(async () => {
    if (!session.sessionControlKey) return;
    await configureLiveKitLabInterview(session.sessionId, session.sessionControlKey, configPayload);
  }, [session.sessionId, session.sessionControlKey, configPayload]);

  // Configure once on mount; sendTurn also sends latest config.
  useEffect(() => { void configure().catch(() => {}); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.sessionId]);

  // Poll screen context for the interview panel (session-scoped, no raw screenshots).
  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      if (!session.sessionControlKey) return;
      try {
        const res = await getLiveKitLabScreenContext(session.sessionId, session.sessionControlKey);
        const ctx = res?.context;
        if (cancelled) return;
        if (!ctx) { setScreenContextSummary("Screen context unavailable."); return; }
        setScreenContextSummary(
          ctx.has_observation
            ? `${ctx.latest_detected_application || ctx.latest_application_type || "unknown"} | ${ctx.latest_visible_activity || "n/a"} | conf=${typeof ctx.latest_confidence === "number" ? ctx.latest_confidence.toFixed(2) : "n/a"}${ctx.observation_stale ? " (stale)" : ""}`
            : "No observation yet (waiting for screen share + vision analysis)."
        );
      } catch {
        // best-effort
      }
    };
    void tick();
    const id = window.setInterval(() => { void tick(); }, 4000);
    return () => { cancelled = true; window.clearInterval(id); };
  }, [session.sessionId, session.sessionControlKey]);

  const sendTurn = useCallback(async (opts?: { forceAsk?: boolean; transcriptOverride?: string; source?: string }) => {
    if (!session.sessionControlKey) return;
    const answer = (opts?.transcriptOverride ?? transcriptDraft).trim();
    setBusy(true);
    setError(null);
    try {
      await configure();
      const res = await postLiveKitLabInterviewTurn(session.sessionId, session.sessionControlKey, {
        transcriptText: answer,
        latestCandidateAnswer: answer,
        currentQuestion: currentQuestion || undefined,
        forceAsk: Boolean(opts?.forceAsk),
        source: opts?.source || (opts?.transcriptOverride ? "speech" : "manual"),
        config: configPayload,
      });
      setDecision(res.decision);
      setHistory(res.state.history || []);
      if (answer) setTranscriptDraft("");
      if (res.decision.should_speak && res.decision.question) {
        const q = res.decision.question;
        setDeliveryStatus("generated");
        if (q !== lastSpokenRef.current) {
          lastSpokenRef.current = q;
          setCurrentQuestion(q);
          speakText(q, (s) => {
            setDeliveryStatus(s);
            if (s === "speaking_browser_tts" || s === "spoken_browser_tts") setLastDeliveredQuestion(q);
          });
        } else {
          setCurrentQuestion(q);
          setDeliveryStatus("not_spoken");
        }
      } else {
        setDeliveryStatus(res.decision.action === "wait" ? "not_spoken" : "cancelled");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Interview turn failed");
    } finally {
      setBusy(false);
    }
  }, [session.sessionId, session.sessionControlKey, transcriptDraft, currentQuestion, configPayload, configure]);

  const startListening = useCallback(() => {
    const w = window as any;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      setError("Speech recognition is not supported in this browser. Type the candidate answer manually.");
      return;
    }
    try {
      const rec = new SR();
      recognitionRef.current = rec;
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";
      let finalText = "";
      rec.onresult = (event: any) => {
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const txt = res?.[0]?.transcript || "";
          if (res.isFinal) finalText += txt + " ";
          else interim += txt;
        }
        const combined = (finalText + " " + interim).trim();
        if (combined) setTranscriptDraft(combined);
        // Auto-send when we get a final chunk and setting enabled.
        if (autoAskOnFinal && finalText.trim()) {
          const toSend = finalText.trim();
          finalText = "";
          void sendTurn({ transcriptOverride: toSend, source: "speech" });
        }
      };
      rec.onerror = (ev: any) => {
        setError(`Speech recognition error: ${ev?.error || "unknown"}`);
        setListening(false);
      };
      rec.onend = () => { setListening(false); recognitionRef.current = null; };
      rec.start();
      setListening(true);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to start speech recognition.");
    }
  }, [autoAskOnFinal, sendTurn]);

  const stopListening = useCallback(() => {
    try { recognitionRef.current?.stop?.(); } catch {}
    setListening(false);
  }, []);

  const handleReset = useCallback(async () => {
    if (!session.sessionControlKey) return;
    try {
      await resetLiveKitLabInterview(session.sessionId, session.sessionControlKey);
      try { window.speechSynthesis?.cancel(); } catch {}
      setHistory([]);
      setDecision(null);
      setCurrentQuestion("");
      setLastDeliveredQuestion("");
      setDeliveryStatus("idle");
      lastSpokenRef.current = "";
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Reset failed");
    }
  }, [session.sessionId, session.sessionControlKey]);

  return (
    <div style={{ background: "#071326", border: "1px solid #ffffff14", borderRadius: 12, padding: 16, color: "#cbd5e1", display: "grid", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <div>
          <strong style={{ color: "#e2e8f0" }}>Screen-Aware Interview Intelligence (Phase 4)</strong>
          <div style={{ fontSize: 12, color: "#94a3b8" }}>Combines screen context + candidate speech + JD/skills + history. Speaks questions via browser TTS.</div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" onClick={() => void sendTurn({ forceAsk: true, source: "manual_force" })} disabled={busy} style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #3b82f655", background: "#1d4ed822", color: "#bfdbfe", cursor: "pointer" }}>Ask now</button>
          <button type="button" onClick={() => void handleReset()} style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #ffffff22", background: "transparent", color: "#cbd5e1", cursor: "pointer" }}>Reset</button>
        </div>
      </div>

      <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
        <div style={{ background: "#0b1730", border: "1px solid #ffffff12", borderRadius: 10, padding: 10, fontSize: 12 }}>
          <div style={{ color: "#94a3b8" }}>Interview session status</div>
          <div style={{ color: "#e2e8f0" }}>Active (lab session {session.sessionId.slice(0, 16)}...)</div>
        </div>
        <div style={{ background: "#0b1730", border: "1px solid #ffffff12", borderRadius: 10, padding: 10, fontSize: 12 }}>
          <div style={{ color: "#94a3b8" }}>VoiceKit connection status</div>
          <div style={{ color: "#fbbf24" }}>Not connected to this LiveKit-lab room. VoiceKit is external; no real-time tool/prompt injection API is exposed by current integration.</div>
        </div>
        <div style={{ background: "#0b1730", border: "1px solid #ffffff12", borderRadius: 10, padding: 10, fontSize: 12 }}>
          <div style={{ color: "#94a3b8" }}>Question delivery status</div>
          <div style={{ color: "#e2e8f0" }}>{({
            idle: "Idle",
            generated: "Generated (not spoken)",
            queued: "Queued (browser TTS fallback)",
            speaking_browser_tts: "Speaking (browser TTS fallback)",
            spoken_browser_tts: "Spoken (browser TTS fallback, confirmed by browser event)",
            tts_error: "TTS error (not spoken)",
            not_spoken: "Not spoken (decision did not request speech)",
            cancelled: "Cancelled / not delivered",
          } as const)[deliveryStatus]}</div>
          {lastDeliveredQuestion && <div style={{ color: "#94a3b8", marginTop: 4 }}>Last delivered: {lastDeliveredQuestion.slice(0, 80)}{lastDeliveredQuestion.length > 80 ? "..." : ""}</div>}
        </div>
      </div>

      <div style={{ background: "#0b1730", border: "1px solid #ffffff12", borderRadius: 10, padding: 10, fontSize: 12 }}>
        <div style={{ color: "#94a3b8" }}>Current screen context (live)</div>
        <div style={{ color: "#e2e8f0" }}>{screenContextSummary}</div>
      </div>

      <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
        <label style={{ fontSize: 12, color: "#94a3b8" }}>Job description / focus
          <textarea value={jdText} onChange={(e) => setJdText(e.target.value)} rows={3} style={{ width: "100%", marginTop: 4, padding: 8, borderRadius: 8, border: "1px solid #ffffff18", background: "#0b1730", color: "#e2e8f0" }} />
        </label>
        <label style={{ fontSize: 12, color: "#94a3b8" }}>Role skills (comma separated)
          <textarea value={skillsText} onChange={(e) => setSkillsText(e.target.value)} rows={3} style={{ width: "100%", marginTop: 4, padding: 8, borderRadius: 8, border: "1px solid #ffffff18", background: "#0b1730", color: "#e2e8f0" }} />
        </label>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button type="button" onClick={() => (listening ? stopListening() : startListening())} disabled={!speechSupported && !listening}
          style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "8px 12px", borderRadius: 8, border: "1px solid #ffffff22", background: listening ? "#7f1d1d55" : "#0f172a", color: listening ? "#fecaca" : "#e2e8f0", cursor: "pointer" }}>
          {listening ? <MicOff size={14} /> : <Mic size={14} />} {listening ? "Stop listening" : "Listen (mic)"}
        </button>
        <label style={{ fontSize: 12, color: "#94a3b8", display: "inline-flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" checked={autoAskOnFinal} onChange={(e) => setAutoAskOnFinal(e.target.checked)} />
          Auto-generate on final speech
        </label>
        <span style={{ fontSize: 12, color: speechSupported ? "#86efac" : "#fbbf24" }}>{speechSupported ? "Speech recognition supported" : "Speech recognition unavailable (type answer manually)"}</span>
      </div>

      <label style={{ fontSize: 12, color: "#94a3b8" }}>Candidate answer / transcript (live)
        <textarea value={transcriptDraft} onChange={(e) => setTranscriptDraft(e.target.value)} rows={3} placeholder="Speak or type the candidate's answer here..." style={{ width: "100%", marginTop: 4, padding: 10, borderRadius: 8, border: "1px solid #ffffff18", background: "#0b1730", color: "#e2e8f0" }} />
      </label>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" onClick={() => void sendTurn({ source: "manual_text" })} disabled={busy} style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "9px 14px", borderRadius: 8, border: "1px solid #22c55e55", background: "#14532d33", color: "#bbf7d0", cursor: "pointer", fontWeight: 600 }}>
          <Send size={14} /> {busy ? "Generating..." : "Send answer & generate next question"}
        </button>
        <button type="button" onClick={() => { if (currentQuestion) { setDeliveryStatus("generated"); speakText(currentQuestion, (s) => { setDeliveryStatus(s); if (s === "speaking_browser_tts" || s === "spoken_browser_tts") setLastDeliveredQuestion(currentQuestion); }); } }} disabled={!currentQuestion} style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "9px 14px", borderRadius: 8, border: "1px solid #ffffff22", background: "transparent", color: "#e2e8f0", cursor: "pointer" }}>
          <Volume2 size={14} /> Speak last question (browser fallback)
        </button>
      </div>

      {error && <div style={{ color: "#fca5a5", fontSize: 12 }}>Error: {error}</div>}

      {decision && (
        <div style={{ background: "#0b1730", border: "1px solid #ffffff12", borderRadius: 10, padding: 12, display: "grid", gap: 6 }}>
          <div style={{ fontSize: 12, color: "#94a3b8" }}>Latest decision</div>
          <div><strong style={{ color: "#e2e8f0" }}>Action:</strong> {decision.action} Aï¿½ <strong style={{ color: "#e2e8f0" }}>Type:</strong> {decision.question_type} Aï¿½ <strong style={{ color: "#e2e8f0" }}>Confidence:</strong> {decision.confidence.toFixed(2)}</div>
          {decision.question && <div style={{ color: "#f8fafc" }}><strong>Suggested contextual question:</strong> {decision.question}</div>}
          <div style={{ fontSize: 12, color: "#cbd5e1" }}><strong>Reason:</strong> {decision.reason}</div>
          <div style={{ fontSize: 12, color: "#94a3b8" }}>
            Screen evidence: {decision.evidence.screen_application || "unknown"} / {decision.evidence.screen_activity || "n/a"}
            {decision.evidence.screen_errors?.length ? ` Aï¿½ errors: ${decision.evidence.screen_errors.join("; ")}` : ""}
          </div>
          {decision.evidence.uncertainty_flags?.length ? <div style={{ fontSize: 12, color: "#fbbf24" }}>Uncertainty: {decision.evidence.uncertainty_flags.join(", ")}</div> : null}
        </div>
      )}

      <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
        <div style={{ background: "#0b1730", border: "1px solid #ffffff12", borderRadius: 10, padding: 12 }}>
          <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 6 }}>Conversation</div>
          <div style={{ display: "grid", gap: 6, maxHeight: 220, overflowY: "auto" }}>
            {history.length === 0 && <div style={{ fontSize: 12, color: "#64748b" }}>No turns yet.</div>}
            {history.slice(-12).map((t, i) => (
              <div key={`${t.timestamp || i}-${i}`} style={{ fontSize: 12, padding: "6px 8px", borderRadius: 8, background: t.role === "interviewer" ? "#172554" : "#052e1a", border: "1px solid #ffffff10" }}>
                <strong style={{ color: t.role === "interviewer" ? "#bfdbfe" : "#bbf7d0" }}>{t.role === "interviewer" ? "Interviewer" : "Candidate"}:</strong> {t.text}
              </div>
            ))}
          </div>
        </div>
        <div style={{ background: "#0b1730", border: "1px solid #ffffff12", borderRadius: 10, padding: 12 }}>
          <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 6 }}>Evaluation signals (for Phase 5)</div>
          {!decision?.evaluation_signals && <div style={{ fontSize: 12, color: "#64748b" }}>No signals yet.</div>}
          {decision?.evaluation_signals && (
            <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 11, color: "#cbd5e1" }}>{JSON.stringify({ evaluation_signals: decision.evaluation_signals, context_used: decision.context_used, suggested_next_topics: decision.suggested_next_topics }, null, 2)}</pre>
          )}
        </div>
      </div>
    </div>
  );
}

function LabRoomInner({
  session,
  onLeave,
}: {
  session: CreateLiveKitLabSessionResponse;
  onLeave: () => void;
}) {
  const room = useRoomContext();
  const connectionState = useConnectionState();
  const { localParticipant, isCameraEnabled } = useLocalParticipant();
  const [cameraError, setCameraError] = useState<string | null>(null);
  const {
    startScreenShare,
    stopScreenShare,
    isScreenSharing,
    screenShareStatus,
    screenVideoRef,
    screenShareError,
  } = useScreenShare();

  const isConnected = connectionState === "connected";
  const isStarting = screenShareStatus === "starting";

  const handleShareClick = async () => {
    if (isScreenSharing) {
      await stopScreenShare();
    } else {
      await startScreenShare();
    }
  };

  const handleCameraClick = async () => {
    setCameraError(null);
    try {
      await localParticipant.setCameraEnabled(!isCameraEnabled);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : "Camera toggle failed.");
    }
  };

  const handleLeave = async () => {
    try {
      await stopScreenShare();
    } catch {
      // best effort
    }
    // Mark the lab session ended so the observer runner can exit gracefully.
    // Best-effort: leaving the room should still work even if this call fails.
    if (session.sessionControlKey) {
      try {
        await endLiveKitLabSession(session.sessionId, session.sessionControlKey);
      } catch {
        // ignore; observer will remain until session is ended by controller
      }
    }
    try {
      room.disconnect();
    } catch {
      // ignore
    }
    onLeave();
  };

  return (
    <main
      className="web-call-root call-shell"
      style={{
        display: "grid",
        gridTemplateRows: "auto minmax(0, 1fr) auto",
        background: "#0f1f3d",
        height: "min(920px, calc(100vh - 32px))",
        minHeight: "min(680px, calc(100vh - 32px))",
      }}
    >
      <header className="call-header" style={{ padding: "20px 28px", borderBottom: "1px solid #ffffff12", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
        <div>
          <div style={{ color: "#e2e8f0", fontWeight: 700 }}>Independent LiveKit Lab (Screen Share Test)</div>
          <div style={{ color: "#94a3b8", fontSize: 12, marginTop: 4 }}>
            Session: <code>{session.sessionId}</code> Â· Room: <code>{session.roomName}</code> Â· Identity: <code>{session.candidate.identity}</code>
          </div>
        </div>
        <div className="connection" aria-live="polite" style={{ display: "flex", alignItems: "center", gap: 8, color: "#cbd5e1" }}>
          <Radio size={15} />
          <span>{isConnected ? "Connected" : "Connecting"}</span>
        </div>
      </header>

      <div style={{ minHeight: 0, padding: 20, display: "grid", gap: 16, alignContent: "start", overflowY: "auto" }}>
        <div style={{ background: "#0b1730", border: "1px solid #ffffff14", borderRadius: 12, padding: 16, color: "#cbd5e1" }}>
          <p style={{ margin: 0, lineHeight: 1.5 }}>
            This mode connects to an independent LiveKit room (no VoiceKit). Use <strong>Share Screen</strong> to publish a screen-share track.
            The Python Screen Intelligence observer should join the same room and receive only screen-share frames.
          </p>
        </div>

        <ScreenIntelligencePanel session={session} />

        <ScreenAwareInterviewPanel session={session} />

        <div style={{ background: "#050b14", border: "1px solid #ffffff14", borderRadius: 12, minHeight: 360, position: "relative", overflow: "hidden" }}>
          <video
            ref={screenVideoRef}
            autoPlay
            playsInline
            muted
            data-testid="lab-screen-share-video"
            style={{ width: "100%", height: "100%", minHeight: 360, objectFit: "contain", background: "#050b14", display: "block" }}
          />
          {!isScreenSharing && (
            <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "#94a3b8", textAlign: "center", padding: 24 }}>
              <div>
                <MonitorUp size={36} style={{ marginBottom: 10 }} />
                <div>No screen share active.</div>
                <div style={{ fontSize: 12, marginTop: 6 }}>Click "Share Screen" and pick a window/screen.</div>
              </div>
            </div>
          )}
          <div style={{ position: "absolute", top: 12, left: 12, background: "rgba(0,0,0,0.6)", color: "#e2e8f0", fontSize: 12, padding: "6px 10px", borderRadius: 999, border: "1px solid #ffffff18" }}>
            Screen share: {screenShareStatus}
          </div>
        </div>

        {screenShareError && (
          <div role="alert" style={{ color: "#fca5a5", background: "#7f1d1d33", border: "1px solid #f8717144", padding: 12, borderRadius: 8 }}>
            {screenShareError}
          </div>
        )}
        {cameraError && (
          <div role="alert" style={{ color: "#fca5a5", background: "#7f1d1d33", border: "1px solid #f8717144", padding: 12, borderRadius: 8 }}>
            {cameraError}
          </div>
        )}
      </div>

      <div
        style={{
          padding: "18px 28px 24px",
          borderTop: "1px solid #ffffff10",
          background: "#0a162b",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <button
          type="button"
          onClick={() => void handleCameraClick()}
          disabled={!isConnected}
          aria-pressed={isCameraEnabled}
          data-testid="lab-camera-toggle"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "10px 16px",
            borderRadius: 10,
            border: "1px solid " + (isCameraEnabled ? "rgba(74,222,128,0.45)" : "rgba(148,163,184,0.28)"),
            background: isCameraEnabled ? "rgba(34,197,94,0.14)" : "rgba(15,23,42,0.55)",
            color: isCameraEnabled ? "#86efac" : "#e2e8f0",
            fontWeight: 600,
            cursor: !isConnected ? "not-allowed" : "pointer",
            opacity: !isConnected ? 0.7 : 1,
          }}
        >
          {isCameraEnabled ? <Camera size={16} /> : <CameraOff size={16} />}
          <span>{isCameraEnabled ? "Camera On" : "Enable Camera"}</span>
        </button>
        <button
          type="button"
          onClick={() => void handleShareClick()}
          disabled={!isConnected || isStarting}
          aria-pressed={isScreenSharing}
          data-testid="lab-screen-share-toggle"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "10px 18px",
            borderRadius: 10,
            border: "1px solid " + (isScreenSharing ? "rgba(248,113,113,0.55)" : "rgba(96,165,250,0.55)"),
            background: isScreenSharing ? "rgba(239,68,68,0.16)" : "rgba(37,99,235,0.22)",
            color: isScreenSharing ? "#fca5a5" : "#dbeafe",
            fontWeight: 700,
            cursor: !isConnected || isStarting ? "not-allowed" : "pointer",
            opacity: !isConnected || isStarting ? 0.7 : 1,
            boxShadow: isScreenSharing ? "none" : "0 0 0 1px rgba(59,130,246,0.15) inset",
          }}
        >
          {isScreenSharing ? <MonitorOff size={16} /> : <MonitorUp size={16} />}
          <span>{isStarting ? "Starting share..." : isScreenSharing ? "Stop Sharing" : "Share Screen"}</span>
        </button>
        <button
          type="button"
          onClick={() => void handleLeave()}
          style={{ padding: "10px 16px", borderRadius: 10, border: "1px solid #ffffff22", background: "#1f2937", color: "#fff", fontWeight: 600, cursor: "pointer" }}
        >
          Leave Lab Room
        </button>
      </div>
    </main>
  );
}

export default function LiveKitLabPage() {
  const [state, setState] = useState<UiState>({ kind: "idle" });
  const [candidateName, setCandidateName] = useState("Lab Candidate");
  const [jobTitle, setJobTitle] = useState("Screen Share Test");
  const [connect, setConnect] = useState(false);

  const createSession = useCallback(async () => {
    setState({ kind: "creating" });
    try {
      const data = await createLiveKitLabSession({ candidateName, jobTitle });
      setState({ kind: "ready", data });
      setConnect(true);
    } catch (err) {
      setState({ kind: "error", message: err instanceof Error ? err.message : "Failed to create lab session." });
    }
  }, [candidateName, jobTitle]);

  const leave = useCallback(() => {
    setConnect(false);
    setState({ kind: "idle" });
  }, []);

  const readyData = state.kind === "ready" ? state.data : null;
  const roomKey = useMemo(() => (readyData ? `${readyData.sessionId}:${readyData.candidate.identity}` : "none"), [readyData]);

  return (
    <div className="web-call-room">
      {state.kind !== "ready" && (
        <div style={{ maxWidth: 860, margin: "40px auto", padding: 24, fontFamily: "Inter, Arial, sans-serif" }}>
          <h1 style={{ marginBottom: 8 }}>Independent LiveKit Lab</h1>
          <p style={{ color: "#475569", marginTop: 0 }}>
            Creates an independent LiveKit room for screen-share testing. This does <strong>not</strong> use VoiceKit and does not start the AI interview flow.
          </p>
          <div style={{ display: "grid", gap: 12, background: "#fff", padding: 20, borderRadius: 12, border: "1px solid #e2e8f0" }}>
            <label>Candidate name<input value={candidateName} onChange={(e) => setCandidateName(e.target.value)} style={{ display: "block", width: "100%", padding: 10, marginTop: 4 }} /></label>
            <label>Test label<input value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} style={{ display: "block", width: "100%", padding: 10, marginTop: 4 }} /></label>
            <button
              onClick={() => void createSession()}
              disabled={state.kind === "creating"}
              style={{ padding: "12px 16px", background: "#1d4ed8", color: "#fff", border: 0, borderRadius: 8, fontWeight: 700, cursor: "pointer" }}
            >
              {state.kind === "creating" ? "Creating lab session..." : "Create independent LiveKit lab session"}
            </button>
            {state.kind === "error" && (
              <div role="alert" style={{ color: "#b91c1c", display: "flex", gap: 8, alignItems: "flex-start" }}>
                <AlertCircle size={18} />
                <span>{state.message}</span>
              </div>
            )}
          </div>
          <p style={{ marginTop: 16, color: "#64748b", fontSize: 13 }}>
            Requires backend LiveKit lab env vars. The observer token is never shown here.
          </p>
        </div>
      )}

      {state.kind === "ready" && readyData && (
        <LiveKitRoom
          key={roomKey}
          token={readyData.candidate.token}
          serverUrl={readyData.candidate.wsUrl}
          connect={connect}
          video={false}
          audio={false}
          data-lk-theme="default"
          style={{ height: "100%", width: "100%" }}
        >
          <LabRoomInner session={readyData} onLeave={leave} />
          <RoomAudioRenderer />
        </LiveKitRoom>
      )}

      {state.kind === "creating" && (
        <div style={{ position: "fixed", inset: 0, display: "none" }} aria-hidden="true" />
      )}
    </div>
  );
}

