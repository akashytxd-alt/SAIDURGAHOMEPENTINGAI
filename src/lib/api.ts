import type { ERPStatePayload, OfflineAttendanceDraft } from '../shared/types';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Note: Auth Bearer token is NEVER stored in localStorage or sessionStorage.
// It is kept exclusively in React memory and passed into apiRequest per call.
export async function apiRequest<T>(
  url: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  const res = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let data: unknown = null;
  let invalidJson = false;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    invalidJson = true;
    data = { error: text || `HTTP ${res.status}` };
  }

  if (!res.ok) {
    const errObj = (data ?? {}) as { error?: string; code?: string };
    throw new ApiError(errObj.error || `Request failed (${res.status})`, res.status, errObj.code);
  }
  if (invalidJson) {
    throw new ApiError('Unexpected response format from server. Please retry.', res.status, 'INVALID_RESPONSE');
  }
  return data as T;
}

// Offline read-only cache + attendance draft queue (non-sensitive cached snapshot for site connectivity drops)
const CACHE_KEY = 'sdhp_erp_cached_snapshot_v1';
const DRAFTS_KEY = 'sdhp_erp_offline_attendance_drafts_v1';

export function saveOfflineSnapshot(state: ERPStatePayload): void {
  try {
    // Strip auth info from cached snapshot
    const safe = { ...state, auth: { ...state.auth, authenticated: false, user: null } };
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(safe));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadOfflineSnapshot(): ERPStatePayload | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as ERPStatePayload;
  } catch {
    return null;
  }
}

export function loadOfflineDrafts(): OfflineAttendanceDraft[] {
  try {
    const raw = window.localStorage.getItem(DRAFTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineAttendanceDraft[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineDrafts(drafts: OfflineAttendanceDraft[]): void {
  try {
    window.localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
  } catch {
    // Ignore quota errors
  }
}
