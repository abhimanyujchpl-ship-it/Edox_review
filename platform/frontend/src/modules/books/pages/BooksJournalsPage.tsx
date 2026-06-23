import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  BadgeCheck,
  Ban,
  BookOpen,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Download,
  Edit3,
  Eye,
  FileDown,
  FileSpreadsheet,
  FileText,
  Filter,
  FolderOpen,
  GitBranch,
  IndianRupee,
  Layers,
  Link2,
  ListChecks,
  LockKeyhole,
  MapPinned,
  Paperclip,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Table2,
  Trash2,
  Upload,
  UserCheck,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { useAuth } from "../../../contexts/AuthContext";
import { useToast } from "../../../contexts/ToastContext";
import { exportCsv, exportExcel, type ExportColumn } from "../../../lib/export";
import api from "../../../lib/api";
import { cn, formatCurrency, formatDate, formatNumber } from "../../../lib/utils";

type EntryType =
  | "Adjustment Entry"
  | "Depreciation Entry"
  | "Provision Entry"
  | "Prepaid Expense Entry"
  | "Accrued Income Entry"
  | "Accrued Expense Entry"
  | "Correction Entry"
  | "Transfer Entry"
  | "GST Adjustment"
  | "TDS Adjustment"
  | "Opening Balance Entry"
  | "Closing Entry";

type JournalStatus = "Draft" | "Submitted" | "Approved" | "Rejected" | "Posted" | "Cancelled";
type LedgerCategory = "Asset" | "Liability" | "Capital" | "Income" | "Expense" | "Tax" | "Other";
type ReportKey =
  | "journal-register"
  | "entry-type-wise"
  | "ledger-wise"
  | "posted-journal"
  | "pending-approval"
  | "reversal"
  | "monthly";

type Scope = {
  companyId: number | null;
  entityBookId: number | null;
  companyName: string;
};

type LedgerMaster = {
  id: string;
  name: string;
  group: string;
  category: LedgerCategory;
  closingBalance: number;
};

type MasterData = {
  ledgers: LedgerMaster[];
  costCenters: string[];
  branches: string[];
  entities: string[];
  users: string[];
  entryTypes: EntryType[];
  numberingSeries: string[];
  attachmentTypes: string[];
};

type JournalAttachment = {
  id: string;
  attachmentType: string;
  name: string;
  fileType: string;
  size: number;
  uploadedAt: string;
  file?: File;
};

type JournalLineForm = {
  id: string;
  ledgerName: string;
  ledgerGroup: string;
  debitAmount: string;
  creditAmount: string;
  narration: string;
  costCenterBranch: string;
  referenceNumber: string;
};

type JournalLine = {
  id: string;
  lineNumber: number;
  ledgerName: string;
  ledgerGroup: string;
  debitAmount: number;
  creditAmount: number;
  narration: string;
  costCenterBranch: string;
  referenceNumber: string;
};

type JournalFormState = {
  journalVoucherNumber: string;
  journalDate: string;
  numberingSeries: string;
  entryType: EntryType | "";
  referenceNumber: string;
  costCenterBranch: string;
  narration: string;
  approvalStatus: JournalStatus;
  approvalUser: string;
  attachmentType: string;
  templateKey: string;
  lines: JournalLineForm[];
  attachments: JournalAttachment[];
};

type JournalVoucher = {
  id: string;
  companyId: number | null;
  entityBookId: number | null;
  journalVoucherNumber: string;
  journalDate: string;
  numberingSeries: string;
  entryType: EntryType;
  referenceNumber: string;
  costCenterBranch: string;
  narration: string;
  status: JournalStatus;
  approvalUser: string;
  createdBy: string;
  approvedBy: string;
  createdAt: string;
  updatedAt: string;
  postedDate: string;
  submittedAt: string;
  rejectedAt: string;
  reversalOf?: string;
  reversedBy?: string;
  lines: JournalLine[];
  attachments: JournalAttachment[];
  totalDebit: number;
  totalCredit: number;
  difference: number;
};

type JournalCalculation = {
  totalDebit: number;
  totalCredit: number;
  difference: number;
  debitLineCount: number;
  creditLineCount: number;
  isBalanced: boolean;
};

type ReportConfig = {
  key: ReportKey;
  title: string;
  icon: LucideIcon;
  headers: string[];
};

type ReportRow = {
  id: string;
  values: string[];
};

type ReportPreview = {
  title: string;
  headers: string[];
  rows: ReportRow[];
};

type ApiLedgerRow = {
  id?: number | string;
  name?: string | null;
  parent?: string | null;
  primary_group?: string | null;
  closing_balance?: number | string | null;
};

type ApiLedgerResponse = {
  items?: ApiLedgerRow[];
};

type ApiBranchRow = {
  branch_name?: string | null;
  name?: string | null;
  display_name?: string | null;
  is_active?: boolean;
};

type ApiCostCentreRow = {
  cost_centre_name?: string | null;
  cost_center_name?: string | null;
  costcentre_name?: string | null;
  name?: string | null;
};

type TableColumn<T> = {
  key: string;
  header: string;
  className?: string;
  render: (row: T) => ReactNode;
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_NAME_KEY = "selected_company_name";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_BOOK_EVENT = "selected-book-id-change";
const STORAGE_PREFIX = "books_journal_vouchers";

const entryTypeOptions: EntryType[] = [
  "Adjustment Entry",
  "Depreciation Entry",
  "Provision Entry",
  "Prepaid Expense Entry",
  "Accrued Income Entry",
  "Accrued Expense Entry",
  "Correction Entry",
  "Transfer Entry",
  "GST Adjustment",
  "TDS Adjustment",
  "Opening Balance Entry",
  "Closing Entry",
];

const statusOptions: JournalStatus[] = ["Draft", "Submitted", "Approved", "Rejected", "Posted", "Cancelled"];

const fallbackLedgers: LedgerMaster[] = [
  { id: "ledger-cash", name: "Cash Account", group: "Cash-in-Hand", category: "Asset", closingBalance: 0 },
  { id: "ledger-bank", name: "Bank Account", group: "Bank Accounts", category: "Asset", closingBalance: 0 },
  { id: "ledger-salary-expense", name: "Salary Expense A/c", group: "Indirect Expenses", category: "Expense", closingBalance: 0 },
  { id: "ledger-salary-payable", name: "Salary Payable A/c", group: "Current Liabilities", category: "Liability", closingBalance: 0 },
  { id: "ledger-depreciation", name: "Depreciation A/c", group: "Indirect Expenses", category: "Expense", closingBalance: 0 },
  { id: "ledger-fixed-asset", name: "Fixed Asset A/c", group: "Fixed Assets", category: "Asset", closingBalance: 0 },
  { id: "ledger-audit-fees", name: "Audit Fees A/c", group: "Indirect Expenses", category: "Expense", closingBalance: 0 },
  { id: "ledger-provision", name: "Provision A/c", group: "Provisions", category: "Liability", closingBalance: 0 },
  { id: "ledger-prepaid-insurance", name: "Prepaid Insurance A/c", group: "Current Assets", category: "Asset", closingBalance: 0 },
  { id: "ledger-insurance", name: "Insurance A/c", group: "Indirect Expenses", category: "Expense", closingBalance: 0 },
  { id: "ledger-insurance-expense", name: "Insurance Expense A/c", group: "Indirect Expenses", category: "Expense", closingBalance: 0 },
  { id: "ledger-accrued-interest", name: "Accrued Interest A/c", group: "Current Assets", category: "Asset", closingBalance: 0 },
  { id: "ledger-interest-income", name: "Interest Income A/c", group: "Indirect Income", category: "Income", closingBalance: 0 },
  { id: "ledger-rent-expense", name: "Rent Expense A/c", group: "Indirect Expenses", category: "Expense", closingBalance: 0 },
  { id: "ledger-repairs", name: "Repairs A/c", group: "Indirect Expenses", category: "Expense", closingBalance: 0 },
  { id: "ledger-branch", name: "Branch A/c", group: "Branch / Divisions", category: "Asset", closingBalance: 0 },
  { id: "ledger-head-office", name: "Head Office A/c", group: "Branch / Divisions", category: "Liability", closingBalance: 0 },
  { id: "ledger-output-gst", name: "Output GST A/c", group: "Duties & Taxes", category: "Tax", closingBalance: 0 },
  { id: "ledger-input-gst", name: "Input GST A/c", group: "Duties & Taxes", category: "Tax", closingBalance: 0 },
  { id: "ledger-gst-payable", name: "GST Payable A/c", group: "Duties & Taxes", category: "Liability", closingBalance: 0 },
  { id: "ledger-tds-receivable", name: "TDS Receivable A/c", group: "Current Assets", category: "Asset", closingBalance: 0 },
  { id: "ledger-tds-payable", name: "TDS Payable A/c", group: "Duties & Taxes", category: "Liability", closingBalance: 0 },
  { id: "ledger-profit-loss", name: "Profit & Loss A/c", group: "Capital Account", category: "Capital", closingBalance: 0 },
];

const fallbackMasterData: MasterData = {
  ledgers: fallbackLedgers,
  costCenters: ["Head Office", "Sales", "Operations", "Finance", "Factory"],
  branches: ["Main Branch", "Hyderabad Branch", "Bengaluru Branch"],
  entities: ["Primary Entity"],
  users: ["Approver"],
  entryTypes: entryTypeOptions,
  numberingSeries: ["JV-2026", "JV-MANUAL", "OPENING-JV"],
  attachmentTypes: ["Supporting Document", "Calculation Sheet", "Approval Copy", "Working File", "Invoice Copy", "Agreement", "Other Document"],
};

const journalTemplates = [
  {
    key: "salary-payable",
    label: "Salary Payable Adjustment",
    entryType: "Adjustment Entry" as EntryType,
    narration: "Salary payable adjustment",
    lines: [
      { ledgerName: "Salary Expense A/c", debitAmount: 50000, creditAmount: 0 },
      { ledgerName: "Salary Payable A/c", debitAmount: 0, creditAmount: 50000 },
    ],
  },
  {
    key: "depreciation",
    label: "Depreciation Entry",
    entryType: "Depreciation Entry" as EntryType,
    narration: "Depreciation entry",
    lines: [
      { ledgerName: "Depreciation A/c", debitAmount: 10000, creditAmount: 0 },
      { ledgerName: "Fixed Asset A/c", debitAmount: 0, creditAmount: 10000 },
    ],
  },
  {
    key: "provision",
    label: "Provision Entry",
    entryType: "Provision Entry" as EntryType,
    narration: "Provision entry",
    lines: [
      { ledgerName: "Audit Fees A/c", debitAmount: 25000, creditAmount: 0 },
      { ledgerName: "Provision A/c", debitAmount: 0, creditAmount: 25000 },
    ],
  },
  {
    key: "prepaid",
    label: "Prepaid Expense Entry",
    entryType: "Prepaid Expense Entry" as EntryType,
    narration: "Prepaid insurance entry",
    lines: [
      { ledgerName: "Prepaid Insurance A/c", debitAmount: 12000, creditAmount: 0 },
      { ledgerName: "Insurance A/c", debitAmount: 0, creditAmount: 12000 },
    ],
  },
  {
    key: "monthly-prepaid",
    label: "Monthly Prepaid Adjustment",
    entryType: "Prepaid Expense Entry" as EntryType,
    narration: "Monthly prepaid insurance adjustment",
    lines: [
      { ledgerName: "Insurance Expense A/c", debitAmount: 1000, creditAmount: 0 },
      { ledgerName: "Prepaid Insurance A/c", debitAmount: 0, creditAmount: 1000 },
    ],
  },
  {
    key: "accrued-income",
    label: "Accrued Income Entry",
    entryType: "Accrued Income Entry" as EntryType,
    narration: "Accrued interest income entry",
    lines: [
      { ledgerName: "Accrued Interest A/c", debitAmount: 5000, creditAmount: 0 },
      { ledgerName: "Interest Income A/c", debitAmount: 0, creditAmount: 5000 },
    ],
  },
  {
    key: "correction",
    label: "Correction Entry",
    entryType: "Correction Entry" as EntryType,
    narration: "Ledger correction entry",
    lines: [
      { ledgerName: "Rent Expense A/c", debitAmount: 10000, creditAmount: 0 },
      { ledgerName: "Repairs A/c", debitAmount: 0, creditAmount: 10000 },
    ],
  },
  {
    key: "transfer",
    label: "Transfer Entry",
    entryType: "Transfer Entry" as EntryType,
    narration: "Branch to head office transfer",
    lines: [
      { ledgerName: "Branch A/c", debitAmount: 50000, creditAmount: 0 },
      { ledgerName: "Head Office A/c", debitAmount: 0, creditAmount: 50000 },
    ],
  },
  {
    key: "gst-adjustment",
    label: "GST Adjustment Entry",
    entryType: "GST Adjustment" as EntryType,
    narration: "GST input, output, and payable adjustment",
    lines: [
      { ledgerName: "Output GST A/c", debitAmount: 18000, creditAmount: 0 },
      { ledgerName: "Input GST A/c", debitAmount: 0, creditAmount: 10000 },
      { ledgerName: "GST Payable A/c", debitAmount: 0, creditAmount: 8000 },
    ],
  },
];

const workflowHints: Record<EntryType, { debit: string; credit: string }> = {
  "Adjustment Entry": { debit: "Adjustment ledger", credit: "Offset ledger" },
  "Depreciation Entry": { debit: "Depreciation ledger", credit: "Fixed asset or accumulated depreciation ledger" },
  "Provision Entry": { debit: "Expense ledger", credit: "Provision or payable ledger" },
  "Prepaid Expense Entry": { debit: "Prepaid asset or expense ledger", credit: "Expense, bank, party, or prepaid ledger" },
  "Accrued Income Entry": { debit: "Accrued income or receivable ledger", credit: "Income ledger" },
  "Accrued Expense Entry": { debit: "Expense ledger", credit: "Accrued expense or payable ledger" },
  "Correction Entry": { debit: "Correct ledger", credit: "Wrong ledger" },
  "Transfer Entry": { debit: "Receiving ledger", credit: "Giving ledger" },
  "GST Adjustment": { debit: "Output GST or GST receivable ledger", credit: "Input GST or GST payable ledger" },
  "TDS Adjustment": { debit: "TDS receivable ledger", credit: "TDS payable or party ledger" },
  "Opening Balance Entry": { debit: "Opening balance debit ledger", credit: "Opening balance credit ledger" },
  "Closing Entry": { debit: "Income or expense close ledger", credit: "Profit & Loss or retained earnings ledger" },
};

const reportConfigs: ReportConfig[] = [
  { key: "journal-register", title: "Journal Register", icon: ClipboardList, headers: ["Voucher Number", "Date", "Entry Type", "Status", "Debit", "Credit", "Difference"] },
  { key: "entry-type-wise", title: "Entry Type-wise Journal Report", icon: Layers, headers: ["Entry Type", "Voucher Count", "Debit", "Credit", "Difference"] },
  { key: "ledger-wise", title: "Ledger-wise Journal Report", icon: BookOpen, headers: ["Ledger", "Ledger Group", "Debit", "Credit", "Net Effect"] },
  { key: "posted-journal", title: "Posted Journal Report", icon: ShieldCheck, headers: ["Voucher Number", "Date", "Posted Date", "Entry Type", "Debit", "Credit"] },
  { key: "pending-approval", title: "Pending Approval Journal Report", icon: UserCheck, headers: ["Voucher Number", "Date", "Entry Type", "Created By", "Approver", "Debit", "Credit"] },
  { key: "reversal", title: "Reversal Journal Report", icon: RotateCcw, headers: ["Reversal Voucher", "Original Voucher", "Date", "Status", "Debit", "Credit"] },
  { key: "monthly", title: "Monthly Journal Report", icon: Calculator, headers: ["Month", "Voucher Count", "Debit", "Credit", "Posted", "Pending Approval"] },
];

const voucherExportColumns: ExportColumn<JournalVoucher>[] = [
  { header: "Journal Voucher Number", value: (row) => row.journalVoucherNumber },
  { header: "Journal Date", value: (row) => row.journalDate },
  { header: "Entry Type", value: (row) => row.entryType },
  { header: "Reference Number", value: (row) => row.referenceNumber },
  { header: "Total Debit", value: (row) => row.totalDebit },
  { header: "Total Credit", value: (row) => row.totalCredit },
  { header: "Difference", value: (row) => row.difference },
  { header: "Status", value: (row) => row.status },
  { header: "Created By", value: (row) => row.createdBy },
  { header: "Approved By", value: (row) => row.approvedBy },
  { header: "Posted Date", value: (row) => row.postedDate },
];

function parseStoredPositiveInt(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function readScope(): Scope {
  return {
    companyId: parseStoredPositiveInt(localStorage.getItem(SELECTED_COMPANY_KEY)),
    entityBookId: parseStoredPositiveInt(localStorage.getItem(SELECTED_BOOK_KEY)),
    companyName: String(localStorage.getItem(SELECTED_COMPANY_NAME_KEY) || "").trim(),
  };
}

function journalStorageKey(companyId: number | null, entityBookId: number | null) {
  return `${STORAGE_PREFIX}:v1:${companyId || "workspace"}:${entityBookId || "all-books"}`;
}

function readStoredJournals(scope = readScope()): JournalVoucher[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(journalStorageKey(scope.companyId, scope.entityBookId)) || "[]");
    return Array.isArray(parsed) ? parsed.map(normalizeStoredVoucher).filter((row): row is JournalVoucher => row !== null) : [];
  } catch {
    return [];
  }
}

