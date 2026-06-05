import { get26asApiBase, get26asApiBases, set26asApiBase } from './apiBase';

function getStoredValue(key: string) {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage?.getItem(key)
      || window.sessionStorage?.getItem(key)
      || '';
  } catch {
    return '';
  }
}

function getPlatformAuthToken() {
  return getStoredValue('platform_auth_token')
    || getStoredValue('auth_token')
    || getStoredValue('access_token')
    || getStoredValue('token');
}

function buildRequestHeaders() {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getPlatformAuthToken();
  const companyId = getStoredValue('selected_company_id')
    || getStoredValue('selected_entity_id')
    || getStoredValue('selectedCompanyId')
    || getStoredValue('selectedEntityId');
  const companyName = getStoredValue('selected_company_name');
  const companyPan = getStoredValue('selected_company_pan');
  const licenseId = getStoredValue('selected_license_id');
  const workspaceId = getStoredValue('selected_workspace_id') || licenseId;

  if (token) headers.Authorization = `Bearer ${token}`;
  if (licenseId) headers['x-license-id'] = licenseId;
  if (companyId) {
    headers['x-company-id'] = companyId;
    headers['x-selected-company-id'] = companyId;
  }
  if (companyName) headers['x-company-name'] = companyName;
  if (companyPan) headers['x-company-pan'] = companyPan;
  if (workspaceId) headers['x-workspace-id'] = workspaceId;

  return headers;
}

async function request<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const currentBase = get26asApiBase();
  const fallbackBases = get26asApiBases().filter((candidate) => candidate !== currentBase);
  const candidates = [currentBase, ...fallbackBases];
  const timeoutMs = path.includes('/data/preview') ? 25000 : (path.includes('/reconciliation/run') ? 45000 : 30000);
  let lastError: Error | null = null;

  for (let index = 0; index < candidates.length; index += 1) {
    const base = candidates[index];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const hasMore = index < candidates.length - 1;
    try {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: buildRequestHeaders(),
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal
      });
      if (!res.ok) {
        let parsed: any = null;
        try {
          parsed = await res.json();
        } catch {
          parsed = null;
        }
        const errorText = String(parsed?.error || '').toLowerCase();
        const shouldRetryBase = hasMore
          && (
            res.status === 502
            || res.status === 503
            || res.status === 504
            || errorText.includes('26as backend unavailable')
            || errorText.includes('all connection attempts failed')
          );
        const details = parsed?.error ? `: ${parsed.error}` : '';
        if (shouldRetryBase) {
          lastError = new Error(`${method} ${path} failed (${res.status})${details}`);
          continue;
        }
        throw new Error(`${method} ${path} failed (${res.status})${details}`);
      }
      if (base !== currentBase) set26asApiBase(base);
      return res.json();
    } catch (error: any) {
      const timedOut = error?.name === 'AbortError';
      const message = timedOut ? `${method} ${path} timed out` : (error?.message || `${method} ${path} failed`);
      if (hasMore) {
        lastError = new Error(message);
        continue;
      }
      throw new Error(message);
    } finally {
      clearTimeout(timer);
    }
  }

  throw (lastError || new Error(`${method} ${path} failed`));
}

export function apiGet<T>(path: string): Promise<T> {
  return request<T>('GET', path);
}
export function apiPost<T>(path: string, body: unknown): Promise<T> {
  return request<T>('POST', path, body);
}
export function apiPatch<T>(path: string, body: unknown): Promise<T> {
  return request<T>('PATCH', path, body);
}
export function apiDelete<T>(path: string): Promise<T> {
  return request<T>('DELETE', path);
}
