/**
 * The one way pages call the SyncHub api (/v1/*, proxied to the same origin so the session cookie
 * goes along). It turns error responses into an ApiError and steers the browser for the two states
 * the user must act on: no session (→ sign in) and a company that requires 2FA (→ set it up).
 * The api still enforces every rule; this only avoids showing a broken page.
 */

import { MFA_SETUP_PATH } from './me';

export { MFA_SETUP_PATH };

export type ApiIssue = { path: string; message: string };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: { retryAfterSeconds?: number; issues?: ApiIssue[] } = {},
  ) {
    super(code);
    this.name = 'ApiError';
  }

  /** True when the wrapper already sent the browser elsewhere, so callers should not toast. */
  get handled(): boolean {
    return this.status === 401 || this.code === 'mfa_required';
  }
}

type Navigate = (url: string) => void;

let navigate: Navigate = (url) => window.location.assign(url);

/** Tests replace the browser navigation. */
export function setNavigate(fn: Navigate): void {
  navigate = fn;
}

function currentPath(): string {
  return typeof window === 'undefined'
    ? '/'
    : `${window.location.pathname}${window.location.search}`;
}

async function toApiError(response: Response): Promise<ApiError> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Not JSON (for example a proxy error page): keep only the status.
  }
  const obj = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const code = typeof obj.error === 'string' ? obj.error : `http_${response.status}`;
  return new ApiError(response.status, code, {
    retryAfterSeconds:
      typeof obj.retryAfterSeconds === 'number' ? obj.retryAfterSeconds : undefined,
    issues: Array.isArray(obj.issues) ? (obj.issues as ApiIssue[]) : undefined,
  });
}

export type ApiOptions = {
  method?: 'GET' | 'POST' | 'DELETE' | 'PATCH';
  body?: unknown;
  signal?: AbortSignal;
};

export async function api<T>(path: `/v1/${string}`, opts: ApiOptions = {}): Promise<T> {
  const init: RequestInit = {
    method: opts.method ?? 'GET',
    credentials: 'same-origin',
    headers: { accept: 'application/json' },
    signal: opts.signal,
  };
  if (opts.body !== undefined) {
    init.headers = { ...init.headers, 'content-type': 'application/json' };
    init.body = JSON.stringify(opts.body);
  }

  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(0, 'network_error');
  }

  if (response.ok) {
    return (response.status === 204 ? undefined : await response.json()) as T;
  }

  const error = await toApiError(response);
  if (error.status === 401) {
    const here = currentPath();
    const next = here === '/' ? '' : `&next=${encodeURIComponent(here)}`;
    navigate(`/login?notice=session-expired${next}`);
  } else if (error.code === 'mfa_required' && !currentPath().startsWith(MFA_SETUP_PATH)) {
    navigate(MFA_SETUP_PATH);
  }
  throw error;
}

/** A sentence for a toast. Validation issues name fields only (the api never echoes values). */
export function apiErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Please try again.';
  switch (error.code) {
    case 'network_error':
      return 'Cannot reach SyncHub. Check your connection and try again.';
    case 'rate_limited':
      return `Too many requests. Try again in ${error.details.retryAfterSeconds ?? 60} seconds.`;
    case 'forbidden':
      return 'You do not have permission to do that.';
    case 'no_active_tenant':
      return 'Choose a company first.';
    case 'invalid_request': {
      const fields = (error.details.issues ?? []).map((i) => i.path).filter(Boolean);
      return fields.length ? `Please check: ${fields.join(', ')}.` : 'Please check the form.';
    }
    default:
      if (error.status === 404) return 'That item no longer exists.';
      if (error.status === 409) return 'That conflicts with something that already exists.';
      if (error.status >= 500 || error.status === 0) {
        return 'Something went wrong on our side. Please try again.';
      }
      return 'That did not work. Please try again.';
  }
}
