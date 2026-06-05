function hasValue(value: unknown): boolean {
  return value !== null && value !== undefined && String(value).trim() !== '';
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function isValidDateParts(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() + 1 === month && date.getDate() === day;
}

export function parseDisplayDate(value: unknown): Date | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const excelEpoch = Date.UTC(1899, 11, 30);
    const excelDate = new Date(excelEpoch + value * 24 * 60 * 60 * 1000);
    return Number.isNaN(excelDate.getTime()) ? null : excelDate;
  }

  if (!hasValue(value)) return null;
  const text = String(value).trim();
  if (!text || text === '-') return null;

  const ymd = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(text);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    if (!isValidDateParts(year, month, day)) return null;
    return new Date(year, month - 1, day);
  }

  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})(?:[T\s].*)?$/.exec(text);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]);
    if (!isValidDateParts(year, month, day)) return null;
    return new Date(year, month - 1, day);
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatDisplayDate(value: unknown, fallback = '-'): string {
  if (!hasValue(value)) return fallback;
  const parsed = parseDisplayDate(value);
  if (!parsed) return String(value).trim() || fallback;
  return `${pad2(parsed.getDate())}/${pad2(parsed.getMonth() + 1)}/${parsed.getFullYear()}`;
}

export function formatDisplayDateTime(value: unknown, fallback = '-'): string {
  if (!hasValue(value)) return fallback;
  const text = String(value).trim();
  const dmyTime = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})(?:[,\s]+(\d{1,2}):(\d{2}))?/.exec(text);
  if (dmyTime) {
    const day = Number(dmyTime[1]);
    const month = Number(dmyTime[2]);
    const year = Number(dmyTime[3].length === 2 ? `20${dmyTime[3]}` : dmyTime[3]);
    if (isValidDateParts(year, month, day)) {
      const hour = Number(dmyTime[4] || 0);
      const minute = Number(dmyTime[5] || 0);
      return `${pad2(day)}/${pad2(month)}/${year}, ${pad2(hour)}:${pad2(minute)}`;
    }
  }

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) {
    const dateOnly = formatDisplayDate(value, '');
    return dateOnly || text || fallback;
  }
  return `${formatDisplayDate(parsed, fallback)}, ${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}`;
}

export function isDateOnlyColumnName(column: string): boolean {
  const text = String(column || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  return /\b(date|transaction date|booking date|accounting date|invoice date|challan date|deposit date|deducted date|opening date|closing date)\b/.test(text);
}

export function isDateTimeColumnName(column: string): boolean {
  const text = String(column || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  return text === 'at'
    || text === 'when'
    || /\b(date\/time|date time|sync date time|created|created at|updated at|last updated|last update|uploaded at|saved at|completed at|started at)\b/.test(text);
}
