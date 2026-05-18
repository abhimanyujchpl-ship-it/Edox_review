import { NavLink } from "react-router-dom";

import { cn } from "../../../../lib/utils";

export type TracesPillTab = {
  to: string;
  label: string;
  end?: boolean;
};

type Props = {
  tabs: TracesPillTab[];
  ariaLabel: string;
  className?: string;
};

export default function TracesPillTabs({ tabs, ariaLabel, className }: Props) {
  return (
    <nav aria-label={ariaLabel} className={cn("mb-4 flex flex-wrap gap-3", className)}>
      {tabs.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end={tab.end}
          className={({ isActive }) =>
            cn(
              "rounded-full border px-5 py-2 text-sm font-medium transition-colors",
              isActive
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900"
            )
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
