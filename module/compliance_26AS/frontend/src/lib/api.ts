const BASE = (globalThis as any).__TAXLENS_26AS_API__ || 'http://127.0.0.1:3210/api/compliance_26as';

async function request<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal
    });
    if (!res.ok) {
      let details = '';
      try {
        const parsed = await res.json();
        details = parsed?.error ? `: ${parsed.error}` : '';
      } catch {
        details = '';
      }
      throw new Error(`${method} ${path} failed (${res.status})${details}`);
    }
    return res.json();
  } catch (error: any) {
    if (error?.name === 'AbortError') throw new Error(`${method} ${path} timed out`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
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
