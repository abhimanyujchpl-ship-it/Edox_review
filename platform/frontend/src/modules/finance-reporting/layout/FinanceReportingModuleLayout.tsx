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
  LayoutGrid,
  Link2,
  Table2,
  MapPinned,
  NotebookTabs,
  Search,
  ShieldCheck,
  Wrench,
} from "lucide-react";

import ModuleShell, { PrimaryNavItem } from "../../../components/ModuleShell";
import { MODULE_OPTIONS } from "../../../pages/module/moduleOptions";
import { CompanyProvider } from "../app/contexts/CompanyContext";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "workspace",
    label: "Workspace",
    icon: Building2,
    items: [{ to: "/module/finance-reporting/companies", label: "Companies & Branches", icon: Building2 }],
  },
  {
    key: "statements",
    label: "Statements",
    icon: Landmark,
    items: [
      { to: "/module/finance-reporting/financials", label: "Overview", icon: LayoutGrid },
      { to: "/module/finance-reporting/financials/balance-sheet", label: "Balance Sheet", icon: Landmark },
      { to: "/module/finance-reporting/financials/profit-loss", label: "Profit & Loss", icon: NotebookTabs },
      { to: "/module/finance-reporting/financials/changes-in-equity", label: "Changes in Equity", icon: ClipboardCheck },
      { to: "/module/finance-reporting/financials/cash-flow", label: "Cash Flow", icon: BookOpen },
      { to: "/module/finance-reporting/financials/significant-policies", label: "Policies", icon: FileSpreadsheet },
      { to: "/module/finance-reporting/financials/notes-to-accounts", label: "Notes", icon: NotebookTabs },
      { to: "/module/finance-reporting/financials/other-notes", label: "Annexures", icon: FileSpreadsheet },
    ],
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
    key: "tools",
    label: "Tools",
    icon: Wrench,
    items: [
      { to: "/module/finance-reporting/financials/trial-balance", label: "Trial Balance", icon: Calculator },
      { to: "/module/finance-reporting/financials/cost-centres", label: "Cost Centres", icon: Table2 },
      { to: "/module/finance-reporting/financials/adjustments", label: "Adjustments", icon: ClipboardCheck },
      { to: "/module/finance-reporting/financials/mapping", label: "Mapping", icon: MapPinned },
      { to: "/module/finance-reporting/financials/schedules", label: "Schedules", icon: FileSpreadsheet },
      { to: "/module/finance-reporting/financials/disclosures", label: "Disclosures", icon: CheckSquare },
      { to: "/module/finance-reporting/financials/validation", label: "Validation", icon: ShieldCheck },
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
