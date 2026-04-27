import CheckCircleOutlineOutlinedIcon from "@mui/icons-material/CheckCircleOutlineOutlined";
import CloudSyncOutlinedIcon from "@mui/icons-material/CloudSyncOutlined";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import DarkModeRoundedIcon from "@mui/icons-material/DarkModeRounded";
import HubOutlinedIcon from "@mui/icons-material/HubOutlined";
import Inventory2OutlinedIcon from "@mui/icons-material/Inventory2Outlined";
import LightModeRoundedIcon from "@mui/icons-material/LightModeRounded";
import LocalOfferOutlinedIcon from "@mui/icons-material/LocalOfferOutlined";
import ReceiptLongOutlinedIcon from "@mui/icons-material/ReceiptLongOutlined";
import StorageOutlinedIcon from "@mui/icons-material/StorageOutlined";
import UploadFileOutlinedIcon from "@mui/icons-material/UploadFileOutlined";
import SearchOutlinedIcon from "@mui/icons-material/SearchOutlined";
import AutoAwesomeRoundedIcon from "@mui/icons-material/AutoAwesomeRounded";
import ViewSidebarRoundedIcon from "@mui/icons-material/ViewSidebarRounded";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import SortIcon from "@mui/icons-material/Sort";
import FilterListIcon from "@mui/icons-material/FilterList";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import PrintOutlinedIcon from "@mui/icons-material/PrintOutlined";
import { keyframes } from "@emotion/react";
import {
  Alert,
  Box,
  Button,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  InputAdornment,
  LinearProgress,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
  IconButton,
  Popover
} from "@mui/material";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../../app/auth/AuthContext";
import { useThemeMode } from "../../app/theme/ThemeModeContext";
import { GlassCard } from "../../components/GlassCard";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";
const API_BASE_URL = API_URL.replace(/\/api\/?$/, "");

type BooksResponse = {
  ok?: boolean;
  count?: number;
  items?: unknown[];
  rawSnippet?: string;
  connected?: boolean;
  companyLoaded?: boolean | null;
  companiesFound?: string[];
  companies?: string[];
  ledgersFound?: number;
  summary?: {
    ledgers?: number;
    stockItems?: number;
    groups?: number;
    voucherTypes?: number;
    vouchers?: number;
  };
  data?: Record<string, unknown>;
  error?: string;
  message?: string;
};

type TallySettings = {
  host: string;
  port: string;
  companyName: string;
  fromDate: string;
  toDate: string;
  voucherType: string;
};

const defaultSettings: TallySettings = {
  host: "127.0.0.1",
  port: "9000",
  companyName: "",
  fromDate: "",
  toDate: "",
  voucherType: ""
};
type BooksSubModule = "launcher" | "getTally" | "tdsTemplate" | "view" | "summary";
type TemplateSheetSpec = {
  sheetName: string;
  headerRow: number;
  columns: string[];
};

type TemplateSheetResult = {
  sheetName: string;
  found: boolean;
  headerRow: number;
  expectedCount: number;
  actualColumns: string[];
  missingColumns: string[];
  matchedCount: number;
};

type TemplateDeductionRow = Record<string, string>;
type SaveMode = "overwrite" | "append";
type DiffRow = {
  key: string;
  changeType: "added" | "updated" | "removed";
  oldRow: TemplateDeductionRow | null;
  newRow: TemplateDeductionRow | null;
};

const deductionSheetName = "Deduction details";
const deductionImportSheetName = "Deduction Details Import";
const previewRowLimit = 150;
const requiredDeductionColumns = [
  "Deductee name",
  "PAN",
  "Section No",
  "Accounted Date",
  "Voucher Ref no",
  "Expense Head",
  "Invoice date",
  "Invoice number",
  "Taxable amount",
  "GST",
  "Others",
  "Total Invoice value",
  "TDS Rate",
  "TDS Amount",
  "Quarter",
  "FY (FILING)"
] as const;

const deductionColumnAliases: Record<(typeof requiredDeductionColumns)[number], string[]> = {
  "Deductee name": ["Deductee name", "Deductee Name", "Deductee name / Employee name"],
  PAN: ["PAN", "Pan"],
  "Section No": ["Section No", "Section", "Section code as per challan"],
  "Accounted Date": ["Accounted Date", "Accounted date"],
  "Voucher Ref no": ["Voucher Ref no", "Voucher REf no", "Voucher ref no. of expense accrual, if any"],
  "Expense Head": ["Expense Head", "Ledger name (expense head in accounting software)"],
  "Invoice date": ["Invoice date", "Invoice Date"],
  "Invoice number": ["Invoice number", "INvoice number", "Invoice Number"],
  "Taxable amount": ["Taxable amount", "Taxable Amount"],
  GST: ["GST", "Gst"],
  Others: ["Others", "oTHERS"],
  "Total Invoice value": ["Total Invoice value", "TOTAL Invoice value", "Total"],
  "TDS Rate": ["TDS Rate", "TDS rate"],
  "TDS Amount": ["TDS Amount", "TDS amount considered for filing", "TDS amount calculated"],
  Quarter: ["Quarter", "Email Quarter"],
  "FY (FILING)": ["FY (FILING)", "FY", "Filing FY", "Financial Year Filing", "FY Filing"]
};

const fullDeductionTemplateColumns = [
  "Sl no.",
  "Deductee name",
  "PAN",
  "Section",
  "Salary month, if applicable",
  "Accounted date",
  "Voucher ref no. of expense accrual, if any",
  "Ledger name (expense head in accounting software)",
  "Invoice date",
  "Invoice Number",
  "Taxable amount",
  "GST",
  "Others",
  "Total",
  "TDS rate",
  "Challan",
  "TDS amount calculated",
  "Round off (with reviewer approval)",
  "Super admin approval for higher deduction",
  "TDS amount considered for filing",
  "Date of Credit in Books / payment date (Whichever is earlier) for TDS filing",
  "Due Date",
  "Payment date",
  "Delay in Months",
  "Interest to be charged",
  "Section code as per challan",
  "Payment date as per challan check",
  "Salary unique id",
  "Remarks, if any",
  "Quarter",
  "Email Quarter",
  "Filing status",
  "Form type",
  "Email sent"
] as const;

const canonicalViewColumns = [
  "Deductee name",
  "PAN",
  "Section No",
  "Section",
  "Accounted Date",
  "Voucher Ref no",
  "Voucher ref no. of expense accrual, if any",
  "Expense Head",
  "Ledger name (expense head in accounting software)",
  "Invoice date",
  "Invoice number",
  "Invoice Number",
  "Taxable amount",
  "GST",
  "Others",
  "Total Invoice value",
  "Total",
  "TDS Rate",
  "TDS rate",
  "TDS Amount",
  "TDS amount considered for filing",
  "TDS amount calculated",
  "Quarter",
  "Email Quarter",
  "FY (FILING)"
] as const;

const viewColumnAliasMap: Record<string, string[]> = {
  "Deductee name": ["Deductee name", "Deductee Name", "Deductee name / Employee name"],
  PAN: ["PAN", "Pan"],
  "Section No": ["Section No", "Section", "Section code as per challan"],
  Section: ["Section", "Section No", "Section code as per challan"],
  "Accounted Date": ["Accounted Date", "Accounted date"],
  "Voucher Ref no": ["Voucher Ref no", "Voucher REf no", "Voucher ref no. of expense accrual, if any"],
  "Voucher ref no. of expense accrual, if any": ["Voucher ref no. of expense accrual, if any", "Voucher Ref no"],
  "Expense Head": ["Expense Head", "Ledger name (expense head in accounting software)"],
  "Ledger name (expense head in accounting software)": ["Ledger name (expense head in accounting software)", "Expense Head"],
  "Invoice date": ["Invoice date", "Invoice Date"],
  "Invoice number": ["Invoice number", "Invoice Number", "INvoice number"],
  "Invoice Number": ["Invoice Number", "Invoice number", "INvoice number"],
  "Taxable amount": ["Taxable amount", "Taxable Amount"],
  GST: ["GST", "Gst"],
  Others: ["Others", "oTHERS"],
  "Total Invoice value": ["Total Invoice value", "TOTAL Invoice value", "Total"],
  Total: ["Total", "Total Invoice value", "TOTAL Invoice value"],
  "TDS Rate": ["TDS Rate", "TDS rate"],
  "TDS rate": ["TDS rate", "TDS Rate"],
  "TDS Amount": ["TDS Amount", "TDS amount considered for filing", "TDS amount calculated"],
  "TDS amount considered for filing": ["TDS amount considered for filing", "TDS Amount"],
  "TDS amount calculated": ["TDS amount calculated", "TDS Amount"],
  Quarter: ["Quarter", "Email Quarter"],
  "Email Quarter": ["Email Quarter", "Quarter"],
  "FY (FILING)": ["FY (FILING)", "FY", "Filing FY", "Financial Year Filing", "FY Filing"]
};

const templateSheetSpecs: TemplateSheetSpec[] = [
  {
    sheetName: "Filing status",
    headerRow: 1,
    columns: ["Form", "Quarter", "Return type", "Filed date", "Acknowledgment number", "Filing status", "Unique code"]
  },
  {
    sheetName: "Deductee masters",
    headerRow: 1,
    columns: [
      "Sl no",
      "Deductee name / Employee name",
      "Whether Employee",
      "PAN",
      "Code",
      "Name as per traces",
      "Validation of PAN with Traces",
      "Sec 206AB & 206CCA as per reporting portal",
      "Is pdf of validation saved in a folder",
      "Latest validation done (DD/MM/YYYY)",
      "PAN for deduction details",
      "Employee Sl no",
      "Reviewer call",
      "Email  id",
      "Validation"
    ]
  },
  {
    sheetName: "Deduction details",
    headerRow: 1,
    columns: [
      "Sl no.",
      "Deductee name",
      "PAN",
      "Section",
      "Salary month, if applicable",
      "Accounted date",
      "Voucher ref no. of expense accrual, if any",
      "Ledger name (expense head in accounting software)",
      "Invoice date",
      "Invoice Number",
      "Taxable amount",
      "GST",
      "Others",
      "Total",
      "TDS rate",
      "Challan",
      "TDS amount calculated",
      "Round off (with reviewer approval)",
      "Super admin approval for higher deduction",
      "TDS amount considered for filing",
      "Date of Credit in Books / payment date (Whichever is earlier) for TDS filing",
      "Due Date",
      "Payment date",
      "Delay in Months",
      "Interest to be charged",
      "Section code as per challan",
      "Payment date as per challan check",
      "Salary unique id",
      "Remarks, if any",
      "Quarter",
      "Email Quarter",
      "Filing status",
      "Form type",
      "Email sent"
    ]
  },
  {
    sheetName: "Challan details",
    headerRow: 1,
    columns: [
      "Sl no.",
      "Section code",
      "Quarter",
      "FY",
      "tax amount",
      "late fee",
      "interest",
      "others",
      "total amount",
      "Unique id",
      "Challan sl no. linked",
      "Challan paid date",
      "Challan paid amount",
      "Summation based on unique challan of total amount",
      "Mismatch status",
      "Unique id list",
      "Remarks, if any",
      "Filing status",
      "Form type"
    ]
  },
  {
    sheetName: "Challan paid details",
    headerRow: 1,
    columns: ["Sl no.", "Challan Date", "Challan no", "BSR Code", "Challan amount", "Challan validated", "Total as derived", "Difference", "Remarks for difference"]
  },
  {
    sheetName: "Salary TDS",
    headerRow: 1,
    columns: [
      "Sl no:",
      "Employee name",
      "Gross Salary",
      "Exemptions",
      "Deduction",
      "PT",
      "Net salary",
      "Taxable salary - old",
      "Taxable salary - new",
      "Old scheme",
      "New scheme",
      "Whichever is low",
      "Surcharge",
      "Total including education cess",
      "Already deducted",
      "Balance TDS",
      "Remarks, if any"
    ]
  },
  {
    sheetName: "Email",
    headerRow: 8,
    columns: ["Deductee/Employee name", "Deductee/Employee email", "File name", "Status"]
  }
];

const actions = [
  { key: "test", label: "Test connection", endpoint: "/tally/test", requiresDates: false },
  { key: "ledgers", label: "Fetch ledgers", endpoint: "/tally/fetch/ledgers", requiresDates: false },
  { key: "stock-items", label: "Fetch stock items", endpoint: "/tally/fetch/stock-items", requiresDates: false },
  { key: "groups", label: "Fetch groups", endpoint: "/tally/fetch/groups", requiresDates: false },
  { key: "voucher-types", label: "Fetch voucher types", endpoint: "/tally/fetch/voucher-types", requiresDates: false },
  { key: "vouchers", label: "Fetch vouchers", endpoint: "/tally/fetch/vouchers", requiresDates: true },
  { key: "sync", label: "Sync all", endpoint: "/tally/sync/all", requiresDates: false }
] as const;

const floatIn = keyframes`
  0% { opacity: 0; transform: translateY(14px) scale(0.99); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
`;

const pulseShift = keyframes`
  0% { transform: translate3d(0px, 0px, 0) scale(1); }
  50% { transform: translate3d(10px, -14px, 0) scale(1.04); }
  100% { transform: translate3d(0px, 0px, 0) scale(1); }
`;

function buildTemplateFyOptions() {
  const currentYear = new Date().getFullYear();
  return [currentYear - 2, currentYear - 1, currentYear, currentYear + 1].map((startYear) => {
    const endYear = String((startYear + 1) % 100).padStart(2, "0");
    return `${startYear}-${endYear}`;
  });
}

function deriveAY(financialYear: string) {
  const [startYear] = financialYear.split("-");
  const start = Number(startYear);
  if (!Number.isFinite(start)) return "";
  const nextStart = start + 1;
  return `${nextStart}-${String((nextStart + 1) % 100).padStart(2, "0")}`;
}

