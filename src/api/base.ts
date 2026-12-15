import { API_BASE_URL } from '@/config/env';

export const BASE_URL = API_BASE_URL;

export function getPublicHeaders(): Record<string, string> {
  return { 'Content-Type': 'application/json' };
}

export function getAuthHeaders(): Record<string, string> {
  return { 'Content-Type': 'application/json' };
}

export async function handleResponse(res: Response) {
  if (res.ok) return res.json();
  const body = await res.json().catch(() => null) as any;
  const message = body?.message || body?.error || `Request failed (${res.status})`;
  throw new Error(message);
}

export async function handlePublicResponse(res: Response) {
  return handleResponse(res);
}

export async function publicFetch(input: string, init?: RequestInit) {
  return fetch(input, init);
}

export async function authFetch(input: string, init?: RequestInit) {
  return fetch(input, init);
}
