import React, { useEffect, useRef, useState } from "react";
import { Bot, Camera, Mic, MicOff, Video, VideoOff, CheckCircle2, ShieldCheck, Sparkles, ExternalLink } from "lucide-react";
import { joinAiMeetSession, type AiVideoSessionInfo } from "@/lib/aiVideoInterviewApi";

interface AiVideoLobbyProps {
  session: AiVideoSessionInfo;
  onStart: (stream: MediaStream) => void;
}

const btnBase: React.CSSProperties = { border: 0, borderRadius: 10, padding: '10px 14px', fontWeight: 600, cursor: 'pointer' };

export const AiVideoLobby: React.FC<AiVideoLobbyProps> = ({ session, onStart }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);

  const [hasCamera, setHasCamera] = useState<boolean | null>(null);
  const [hasMic, setHasMic] = useState<boolean | null>(null);
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [isMicOn, setIsMicOn] = useState(true);
  const [micLevel, setMicLevel] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  const isGoogleMeet = session.mode === "google_meet" || !!session.meetUrl;
  const [meetJoinedUrl, setMeetJoinedUrl] = useState<string | null>(null);
  const [isJoiningMeet, setIsJoiningMeet] = useState(false);

  useEffect(() => {
    let active = true;
    async function setupDevices() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
          audio: true,
        });
        if (!active) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        setHasCamera(true);
        setHasMic(true);
        if (videoRef.current) videoRef.current.srcObject = stream;
        try {
          const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const audioCtx = new AudioContextClass();
          audioContextRef.current = audioCtx;
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 64;
          const source = audioCtx.createMediaStreamSource(stream);
          source.connect(analyser);
          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          const updateAudioLevel = () => {
            if (!active) return;
            analyser.getByteFrequencyData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
            setMicLevel(Math.min(100, Math.round((sum / dataArray.length / 128) * 100)));
            animFrameRef.current = requestAnimationFrame(updateAudioLevel);
          };
          updateAudioLevel();
        } catch { /* meter optional */ }
      } catch (err: unknown) {
        const error = err as Error;
        setHasCamera(false); setHasMic(false);
        setErrorMessage(error.name === "NotAllowedError"
          ? "Camera and microphone permissions are required. Please enable them in your browser settings to continue."
          : "Could not detect camera or microphone. Please ensure your devices are connected.");
      }
    }
    setupDevices();
    return () => {
      active = false;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (audioContextRef.current && audioContextRef.current.state !== "closed") audioContextRef.current.close().catch(() => {});
    };
  }, []);

  const toggleCamera = () => {
    if (!streamRef.current) return;
    const tracks = streamRef.current.getVideoTracks();
    tracks.forEach((t) => { t.enabled = !t.enabled; });
    setIsCameraOn(tracks[0]?.enabled ?? false);
  };
  const toggleMic = () => {
    if (!streamRef.current) return;
    const tracks = streamRef.current.getAudioTracks();
    tracks.forEach((t) => { t.enabled = !t.enabled; });
    setIsMicOn(tracks[0]?.enabled ?? false);
  };
  const handleStartInterview = () => {
    if (!streamRef.current) return;
    setIsStarting(true);
    onStart(streamRef.current);
  };
  const handleJoinMeet = async () => {
    setIsJoiningMeet(true);
    setErrorMessage(null);
    try {
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
      const token = window.location.pathname.split("/").pop() || "";
      const res = await joinAiMeetSession(token);
      if (res?.meetUrl) { setMeetJoinedUrl(res.meetUrl); window.open(res.meetUrl, "_blank"); }
    } catch (err: unknown) {
      setErrorMessage((err as Error).message || "Failed to launch Google Meet session");
    } finally {
      setIsJoiningMeet(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg,#0B0F19,#111827,#0F172A)', color: '#e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, fontFamily: 'Inter, Arial, sans-serif' }}>
      <div style={{ width: '100%', maxWidth: 980 }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 20, borderBottom: '1px solid #334155', marginBottom: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ width: 40, height: 40, borderRadius: 12, background: 'linear-gradient(135deg,#06b6d4,#4f46e5)', display: 'grid', placeItems: 'center' }}><Bot size={22} color="#fff" /></div>
            <div>
              <h1 style={{ margin: 0, fontSize: 22 }}>HireBot AI Video Interview</h1>
              <p style={{ margin: 0, fontSize: 12, color: '#94a3b8' }}>Automated Technical Competency Evaluation</p>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px', borderRadius: 999, background: '#1e293b', border: '1px solid #334155', fontSize: 12 }}>
            <ShieldCheck size={14} color="#34d399" /><span>Encrypted Session</span>
          </div>
        </header>

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.2fr) minmax(0,1fr)', gap: 24 }}>
          <div>
            <div style={{ position: 'relative', aspectRatio: '16/9', borderRadius: 16, overflow: 'hidden', background: '#0f172a', border: '1px solid #334155' }}>
              <video ref={videoRef} autoPlay playsInline muted style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)', opacity: isCameraOn ? 1 : 0 }} />
              {!isCameraOn && (
                <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, color: '#64748b', background: '#0f172a' }}>
                  <VideoOff size={40} /><span>Camera is paused</span>
                </div>
              )}
              <div style={{ position: 'absolute', top: 12, left: 12, padding: '4px 10px', borderRadius: 999, background: 'rgba(0,0,0,.6)', fontSize: 12 }}>Self View Mirror</div>
              <div style={{ position: 'absolute', bottom: 12, left: '50%', transform: 'translateX(-50%)', display: 'flex', gap: 10, padding: '8px 12px', borderRadius: 999, background: 'rgba(0,0,0,.7)' }}>
                <button type="button" onClick={toggleMic} style={{ ...btnBase, padding: 10, borderRadius: 999, background: isMicOn ? '#334155' : '#dc2626', color: '#fff' }} title={isMicOn ? "Mute Microphone" : "Unmute Microphone"}>{isMicOn ? <Mic size={16} /> : <MicOff size={16} />}</button>
                <button type="button" onClick={toggleCamera} style={{ ...btnBase, padding: 10, borderRadius: 999, background: isCameraOn ? '#334155' : '#dc2626', color: '#fff' }} title={isCameraOn ? "Turn Off Camera" : "Turn On Camera"}>{isCameraOn ? <Camera size={16} /> : <VideoOff size={16} />}</button>
              </div>
            </div>
            <div style={{ marginTop: 10, fontSize: 12, color: '#94a3b8' }}>Mic level: <span style={{ display: 'inline-block', width: 120, height: 8, background: '#1e293b', borderRadius: 999, verticalAlign: 'middle', overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${micLevel}%`, background: '#22c55e' }} /></span></div>
            {errorMessage && <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: '#450a0a', border: '1px solid #7f1d1d', color: '#fecaca' }}>{errorMessage}</div>}
          </div>

          <div style={{ background: '#111827cc', border: '1px solid #334155', borderRadius: 16, padding: 20 }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '4px 10px', borderRadius: 999, background: '#1e293b', fontSize: 12, marginBottom: 12 }}><Sparkles size={14} color="#22d3ee" /> Ready when you are</div>
            <h2 style={{ margin: '0 0 8px' }}>{session.candidateName}</h2>
            <p style={{ margin: 0, color: '#cbd5e1' }}>Role: <strong>{session.jobTitle}</strong></p>
            {session.companyName && <p style={{ margin: '8px 0 0', color: '#94a3b8' }}>Company: {session.companyName}{session.hiringClientName && session.hiringClientName !== session.companyName ? ` (for ${session.hiringClientName})` : ''}</p>}
            {session.mustSkills?.length > 0 && <p style={{ margin: '10px 0 0', color: '#94a3b8', fontSize: 13 }}><strong style={{ color: '#cbd5e1' }}>Must-have:</strong> {session.mustSkills.join(', ')}</p>}
            {session.goodSkills?.length > 0 && <p style={{ margin: '6px 0 0', color: '#94a3b8', fontSize: 13 }}><strong style={{ color: '#cbd5e1' }}>Good-to-have:</strong> {session.goodSkills.join(', ')}</p>}

            <div style={{ marginTop: 20, display: 'grid', gap: 10 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, color: '#cbd5e1' }}><CheckCircle2 size={16} color="#34d399" style={{ marginTop: 2 }} /><span>Camera and microphone are working.</span></div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, color: '#cbd5e1' }}><CheckCircle2 size={16} color="#34d399" style={{ marginTop: 2 }} /><span>Pratiksha (AI interviewer) will ask questions one by one and record the interview.</span></div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, color: '#cbd5e1' }}><CheckCircle2 size={16} color="#34d399" style={{ marginTop: 2 }} /><span>Use a quiet place and stable internet.</span></div>
            </div>

            {isGoogleMeet ? (
              <div style={{ marginTop: 20 }}>
                <div style={{ padding: 12, borderRadius: 10, background: '#172554', border: '1px solid #1d4ed8', color: '#bfdbfe', fontSize: 13 }}>
                  <p style={{ margin: 0 }}><strong>Google Meet mode.</strong> <span>Pratiksha (AI Interviewer) will join your Google Meet directly.</span></p>
                </div>
                {meetJoinedUrl ? (
                  <div style={{ marginTop: 12 }}>
                    <p style={{ color: '#cbd5e1' }}>Pratiksha is joining the call. Click below if your meeting tab did not open automatically.</p>
                    <a href={meetJoinedUrl} target="_blank" rel="noreferrer" style={{ ...btnBase, display: 'inline-flex', alignItems: 'center', gap: 8, background: '#2563eb', color: '#fff', textDecoration: 'none' }}>Open Google Meet <ExternalLink size={16} /></a>
                  </div>
                ) : (
                  <button type="button" onClick={handleJoinMeet} disabled={isJoiningMeet} style={{ ...btnBase, marginTop: 12, width: '100%', background: '#2563eb', color: '#fff', opacity: isJoiningMeet ? 0.7 : 1 }}>
                    {isJoiningMeet ? "Connecting Pratiksha to Meet..." : "Join Google Meet"}
                  </button>
                )}
              </div>
            ) : (
              <button type="button" onClick={handleStartInterview} disabled={!hasCamera || !hasMic || isStarting} style={{ ...btnBase, marginTop: 20, width: '100%', background: (!hasCamera || !hasMic || isStarting) ? '#475569' : '#00c9a7', color: '#062e27', fontSize: 15 }}>
                {isStarting ? 'Connecting...' : 'Start AI Interview'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
