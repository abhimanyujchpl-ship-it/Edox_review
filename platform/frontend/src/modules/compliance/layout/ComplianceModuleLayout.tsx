import {
  Building2,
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
import { useAuth } from "../../../contexts/AuthContext";
import { hasEntityAccess } from "../../../lib/permissions";
import { MODULE_OPTIONS } from "../../../pages/module/moduleOptions";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "master",
    label: "Master",
    icon: Building2,
    items: [
      { to: "/module/compliance/master/vendor", label: "Vendor Master", icon: Building2 },
      { to: "/module/compliance/master/customer", label: "Customer Master", icon: Users },
    ],
  },
  {
    key: "tds",
    label: "TDS",
    icon: ReceiptIndianRupee,
    items: [
      { to: "/module/compliance/tds/landing", label: "TDS Overview", icon: LayoutGrid },
      { to: "/module/compliance/tds/masters", label: "Master", icon: BookOpen },
      { to: "/module/compliance/tds/portal-session-manager", label: "Portal Session Manager", icon: BookCheck },
      { to: "/module/compliance/tds/ingestion", label: "Data Ingestion", icon: BookOpen },
      { to: "/module/compliance/tds/accounted", label: "TDS Accounted", icon: BookOpen },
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
      { to: "/module/compliance/tds/filing", label: "TDS Filing", icon: FileText },
      { to: "/module/compliance/tds/3cd-reporting", label: "3CD Reporting", icon: FileText },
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
      { to: "/module/compliance/gst/ims", label: "IMS", icon: FileText },
      { to: "/module/compliance/gst/gstr3b", label: "GSTR-3B", icon: FileText },
      { to: "/module/compliance/gst/einvoice", label: "E-Invoice", icon: ReceiptIndianRupee },
      { to: "/module/compliance/gst/books-sales", label: "Books Sales", icon: BookOpen },
      { to: "/module/compliance/gst/books-purchases", label: "Books Purchases", icon: BookOpen },
      { to: "/module/compliance/gst/reconciliation/sales", label: "Sales vs GSTR-1", icon: BookCheck },
      { to: "/module/compliance/gst/reconciliation/einvoice", label: "E-Invoice vs Sales", icon: BookCheck },
      { to: "/module/compliance/gst/reconciliation/purchases", label: "ITC vs GSTR-2B", icon: BookCheck },
      { to: "/module/compliance/gst/reconciliation/gstr3b", label: "GSTR-3B Control", icon: BookCheck },
      { to: "/module/compliance/gst/reports", label: "Reports", icon: Landmark },
      { to: "/module/compliance/gst/uploads", label: "Uploads", icon: ReceiptIndianRupee },
      { to: "/module/compliance/gst/ledgers", label: "Ledgers", icon: Calculator },
      { to: "/module/compliance/gst/settings", label: "Settings", icon: Settings2 },
    ],
  },
  {
    key: "26as",
    label: "26AS",
    icon: FileText,
    items: [
      { to: "/module/compliance/26as/tax-hub", label: "Tax Hub", icon: LayoutGrid },
      { to: "/module/compliance/26as/data-dock", label: "Data Dock", icon: BookOpen },
      { to: "/module/compliance/26as/reconciliation", label: "Reconciliation", icon: BookCheck },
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
