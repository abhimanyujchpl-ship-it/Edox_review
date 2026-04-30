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
  Users,
} from "lucide-react";

import ModuleShell, { PrimaryNavItem } from "../../../components/ModuleShell";
import { MODULE_OPTIONS } from "../../../pages/module/moduleOptions";
import { TDS_PRIMARY_ITEM } from "../tds/tdsNavigation";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  TDS_PRIMARY_ITEM,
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
