export function toErrorMessage(error: unknown, fallback = "Request failed."): string {
  const detail = (error as { response?: { data?: { detail?: string; message?: string; error?: string } } })?.response
    ?.data;
  return detail?.detail || detail?.message || detail?.error || fallback;
}

export function formatInr(value: number | null | undefined): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value || 0);
}

export function fyDefaults(now = new Date()) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const startYear = month >= 3 ? year : year - 1;
  return {
    fromDate: `${startYear}-04-01`,
    toDate: `${startYear + 1}-03-31`,
    financialYear: `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`,
  };
}

export function deriveAssessmentYear(financialYear: string): string {
  const match = financialYear.trim().match(/^(\d{4})-\d{2}$/);
  if (!match) return "";
  const start = Number(match[1]) + 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export function financialYearOptions(base = new Date(), count = 4): string[] {
  const current = fyDefaults(base).financialYear;
  const startYear = Number(current.slice(0, 4)) - 1;
  return Array.from({ length: count }, (_item, index) => {
    const year = startYear + index;
    return `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
  });
}

