type IncomeTaxStatusBadgeProps = {
  status: string;
  sessionTime?: string | null;
};

function normalizeSessionTime(value: string | null | undefined) {
  const text = String(value || "").trim();
  const match = text.match(/(\d{1,2})\s*:\s*(\d{1,2})/);
  if (!match) return "";
  return `${String(match[1]).padStart(2, "0")}:${String(match[2]).padStart(2, "0")}`;
}

export default function IncomeTaxStatusBadge({ status, sessionTime = null }: IncomeTaxStatusBadgeProps) {
  const token = String(status || "inactive").trim().toLowerCase();
  const label = token === "waiting_for_user"
    ? "WAITING FOR USER"
    : token === "logging_in"
      ? "LOGGING IN"
      : token === "busy"
        ? "RUNNING"
        : token === "starting"
          ? "STARTING"
          : token === "active"
            ? "ACTIVE"
            : token === "expired"
              ? "EXPIRED"
              : token === "failed"
                ? "FAILED"
                : token === "closing"
                  ? "CLOSING"
                  : "INACTIVE";

  const className = token === "active"
    ? "inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200"
    : token === "busy" || token === "starting" || token === "logging_in"
      ? "inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200"
      : token === "waiting_for_user"
        ? "inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200"
        : token === "expired" || token === "failed"
        ? "inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200"
        : "inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200";
  const timeText = normalizeSessionTime(sessionTime) || "--:--";

  return (
    <div className="flex flex-col items-end gap-1">
      <span className={className}>
        {label}
      </span>
      <span className="text-[11px] text-slate-500">Session Time: {timeText}</span>
    </div>
  );
}
