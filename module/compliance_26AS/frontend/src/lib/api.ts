import { get26asApiBase, get26asApiBases, set26asApiBase } from './apiBase';

async function request<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const currentBase = get26asApiBase();
  const fallbackBases = get26asApiBases().filter((candidate) => candidate !== currentBase);
  const candidates = [currentBase, ...fallbackBases];
  let lastError: Error | null = null;

  for (let index = 0; index < candidates.length; index += 1) {
    const base = candidates[index];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const hasMore = index < candidates.length - 1;
    try {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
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
