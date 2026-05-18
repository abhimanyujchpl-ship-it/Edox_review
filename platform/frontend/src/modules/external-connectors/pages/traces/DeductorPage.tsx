import { Outlet } from "react-router-dom";

import TracesPillTabs, { type TracesPillTab } from "../../components/traces/TracesPillTabs";
import { EXTERNAL_CONNECTORS_ROUTES } from "../../routes";

const DEDUCTOR_TABS: TracesPillTab[] = [
  { to: EXTERNAL_CONNECTORS_ROUTES.tracesDeductorDownloads, label: "Downloads" },
  { to: EXTERNAL_CONNECTORS_ROUTES.tracesDeductorCompliance, label: "Compliance" },
  { to: EXTERNAL_CONNECTORS_ROUTES.tracesDeductorForms, label: "Forms" },
  { to: EXTERNAL_CONNECTORS_ROUTES.tracesDeductorCommunications, label: "Communications" },
  { to: EXTERNAL_CONNECTORS_ROUTES.tracesDeductorDefaults, label: "Defaults" },
  { to: EXTERNAL_CONNECTORS_ROUTES.tracesDeductorStatementsPayments, label: "Statements / Payments" }
];

export default function TracesDeductorPage() {
  return (
    <div className="h-full">
      <TracesPillTabs tabs={DEDUCTOR_TABS} ariaLabel="Deductor TRACES sections" />
      <Outlet />
    </div>
  );
}
