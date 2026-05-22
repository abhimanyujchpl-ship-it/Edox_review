import {
  BookCheck,
  BookOpen,
  Calculator,
  FileText,
  Gavel,
  Landmark,
  LayoutGrid,
  ReceiptIndianRupee,
  Settings2,
} from "lucide-react";

import ModuleShell, { PrimaryNavItem } from "../../../components/ModuleShell";
import { useAuth } from "../../../contexts/AuthContext";
import { hasEntityAccess } from "../../../lib/permissions";
import { MODULE_OPTIONS } from "../../../pages/module/moduleOptions";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "tds",
    label: "TDS",
    icon: ReceiptIndianRupee,
    items: [
      { to: "/module/compliance/tds/landing", label: "TDS Overview", icon: LayoutGrid },
      { to: "/module/compliance/tds/masters", label: "Master", icon: BookOpen },
      { to: "/module/compliance/tds/ingestion", label: "Data Ingestion", icon: BookOpen },
      { to: "/module/compliance/tds/computation", label: "Computation Engine", icon: Calculator },
      { to: "/module/compliance/tds/section-mapping", label: "Section Mapping", icon: Gavel },
      { to: "/module/compliance/tds/reconciliation", label: "Reconciliation Center", icon: BookCheck },
      { to: "/module/compliance/tds/variance", label: "Variance Analysis", icon: FileText },
      { to: "/module/compliance/tds/challan", label: "Challan Management", icon: ReceiptIndianRupee },
      { to: "/module/compliance/tds/ledger", label: "Ledger Reconciliation", icon: Landmark },
      { to: "/module/compliance/tds/approval", label: "Approval & Finalization", icon: Settings2 },
      { to: "/module/compliance/tds/reports", label: "Reports & Dashboards", icon: LayoutGrid },
      { to: "/module/compliance/tds/adjustments", label: "Adjustments & Corrections", icon: Calculator },
      { to: "/module/compliance/tds/system-controls", label: "Validation & Controls", icon: Settings2 },
    ],
  },
  {
    key: "26as",
    label: "26AS",
    icon: FileText,
    items: [
      { to: "/module/compliance/26as/tax-hub", label: "Tax Hub", icon: LayoutGrid },
      { to: "/module/compliance/26as/data-dock", label: "Data Dock", icon: BookOpen },
      { to: "/module/compliance/26as/match-engine", label: "Match Engine", icon: BookCheck },
      { to: "/module/compliance/26as/gap-finder", label: "Gap Finder", icon: Gavel },
      { to: "/module/compliance/26as/tax-impact", label: "Tax Impact", icon: Calculator },
      { to: "/module/compliance/26as/action-desk", label: "Action Desk", icon: Landmark },
      { to: "/module/compliance/26as/report-studio", label: "Report Studio", icon: FileText },
      { to: "/module/compliance/26as/review-flow", label: "Review Flow", icon: Settings2 },
      { to: "/module/compliance/26as/control-panel", label: "Control Panel", icon: Settings2 },
    ],
  },
];

export default function ComplianceModuleLayout() {
  const { user } = useAuth();
  const complianceIcon =
    MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "compliance")?.icon || MODULE_OPTIONS[0].icon;
  const visiblePrimaryItems = PRIMARY_ITEMS.filter((item) => hasEntityAccess(user, "compliance", item.key));

  return (
    <ModuleShell
      appTitle="Edox"
      appSubtitle="Compliance"
      moduleLabel="Compliance"
      appIcon={complianceIcon}
      primaryItems={visiblePrimaryItems}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector
    />
  );
}
