import { Outlet } from "react-router-dom";
import PortalPillTabs, { type PortalPillTab } from "./PortalPillTabs";
import { PORTAL_SESSION_MANAGER_ROUTES } from "./routes";

const DEDUCTOR_TABS: PortalPillTab[] = [
  { to: PORTAL_SESSION_MANAGER_ROUTES.tracesDeductorDownloads, label: "Downloads" },
  { to: PORTAL_SESSION_MANAGER_ROUTES.tracesDeductorCompliance, label: "Compliance" },
  { to: PORTAL_SESSION_MANAGER_ROUTES.tracesDeductorForms, label: "Forms" },
  { to: PORTAL_SESSION_MANAGER_ROUTES.tracesDeductorCommunications, label: "Communications" },
  { to: PORTAL_SESSION_MANAGER_ROUTES.tracesDeductorDefaults, label: "Defaults" },
  { to: PORTAL_SESSION_MANAGER_ROUTES.tracesDeductorStatementsPayments, label: "Statements / Payments" },
];

export default function TracesDeductorPortalPage() {
  return (
    <div className="h-full">
      <PortalPillTabs tabs={DEDUCTOR_TABS} ariaLabel="Deductor TRACES sections" />
      <Outlet />
    </div>
  );
}