function writeStoredJournals(scope: Scope, rows: JournalVoucher[]) {
  localStorage.setItem(journalStorageKey(scope.companyId, scope.entityBookId), JSON.stringify(rows));
}

function normalizeStoredVoucher(row: unknown): JournalVoucher | null {
  if (!row || typeof row !== "object") return null;
  const payload = row as Partial<JournalVoucher>;
  if (!payload.id || !payload.journalVoucherNumber) return null;
  const totalDebit = toAmount(payload.totalDebit);
  const totalCredit = toAmount(payload.totalCredit);
  return {
    id: String(payload.id),
    companyId: payload.companyId ?? null,
    entityBookId: payload.entityBookId ?? null,
    journalVoucherNumber: String(payload.journalVoucherNumber),
    journalDate: payload.journalDate || todayIso(),
    numberingSeries: payload.numberingSeries || "JV-2026",
    entryType: isEntryType(payload.entryType) ? payload.entryType : "Adjustment Entry",
    referenceNumber: payload.referenceNumber || "",
    costCenterBranch: payload.costCenterBranch || "",
    narration: payload.narration || "",
    status: isJournalStatus(payload.status) ? payload.status : "Draft",
    approvalUser: payload.approvalUser || "",
    createdBy: payload.createdBy || "System",
    approvedBy: payload.approvedBy || "",
    createdAt: payload.createdAt || new Date().toISOString(),
    updatedAt: payload.updatedAt || new Date().toISOString(),
    postedDate: payload.postedDate || "",
    submittedAt: payload.submittedAt || "",
    rejectedAt: payload.rejectedAt || "",
    reversalOf: payload.reversalOf,
    reversedBy: payload.reversedBy,
    lines: Array.isArray(payload.lines) ? payload.lines.map(normalizeStoredLine).filter((line): line is JournalLine => line !== null) : [],
    attachments: Array.isArray(payload.attachments) ? payload.attachments.map(normalizeStoredAttachment) : [],
    totalDebit,
    totalCredit,
    difference: roundMoney(payload.difference ?? totalDebit - totalCredit),
  };
}

function normalizeStoredLine(row: unknown, index: number): JournalLine | null {
  if (!row || typeof row !== "object") return null;
  const payload = row as Partial<JournalLine>;
  return {
    id: String(payload.id || createId("line")),
    lineNumber: Number(payload.lineNumber || index + 1),
    ledgerName: payload.ledgerName || "",
    ledgerGroup: payload.ledgerGroup || "",
    debitAmount: toAmount(payload.debitAmount),
    creditAmount: toAmount(payload.creditAmount),
    narration: payload.narration || "",
    costCenterBranch: payload.costCenterBranch || "",
    referenceNumber: payload.referenceNumber || "",
  };
}

function normalizeStoredAttachment(row: unknown): JournalAttachment {
  const payload = (row && typeof row === "object" ? row : {}) as Partial<JournalAttachment>;
  return {
    id: String(payload.id || createId("attachment")),
    attachmentType: payload.attachmentType || "Supporting Document",
    name: payload.name || "Attachment",
    fileType: payload.fileType || "Unknown",
    size: toAmount(payload.size),
    uploadedAt: payload.uploadedAt || new Date().toISOString(),
  };
}

function isEntryType(value: unknown): value is EntryType {
  return typeof value === "string" && entryTypeOptions.includes(value as EntryType);
}

function isJournalStatus(value: unknown): value is JournalStatus {
  return typeof value === "string" && statusOptions.includes(value as JournalStatus);
}

