type IncomeTaxStatusBadgeProps = {
  status: string;
  sessionTime?: string | null;
};

function normalizeSessionTime(value: string | null | undefined) {
  const text = String(value || "").trim();
  const match = text.match(/(\d{1,2})\s*:\s*(\d{1,2})(?:\s*:\s*(\d{1,2}))?/);
  if (!match) return "";
  if (match[3] != null) {
    return `${String(match[1]).padStart(2, "0")}:${String(match[2]).padStart(2, "0")}:${String(match[3]).padStart(2, "0")}`;
  }
  return `${String(match[1]).padStart(2, "0")}:${String(match[2]).padStart(2, "0")}`;
}

function isSessionActive(status: string) {
  const token = String(status || "").trim().toLowerCase();
  return token === "active" || token === "busy" || token === "running";
}

export default function IncomeTaxStatusBadge({ status, sessionTime = null }: IncomeTaxStatusBadgeProps) {
  const normalizedStatus = String(status || "").trim().toLowerCase();
  const sessionActive = isSessionActive(normalizedStatus);
  const sessionExpired = normalizedStatus === "expired";
  const label = sessionActive ? "ACTIVE" : (sessionExpired ? "EXPIRED" : "INACTIVE");
  const baseClassName = "inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold";
  const className = sessionActive
    ? `${baseClassName} bg-emerald-100 text-emerald-700 border border-emerald-200`
    : (sessionExpired
      ? `${baseClassName} bg-amber-100 text-amber-700 border border-amber-200`
      : `${baseClassName} bg-red-100 text-red-700 border border-red-200`);

  const timeText = sessionActive ? (normalizeSessionTime(sessionTime) || "--:--") : "--:--";

  return (
    <div className="flex flex-col items-end gap-1">
      <span className={className}>
        {label}
      </span>
      <span className="text-[11px] text-slate-500">Session Time: {timeText}</span>
    </div>
  );
}
