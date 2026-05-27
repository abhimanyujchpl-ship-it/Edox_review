import { Link2, Landmark } from "lucide-react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { PORTAL_SESSION_MANAGER_ROUTES } from "./routes";
import "./portal-session-manager.css";

type SubNavItem = {
  to: string;
  label: string;
};

const PRIMARY_ITEMS: Array<{ key: "traces" | "income-tax"; to: string; label: string; icon: typeof Link2 }> = [
  { key: "traces", to: PORTAL_SESSION_MANAGER_ROUTES.tracesDashboard, label: "TRACES", icon: Link2 },
  { key: "income-tax", to: PORTAL_SESSION_MANAGER_ROUTES.incomeTaxSessionManager, label: "Income Tax", icon: Landmark },
];

const TRACES_ITEMS: SubNavItem[] = [
  { to: PORTAL_SESSION_MANAGER_ROUTES.tracesDashboard, label: "TRACES Session Manager" },
  { to: PORTAL_SESSION_MANAGER_ROUTES.tracesDeductor, label: "Deductor" },
];

const INCOME_TAX_ITEMS: SubNavItem[] = [
  { to: PORTAL_SESSION_MANAGER_ROUTES.incomeTaxSessionManager, label: "Income TAX Session Manager" },
  { to: PORTAL_SESSION_MANAGER_ROUTES.incomeTaxDeductor, label: "Deductor" },
];

function isPathActive(pathname: string, to: string) {
  return pathname === to || pathname.startsWith(`${to}/`);
}

export default function PortalSessionManagerModuleLayout() {
  const location = useLocation();
  const isIncomeTax = location.pathname.includes("/income-tax");
  const secondaryItems = isIncomeTax ? INCOME_TAX_ITEMS : TRACES_ITEMS;

  return (
    <section className="portal-session-theme isolate space-y-5">
      <div className="portal-session-glow portal-session-glow-a" />
      <div className="portal-session-glow portal-session-glow-b" />
      <div className="portal-session-glow portal-session-glow-c" />

      <div className="portal-shell-card portal-shell-hero">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">TDS Submodule</p>
        <h1 className="mt-1 text-2xl font-extrabold text-slate-900">Portal Session Manager</h1>
        <p className="mt-1 text-sm text-slate-600">
          Full TRACES and Income Tax workflows mirrored from External Connectors.
        </p>
      </div>

      <div className="portal-shell-card portal-shell-nav">
        <nav aria-label="Portal Session Manager primary navigation" className="flex flex-wrap gap-2">
          {PRIMARY_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isPathActive(location.pathname, item.to);
            return (
              <NavLink
                key={item.key}
                to={item.to}
                className={`portal-primary-pill ${active ? "portal-primary-pill-active" : ""}`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </NavLink>
            );
          })}
        </nav>

        <nav aria-label="Portal Session Manager secondary navigation" className="mt-3 flex flex-wrap gap-2">
          {secondaryItems.map((item) => {
            const active = isPathActive(location.pathname, item.to);
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={`portal-secondary-pill ${active ? "portal-secondary-pill-active" : ""}`}
              >
                {item.label}
              </NavLink>
            );
          })}
        </nav>
      </div>

      <div className="portal-outlet">
        <Outlet />
      </div>
    </section>
  );
}
