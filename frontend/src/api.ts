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

export class ApiRequestError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(
    message: string,
    status: number,
    body: unknown,
    rawBody: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.body = body;
    this.rawBody = rawBody;
  }

  readonly rawBody: string;
}

function getErrorMessage(body: unknown, fallback: string): string {
  if (typeof body !== 'object' || body === null) {
    return typeof body === 'string' && body ? body : fallback;
  }

  for (const key of ['message', 'error', 'detail']) {
    const value = (body as Record<string, unknown>)[key];
    if (typeof value === 'string' && value) return value;
  }

  return fallback;
}

export async function apiFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  } else {
    headers.delete('Authorization');
  }

  const res = await fetch(`${API_URL}${path}`, { ...options, headers });
  const responseText = await res.text();
  let data: unknown = {};
  if (responseText) {
    try {
      data = JSON.parse(responseText);
    } catch {
      data = responseText;
    }
  }

  if (!res.ok) {
    throw new ApiRequestError(
      getErrorMessage(data, `Request failed (${res.status})`),
      res.status,
      data,
      responseText,
    );
  }

  return data as T;
}
