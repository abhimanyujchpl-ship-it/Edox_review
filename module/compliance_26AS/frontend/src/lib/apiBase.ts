const DEFAULT_DIRECT_26AS_API_BASE = 'http://127.0.0.1:3310/api/compliance_26as';
const DEFAULT_PROXY_26AS_API_BASE = '/api/compliance_26as';
const LOCALHOST_DIRECT_26AS_API_BASE = 'http://localhost:3310/api/compliance_26as';

let active26asApiBase = '';

function trimTrailingSlash(value: string) {
  return value.replace(/\/+$/, '');
}

export function get26asApiBase() {
  if (active26asApiBase) return active26asApiBase;
  const candidates = get26asApiBases();
  active26asApiBase = candidates[0];
  return active26asApiBase;
}

export function set26asApiBase(base: string) {
  const trimmed = trimTrailingSlash(String(base || '').trim());
  if (!trimmed) return;
  active26asApiBase = trimmed;
  (globalThis as any).__TAXLENS_26AS_API__ = trimmed;
}

export function get26asApiBases() {
  const injected = (globalThis as any).__TAXLENS_26AS_API__;
  const localHostname = typeof window !== 'undefined'
    ? ['127.0.0.1', 'localhost'].includes(window.location.hostname)
    : false;
  const primary = typeof injected === 'string' && injected.trim()
    ? trimTrailingSlash(injected.trim())
    : localHostname
      ? DEFAULT_DIRECT_26AS_API_BASE
      : DEFAULT_PROXY_26AS_API_BASE;

  const candidates = [
    primary,
    DEFAULT_DIRECT_26AS_API_BASE,
    LOCALHOST_DIRECT_26AS_API_BASE,
    DEFAULT_PROXY_26AS_API_BASE
  ];

  return Array.from(new Set(candidates.map((value) => trimTrailingSlash(value)).filter(Boolean)));
}