const DATE_VIEW_COLS = new Set(["Accounted Date", "Accounted date", "Invoice date", "Invoice Date"]);
const COMMA_VIEW_COLS = new Set([
  "Taxable amount", "Taxable Amount",
  "GST", "Gst",
  "Others", "oTHERS",
  "Total Invoice value", "TOTAL Invoice value", "Total",
  "TDS Amount", "TDS amount considered for filing", "TDS amount calculated"
]);
const PCT_VIEW_COLS = new Set(["TDS Rate", "TDS rate"]);

function formatDateDMY(raw: string): string {
  if (!raw || raw.trim() === "" || raw === "-") return raw;
  const trimmed = raw.trim();
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(trimmed)) return trimmed;
  const d = new Date(trimmed);
  if (!Number.isNaN(d.getTime())) {
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    return `${dd}/${mm}/${d.getFullYear()}`;
  }
  return trimmed;
}

function formatCommaIN(raw: string): string {
  if (!raw || raw.trim() === "" || raw === "-") return raw;
  const num = Number(raw.replace(/,/g, "").trim());
  if (!Number.isFinite(num)) return raw;
  return num.toLocaleString("en-IN");
}

function formatPctIN(raw: string): string {
  if (!raw || raw.trim() === "" || raw === "-") return raw;
  const num = Number(raw.replace(/,/g, "").trim());
  if (!Number.isFinite(num)) return raw;
  return `${num}%`;
}

function formatViewCell(column: string, raw: string): string {
  if (!raw || raw === "-") return raw || "-";
  if (DATE_VIEW_COLS.has(column)) return formatDateDMY(raw);
  if (PCT_VIEW_COLS.has(column)) return formatPctIN(raw);
  if (COMMA_VIEW_COLS.has(column)) return formatCommaIN(raw);
  return raw;
}

