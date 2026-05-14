const INR_FORMATTER = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const INR_ROUNDED_FORMATTER = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const AMOUNT_DECIMAL_PREF_KEY = "edox_show_amount_decimals";
const AMOUNT_DECIMAL_PREF_EVENT = "edox-amount-decimal-pref-changed";

const AMOUNT_KEYWORDS = [
  "amount",
  "tds",
  "tax",
  "gst",
  "surcharge",
  "cess",
  "interest",
  "taxable",
  "invoice",
  "payable",
  "receivable",
  "variance",
  "deposit",
  "utilized",
  "balance",
  "total",
  "other",
  "threshold",
  "blocked",
  "claimable",
  "debit",
  "credit",
  "net",
];

export function parseNumeric(value: unknown): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  const sanitized = String(value ?? "")
    .replace(/,/g, "")
    .replace(/[\u20B9]/g, "")
    .replace(/\b(?:rs\.?|inr)\b/gi, "")
    .replace(/\s+/g, "")
    .trim();
  const parsed = Number(sanitized);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function getShowAmountDecimals(): boolean {
  if (typeof window === "undefined") return true;
  const raw = window.localStorage.getItem(AMOUNT_DECIMAL_PREF_KEY);
  if (raw === null) return true;
  return raw !== "0";
}

export function setShowAmountDecimals(show: boolean): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(AMOUNT_DECIMAL_PREF_KEY, show ? "1" : "0");
  window.dispatchEvent(new CustomEvent(AMOUNT_DECIMAL_PREF_EVENT, { detail: { show } }));
}

export function onAmountDecimalPreferenceChange(handler: (show: boolean) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key !== AMOUNT_DECIMAL_PREF_KEY) return;
    handler(getShowAmountDecimals());
  };
  const onEvent = () => handler(getShowAmountDecimals());
  window.addEventListener("storage", onStorage);
  window.addEventListener(AMOUNT_DECIMAL_PREF_EVENT, onEvent as EventListener);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(AMOUNT_DECIMAL_PREF_EVENT, onEvent as EventListener);
  };
}

export function formatInr(value: unknown): string {
  const amount = parseNumeric(value);
  if (getShowAmountDecimals()) {
    return `Rs. ${INR_FORMATTER.format(amount)}`;
  }
  return `Rs. ${INR_ROUNDED_FORMATTER.format(roundToNearestRupee(amount))}`;
}

export function formatInrOrDash(value: unknown): string {
  if (value === null || value === undefined) return "-";
  const text = String(value).trim();
  if (!text) return "-";
  return formatInr(value);
}

export function isAmountLikeKey(key: string): boolean {
  const normalized = String(key || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
  return AMOUNT_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

function roundToNearestRupee(value: number): number {
  if (!Number.isFinite(value)) return 0;
  // Keep rounding symmetric for debit/credit style negative amounts.
  return value >= 0 ? Math.round(value) : -Math.round(Math.abs(value));
}
