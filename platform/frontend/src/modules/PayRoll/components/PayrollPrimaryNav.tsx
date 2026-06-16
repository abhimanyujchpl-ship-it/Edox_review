import type { PayrollPrimaryNavItem } from "../types";

type PayrollPrimaryNavProps = {
  items: PayrollPrimaryNavItem[];
  activePrimaryId: string;
  onSelect: (item: PayrollPrimaryNavItem) => void;
};

export default function PayrollPrimaryNav({ items, activePrimaryId, onSelect }: PayrollPrimaryNavProps) {
  return (
    <nav className="flex-1 overflow-y-auto p-1.5">
      {items.map((item) => {
        const shortLabel = item.shortLabel || item.label;
        const isActive = item.id === activePrimaryId;
        return (
          <button
            key={item.id}
            onClick={() => onSelect(item)}
            className={[
              "w-full mb-1.5 h-12 rounded-lg px-1 flex flex-col items-center justify-center transition-colors text-center gap-0.5",
              isActive ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
            ].join(" ")}
            title={item.label}
          >
            <item.icon className="w-3.5 h-3.5 flex-shrink-0" />
            <span className="text-[9px] font-medium leading-none max-w-[52px] truncate">{shortLabel}</span>
          </button>
        );
      })}
    </nav>
  );
}
