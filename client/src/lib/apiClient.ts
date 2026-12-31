import type { ApiEnvelope, ApiErrorBody, SessionResponse } from '../types/api';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '/api/v1';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Array<{ field: string; message: string }>;
  public readonly requestId?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Array<{ field: string; message: string }>,
    requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

const CSRF_STORAGE_KEY = 'sentinelops_csrf_token';

// Access token lives strictly in memory (never localStorage) to minimize XSS exposure.
// Only the non-secret CSRF double-submit token is mirrored in localStorage so cross-domain
// deployments (e.g., Vercel frontend + Render API) retain it across full page reloads.
let accessToken: string | null = null;
let activeOrgId: string | null = null;
let csrfToken: string | null = null;
let refreshInFlight: Promise<SessionResponse | null> | null = null;
let onSessionRefreshed: ((session: SessionResponse) => void) | null = null;
let onSessionExpired: (() => void) | null = null;

function readCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function readStoredCsrf(): string | null {
  try {
    return localStorage.getItem(CSRF_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredCsrf(token: string | null): void {
  try {
    if (token) localStorage.setItem(CSRF_STORAGE_KEY, token);
    else localStorage.removeItem(CSRF_STORAGE_KEY);
  } catch {
    // Ignore storage restriction errors
  }
}

export function setAuthState(token: string | null, csrf?: string | null) {
  accessToken = token;
  if (csrf !== undefined) {
    csrfToken = csrf;
    writeStoredCsrf(csrf);
  }
}

export function setActiveOrgHeader(orgId: string | null) {
  activeOrgId = orgId;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function getCsrfToken(): string | null {
  return csrfToken || readStoredCsrf() || readCookie('sops_csrf');
}

export function registerAuthCallbacks(callbacks: {
  onRefreshed: (session: SessionResponse) => void;
  onExpired: () => void;
}) {
  onSessionRefreshed = callbacks.onRefreshed;
  onSessionExpired = callbacks.onExpired;
}

export async function refreshSessionSingleFlight(): Promise<SessionResponse | null> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const headers: Record<string, string> = {
        'X-SentinelOps-Client': 'web',
      };
      const csrf = getCsrfToken();
      if (csrf) headers['X-CSRF-Token'] = csrf;

      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers,
      });
      if (!res.ok) {
        setAuthState(null, null);
        onSessionExpired?.();
        return null;
      }
      const envelope = (await res.json()) as ApiEnvelope<SessionResponse>;
      setAuthState(envelope.data.accessToken, envelope.data.csrfToken);
      onSessionRefreshed?.(envelope.data);
      return envelope.data;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  skipOrgHeader?: boolean;
  skipAuthRetry?: boolean;
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  const url = `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') {
      params.set(k, String(v));
    }
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<ApiEnvelope<T>> {
  const headers: Record<string, string> = {
    'X-SentinelOps-Client': 'web',
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (!options.skipOrgHeader && activeOrgId) headers['X-Organization-Id'] = activeOrgId;
  const csrf = getCsrfToken();
  if (csrf && path.startsWith('/auth/')) headers['X-CSRF-Token'] = csrf;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(buildUrl(path, options.query), {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (
    res.status === 401 &&
    !options.skipAuthRetry &&
    !path.startsWith('/auth/login') &&
    !path.startsWith('/auth/register') &&
    !path.startsWith('/auth/refresh')
  ) {
    const refreshed = await refreshSessionSingleFlight();
    if (refreshed) {
      return apiRequest<T>(path, { ...options, skipAuthRetry: true });
    }
  }

  if (res.status === 204) {
    return { data: undefined as unknown as T, meta: { timestamp: new Date().toISOString() } };
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    if (contentType.includes('application/json')) {
      const errBody = (await res.json()) as ApiErrorBody;
      throw new ApiError(
        res.status,
        errBody.error?.code ?? 'REQUEST_FAILED',
        errBody.error?.message ?? 'Request failed',
        errBody.error?.details,
        errBody.requestId,
      );
    }
    throw new ApiError(res.status, 'REQUEST_FAILED', `HTTP ${res.status} error`);
  }

  return (await res.json()) as ApiEnvelope<T>;
}

export async function apiDownload(
  path: string,
  query?: RequestOptions['query'],
): Promise<{ blob: Blob; filename: string }> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (activeOrgId) headers['X-Organization-Id'] = activeOrgId;

  const res = await fetch(buildUrl(path, query), {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    throw new ApiError(res.status, 'EXPORT_FAILED', 'Failed to export report');
  }
  const cd = res.headers.get('content-disposition') || '';
  const match = /filename="?([^"]+)"?/.exec(cd);
  const blob = await res.blob();
  return { blob, filename: match?.[1] ?? 'incident-export.md' };
}
