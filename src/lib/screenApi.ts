import { API_BASE_URL } from '@/config/env';

export const localLab = Symbol('local screen lab');
export type Access = string | typeof localLab;
export type Tool = 'start_screen_analysis' | 'get_screen_question' | 'stop_screen_analysis';
export type Decision = { action: string; question: string | null; question_id: string | null };
export type Control = {
  id: string;
  share?: string; // A new run ID for each Start. Absent while stopped.
  intervalMs: number;
  error?: string;
  paused?: boolean;
  questionReady?: boolean;
  describeRequest?: number;
  view?: 'editor' | 'empty_editor' | 'terminal' | 'interview' | 'other' | 'unclear';
  snapshot?: {
    busy: boolean;
    analyzed: number;
    events: { captured: number; seq: number; observation: string; summary: string }[];
    questions: { id: string; question: string; status: string }[];
  };
};

async function post(path: string, access: Access, body: object, headers = {}, signal?: AbortSignal) {
  const image = body instanceof Blob;
  const response = await fetch(API_BASE_URL + '/screen/' + path, {
    method: 'POST',
    headers: {
      ...(access === localLab ? { 'X-Screen-Lab': 'local' } : { Authorization: 'Bearer ' + access }),
      'Content-Type': image ? 'image/jpeg' : 'application/json',
      ...headers,
    },
    body: image ? body : JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.message || 'Screen request failed (' + response.status + ')');
  }
  return response;
}

export async function callTool(id: string, tool: Tool, spoken?: string) {
  const response = await post(
    'tools/' + tool,
    localLab,
    { spoken_question_id: spoken },
    { 'X-Screen-Session': id },
  );
  return (await response.json()) as { guidance?: Decision; reason?: string };
}

export function uploadFrame(
  access: Access,
  id: string,
  share: string,
  seq: number,
  jpeg: Blob,
  signal: AbortSignal,
) {
  return post(
    'frames',
    access,
    jpeg,
    {
      'X-Screen-Session': id,
      'X-Screen-Share': share,
      'X-Sequence': String(seq),
    },
    signal,
  );
}

// Read SSE with fetch so the interview token stays in a header, out of the URL.
export async function watchControls(
  access: Access,
  task: string,
  demo: boolean,
  signal: AbortSignal,
  update: (data: Control) => void,
) {
  const response = await post('events', access, { task, demo, practical: access !== localLab }, {}, signal);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  while (!signal.aborted) {
    const { done, value } = await reader.read();
    if (done) throw new Error('Control connection closed. Reconnect screen sharing.');
    // A network chunk may contain half an event or several complete events.
    const events = (buffer + value).split('\n\n');
    buffer = events.pop();
    for (const event of events) {
      if (event.startsWith('data: ') && !signal.aborted) update(JSON.parse(event.slice(6)));
    }
  }
}
