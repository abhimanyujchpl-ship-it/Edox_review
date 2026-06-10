import { ArrowLeft, ChevronRight, Home, LayoutDashboard } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import {
  MAIN_DASHBOARD_NAV,
  getNavigationMatch,
  getNavigationModule,
  pathMatches,
  type EdoxModuleKey,
} from "../config/navigationRegistry";
import { cn } from "../lib/utils";

type EdoxPageHeaderProps = {
  moduleKey?: EdoxModuleKey | string | null;
  moduleLabel?: string;
  moduleDashboardPath?: string;
  currentPageLabel?: string | null;
  subtitle?: string;
  showBack?: boolean;
  className?: string;
};

function resolveCanGoBack() {
  return typeof window !== "undefined" && window.history.length > 1;
}

export default function EdoxPageHeader({
  moduleKey,
  moduleLabel,
  moduleDashboardPath,
  currentPageLabel,
  subtitle,
  showBack = true,
  className = "",
}: EdoxPageHeaderProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const match = getNavigationMatch(location.pathname);
  const module = getNavigationModule(moduleKey) || match.module;
  const resolvedModuleLabel = moduleLabel || module?.label || "Module";
  const resolvedDashboardPath = moduleDashboardPath || module?.dashboardPath || module?.entryPath || "/";
  const pageLabel = currentPageLabel || match.route?.label || resolvedModuleLabel;
  const isMainDashboard = pathMatches(location.pathname, MAIN_DASHBOARD_NAV.path, false);
  const isModuleDashboard = pathMatches(location.pathname, resolvedDashboardPath, false);
  const shouldShowModuleCrumb = Boolean(module);
  const shouldShowPageCrumb = pageLabel && pageLabel !== resolvedModuleLabel && !isModuleDashboard;

  function handleBack() {
    if (resolveCanGoBack()) {
      navigate(-1);
      return;
    }
    navigate(resolvedDashboardPath || MAIN_DASHBOARD_NAV.path);
  }

  return (
    <section
      className={cn(
        "mb-3 rounded-xl border border-slate-200 bg-white px-3.5 py-3 shadow-sm",
        "flex flex-col gap-3 md:flex-row md:items-center md:justify-between",
        className
      )}
    >
      <div className="min-w-0">
        <nav className="mb-1 flex min-w-0 flex-wrap items-center gap-1 text-[11px] text-slate-500">
          <Link to={MAIN_DASHBOARD_NAV.path} className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 hover:bg-slate-100 hover:text-slate-900">
            <Home className="h-3 w-3" />
            <span>{MAIN_DASHBOARD_NAV.label}</span>
          </Link>
          {shouldShowModuleCrumb ? (
            <>
              <ChevronRight className="h-3 w-3 text-slate-300" />
              <Link to={resolvedDashboardPath} className="min-w-0 truncate rounded-md px-1 py-0.5 hover:bg-slate-100 hover:text-slate-900">
                {resolvedModuleLabel}
              </Link>
            </>
          ) : null}
          {shouldShowPageCrumb ? (
            <>
              <ChevronRight className="h-3 w-3 text-slate-300" />
              <span className="min-w-0 truncate rounded-md px-1 py-0.5 text-slate-700">{pageLabel}</span>
            </>
          ) : null}
        </nav>

        <div className="flex min-w-0 items-center gap-2">
          {showBack && !isMainDashboard ? (
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
              title="Back"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          ) : null}
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold text-slate-900">{pageLabel}</h1>
            {subtitle ? <p className="mt-0.5 truncate text-[11px] text-slate-500">{subtitle}</p> : null}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {!isModuleDashboard && shouldShowModuleCrumb ? (
          <Link
            to={resolvedDashboardPath}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
            title={`${resolvedModuleLabel} dashboard`}
          >
            <LayoutDashboard className="h-3.5 w-3.5" />
            Module Dashboard
          </Link>
        ) : null}
        {!isMainDashboard ? (
          <Link
            to={MAIN_DASHBOARD_NAV.path}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 text-xs font-medium text-white transition-colors hover:bg-slate-700"
            title={MAIN_DASHBOARD_NAV.label}
          >
            <Home className="h-3.5 w-3.5" />
            Main Dashboard
          </Link>
        ) : null}
      </div>
    </section>
  );
}
