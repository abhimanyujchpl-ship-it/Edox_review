import { useMemo } from "react";
import { useLocation } from "react-router-dom";
import { findModuleByPath } from "../app/modules";
import { ModuleErrorBoundary } from "./ModuleErrorBoundary";

export function ModuleBoundary({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const title = useMemo(() => findModuleByPath(location.pathname)?.title ?? "Module", [location.pathname]);

  return (
    <ModuleErrorBoundary title={title} onReset={() => window.location.reload()}>
      {children}
    </ModuleErrorBoundary>
  );
}

