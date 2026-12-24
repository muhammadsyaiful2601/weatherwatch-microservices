const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';

export function getToken(): string | null {
  return localStorage.getItem('ww_token');
}

export function getUser(): { id: number; name: string; email: string } | null {
  const raw = localStorage.getItem('ww_user');
  return raw ? JSON.parse(raw) : null;
}

export function setAuth(token: string, user: { id: number; name: string; email: string }) {
  localStorage.setItem('ww_token', token);
  localStorage.setItem('ww_user', JSON.stringify(user));
}

export function clearAuth() {
  localStorage.removeItem('ww_token');
  localStorage.removeItem('ww_user');
}

export async function apiFetch(path: string, options: RequestInit = {}) {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_URL}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
  throw new Error(data.message || data.error || data.detail || `Request failed (${res.status})`);
}
  return data;
}
