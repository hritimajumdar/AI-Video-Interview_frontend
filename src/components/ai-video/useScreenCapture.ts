import { useEffect, useState, type RefObject } from 'react';
import { uploadFrame, type Access, type Control } from '@/lib/screenApi';
import { screenshot } from '@/lib/screenshot';

export function useScreenCapture(
  video: RefObject<HTMLVideoElement | null>,
  access: Access | null,
  control: Control | null,
) {
  const [message, setMessage] = useState('');
  const { id, share, intervalMs, paused } = control || {};

  useEffect(() => {
    setMessage('');
    if (!access || !share || paused) return;
    const canvas = document.createElement('canvas');
    const controller = new AbortController();
    const { signal } = controller;
    let lastHash = '';
    let lastSent = 0;
    let seq = 0;
    let busy = false;

    async function tick() {
      const el = video.current;
      if (busy || signal.aborted || !el?.videoWidth || el.readyState < 2) return;
      busy = true;
      try {
        const { jpeg, hash } = await screenshot(el, canvas);
        if (signal.aborted) return;
        if (lastHash === hash && Date.now() - lastSent < 15000) {
          setMessage('Unchanged frame skipped');
          return;
        }
        await uploadFrame(access, id, share, ++seq, jpeg, signal);
        if (signal.aborted) return;
        lastSent = Date.now();
        lastHash = hash;
        setMessage('Sent frame ' + seq);
      } catch (error) {
        if (!signal.aborted) setMessage(error instanceof Error ? error.message : 'Capture failed');
      } finally {
        busy = false;
      }
    }

    // First capture is immediate. Later checks use the backend's configured interval.
    const timer = window.setInterval(tick, intervalMs);
    void tick();
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [access, video, id, share, intervalMs, paused]);

  if (!control) return 'Connecting…';
  if (!share) return control.error || 'Analysis off';
  return control.error || message || 'Analysis running';
}
