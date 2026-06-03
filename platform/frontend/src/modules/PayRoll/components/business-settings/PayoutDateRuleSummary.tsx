type ChecklistItem = {
  label: string;
  done: boolean;
};

type PayoutDateRuleSummaryProps = {
  items: ChecklistItem[];
};

export default function PayoutDateRuleSummary({ items }: PayoutDateRuleSummaryProps) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Completion Checklist</p>
      <div className="mt-2 space-y-1.5">
        {items.map((item) => (
          <div key={item.label} className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-700">{item.label}</span>
            <span
              className={[
                "inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
                item.done ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-white text-slate-600",
              ].join(" ")}
            >
              {item.done ? "Done" : "Pending"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
