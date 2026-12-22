import { useEffect, useRef, useState } from 'react';
import { Monitor, Play, Square, Radio } from 'lucide-react';
import { callTool, localLab, type Decision, type Tool } from '@/lib/screenApi';
import { sampleScreen } from '@/lib/sampleScreen';
import { useAnalysisControl } from '@/components/ai-video/useAnalysisControl';
import { useScreenCapture } from '@/components/ai-video/useScreenCapture';
import './screenLab.css';

export default function ScreenLab() {
  const video = useRef<HTMLVideoElement>(null);
  const [task, setTask] = useState('Implement pagination for a users API');
  const [demo, setDemo] = useState(false);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [pending, setPending] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [spoken, setSpoken] = useState(false);
  const [reply, setReply] = useState<Decision | null>(null);
  const [error, setError] = useState('');
  const access: typeof localLab | null = stream ? localLab : null;
  const { control, connectionError } = useAnalysisControl(access, task, demo);
  const message = useScreenCapture(video, access, control);
  const state = control?.snapshot;
  const running = !!control?.share;
  const ready = state?.questions.filter((q) => q.status === 'ready').length || 0;
  const locked = !!stream || pending;

  useEffect(() => {
    if (!stream) return;
    const el = video.current;
    el.srcObject = stream;
    const track = stream.getVideoTracks()[0];
    track.onended = () => setStream(null);
    return () => {
      track.onended = null;
      track.stop();
      el.srcObject = null;
    };
  }, [stream]);

  function record(text: string) {
    const entry = new Date().toLocaleTimeString() + ' · ' + text;
    setLog((previous) => [entry, ...previous].slice(0, 10));
  }

  useEffect(() => {
    if (stream && message) record(message);
  }, [stream, message]);

  useEffect(() => {
    if (state?.analyzed) record('Analyzed frame ' + state.events[0].seq);
  }, [state?.analyzed]);

  async function start(sample: boolean) {
    setPending(true);
    setError('');
    try {
      const source = sample
        ? sampleScreen()
        : await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      if (!video.current) {
        source.getTracks().forEach((track) => track.stop());
        return;
      }
      setLog([]);
      setSpoken(false);
      setReply(null);
      setStream(source);
    } catch {
      setError('No window shared. Use localhost or HTTPS and allow screen capture.');
    } finally {
      setPending(false);
    }
  }

  async function simulate(tool: Tool) {
    setPending(true);
    try {
      const result = await callTool(control.id, tool, spoken ? reply?.question_id : undefined);
      setReply(result.guidance || null);
      setSpoken(false);
      const labels = {
        start_screen_analysis: 'Analysis started',
        stop_screen_analysis: 'Analysis stopped',
        get_screen_question: 'Question requested',
      };
      record(labels[tool] + (result.guidance ? ' · ' + result.guidance.action : ''));
      setError(result.reason || '');
    } catch (err) {
      setError(String(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="screen-lab">
      <header>
        <a href="/">← Interview lab</a>
        <span>Developer tools / No VoiceKit</span>
      </header>
      <h1>Screen analysis</h1>
      <p>Share a window or run the sample. The preview stays local until you start analysis.</p>
      <section className="sl-config">
        <label>
          Practical task
          <input disabled={locked} value={task} onChange={(e) => setTask(e.target.value)} />
        </label>
        <label>
          Analysis
          <select
            disabled={locked}
            value={demo ? 'demo' : 'vision'}
            onChange={(e) => setDemo(e.target.value === 'demo')}
          >
            <option value="demo">Simulation · fixed answers</option>
            <option value="vision">Live vision model</option>
          </select>
        </label>
      </section>
      <div className="sl-columns">
        <div>
          <section>
            <h2>
              <Monitor size={18} /> Capture <small>{stream ? 'Sharing' : 'Off'}</small>
            </h2>
            <div className="sl-preview">
              <video ref={video} autoPlay muted playsInline hidden={!stream} />
              {!stream && <span>Choose a sample or share a window</span>}
            </div>
            <p>
              {demo
                ? 'Simulation uploads images to this backend and returns a fixed SQL example. No model call.'
                : 'Images go to the configured vision provider. Share only task content.'}{' '}
              Starting analysis sends screenshots. Observations and questions are saved.
            </p>
            <div className="sl-actions">
              {stream ? (
                <button onClick={() => setStream(null)}>
                  <Square size={15} />
                  Stop sharing
                </button>
              ) : (
                <>
                  <button disabled={locked} onClick={() => start(true)}>
                    <Play size={15} />
                    Run sample
                  </button>
                  <button disabled={locked} onClick={() => start(false)}>
                    Share window
                  </button>
                </>
              )}
            </div>
            <p role="status">{stream ? connectionError || message : 'Preview off'}</p>
          </section>
          <section className="sl-activity">
            <h2>Activity</h2>
            {log.length ? log.map((line, index) => <p key={index}>{line}</p>) : <p>No activity yet.</p>}
          </section>
        </div>
        <div>
          <section>
            <h2>
              <Radio size={18} /> VoiceKit tools{' '}
              <small>{control?.paused ? 'Paused' : running ? 'Running' : 'Off'}</small>
            </h2>
            <div className="sl-actions">
              <button
                disabled={!control || pending || running}
                onClick={() => simulate('start_screen_analysis')}
              >
                Start analysis
              </button>
              <button disabled={!control || pending} onClick={() => simulate('get_screen_question')}>
                Get question
              </button>
              <button disabled={!running || pending} onClick={() => simulate('stop_screen_analysis')}>
                Stop analysis
              </button>
            </div>
            <p>
              {control && 'Every ' + control.intervalMs / 1000 + 's · '}
              {state?.analyzed || 0} analyzed · {ready} {ready === 1 ? 'question' : 'questions'} ready
            </p>
            <p aria-live="polite">
              {reply && stream
                ? reply.action.toUpperCase() + ' · ' + (reply.question || 'No fresh question available.')
                : 'Stop analysis to pause uploads while keeping the window shared.'}
            </p>
            {stream && reply?.question_id && (
              <label>
                <input type="checkbox" checked={spoken} onChange={(e) => setSpoken(e.target.checked)} />{' '}
                Confirm spoken on the next question request
              </label>
            )}
            {(error || control?.error) && <p role="alert">{error || control.error}</p>}
          </section>
          <section>
            <h2>
              Session memory <small>{state?.busy ? 'Analyzing…' : ''}</small>
            </h2>
            <p>{state?.events[0]?.summary || 'Waiting for the first observation.'}</p>
            {state?.events.map((e) => (
              <article key={e.captured}>
                <small>
                  {new Date(e.captured).toLocaleTimeString()} · Frame {e.seq}
                </small>
                {e.observation}
              </article>
            ))}
          </section>
          <section>
            <h2>Saved questions</h2>
            {!state?.questions.length && (
              <p>Questions appear when the backend finds a relevant follow-up.</p>
            )}
            {state?.questions.map((q) => (
              <article key={q.id}>
                <small>{q.status}</small>
                {q.question}
              </article>
            ))}
          </section>
        </div>
      </div>
    </main>
  );
}
