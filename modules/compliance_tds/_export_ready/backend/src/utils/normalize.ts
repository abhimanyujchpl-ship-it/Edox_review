export function normalizePan(input: unknown): string {
  const value = String(input ?? "").trim().toUpperCase();
  return value;
}

export function normalizeTan(input: unknown): string {
  const value = String(input ?? "").trim().toUpperCase();
  return value;
}

export function normalizeSection(input: unknown): string {
  const value = String(input ?? "").trim().toUpperCase();
  // normalize like "194C" or "194J"
  return value.replace(/\s+/g, "");
}

export function toNumber(input: unknown): number {
  if (typeof input === "number") return input;
  const str = String(input ?? "").trim().replace(/[,₹\s]/g, "");
  const n = Number(str);
  return Number.isFinite(n) ? n : 0;
}

