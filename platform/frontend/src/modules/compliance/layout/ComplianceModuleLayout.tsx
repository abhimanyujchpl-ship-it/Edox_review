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
  {
    key: "gst",
    label: "GST",
    icon: Landmark,
    items: [
      { to: "/module/compliance/gst/dashboard", label: "Dashboard", icon: LayoutGrid },
      { to: "/module/compliance/gst/clients", label: "Clients", icon: Users },
      { to: "/module/compliance/gst/gstr1", label: "GSTR-1", icon: FileText },
      { to: "/module/compliance/gst/gstr2b", label: "GSTR-2B", icon: FileText },
      { to: "/module/compliance/gst/gstr3b", label: "GSTR-3B", icon: FileText },
      { to: "/module/compliance/gst/einvoice", label: "E-Invoice", icon: ReceiptIndianRupee },
      { to: "/module/compliance/gst/books-sales", label: "Books Sales", icon: BookOpen },
      { to: "/module/compliance/gst/books-purchases", label: "Books Purchases", icon: BookOpen },
      { to: "/module/compliance/gst/reconciliation", label: "Reconciliation", icon: BookCheck },
      { to: "/module/compliance/gst/reports", label: "Reports", icon: Landmark },
      { to: "/module/compliance/gst/tagging", label: "Tagging", icon: Gavel },
      { to: "/module/compliance/gst/uploads", label: "Uploads", icon: ReceiptIndianRupee },
      { to: "/module/compliance/gst/ledgers", label: "Ledgers", icon: Calculator },
      { to: "/module/compliance/gst/settings", label: "Settings", icon: Settings2 },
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
