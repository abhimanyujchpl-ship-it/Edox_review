import type { BuilderExecutionLog } from "../../types/builderTypes";
import { formatDateTime } from "../../utils/formatters";
import StatusBadge from "../common/StatusBadge";

type RunTimelineProps = {
  logs: BuilderExecutionLog[];
};

const TONE_BY_LEVEL: Record<string, "slate" | "blue" | "emerald" | "red" | "amber"> = {
  debug: "slate",
  info: "blue",
  warn: "amber",
  error: "red",
};

export default function RunTimeline({ logs }: RunTimelineProps) {
  if (logs.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-500">
        No logs available for this run yet.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {logs.map((logItem) => (
        <div key={logItem.id} className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
          <div className="flex items-center gap-2">
            <StatusBadge label={logItem.level.toUpperCase()} tone={TONE_BY_LEVEL[logItem.level] || "slate"} />
            <span className="text-xs text-slate-500">{formatDateTime(logItem.created_at)}</span>
            {logItem.step_id ? <span className="text-xs text-slate-500">Step #{logItem.step_id}</span> : null}
          </div>
          <p className="mt-1.5 text-sm text-slate-700">{logItem.message}</p>
          {logItem.details ? (
            <pre className="mt-2 overflow-auto rounded-lg border border-slate-200 bg-white p-2.5 text-xs text-slate-600">
              {JSON.stringify(logItem.details, null, 2)}
            </pre>
          ) : null}
        </div>
      ))}
    </div>
  );
}
