import { NavLink } from "react-router-dom";

export type PortalPillTab = {
  to: string;
  label: string;
  end?: boolean;
};

type Props = {
  tabs: PortalPillTab[];
  ariaLabel: string;
  className?: string;
};

export default function PortalPillTabs({ tabs, ariaLabel, className = "" }: Props) {
  return (
    <nav aria-label={ariaLabel} className={`mb-4 flex flex-wrap gap-3 ${className}`.trim()}>
      {tabs.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end={tab.end}
          className={({ isActive }) =>
            [
              "rounded-full border px-5 py-2 text-sm font-semibold transition-all",
              isActive
                ? "border-transparent bg-[linear-gradient(120deg,#4f46e5_0%,#3b82f6_45%,#14b8a6_100%)] text-white shadow-[0_10px_22px_-14px_rgba(59,130,246,0.9)]"
                : "border-slate-300 bg-white/90 text-slate-700 hover:bg-white hover:text-slate-900",
            ].join(" ")
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
