import { Outlet } from "react-router-dom";

import TracesPillTabs, { type TracesPillTab } from "../../components/traces/TracesPillTabs";
import { EXTERNAL_CONNECTORS_ROUTES } from "../../routes";

const TAX_PAYER_TABS: TracesPillTab[] = [
  { to: EXTERNAL_CONNECTORS_ROUTES.tracesTaxPayersDownloadsPan, label: "Downloads PAN" },
  { to: EXTERNAL_CONNECTORS_ROUTES.tracesTaxPayersViewVerifyTaxCredit, label: "View/Verify TaxCredit" }
];

export default function TracesTaxPayersPage() {
  return (
    <div className="h-full">
      <TracesPillTabs tabs={TAX_PAYER_TABS} ariaLabel="TAX Payers TRACES sections" />
      <Outlet />
    </div>
  );
}
