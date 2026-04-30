import DashboardOutlinedIcon from "@mui/icons-material/DashboardOutlined";
import DnsOutlinedIcon from "@mui/icons-material/DnsOutlined";
import ReceiptLongOutlinedIcon from "@mui/icons-material/ReceiptLongOutlined";
import SourceOutlinedIcon from "@mui/icons-material/SourceOutlined";
import AccountBalanceWalletOutlinedIcon from "@mui/icons-material/AccountBalanceWalletOutlined";
import SchemaOutlinedIcon from "@mui/icons-material/SchemaOutlined";
import CalculateOutlinedIcon from "@mui/icons-material/CalculateOutlined";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import FactCheckOutlinedIcon from "@mui/icons-material/FactCheckOutlined";
import AdminPanelSettingsOutlinedIcon from "@mui/icons-material/AdminPanelSettingsOutlined";
import GavelOutlinedIcon from "@mui/icons-material/GavelOutlined";
import AccountBalanceOutlinedIcon from "@mui/icons-material/AccountBalanceOutlined";
import type React from "react";

export type AppModule = {
  id: string;
  title: string;
  basePath: string;
  icon: React.ElementType;
  description: string;
  group: "Core" | "Data" | "Controls";
  keywords: string[];
};

export const MODULES: AppModule[] = [
  {
    id: "tds",
    title: "TDS",
    basePath: "/m/tds",
    icon: DashboardOutlinedIcon,
    description: "Overview, consolidation, masters, computation, reconciliation, approvals, and reporting.",
    group: "Core",
    keywords: ["tds", "overview", "reconciliation", "variance", "results", "masters", "challan", "ledger", "approval"]
  },
  {
    id: "master",
    title: "Master Data",
    basePath: "/m/master",
    icon: DnsOutlinedIcon,
    description: "Deductor/Deductee masters, lower deduction, exclusions.",
    group: "Data",
    keywords: ["master", "deductor", "deductee", "lower deduction", "exclusion", "no deduction"]
  },
  {
    id: "books",
    title: "Books Data",
    basePath: "/m/books",
    icon: ReceiptLongOutlinedIcon,
    description: "Tally connector, ledgers, stock items, and voucher export.",
    group: "Data",
    keywords: ["books", "connector", "tally", "xml", "import", "template", "ledger", "voucher"]
  },
  {
    id: "traces",
    title: "TRACES",
    basePath: "/m/traces",
    icon: SourceOutlinedIcon,
    description: ".tds converter, TRACES parsing, and export.",
    group: "Data",
    keywords: ["traces", "tds", "converter", "conso", "consolidated", "import", "file", "26as", "xml"]
  },
  {
    id: "challan",
    title: "Challan",
    basePath: "/m/challan",
    icon: AccountBalanceWalletOutlinedIcon,
    description: "Challan details and reconciliation.",
    group: "Data",
    keywords: ["challan", "bsr", "utilised", "unutilised", "reco", "balance"]
  },
  {
    id: "flow",
    title: "Flow & Determination",
    basePath: "/m/flow",
    icon: SchemaOutlinedIcon,
    description: "Thresholds, exclusions, rule flow visibility.",
    group: "Core",
    keywords: ["flow", "determination", "threshold", "missing pan", "rules", "rate"]
  },
  {
    id: "compute",
    title: "TDS Computation",
    basePath: "/m/compute",
    icon: CalculateOutlinedIcon,
    description: "Compute expected TDS by transaction/PAN.",
    group: "Core",
    keywords: ["compute", "calculation", "applicable", "expected", "transaction", "pan"]
  },
  {
    id: "accounting",
    title: "Standard Accounting",
    basePath: "/m/accounting",
    icon: AccountBalanceOutlinedIcon,
    description: "General ledger, trial balance, journals, and account review.",
    group: "Core",
    keywords: ["accounting", "ledger", "journal", "trial balance", "general ledger", "books"]
  },
  {
    id: "reports",
    title: "Reports",
    basePath: "/m/reports",
    icon: DescriptionOutlinedIcon,
    description: "Variance and quarter-level reports.",
    group: "Controls",
    keywords: ["reports", "variance", "quarter", "q1", "q2", "q3", "q4", "export"]
  },
  {
    id: "approvals",
    title: "Approval Controls",
    basePath: "/m/approvals",
    icon: FactCheckOutlinedIcon,
    description: "Review, approve, and lock results.",
    group: "Controls",
    keywords: ["approval", "controls", "review", "lock", "audit"]
  },
  {
    id: "rule",
    title: "TDS Rule",
    basePath: "/m/rule",
    icon: GavelOutlinedIcon,
    description: "Manage rule definitions and determination logic for TDS processing.",
    group: "Controls",
    keywords: ["rule", "determination", "flow", "threshold", "logic"]
  },
  {
    id: "admin",
    title: "Administration",
    basePath: "/m/admin",
    icon: AdminPanelSettingsOutlinedIcon,
    description: "Workspaces, clients, users, profile, and settings.",
    group: "Controls",
    keywords: ["admin", "users", "workspace", "client", "profile", "settings", "invite"]
  }
];

export function findModuleByPath(pathname: string): AppModule | null {
  const match = MODULES.find((m) => pathname === m.basePath || pathname.startsWith(`${m.basePath}/`));
  return match ?? null;
}

export function findModuleById(id: string): AppModule | null {
  return MODULES.find((m) => m.id === id) ?? null;
}
