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
  ShieldCheck,
  UserRound,
  Users,
} from "lucide-react";

import ModuleShell, { PrimaryNavItem } from "../../../components/ModuleShell";
import { MODULE_OPTIONS } from "../../../pages/module/moduleOptions";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "masters",
    label: "Masters",
    icon: Users,
    items: [
      { to: "/module/compliance/masters/overview", label: "Master Data", icon: Users },
      { to: "/module/compliance/masters/deductees", label: "Deductees", icon: UserRound },
    ],
  },
  {
    key: "tds",
    label: "TDS",
    icon: ShieldCheck,
    items: [
      { to: "/module/compliance/tds/dashboard", label: "Dashboard", icon: LayoutGrid },
      { to: "/module/compliance/tds/reco", label: "Reco", icon: BookCheck },
      { to: "/module/compliance/tds/results", label: "Results", icon: FileText },
      { to: "/module/compliance/tds/rules", label: "TDS Rules", icon: Gavel },
      { to: "/module/compliance/tds/compute", label: "Computation", icon: Calculator },
      { to: "/module/compliance/tds/traces", label: "TRACES", icon: ReceiptIndianRupee },
      { to: "/module/compliance/tds/challan", label: "Challan", icon: Landmark },
      { to: "/module/compliance/tds/books", label: "Books Data", icon: BookOpen },
      { to: "/module/compliance/tds/accounting", label: "Accounting", icon: BookOpen },
      { to: "/module/compliance/tds/admin", label: "Administration", icon: Settings2 },
    ],
  },
];

export default function ComplianceModuleLayout() {
  const complianceIcon =
    MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "compliance")?.icon || MODULE_OPTIONS[0].icon;

  return (
    <ModuleShell
      appTitle="EDOX SaaS"
      appSubtitle="Compliance"
      moduleLabel="Compliance"
      appIcon={complianceIcon}
      primaryItems={PRIMARY_ITEMS}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector
    />
  );
}

