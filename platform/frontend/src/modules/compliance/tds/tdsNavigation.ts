import {
  BadgeCheck,
  BarChart3,
  BookCheck,
  BookOpen,
  Calculator,
  Gavel,
  LayoutGrid,
  Monitor,
  ReceiptIndianRupee,
  Settings2,
  SlidersHorizontal,
  Upload,
} from "lucide-react";

import type { PrimaryNavItem } from "../../../components/ModuleShell";

export type TdsLauncherTile = {
  title: string;
  subtitle: string;
  route: string;
  icon: typeof LayoutGrid;
};

export const TDS_APP_BASE_URL = import.meta.env.VITE_COMPLIANCE_TDS_URL || "http://localhost:3000";

export const TDS_PRIMARY_ITEM: PrimaryNavItem = {
  key: "tds",
  label: "TDS",
  icon: LayoutGrid,
  items: [
    { to: "/module/compliance/tds", label: "Overview", icon: LayoutGrid },
    { to: "/module/compliance/tds/traces", label: "Data Consolidation", icon: Upload },
    { to: "/module/compliance/tds/master", label: "Master Data Management", icon: Gavel },
    { to: "/module/compliance/tds/compute", label: "TDS Computation", icon: Calculator },
    { to: "/module/compliance/tds/upload", label: "Section Mapping", icon: BookCheck },
    { to: "/module/compliance/tds/results", label: "Reconciliation", icon: BarChart3 },
    { to: "/module/compliance/tds/challan", label: "Variance Identification", icon: ReceiptIndianRupee },
    { to: "/module/compliance/tds/accounting", label: "Challan Management", icon: BookOpen },
    { to: "/module/compliance/tds/approvals", label: "Ledger Reconciliation", icon: BadgeCheck },
    { to: "/module/compliance/tds/reports", label: "Reporting & Dashboards", icon: Settings2 },
    { to: "/module/compliance/tds/rule", label: "Adjustments", icon: SlidersHorizontal },
    { to: "/module/compliance/tds/embedded", label: "Embedded TDS", icon: Monitor },
  ],
};

export const TDS_LAUNCHER_TILES: TdsLauncherTile[] = [
  { title: "Overview", subtitle: "TDS dashboard and quick actions", route: "/module/compliance/tds", icon: LayoutGrid },
  { title: "Data Consolidation", subtitle: "Books transaction data, payable ledger, conso files and challans", route: "/module/compliance/tds/traces", icon: Upload },
  { title: "Master Data Management", subtitle: "Vendor master, deductee master and applicability rules", route: "/module/compliance/tds/master", icon: Gavel },
  { title: "TDS Computation", subtitle: "Section rates, thresholds, PAN validation and special cases", route: "/module/compliance/tds/compute", icon: Calculator },
  { title: "Section Mapping", subtitle: "Map transactions to TDS sections and handle multi-section selection", route: "/module/compliance/tds/upload", icon: BookCheck },
  { title: "Reconciliation", subtitle: "Books TDS, calculated TDS and TRACES TDS comparison", route: "/module/compliance/tds/results", icon: BarChart3 },
  { title: "Variance Identification", subtitle: "Highlight mismatches at PAN, vendor, section and challan level", route: "/module/compliance/tds/challan", icon: ReceiptIndianRupee },
  { title: "Challan Management", subtitle: "Track amount paid, utilized and remaining balances", route: "/module/compliance/tds/accounting", icon: BookOpen },
  { title: "Ledger Reconciliation", subtitle: "Deduction, payment, transfer and opening/closing balances", route: "/module/compliance/tds/approvals", icon: BadgeCheck },
  { title: "Reporting & Dashboards", subtitle: "Vendor, PAN, section and challan utilization reports", route: "/module/compliance/tds/reports", icon: Settings2 },
  { title: "Adjustments", subtitle: "Quarter-level manual adjustments", route: "/module/compliance/tds/rule", icon: SlidersHorizontal },
  { title: "Embedded TDS", subtitle: "Open the embedded Compliance TDS view", route: "/module/compliance/tds/embedded", icon: Monitor },
];

export const TDS_ROUTE_TO_EMBED_PATH: Record<string, string> = {
  "/module/compliance/tds": "/m/tds",
  "/module/compliance/tds/traces": "/m/tds/traces",
  "/module/compliance/tds/master": "/m/tds/master",
  "/module/compliance/tds/compute": "/m/tds/compute",
  "/module/compliance/tds/upload": "/m/tds/upload",
  "/module/compliance/tds/results": "/m/tds/results",
  "/module/compliance/tds/challan": "/m/tds/challan",
  "/module/compliance/tds/accounting": "/m/tds/accounting",
  "/module/compliance/tds/approvals": "/m/tds/approvals",
  "/module/compliance/tds/reports": "/m/tds/reports",
  "/module/compliance/tds/rule": "/m/tds/rule",
  "/module/compliance/tds/embedded": "/m/tds",
};

export function getTdsEmbedPath(route: string) {
  const normalized = route.replace(/\/+$/, "");
  return TDS_ROUTE_TO_EMBED_PATH[normalized] || TDS_ROUTE_TO_EMBED_PATH["/module/compliance/tds"];
}
