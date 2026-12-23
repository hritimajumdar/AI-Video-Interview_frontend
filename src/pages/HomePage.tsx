import { useState } from 'react';
import { API_BASE_URL } from '@/config/env';

type Created = { interviewUrl: string; token: string };

export default function HomePage() {
  const [name, setName] = useState('Demo Candidate');
  const [role, setRole] = useState('Backend Engineer');
  const [company, setCompany] = useState('HireBot Lab');
  const [questions, setQuestions] = useState([
    'Tell me about yourself and your backend experience.',
    'For the practical task, please share a sample editor window. Sharing starts AI analysis of screenshots automatically. You can decline or stop sharing anytime.',
    'Write a function to find duplicate numbers in an array and explain your approach.',
    'How would you optimize your solution?',
    'The practical task is complete. Please stop sharing your screen.',
    'Describe a production bug you debugged and how you fixed it.',
  ].join('\n'));
  const [result, setResult] = useState<Created | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function createSession() {
    setLoading(true); setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/lab/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidateName: name,
          jobTitle: role,
          companyName: company,
          mustSkills: ['Communication', 'Problem solving'],
          goodSkills: ['System design'],
          questions: questions.split('\n').map(s => s.trim()).filter(Boolean),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'Failed to create session');
      setResult({ interviewUrl: new URL(new URL(data.interviewUrl, location.origin).pathname, location.origin).href, token: data.token });
    } catch (e: any) {
      const msg = e?.message || 'Failed';
      const isNetworkError = e instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(msg);
      setError(
        isNetworkError
          ? `Cannot reach backend at ${API_BASE_URL}. Make sure the lab backend is running on port 4010. (${msg})`
          : msg,
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ maxWidth: 860, margin: '40px auto', padding: 24, fontFamily: 'Inter, Arial, sans-serif' }}>
      <h1 style={{ marginBottom: 8 }}>HireBot AI Interview Lab</h1>
      <p style={{ color: '#475569', marginTop: 0 }}>Create a local AI video interview session (real VoiceKit/LiveKit token mint on join).</p>
      <div style={{ display: 'grid', gap: 12, background: '#fff', padding: 20, borderRadius: 12, border: '1px solid #e2e8f0' }}>
        <label>Candidate name<input value={name} onChange={e => setName(e.target.value)} style={{ display: 'block', width: '100%', padding: 10, marginTop: 4 }} /></label>
        <label>Role<input value={role} onChange={e => setRole(e.target.value)} style={{ display: 'block', width: '100%', padding: 10, marginTop: 4 }} /></label>
        <label>Company<input value={company} onChange={e => setCompany(e.target.value)} style={{ display: 'block', width: '100%', padding: 10, marginTop: 4 }} /></label>
        <label>Questions (one per line)<textarea value={questions} onChange={e => setQuestions(e.target.value)} rows={6} style={{ display: 'block', width: '100%', padding: 10, marginTop: 4 }} /></label>
        <button onClick={createSession} disabled={loading} style={{ padding: '12px 16px', background: '#0f766e', color: '#fff', border: 0, borderRadius: 8, fontWeight: 700, cursor: 'pointer' }}>{loading ? 'Creating...' : 'Create interview session'}</button>
        {error && <div style={{ color: '#b91c1c' }}>{error}</div>}
        {result && (
          <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', padding: 12, borderRadius: 8 }}>
            <div><strong>Token:</strong> {result.token}</div>
            <div style={{ marginTop: 8 }}><strong>Interview URL:</strong> <a href={result.interviewUrl}>{result.interviewUrl}</a></div>
          </div>
        )}
      </div>
      <p style={{ marginTop: 16, color: '#64748b', fontSize: 13 }}>Backend: <code>{API_BASE_URL}</code>. Make sure the backend is running and .env has real VoiceKit/LiveKit values.</p>
      <p style={{ marginTop: 8, fontSize: 13 }}>
        {import.meta.env.DEV && <a style={{ display: "block", color: "#09695c", fontWeight: 600 }} href="/screen-lab">Open screen analysis lab · No VoiceKit required</a>}
      </p>
    </div>
  );
}
