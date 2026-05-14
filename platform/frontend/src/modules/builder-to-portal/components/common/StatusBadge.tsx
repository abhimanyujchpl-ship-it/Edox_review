import { cn } from "../../../../lib/utils";

type Tone = "slate" | "blue" | "emerald" | "red" | "amber";

const TONE_CLASS: Record<Tone, string> = {
  slate: "bg-slate-100 text-slate-700 border-slate-200 after:bg-slate-500",
  blue: "bg-blue-50 text-blue-700 border-blue-200 after:bg-blue-500",
  emerald: "bg-emerald-50 text-emerald-700 border-emerald-200 after:bg-emerald-500",
  red: "bg-red-50 text-red-700 border-red-200 after:bg-red-500",
  amber: "bg-amber-50 text-amber-700 border-amber-200 after:bg-amber-500",
};

type StatusBadgeProps = {
  label: string;
  tone?: Tone;
};

export default function StatusBadge({ label, tone = "slate" }: StatusBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold uppercase tracking-wide after:inline-flex after:h-1.5 after:w-1.5 after:rounded-full after:content-['']",
        TONE_CLASS[tone]
      )}
    >
      {label}
    </span>
  );
}
