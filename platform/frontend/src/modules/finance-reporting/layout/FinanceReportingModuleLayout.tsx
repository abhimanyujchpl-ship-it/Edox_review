import {
  Activity,
  BarChart3,
  BookOpen,
  Building2,
  Calculator,
  CheckSquare,
  ClipboardCheck,
  Database,
  FileSpreadsheet,
  FolderTree,
  Landmark,
  Link2,
  MapPinned,
  NotebookTabs,
  Search,
  ShieldCheck,
} from "lucide-react";

import ModuleShell, { PrimaryNavItem, SecondaryNavItem } from "../../../components/ModuleShell";
import { MODULE_OPTIONS } from "../../../pages/module/moduleOptions";
import { CompanyProvider } from "../app/contexts/CompanyContext";

function buildFinancialTabItems(routeKey: "ind-as-fin" | "as-fin" | "general-mis-fin"): SecondaryNavItem[] {
  const base = `/module/finance-reporting/${routeKey}`;
  return [
    { to: `${base}/mapping`, label: "Mapping", icon: MapPinned },
    { to: `${base}/trial-balance`, label: "Trial Balance", icon: Calculator },
    { to: `${base}/adjustments`, label: "Adjustments", icon: ClipboardCheck },
    { to: `${base}/validation`, label: "Validation", icon: ShieldCheck },
    { type: "divider", key: `${routeKey}-financial-divider` },
    { to: `${base}/balance-sheet`, label: "Balance Sheet", icon: Landmark },
    { to: `${base}/profit-loss`, label: "Profit & Loss", icon: NotebookTabs },
    { to: `${base}/changes-in-equity`, label: "Changes in Equity", icon: ClipboardCheck },
    { to: `${base}/cash-flow`, label: "Cash Flow", icon: BookOpen },
    { to: `${base}/significant-policies`, label: "Policies", icon: FileSpreadsheet },
    { to: `${base}/notes-to-accounts`, label: "Notes", icon: NotebookTabs },
    { to: `${base}/other-notes`, label: "Annexures", icon: FileSpreadsheet },
    { to: `${base}/schedules`, label: "Schedules", icon: FileSpreadsheet },
    { to: `${base}/disclosures`, label: "Disclosures", icon: CheckSquare },
  ];
}

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "workspace",
    label: "Workspace",
    icon: Building2,
    items: [{ to: "/module/finance-reporting/companies", label: "Companies & Branches", icon: Building2 }],
  },
  {
    key: "ind-as-fin",
    label: "IND AS Fin",
    icon: Landmark,
    items: buildFinancialTabItems("ind-as-fin"),
  },
  {
    key: "as-fin",
    label: "AS Fin",
    icon: Landmark,
    items: buildFinancialTabItems("as-fin"),
  },
  {
    key: "general-mis-fin",
    label: "General MIS Fin",
    icon: Landmark,
    items: buildFinancialTabItems("general-mis-fin"),
  },
  {
    key: "review",
    label: "Review",
    icon: Activity,
    items: [
      { to: "/module/finance-reporting/books-review", label: "Books Review", icon: Activity },
      { to: "/module/finance-reporting/documents", label: "Documents", icon: BookOpen },
      { to: "/module/finance-reporting/analytics", label: "Analytics", icon: Activity },
      { to: "/module/finance-reporting/search", label: "Search", icon: Search },
    ],
  },
  {
    key: "retail-mis",
    label: "Retail MIS",
    icon: Database,
    items: [
      { to: "/module/finance-reporting/retail-mis/masters", label: "Masters", icon: Building2 },
      { to: "/module/finance-reporting/retail-mis/structure", label: "MIS Structure", icon: FolderTree },
      { to: "/module/finance-reporting/retail-mis/mapping", label: "Mapping", icon: Link2 },
      { to: "/module/finance-reporting/retail-mis/reports", label: "Reports", icon: BarChart3 },
    ],
  },
  {
    key: "metalco-mis",
    label: "Metalco MIS",
    icon: Database,
    items: [
      { to: "/module/finance-reporting/metalco-mis/masters", label: "Masters", icon: Building2 },
      { to: "/module/finance-reporting/metalco-mis/transactions", label: "Transactions Data", icon: Database },
      { to: "/module/finance-reporting/metalco-mis/mapping", label: "Mapping", icon: Link2 },
      { to: "/module/finance-reporting/metalco-mis/reports", label: "Reports", icon: BarChart3 },
    ],
  },
];

export default function FinanceReportingModuleLayout() {
  const financeIcon =
    MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "finance-reporting")?.icon || MODULE_OPTIONS[0].icon;

  return (
    <CompanyProvider>
      <ModuleShell
        appTitle="Edox"
        appSubtitle="Finance Reporting"
        moduleLabel="Finance Reporting"
        appIcon={financeIcon}
        primaryItems={PRIMARY_ITEMS}
        moduleOptions={MODULE_OPTIONS}
        showCompanySelector
      />
    </CompanyProvider>
  );
}
