import { ReactNode, useEffect, useState } from "react";
import { getShowAmountDecimals, onAmountDecimalPreferenceChange, setShowAmountDecimals } from "../lib/currency";

export function StatusPill({ label, tone = "slate" }: { label: string; tone?: "slate" | "emerald" | "amber" | "rose" }) {
  const map = {
    slate: "bg-slate-100 text-slate-700",
    emerald: "bg-emerald-100 text-emerald-700",
    amber: "bg-amber-100 text-amber-700",
    rose: "bg-rose-100 text-rose-700",
  };
  return <span role="status" aria-label={label} className={`rounded-full px-2 py-1 text-[11px] font-medium ${map[tone]}`}>{label}</span>;
}

function AmountViewToggle({ showDecimals, onToggle }: { showDecimals: boolean; onToggle: (show: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs text-slate-600">
      <input
        type="checkbox"
        checked={showDecimals}
        onChange={(event) => onToggle(event.target.checked)}
      />
      Show decimals
    </label>
  );
}

export function PageCard({
  title,
  subtitle,
  actions,
  children,
  showAmountToggle = true,
}: {
  title: string;
  subtitle: string;
  actions?: ReactNode;
  children: ReactNode;
  showAmountToggle?: boolean;
}) {
  const [showDecimals, setShowDecimalsLocal] = useState(getShowAmountDecimals());

  useEffect(() => onAmountDecimalPreferenceChange(setShowDecimalsLocal), []);

  const onToggleAmountView = (show: boolean) => {
    setShowAmountDecimals(show);
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
            <p className="text-xs text-slate-500">{subtitle}</p>
          </div>
          <div>{actions}</div>
        </div>
      </div>
      <div className="p-4">
        {showAmountToggle ? (
          <div className="mb-3 flex justify-end">
            <AmountViewToggle showDecimals={showDecimals} onToggle={onToggleAmountView} />
          </div>
        ) : null}
        {children}
      </div>
    </section>
  );
}

export function EmptyState({ text }: { text: string }) {
  return <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-500">{text}</p>;
}
