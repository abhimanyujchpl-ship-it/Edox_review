import type { LucideIcon } from "lucide-react";
import { cn } from "../../../../lib/utils";

type StatCardProps = {
  label: string;
  value: string | number;
  icon: LucideIcon;
  toneClass?: string;
  hint?: string;
};

export default function StatCard({
  label,
  value,
  icon: Icon,
  toneClass = "from-cyan-500 to-blue-600",
  hint,
}: StatCardProps) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_16px_30px_-30px_rgba(15,23,42,0.8)] transition-all hover:-translate-y-0.5 hover:shadow-[0_26px_44px_-34px_rgba(15,23,42,0.85)]">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-1.5 bg-slate-100">
        <div className={cn("h-full bg-gradient-to-r", toneClass)} />
      </div>
      <div className="mt-2 flex items-center gap-3">
        <div
          className={`flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br ${toneClass}`}
        >
          <Icon className="h-5 w-5 text-white" />
        </div>
        <div>
          <p className="text-2xl font-bold tracking-tight text-slate-900">{value}</p>
          <p className="text-sm font-medium text-slate-500">{label}</p>
          {hint ? <p className="mt-0.5 text-xs text-slate-400">{hint}</p> : null}
        </div>
      </div>
    </div>
  );
}
