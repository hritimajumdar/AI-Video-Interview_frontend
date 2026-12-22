import { useEffect, useState } from 'react';
import { watchControls, type Access, type Control } from '@/lib/screenApi';

export function useAnalysisControl(access: Access | null, task = '', demo = false) {
  const [control, setControl] = useState<Control | null>(null);
  const [connectionError, setError] = useState('');

  useEffect(() => {
    setControl(null);
    setError('');
    if (!access) return;

    const controller = new AbortController();
    function disconnect() {
      controller.abort();
      setControl(null);
    }
    watchControls(access, task, demo, controller.signal, setControl).catch((error) => {
      if (controller.signal.aborted) return;
      disconnect();
      setError(error.message);
    });
    window.addEventListener('pagehide', disconnect);
    return () => {
      window.removeEventListener('pagehide', disconnect);
      controller.abort();
    };
  }, [access, task, demo]);

  return { control: access ? control : null, connectionError };
}