export function BooksModulePage() {
  const { apiClient, activeWorkspaceId, activeClientId } = useAuth();
  const { mode, toggleMode } = useThemeMode();
  const isDark = mode === "dark";
  const borderColor = isDark ? "rgba(148, 163, 184, 0.24)" : "#E6EBF2";
  const softPanel = isDark ? "rgba(30, 41, 59, 0.65)" : "#F8FAFC";
  const tableAlt = isDark ? "rgba(15, 23, 42, 0.78)" : "#F8FAFC";
  const tableBase = isDark ? "rgba(15, 23, 42, 0.92)" : "#FFFFFF";
  const textMuted = isDark ? "#94A3B8" : "text.secondary";
  const ready = Boolean(activeWorkspaceId && activeClientId);
  const [subModule, setSubModule] = useState<BooksSubModule>("launcher");
  const [settings, setSettings] = useState<TallySettings>(defaultSettings);
  const [activeAction, setActiveAction] = useState<string | null>(null);
  const [companyOptions, setCompanyOptions] = useState<string[]>([]);
  const [companiesLoading, setCompaniesLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [lastResponse, setLastResponse] = useState<BooksResponse | null>(null);
  const [lastAction, setLastAction] = useState<string>("No action yet");
  const [templateFile, setTemplateFile] = useState<File | null>(null);
  const [templateLoading, setTemplateLoading] = useState(false);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [templateMessage, setTemplateMessage] = useState<string | null>(null);
  const [templateResults, setTemplateResults] = useState<TemplateSheetResult[] | null>(null);
  const [importedDeductionRows, setImportedDeductionRows] = useState<TemplateDeductionRow[]>([]);
  const [savedDeductionRows, setSavedDeductionRows] = useState<TemplateDeductionRow[]>([]);
  const [savedMeta, setSavedMeta] = useState<{ sourceFileName: string | null; updatedAt: string } | null>(null);
  const [loadingSavedRows, setLoadingSavedRows] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveMode, setSaveMode] = useState<SaveMode>("overwrite");
  const [approvalChecked, setApprovalChecked] = useState(false);
  const [approvalNotes, setApprovalNotes] = useState("");
  const [savingRows, setSavingRows] = useState(false);
  const [viewSearch, setViewSearch] = useState("");
  const [viewPan, setViewPan] = useState("");
  const [viewSection, setViewSection] = useState("");
  const [viewQuarter, setViewQuarter] = useState("ALL");
  const [viewFy, setViewFy] = useState(() => {
    const opts = buildTemplateFyOptions();
    return opts[1] ?? opts[0] ?? "";
  });
  const [viewAy, setViewAy] = useState(() => {
    const opts = buildTemplateFyOptions();
    return deriveAY(opts[1] ?? opts[0] ?? "");
  });
  const [viewReturnType, setViewReturnType] = useState<"ALL" | "24Q" | "26Q" | "27Q" | "27EQ">("ALL");
  const [viewPage, setViewPage] = useState(1);
  const [viewPageSize, setViewPageSize] = useState(25);
  const [summaryQuarter, setSummaryQuarter] = useState("ALL");
  const [summaryTopN, setSummaryTopN] = useState(10);
  const templateFyOptions = useMemo(() => buildTemplateFyOptions(), []);
  const [templateFy, setTemplateFy] = useState(() => {
    const opts = buildTemplateFyOptions();
    return opts[1] ?? opts[0] ?? "";
  });
  const [templateAy, setTemplateAy] = useState(() => {
    const opts = buildTemplateFyOptions();
    return deriveAY(opts[1] ?? opts[0] ?? "");
  });
  const [viewSortColumn, setViewSortColumn] = useState<string>("");
  const [viewSortDirection, setViewSortDirection] = useState<"asc" | "desc">("asc");
  const [viewColFilters, setViewColFilters] = useState<Record<string, string>>({});
  const [viewFilterAnchor, setViewFilterAnchor] = useState<{ col: string; el: HTMLElement } | null>(null);
  const [toleranceMin, setToleranceMin] = useState<string>("");
  const [toleranceMax, setToleranceMax] = useState<string>("");
  const [viewJumpColumn, setViewJumpColumn] = useState("");
  const viewTableRef = useRef<HTMLDivElement | null>(null);
  const viewHeaderRefs = useRef<Record<string, HTMLTableCellElement | null>>({});
  const isTableDraggingRef = useRef(false);
  const tableDragStartXRef = useRef(0);
  const tableDragStartScrollLeftRef = useRef(0);

  const headerCards = useMemo(
    () => [
      { label: "Host", value: `${settings.host}:${settings.port}`, icon: HubOutlinedIcon, color: "#1D4ED8" },
      { label: "Company", value: settings.companyName || "All companies", icon: DescriptionOutlinedIcon, color: "#0F766E" },
      { label: "Voucher filter", value: settings.voucherType || "Any type", icon: LocalOfferOutlinedIcon, color: "#7C3AED" }
    ],
    [settings.companyName, settings.host, settings.port, settings.voucherType]
  );

  useEffect(() => {
    let cancelled = false;

    const loadCompanies = async () => {
      setCompaniesLoading(true);
      try {
        const healthRes = await fetch(`${API_BASE_URL}/health`);
        if (!healthRes.ok) {
          return;
        }

          const res = await fetch(`${API_URL}/tally/companies`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              host: settings.host,
              port: settings.port
            })
          });
        const json = (await res.json()) as BooksResponse;
        if (!res.ok) {
          return;
        }

        const companies = json.companies ?? json.companiesFound ?? [];
        if (!cancelled) {
          setCompanyOptions(companies);
        }
      } catch {
        if (!cancelled) {
          setCompanyOptions([]);
        }
      } finally {
        if (!cancelled) {
          setCompaniesLoading(false);
        }
      }
    };

    loadCompanies();
    return () => {
      cancelled = true;
    };
  }, [settings.host, settings.port]);

  const canonicalRowJson = (row: TemplateDeductionRow) =>
    JSON.stringify(
      Object.fromEntries(
        Object.entries(row)
          .map(([k, v]) => [k.trim(), (v ?? "").trim()])
          .sort(([a], [b]) => a.localeCompare(b))
      )
    );

  const rowBusinessKey = (row: TemplateDeductionRow, fallbackIndex: number) => {
    const pan = row.PAN || "";
    const invoiceNo = row["Invoice number"] || "";
    const voucherRef = row["Voucher Ref no"] || "";
    const section = row["Section No"] || "";
    const amount = row["TDS Amount"] || "";
    const accountedDate = row["Accounted Date"] || "";
    const quarter = row.Quarter || "";
    const key = [pan, invoiceNo, voucherRef, section, amount, accountedDate, quarter].map((x) => x.trim().toUpperCase()).join("|");
    return key.replace(/\|+/g, "|").replace(/^\|+|\|+$/g, "") || `ROW-${fallbackIndex + 1}`;
  };

  const parseDeductionRowsFromSheet = (sheet: any, headerColumns: string[], headerRow: number) => {
    const output: TemplateDeductionRow[] = [];
    for (let rowNo = headerRow + 1; rowNo <= sheet.rowCount; rowNo += 1) {
      const row = sheet.getRow(rowNo);
      const item: TemplateDeductionRow = {};
      let hasAnyValue = false;
      for (let col = 1; col <= headerColumns.length; col += 1) {
        const key = headerColumns[col - 1];
        const value = row.getCell(col).text?.trim() ?? "";
        item[key] = value;
        if (value) hasAnyValue = true;
      }
      if (hasAnyValue) output.push(item);
    }
    return output;
  };

  const findHeaderColumnIndexes = (headerCells: Array<{ col: number; label: string }>) => {
    const normalizedHeaders = headerCells.map((item) => ({ col: item.col, key: normalizeColumn(item.label) }));
    const indexes: Partial<Record<(typeof requiredDeductionColumns)[number], number>> = {};

    for (const columnName of requiredDeductionColumns) {
      const aliases = deductionColumnAliases[columnName] ?? [columnName];
      const aliasMatches = aliases.map((alias) => normalizeColumn(alias));
      const hit = normalizedHeaders.find((header) => aliasMatches.includes(header.key));
      if (hit) {
        indexes[columnName] = hit.col;
      }
    }
    return indexes;
  };

  const parseRequiredDeductionRows = (sheet: any, headerRowNo: number) => {
    const headerCells: Array<{ col: number; label: string }> = [];
    const headerRow = sheet.getRow(headerRowNo);
    for (let col = 1; col <= 200; col += 1) {
      const value = headerRow.getCell(col).text?.trim();
      if (value) headerCells.push({ col, label: value });
      else if (col > 120) break;
    }

    const indexes = findHeaderColumnIndexes(headerCells);
    const missing = requiredDeductionColumns.filter((column) => !indexes[column]);
    if (missing.length) {
      throw new Error(`Missing required columns: ${missing.join(", ")}`);
    }

    const rows: TemplateDeductionRow[] = [];
    for (let rowNo = headerRowNo + 1; rowNo <= sheet.rowCount; rowNo += 1) {
      const row = sheet.getRow(rowNo);
      const mapped: TemplateDeductionRow = {};
      let hasAny = false;

      for (const columnName of requiredDeductionColumns) {
        const colIndex = indexes[columnName]!;
        const value = row.getCell(colIndex).text?.trim() ?? "";
        mapped[columnName] = value;
        if (value) hasAny = true;
      }

      for (const header of headerCells) {
        if (mapped[header.label] !== undefined) continue;
        const value = row.getCell(header.col).text?.trim() ?? "";
        mapped[header.label] = value;
        if (value) hasAny = true;
      }

      if (hasAny) rows.push(mapped);
    }
    return rows;
  };

  const downloadDeductionTemplate = async () => {
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(deductionImportSheetName);
    sheet.addRow([...requiredDeductionColumns]);
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.getRow(1).font = { bold: true };
    requiredDeductionColumns.forEach((_column, index) => {
      sheet.getColumn(index + 1).width = 22;
    });
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "deduction-details-import-template.xlsx";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const loadSavedDeductionDetails = async (opts?: { fy?: string; quarter?: string; returnType?: string }) => {
    if (!ready) {
      setSavedDeductionRows([]);
      setSavedMeta(null);
      return;
    }
    setLoadingSavedRows(true);
    try {
      const params: Record<string, string> = {};
      const fy = opts?.fy ?? viewFy;
      const qtr = opts?.quarter ?? viewQuarter;
      const rt = opts?.returnType ?? viewReturnType;
      if (fy) params.financialYear = fy;
      if (qtr && qtr !== "ALL") params.quarter = qtr;
      if (rt && rt !== "ALL") params.returnType = rt;
      const qs = new URLSearchParams(params).toString();
      const url = qs ? `/tds-template/deduction-details?${qs}` : "/tds-template/deduction-details";
      const result = await apiClient.get(url);
      const payload = result.data as {
        record?: { sourceFileName?: string | null; updatedAt?: string } | null;
        rows?: Array<Record<string, unknown>>;
      };
      const rows = Array.isArray(payload.rows)
        ? payload.rows.map((row) =>
            Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value == null ? "" : String(value)]))
          )
        : [];
      setSavedDeductionRows(rows);
      setSavedMeta(
        payload.record?.updatedAt
          ? {
              sourceFileName: payload.record.sourceFileName ?? null,
              updatedAt: payload.record.updatedAt
            }
          : null
      );
    } catch (cause) {
      setTemplateError(cause instanceof Error ? cause.message : "Failed to load saved deduction details.");
    } finally {
      setLoadingSavedRows(false);
    }
  };

  useEffect(() => {
    if (subModule !== "tdsTemplate" && subModule !== "view") return;
    void loadSavedDeductionDetails();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subModule, ready, viewFy, viewQuarter, viewReturnType]);

  const runAction = async (actionKey: string) => {
    const action = actions.find((item) => item.key === actionKey);
    if (!action) return;
    if (action.requiresDates && (!settings.fromDate || !settings.toDate)) {
      setError("fromDate and toDate are required for voucher export");
      return;
    }

    setActiveAction(actionKey);
    setError(null);
    setMessage(null);
    try {
      const healthRes = await fetch(`${API_BASE_URL}/health`);
      if (!healthRes.ok) {
        throw new Error(`Backend is unavailable at ${API_BASE_URL}. Start the API server first.`);
      }

      const res = await fetch(`${API_URL}${action.endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings)
      });
      const json = (await res.json()) as BooksResponse;
      if (!res.ok) throw new Error(json?.error ?? json?.message ?? `${action.label} failed`);
      setLastResponse(json);
      setLastAction(action.label);
      if (json.companies?.length) {
        setCompanyOptions(json.companies);
      } else if (json.companiesFound?.length) {
        setCompanyOptions(json.companiesFound);
      }
      setMessage(
        actionKey === "test"
          ? `Connected to Tally. ${json.companiesFound?.length ?? 0} companies detected.`
          : actionKey === "sync"
            ? `Sync completed. ${json.summary ? Object.values(json.summary).reduce((sum, value) => sum + Number(value ?? 0), 0) : 0} records processed.`
            : `${action.label} completed with ${(json.count ?? json.items?.length ?? 0).toString()} rows.`
      );
    } catch (cause) {
      const messageText = cause instanceof Error ? cause.message : `${action.label} failed`;
      setError(
        messageText.includes("fetch")
          ? `Could not reach the API backend at ${API_BASE_URL}. Start the backend and try again.`
          : messageText
      );
    } finally {
      setActiveAction(null);
    }
  };

  const summary = lastResponse?.summary;
  const summaryMetrics = useMemo(() => {
    const rows = savedDeductionRows || [];
    const totalRows = rows.length;
    const parseAmount = (v: unknown) => {
      if (v == null) return 0;
      const s = String(v).replace(/[^0-9.\-]/g, "");
      const n = Number(s);
      return Number.isFinite(n) ? n : 0;
    };
    const totalTds = rows.reduce((s, r) => s + parseAmount(r["TDS Amount"] ?? r["TDS amount considered for filing"] ?? r["TDS amount calculated"] ?? 0), 0);
    const bySection = new Map<string, { count: number; tds: number }>();
    const byPan = new Map<string, { name: string; count: number; tds: number }>();
    for (const r of rows) {
      const section = (r["Section No"] ?? r.Section ?? "") as string;
      const pan = (r.PAN ?? "") as string;
      const name = (r["Deductee name"] ?? r["Deductee Name"] ?? "") as string;
      const amt = parseAmount(r["TDS Amount"] ?? r["TDS amount considered for filing"] ?? r["TDS amount calculated"] ?? 0);
      const secKey = section || "(none)";
      const prevSec = bySection.get(secKey) ?? { count: 0, tds: 0 };
      prevSec.count += 1;
      prevSec.tds += amt;
      bySection.set(secKey, prevSec);

      const panKey = pan || name || "(unknown)";
      const prevPan = byPan.get(panKey) ?? { name, count: 0, tds: 0 };
      prevPan.count += 1;
      prevPan.tds += amt;
      byPan.set(panKey, prevPan);
    }

    const bySectionArr = Array.from(bySection.entries()).map(([section, v]) => ({ section, count: v.count, tds: v.tds }));
    bySectionArr.sort((a, b) => b.tds - a.tds);
    const topDeductees = Array.from(byPan.entries())
      .map(([pan, v]) => ({ pan, name: v.name, count: v.count, tds: v.tds }))
      .sort((a, b) => b.tds - a.tds);

    return { totalRows, totalTds, bySection: bySectionArr, topDeductees };
  }, [savedDeductionRows]);
  const templateSummary = useMemo(() => {
    if (!templateResults?.length) return null;
    const fullMatch = templateResults.filter((item) => item.found && item.missingColumns.length === 0).length;
    return { fullMatch, total: templateResults.length };
  }, [templateResults]);

  const diffRows = useMemo<DiffRow[]>(() => {
    if (!importedDeductionRows.length) return [];

    const oldMap = new Map<string, TemplateDeductionRow>();
    const newMap = new Map<string, TemplateDeductionRow>();

    savedDeductionRows.forEach((row, index) => oldMap.set(rowBusinessKey(row, index), row));
    importedDeductionRows.forEach((row, index) => newMap.set(rowBusinessKey(row, index), row));

    const diffs: DiffRow[] = [];
    for (const [key, newRow] of newMap.entries()) {
      const oldRow = oldMap.get(key);
      if (!oldRow) {
        diffs.push({ key, changeType: "added", oldRow: null, newRow });
        continue;
      }
      if (canonicalRowJson(oldRow) !== canonicalRowJson(newRow)) {
        diffs.push({ key, changeType: "updated", oldRow, newRow });
      }
    }

    for (const [key, oldRow] of oldMap.entries()) {
      if (!newMap.has(key)) {
        diffs.push({ key, changeType: "removed", oldRow, newRow: null });
      }
    }
    return diffs;
  }, [importedDeductionRows, savedDeductionRows]);

  const diffSummary = useMemo(() => {
    const added = diffRows.filter((row) => row.changeType === "added").length;
    const updated = diffRows.filter((row) => row.changeType === "updated").length;
    const removed = diffRows.filter((row) => row.changeType === "removed").length;
    return { added, updated, removed, total: diffRows.length };
  }, [diffRows]);

  const viewQuarterOptions = useMemo(() => {
    const quarters = Array.from(new Set(savedDeductionRows.map((row) => (row.Quarter ?? "").trim()).filter(Boolean))).sort();
    return ["ALL", ...quarters];
  }, [savedDeductionRows]);

  const viewColumns = useMemo<string[]>(
    () => [
      "Deductee name",
      "PAN",
      "Section No",
      "Accounted Date",
      "Voucher Ref no",
      "Expense Head",
      "Invoice date",
      "Invoice number",
      "Taxable amount",
      "GST",
      "Others",
      "Total Invoice value",
      "TDS Rate",
      "TDS Amount",
      "Quarter",
      "FY (FILING)"
    ],
    []
  );

  const resolveViewCell = (row: TemplateDeductionRow, column: string) => {
    const aliases = viewColumnAliasMap[column] ?? [column];
    for (const alias of aliases) {
      const value = row[alias];
      if (value !== undefined && value !== null && String(value).trim() !== "") return String(value);
    }
    return row[column] ?? "";
  };

  const scrollToViewColumn = (column: string) => {
    const headerCell = viewHeaderRefs.current[column];
    if (!headerCell) return;
    headerCell.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
  };

  const handleTableMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.currentTarget;
    isTableDraggingRef.current = true;
    tableDragStartXRef.current = event.clientX;
    tableDragStartScrollLeftRef.current = target.scrollLeft;
    target.style.cursor = "grabbing";
    target.style.userSelect = "none";
    event.preventDefault();
  };

  const handleTableMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!isTableDraggingRef.current) return;
    const target = event.currentTarget;
    const delta = event.clientX - tableDragStartXRef.current;
    target.scrollLeft = tableDragStartScrollLeftRef.current - delta;
  };

  const stopTableDragging = () => {
    if (!isTableDraggingRef.current) return;
    isTableDraggingRef.current = false;
    if (!viewTableRef.current) return;
    viewTableRef.current.style.cursor = "grab";
    viewTableRef.current.style.removeProperty("user-select");
  };

  const exportViewToExcel = async () => {
    try {
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Deduction Details");
      const headerRow = ws.addRow(viewColumns);
      headerRow.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D4ED8" } };
        cell.alignment = { vertical: "middle", horizontal: "left" };
      });
      viewFilteredAndSortedRows.forEach((row) => {
        ws.addRow(viewColumns.map((col) => formatViewCell(col, resolveViewCell(row, col) || "")));
      });
      ws.columns.forEach((col) => { col.width = 22; });
      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `deduction-details-${templateFy || "export"}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setTemplateError("Failed to export Excel. Please try again.");
    }
  };

  const exportViewToPdf = () => {
    const win = window.open("", "_blank");
    if (!win) { setTemplateError("Popup blocked. Please allow popups to export PDF."); return; }
    const tableRows = viewFilteredAndSortedRows
      .map((row, i) => `<tr style="background:${i % 2 === 0 ? "#F0F7FF" : "#fff"}">${viewColumns.map((col) => `<td>${formatViewCell(col, resolveViewCell(row, col) || "")}</td>`).join("")}</tr>`)
      .join("");
    const html = `<!DOCTYPE html><html><head><title>Deduction Details — ${templateFy}</title>
      <style>
        body{font-family:Arial,sans-serif;font-size:8px;margin:12px}
        h3{font-size:12px;margin-bottom:8px;color:#1D4ED8}
        table{border-collapse:collapse;width:100%}
        th{background:#1D4ED8;color:#fff;padding:5px 6px;font-size:7.5px;text-transform:uppercase;text-align:left;white-space:nowrap}
        td{border-bottom:1px solid #E2E8F0;padding:3px 6px;white-space:nowrap}
        @media print{@page{size:landscape;margin:8mm}}
      </style></head>
      <body><h3>Deduction Details — ${templateFy} (${viewFilteredAndSortedRows.length} rows)</h3>
      <table><thead><tr>${viewColumns.map((c) => `<th>${c}</th>`).join("")}</tr></thead>
      <tbody>${tableRows}</tbody></table></body></html>`;
    win.document.write(html);
    win.document.close();
    win.print();
  };

  const viewFilteredAndSortedRows = useMemo(() => {
    const search = viewSearch.trim().toLowerCase();
    const pan = viewPan.trim().toLowerCase();
    const section = viewSection.trim().toLowerCase();
    
    let filtered = savedDeductionRows.filter((row) => {
      if (viewQuarter !== "ALL" && (row.Quarter ?? "").trim() !== viewQuarter) return false;
      if (pan && !(row.PAN ?? "").toLowerCase().includes(pan)) return false;
      if (section && !(row["Section No"] ?? "").toLowerCase().includes(section)) return false;
      if (search) {
        const haystack = viewColumns.map((column) => resolveViewCell(row, column)).join(" ").toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });

    const activeColFilters = Object.entries(viewColFilters).filter(([, s]) => s.trim() !== "");
    if (activeColFilters.length) {
      filtered = filtered.filter((row) =>
        activeColFilters.every(([col, search]) =>
          resolveViewCell(row, col).toLowerCase().includes(search.trim().toLowerCase())
        )
      );
    }

    if (viewSortColumn && viewColumns.includes(viewSortColumn)) {
      filtered.sort((a, b) => {
        const aVal = resolveViewCell(a, viewSortColumn) || "";
        const bVal = resolveViewCell(b, viewSortColumn) || "";
        const aNum = Number(aVal.replace(/[^0-9.\-]/g, ""));
        const bNum = Number(bVal.replace(/[^0-9.\-]/g, ""));
        const bothNumeric = Number.isFinite(aNum) && Number.isFinite(bNum);
        const result = bothNumeric
          ? aNum - bNum
          : String(aVal).localeCompare(String(bVal), undefined, { numeric: true, sensitivity: "base" });
        return viewSortDirection === "asc" ? result : -result;
      });
    }

    return filtered;
  }, [savedDeductionRows, viewQuarter, viewPan, viewSection, viewSearch, viewColumns, viewSortColumn, viewSortDirection, viewColFilters]);

  const viewTotalPages = Math.max(1, Math.ceil(viewFilteredAndSortedRows.length / viewPageSize));
  const viewCurrentPage = Math.min(viewPage, viewTotalPages);
  const viewPageRows = useMemo(() => {
    const start = (viewCurrentPage - 1) * viewPageSize;
    return viewFilteredAndSortedRows.slice(start, start + viewPageSize);
  }, [viewFilteredAndSortedRows, viewCurrentPage, viewPageSize]);

  useEffect(() => {
    setViewPage(1);
  }, [viewSearch, viewPan, viewSection, viewQuarter, viewPageSize, viewSortColumn, viewSortDirection, viewColFilters]);

  useEffect(() => {
    if (!viewColumns.length) return;
    if (viewJumpColumn && viewColumns.includes(viewJumpColumn)) return;
    setViewJumpColumn(viewColumns[0]);
  }, [viewColumns, viewJumpColumn]);

  const normalizeColumn = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

  const importTemplateWorkbook = async () => {
    if (!templateFile) {
      setTemplateError("Please choose an Excel template file first.");
      return;
    }

    setTemplateLoading(true);
    setTemplateError(null);
    setTemplateMessage(null);
    setTemplateResults(null);
    setImportedDeductionRows([]);
    setApprovalChecked(false);
    setApprovalNotes("");

    try {
      const ExcelJS = (await import("exceljs")).default;
      const workbook = new ExcelJS.Workbook();
      const buffer = await templateFile.arrayBuffer();
      await workbook.xlsx.load(buffer);

      const checks = templateSheetSpecs.map((spec) => {
        const sheet = workbook.getWorksheet(spec.sheetName);
        if (!sheet) {
          return {
            sheetName: spec.sheetName,
            found: false,
            headerRow: spec.headerRow,
            expectedCount: spec.columns.length,
            actualColumns: [],
            missingColumns: spec.columns,
            matchedCount: 0
          } as TemplateSheetResult;
        }

        const row = sheet.getRow(spec.headerRow);
        const actualColumns: string[] = [];
        for (let col = 1; col <= 120; col += 1) {
          const value = row.getCell(col).text?.trim();
          if (value) actualColumns.push(value);
        }

        const normalizedActual = new Set(actualColumns.map(normalizeColumn));
        const missingColumns = spec.columns.filter((expected) => !normalizedActual.has(normalizeColumn(expected)));

        return {
          sheetName: spec.sheetName,
          found: true,
          headerRow: spec.headerRow,
          expectedCount: spec.columns.length,
          actualColumns,
          missingColumns,
          matchedCount: spec.columns.length - missingColumns.length
        } as TemplateSheetResult;
      });

      setTemplateResults(checks);
      const deductionSheet =
        workbook.getWorksheet(deductionImportSheetName) ??
        workbook.getWorksheet(deductionSheetName) ??
        workbook.worksheets.find((sheet) => normalizeColumn(sheet.name).includes("deduction")) ??
        workbook.worksheets[0];

      if (!deductionSheet) {
        throw new Error("No worksheet found in the uploaded file.");
      }

      const rows = parseRequiredDeductionRows(deductionSheet, 1);

      if (templateFy) {
        const mismatchedRows = rows.filter((row) => {
          const rowFy = (row["FY (FILING)"] ?? "").trim();
          return rowFy !== "" && rowFy !== templateFy;
        });
        if (mismatchedRows.length > 0) {
          const uniqueFys = [...new Set(mismatchedRows.map((r) => r["FY (FILING)"]))].slice(0, 3).join(", ");
          throw new Error(
            `FY (FILING) mismatch: ${mismatchedRows.length} row(s) contain FY "${uniqueFys}" but selected Financial Year is "${templateFy}". Please select the correct Financial Year or fix the file.`
          );
        }
      }

      setImportedDeductionRows(rows);
      setTemplateMessage(`Imported ${rows.length.toLocaleString("en-IN")} deduction detail rows from ${templateFile.name}.`);
    } catch (cause) {
      setTemplateError(cause instanceof Error ? cause.message : "Failed to read the template file.");
    } finally {
      setTemplateLoading(false);
    }
  };

  const persistDeductionDetails = async () => {
    if (!ready) {
      setTemplateError("Select workspace and client before saving deduction details.");
      return;
    }
    if (!importedDeductionRows.length) {
      setTemplateError("Import deduction details before saving.");
      return;
    }
    setSavingRows(true);
    setTemplateError(null);
    setTemplateMessage(null);
    try {
      const modeToUse: SaveMode | undefined = savedDeductionRows.length ? saveMode : undefined;
      const result = await apiClient.post("/tds-template/deduction-details/save", {
        mode: modeToUse,
        sourceFileName: templateFile?.name ?? null,
        approval: { approved: true, notes: approvalNotes || null },
        rows: importedDeductionRows
      });
      const payload = result.data as { mode?: string; record?: { rowCount?: number } };
      setTemplateMessage(
        payload.mode === "append"
          ? `Changes approved and appended. Saved rows: ${(payload.record?.rowCount ?? importedDeductionRows.length).toLocaleString("en-IN")}.`
          : `Changes approved and saved. Saved rows: ${(payload.record?.rowCount ?? importedDeductionRows.length).toLocaleString("en-IN")}.`
      );
      setSaveDialogOpen(false);
      await loadSavedDeductionDetails();
    } catch (cause) {
      const messageText = cause instanceof Error ? cause.message : "Failed to save deduction details.";
      setTemplateError(messageText);
    } finally {
      setSavingRows(false);
    }
  };

  return (
    <Box
      className="vfx-pop"
      sx={{
        position: "relative",
        display: "grid",
        gap: 2.2,
        px: { xs: 0.2, md: 0.6 },
        "--page-bg": isDark ? "#080D1C" : "#F3F6FC",
        "--surface": isDark ? "rgba(15, 23, 42, 0.84)" : "rgba(255,255,255,0.92)",
        "--surface-soft": isDark ? "rgba(30, 41, 59, 0.72)" : "rgba(248,250,252,0.95)",
        "--stroke": isDark ? "rgba(148, 163, 184, 0.24)" : "rgba(148, 163, 184, 0.32)",
        "--text-main": isDark ? "#E5E7EB" : "#0F172A",
        "--text-sub": isDark ? "#94A3B8" : "#475569",
        "&::before, &::after": {
          content: "\"\"",
          position: "fixed",
          width: { xs: 180, md: 280 },
          height: { xs: 180, md: 280 },
          borderRadius: "50%",
          zIndex: 0,
          pointerEvents: "none",
          filter: "blur(28px)",
          opacity: isDark ? 0.22 : 0.34,
          animation: `${pulseShift} 8s ease-in-out infinite`
        },
        "&::before": {
          right: { xs: -30, md: 40 },
          top: { xs: 120, md: 120 },
          bgcolor: isDark ? "#1D4ED8" : "#93C5FD"
        },
        "&::after": {
          left: { xs: -40, md: 10 },
          top: { xs: 300, md: 420 },
          bgcolor: isDark ? "#0F766E" : "#99F6E4",
          animationDelay: "1.8s"
        },
        "& > *": { position: "relative", zIndex: 1, animation: `${floatIn} 420ms ease both` },
        "& .MuiPaper-root": {
          backdropFilter: "blur(10px)",
          background: "var(--surface)",
          borderColor: "var(--stroke)",
          transition: "all 220ms ease"
        },
        "& .MuiButton-root": {
          transition: "transform 180ms ease, box-shadow 180ms ease, background-color 180ms ease",
          "&:hover": {
            transform: "translateY(-1px)"
          }
        }
      }}
    >
     
      <Stack direction={{ xs: "column", md: "row" }} spacing={1.4} sx={{ justifyContent: "space-between", alignItems: { md: "center" } }}>
            <Stack direction="row" spacing={1.1} alignItems="center" sx={{ flexWrap: "wrap" }}>
              
              
            </Stack>
          
          </Stack>
          <Typography variant="h4" sx={{ mt: 1.2, fontWeight: 950, letterSpacing: -0.8, color: "var(--text-main)" }}>
            Books Data Control Center
          </Typography>
          
          <Stack direction="row" spacing={1} sx={{ mt: 2, flexWrap: "wrap" }}>
            <Button variant={subModule === "launcher" ? "contained" : "outlined"} startIcon={<ViewSidebarRoundedIcon />} onClick={() => setSubModule("launcher")}>
              Launcher
            </Button>
            <Button variant={subModule === "getTally" ? "contained" : "outlined"} onClick={() => setSubModule("getTally")}>
              GET TALLY
            </Button>
            <Button variant={subModule === "tdsTemplate" ? "contained" : "outlined"} onClick={() => setSubModule("tdsTemplate")}>
              TDS Template/Workings
            </Button>
            <Button variant={subModule === "summary" ? "contained" : "outlined"} onClick={() => setSubModule("summary")}>
              Summary
            </Button>
            <Button variant={subModule === "view" ? "contained" : "outlined"} onClick={() => setSubModule("view")}>
              View
            </Button>
          </Stack>
        
     

      {subModule === "launcher" ? (
        
          
            
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr", lg: "1fr 1fr 1fr" }, gap: 1.3 }}>
              {[
                {
                  chip: "SUB MODULE 01",
                  title: "GET TALLY",
                  description: "Run test connection, fetch ledgers, stock items, groups, voucher types, vouchers, and full sync.",
                  c1: "rgba(59,130,246,0.18)",
                  c2: "rgba(16,185,129,0.14)",
                  action: () => setSubModule("getTally"),
                  buttonColor: "primary" as const
                },
                {
                  chip: "SUB MODULE 02",
                  title: "TDS Template",
                  description: "Import Excel template, inspect diffs, and push approved deduction data to database.",
                  c1: "rgba(16,185,129,0.18)",
                  c2: "rgba(59,130,246,0.12)",
                  action: () => setSubModule("tdsTemplate"),
                  buttonColor: "secondary" as const
                },
                {
                  chip: "SUB MODULE 03",
                  title: "View",
                  description: "Query, filter, sort, and inspect saved deduction records with wide-table navigation.",
                  c1: "rgba(59,130,246,0.14)",
                  c2: "rgba(14,165,233,0.12)",
                  action: () => setSubModule("view"),
                  buttonColor: "success" as const
                }
              ].map((item) => (
                <Paper
                  key={item.title}
                  variant="outlined"
                  sx={{
                    p: 1.8,
                    borderRadius: 3.2,
                    borderColor: "var(--stroke)",
                    background: `linear-gradient(148deg, ${item.c1}, ${item.c2})`,
                    boxShadow: isDark ? "0 10px 30px rgba(0,0,0,0.2)" : "0 10px 22px rgba(15,23,42,0.08)",
                    "&:hover": { transform: "translateY(-3px)" }
                  }}
                >
                  <Stack spacing={1}>
                    <Chip label={item.chip} size="small" sx={{ width: "fit-content", fontWeight: 800, bgcolor: "rgba(255,255,255,0.35)" }} />
                    <Typography sx={{ fontWeight: 900, fontSize: "1.12rem", color: "var(--text-main)" }}>{item.title}</Typography>
                    <Typography variant="body2" sx={{ color: "var(--text-sub)", minHeight: 46 }}>
                      {item.description}
                    </Typography>
                    <Button variant="contained" color={item.buttonColor} onClick={item.action} sx={{ width: "fit-content" }}>
                      Open {item.title}
                    </Button>
                  </Stack>
                </Paper>
              ))}
            </Box>
         
       
      ) : null}

      {subModule === "summary" ? (
        <GlassCard>
          <CardContent sx={{ p: 3, display: "grid", gap: 1.4 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
              <Chip label="SUB MODULE 04" size="small" sx={{ fontWeight: 800, width: "fit-content" }} />
              <Typography sx={{ fontWeight: 900 }}>Summary</Typography>
            </Stack>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Interactive summary of Books / TDS data: totals, top deductees, and breakdowns.
            </Typography>

            <Grid container spacing={1} alignItems="center">
              <Grid item xs={12} sm={6} md={3}>
                <TextField size="small" select fullWidth label="Quarter" value={summaryQuarter} onChange={(e) => setSummaryQuarter(e.target.value)}>
                  {["ALL", ...viewQuarterOptions.filter((q) => q !== "ALL")].map((value) => (
                    <MenuItem key={value} value={value}>
                      {value}
                    </MenuItem>
                  ))}
                </TextField>
              </Grid>
              <Grid item xs={12} sm={6} md={3}>
                <TextField size="small" fullWidth label="Top N" type="number" value={String(summaryTopN)} onChange={(e) => setSummaryTopN(Math.max(1, Number(e.target.value) || 1))} />
              </Grid>
              <Grid item xs={12} md={6} sx={{ textAlign: { xs: "left", md: "right" } }}>
                <Stack direction="row" spacing={1} sx={{ justifyContent: { md: "flex-end" } }}>
                  <Button variant="outlined" onClick={() => { setSummaryQuarter("ALL"); setSummaryTopN(10); }}>
                    Reset
                  </Button>
                </Stack>
              </Grid>
            </Grid>

            <Grid container spacing={2} sx={{ mt: 1 }}>
              <Grid item xs={12} md={4}>
                <Box sx={{ p: 2, border: `1px solid ${borderColor}`, borderRadius: 1.5, bgcolor: softPanel }}>
                  <Typography variant="caption" sx={{ color: textMuted }}>Rows</Typography>
                  <Typography sx={{ fontSize: 28, fontWeight: 900 }}>{summaryMetrics.totalRows.toLocaleString("en-IN")}</Typography>
                  <Typography variant="caption" sx={{ color: textMuted }}>Total TDS</Typography>
                  <Typography sx={{ fontSize: 20, fontWeight: 900, color: "#0F766E" }}>₹{summaryMetrics.totalTds.toLocaleString("en-IN")}</Typography>
                </Box>
              </Grid>

              <Grid item xs={12} md={8}>
                <Box sx={{ p: 2, border: `1px solid ${borderColor}`, borderRadius: 1.5, bgcolor: softPanel }}>
                  <Typography sx={{ fontWeight: 900, mb: 1 }}>Top Sections by TDS</Typography>
                  <Box sx={{ display: "grid", gap: 1 }}>
                    {summaryMetrics.bySection.slice(0, summaryTopN).map((s) => {
                      const pct = summaryMetrics.totalTds ? Math.min(100, Math.round((s.tds / summaryMetrics.totalTds) * 100)) : 0;
                      return (
                        <Box key={s.section} sx={{ display: "flex", gap: 1, alignItems: "center" }}>
                          <Box sx={{ width: 160, fontWeight: 700 }}>{s.section}</Box>
                          <Box sx={{ flex: 1, bgcolor: isDark ? "rgba(51,65,85,0.7)" : "#F1F5F9", height: 18, borderRadius: 1, overflow: "hidden" }}>
                            <Box sx={{ height: "100%", width: `${pct}%`, bgcolor: "#3B82F6" }} />
                          </Box>
                          <Box sx={{ width: 120, textAlign: "right", fontWeight: 800 }}>₹{s.tds.toLocaleString("en-IN")}</Box>
                        </Box>
                      );
                    })}
                  </Box>
                </Box>
              </Grid>
            </Grid>

            <Grid container spacing={2} sx={{ mt: 1 }}>
              <Grid item xs={12} md={6}>
                <Box sx={{ p: 2, border: `1px solid ${borderColor}`, borderRadius: 1.5, bgcolor: softPanel }}>
                  <Typography sx={{ fontWeight: 900, mb: 1 }}>Top Deductees</Typography>
                  <Box sx={{ maxHeight: 280, overflow: "auto" }}>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell sx={{ fontWeight: 900 }}>PAN / Key</TableCell>
                          <TableCell sx={{ fontWeight: 900 }}>Name</TableCell>
                          <TableCell sx={{ fontWeight: 900 }}>Count</TableCell>
                          <TableCell sx={{ fontWeight: 900 }}>TDS</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {summaryMetrics.topDeductees.slice(0, summaryTopN).map((d) => (
                          <TableRow key={d.pan}>
                            <TableCell>{d.pan}</TableCell>
                            <TableCell>{d.name || "-"}</TableCell>
                            <TableCell>{d.count}</TableCell>
                            <TableCell>₹{d.tds.toLocaleString("en-IN")}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Box>
                </Box>
              </Grid>

              <Grid item xs={12} md={6}>
                <Box sx={{ p: 2, border: `1px solid ${borderColor}`, borderRadius: 1.5, bgcolor: softPanel }}>
                  <Typography sx={{ fontWeight: 900, mb: 1 }}>Notes / Actions</Typography>
                  <Typography variant="body2" sx={{ color: textMuted }}>
                    Use the filters above to narrow the dataset. These lightweight charts are intended for quick inspection; you can export data from the TDS Template view for deeper analysis.
                  </Typography>
                </Box>
              </Grid>
            </Grid>

            <Stack direction="row" spacing={1.2} sx={{ mt: 1 }}>
              <Button variant="contained" onClick={() => setSubModule("launcher")}>Back to Launcher</Button>
              <Button variant="outlined" onClick={() => setSubModule("view")}>Open View</Button>
            </Stack>
          </CardContent>
        </GlassCard>
      ) : null}

      {subModule === "getTally" ? (
        <>
          {activeAction ? <LinearProgress /> : null}
          {message ? <Alert severity="success">{message}</Alert> : null}
          {error ? <Alert severity="error">{error}</Alert> : null}

          <Stack direction="row" spacing={1.2} sx={{ flexWrap: "wrap" }}>
            <Button variant="contained" startIcon={<CheckCircleOutlineOutlinedIcon />} onClick={() => runAction("test")} disabled={activeAction !== null}>
              Test Connection
            </Button>
            <Button variant="outlined" startIcon={<CloudSyncOutlinedIcon />} onClick={() => runAction("sync")} disabled={activeAction !== null}>
              Sync All
            </Button>
          </Stack>

          <Grid container spacing={2}>
            <Grid item xs={12} lg={8}>
              <GlassCard sx={{ height: "100%" }}>
                <CardContent sx={{ p: 3, display: "grid", gap: 2 }}>
                  <Typography sx={{ fontWeight: 900 }}>Tally connection settings</Typography>
                  <Grid container spacing={2}>
                    <Grid item xs={12} md={4}>
                      <TextField
                        label="Host"
                        fullWidth
                        value={settings.host}
                        onChange={(e) => setSettings((prev) => ({ ...prev, host: e.target.value }))}
                        helperText="Defaults to 127.0.0.1"
                      />
                    </Grid>
                    <Grid item xs={12} md={2}>
                      <TextField
                        label="Port"
                        fullWidth
                        value={settings.port}
                        onChange={(e) => setSettings((prev) => ({ ...prev, port: e.target.value }))}
                        helperText="Defaults to 9000"
                      />
                    </Grid>
                    <Grid item xs={12} md={6}>
                      <TextField
                        label="Company Name"
                        select
                        fullWidth
                        value={settings.companyName}
                        onChange={(e) => setSettings((prev) => ({ ...prev, companyName: e.target.value }))}
                        helperText={
                          companiesLoading
                            ? "Loading companies from Tally..."
                            : companyOptions.length
                              ? `${companyOptions.length} ${companyOptions.length === 1 ? "company" : "companies"} detected in Tally`
                              : "No companies were returned by Tally. Leave this blank for all companies or refresh the list."
                        }
                      >
                        <MenuItem value="">
                          <em>All companies</em>
                        </MenuItem>
                        {companyOptions.map((company) => (
                          <MenuItem key={company} value={company}>
                            {company}
                          </MenuItem>
                        ))}
                      </TextField>
                      {companiesLoading ? <CircularProgress size={16} sx={{ mt: 1 }} /> : null}
                    </Grid>
                    <Grid item xs={12} md={4}>
                      <TextField
                        label="From Date"
                        type="date"
                        fullWidth
                        InputLabelProps={{ shrink: true }}
                        value={settings.fromDate}
                        onChange={(e) => setSettings((prev) => ({ ...prev, fromDate: e.target.value }))}
                      />
                    </Grid>
                    <Grid item xs={12} md={4}>
                      <TextField
                        label="To Date"
                        type="date"
                        fullWidth
                        InputLabelProps={{ shrink: true }}
                        value={settings.toDate}
                        onChange={(e) => setSettings((prev) => ({ ...prev, toDate: e.target.value }))}
                      />
                    </Grid>
                    <Grid item xs={12} md={4}>
                      <TextField
                        label="Voucher Type"
                        fullWidth
                        value={settings.voucherType}
                        onChange={(e) => setSettings((prev) => ({ ...prev, voucherType: e.target.value }))}
                        helperText="Optional filter for voucher export"
                      />
                    </Grid>
                  </Grid>

                  <Grid container spacing={1.2}>
                    {actions.map((action) => (
                      <Grid item xs={12} sm={6} md={4} key={action.key}>
                        <Button
                          fullWidth
                          variant={action.key === "sync" ? "contained" : "outlined"}
                          onClick={() => runAction(action.key)}
                          disabled={activeAction !== null}
                          sx={{ py: 1.2 }}
                        >
                          {action.label}
                        </Button>
                      </Grid>
                    ))}
                  </Grid>
                </CardContent>
              </GlassCard>
            </Grid>

            <Grid item xs={12} lg={4}>
              <GlassCard sx={{ height: "100%" }}>
                <CardContent sx={{ p: 3, display: "grid", gap: 1.6 }}>
                  <Typography sx={{ fontWeight: 900 }}>Current snapshot</Typography>
                  {headerCards.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Box
                        key={item.label}
                        sx={{
                          p: 1.4,
                          borderRadius: 2,
                          border: "1px solid #E6EBF2",
                          display: "flex",
                          gap: 1.2,
                          alignItems: "center"
                        }}
                      >
                        <Box sx={{ width: 38, height: 38, borderRadius: 2, display: "grid", placeItems: "center", bgcolor: "rgba(29,78,216,0.08)" }}>
                          <Icon fontSize="small" sx={{ color: item.color }} />
                        </Box>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 800, letterSpacing: 0.9 }}>
                            {item.label}
                          </Typography>
                          <Typography sx={{ fontWeight: 800, wordBreak: "break-word" }}>{item.value}</Typography>
                        </Box>
                      </Box>
                    );
                  })}

                  <Box sx={{ display: "grid", gap: 1 }}>
                    <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 900, letterSpacing: 1 }}>
                      LAST ACTION
                    </Typography>
                    <Typography sx={{ fontWeight: 800 }}>{lastAction}</Typography>
                  </Box>
                </CardContent>
              </GlassCard>
            </Grid>
          </Grid>

          {summary ? (
            <GlassCard>
              <CardContent sx={{ p: 3 }}>
                <Typography sx={{ fontWeight: 900, mb: 1.4 }}>Sync summary</Typography>
                <Grid container spacing={2}>
                  {[
                    { label: "Ledgers", value: summary.ledgers ?? 0, icon: StorageOutlinedIcon, color: "#1D4ED8" },
                    { label: "Stock Items", value: summary.stockItems ?? 0, icon: Inventory2OutlinedIcon, color: "#0F766E" },
                    { label: "Groups", value: summary.groups ?? 0, icon: HubOutlinedIcon, color: "#F97316" },
                    { label: "Voucher Types", value: summary.voucherTypes ?? 0, icon: LocalOfferOutlinedIcon, color: "#7C3AED" },
                    { label: "Vouchers", value: summary.vouchers ?? 0, icon: ReceiptLongOutlinedIcon, color: "#16A34A" }
                  ].map((item) => {
                    const Icon = item.icon;
                    return (
                      <Grid item xs={12} sm={6} md={4} lg={2} key={item.label}>
                        <Box
                          sx={{
                            p: 2,
                            borderRadius: 2,
                            border: "1px solid #E6EBF2",
                            display: "grid",
                            gap: 0.8,
                            minHeight: 132
                          }}
                        >
                          <Box sx={{ width: 40, height: 40, borderRadius: 2, display: "grid", placeItems: "center", bgcolor: `${item.color}14`, color: item.color }}>
                            <Icon fontSize="small" />
                          </Box>
                          <Typography variant="body2" sx={{ color: "text.secondary" }}>
                            {item.label}
                          </Typography>
                          <Typography variant="h6" sx={{ fontWeight: 950, color: item.color }}>
                            {Number(item.value).toLocaleString("en-IN")}
                          </Typography>
                        </Box>
                      </Grid>
                    );
                  })}
                </Grid>
              </CardContent>
            </GlassCard>
          ) : null}

          {lastResponse?.rawSnippet ? (
            <GlassCard>
              <CardContent sx={{ p: 3 }}>
                <Typography sx={{ fontWeight: 900, mb: 1.2 }}>Latest response preview</Typography>
                <Box
                  component="pre"
                  sx={{
                    m: 0,
                    p: 2,
                    overflow: "auto",
                    borderRadius: 2,
                    bgcolor: "#F8FAFC",
                    border: "1px solid #E6EBF2",
                    fontSize: 12,
                    lineHeight: 1.6,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word"
                  }}
                >
                  {lastResponse.rawSnippet}
                </Box>
              </CardContent>
            </GlassCard>
          ) : null}
        </>
      ) : null}

      {subModule === "tdsTemplate" ? (
        <GlassCard>
          <CardContent sx={{ p: 3, display: "grid", gap: 2 }}>

            {/* ── Header ── */}
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap", pb: 1.5, borderBottom: `1px solid ${borderColor}` }}>
              <Box sx={{ px: 1.4, py: 0.5, borderRadius: 1, background: "linear-gradient(135deg,#6366F1,#8B5CF6)", color: "#fff", fontSize: 10, fontWeight: 800, letterSpacing: 1, whiteSpace: "nowrap" }}>
                SUB MODULE 02
              </Box>
              <Typography sx={{ fontWeight: 900, fontSize: 17 }}>TDS Template</Typography>
              <Box sx={{ flex: 1 }} />
              <Chip size="small" label={`FY  ${templateFy}`} sx={{ bgcolor: "#EFF6FF", color: "#1D4ED8", fontWeight: 700, border: "1px solid #BFDBFE", fontSize: 11 }} />
              <Chip size="small" label={`AY  ${templateAy}`} sx={{ bgcolor: "#F0FDF4", color: "#15803D", fontWeight: 700, border: "1px solid #BBF7D0", fontSize: 11 }} />
            </Box>

            {/* ── Stat cards ── */}
            <Box sx={{ display: "flex", gap: 1.2, flexWrap: "wrap" }}>
              {([
                { label: "Saved in DB", value: savedDeductionRows.length.toLocaleString("en-IN"), color: "#1D4ED8", bg: "#EFF6FF", border: "#BFDBFE" },
                { label: "Imported Rows", value: importedDeductionRows.length.toLocaleString("en-IN"), color: "#0F766E", bg: "#F0FDFA", border: "#99F6E4" },
                { label: "Added", value: importedDeductionRows.length ? String(diffSummary.added) : "—", color: "#15803D", bg: "#F0FDF4", border: "#BBF7D0" },
                { label: "Updated", value: importedDeductionRows.length ? String(diffSummary.updated) : "—", color: "#D97706", bg: "#FFFBEB", border: "#FDE68A" },
                { label: "Removed", value: importedDeductionRows.length ? String(diffSummary.removed) : "—", color: "#DC2626", bg: "#FEF2F2", border: "#FECACA" },
              ] as { label: string; value: string; color: string; bg: string; border: string }[]).map((card) => (
                <Paper key={card.label} variant="outlined" sx={{ flex: "1 1 100px", minWidth: 90, px: 1.8, py: 1, borderRadius: 2, bgcolor: card.bg, borderColor: card.border, textAlign: "center" }}>
                  <Typography sx={{ fontSize: 22, fontWeight: 900, color: card.color, lineHeight: 1 }}>{card.value}</Typography>
                  <Typography sx={{ fontSize: 10, color: card.color, fontWeight: 600, mt: 0.5, opacity: 0.75, textTransform: "uppercase", letterSpacing: 0.5 }}>{card.label}</Typography>
                </Paper>
              ))}
            </Box>

            {!ready ? <Alert severity="warning">Select workspace and client first to load and save deduction details.</Alert> : null}

            {/* ── FY / AY selectors ── */}
            <Grid container spacing={1.5} alignItems="center">
              <Grid item xs={12} sm={5} md={3}>
                <TextField select size="small" fullWidth label="Financial Year (FY)" value={templateFy} onChange={(e) => { setTemplateFy(e.target.value); setTemplateAy(deriveAY(e.target.value)); }}>
                  {templateFyOptions.map((value) => <MenuItem key={value} value={value}>{value}</MenuItem>)}
                </TextField>
              </Grid>
              <Grid item xs={12} sm={5} md={3}>
                <TextField select size="small" fullWidth label="Assessment Year (AY)" value={templateAy} onChange={(e) => setTemplateAy(e.target.value)}>
                  {templateFyOptions.map((value) => { const ay = deriveAY(value); return <MenuItem key={ay} value={ay}>{ay}</MenuItem>; })}
                </TextField>
              </Grid>
              <Grid item xs={12} md={6}>
                <Box sx={{ display: "flex", gap: 0.8, bgcolor: "#EFF6FF", border: "1px solid #BFDBFE", borderRadius: 1.5, px: 1.5, py: 1 }}>
                  <Typography sx={{ fontSize: 11, color: "#1E40AF", lineHeight: 1.6 }}>
                    The <strong>FY (FILING)</strong> column in the imported Excel must match the selected Financial Year. Rows with a different value will be blocked.
                  </Typography>
                </Box>
              </Grid>
            </Grid>

            {/* ── Action buttons panel ── */}
            <Box sx={{ p: 2, borderRadius: 2, border: `1px solid ${borderColor}`, bgcolor: softPanel }}>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.2} sx={{ flexWrap: "wrap", alignItems: "center" }}>
                <Button variant="contained" component="label" startIcon={<UploadFileOutlinedIcon />}
                  sx={{ background: "linear-gradient(135deg,#6366F1,#8B5CF6)", boxShadow: "0 2px 8px rgba(99,102,241,.35)", fontWeight: 700 }}>
                  Choose Template File
                  <input hidden type="file" accept=".xlsx,.xls,.xlsm" onChange={(e) => {
                    setTemplateError(null); setTemplateMessage(null); setTemplateResults(null);
                    setImportedDeductionRows([]); setApprovalChecked(false);
                    setTemplateFile(e.target.files?.[0] ?? null);
                  }} />
                </Button>
                <Button variant="outlined" onClick={importTemplateWorkbook} disabled={!templateFile || templateLoading}
                  sx={{ borderColor: "#6366F1", color: "#6366F1", fontWeight: 700, "&:hover": { bgcolor: "#EEF2FF" } }}>
                  {templateLoading ? "Importing..." : "Import Template"}
                </Button>
                <Button variant="outlined" onClick={downloadDeductionTemplate}
                  sx={{ borderColor: "#0F766E", color: "#0F766E", fontWeight: 700, "&:hover": { bgcolor: "#F0FDFA" } }}>
                  Download Import Template
                </Button>
                <Button variant="outlined" onClick={() => void loadSavedDeductionDetails()} disabled={!ready || loadingSavedRows}
                  sx={{ borderColor: "#1D4ED8", color: "#1D4ED8", fontWeight: 700, "&:hover": { bgcolor: "#EFF6FF" } }}>
                  {loadingSavedRows ? "Loading DB..." : "Load from Database"}
                </Button>
                <Button variant="contained" disabled={!ready || !importedDeductionRows.length || savingRows}
                  onClick={() => { setSaveMode("overwrite"); setSaveDialogOpen(true); }}
                  sx={{ background: "linear-gradient(135deg,#D97706,#F59E0B)", boxShadow: "0 2px 8px rgba(217,119,6,.35)", fontWeight: 700 }}>
                  Save to Database
                </Button>
                <Typography variant="caption" sx={{ color: textMuted, fontStyle: "italic", ml: "auto !important" }}>
                  {templateFile ? `📄 ${templateFile.name}` : "No file selected"}
                </Typography>
              </Stack>
            </Box>

            {templateMessage ? <Alert severity="success">{templateMessage}</Alert> : null}
            {templateError ? <Alert severity="error">{templateError}</Alert> : null}

            {templateSummary ? (
              <Alert severity={templateSummary.fullMatch === templateSummary.total ? "success" : "warning"}>
                {templateSummary.fullMatch}/{templateSummary.total} sheets matched all expected columns.
              </Alert>
            ) : null}

            {templateResults?.length ? (
              <Grid container spacing={1.2}>
                {templateResults.map((sheet) => (
                  <Grid item xs={12} md={6} key={sheet.sheetName}>
                    <Paper variant="outlined" sx={{ p: 1.4, borderRadius: 2, borderLeft: "4px solid", borderLeftColor: sheet.missingColumns?.length === 0 ? "#15803D" : "#DC2626" }}>
                      <Stack spacing={0.6}>
                        <Typography sx={{ fontWeight: 900 }}>{sheet.sheetName}</Typography>
                        <Typography variant="caption" sx={{ color: "text.secondary" }}>Header row: {sheet.headerRow}</Typography>
                        {!sheet.found ? <Alert severity="error">Sheet not found.</Alert> : null}
                        {sheet.found ? <Typography variant="body2" sx={{ color: "text.secondary" }}>Matched {sheet.matchedCount}/{sheet.expectedCount} columns.</Typography> : null}
                        {sheet.found && sheet.missingColumns.length ? <Typography variant="body2" sx={{ color: "error.main" }}>Missing: {sheet.missingColumns.join(", ")}</Typography> : null}
                        {sheet.found && sheet.missingColumns.length === 0 ? <Alert severity="success">All expected columns present.</Alert> : null}
                      </Stack>
                    </Paper>
                  </Grid>
                ))}
              </Grid>
            ) : null}

            {/* ── Saved DB info card ── */}
            <Paper variant="outlined" sx={{ p: 0, borderRadius: 2, overflow: "hidden" }}>
              <Box sx={{ px: 2, py: 1.2, bgcolor: "#EFF6FF", borderBottom: "1px solid #BFDBFE", display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                <Typography sx={{ fontWeight: 800, fontSize: 13, color: "#1D4ED8" }}>Saved deduction details (DB)</Typography>
                <Chip size="small" label={`${savedDeductionRows.length.toLocaleString("en-IN")} rows`} sx={{ bgcolor: "#BFDBFE", color: "#1E40AF", fontWeight: 700, fontSize: 11 }} />
                {savedMeta ? (
                  <Typography variant="caption" sx={{ color: "#3B82F6", ml: "auto" }}>
                    Updated: {new Date(savedMeta.updatedAt).toLocaleString("en-IN")} · {savedMeta.sourceFileName || "N/A"}
                  </Typography>
                ) : (
                  <Typography variant="caption" sx={{ color: "#93C5FD", ml: "auto" }}>No saved data for this client yet.</Typography>
                )}
              </Box>
              <Box sx={{ px: 2, py: 1 }}>
                <Typography variant="caption" sx={{ color: textMuted }}>{savedDeductionRows.length === 0 ? "No records found." : "Preview table shown below."}</Typography>
              </Box>
            </Paper>

            {/* ── Imported deduction details ── */}
            <Paper variant="outlined" sx={{ p: 0, borderRadius: 2, overflow: "hidden" }}>
              <Box sx={{ px: 2, py: 1.2, bgcolor: "#F0FDFA", borderBottom: "1px solid #99F6E4", display: "flex", alignItems: "center", gap: 1 }}>
                <Typography sx={{ fontWeight: 800, fontSize: 13, color: "#0F766E" }}>Imported deduction details</Typography>
                <Chip size="small" label={`${importedDeductionRows.length.toLocaleString("en-IN")} rows`} sx={{ bgcolor: "#99F6E4", color: "#0F766E", fontWeight: 700, fontSize: 11 }} />
              </Box>
              <Box sx={{ px: 2, py: 1.5, display: "grid", gap: 1.2 }}>
                {importedDeductionRows.length ? (
                  <Alert severity="info" sx={{ py: 0.4 }}>
                    Changes: <strong>+{diffSummary.added}</strong> added · <strong>~{diffSummary.updated}</strong> updated · <strong>−{diffSummary.removed}</strong> removed
                  </Alert>
                ) : (
                  <Typography variant="body2" sx={{ color: textMuted }}>No data imported yet. Choose a file and click Import Template.</Typography>
                )}
                {importedDeductionRows.length ? (
                  <FormControlLabel
                    control={<Checkbox checked={approvalChecked} onChange={(e) => setApprovalChecked(e.target.checked)} />}
                    label="Mark reviewed (optional)"
                  />
                ) : null}
                {importedDeductionRows.length ? (
                  <TextField label="Approval notes (optional)" value={approvalNotes} onChange={(e) => setApprovalNotes(e.target.value)} fullWidth multiline minRows={2} />
                ) : null}
              </Box>
            </Paper>

            {/* ── Old vs New diff table ── */}
            {diffRows.length ? (
              <Paper variant="outlined" sx={{ p: 0, borderRadius: 2, overflow: "hidden" }}>
                <Box sx={{ px: 2, py: 1.2, bgcolor: "#FFFBEB", borderBottom: "1px solid #FDE68A", display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                  <Typography sx={{ fontWeight: 800, fontSize: 13, color: "#D97706" }}>Old vs New change preview</Typography>
                  <Chip size="small" label={`${diffRows.length.toLocaleString("en-IN")} changes`} sx={{ bgcolor: "#FDE68A", color: "#92400E", fontWeight: 700, fontSize: 11 }} />
                  <Typography variant="caption" sx={{ color: "#D97706", ml: "auto" }}>Showing first {Math.min(diffRows.length, previewRowLimit)}</Typography>
                </Box>
                <Box sx={{ overflow: "auto" }}>
                  <Box component="table" sx={{
                    width: "100%", borderCollapse: "collapse",
                    "& th": { bgcolor: "#FFFBEB", color: "#92400E", fontWeight: 700, fontSize: 11, textTransform: "uppercase", letterSpacing: 0.5, p: "6px 10px", borderBottom: "1px solid #FDE68A", textAlign: "left", whiteSpace: "nowrap" },
                    "& td": { p: "6px 10px", fontSize: 11.5, borderBottom: "1px solid #FEF3C7", verticalAlign: "top", maxWidth: 300, wordBreak: "break-word" },
                    "& tbody tr:nth-of-type(even) td": { bgcolor: "#FFFBEB" }
                  }}>
                    <thead><tr><th style={{ width: 70 }}>Change</th><th>Key</th><th>Old Value</th><th>New Value</th></tr></thead>
                    <tbody>
                      {diffRows.slice(0, previewRowLimit).map((row) => (
                        <tr key={`${row.changeType}-${row.key}`}>
                          <td>
                            <Box sx={{ display: "inline-block", px: 0.8, py: 0.2, borderRadius: 1, fontSize: 10, fontWeight: 800,
                              bgcolor: row.changeType === "added" ? "#DCFCE7" : row.changeType === "removed" ? "#FEE2E2" : "#FEF9C3",
                              color: row.changeType === "added" ? "#15803D" : row.changeType === "removed" ? "#DC2626" : "#854D0E"
                            }}>{row.changeType.toUpperCase()}</Box>
                          </td>
                          <td>{row.key}</td>
                          <td style={{ color: "#64748B" }}>{row.oldRow ? canonicalRowJson(row.oldRow).slice(0, 180) : "—"}</td>
                          <td style={{ color: "#1E293B" }}>{row.newRow ? canonicalRowJson(row.newRow).slice(0, 180) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </Box>
                </Box>
              </Paper>
            ) : null}

            {/* ── Database data preview — tabular ── */}
            {savedDeductionRows.length ? (
              <Paper variant="outlined" sx={{ p: 0, borderRadius: 2, overflow: "hidden" }}>
                <Box sx={{ px: 2, py: 1.2, bgcolor: "#F5F3FF", borderBottom: "1px solid #DDD6FE", display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                  <Typography sx={{ fontWeight: 800, fontSize: 13, color: "#4338CA" }}>Database data preview</Typography>
                  <Chip size="small" label={`First ${Math.min(savedDeductionRows.length, previewRowLimit)} of ${savedDeductionRows.length.toLocaleString("en-IN")} rows`}
                    sx={{ bgcolor: "#DDD6FE", color: "#3730A3", fontWeight: 700, fontSize: 10 }} />
                </Box>
                <Box sx={{ overflow: "auto", maxHeight: 420 }}>
                  <Box component="table" sx={{
                    width: "100%", borderCollapse: "collapse", minWidth: 900,
                    "& th": {
                      position: "sticky", top: 0, zIndex: 2,
                      bgcolor: "#4338CA", color: "#fff", fontWeight: 700, fontSize: 10.5,
                      textTransform: "uppercase", letterSpacing: 0.4,
                      p: "7px 10px", borderRight: "1px solid rgba(255,255,255,0.12)",
                      textAlign: "left", whiteSpace: "nowrap"
                    },
                    "& td": { p: "5px 10px", fontSize: 12, borderBottom: "1px solid #EDE9FE", whiteSpace: "nowrap", maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis" },
                    "& tbody tr:nth-of-type(even) td": { bgcolor: "#F5F3FF" },
                    "& tbody tr:hover td": { bgcolor: "#EDE9FE" }
                  }}>
                    <thead>
                      <tr>
                        <th style={{ width: 40 }}>#</th>
                        {(requiredDeductionColumns as readonly string[]).map((col) => <th key={col}>{col}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {savedDeductionRows.slice(0, previewRowLimit).map((row, idx) => (
                        <tr key={idx}>
                          <td style={{ color: "#94A3B8", fontWeight: 600 }}>{idx + 1}</td>
                          {(requiredDeductionColumns as readonly string[]).map((col) => (
                            <td key={col} title={row[col] ?? ""}>{row[col] ?? ""}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </Box>
                </Box>
              </Paper>
            ) : null}

            {/* ── Navigation ── */}
            <Stack direction="row" spacing={1.2} sx={{ flexWrap: "wrap", pt: 0.5, borderTop: `1px solid ${borderColor}` }}>
              <Button variant="contained" onClick={() => setSubModule("launcher")} sx={{ fontWeight: 700 }}>Back to Launcher</Button>
              <Button variant="outlined" onClick={() => setSubModule("getTally")} sx={{ fontWeight: 700 }}>Open GET TALLY</Button>
              <Button variant="outlined" onClick={() => setSubModule("view")} sx={{ fontWeight: 700 }}>Open View</Button>
            </Stack>

          </CardContent>
        </GlassCard>
      ) : null}

      {subModule === "view" ? (
        <GlassCard>
          <CardContent sx={{ p: 3, display: "grid", gap: 2 }}>

            {/* ── Header ── */}
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap", pb: 1.5, borderBottom: `1px solid ${borderColor}` }}>
              <Box sx={{ px: 1.4, py: 0.5, borderRadius: 1, background: "linear-gradient(135deg,#0F766E,#059669)", color: "#fff", fontSize: 10, fontWeight: 800, letterSpacing: 1, whiteSpace: "nowrap" }}>
                SUB MODULE 03
              </Box>
              <Typography sx={{ fontWeight: 900, fontSize: 17 }}>View</Typography>
              <Box sx={{ flex: 1 }} />
              <Stack direction="row" spacing={0.8}>
                <Chip size="small" label={`${savedDeductionRows.length.toLocaleString("en-IN")} total`} sx={{ bgcolor: "#EFF6FF", color: "#1D4ED8", fontWeight: 700, border: "1px solid #BFDBFE", fontSize: 11 }} />
                <Chip size="small" label={`${viewFilteredAndSortedRows.length.toLocaleString("en-IN")} filtered`} sx={{ bgcolor: "#F0FDF4", color: "#15803D", fontWeight: 700, border: "1px solid #BBF7D0", fontSize: 11 }} />
                <Chip size="small" label={`Page ${viewCurrentPage}/${viewTotalPages}`} sx={{ bgcolor: "#F5F3FF", color: "#4338CA", fontWeight: 700, border: "1px solid #DDD6FE", fontSize: 11 }} />
              </Stack>
            </Box>

            {/* ── Stat cards ── */}
            <Box sx={{ display: "flex", gap: 1.2, flexWrap: "wrap" }}>
              {([
                { label: "Total Records", value: savedDeductionRows.length.toLocaleString("en-IN"), color: "#1D4ED8", bg: "#EFF6FF", border: "#BFDBFE" },
                { label: "Filtered", value: viewFilteredAndSortedRows.length.toLocaleString("en-IN"), color: "#0F766E", bg: "#F0FDFA", border: "#99F6E4" },
                { label: "Current Page", value: `${viewCurrentPage} / ${viewTotalPages}`, color: "#4338CA", bg: "#F5F3FF", border: "#DDD6FE" },
                { label: "Columns", value: String(viewColumns.length), color: "#D97706", bg: "#FFFBEB", border: "#FDE68A" },
              ] as { label: string; value: string; color: string; bg: string; border: string }[]).map((card) => (
                <Paper key={card.label} variant="outlined" sx={{ flex: "1 1 100px", minWidth: 90, px: 1.8, py: 1, borderRadius: 2, bgcolor: card.bg, borderColor: card.border, textAlign: "center" }}>
                  <Typography sx={{ fontSize: 20, fontWeight: 900, color: card.color, lineHeight: 1 }}>{card.value}</Typography>
                  <Typography sx={{ fontSize: 10, color: card.color, fontWeight: 600, mt: 0.5, opacity: 0.75, textTransform: "uppercase", letterSpacing: 0.5 }}>{card.label}</Typography>
                </Paper>
              ))}
            </Box>

            {!ready ? <Alert severity="warning">Select workspace and client first.</Alert> : null}
            {templateError ? <Alert severity="error">{templateError}</Alert> : null}

            {/* ── Action buttons ── */}
            <Box sx={{ p: 1.8, borderRadius: 2, border: `1px solid ${borderColor}`, bgcolor: softPanel }}>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.2} sx={{ flexWrap: "wrap", alignItems: "center" }}>
                <Button variant="contained" onClick={() => void loadSavedDeductionDetails()} disabled={!ready || loadingSavedRows}
                  sx={{ background: "linear-gradient(135deg,#0F766E,#059669)", boxShadow: "0 2px 8px rgba(15,118,110,.3)", fontWeight: 700 }}>
                  {loadingSavedRows ? "Loading..." : "Reload from Database"}
                </Button>
                <Button variant="outlined" onClick={() => setSubModule("tdsTemplate")}
                  sx={{ borderColor: "#6366F1", color: "#6366F1", fontWeight: 700, "&:hover": { bgcolor: "#EEF2FF" } }}>
                  Open TDS Template
                </Button>
                <Button variant="outlined" startIcon={<FileDownloadOutlinedIcon />} onClick={exportViewToExcel}
                  disabled={!viewFilteredAndSortedRows.length}
                  sx={{ borderColor: "#0F766E", color: "#0F766E", fontWeight: 700, "&:hover": { bgcolor: "#F0FDFA" } }}>
                  Export Excel
                </Button>
                <Button variant="outlined" startIcon={<PrintOutlinedIcon />} onClick={exportViewToPdf}
                  disabled={!viewFilteredAndSortedRows.length}
                  sx={{ borderColor: "#DC2626", color: "#DC2626", fontWeight: 700, "&:hover": { bgcolor: "#FEF2F2" } }}>
                  Export PDF
                </Button>
              </Stack>
            </Box>

            {/* ── Saved DB info card ── */}
            <Paper variant="outlined" sx={{ p: 0, borderRadius: 2, overflow: "hidden" }}>
              <Box sx={{ px: 2, py: 1.2, bgcolor: "#EFF6FF", borderBottom: "1px solid #BFDBFE", display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                <Typography sx={{ fontWeight: 800, fontSize: 13, color: "#1D4ED8" }}>Saved deduction details (DB)</Typography>
                <Chip size="small" label={`${savedDeductionRows.length.toLocaleString("en-IN")} rows`} sx={{ bgcolor: "#BFDBFE", color: "#1E40AF", fontWeight: 700, fontSize: 11 }} />
                {savedMeta ? (
                  <Typography variant="caption" sx={{ color: "#3B82F6", ml: "auto" }}>
                    Updated: {new Date(savedMeta.updatedAt).toLocaleString("en-IN")} · {savedMeta.sourceFileName || "N/A"}
                  </Typography>
                ) : (
                  <Typography variant="caption" sx={{ color: "#93C5FD", ml: "auto" }}>No saved data for this client yet.</Typography>
                )}
              </Box>
            </Paper>

            {savedDeductionRows.length ? (
              <Paper variant="outlined" sx={{ p: 0, borderRadius: 2, overflow: "hidden", border: `1px solid ${borderColor}` }}>

                {/* ── Table header / filter bar ── */}
                <Box sx={{ px: 2, py: 1.4, bgcolor: softPanel, borderBottom: `1px solid ${borderColor}` }}>
                  <Stack direction={{ xs: "column", md: "row" }} spacing={1} sx={{ justifyContent: "space-between", alignItems: { md: "center" }, mb: 1.2 }}>
                    <Typography sx={{ fontWeight: 800, fontSize: 13, color: "#0F766E" }}>Deduction details table view</Typography>
                    <Stack direction="row" spacing={0.8} sx={{ flexWrap: "wrap" }}>
                      <Chip size="small" label={`Filtered: ${viewFilteredAndSortedRows.length.toLocaleString("en-IN")}`} sx={{ bgcolor: "#F0FDFA", color: "#0F766E", fontWeight: 700, border: "1px solid #99F6E4", fontSize: 10 }} />
                      <Chip size="small" label={`Page ${viewCurrentPage}/${viewTotalPages}`} sx={{ bgcolor: "#F5F3FF", color: "#4338CA", fontWeight: 700, border: "1px solid #DDD6FE", fontSize: 10 }} />
                    </Stack>
                  </Stack>

                  <Grid container spacing={1} sx={{ mb: 1 }}>
                    <Grid item xs={12} sm={6} md={3}>
                      <TextField size="small" select fullWidth label="Financial Year (FY)" value={viewFy}
                        onChange={(e) => { setViewFy(e.target.value); setViewAy(deriveAY(e.target.value)); }}>
                        {templateFyOptions.map((opt) => <MenuItem key={opt} value={opt}>{opt}</MenuItem>)}
                      </TextField>
                    </Grid>
                    <Grid item xs={12} sm={6} md={3}>
                      <TextField size="small" fullWidth label="Assessment Year (AY)" value={viewAy}
                        InputProps={{ readOnly: true }}
                        sx={{ "& .MuiInputBase-input": { bgcolor: "#F8FAFC", color: "text.secondary" } }}
                      />
                    </Grid>
                    <Grid item xs={12} sm={6} md={3}>
                      <TextField size="small" select fullWidth label="TDS Return Type" value={viewReturnType}
                        onChange={(e) => setViewReturnType(e.target.value as typeof viewReturnType)}>
                        {(["ALL", "24Q", "26Q", "27Q", "27EQ"] as const).map((v) => (
                          <MenuItem key={v} value={v}>{v === "ALL" ? "All Return Types" : v}</MenuItem>
                        ))}
                      </TextField>
                    </Grid>
                    <Grid item xs={12} sm={6} md={3}>
                      <Button fullWidth variant="contained" onClick={() => void loadSavedDeductionDetails()}
                        disabled={loadingSavedRows}
                        sx={{ height: 40, fontWeight: 800, borderRadius: 2, background: "linear-gradient(135deg,#0F766E,#0D9488)", "&:hover": { background: "linear-gradient(135deg,#0D9488,#0F766E)" }, "&:disabled": { bgcolor: "#CBD5E1" } }}>
                        {loadingSavedRows ? "Loading…" : "↻ Load / Refresh DB"}
                      </Button>
                    </Grid>
                  </Grid>

                  <Grid container spacing={1}>
                    <Grid item xs={12} md={4}>
                      <TextField
                        size="small" fullWidth label="Search" value={viewSearch}
                        onChange={(e) => setViewSearch(e.target.value)}
                        InputProps={{ startAdornment: (
                          <InputAdornment position="start"><SearchOutlinedIcon sx={{ fontSize: 18, color: "text.secondary" }} /></InputAdornment>
                        )}}
                      />
                    </Grid>
                    <Grid item xs={6} sm={4} md={2}>
                      <TextField size="small" fullWidth label="PAN" value={viewPan} onChange={(e) => setViewPan(e.target.value)} />
                    </Grid>
                    <Grid item xs={6} sm={4} md={2}>
                      <TextField size="small" fullWidth label="Section No" value={viewSection} onChange={(e) => setViewSection(e.target.value)} />
                    </Grid>
                    <Grid item xs={12} sm={4} md={2}>
                      <TextField size="small" select fullWidth label="Quarter" value={viewQuarter} onChange={(e) => setViewQuarter(e.target.value)}>
                        {viewQuarterOptions.map((value) => <MenuItem key={value} value={value}>{value}</MenuItem>)}
                      </TextField>
                    </Grid>
                  </Grid>

                  <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", mt: 1.2 }}>
                    <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
                      <Button size="small" variant="outlined" onClick={() => { setViewSearch(""); setViewPan(""); setViewSection(""); setViewQuarter("ALL"); }}
                        sx={{ borderColor: "#64748B", color: "#64748B", fontWeight: 700, fontSize: 12 }}>
                        Clear Filters
                      </Button>
                      <TextField size="small" select value={viewJumpColumn} onChange={(e) => setViewJumpColumn(e.target.value)} sx={{ minWidth: 200 }}>
                        {viewColumns.map((column) => <MenuItem key={column} value={column}>{column}</MenuItem>)}
                      </TextField>
                      <Button size="small" variant="contained" onClick={() => scrollToViewColumn(viewJumpColumn)} disabled={!viewJumpColumn}
                        sx={{ background: "linear-gradient(135deg,#1D4ED8,#2563EB)", fontWeight: 700, fontSize: 12 }}>
                        Go to Column
                      </Button>
                    </Stack>
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                      <Typography variant="caption" sx={{ fontWeight: 600, color: textMuted }}>Per page:</Typography>
                      <TextField size="small" select value={String(viewPageSize)} onChange={(e) => setViewPageSize(Number(e.target.value))} sx={{ width: 80 }}>
                        {[10, 25, 50, 100, 200, 500].map((size) => <MenuItem key={size} value={String(size)}>{size}</MenuItem>)}
                      </TextField>
                      <Box sx={{ px: 1.2, py: 0.4, borderRadius: 1.5, bgcolor: "#EFF6FF", border: "1px solid #BFDBFE" }}>
                        <Typography variant="caption" sx={{ fontWeight: 700, color: "#1D4ED8", fontSize: 11 }}>
                          {viewFilteredAndSortedRows.length === 0 ? "0" : `${(viewCurrentPage - 1) * viewPageSize + 1}–${Math.min(viewCurrentPage * viewPageSize, viewFilteredAndSortedRows.length)} of ${viewFilteredAndSortedRows.length.toLocaleString("en-IN")}`}
                        </Typography>
                      </Box>
                      <Button size="small" variant="outlined" disabled={viewCurrentPage <= 1} onClick={() => setViewPage((prev) => Math.max(1, prev - 1))}
                        sx={{ minWidth: 34, p: 0.6, fontSize: 16, lineHeight: 1 }}>‹</Button>
                      <Button size="small" variant="outlined" disabled={viewCurrentPage >= viewTotalPages} onClick={() => setViewPage((prev) => Math.min(viewTotalPages, prev + 1))}
                        sx={{ minWidth: 34, p: 0.6, fontSize: 16, lineHeight: 1 }}>›</Button>
                    </Stack>
                  </Stack>

                  <Box sx={{ display: "flex", alignItems: "center", gap: 0.8, mt: 1 }}>
                    <Box sx={{ width: 6, height: 6, borderRadius: "50%", bgcolor: "#3B82F6", flexShrink: 0 }} />
                    <Typography variant="caption" sx={{ color: textMuted, fontWeight: 500 }}>
                      💡 Drag table left/right or use Shift + mouse wheel to scroll horizontally
                    </Typography>
                  </Box>

                  {/* ── Tolerance band ── */}
                  <Box sx={{ mt: 1.2, p: 1.2, borderRadius: 2, border: "1.5px solid #BBF7D0", bgcolor: "#F0FDF4", display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap" }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 0.6 }}>
                      <Box sx={{ width: 10, height: 10, borderRadius: 1, bgcolor: "#16A34A", flexShrink: 0 }} />
                      <Typography variant="caption" sx={{ fontWeight: 800, color: "#15803D", fontSize: 11, letterSpacing: 0.4, textTransform: "uppercase" }}>Tolerance Band</Typography>
                    </Box>
                    <Typography variant="caption" sx={{ color: "#166534", fontSize: 11 }}>Numeric cells within range are highlighted green (acceptable)</Typography>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1, ml: "auto" }}>
                      <TextField
                        size="small" label="Min" type="number" value={toleranceMin}
                        onChange={(e) => setToleranceMin(e.target.value)}
                        sx={{ width: 100, "& .MuiInputBase-root": { bgcolor: "white" } }}
                        InputProps={{ inputProps: { step: 0.01 } }}
                      />
                      <Typography sx={{ fontWeight: 700, color: "#15803D", fontSize: 14 }}>–</Typography>
                      <TextField
                        size="small" label="Max" type="number" value={toleranceMax}
                        onChange={(e) => setToleranceMax(e.target.value)}
                        sx={{ width: 100, "& .MuiInputBase-root": { bgcolor: "white" } }}
                        InputProps={{ inputProps: { step: 0.01 } }}
                      />
                      {(toleranceMin !== "" || toleranceMax !== "") ? (
                        <Button size="small" variant="outlined" onClick={() => { setToleranceMin(""); setToleranceMax(""); }}
                          sx={{ borderColor: "#16A34A", color: "#15803D", fontWeight: 700, fontSize: 11, whiteSpace: "nowrap" }}>
                          Clear
                        </Button>
                      ) : null}
                    </Box>
                  </Box>
                </Box>

                {/* ── Scrollable table ── */}
                <Box
                    ref={viewTableRef}
                    onWheel={(event) => {
                      const target = event.currentTarget;
                      if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
                        target.scrollLeft += event.deltaY;
                        event.preventDefault();
                      }
                    }}
                    onMouseDown={handleTableMouseDown}
                    onMouseMove={handleTableMouseMove}
                    onMouseUp={stopTableDragging}
                    onMouseLeave={stopTableDragging}
                    sx={{
                      width: "100%",
                      maxHeight: 560,
                      overflowX: "scroll",
                      overflowY: "auto",
                      scrollBehavior: "smooth",
                      overscrollBehaviorX: "contain",
                      cursor: "grab",
                      border: "1px solid #D1D5DB",
                      borderRadius: 2,
                      bgcolor: "#fff",
                      WebkitOverflowScrolling: "touch",
                      scrollbarWidth: "auto",
                      display: "block",
                      boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06)",
                      "&::-webkit-scrollbar": { height: 16, width: 14 },
                      "&::-webkit-scrollbar-track": { backgroundColor: "#F3F4F6", borderRadius: 0 },
                      "&::-webkit-scrollbar-thumb": { backgroundColor: "#9CA3AF", borderRadius: 8, minHeight: 40 },
                      "&::-webkit-scrollbar-thumb:hover": { backgroundColor: "#6B7280" },
                      "&::-webkit-scrollbar-thumb:active": { backgroundColor: "#4B5563" }
                    }}
                  >
                    <Table size="small" stickyHeader sx={{ width: "100%", minWidth: Math.max(3200, viewColumns.length * 180), tableLayout: "fixed", flexShrink: 0 }}>
                      <TableHead>
                        <TableRow
                          sx={{
                            "& th": {
                              fontWeight: 800,
                              fontSize: "0.78rem",
                              letterSpacing: 0.6,
                              padding: "11px 10px",
                              borderBottom: "2px solid rgba(99,102,241,0.18)",
                              borderRight: "1px solid rgba(99,102,241,0.12)"
                            }
                          }}
                        >
                          {viewColumns.map((column, colIdx) => {
                            const isSortColumn = column === viewSortColumn;
                            const hasColFilter = Boolean(viewColFilters[column]?.trim());
                            // Cycle through soft pastel gradients per column
                            const softGradients = [
                              "linear-gradient(160deg,#EFF6FF 0%,#DBEAFE 100%)",
                              "linear-gradient(160deg,#F0FDF4 0%,#DCFCE7 100%)",
                              "linear-gradient(160deg,#FDF4FF 0%,#F3E8FF 100%)",
                              "linear-gradient(160deg,#FFF7ED 0%,#FFEDD5 100%)",
                              "linear-gradient(160deg,#F0FDFA 0%,#CCFBF1 100%)",
                              "linear-gradient(160deg,#FFFBEB 0%,#FEF3C7 100%)",
                              "linear-gradient(160deg,#FEF2F2 0%,#FECACA 100%)",
                              "linear-gradient(160deg,#F5F3FF 0%,#EDE9FE 100%)",
                            ];
                            const textColors = [
                              "#1E40AF", "#166534", "#6B21A8", "#9A3412",
                              "#0F766E", "#92400E", "#B91C1C", "#4338CA",
                            ];
                            const colGrad = hasColFilter
                              ? "linear-gradient(160deg,#FFFBEB 0%,#FDE68A 100%)"
                              : softGradients[colIdx % softGradients.length];
                            const colText = hasColFilter ? "#92400E" : textColors[colIdx % textColors.length];
                            return (
                              <TableCell
                                key={column}
                                ref={(el) => {
                                  viewHeaderRefs.current[column] = el as HTMLTableCellElement | null;
                                }}
                                sx={{
                                  minWidth: 180,
                                  width: 180,
                                  lineHeight: 1.3,
                                  verticalAlign: "middle",
                                  textTransform: "uppercase",
                                  userSelect: "none",
                                  background: colGrad,
                                  "&:hover": { filter: "brightness(0.96)" }
                                }}
                              >
                                <Box sx={{ display: "flex", alignItems: "center", gap: 0.3 }}>
                                  <Box
                                    sx={{ flex: 1, cursor: "pointer", display: "flex", alignItems: "center", gap: 0.4, fontWeight: 800, fontSize: "0.78rem", color: colText }}
                                    onClick={() => {
                                      if (isSortColumn) {
                                        setViewSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
                                      } else {
                                        setViewSortColumn(column);
                                        setViewSortDirection("asc");
                                      }
                                    }}
                                  >
                                    {column}
                                    {isSortColumn ? (
                                      viewSortDirection === "asc" ? (
                                        <ArrowUpwardIcon sx={{ fontSize: 13, flexShrink: 0, color: colText }} />
                                      ) : (
                                        <ArrowDownwardIcon sx={{ fontSize: 13, flexShrink: 0, color: colText }} />
                                      )
                                    ) : (
                                      <SortIcon sx={{ fontSize: 13, opacity: 0.35, flexShrink: 0, color: colText }} />
                                    )}
                                  </Box>
                                  <IconButton
                                    size="small"
                                    sx={{ p: 0.2, color: hasColFilter ? "#D97706" : `${colText}99`, "&:hover": { color: colText, bgcolor: "rgba(0,0,0,0.06)" } }}
                                    onClick={(e) => { e.stopPropagation(); setViewFilterAnchor({ col: column, el: e.currentTarget }); }}
                                    title={hasColFilter ? `Filter: "${viewColFilters[column]}" — click to edit` : "Filter column"}
                                  >
                                    <FilterListIcon sx={{ fontSize: 14 }} />
                                  </IconButton>
                                </Box>
                              </TableCell>
                            );
                          })}
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {viewPageRows.map((row, idx) => {
                          const isEvenRow = idx % 2 === 0;
                          return (
                            <TableRow
                              key={`${rowBusinessKey(row, idx)}-${idx}`}
                              sx={{
                                background: isEvenRow
                                  ? "linear-gradient(90deg,#EFF6FF 0%,#F8FAFC 100%)"
                                  : "#FFFFFF",
                                "&:hover": {
                                  background: "linear-gradient(90deg,#DBEAFE 0%,#E0F2FE 100%)",
                                  transition: "background 0.15s"
                                },
                                borderBottom: "1px solid #E6EBF2"
                              }}
                            >
                              {viewColumns.map((column) => {
                                const raw = resolveViewCell(row, column) || "-";
                                const cellValue = formatViewCell(column, raw);
                                const isNumericColumn = COMMA_VIEW_COLS.has(column);
                                const isPctColumn = PCT_VIEW_COLS.has(column);
                                const isCriticalColumn = ["PAN", "Deductee name", "Section No"].includes(column);
                                const isDateColumn = DATE_VIEW_COLS.has(column);

                                // Tolerance: highlight numeric cells within [toleranceMin, toleranceMax]
                                let isInTolerance = false;
                                if (isNumericColumn && (toleranceMin !== "" || toleranceMax !== "")) {
                                  const numVal = Number(String(raw).replace(/[^0-9.\-]/g, ""));
                                  const tMin = toleranceMin !== "" ? Number(toleranceMin) : -Infinity;
                                  const tMax = toleranceMax !== "" ? Number(toleranceMax) : Infinity;
                                  if (Number.isFinite(numVal) && numVal >= tMin && numVal <= tMax) isInTolerance = true;
                                }

                                const cellColor = isInTolerance ? "#15803D" : isNumericColumn || isPctColumn ? "#0F766E" : isCriticalColumn ? "#000000" : isDateColumn ? "#7C3AED" : "#1E293B";

                                return (
                                  <TableCell
                                    key={column}
                                    sx={{
                                      minWidth: 180,
                                      width: 180,
                                      maxWidth: 180,
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                      verticalAlign: "middle",
                                      padding: "9px 10px",
                                      fontWeight: isCriticalColumn ? 700 : isNumericColumn || isPctColumn ? 600 : 400,
                                      color: cellColor,
                                      fontSize: "0.87rem",
                                      whiteSpace: "nowrap",
                                      fontFamily: isNumericColumn || isPctColumn ? "'Roboto Mono', monospace" : undefined,
                                      bgcolor: isInTolerance ? "#DCFCE7" : undefined,
                                      borderLeft: isInTolerance ? "3px solid #16A34A" : undefined
                                    }}
                                    title={isInTolerance ? `✓ Within tolerance [${toleranceMin || "-∞"}, ${toleranceMax || "+∞"}]` : cellValue}
                                  >
                                    {cellValue}
                                  </TableCell>
                                );
                              })}
                            </TableRow>
                          );
                        })}
                        {!viewPageRows.length ? (
                          <TableRow>
                            <TableCell colSpan={viewColumns.length}>
                              <Box sx={{ py: 3, textAlign: "center" }}>
                                <Typography variant="body2" sx={{ color: "text.secondary", fontWeight: 600 }}>
                                  📊 No rows match current filters
                                </Typography>
                              </Box>
                            </TableCell>
                          </TableRow>
                        ) : null}
                      </TableBody>
                    </Table>
                  </Box>
                </Paper>
            ) : null}

            {/* ── Per-column Excel-style filter Popover ── */}
            <Popover
              open={Boolean(viewFilterAnchor)}
              anchorEl={viewFilterAnchor?.el ?? null}
              onClose={() => setViewFilterAnchor(null)}
              anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
              transformOrigin={{ vertical: "top", horizontal: "left" }}
              PaperProps={{ sx: { minWidth: 260, p: 1.5, boxShadow: "0 8px 30px rgba(0,0,0,0.18)", borderRadius: 2 } }}
            >
              {viewFilterAnchor ? (
                <>
                  <Typography variant="caption" sx={{ fontWeight: 800, color: "text.secondary", textTransform: "uppercase", letterSpacing: 0.6, fontSize: 10, display: "block", mb: 1 }}>
                    Filter: {viewFilterAnchor.col}
                  </Typography>
                  <TextField
                    autoFocus
                    size="small"
                    fullWidth
                    placeholder={`Search in ${viewFilterAnchor.col}…`}
                    value={viewColFilters[viewFilterAnchor.col] ?? ""}
                    onChange={(e) =>
                      setViewColFilters((prev) => ({ ...prev, [viewFilterAnchor!.col]: e.target.value }))
                    }
                    onKeyDown={(e) => { if (e.key === "Enter") setViewFilterAnchor(null); }}
                    sx={{ mb: 1 }}
                  />
                  <Stack direction="row" spacing={1}>
                    <Button size="small" color="error" variant="outlined" fullWidth
                      onClick={() => {
                        setViewColFilters((prev) => { const next = { ...prev }; delete next[viewFilterAnchor!.col]; return next; });
                        setViewFilterAnchor(null);
                      }}
                      sx={{ fontWeight: 700, fontSize: 12 }}
                    >
                      Clear
                    </Button>
                    <Button size="small" variant="contained" fullWidth
                      onClick={() => setViewFilterAnchor(null)}
                      sx={{ fontWeight: 700, fontSize: 12, background: "linear-gradient(135deg,#1D4ED8,#2563EB)" }}
                    >
                      Apply
                    </Button>
                  </Stack>
                  {Object.keys(viewColFilters).some((k) => viewColFilters[k]?.trim()) ? (
                    <Button size="small" fullWidth sx={{ mt: 0.8, color: "#64748B", fontSize: 11 }}
                      onClick={() => { setViewColFilters({}); setViewFilterAnchor(null); }}
                    >
                      Clear all column filters
                    </Button>
                  ) : null}
                </>
              ) : null}
            </Popover>

          </CardContent>
        </GlassCard>
      ) : null}

      <Dialog open={saveDialogOpen} onClose={() => setSaveDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Save deduction details</DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 1.2, pt: "10px !important" }}>
          {savedDeductionRows.length ? (
            <Alert severity="warning">
              Existing client data found in DB ({savedDeductionRows.length.toLocaleString("en-IN")} rows). Choose overwrite all or append.
            </Alert>
          ) : (
            <Alert severity="info">No existing data found. This will create a new client-specific dataset.</Alert>
          )}
          {savedDeductionRows.length ? (
            <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
              <Button variant={saveMode === "overwrite" ? "contained" : "outlined"} onClick={() => setSaveMode("overwrite")}>
                Overwrite All
              </Button>
              <Button variant={saveMode === "append" ? "contained" : "outlined"} onClick={() => setSaveMode("append")}>
                Append Data
              </Button>
            </Stack>
          ) : null}
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Reviewed changes: Added {diffSummary.added}, Updated {diffSummary.updated}, Removed {diffSummary.removed}
          </Typography>
          {!approvalChecked ? <Alert severity="info">You can save directly. Marking reviewed is optional.</Alert> : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSaveDialogOpen(false)}>Cancel</Button>
          <Button onClick={persistDeductionDetails} variant="contained" disabled={savingRows}>
            {savingRows ? "Saving..." : "Save to DB"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
