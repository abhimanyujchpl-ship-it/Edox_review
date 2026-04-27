function pad2(n: number) {
  return n < 10 ? `0${n}` : String(n);
}

export function toDateOrNull(input: unknown): Date | null {
  if (input instanceof Date && !Number.isNaN(input.getTime())) return input;
  const str = String(input ?? "").trim();
  if (!str) return null;

  // try ISO / yyyy-mm-dd
  const iso = new Date(str);
  if (!Number.isNaN(iso.getTime())) return iso;

  // try dd/mm/yyyy
  const m = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) {
    const dd = Number(m[1]);
    const mm = Number(m[2]);
    const yyyy = Number(m[3]);
    const d = new Date(`${yyyy}-${pad2(mm)}-${pad2(dd)}T00:00:00Z`);
    if (!Number.isNaN(d.getTime())) return d;
  }

  return null;
}

export function getQuarter(date: Date): { fy: string; q: 1 | 2 | 3 | 4; periodKey: string } {
  // Indian FY: Apr-Mar
  const month = date.getUTCMonth() + 1;
  const year = date.getUTCFullYear();
  const fyStartYear = month >= 4 ? year : year - 1;
  const fy = `${fyStartYear}-${String(fyStartYear + 1).slice(-2)}`;

  let q: 1 | 2 | 3 | 4;
  if (month >= 4 && month <= 6) q = 1;
  else if (month >= 7 && month <= 9) q = 2;
  else if (month >= 10 && month <= 12) q = 3;
  else q = 4;

  const periodKey = `FY${fy}-Q${q}`;
  return { fy, q, periodKey };
}

export function normalizePeriodKey(dateOrQuarter: { date?: Date | null; quarterText?: unknown }): string {
  if (dateOrQuarter.date) return getQuarter(dateOrQuarter.date).periodKey;
  const qt = String(dateOrQuarter.quarterText ?? "").trim().toUpperCase();
  if (!qt) return "UNKNOWN";
  // accept Q1, Q2, FY2025-26-Q1, 2025Q1 etc.
  if (qt.startsWith("FY") && qt.includes("-Q")) return qt.replace(/\s+/g, "");
  const m = qt.match(/(FY)?\s*(\d{4})(?:\s*[-/]\s*(\d{2}))?.*Q([1-4])/);
  if (m) {
    const startYear = Number(m[2]);
    const endYY = m[3] ?? String(startYear + 1).slice(-2);
    const q = Number(m[4]) as 1 | 2 | 3 | 4;
    return `FY${startYear}-${endYY}-Q${q}`;
  }
  const qOnly = qt.match(/^Q([1-4])$/);
  if (qOnly) return `Q${qOnly[1]}`;
  return qt.replace(/\s+/g, "");
}

