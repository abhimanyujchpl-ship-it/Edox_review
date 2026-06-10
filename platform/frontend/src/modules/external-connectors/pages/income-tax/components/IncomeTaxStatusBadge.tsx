import { formatStatusLabel, statusClassName, normalizeStatusToken } from "../../../../../components/ui/statusStyles";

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
  const token = normalizeStatusToken(status || "inactive");
  const label = token === "busy" ? "Running" : formatStatusLabel(token);
  const className = `inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold leading-none ${statusClassName(token)}`;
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