function createId(prefix: string) {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.round(Math.random() * 100000)}`;
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function currentMonthStartIso() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
}

function toAmount(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function roundMoney(value: unknown): number {
  const amount = toAmount(value);
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

function safeCurrency(value: unknown) {
  return formatCurrency(roundMoney(value));
}

function normalizeText(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

function uniqueSorted(values: string[]) {
  return Array.from(new Set(values.map((value) => normalizeText(value)).filter(Boolean))).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

function normalizeCategory(primaryGroup?: string | null, parent?: string | null): LedgerCategory {
  const text = `${primaryGroup || ""} ${parent || ""}`.toLowerCase();
  if (/asset|bank|cash|receivable|deposit|prepaid|fixed/.test(text)) return "Asset";
  if (/liabil|payable|duties|tax|provision|sundry creditors/.test(text)) return "Liability";
  if (/capital|reserve|retained|equity/.test(text)) return "Capital";
  if (/income|sales|revenue|receipt/.test(text)) return "Income";
  if (/expense|purchase|cost|depreciation|salary|rent|repairs/.test(text)) return "Expense";
  if (/gst|tds|tax/.test(text)) return "Tax";
  return "Other";
}

function createEmptyLine(seed?: Partial<JournalLineForm>): JournalLineForm {
  return {
    id: createId("journal-line"),
    ledgerName: "",
    ledgerGroup: "",
    debitAmount: "",
    creditAmount: "",
    narration: "",
    costCenterBranch: "",
    referenceNumber: "",
    ...seed,
  };
}

function createEmptyForm(nextNumber: string, userName = ""): JournalFormState {
  return {
    journalVoucherNumber: nextNumber,
    journalDate: todayIso(),
    numberingSeries: "JV-2026",
    entryType: "Adjustment Entry",
    referenceNumber: "",
    costCenterBranch: "",
    narration: "",
    approvalStatus: "Draft",
    approvalUser: userName,
    attachmentType: "Supporting Document",
    templateKey: "",
    lines: [createEmptyLine(), createEmptyLine()],
    attachments: [],
  };
}

function nextJournalNumber(vouchers: JournalVoucher[], series = "JV-2026") {
  const prefix = series || "JV-2026";
  const next = vouchers
    .map((row) => row.journalVoucherNumber)
    .filter((number) => number.startsWith(prefix))
    .map((number) => Number(number.split("-").pop()))
    .filter((value) => Number.isFinite(value))
    .reduce((max, value) => Math.max(max, value), 0) + 1;
  return `${prefix}-${String(next).padStart(4, "0")}`;
}

function ledgerGroupFor(name: string, ledgers: LedgerMaster[]) {
  return ledgers.find((ledger) => ledger.name === name)?.group || "";
}

function ledgerCategoryFor(name: string, ledgers: LedgerMaster[]) {
  return ledgers.find((ledger) => ledger.name === name)?.category || normalizeCategory(name, name);
}

function calculateJournal(lines: JournalLineForm[]): JournalCalculation {
  const totalDebit = roundMoney(lines.reduce((sum, line) => sum + Math.max(0, toAmount(line.debitAmount)), 0));
  const totalCredit = roundMoney(lines.reduce((sum, line) => sum + Math.max(0, toAmount(line.creditAmount)), 0));
  const debitLineCount = lines.filter((line) => toAmount(line.debitAmount) > 0).length;
  const creditLineCount = lines.filter((line) => toAmount(line.creditAmount) > 0).length;
  const difference = roundMoney(totalDebit - totalCredit);
  return {
    totalDebit,
    totalCredit,
    difference,
    debitLineCount,
    creditLineCount,
    isBalanced: debitLineCount > 0 && creditLineCount > 0 && Math.abs(difference) < 0.01,
  };
}

function materializeLines(lines: JournalLineForm[]): JournalLine[] {
  return lines.map((line, index) => ({
    id: line.id,
    lineNumber: index + 1,
    ledgerName: normalizeText(line.ledgerName),
    ledgerGroup: normalizeText(line.ledgerGroup),
    debitAmount: roundMoney(line.debitAmount),
    creditAmount: roundMoney(line.creditAmount),
    narration: normalizeText(line.narration),
    costCenterBranch: normalizeText(line.costCenterBranch),
    referenceNumber: normalizeText(line.referenceNumber),
  }));
}

function formFromVoucher(row: JournalVoucher): JournalFormState {
  return {
    journalVoucherNumber: row.journalVoucherNumber,
    journalDate: row.journalDate,
    numberingSeries: row.numberingSeries,
    entryType: row.entryType,
    referenceNumber: row.referenceNumber,
    costCenterBranch: row.costCenterBranch,
    narration: row.narration,
    approvalStatus: row.status,
    approvalUser: row.approvalUser,
    attachmentType: row.attachments[0]?.attachmentType || "Supporting Document",
    templateKey: "",
    lines: row.lines.map((line) => createEmptyLine({
      id: line.id,
      ledgerName: line.ledgerName,
      ledgerGroup: line.ledgerGroup,
      debitAmount: line.debitAmount ? String(line.debitAmount) : "",
      creditAmount: line.creditAmount ? String(line.creditAmount) : "",
      narration: line.narration,
      costCenterBranch: line.costCenterBranch,
      referenceNumber: line.referenceNumber,
    })),
    attachments: row.attachments,
  };
}

function voucherFromForm({
  form,
  scope,
  calculation,
  status,
  userName,
  editingVoucher,
}: {
  form: JournalFormState;
  scope: Scope;
  calculation: JournalCalculation;
  status: JournalStatus;
  userName: string;
  editingVoucher?: JournalVoucher | null;
}): JournalVoucher {
  const now = new Date().toISOString();
  const approvedBy = status === "Approved" || status === "Posted" ? userName : status === "Rejected" ? "" : editingVoucher?.approvedBy || "";
  return {
    id: editingVoucher?.id || createId("journal-voucher"),
    companyId: scope.companyId,
    entityBookId: scope.entityBookId,
    journalVoucherNumber: normalizeText(form.journalVoucherNumber),
    journalDate: form.journalDate,
    numberingSeries: form.numberingSeries,
    entryType: form.entryType || "Adjustment Entry",
    referenceNumber: normalizeText(form.referenceNumber),
    costCenterBranch: normalizeText(form.costCenterBranch),
    narration: normalizeText(form.narration),
    status,
    approvalUser: form.approvalUser,
    createdBy: editingVoucher?.createdBy || userName || "System",
    approvedBy,
    createdAt: editingVoucher?.createdAt || now,
    updatedAt: now,
    postedDate: status === "Posted" ? editingVoucher?.postedDate || todayIso() : editingVoucher?.postedDate || "",
    submittedAt: status === "Submitted" ? editingVoucher?.submittedAt || now : editingVoucher?.submittedAt || "",
    rejectedAt: status === "Rejected" ? now : editingVoucher?.rejectedAt || "",
    reversalOf: editingVoucher?.reversalOf,
    reversedBy: editingVoucher?.reversedBy,
    lines: materializeLines(form.lines),
    attachments: form.attachments,
    totalDebit: calculation.totalDebit,
    totalCredit: calculation.totalCredit,
    difference: calculation.difference,
  };
}

function validateJournalForm(form: JournalFormState, calculation: JournalCalculation, vouchers: JournalVoucher[], editingId: string | null, mode: "draft" | "submit" | "approve" | "post"): string[] {
  const errors: string[] = [];
  if (!form.journalVoucherNumber.trim()) errors.push("Journal Voucher Number is mandatory.");
  if (!form.journalDate) errors.push("Journal Date is mandatory.");
  if (!form.entryType) errors.push("Entry Type is mandatory.");
  if (!form.narration.trim()) errors.push("Narration is mandatory.");
  if (form.lines.length < 2) errors.push("At least two journal lines are mandatory.");
  form.lines.forEach((line, index) => {
    const debit = toAmount(line.debitAmount);
    const credit = toAmount(line.creditAmount);
    if (!line.ledgerName.trim()) errors.push(`Line ${index + 1}: Ledger Name is mandatory.`);
    if (debit < 0 || credit < 0) errors.push(`Line ${index + 1}: Debit and Credit amounts cannot be negative.`);
    if (debit > 0 && credit > 0) errors.push(`Line ${index + 1}: Enter either Debit Amount or Credit Amount, not both.`);
    if (debit === 0 && credit === 0) errors.push(`Line ${index + 1}: Debit or Credit amount is mandatory.`);
  });
  if (calculation.debitLineCount === 0) errors.push("At least one debit line is required.");
  if (calculation.creditLineCount === 0) errors.push("At least one credit line is required.");
  if (mode !== "draft" && !calculation.isBalanced) errors.push("Total Debit must equal Total Credit before submitting, approving, or posting.");
  const duplicate = vouchers.some((row) => row.id !== editingId && row.journalVoucherNumber.toLowerCase() === form.journalVoucherNumber.trim().toLowerCase());
  if (duplicate) errors.push("Journal Voucher Number already exists.");
  return errors;
}

function statusBadgeClass(status: JournalStatus) {
  if (status === "Posted" || status === "Approved") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (status === "Submitted") return "border-sky-200 bg-sky-50 text-sky-700";
  if (status === "Rejected" || status === "Cancelled") return "border-rose-200 bg-rose-50 text-rose-700";
  return "border-slate-200 bg-slate-50 text-slate-600";
}

function reportImpact(ledgerName: string, category: LedgerCategory, debit: number, credit: number) {
  if (category === "Expense") {
    if (debit > 0) return "Profit & Loss expense increases";
    if (credit > 0) return "Profit & Loss expense reduces";
  }
  if (category === "Income") {
    if (credit > 0) return "Profit & Loss income increases";
    if (debit > 0) return "Profit & Loss income reduces";
  }
  if (category === "Asset") {
    if (debit > 0) return "Balance Sheet asset increases";
    if (credit > 0) return "Balance Sheet asset reduces";
  }
  if (category === "Liability") {
    if (credit > 0) return "Balance Sheet liability increases";
    if (debit > 0) return "Balance Sheet liability reduces";
  }
  if (category === "Capital") {
    if (credit > 0) return "Balance Sheet capital increases";
    if (debit > 0) return "Balance Sheet capital reduces";
  }
  if (category === "Tax") return `${ledgerName || "Tax ledger"} tax balance updates`;
  return `${ledgerName || "Ledger"} balance updates`;
}

function ledgerEffect(category: LedgerCategory, debit: number, credit: number) {
  if (debit > 0) {
    return category === "Liability" || category === "Capital" || category === "Income" ? "Balance decreases" : "Balance increases";
  }
  if (credit > 0) {
    return category === "Liability" || category === "Capital" || category === "Income" ? "Balance increases" : "Balance decreases";
  }
  return "No amount";
}

function filterVouchers(
  rows: JournalVoucher[],
  filters: {
    search: string;
    entryType: string;
    status: string;
    dateFrom: string;
    dateTo: string;
    createdBy: string;
    ledger: string;
  },
) {
  const query = filters.search.trim().toLowerCase();
  return rows.filter((row) => {
    if (query) {
      const haystack = [
        row.journalVoucherNumber,
        row.entryType,
        row.referenceNumber,
        row.status,
        row.createdBy,
        row.approvedBy,
        row.narration,
        ...row.lines.map((line) => line.ledgerName),
      ].join(" ").toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    if (filters.entryType && row.entryType !== filters.entryType) return false;
    if (filters.status && row.status !== filters.status) return false;
    if (filters.createdBy && row.createdBy !== filters.createdBy) return false;
    if (filters.ledger && !row.lines.some((line) => line.ledgerName === filters.ledger)) return false;
    if (filters.dateFrom && row.journalDate < filters.dateFrom) return false;
    if (filters.dateTo && row.journalDate > filters.dateTo) return false;
    return true;
  });
}

function buildReportPreview(config: ReportConfig, vouchers: JournalVoucher[], filters: { entryType: string; ledger: string; status: string; createdBy: string; dateFrom: string; dateTo: string }): ReportPreview {
  const filtered = filterVouchers(vouchers, { search: "", ...filters });
  if (config.key === "entry-type-wise") {
    const groups = new Map<string, { count: number; debit: number; credit: number }>();
    filtered.forEach((voucher) => {
      const current = groups.get(voucher.entryType) || { count: 0, debit: 0, credit: 0 };
      current.count += 1;
      current.debit += voucher.totalDebit;
      current.credit += voucher.totalCredit;
      groups.set(voucher.entryType, current);
    });
    return {
      title: config.title,
      headers: config.headers,
      rows: Array.from(groups.entries()).map(([entryType, row]) => ({
        id: entryType,
        values: [entryType, formatNumber(row.count), safeCurrency(row.debit), safeCurrency(row.credit), safeCurrency(row.debit - row.credit)],
      })),
    };
  }
  if (config.key === "ledger-wise") {
    const groups = new Map<string, { group: string; debit: number; credit: number }>();
    filtered.forEach((voucher) => {
      voucher.lines.forEach((line) => {
        if (filters.ledger && line.ledgerName !== filters.ledger) return;
        const current = groups.get(line.ledgerName) || { group: line.ledgerGroup, debit: 0, credit: 0 };
        current.group = current.group || line.ledgerGroup;
        current.debit += line.debitAmount;
        current.credit += line.creditAmount;
        groups.set(line.ledgerName, current);
      });
    });
    return {
      title: config.title,
      headers: config.headers,
      rows: Array.from(groups.entries()).map(([ledger, row]) => ({
        id: ledger,
        values: [ledger, row.group || "-", safeCurrency(row.debit), safeCurrency(row.credit), safeCurrency(row.debit - row.credit)],
      })),
    };
  }
  if (config.key === "monthly") {
    const groups = new Map<string, { count: number; debit: number; credit: number; posted: number; pending: number }>();
    filtered.forEach((voucher) => {
      const month = voucher.journalDate.slice(0, 7);
      const current = groups.get(month) || { count: 0, debit: 0, credit: 0, posted: 0, pending: 0 };
      current.count += 1;
      current.debit += voucher.totalDebit;
      current.credit += voucher.totalCredit;
      if (voucher.status === "Posted") current.posted += 1;
      if (voucher.status === "Submitted") current.pending += 1;
      groups.set(month, current);
    });
    return {
      title: config.title,
      headers: config.headers,
      rows: Array.from(groups.entries()).map(([month, row]) => ({
        id: month,
        values: [month, formatNumber(row.count), safeCurrency(row.debit), safeCurrency(row.credit), formatNumber(row.posted), formatNumber(row.pending)],
      })),
    };
  }
  let rows = filtered;
  if (config.key === "posted-journal") rows = filtered.filter((row) => row.status === "Posted");
  if (config.key === "pending-approval") rows = filtered.filter((row) => row.status === "Submitted");
  if (config.key === "reversal") rows = filtered.filter((row) => row.reversalOf || row.reversedBy);
  return {
    title: config.title,
    headers: config.headers,
    rows: rows.map((row) => {
      if (config.key === "posted-journal") {
        return { id: row.id, values: [row.journalVoucherNumber, formatDate(row.journalDate), row.postedDate ? formatDate(row.postedDate) : "-", row.entryType, safeCurrency(row.totalDebit), safeCurrency(row.totalCredit)] };
      }
      if (config.key === "pending-approval") {
        return { id: row.id, values: [row.journalVoucherNumber, formatDate(row.journalDate), row.entryType, row.createdBy, row.approvalUser || "-", safeCurrency(row.totalDebit), safeCurrency(row.totalCredit)] };
      }
      if (config.key === "reversal") {
        return { id: row.id, values: [row.reversalOf ? row.journalVoucherNumber : row.reversedBy || "-", row.reversalOf || row.journalVoucherNumber, formatDate(row.journalDate), row.status, safeCurrency(row.totalDebit), safeCurrency(row.totalCredit)] };
      }
      return { id: row.id, values: [row.journalVoucherNumber, formatDate(row.journalDate), row.entryType, row.status, safeCurrency(row.totalDebit), safeCurrency(row.totalCredit), safeCurrency(row.difference)] };
    }),
  };
}

function printTable(title: string, subtitle: string, headers: string[], rows: string[][]) {
  const win = window.open("", "_blank", "noopener,noreferrer");
  if (!win) return false;
  const safe = (value: unknown) =>
    String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  win.document.write(`<!doctype html>
    <html>
      <head>
        <title>${safe(title)}</title>
        <style>
          body { font-family: Inter, Arial, sans-serif; color: #0f172a; padding: 24px; }
          h1 { font-size: 20px; margin: 0; }
          p { color: #64748b; margin: 4px 0 18px; font-size: 12px; }
          table { width: 100%; border-collapse: collapse; font-size: 11px; }
          th { background: #f8fafc; color: #475569; text-align: left; text-transform: uppercase; font-size: 10px; }
          th, td { border: 1px solid #e2e8f0; padding: 8px; }
        </style>
      </head>
      <body>
        <h1>${safe(title)}</h1>
        <p>${safe(subtitle)}</p>
        <table>
          <thead><tr>${headers.map((header) => `<th>${safe(header)}</th>`).join("")}</tr></thead>
          <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${safe(cell)}</td>`).join("")}</tr>`).join("")}</tbody>
        </table>
      </body>
    </html>`);
  win.document.close();
  win.focus();
  return true;
}

function downloadAttachment(attachment: JournalAttachment) {
  if (!attachment.file) return false;
  const url = URL.createObjectURL(attachment.file);
  const link = document.createElement("a");
  link.href = url;
  link.download = attachment.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return true;
}

function viewAttachment(attachment: JournalAttachment) {
  if (!attachment.file) return false;
  const url = URL.createObjectURL(attachment.file);
  window.open(url, "_blank", "noopener,noreferrer");
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

function normalizeApiLedger(row: ApiLedgerRow, index: number): LedgerMaster | null {
  const name = normalizeText(String(row.name || ""));
  if (!name) return null;
  const group = normalizeText(String(row.parent || row.primary_group || "Ledger"));
  return {
    id: String(row.id || `api-ledger-${index}`),
    name,
    group,
    category: normalizeCategory(row.primary_group, row.parent),
    closingBalance: toAmount(row.closing_balance),
  };
}

function masterSelectOptions(values: string[]) {
  return values.map((value) => ({ value, label: value }));
}

export default function BooksJournalsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const currentUserName = user?.full_name || user?.username || "System";
  const [scope, setScope] = useState<Scope>(readScope);
  const [vouchers, setVouchers] = useState<JournalVoucher[]>(() => readStoredJournals());
  const [masterData, setMasterData] = useState<MasterData>(() => ({ ...fallbackMasterData, users: uniqueSorted([currentUserName, ...fallbackMasterData.users]) }));
  const [masterLoading, setMasterLoading] = useState(false);
  const [activeDialog, setActiveDialog] = useState<"voucher" | "view" | "attachments" | null>(null);
  const [form, setForm] = useState<JournalFormState>(() => createEmptyForm(nextJournalNumber(readStoredJournals()), currentUserName));
  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null);
  const [selectedVoucherId, setSelectedVoucherId] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [busyAction, setBusyAction] = useState<string>("");
  const [registerFilters, setRegisterFilters] = useState({
    search: "",
    entryType: "",
    status: "",
    dateFrom: "",
    dateTo: "",
    createdBy: "",
    ledger: "",
  });
  const [reportFilters, setReportFilters] = useState({
    entryType: "",
    ledger: "",
    status: "",
    createdBy: "",
    dateFrom: "",
    dateTo: "",
  });
  const [selectedReportKey, setSelectedReportKey] = useState<ReportKey>("journal-register");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  const costCenterBranchOptions = useMemo(
    () => uniqueSorted([...masterData.costCenters.map((value) => `Cost Center - ${value}`), ...masterData.branches.map((value) => `Branch - ${value}`)]),
    [masterData.branches, masterData.costCenters],
  );
  const ledgerOptions = useMemo(() => masterData.ledgers.map((ledger) => ({ value: ledger.name, label: ledger.name })), [masterData.ledgers]);
  const createdByOptions = useMemo(() => uniqueSorted([...masterData.users, ...vouchers.map((row) => row.createdBy), ...vouchers.map((row) => row.approvedBy)]), [masterData.users, vouchers]);
  const calculation = useMemo(() => calculateJournal(form.lines), [form.lines]);
  const selectedVoucher = useMemo(() => vouchers.find((row) => row.id === selectedVoucherId) || null, [selectedVoucherId, vouchers]);
  const filteredVouchers = useMemo(() => filterVouchers(vouchers, registerFilters), [registerFilters, vouchers]);
  const pageCount = Math.max(1, Math.ceil(filteredVouchers.length / pageSize));
  const pagedVouchers = useMemo(() => filteredVouchers.slice((currentPage - 1) * pageSize, currentPage * pageSize), [currentPage, filteredVouchers]);
  const selectedReport = useMemo(() => reportConfigs.find((report) => report.key === selectedReportKey) || reportConfigs[0], [selectedReportKey]);
  const reportPreview = useMemo(() => buildReportPreview(selectedReport, vouchers, reportFilters), [reportFilters, selectedReport, vouchers]);
  const selectedWorkflowHint = form.entryType ? workflowHints[form.entryType] : null;

  const summary = useMemo(() => {
    const currentMonthStart = currentMonthStartIso();
    const totalDebit = roundMoney(vouchers.reduce((sum, row) => sum + row.totalDebit, 0));
    const totalCredit = roundMoney(vouchers.reduce((sum, row) => sum + row.totalCredit, 0));
    return {
      totalVouchers: vouchers.length,
      draft: vouchers.filter((row) => row.status === "Draft").length,
      approved: vouchers.filter((row) => row.status === "Approved").length,
      posted: vouchers.filter((row) => row.status === "Posted").length,
      rejected: vouchers.filter((row) => row.status === "Rejected").length,
      totalDebit,
      totalCredit,
      difference: roundMoney(totalDebit - totalCredit),
      pendingApproval: vouchers.filter((row) => row.status === "Submitted").length,
      currentMonth: vouchers.filter((row) => row.journalDate >= currentMonthStart).length,
    };
  }, [vouchers]);

  const loadMasterData = useCallback(async () => {
    const currentScope = readScope();
    setMasterLoading(true);
    const nextData: MasterData = {
      ...fallbackMasterData,
      users: uniqueSorted([currentUserName, ...fallbackMasterData.users]),
      entities: uniqueSorted([currentScope.companyName || "Primary Entity", ...fallbackMasterData.entities]),
    };
    try {
      if (currentScope.companyId) {
        const [ledgerResponse, branchResponse, costCentreResponse] = await Promise.allSettled([
          api.get<ApiLedgerResponse>("/reports/ledgers", { params: { company_id: currentScope.companyId, page: 1, page_size: 5000 } }),
          api.get<ApiBranchRow[]>(`/companies/${currentScope.companyId}/branches`),
          api.get<{ items?: ApiCostCentreRow[] }>("/cost-centres/summary", { params: { company_id: currentScope.companyId } }),
        ]);
        if (ledgerResponse.status === "fulfilled") {
          const apiLedgers = (ledgerResponse.value.data?.items || []).map(normalizeApiLedger).filter((ledger): ledger is LedgerMaster => ledger !== null);
          nextData.ledgers = apiLedgers.length ? uniqueLedgerMasters([...apiLedgers, ...fallbackLedgers]) : fallbackLedgers;
        }
        if (branchResponse.status === "fulfilled") {
          const branches = branchResponse.value.data
            .filter((row) => row.is_active !== false)
            .map((row) => normalizeText(String(row.branch_name || row.display_name || row.name || "")))
            .filter(Boolean);
          nextData.branches = branches.length ? uniqueSorted(branches) : nextData.branches;
        }
        if (costCentreResponse.status === "fulfilled") {
          const costCenters = (costCentreResponse.value.data?.items || [])
            .map((row) => normalizeText(String(row.cost_centre_name || row.cost_center_name || row.costcentre_name || row.name || "")))
            .filter(Boolean);
          nextData.costCenters = costCenters.length ? uniqueSorted(costCenters) : nextData.costCenters;
        }
      }
    } catch {
      // Keep placeholder masters when backend masters are unavailable.
    } finally {
      setMasterData(nextData);
      setMasterLoading(false);
    }
  }, [currentUserName]);

  useEffect(() => {
    writeStoredJournals(scope, vouchers);
  }, [scope, vouchers]);

  useEffect(() => {
    const reload = () => {
      const nextScope = readScope();
      const rows = readStoredJournals(nextScope);
      setScope(nextScope);
      setVouchers(rows);
      setForm(createEmptyForm(nextJournalNumber(rows), currentUserName));
      setEditingVoucherId(null);
      setSelectedVoucherId(null);
      setActiveDialog(null);
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, reload);
    window.addEventListener(SELECTED_BOOK_EVENT, reload);
    window.addEventListener("storage", reload);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, reload);
      window.removeEventListener(SELECTED_BOOK_EVENT, reload);
      window.removeEventListener("storage", reload);
    };
  }, [currentUserName]);

  useEffect(() => {
    void loadMasterData();
  }, [loadMasterData, scope.companyId, scope.entityBookId]);

  useEffect(() => {
    setCurrentPage(1);
  }, [registerFilters]);

  function uniqueLedgerMasters(ledgers: LedgerMaster[]) {
    const byName = new Map<string, LedgerMaster>();
    ledgers.forEach((ledger) => {
      const key = ledger.name.toLowerCase();
      if (!byName.has(key)) byName.set(key, ledger);
    });
    return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }

  function openMaster(kind: "ledger" | "cost-center" | "branch" | "entity" | "entry-type" | "numbering" | "approval" | "attachment" | "user" | "template" | "status") {
    const pathByKind: Record<typeof kind, string> = {
      ledger: "/module/books/masters/ledger",
      "cost-center": "/module/connectors/masters/cost-centres",
      branch: "/module/connectors/companies",
      entity: "/module/connectors/companies",
      "entry-type": "/module/books/masters/journal",
      numbering: "/module/books/masters/voucher-series",
      approval: "/module/books/masters/journal",
      attachment: "/module/books/masters/journal",
      user: "/module/admin/license-access",
      template: "/module/books/masters/journal",
      status: "/module/books/masters/journal",
    };
    navigate(pathByKind[kind]);
  }

  function updateForm<K extends keyof JournalFormState>(key: K, value: JournalFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function updateLine(lineId: string, patch: Partial<JournalLineForm>) {
    setForm((current) => ({
      ...current,
      lines: current.lines.map((line) => (line.id === lineId ? { ...line, ...patch } : line)),
    }));
  }

  function applyLedger(lineId: string, ledgerName: string) {
    updateLine(lineId, { ledgerName, ledgerGroup: ledgerGroupFor(ledgerName, masterData.ledgers) });
  }

  function applyAmount(lineId: string, key: "debitAmount" | "creditAmount", value: string) {
    const cleaned = value.replace(/[^\d.]/g, "");
    if (key === "debitAmount") {
      updateLine(lineId, cleaned ? { debitAmount: cleaned, creditAmount: "" } : { debitAmount: "" });
      return;
    }
    updateLine(lineId, cleaned ? { creditAmount: cleaned, debitAmount: "" } : { creditAmount: "" });
  }

  function addLine(seed?: Partial<JournalLineForm>) {
    setForm((current) => ({ ...current, lines: [...current.lines, createEmptyLine(seed)] }));
  }

  function clearLine(lineId: string) {
    setForm((current) => ({ ...current, lines: current.lines.map((line) => (line.id === lineId ? createEmptyLine({ id: line.id }) : line)) }));
  }

  function removeLine(lineId: string) {
    setForm((current) => ({ ...current, lines: current.lines.length <= 2 ? current.lines : current.lines.filter((line) => line.id !== lineId) }));
  }

  function applyNumberingSeries(series: string) {
    setForm((current) => ({ ...current, numberingSeries: series, journalVoucherNumber: nextJournalNumber(vouchers, series) }));
  }

  function applyTemplate(templateKey: string) {
    const template = journalTemplates.find((item) => item.key === templateKey);
    if (!template) {
      updateForm("templateKey", templateKey);
      return;
    }
    setForm((current) => ({
      ...current,
      templateKey,
      entryType: template.entryType,
      narration: current.narration || template.narration,
      lines: template.lines.map((line) =>
        createEmptyLine({
          ledgerName: line.ledgerName,
          ledgerGroup: ledgerGroupFor(line.ledgerName, masterData.ledgers),
          debitAmount: line.debitAmount ? String(line.debitAmount) : "",
          creditAmount: line.creditAmount ? String(line.creditAmount) : "",
          narration: template.narration,
          costCenterBranch: current.costCenterBranch,
          referenceNumber: current.referenceNumber,
        }),
      ),
    }));
  }

  function attachFiles(files: FileList | null) {
    if (!files?.length) return;
    const attachments = Array.from(files).map((file) => ({
      id: createId("journal-attachment"),
      attachmentType: form.attachmentType || "Supporting Document",
      name: file.name,
      fileType: file.type || file.name.split(".").pop()?.toUpperCase() || "Unknown",
      size: file.size,
      uploadedAt: new Date().toISOString(),
      file,
    }));
    setForm((current) => ({ ...current, attachments: [...current.attachments, ...attachments] }));
  }

  function removeAttachment(id: string) {
    setForm((current) => ({ ...current, attachments: current.attachments.filter((attachment) => attachment.id !== id) }));
  }

  function runBusy(actionKey: string, action: () => void) {
    setBusyAction(actionKey);
    window.setTimeout(() => {
      action();
      setBusyAction("");
    }, 180);
  }

  function saveCurrentForm(status: JournalStatus, mode: "draft" | "submit" | "approve" | "post") {
    const editingVoucher = vouchers.find((row) => row.id === editingVoucherId) || null;
    if (editingVoucher?.status === "Posted" && mode !== "post") {
      toast.error("Posted voucher cannot be edited directly.");
      return;
    }
    const errors = validateJournalForm(form, calculation, vouchers, editingVoucherId, mode);
    if (errors.length) {
      setFormErrors(errors);
      toast.error(errors[0]);
      return;
    }
    runBusy(status, () => {
      const nextVoucher = voucherFromForm({ form, scope, calculation, status, userName: currentUserName, editingVoucher });
      setVouchers((current) => (editingVoucherId ? current.map((row) => (row.id === editingVoucherId ? nextVoucher : row)) : [nextVoucher, ...current]));
      setSelectedVoucherId(nextVoucher.id);
      setEditingVoucherId(null);
      setFormErrors([]);
      setActiveDialog(null);
      toast.success(status === "Draft" ? "Journal saved as draft." : status === "Submitted" ? "Journal submitted for approval." : status === "Approved" ? "Journal approved." : "Journal posted.");
    });
  }

  function openCreateJournal(seed?: Partial<JournalFormState>) {
    setEditingVoucherId(null);
    setSelectedVoucherId(null);
    setFormErrors([]);
    setForm({ ...createEmptyForm(nextJournalNumber(vouchers), currentUserName), ...seed });
    setActiveDialog("voucher");
  }

  function openEditJournal(row: JournalVoucher) {
    if (row.status === "Posted") {
      toast.warning("Posted voucher cannot be edited directly. Create a reversal or correction journal.");
      return;
    }
    setEditingVoucherId(row.id);
    setSelectedVoucherId(row.id);
    setFormErrors([]);
    setForm(formFromVoucher(row));
    setActiveDialog("voucher");
  }

  function openViewJournal(row?: JournalVoucher) {
    const target = row || selectedVoucher || vouchers[0];
    if (!target) {
      toast.info("No journal voucher is available to view.");
      return;
    }
    setSelectedVoucherId(target.id);
    setActiveDialog("view");
  }

  function deleteJournal(row: JournalVoucher) {
    if (row.status === "Posted") {
      toast.error("Posted voucher cannot be deleted.");
      return;
    }
    setVouchers((current) => current.filter((item) => item.id !== row.id));
    setSelectedVoucherId((current) => (current === row.id ? null : current));
    toast.success("Journal voucher deleted.");
  }

  function transitionJournal(row: JournalVoucher, nextStatus: JournalStatus) {
    if (nextStatus !== "Rejected" && nextStatus !== "Cancelled" && Math.abs(row.difference) >= 0.01) {
      toast.error("Unbalanced journal cannot be submitted, approved, or posted.");
      return;
    }
    if (nextStatus === "Posted" && row.status !== "Approved" && row.status !== "Draft") {
      toast.error("Only Approved or Draft journals can be posted.");
      return;
    }
    runBusy(`${row.id}-${nextStatus}`, () => {
      setVouchers((current) =>
        current.map((item) => {
          if (item.id !== row.id) return item;
          return {
            ...item,
            status: nextStatus,
            approvedBy: nextStatus === "Approved" || nextStatus === "Posted" ? currentUserName : nextStatus === "Rejected" ? "" : item.approvedBy,
            postedDate: nextStatus === "Posted" ? todayIso() : item.postedDate,
            submittedAt: nextStatus === "Submitted" ? new Date().toISOString() : item.submittedAt,
            rejectedAt: nextStatus === "Rejected" ? new Date().toISOString() : item.rejectedAt,
            updatedAt: new Date().toISOString(),
          };
        }),
      );
      toast.success(`Journal ${nextStatus.toLowerCase()}.`);
    });
  }

  function reverseJournal(row: JournalVoucher) {
    if (row.status !== "Posted") {
      toast.error("Only posted journals can be reversed.");
      return;
    }
    const reversalNumber = nextJournalNumber(vouchers, row.numberingSeries || "JV-2026");
    const reversalLines = row.lines.map((line) =>
      createEmptyLine({
        ledgerName: line.ledgerName,
        ledgerGroup: line.ledgerGroup,
        debitAmount: line.creditAmount ? String(line.creditAmount) : "",
        creditAmount: line.debitAmount ? String(line.debitAmount) : "",
        narration: `Reversal of ${row.journalVoucherNumber}`,
        costCenterBranch: line.costCenterBranch,
        referenceNumber: row.journalVoucherNumber,
      }),
    );
    const reversalForm: JournalFormState = {
      ...createEmptyForm(reversalNumber, currentUserName),
      numberingSeries: row.numberingSeries,
      entryType: "Correction Entry",
      referenceNumber: row.journalVoucherNumber,
      costCenterBranch: row.costCenterBranch,
      narration: `Reversal of journal voucher ${row.journalVoucherNumber}`,
      lines: reversalLines,
      attachmentType: "Supporting Document",
    };
    const reversalCalculation = calculateJournal(reversalLines);
    const reversalVoucher = {
      ...voucherFromForm({ form: reversalForm, scope, calculation: reversalCalculation, status: "Draft", userName: currentUserName }),
      reversalOf: row.journalVoucherNumber,
    };
    setVouchers((current) => [reversalVoucher, ...current.map((item) => (item.id === row.id ? { ...item, reversedBy: reversalVoucher.journalVoucherNumber } : item))]);
    toast.success("Reversal journal created as draft.");
  }

  function printVoucher(row: JournalVoucher) {
    const rows = [
      ["Journal Voucher Number", row.journalVoucherNumber],
      ["Journal Date", formatDate(row.journalDate)],
      ["Entry Type", row.entryType],
      ["Reference Number", row.referenceNumber || "-"],
      ["Status", row.status],
      ["Narration", row.narration],
      ["Total Debit", safeCurrency(row.totalDebit)],
      ["Total Credit", safeCurrency(row.totalCredit)],
      ["Difference", safeCurrency(row.difference)],
      ...row.lines.map((line) => [`Line ${line.lineNumber}`, `${line.ledgerName} | Dr ${safeCurrency(line.debitAmount)} | Cr ${safeCurrency(line.creditAmount)}`]),
    ];
    if (printTable(`Journal Voucher ${row.journalVoucherNumber}`, "Journal voucher print preview", ["Field", "Value"], rows)) {
      toast.success("Journal voucher opened for printing.");
    } else {
      toast.error("Unable to open print preview. Please allow pop-ups and try again.");
    }
  }

  function exportRegister(rows = filteredVouchers) {
    exportExcel("journal-register", voucherExportColumns, rows);
    toast.success(rows.length ? "Journal register exported." : "Journal register template exported.");
  }

  function exportVoucher(row: JournalVoucher) {
    exportCsv(`${row.journalVoucherNumber}.csv`, voucherExportColumns, [row]);
    toast.success("Journal voucher exported.");
  }

  function exportReport(kind: "excel" | "pdf" | "print") {
    if (kind === "excel") {
      exportExcel(reportPreview.title, reportPreview.headers.map((header, index) => ({ header, value: (row: ReportRow) => row.values[index] || "" })), reportPreview.rows);
      toast.success(`${reportPreview.title} exported.`);
      return;
    }
    const ok = printTable(reportPreview.title, kind === "pdf" ? "PDF export preview" : "Print preview", reportPreview.headers, reportPreview.rows.map((row) => row.values));
    if (ok) toast.success(`${reportPreview.title} opened.`);
    else toast.error("Unable to open report preview. Please allow pop-ups and try again.");
  }

  const summaryCards = [
    { label: "Total Journal Vouchers", value: formatNumber(summary.totalVouchers), icon: ClipboardList },
    { label: "Draft Journals", value: formatNumber(summary.draft), icon: Edit3 },
    { label: "Approved Journals", value: formatNumber(summary.approved), icon: BadgeCheck },
    { label: "Posted Journals", value: formatNumber(summary.posted), icon: ShieldCheck },
    { label: "Rejected Journals", value: formatNumber(summary.rejected), icon: Ban },
    { label: "Total Debit", value: safeCurrency(summary.totalDebit), icon: IndianRupee },
    { label: "Total Credit", value: safeCurrency(summary.totalCredit), icon: IndianRupee },
    { label: "Difference", value: safeCurrency(summary.difference), icon: Calculator },
    { label: "Pending Approval", value: formatNumber(summary.pendingApproval), icon: UserCheck },
    { label: "Current Month Journals", value: formatNumber(summary.currentMonth), icon: ListChecks },
  ];

  const registerColumns: TableColumn<JournalVoucher>[] = [
    { key: "number", header: "Journal Voucher Number", render: (row) => <span className="font-semibold text-slate-900">{row.journalVoucherNumber}</span> },
    { key: "date", header: "Journal Date", render: (row) => formatDate(row.journalDate) },
    { key: "type", header: "Entry Type", render: (row) => row.entryType },
    { key: "reference", header: "Reference Number", render: (row) => row.referenceNumber || "-" },
    { key: "debit", header: "Total Debit", className: "text-right", render: (row) => safeCurrency(row.totalDebit) },
    { key: "credit", header: "Total Credit", className: "text-right", render: (row) => safeCurrency(row.totalCredit) },
    { key: "difference", header: "Difference", className: "text-right", render: (row) => safeCurrency(row.difference) },
    { key: "status", header: "Status", render: (row) => <StatusPill status={row.status} /> },
    { key: "created", header: "Created By", render: (row) => row.createdBy },
    { key: "approved", header: "Approved By", render: (row) => row.approvedBy || "-" },
    { key: "posted", header: "Posted Date", render: (row) => (row.postedDate ? formatDate(row.postedDate) : "-") },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <div className="flex flex-wrap items-center gap-1">
          <IconButton icon={Eye} label="View" onClick={() => openViewJournal(row)} />
          <IconButton icon={Edit3} label="Edit" onClick={() => openEditJournal(row)} disabled={row.status === "Posted"} />
          <IconButton icon={Trash2} label="Delete" onClick={() => deleteJournal(row)} disabled={row.status === "Posted"} />
          <IconButton icon={Send} label="Submit" onClick={() => transitionJournal(row, "Submitted")} disabled={row.status !== "Draft"} />
          <IconButton icon={BadgeCheck} label="Approve" onClick={() => transitionJournal(row, "Approved")} disabled={row.status !== "Submitted"} />
          <IconButton icon={Ban} label="Reject" onClick={() => transitionJournal(row, "Rejected")} disabled={row.status !== "Submitted"} />
          <IconButton icon={ShieldCheck} label="Post" onClick={() => transitionJournal(row, "Posted")} disabled={!["Draft", "Approved"].includes(row.status)} />
          <IconButton icon={RotateCcw} label="Reverse" onClick={() => reverseJournal(row)} disabled={row.status !== "Posted"} />
          <IconButton icon={Printer} label="Print Voucher" onClick={() => printVoucher(row)} />
          <IconButton icon={Download} label="Export" onClick={() => exportVoucher(row)} />
          <IconButton icon={Paperclip} label="View Attachments" onClick={() => { setSelectedVoucherId(row.id); setActiveDialog("attachments"); }} />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4 p-4 md:p-6">
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader
          title="Journals"
          subtitle={`Manual accounting entries${scope.companyName ? ` for ${scope.companyName}` : ""}`}
          icon={BookOpen}
          actions={
            <>
              <ActionButton icon={RefreshCw} label={masterLoading ? "Loading Masters" : "Refresh Masters"} onClick={() => void loadMasterData()} disabled={masterLoading} />
              <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={() => exportRegister()} />
              <ActionButton
                icon={FileDown}
                label="Export PDF"
                onClick={() => {
                  if (printTable("Journal Register", "Journal register export preview", voucherExportColumns.map((column) => column.header), filteredVouchers.map((row) => voucherExportColumns.map((column) => String(column.value(row) ?? ""))))) {
                    toast.success("Journal Register opened for PDF export.");
                  } else {
                    toast.error("Unable to open PDF export preview. Please allow pop-ups and try again.");
                  }
                }}
              />
              <ActionButton icon={Plus} label="Create Journal Voucher" variant="primary" onClick={() => openCreateJournal()} />
            </>
          }
        />
        <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
          {summaryCards.map((card) => (
            <SummaryCard key={card.label} label={card.label} value={card.value} icon={card.icon} />
          ))}
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader title="Journal Register" subtitle="Voucher list, approval workflow, posting, reversal, print, and export." icon={Table2} />
        <div className="grid gap-3 border-b border-slate-100 p-4 md:grid-cols-2 xl:grid-cols-6">
          <SearchField value={registerFilters.search} onChange={(value) => setRegisterFilters((current) => ({ ...current, search: value }))} />
          <MasterSelectField label="Entry Type" value={registerFilters.entryType} onChange={(value) => setRegisterFilters((current) => ({ ...current, entryType: value }))} options={masterSelectOptions(masterData.entryTypes)} onOpenMaster={() => openMaster("entry-type")} includeAny />
          <MasterSelectField label="Status" value={registerFilters.status} onChange={(value) => setRegisterFilters((current) => ({ ...current, status: value }))} options={masterSelectOptions(statusOptions)} onOpenMaster={() => openMaster("status")} includeAny />
          <DateField label="From" value={registerFilters.dateFrom} onChange={(value) => setRegisterFilters((current) => ({ ...current, dateFrom: value }))} />
          <DateField label="To" value={registerFilters.dateTo} onChange={(value) => setRegisterFilters((current) => ({ ...current, dateTo: value }))} />
          <MasterSelectField label="Created By" value={registerFilters.createdBy} onChange={(value) => setRegisterFilters((current) => ({ ...current, createdBy: value }))} options={masterSelectOptions(createdByOptions)} onOpenMaster={() => openMaster("user")} includeAny />
        </div>
        <DataTable title="Journal Register" rows={pagedVouchers} columns={registerColumns} emptyMessage="No journal vouchers found." />
        <Pagination currentPage={currentPage} pageCount={pageCount} rowCount={filteredVouchers.length} onPageChange={setCurrentPage} />
      </section>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(360px,0.85fr)]">
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <SectionHeader title="Ledger Impact Preview" subtitle="Debit and credit effects by ledger, report, and balance category." icon={Calculator} />
          <LedgerImpactPreview lines={form.lines} ledgers={masterData.ledgers} />
        </section>
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <SectionHeader title="Profit & Loss and Balance Sheet Impact" subtitle="Preview updates from the current voucher lines before posting." icon={ListChecks} />
          <FinancialImpactPreview lines={form.lines} ledgers={masterData.ledgers} />
        </section>
      </div>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <SectionHeader
          title="Journal Reports"
          subtitle="Register, entry type, ledger, posted, approval, reversal, and monthly views."
          icon={FileText}
          actions={
            <>
              <ActionButton icon={FileSpreadsheet} label="Export Excel" onClick={() => exportReport("excel")} />
              <ActionButton icon={FileDown} label="Export PDF" onClick={() => exportReport("pdf")} />
              <ActionButton icon={Printer} label="Print" onClick={() => exportReport("print")} />
            </>
          }
        />
        <div className="grid gap-3 border-b border-slate-100 p-4 md:grid-cols-2 xl:grid-cols-6">
          <MasterSelectField label="Entry Type" value={reportFilters.entryType} onChange={(value) => setReportFilters((current) => ({ ...current, entryType: value }))} options={masterSelectOptions(masterData.entryTypes)} onOpenMaster={() => openMaster("entry-type")} includeAny />
          <MasterSelectField label="Ledger" value={reportFilters.ledger} onChange={(value) => setReportFilters((current) => ({ ...current, ledger: value }))} options={ledgerOptions} onOpenMaster={() => openMaster("ledger")} includeAny />
          <MasterSelectField label="Status" value={reportFilters.status} onChange={(value) => setReportFilters((current) => ({ ...current, status: value }))} options={masterSelectOptions(statusOptions)} onOpenMaster={() => openMaster("status")} includeAny />
          <MasterSelectField label="Created By" value={reportFilters.createdBy} onChange={(value) => setReportFilters((current) => ({ ...current, createdBy: value }))} options={masterSelectOptions(createdByOptions)} onOpenMaster={() => openMaster("user")} includeAny />
          <DateField label="From" value={reportFilters.dateFrom} onChange={(value) => setReportFilters((current) => ({ ...current, dateFrom: value }))} />
          <DateField label="To" value={reportFilters.dateTo} onChange={(value) => setReportFilters((current) => ({ ...current, dateTo: value }))} />
        </div>
        <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-4">
          {reportConfigs.map((report) => (
            <button
              key={report.key}
              type="button"
              onClick={() => setSelectedReportKey(report.key)}
              className={cn(
                "flex items-center gap-3 rounded-lg border p-3 text-left transition",
                selectedReportKey === report.key ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
              )}
            >
              <report.icon className="h-4 w-4 flex-shrink-0" />
              <span className="text-xs font-semibold">{report.title}</span>
            </button>
          ))}
        </div>
        <ReportTable preview={reportPreview} />
      </section>

      {activeDialog === "voucher" ? (
        <JournalVoucherDialog
          form={form}
          calculation={calculation}
          masterData={masterData}
          costCenterBranchOptions={costCenterBranchOptions}
          ledgerOptions={ledgerOptions}
          workflowHint={selectedWorkflowHint}
          formErrors={formErrors}
          busyAction={busyAction}
          editingVoucherId={editingVoucherId}
          onClose={() => setActiveDialog(null)}
          onUpdateForm={updateForm}
          onApplyNumberingSeries={applyNumberingSeries}
          onApplyTemplate={applyTemplate}
          onApplyLedger={applyLedger}
          onUpdateLine={updateLine}
          onApplyAmount={applyAmount}
          onAddLine={addLine}
          onClearLine={clearLine}
          onRemoveLine={removeLine}
          onAttachFiles={attachFiles}
          onRemoveAttachment={removeAttachment}
          onViewAttachment={(attachment) => {
            if (!viewAttachment(attachment)) toast.info("This attachment metadata is saved. Re-upload the file to preview it in this browser session.");
          }}
          onDownloadAttachment={(attachment) => {
            if (!downloadAttachment(attachment)) toast.info("This attachment does not have a downloadable file object in this browser session.");
          }}
          onOpenMaster={openMaster}
          onSaveDraft={() => saveCurrentForm("Draft", "draft")}
          onSubmit={() => saveCurrentForm("Submitted", "submit")}
          onApprove={() => saveCurrentForm("Approved", "approve")}
          onPost={() => saveCurrentForm("Posted", "post")}
          onReset={() => setForm(createEmptyForm(nextJournalNumber(vouchers), currentUserName))}
        />
      ) : null}

      {activeDialog === "view" && selectedVoucher ? (
        <ViewJournalDialog
          voucher={selectedVoucher}
          ledgers={masterData.ledgers}
          onClose={() => setActiveDialog(null)}
          onPrint={() => printVoucher(selectedVoucher)}
          onReverse={() => reverseJournal(selectedVoucher)}
        />
      ) : null}

      {activeDialog === "attachments" && selectedVoucher ? (
        <AttachmentsDialog
          voucher={selectedVoucher}
          onClose={() => setActiveDialog(null)}
          onView={(attachment) => {
            if (!viewAttachment(attachment)) toast.info("Attachment file object is not available in this browser session.");
          }}
          onDownload={(attachment) => {
            if (!downloadAttachment(attachment)) toast.info("Attachment file object is not available in this browser session.");
          }}
        />
      ) : null}
    </div>
  );
}

function SectionHeader({ title, subtitle, icon: Icon, actions }: { title: string; subtitle: string; icon: LucideIcon; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 md:flex-row md:items-center md:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
          <Icon className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-slate-900">{title}</h2>
          <p className="mt-1 text-xs text-slate-500">{subtitle}</p>
        </div>
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

function SummaryCard({ label, value, icon: Icon }: { label: string; value: string; icon: LucideIcon }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase text-slate-500">{label}</p>
          <p className="mt-2 truncate text-lg font-bold text-slate-900">{value}</p>
        </div>
        <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-white text-slate-700">
          <Icon className="h-4 w-4" />
        </div>
      </div>
    </div>
  );
}

function ActionButton({ icon: Icon, label, variant = "secondary", onClick, disabled = false }: { icon: LucideIcon; label: string; variant?: "primary" | "secondary"; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" ? "bg-slate-900 text-white hover:bg-slate-800" : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}

function IconButton({ icon: Icon, label, onClick, disabled = false }: { icon: LucideIcon; label: string; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
      aria-label={label}
      title={label}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}

function StatusPill({ status }: { status: JournalStatus }) {
  return <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold", statusBadgeClass(status))}>{status}</span>;
}

function BalanceBadge({ calculation }: { calculation: JournalCalculation }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold", calculation.isBalanced ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700")}>
      {calculation.isBalanced ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Ban className="h-3.5 w-3.5" />}
      {calculation.isBalanced ? "Balanced" : "Not Balanced"}
    </span>
  );
}

function MasterButton({ onClick, label = "Open Masters" }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
      aria-label={label}
      title={label}
    >
      <FolderOpen className="h-3.5 w-3.5" />
    </button>
  );
}

function Field({ label, value, onChange, placeholder, type = "text", required = false, readOnly = false }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; type?: string; required?: boolean; readOnly?: boolean }) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold uppercase text-slate-500">{label}{required ? " *" : ""}</span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        readOnly={readOnly}
        className={cn("mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:ring-2 focus:ring-slate-200", readOnly && "bg-slate-50 text-slate-500")}
      />
    </label>
  );
}

function DateField({ label, value, onChange, required = false }: { label: string; value: string; onChange: (value: string) => void; required?: boolean }) {
  return <Field label={label} value={value} onChange={onChange} type="date" required={required} />;
}

function TextAreaField({ label, value, onChange, required = false }: { label: string; value: string; onChange: (value: string) => void; required?: boolean }) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold uppercase text-slate-500">{label}{required ? " *" : ""}</span>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={3}
        className="mt-1 w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:ring-2 focus:ring-slate-200"
      />
    </label>
  );
}

function SearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold uppercase text-slate-500">Search</span>
      <span className="relative mt-1 block">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Search vouchers"
          className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:ring-2 focus:ring-slate-200"
        />
      </span>
    </label>
  );
}

function MasterSelectField({
  label,
  value,
  onChange,
  options,
  onOpenMaster,
  required = false,
  includeAny = false,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  onOpenMaster: () => void;
  required?: boolean;
  includeAny?: boolean;
  disabled?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold uppercase text-slate-500">{label}{required ? " *" : ""}</span>
      <span className="mt-1 flex gap-2">
        <select
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 outline-none transition focus:border-slate-300 focus:ring-2 focus:ring-slate-200 disabled:bg-slate-50 disabled:text-slate-500"
        >
          <option value="">{includeAny ? "All" : "Select"}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <MasterButton onClick={onOpenMaster} label={`Open ${label} Masters`} />
      </span>
    </label>
  );
}

function DataTable<T extends { id: string }>({ title, rows, columns, emptyMessage }: { title: string; rows: T[]; columns: TableColumn<T>[]; emptyMessage: string }) {
  if (!rows.length) {
    return <EmptyState title={title} message={emptyMessage} />;
  }
  return (
    <div className="overflow-x-auto">
      <table className="min-w-[1120px] w-full text-left text-xs">
        <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
          <tr>
            {columns.map((column) => (
              <th key={column.key} className={cn("px-3 py-2", column.className)}>{column.header}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row.id} className="hover:bg-slate-50/70">
              {columns.map((column) => (
                <td key={column.key} className={cn("px-3 py-2 align-top text-slate-600", column.className)}>
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <div className="flex min-h-[220px] flex-col items-center justify-center p-6 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
        <BookOpen className="h-5 w-5" />
      </div>
      <p className="mt-3 text-sm font-semibold text-slate-700">{title}</p>
      <p className="mt-1 max-w-sm text-xs text-slate-500">{message}</p>
    </div>
  );
}

function Pagination({ currentPage, pageCount, rowCount, onPageChange }: { currentPage: number; pageCount: number; rowCount: number; onPageChange: (page: number) => void }) {
  return (
    <div className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-xs text-slate-500">{formatNumber(rowCount)} journal voucher{rowCount === 1 ? "" : "s"}</p>
      <div className="flex items-center gap-2">
        <IconButton icon={ChevronLeft} label="Previous Page" onClick={() => onPageChange(Math.max(1, currentPage - 1))} disabled={currentPage <= 1} />
        <span className="text-xs font-semibold text-slate-600">Page {currentPage} of {pageCount}</span>
        <IconButton icon={ChevronRight} label="Next Page" onClick={() => onPageChange(Math.min(pageCount, currentPage + 1))} disabled={currentPage >= pageCount} />
      </div>
    </div>
  );
}

function JournalVoucherDialog({
  form,
  calculation,
  masterData,
  costCenterBranchOptions,
  ledgerOptions,
  workflowHint,
  formErrors,
  busyAction,
  editingVoucherId,
  onClose,
  onUpdateForm,
  onApplyNumberingSeries,
  onApplyTemplate,
  onApplyLedger,
  onUpdateLine,
  onApplyAmount,
  onAddLine,
  onClearLine,
  onRemoveLine,
  onAttachFiles,
  onRemoveAttachment,
  onViewAttachment,
  onDownloadAttachment,
  onOpenMaster,
  onSaveDraft,
  onSubmit,
  onApprove,
  onPost,
  onReset,
}: {
  form: JournalFormState;
  calculation: JournalCalculation;
  masterData: MasterData;
  costCenterBranchOptions: string[];
  ledgerOptions: { value: string; label: string }[];
  workflowHint: { debit: string; credit: string } | null;
  formErrors: string[];
  busyAction: string;
  editingVoucherId: string | null;
  onClose: () => void;
  onUpdateForm: <K extends keyof JournalFormState>(key: K, value: JournalFormState[K]) => void;
  onApplyNumberingSeries: (series: string) => void;
  onApplyTemplate: (templateKey: string) => void;
  onApplyLedger: (lineId: string, ledgerName: string) => void;
  onUpdateLine: (lineId: string, patch: Partial<JournalLineForm>) => void;
  onApplyAmount: (lineId: string, key: "debitAmount" | "creditAmount", value: string) => void;
  onAddLine: (seed?: Partial<JournalLineForm>) => void;
  onClearLine: (lineId: string) => void;
  onRemoveLine: (lineId: string) => void;
  onAttachFiles: (files: FileList | null) => void;
  onRemoveAttachment: (id: string) => void;
  onViewAttachment: (attachment: JournalAttachment) => void;
  onDownloadAttachment: (attachment: JournalAttachment) => void;
  onOpenMaster: (kind: "ledger" | "cost-center" | "branch" | "entity" | "entry-type" | "numbering" | "approval" | "attachment" | "user" | "template" | "status") => void;
  onSaveDraft: () => void;
  onSubmit: () => void;
  onApprove: () => void;
  onPost: () => void;
  onReset: () => void;
}) {
  return (
    <ModalShell title={editingVoucherId ? "Edit Journal Voucher" : "Create Journal Voucher"} icon={BookOpen} onClose={onClose} widthClass="max-w-7xl">
      <div className="space-y-4">
        {formErrors.length ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
            {formErrors.slice(0, 4).map((error) => (
              <p key={error}>{error}</p>
            ))}
          </div>
        ) : null}

        <section className="rounded-lg border border-slate-200">
          <div className="border-b border-slate-100 px-4 py-3">
            <h3 className="text-sm font-bold text-slate-900">Voucher Header</h3>
          </div>
          <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-4">
            <MasterSelectField label="Numbering Series" value={form.numberingSeries} onChange={onApplyNumberingSeries} options={masterSelectOptions(masterData.numberingSeries)} onOpenMaster={() => onOpenMaster("numbering")} required />
            <Field label="Journal Voucher Number" value={form.journalVoucherNumber} onChange={(value) => onUpdateForm("journalVoucherNumber", value)} required />
            <DateField label="Journal Date" value={form.journalDate} onChange={(value) => onUpdateForm("journalDate", value)} required />
            <MasterSelectField label="Entry Type" value={form.entryType} onChange={(value) => onUpdateForm("entryType", value as EntryType)} options={masterSelectOptions(masterData.entryTypes)} onOpenMaster={() => onOpenMaster("entry-type")} required />
            <Field label="Reference Number" value={form.referenceNumber} onChange={(value) => onUpdateForm("referenceNumber", value)} />
            <MasterSelectField label="Cost Center / Branch" value={form.costCenterBranch} onChange={(value) => onUpdateForm("costCenterBranch", value)} options={masterSelectOptions(costCenterBranchOptions)} onOpenMaster={() => onOpenMaster("cost-center")} />
            <MasterSelectField label="Approval User" value={form.approvalUser} onChange={(value) => onUpdateForm("approvalUser", value)} options={masterSelectOptions(masterData.users)} onOpenMaster={() => onOpenMaster("user")} />
            <MasterSelectField label="Approval Status" value={form.approvalStatus} onChange={(value) => onUpdateForm("approvalStatus", value as JournalStatus)} options={masterSelectOptions(statusOptions)} onOpenMaster={() => onOpenMaster("approval")} disabled />
            <div className="md:col-span-2">
              <MasterSelectField label="Template" value={form.templateKey} onChange={onApplyTemplate} options={journalTemplates.map((template) => ({ value: template.key, label: template.label }))} onOpenMaster={() => onOpenMaster("template")} />
            </div>
            <div className="md:col-span-2">
              <TextAreaField label="Narration" value={form.narration} onChange={(value) => onUpdateForm("narration", value)} required />
            </div>
          </div>
          {workflowHint ? (
            <div className="grid gap-3 border-t border-slate-100 bg-slate-50 p-4 md:grid-cols-2">
              <DetailTile label="Debit Focus" value={workflowHint.debit} />
              <DetailTile label="Credit Focus" value={workflowHint.credit} />
            </div>
          ) : null}
        </section>

        <section className="rounded-lg border border-slate-200">
          <div className="flex flex-col gap-2 border-b border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="text-sm font-bold text-slate-900">Debit / Credit Entry Lines</h3>
            <ActionButton icon={Plus} label="Add Line" onClick={() => onAddLine()} />
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-[1180px] w-full text-left text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Line Number</th>
                  <th className="px-3 py-2">Ledger Name</th>
                  <th className="px-3 py-2">Ledger Group</th>
                  <th className="px-3 py-2">Debit Amount</th>
                  <th className="px-3 py-2">Credit Amount</th>
                  <th className="px-3 py-2">Narration / Line Remarks</th>
                  <th className="px-3 py-2">Cost Center / Branch</th>
                  <th className="px-3 py-2">Reference Number</th>
                  <th className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {form.lines.map((line, index) => (
                  <tr key={line.id} className="align-top">
                    <td className="px-3 py-2 font-semibold text-slate-700">{index + 1}</td>
                    <td className="min-w-[220px] px-3 py-2">
                      <MasterSelectField label="Ledger" value={line.ledgerName} onChange={(value) => onApplyLedger(line.id, value)} options={ledgerOptions} onOpenMaster={() => onOpenMaster("ledger")} required />
                    </td>
                    <td className="min-w-[160px] px-3 py-2">
                      <Field label="Group" value={line.ledgerGroup} onChange={(value) => onUpdateLine(line.id, { ledgerGroup: value })} readOnly />
                    </td>
                    <td className="min-w-[130px] px-3 py-2">
                      <Field label="Debit" value={line.debitAmount} onChange={(value) => onApplyAmount(line.id, "debitAmount", value)} />
                    </td>
                    <td className="min-w-[130px] px-3 py-2">
                      <Field label="Credit" value={line.creditAmount} onChange={(value) => onApplyAmount(line.id, "creditAmount", value)} />
                    </td>
                    <td className="min-w-[190px] px-3 py-2">
                      <Field label="Remarks" value={line.narration} onChange={(value) => onUpdateLine(line.id, { narration: value })} />
                    </td>
                    <td className="min-w-[220px] px-3 py-2">
                      <MasterSelectField label="Cost Center / Branch" value={line.costCenterBranch} onChange={(value) => onUpdateLine(line.id, { costCenterBranch: value })} options={masterSelectOptions(costCenterBranchOptions)} onOpenMaster={() => onOpenMaster("cost-center")} />
                    </td>
                    <td className="min-w-[150px] px-3 py-2">
                      <Field label="Reference" value={line.referenceNumber} onChange={(value) => onUpdateLine(line.id, { referenceNumber: value })} />
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex gap-1 pt-5">
                        <IconButton icon={RefreshCw} label="Clear Line" onClick={() => onClearLine(line.id)} />
                        <IconButton icon={Trash2} label="Remove Line" onClick={() => onRemoveLine(line.id)} disabled={form.lines.length <= 2} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-3 border-t border-slate-100 bg-slate-50 p-4 md:grid-cols-4">
            <DetailTile label="Total Debit" value={safeCurrency(calculation.totalDebit)} />
            <DetailTile label="Total Credit" value={safeCurrency(calculation.totalCredit)} />
            <DetailTile label="Difference" value={safeCurrency(calculation.difference)} />
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <p className="text-[11px] font-semibold uppercase text-slate-500">Balance Status</p>
              <div className="mt-2"><BalanceBadge calculation={calculation} /></div>
            </div>
          </div>
        </section>

        <section className="rounded-lg border border-slate-200">
          <div className="grid gap-3 p-4 md:grid-cols-[minmax(0,280px)_minmax(0,1fr)]">
            <MasterSelectField label="Attachment Type" value={form.attachmentType} onChange={(value) => onUpdateForm("attachmentType", value)} options={masterSelectOptions(masterData.attachmentTypes)} onOpenMaster={() => onOpenMaster("attachment")} />
            <label className="block">
              <span className="text-[11px] font-semibold uppercase text-slate-500">Attachment</span>
              <span className="mt-1 flex h-9 items-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 text-xs text-slate-600">
                <Upload className="h-3.5 w-3.5" />
                <input type="file" multiple onChange={(event) => onAttachFiles(event.target.files)} className="min-w-0 flex-1 text-xs" />
              </span>
            </label>
          </div>
          {form.attachments.length ? (
            <div className="overflow-x-auto border-t border-slate-100">
              <table className="min-w-[760px] w-full text-xs">
                <thead className="bg-slate-50 text-left text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2">File Name</th>
                    <th className="px-3 py-2">Attachment Type</th>
                    <th className="px-3 py-2">File Type</th>
                    <th className="px-3 py-2">Upload Date</th>
                    <th className="px-3 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {form.attachments.map((attachment) => (
                    <tr key={attachment.id}>
                      <td className="px-3 py-2 font-semibold text-slate-900">{attachment.name}</td>
                      <td className="px-3 py-2 text-slate-600">{attachment.attachmentType}</td>
                      <td className="px-3 py-2 text-slate-600">{attachment.fileType || "-"}</td>
                      <td className="px-3 py-2 text-slate-600">{formatDate(attachment.uploadedAt)}</td>
                      <td className="px-3 py-2">
                        <div className="flex gap-1">
                          <IconButton icon={Eye} label="View" onClick={() => onViewAttachment(attachment)} />
                          <IconButton icon={Download} label="Download" onClick={() => onDownloadAttachment(attachment)} />
                          <IconButton icon={Trash2} label="Delete" onClick={() => onRemoveAttachment(attachment.id)} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>

        <div className="flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-end">
          <ActionButton icon={X} label="Close" onClick={onClose} />
          <ActionButton icon={RefreshCw} label="Reset" onClick={onReset} />
          <ActionButton icon={Save} label={busyAction === "Draft" ? "Saving" : "Save Draft"} onClick={onSaveDraft} disabled={Boolean(busyAction)} />
          <ActionButton icon={Send} label={busyAction === "Submitted" ? "Submitting" : "Submit"} onClick={onSubmit} disabled={Boolean(busyAction)} />
          <ActionButton icon={BadgeCheck} label={busyAction === "Approved" ? "Approving" : "Approve"} onClick={onApprove} disabled={Boolean(busyAction)} />
          <ActionButton icon={ShieldCheck} label={busyAction === "Posted" ? "Posting" : "Post"} onClick={onPost} disabled={Boolean(busyAction)} variant="primary" />
        </div>
      </div>
    </ModalShell>
  );
}

function DetailTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <p className="text-[11px] font-semibold uppercase text-slate-500">{label}</p>
      <p className="mt-2 text-sm font-bold text-slate-900">{value}</p>
    </div>
  );
}

function LedgerImpactPreview({ lines, ledgers }: { lines: JournalLineForm[]; ledgers: LedgerMaster[] }) {
  const rows = lines
    .filter((line) => line.ledgerName)
    .map((line) => {
      const debit = roundMoney(line.debitAmount);
      const credit = roundMoney(line.creditAmount);
      const category = ledgerCategoryFor(line.ledgerName, ledgers);
      return {
        id: line.id,
        ledgerName: line.ledgerName,
        debit,
        credit,
        effect: ledgerEffect(category, debit, credit),
        report: reportImpact(line.ledgerName, category, debit, credit),
      };
    });
  if (!rows.length) return <EmptyState title="Ledger Impact Preview" message="Select ledger lines to view impact." />;
  return (
    <div className="overflow-x-auto">
      <table className="min-w-[720px] w-full text-left text-xs">
        <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
          <tr>
            <th className="px-3 py-2">Ledger Name</th>
            <th className="px-3 py-2 text-right">Debit</th>
            <th className="px-3 py-2 text-right">Credit</th>
            <th className="px-3 py-2">Effect on Ledger Balance</th>
            <th className="px-3 py-2">Effect on Report</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row.id} className="hover:bg-slate-50/70">
              <td className="px-3 py-2 font-semibold text-slate-900">{row.ledgerName}</td>
              <td className="px-3 py-2 text-right text-slate-600">{safeCurrency(row.debit)}</td>
              <td className="px-3 py-2 text-right text-slate-600">{safeCurrency(row.credit)}</td>
              <td className="px-3 py-2 text-slate-600">{row.effect}</td>
              <td className="px-3 py-2 text-slate-600">{row.report}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FinancialImpactPreview({ lines, ledgers }: { lines: JournalLineForm[]; ledgers: LedgerMaster[] }) {
  const impact = lines.reduce(
    (acc, line) => {
      const category = ledgerCategoryFor(line.ledgerName, ledgers);
      const debit = roundMoney(line.debitAmount);
      const credit = roundMoney(line.creditAmount);
      if (category === "Expense") acc.expense += debit - credit;
      if (category === "Income") acc.income += credit - debit;
      if (category === "Asset") acc.asset += debit - credit;
      if (category === "Liability") acc.liability += credit - debit;
      if (category === "Capital") acc.capital += credit - debit;
      return acc;
    },
    { expense: 0, income: 0, asset: 0, liability: 0, capital: 0 },
  );
  return (
    <div className="grid gap-3 p-4 sm:grid-cols-2">
      <DetailTile label="Profit & Loss Income Impact" value={safeCurrency(impact.income)} />
      <DetailTile label="Profit & Loss Expense Impact" value={safeCurrency(impact.expense)} />
      <DetailTile label="Balance Sheet Asset Impact" value={safeCurrency(impact.asset)} />
      <DetailTile label="Balance Sheet Liability Impact" value={safeCurrency(impact.liability)} />
      <div className="sm:col-span-2">
        <DetailTile label="Balance Sheet Capital Impact" value={safeCurrency(impact.capital)} />
      </div>
    </div>
  );
}

function ReportTable({ preview }: { preview: ReportPreview }) {
  if (!preview.rows.length) return <EmptyState title={preview.title} message="No report rows match the selected filters." />;
  return (
    <div className="overflow-x-auto border-t border-slate-100">
      <table className="min-w-[860px] w-full text-left text-xs">
        <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
          <tr>
            {preview.headers.map((header) => (
              <th key={header} className="px-3 py-2">{header}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {preview.rows.map((row) => (
            <tr key={row.id} className="hover:bg-slate-50/70">
              {row.values.map((value, index) => (
                <td key={`${row.id}-${preview.headers[index]}`} className="px-3 py-2 text-slate-600">
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ViewJournalDialog({ voucher, ledgers, onClose, onPrint, onReverse }: { voucher: JournalVoucher; ledgers: LedgerMaster[]; onClose: () => void; onPrint: () => void; onReverse: () => void }) {
  return (
    <ModalShell title={`Journal Voucher ${voucher.journalVoucherNumber}`} icon={Eye} onClose={onClose} widthClass="max-w-5xl">
      <div className="space-y-4">
        <div className="grid gap-3 md:grid-cols-4">
          <DetailTile label="Journal Date" value={formatDate(voucher.journalDate)} />
          <DetailTile label="Entry Type" value={voucher.entryType} />
          <DetailTile label="Status" value={voucher.status} />
          <DetailTile label="Difference" value={safeCurrency(voucher.difference)} />
        </div>
        <div className="rounded-lg border border-slate-200 p-3">
          <p className="text-[11px] font-semibold uppercase text-slate-500">Narration</p>
          <p className="mt-2 text-sm text-slate-700">{voucher.narration || "-"}</p>
        </div>
        <LedgerImpactPreview lines={voucher.lines.map((line) => createEmptyLine({
          id: line.id,
          ledgerName: line.ledgerName,
          ledgerGroup: line.ledgerGroup,
          debitAmount: line.debitAmount ? String(line.debitAmount) : "",
          creditAmount: line.creditAmount ? String(line.creditAmount) : "",
          narration: line.narration,
          costCenterBranch: line.costCenterBranch,
          referenceNumber: line.referenceNumber,
        }))} ledgers={ledgers} />
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <ActionButton icon={Printer} label="Print Voucher" onClick={onPrint} />
          <ActionButton icon={RotateCcw} label="Reverse" onClick={onReverse} disabled={voucher.status !== "Posted"} />
          <ActionButton icon={X} label="Close" onClick={onClose} />
        </div>
      </div>
    </ModalShell>
  );
}

function AttachmentsDialog({ voucher, onClose, onView, onDownload }: { voucher: JournalVoucher; onClose: () => void; onView: (attachment: JournalAttachment) => void; onDownload: (attachment: JournalAttachment) => void }) {
  return (
    <ModalShell title={`Attachments - ${voucher.journalVoucherNumber}`} icon={Paperclip} onClose={onClose} widthClass="max-w-4xl">
      {voucher.attachments.length ? (
        <div className="overflow-x-auto">
          <table className="min-w-[720px] w-full text-xs">
            <thead className="bg-slate-50 text-left text-[10px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">File Name</th>
                <th className="px-3 py-2">Attachment Type</th>
                <th className="px-3 py-2">File Type</th>
                <th className="px-3 py-2">Upload Date</th>
                <th className="px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {voucher.attachments.map((attachment) => (
                <tr key={attachment.id}>
                  <td className="px-3 py-2 font-semibold text-slate-900">{attachment.name}</td>
                  <td className="px-3 py-2 text-slate-600">{attachment.attachmentType}</td>
                  <td className="px-3 py-2 text-slate-600">{attachment.fileType || "-"}</td>
                  <td className="px-3 py-2 text-slate-600">{formatDate(attachment.uploadedAt)}</td>
                  <td className="px-3 py-2">
                    <div className="flex gap-1">
                      <IconButton icon={Eye} label="View" onClick={() => onView(attachment)} />
                      <IconButton icon={Download} label="Download" onClick={() => onDownload(attachment)} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="No Attachments" message="No attachment metadata is linked to this journal voucher." />
      )}
    </ModalShell>
  );
}

function ModalShell({ title, icon: Icon, onClose, children, widthClass = "max-w-4xl" }: { title: string; icon: LucideIcon; onClose: () => void; children: ReactNode; widthClass?: string }) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-slate-950/40 p-3 md:p-6">
      <div className={cn("my-4 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl", widthClass)}>
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
              <Icon className="h-4 w-4" />
            </div>
            <h2 className="truncate text-sm font-bold text-slate-900">{title}</h2>
          </div>
          <IconButton icon={X} label="Close" onClick={onClose} />
        </div>
        <div className="max-h-[calc(100vh-120px)] overflow-auto p-4">{children}</div>
      </div>
    </div>
  );
}
