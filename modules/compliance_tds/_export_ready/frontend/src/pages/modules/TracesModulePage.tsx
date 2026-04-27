import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Box, Button, CardContent, Chip, LinearProgress, MenuItem, Paper, Stack, TextField, Typography, Dialog, DialogActions, DialogContent, DialogTitle } from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import RefreshIcon from "@mui/icons-material/Refresh";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import BusinessRoundedIcon from "@mui/icons-material/BusinessRounded";
import ReceiptLongRoundedIcon from "@mui/icons-material/ReceiptLongRounded";
import AccountTreeRoundedIcon from "@mui/icons-material/AccountTreeRounded";
import InsightsRoundedIcon from "@mui/icons-material/InsightsRounded";
import { GlassCard } from "../../components/GlassCard";
import type { ParsedTdsResult, TdsChallan, TdsDeductee, TdsDeductor, TdsParseWarning } from "../../types/tracesConverter";
import { DataTable, type DataColumn } from "../../components/traces/DataTable";
import { SummaryCards } from "../../components/traces/SummaryCards";
import { useAuth } from "../../app/auth/AuthContext";
import { usePeekPanels } from "../../app/peek/PeekPanelContext";
import { useThemeMode } from "../../app/theme/ThemeModeContext";
type TabValue = "overview" | "bh" | "cd" | "dd";
type TdsChallanViewRow = TdsChallan & { slNo: number };
type TracesSubModule = "launcher" | "converter" | "savedData";

const emptyParsed: ParsedTdsResult = {
  fileHeader: null,
  deductor: null,
  challans: [],
  deductees: [],
  warnings: [],
  summary: {
    deductorName: null,
    tan: null,
    pan: null,
    financialYear: null,
    assessmentYear: null,
    returnType: null,
    quarter: null,
    totalChallans: 0,
    totalDeductees: 0,
    totalTds: 0
  }
};

function downloadBlob(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

function normalizeText(input: string) {
  return input.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
}

function decodeBytes(bytes: Uint8Array) {
  const encodings = ["utf-8", "windows-1252", "iso-8859-1"];
  let bestText = "";
  let bestScore = Number.POSITIVE_INFINITY;
  let bestEncoding = "utf-8";

  for (const encoding of encodings) {
    try {
      const text = new TextDecoder(encoding, { fatal: false }).decode(bytes);
      const score = (text.match(/\uFFFD/g) ?? []).length;
      if (score < bestScore) {
        bestScore = score;
        bestText = text;
        bestEncoding = encoding;
      }
    } catch {
      // Ignore unsupported decoder names.
    }
  }

  return { text: bestText, encoding: bestEncoding };
}

function looksBinary(bytes: Uint8Array) {
  const sample = bytes.subarray(0, Math.min(bytes.length, 4096));
  if (!sample.length) return false;

  let suspicious = 0;
  for (let i = 0; i < sample.length; i += 1) {
    const value = sample[i];
    if (value === 0) return true;
    if (value < 7 || (value > 13 && value < 32)) suspicious += 1;
  }

  return suspicious / sample.length > 0.18;
}

function blankToNull(value: string | undefined) {
  const normalized = (value ?? "").trim();
  return normalized ? normalized : null;
}

function safeField(fields: string[], idx: number) {
  return blankToNull(fields[idx]);
}

function parseRecordType(fields: string[]) {
  const fromSecond = (fields[1] ?? "").trim().toUpperCase();
  if (fromSecond === "FH" || fromSecond === "BH" || fromSecond === "CD" || fromSecond === "DD") return fromSecond;
  const fromFirst = (fields[0] ?? "").trim().toUpperCase();
  if (fromFirst === "FH" || fromFirst === "BH" || fromFirst === "CD" || fromFirst === "DD") return fromFirst;
  return null;
}

function parseAmount(raw: string | null) {
  if (!raw) return 0;
  const normalized = raw.replace(/,/g, "").replace(/[^\d.-]/g, "");
  if (!normalized || normalized === "." || normalized === "-" || normalized === "-.") return 0;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : 0;
}

function parseDate(raw: string | null) {
  if (!raw) return null;
  const cleaned = raw.replace(/[^\d]/g, "");
  if (!/^[0-3][0-9][0-1][0-9][0-9]{4}$/.test(cleaned)) return null;
  const dd = cleaned.slice(0, 2);
  const mm = cleaned.slice(2, 4);
  const yyyy = cleaned.slice(4, 8);
  return `${dd}-${mm}-${yyyy}`;
}

function findFirstByRegex(fields: string[], regex: RegExp) {
  const hit = fields.find((field) => regex.test((field ?? "").trim().toUpperCase()));
  return blankToNull(hit);
}

function findFirstFieldIndex(fields: string[], regex: RegExp) {
  return fields.findIndex((field) => regex.test((field ?? "").trim().toUpperCase()));
}

function extractFinancialYear(fields: string[]) {
  return formatPeriodCode(safeField(fields, 16));
}

function extractAssessmentYear(fields: string[]) {
  return formatPeriodCode(safeField(fields, 15));
}

function extractReturnType(fields: string[]) {
  const direct = safeField(fields, 4)?.trim().toUpperCase();
  if (direct && /^(24Q|26Q|27Q|27EQ)$/.test(direct)) return direct;
  for (const field of fields) {
    const value = (field ?? "").trim().toUpperCase();
    if (/^(24Q|26Q|27Q|27EQ)$/.test(value)) return value;
  }
  return null;
}

function extractQuarter(fields: string[]) {
  const directQuarter = safeField(fields, 17)?.trim().toUpperCase();
  if (directQuarter === "Q1" || directQuarter === "Q2" || directQuarter === "Q3" || directQuarter === "Q4") return directQuarter;
  const embedded = safeField(fields, 4)?.trim().toUpperCase().match(/Q([1-4])$/);
  return embedded ? `Q${embedded[1]}` : null;
}

function formatPeriodCode(raw: string | null) {
  if (!raw) return null;
  const normalized = raw.trim().replace(/[^0-9]/g, "");
  if (!/^[0-9]{6}$/.test(normalized)) return null;
  return `${normalized.slice(0, 4)}-${normalized.slice(4, 6)}`;
}

function parseChallan(fields: string[], rowNo: number, fallbackCounter: number): TdsChallan {
  const challanNo = safeField(fields, 11) ?? findFirstByRegex(fields, /^[0-9]{4,}$/);
  const bsrCode = safeField(fields, 15) ?? findFirstByRegex(fields, /^[0-9]{7}$/);
  const challanDate = parseDate(safeField(fields, 17)) ?? parseDate(findFirstByRegex(fields, /^[0-3][0-9][0-1][0-9][0-9]{4}$/));
  const incomeTax = parseAmount(safeField(fields, 21));
  const surcharge = parseAmount(safeField(fields, 22));
  const educationCess = parseAmount(safeField(fields, 23));
  const interest = parseAmount(safeField(fields, 24));
  const others = parseAmount(safeField(fields, 25));
  const totalAmount = parseAmount(safeField(fields, 26)) || incomeTax + surcharge + educationCess + interest + others;
  const challanKey = `${challanNo ?? "CH"}-${bsrCode ?? "BSR"}-${rowNo}-${fallbackCounter}`;
  const uniqueId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `uid-${Date.now()}-${rowNo}-${fallbackCounter}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    recordNo: rowNo,
    challanKey,
    uniqueId,
    challanNo,
    bsrCode,
    challanDate,
    incomeTax,
    surcharge,
    educationCess,
    interest,
    others,
    totalAmount,
    deducteeCount: 0,
    raw: fields
  };
}

function formatIndianAmount(value: number) {
  return value.toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

function buildFinancialYearOptions() {
  const currentYear = new Date().getFullYear();
  return [currentYear - 1, currentYear, currentYear + 1, currentYear + 2].map((startYear) => {
    const endYear = String((startYear + 1) % 100).padStart(2, "0");
    return `${startYear}-${endYear}`;
  });
}

function deriveAssessmentYear(financialYear: string) {
  const [startYear] = financialYear.split("-");
  const start = Number(startYear);
  if (!Number.isFinite(start)) return "";
  const nextStart = start + 1;
  return `${nextStart}-${String((nextStart + 1) % 100).padStart(2, "0")}`;
}

function deriveFinancialYearFromAssessmentYear(assessmentYear: string) {
  const [startYear] = assessmentYear.split("-");
  const start = Number(startYear);
  if (!Number.isFinite(start) || start <= 0) return "";
  const fyStart = start - 1;
  return `${fyStart}-${String(start % 100).padStart(2, "0")}`;
}

type SaveMode = "overwrite" | "append";
type SavedQuarterFilter = "ALL" | "Q1" | "Q2" | "Q3" | "Q4";
type TracesMetadata = {
  financialYear: string;
  assessmentYear: string;
  returnType: string;
  quarter: string;
};
const TRACES_DRAFT_KEY = "traces-converter-draft";

function parseDeductor(fields: string[], rowNo: number): TdsDeductor {
  const tanIndex = findFirstFieldIndex(fields, /^[A-Z]{4}[0-9]{5}[A-Z]$/);
  const panIndex = findFirstFieldIndex(fields, /^[A-Z]{5}[0-9]{4}[A-Z]$/);
  const emailIndex = findFirstFieldIndex(fields, /^[^\s@]+@[^\s@]+\.[^\s@]+$/);
  const mobileIndex = findFirstFieldIndex(fields, /^(?:\+91[\s-]?)?[6-9](?:[\s-]?\d){9}$/);
  const returnType = extractReturnType(fields);
  const ay = extractAssessmentYear(fields);
  const fy = extractFinancialYear(fields);
  const q = extractQuarter(fields);

  const markerIndexes = [tanIndex, panIndex, emailIndex, mobileIndex, 15, 16, 17].filter((idx) => idx > 0);
  const cutoff = markerIndexes.length ? Math.min(...markerIndexes) : fields.length;
  const body = fields.slice(2, cutoff).map((field) => field.trim()).filter(Boolean);
  const deductorName = body[0] ?? safeField(fields, 3) ?? safeField(fields, 4);
  const addressParts = body.slice(1).filter((part) => {
    const upper = part.toUpperCase();
    return !/^[A-Z]{4}[0-9]{5}[A-Z]$/.test(upper) && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(upper) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(part) && !/^(?:\+91[\s-]?)?[6-9](?:[\s-]?\d){9}$/.test(part.replace(/\s+/g, ""));
  });

  return {
    recordNo: rowNo,
    deductorName,
    address: addressParts.length ? addressParts.join(", ") : safeField(fields, 4) ?? safeField(fields, 5),
    tan: safeField(fields, tanIndex) ?? findFirstByRegex(fields, /^[A-Z]{4}[0-9]{5}[A-Z]$/),
    pan: safeField(fields, panIndex) ?? findFirstByRegex(fields, /^[A-Z]{5}[0-9]{4}[A-Z]$/),
    email: safeField(fields, emailIndex) ?? findFirstByRegex(fields, /^[^\s@]+@[^\s@]+\.[^\s@]+$/),
    mobile: safeField(fields, mobileIndex) ?? findFirstByRegex(fields, /^(?:\+91[\s-]?)?[6-9](?:[\s-]?\d){9}$/),
    financialYear: fy,
    assessmentYear: ay,
    returnType,
    quarter: q,
    raw: fields
  };
}

function parseDeductee(fields: string[], rowNo: number, currentChallan: TdsChallan, currentQuarter: string | null): TdsDeductee {
  const pan = safeField(fields, 9) ?? findFirstByRegex(fields, /^[A-Z]{5}[0-9]{4}[A-Z]$/);
  const deducteeName = safeField(fields, 12) ?? safeField(fields, 11) ?? safeField(fields, 13);
  const incomeTax = parseAmount(safeField(fields, 13));
  const surcharge = parseAmount(safeField(fields, 14));
  const educationCess = parseAmount(safeField(fields, 15));
  const totalTaxPaid = parseAmount(safeField(fields, 16)) || parseAmount(safeField(fields, 18));
  const amountPaid = parseAmount(safeField(fields, 22)) || totalTaxPaid;
  const paidDate = parseDate(safeField(fields, 23));
  const creditedDate = parseDate(safeField(fields, 24));
  const challanDateForDeductee = parseDate(safeField(fields, 25)) ?? currentChallan.challanDate;
  const rate = parseAmount(safeField(fields, 26)) || null;
  const section = safeField(fields, 34) ?? findFirstByRegex(fields, /^[0-9]{3}[A-Z]{0,2}$/);

  return {
    recordNo: rowNo,
    challanKey: currentChallan.challanKey,
    challanLink: currentChallan.challanKey,
    challanNo: currentChallan.challanNo,
    challanDate: currentChallan.challanDate,
    quarter: currentQuarter,
    deducteeName,
    pan,
    incomeTax,
    surcharge,
    educationCess,
    totalTaxPaid,
    amountPaid,
    paidDate,
    creditedDate,
    challanDateForDeductee,
    section,
    totalPaymentAmount: amountPaid,
    tdsAmount: totalTaxPaid || incomeTax,
    rate,
    raw: fields
  };
}

function parseTracesTdsText(content: string): ParsedTdsResult {
  const text = normalizeText(content);
  const lines = text.split("\n");

  let fileHeader: ParsedTdsResult["fileHeader"] = null;
  let deductor: TdsDeductor | null = null;
  let currentChallan: TdsChallan | null = null;
  let currentQuarter: string | null = null;
  let challanCounter = 0;

  const challans: TdsChallan[] = [];
  const deductees: TdsDeductee[] = [];
  const warnings: TdsParseWarning[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const rowNo = i + 1;
    const line = lines[i];
    if (!line || !line.trim()) continue;

    const fields = line.split("^").map((field) => field.trim());
    const recordType = parseRecordType(fields);
    if (!recordType) {
      continue;
    }

    try {
      if (recordType === "FH") {
        fileHeader = {
          recordNo: rowNo,
          fileType: safeField(fields, 2),
          fileVersion: safeField(fields, 3),
          financialYear: extractFinancialYear(fields),
          assessmentYear: extractAssessmentYear(fields),
          returnType: extractReturnType(fields),
          quarter: extractQuarter(fields),
          raw: fields
        };
        continue;
      }

      if (recordType === "BH") {
        deductor = parseDeductor(fields, rowNo);
        currentQuarter = deductor.quarter ?? fileHeader?.quarter ?? currentQuarter;
        continue;
      }

      if (recordType === "CD") {
        challanCounter += 1;
        const challan = parseChallan(fields, rowNo, challanCounter);
        challans.push(challan);
        currentChallan = challan;
        continue;
      }

      if (recordType === "DD") {
        if (!currentChallan) {
          warnings.push({ rowNo, message: "Deductee row found before challan row; row ignored", recordType });
          continue;
        }
        const deductee = parseDeductee(fields, rowNo, currentChallan, currentQuarter);
        deductees.push(deductee);
        currentChallan.deducteeCount += 1;
      }
    } catch (cause) {
      warnings.push({ rowNo, message: cause instanceof Error ? cause.message : "Malformed row", recordType });
    }
  }

  const summary = {
    deductorName: deductor?.deductorName ?? fileHeader?.raw?.[3] ?? null,
    tan: deductor?.tan ?? null,
    pan: deductor?.pan ?? null,
    financialYear: deductor?.financialYear ?? fileHeader?.financialYear ?? null,
    assessmentYear: deductor?.assessmentYear ?? fileHeader?.assessmentYear ?? null,
    returnType: deductor?.returnType ?? fileHeader?.returnType ?? null,
    quarter: deductor?.quarter ?? fileHeader?.quarter ?? null,
    totalChallans: challans.length,
    totalDeductees: deductees.length,
    totalTds: challans.reduce((sum, row) => sum + row.totalAmount, 0)
  };

  return {
    fileHeader,
    deductor,
    challans,
    deductees,
    warnings,
    summary
  };
}

function addBorders(sheet: any) {
  sheet.eachRow((row: any, rowNo: number) => {
    row.eachCell((cell: any) => {
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        right: { style: "thin" },
        bottom: { style: "thin" }
      };
      if (rowNo > 1) cell.alignment = { vertical: "middle", wrapText: true };
    });
  });
}

async function toWorkbookBuffer(parsed: ParsedTdsResult) {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();

  const deductorSheet = workbook.addWorksheet("Deductor");
  const deductorRows = parsed.deductor
    ? [
        {
          recordNo: parsed.deductor.recordNo,
          deductorName: parsed.deductor.deductorName,
          address: parsed.deductor.address,
          tan: parsed.deductor.tan,
          pan: parsed.deductor.pan,
          email: parsed.deductor.email,
          mobile: parsed.deductor.mobile
        }
      ]
    : [];
  deductorSheet.columns = [
    { header: "Record No", key: "recordNo", width: 12 },
    { header: "Deductor Name", key: "deductorName", width: 28 },
    { header: "Address", key: "address", width: 32 },
    { header: "TAN", key: "tan", width: 16 },
    { header: "PAN", key: "pan", width: 16 },
    { header: "Email", key: "email", width: 28 },
    { header: "Mobile", key: "mobile", width: 18 }
  ];
  deductorRows.forEach((row) => deductorSheet.addRow(row));

  const challanSheet = workbook.addWorksheet("Challans");
  challanSheet.columns = [
    { header: "Record No", key: "recordNo", width: 12 },
    { header: "Unique ID", key: "uniqueId", width: 28 },
    { header: "Challan No", key: "challanNo", width: 18 },
    { header: "BSR Code", key: "bsrCode", width: 16 },
    { header: "Challan Date", key: "challanDate", width: 16 },
    { header: "Income Tax", key: "incomeTax", width: 14 },
    { header: "Surcharge", key: "surcharge", width: 14 },
    { header: "Education Cess", key: "educationCess", width: 16 },
    { header: "Interest", key: "interest", width: 14 },
    { header: "Others", key: "others", width: 14 },
    { header: "Total Amount", key: "totalAmount", width: 16 },
    { header: "Deductee Count", key: "deducteeCount", width: 16 }
  ];
  parsed.challans.forEach((row) =>
    challanSheet.addRow({
      recordNo: row.recordNo,
      uniqueId: row.uniqueId,
      challanNo: row.challanNo,
      bsrCode: row.bsrCode,
      challanDate: row.challanDate,
      incomeTax: row.incomeTax,
      surcharge: row.surcharge,
      educationCess: row.educationCess,
      interest: row.interest,
      others: row.others,
      totalAmount: row.totalAmount,
      deducteeCount: row.deducteeCount
    })
  );
  ["F", "G", "H", "I", "J", "K"].forEach((column) => {
    challanSheet.getColumn(column).numFmt = "#,##,##0";
  });

  const deducteeSheet = workbook.addWorksheet("Deductees");
  deducteeSheet.columns = [
    { header: "Record No", key: "recordNo", width: 12 },
    { header: "Challan Link", key: "challanLink", width: 28 },
    { header: "Challan No", key: "challanNo", width: 18 },
    { header: "Challan Date", key: "challanDate", width: 16 },
    { header: "Quarter", key: "quarter", width: 12 },
    { header: "Deductee Name", key: "deducteeName", width: 28 },
    { header: "PAN", key: "pan", width: 16 },
    { header: "Income Tax", key: "incomeTax", width: 14 },
    { header: "Surcharge", key: "surcharge", width: 14 },
    { header: "Education Cess", key: "educationCess", width: 16 },
    { header: "Total Tax Paid", key: "totalTaxPaid", width: 16 },
    { header: "Section", key: "section", width: 12 },
    { header: "Paid Date", key: "paidDate", width: 16 },
    { header: "Credited Date", key: "creditedDate", width: 16 },
    { header: "Deductee Challan Date", key: "challanDateForDeductee", width: 18 },
    { header: "Amount Paid", key: "amountPaid", width: 14 },
    { header: "Total Payment", key: "totalPaymentAmount", width: 14 },
    { header: "TDS Amount", key: "tdsAmount", width: 14 },
    { header: "Rate", key: "rate", width: 12 }
  ];
  parsed.deductees.forEach((row) =>
    deducteeSheet.addRow({
      recordNo: row.recordNo,
      challanLink: row.challanLink,
      challanNo: row.challanNo,
      challanDate: row.challanDate,
      quarter: row.quarter,
      deducteeName: row.deducteeName,
      pan: row.pan,
      incomeTax: row.incomeTax,
      surcharge: row.surcharge,
      educationCess: row.educationCess,
      totalTaxPaid: row.totalTaxPaid,
      section: row.section,
      amountPaid: row.amountPaid,
      paidDate: row.paidDate,
      creditedDate: row.creditedDate,
      challanDateForDeductee: row.challanDateForDeductee,
      totalPaymentAmount: row.totalPaymentAmount,
      tdsAmount: row.tdsAmount,
      rate: row.rate
    })
  );

  const summarySheet = workbook.addWorksheet("Summary");
  summarySheet.columns = [
    { header: "Field", key: "field", width: 24 },
    { header: "Value", key: "value", width: 30 }
  ];
  [
    { field: "Deductor Name", value: parsed.summary.deductorName ?? "-" },
    { field: "TAN", value: parsed.summary.tan ?? "-" },
    { field: "PAN", value: parsed.summary.pan ?? "-" },
    { field: "Financial Year / Tax Year", value: parsed.summary.financialYear ?? "-" },
    { field: "Assessment Year", value: parsed.summary.assessmentYear ?? "-" },
    { field: "Return Type", value: parsed.summary.returnType ?? "-" },
    { field: "Quarter", value: parsed.summary.quarter ?? "-" },
    { field: "Total Challans", value: parsed.summary.totalChallans },
    { field: "Total Deductees", value: parsed.summary.totalDeductees },
    { field: "Total Amount", value: parsed.summary.totalTds }
  ].forEach((row) => summarySheet.addRow(row));

  [deductorSheet, challanSheet, deducteeSheet, summarySheet].forEach((sheet) => {
    const header = sheet.getRow(1);
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF123B6D" } };
    header.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.autoFilter = {
      from: "A1",
      to: `${sheet.getColumn(sheet.columnCount).letter}${sheet.rowCount}`
    };
    addBorders(sheet);
  });

  return workbook.xlsx.writeBuffer();
}

function toCsv(rows: TdsChallan[]) {
  const headers = [
    "Record No",
    "Unique ID",
    "Challan No",
    "Challan Date",
    "BSR Code",
    "Income Tax",
    "Surcharge",
    "Education Cess",
    "Interest",
    "Others",
    "Total Amount",
    "Deductee Count"
  ];
  const escapeCsv = (value: unknown) => {
    const text = String(value ?? "");
    if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
  };
  const lines = rows.map((row) =>
    [
      row.recordNo,
      row.uniqueId,
      row.challanNo,
      row.challanDate,
      row.bsrCode,
      row.incomeTax,
      row.surcharge,
      row.educationCess,
      row.interest,
      row.others,
      row.totalAmount,
      row.deducteeCount
    ]
      .map(escapeCsv)
      .join(",")
  );
  return `${headers.map(escapeCsv).join(",")}\r\n${lines.join("\r\n")}`;
}

export function TracesModulePage() {
  const { apiClient, activeWorkspaceId, activeClientId, workspaces, companies, setActiveClientId, logout } = useAuth();
  const { mode } = useThemeMode();
  const isDark = mode === "dark";
  const { openPanel } = usePeekPanels();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [parsed, setParsed] = useState<ParsedTdsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabValue>("overview");
  const [subModule, setSubModule] = useState<TracesSubModule>("launcher");
  const [showUniqueId, setShowUniqueId] = useState(true);
  const [financialYear, setFinancialYear] = useState("");
  const [assessmentYear, setAssessmentYear] = useState("");
  const [returnType, setReturnType] = useState("26Q");
  const [quarter, setQuarter] = useState("Q1");
  const [savedQuarterFilter, setSavedQuarterFilter] = useState<SavedQuarterFilter>("ALL");
  const [duplicateDialogOpen, setDuplicateDialogOpen] = useState(false);
  const [duplicateMode, setDuplicateMode] = useState<SaveMode>("overwrite");
  const [existingRecordId, setExistingRecordId] = useState<string | null>(null);
  const fyOptions = useMemo(() => buildFinancialYearOptions(), []);
  const returnTypeOptions = ["24Q", "26Q", "27Q", "27EQ"];
  const quarterOptions = ["Q1", "Q2", "Q3", "Q4"];
  const savedQuarterOptions: SavedQuarterFilter[] = ["ALL", "Q1", "Q2", "Q3", "Q4"];
  const activeWorkspace = useMemo(() => workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? null, [workspaces, activeWorkspaceId]);
  const activeClient = useMemo(() => companies.find((client) => client.id === activeClientId) ?? null, [companies, activeClientId]);

  const openPicker = () => inputRef.current?.click();

  const openRecordPanel = (title: string, payload: Record<string, unknown>) => {
    const entries = Object.entries(payload).filter(([key]) => key !== "raw");
    openPanel({
      title,
      subtitle: "Peek Details",
      content: (
        <Stack spacing={1}>
          {entries.map(([key, value]) => (
            <Paper key={key} variant="outlined" sx={{ p: 1 }}>
              <Typography variant="caption" sx={{ fontWeight: 900, color: "text.secondary", letterSpacing: 0.8 }}>
                {key}
              </Typography>
              <Typography variant="body2" sx={{ mt: 0.5, wordBreak: "break-word" }}>
                {value == null ? "-" : typeof value === "object" ? JSON.stringify(value) : String(value)}
              </Typography>
            </Paper>
          ))}
        </Stack>
      ),
      width: 520
    });
  };

  useEffect(() => {
    if (parsed) return;
    const raw = sessionStorage.getItem(TRACES_DRAFT_KEY);
    if (!raw) return;
    try {
      const draft = JSON.parse(raw) as {
        parsed?: ParsedTdsResult;
        financialYear?: string;
        assessmentYear?: string;
        returnType?: string;
        quarter?: string;
      };
      if (draft.parsed) {
        setParsed(draft.parsed);
        setSubModule("converter");
        setFinancialYear(draft.financialYear ?? "");
        setAssessmentYear(draft.assessmentYear ?? "");
        setReturnType(draft.returnType ?? "26Q");
        setQuarter(draft.quarter ?? "Q1");
      }
    } catch {
      sessionStorage.removeItem(TRACES_DRAFT_KEY);
    }
  }, [parsed]);

  useEffect(() => {
    if (financialYear || fyOptions.length === 0) return;
    const initialFy = fyOptions[fyOptions.length - 1] ?? "";
    setFinancialYear(initialFy);
    setAssessmentYear(deriveAssessmentYear(initialFy));
  }, [financialYear, fyOptions]);

  useEffect(() => {
    if (!activeWorkspace || activeClient || activeWorkspace.clients.length !== 1) return;
    setActiveClientId(activeWorkspace.clients[0].id);
  }, [activeWorkspace, activeClient, setActiveClientId]);

  const handleFinancialYearChange = (value: string) => {
    setFinancialYear(value);
    setAssessmentYear(deriveAssessmentYear(value));
  };

  const handleAssessmentYearChange = (value: string) => {
    setAssessmentYear(value);
    setFinancialYear(deriveFinancialYearFromAssessmentYear(value));
  };

  const resetAll = () => {
    setSelectedFile(null);
    setParsed(null);
    setMessage(null);
    setError(null);
    setActiveTab("overview");
    sessionStorage.removeItem(TRACES_DRAFT_KEY);
    if (inputRef.current) inputRef.current.value = "";
  };

  const handleFilePick = (file: File | null) => {
    setSelectedFile(file);
    setMessage(file ? `Selected ${file.name}. Click Convert to map the TRACES data.` : "No file selected.");
    setError(null);
    setParsed(null);
    setExistingRecordId(null);
  };

  const loadSavedData = async (quarterValue: SavedQuarterFilter) => {
    if (!activeWorkspaceId || !activeClientId) {
      setError("Select an active workspace and client before viewing saved data.");
      return;
    }
    if (!financialYear || !assessmentYear || !returnType) {
      setError("Choose Financial Year / Tax Year, Assessment Year, and Return Type first.");
      return;
    }

    setLoading(true);
    setMessage(null);
    setError(null);
    try {
      const params = new URLSearchParams({
        financialYear,
        assessmentYear,
        quarter: quarterValue,
        returnType
      });
      const res = await apiClient.get(`/traces-converter/saved/latest?${params.toString()}`);
      const data = res.data as { record?: { id: string; parsedData?: ParsedTdsResult; quarter?: string; returnType?: string } | null; records?: unknown[] };
      if (data.record?.parsedData) {
        setParsed(data.record.parsedData);
        setSubModule("savedData");
        setSelectedFile(null);
        if (inputRef.current) inputRef.current.value = "";
        setExistingRecordId(data.record.id);
        setActiveTab("overview");
        setMessage(
          quarterValue === "ALL"
            ? `Loaded consolidated saved data for ${financialYear} and ${returnType}.`
            : `Loaded saved data for ${financialYear}, ${returnType}, ${quarterValue}.`
        );
      } else {
        setParsed(null);
        setExistingRecordId(null);
        setMessage(null);
        setError(quarterValue === "ALL" ? "No saved records found to consolidate." : "No saved record found for the selected period.");
      }
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "Unable to load saved data";
      if (text.toLowerCase().includes("session expired")) {
        logout();
        setError("Session expired. Please log in again to view saved data.");
        return;
      }
      setError(text);
    } finally {
      setLoading(false);
    }
  };

  const validateMetadata = (result: ParsedTdsResult) => {
    const mismatches: string[] = [];
    const fileFy = result.summary.financialYear ?? "";
    const fileAy = result.summary.assessmentYear ?? "";
    const fileReturnType = result.summary.returnType ?? "";
    const fileQuarter = result.summary.quarter ?? "";

    if (financialYear && fileFy && financialYear !== fileFy) mismatches.push(`Financial Year mismatch: selected ${financialYear}, file has ${fileFy}`);
    if (assessmentYear && fileAy && assessmentYear !== fileAy) mismatches.push(`Assessment Year mismatch: selected ${assessmentYear}, file has ${fileAy}`);
    if (returnType && fileReturnType && returnType !== fileReturnType) mismatches.push(`TDS Return type mismatch: selected ${returnType}, file has ${fileReturnType}`);
    if (quarter && fileQuarter && quarter !== fileQuarter) mismatches.push(`Quarter mismatch: selected ${quarter}, file has ${fileQuarter}`);
    return mismatches;
  };

  const handleConvert = async () => {
    if (!selectedFile) {
      setError("Please upload a .tds file first.");
      return;
    }

    setLoading(true);
    setMessage(null);
    setError(null);
    try {
      const bytes = new Uint8Array(await selectedFile.arrayBuffer());
      if (looksBinary(bytes)) {
        setParsed(null);
        setError("The file looks binary or compressed. Please upload a readable TRACES .tds text file.");
        return;
  }

      const { text } = decodeBytes(bytes);
      const parsedResult = parseTracesTdsText(text);
      const mismatches = validateMetadata(parsedResult);
      if (mismatches.length) {
        setParsed(null);
        setActiveTab("overview");
        setMessage(null);
        setError(mismatches.join(" | "));
        return;
      } else {
        setParsed(parsedResult);
        setSubModule("converter");
        setActiveTab("overview");
        sessionStorage.setItem(
          TRACES_DRAFT_KEY,
          JSON.stringify({
            parsed: parsedResult,
            financialYear,
            assessmentYear,
            returnType,
            quarter
          })
        );
        setMessage(`Converted ${selectedFile.name} successfully. Review the dashboard below before saving.`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Conversion failed");
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadExcel = async () => {
    if (!parsed) return;
    try {
      const buffer = await toWorkbookBuffer(parsed);
      downloadBlob(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `tds-converted-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Excel export failed");
    }
  };

  const handleDownloadCsv = () => {
    if (!parsed) return;
    try {
      downloadBlob(new Blob([toCsv(parsed.challans)], { type: "text/csv;charset=utf-8" }), `tds-converted-${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "CSV export failed");
    }
  };

  const handleSaveClick = async (mode?: SaveMode) => {
    if (!parsed) {
      setError("Convert a .tds file first.");
      return;
    }
    if (!activeWorkspaceId || !activeClientId) {
      setError("Select an active workspace and client before saving to PostgreSQL.");
      return;
    }
    if (metadataIssues.length) {
      setError(metadataIssues.join(" | "));
      return;
    }

    const payload = {
      financialYear,
      assessmentYear,
      quarter,
      returnType,
      sourceFileName: selectedFile?.name ?? null,
      mode,
      parsed
    };

    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const res = await apiClient.post("/traces-converter/saved", payload);
      const data = res.data as { record?: { id: string; parsedData?: ParsedTdsResult }; mode?: string };
      if (data.record?.parsedData) {
        setParsed(data.record.parsedData);
        setExistingRecordId(data.record.id);
        sessionStorage.setItem(
          TRACES_DRAFT_KEY,
          JSON.stringify({
            parsed: data.record.parsedData,
            financialYear,
            assessmentYear,
            returnType,
            quarter
          })
        );
      }
      setDuplicateDialogOpen(false);
      setMessage(data.mode === "append" ? "Appended to saved TRACES data." : "TRACES data saved successfully.");
    } catch (cause) {
      const messageText = cause instanceof Error ? cause.message : "Save failed";
      if (messageText.toLowerCase().includes("session expired")) {
        logout();
        setDuplicateDialogOpen(false);
        setError("Session expired. Please log in again. Your converted data is kept in this browser tab.");
        return;
      }
      if (messageText.toLowerCase().includes("duplicate") || messageText.toLowerCase().includes("already exists")) {
        setDuplicateDialogOpen(true);
        return;
      }
      setError(messageText);
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    if (!activeWorkspaceId || !activeClientId) {
      setError("Select an active workspace and client before saving to PostgreSQL.");
      return;
    }
    if (existingRecordId) {
      setDuplicateDialogOpen(true);
      return;
    }
    await handleSaveClick();
  };

  const summaryItems = useMemo(() => {
    if (!parsed) return [];
  return [
      { label: "Deductor", value: parsed.summary.deductorName ?? "-" },
      { label: "TAN", value: parsed.summary.tan ?? "-" },
      { label: "FY", value: parsed.summary.financialYear ?? "-" },
      { label: "AY", value: parsed.summary.assessmentYear ?? "-" },
      { label: "Type", value: parsed.summary.returnType ?? "-" },
      { label: "Quarter", value: parsed.summary.quarter ?? "-" },
      { label: "Challans", value: parsed.summary.totalChallans },
      { label: "Deductees", value: parsed.summary.totalDeductees },
      { label: "Total TDS Paid", value: parsed.summary.totalTds.toLocaleString("en-IN", { maximumFractionDigits: 0 }) }
    ];
  }, [parsed]);

  const cdRows = useMemo<TdsChallanViewRow[]>(() => {
    if (!parsed?.challans.length) return [];
    return parsed.challans.map((row, index) => ({ ...row, slNo: index + 1 }));
  }, [parsed]);

  const metadataIssues = useMemo(() => (parsed ? validateMetadata(parsed) : []), [parsed, financialYear, assessmentYear, quarter, returnType]);
  const canSave = Boolean(parsed) && metadataIssues.length === 0;
  const hasParsed = Boolean(parsed);
  const dashboardStats = useMemo(() => {
    if (!parsed) {
      return {
        avgTdsPerChallan: 0,
        avgDeducteesPerChallan: 0,
        completionRatio: 0
      };
    }
    const challans = Math.max(1, parsed.summary.totalChallans);
    const avgTdsPerChallan = parsed.summary.totalTds / challans;
    const avgDeducteesPerChallan = parsed.summary.totalDeductees / challans;
    const completionRatio = Math.min(100, Math.round(((parsed.summary.totalChallans + parsed.summary.totalDeductees) / Math.max(1, parsed.summary.totalDeductees + 200)) * 100));
    return { avgTdsPerChallan, avgDeducteesPerChallan, completionRatio };
  }, [parsed]);
useEffect(() => {
    if (subModule !== "savedData") return;
    if (!activeWorkspaceId || !activeClientId || !financialYear || !assessmentYear || !quarter || !returnType || selectedFile) return;
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams({
          financialYear,
          assessmentYear,
          quarter,
          returnType
        });
        const res = await apiClient.get(`/traces-converter/saved/latest?${params.toString()}`);
        const data = res.data as { record?: { id: string; parsedData?: ParsedTdsResult; financialYear?: string; assessmentYear?: string; quarter?: string; returnType?: string } | null };
        if (cancelled) return;
        if (data.record?.parsedData) {
          setParsed(data.record.parsedData);
          setExistingRecordId(data.record.id);
          setSubModule("savedData");
          setActiveTab("overview");
          setMessage(`Loaded saved TRACES data for ${financialYear} ${quarter}.`);
          setError(null);
        } else {
          setExistingRecordId(null);
        }
      } catch {
        if (!cancelled) setExistingRecordId(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiClient, activeWorkspaceId, activeClientId, financialYear, assessmentYear, quarter, returnType, selectedFile, subModule]);

  return (
    <Box
      className="vfx-pop"
      sx={{
        display: "grid",
        gap: 1.2,
        pb: 1,
        background: isDark
          ? "linear-gradient(180deg, #000000 0%, #000000 100%)"
          : "radial-gradient(circle at top left, rgba(29,78,216,0.08), transparent 28%), radial-gradient(circle at top right, rgba(15,118,110,0.08), transparent 24%), linear-gradient(180deg, rgba(245,247,251,0.92), rgba(245,247,251,1))",
        color: isDark ? "#FFFFFF" : "inherit",
        "& .MuiPaper-root": isDark
          ? {
              background: "#000000",
              color: "#FFFFFF",
              borderColor: "rgba(255,255,255,0.24)"
            }
          : undefined,
        "& .MuiTypography-root": isDark ? { color: "inherit" } : undefined,
        "& .MuiTableCell-root": isDark ? { color: "#FFFFFF", borderColor: "rgba(255,255,255,0.2)" } : undefined,
        "& .MuiInputBase-input, & .MuiFormLabel-root, & .MuiChip-label, & .MuiButton-root": isDark ? { color: "#FFFFFF" } : undefined,
        "& .MuiOutlinedInput-notchedOutline": isDark ? { borderColor: "rgba(255,255,255,0.28)" } : undefined
      }}
    >
      <GlassCard sx={{ overflow: "hidden" }}>
        <Box
          sx={{
            p: { xs: 1.35, md: 1.8 },
            background: isDark
              ? "linear-gradient(135deg, rgba(0,0,0,1), rgba(6,8,12,0.98) 56%, rgba(12,16,22,0.96))"
              : "linear-gradient(135deg, rgba(17, 48, 94, 0.98), rgba(29, 78, 216, 0.90) 56%, rgba(14, 116, 144, 0.88))",
            color: "#fff",
            position: "relative",
            overflow: "hidden"
          }}
        >
          <Box
            sx={{
              position: "absolute",
              inset: "auto -40px -70px auto",
              width: 220,
              height: 220,
              borderRadius: "50%",
              background: "radial-gradient(circle, rgba(255,255,255,0.18), transparent 68%)",
              filter: "blur(2px)",
              pointerEvents: "none"
            }}
          />
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr", md: "minmax(0, 1.5fr) minmax(280px, 0.9fr)" },
              gap: 1.2,
              alignItems: "start"
            }}
          >
            <Stack spacing={0.7} sx={{ maxWidth: 920 }}>
              <Chip
                label="TRACES"
                sx={{
                  width: "fit-content",
                  bgcolor: "rgba(255,255,255,0.16)",
                  color: "#fff",
                  fontWeight: 800,
                  letterSpacing: 1,
                  "& .MuiChip-label": { fontSize: "0.88rem" }
                }}
              />
              <Typography variant="h4" sx={{ fontWeight: 900, letterSpacing: -0.35, fontSize: { xs: "1.35rem", md: "1.75rem" } }}>
                {subModule === "launcher" ? "TRACES Sub-Modules" : subModule === "savedData" ? "Saved Data Viewer" : ".tds Converter"}
              </Typography>
              <Stack direction="row" spacing={0.9} sx={{ flexWrap: "wrap" }}>
                <Button
                  variant={subModule === "launcher" ? "contained" : "outlined"}
                  size="small"
                  onClick={() => setSubModule("launcher")}
                  sx={{
                    borderRadius: 99,
                    color: "#fff",
                    borderColor: "rgba(255,255,255,0.3)",
                    bgcolor: subModule === "launcher" ? "rgba(255,255,255,0.2)" : "transparent",
                    "&:hover": { borderColor: "rgba(255,255,255,0.5)", bgcolor: "rgba(255,255,255,0.18)" }
                  }}
                >
                  Sub-Modules
                </Button>
                <Button
                  variant={subModule === "converter" ? "contained" : "outlined"}
                  size="small"
                  onClick={() => setSubModule("converter")}
                  sx={{
                    borderRadius: 99,
                    color: "#fff",
                    borderColor: "rgba(255,255,255,0.3)",
                    bgcolor: subModule === "converter" ? "rgba(255,255,255,0.2)" : "transparent",
                    "&:hover": { borderColor: "rgba(255,255,255,0.5)", bgcolor: "rgba(255,255,255,0.18)" }
                  }}
                >
                  TDS Converter
                </Button>
                <Button
                  variant={subModule === "savedData" ? "contained" : "outlined"}
                  size="small"
                  onClick={() => {
                    setSubModule("savedData");
                    setActiveTab("overview");
                  }}
                  sx={{
                    borderRadius: 99,
                    color: "#fff",
                    borderColor: "rgba(255,255,255,0.3)",
                    bgcolor: subModule === "savedData" ? "rgba(255,255,255,0.2)" : "transparent",
                    "&:hover": { borderColor: "rgba(255,255,255,0.5)", bgcolor: "rgba(255,255,255,0.18)" }
                  }}
                >
                  View Saved Data
                </Button>
              </Stack>
              <Stack direction="row" spacing={0.7} sx={{ flexWrap: "wrap", pt: 0.15 }}>
                <Chip label={selectedFile ? selectedFile.name : "No file selected"} sx={{ bgcolor: "rgba(255,255,255,0.16)", color: "#fff", fontWeight: 700, "& .MuiChip-label": { fontSize: "0.88rem" } }} />
                <Chip label={`${parsed?.summary.totalChallans ?? 0} challans`} sx={{ bgcolor: "rgba(255,255,255,0.16)", color: "#fff", fontWeight: 700, "& .MuiChip-label": { fontSize: "0.88rem" } }} />
                <Chip label={`${parsed?.summary.totalDeductees ?? 0} deductees`} sx={{ bgcolor: "rgba(255,255,255,0.16)", color: "#fff", fontWeight: 700, "& .MuiChip-label": { fontSize: "0.88rem" } }} />
                <Chip label={activeWorkspace ? `Workspace: ${activeWorkspace.name}` : "Workspace not selected"} sx={{ bgcolor: "rgba(255,255,255,0.16)", color: "#fff", fontWeight: 700, "& .MuiChip-label": { fontSize: "0.88rem" } }} />
                <Chip label={activeClient ? `Client: ${activeClient.name}` : "Client not selected"} sx={{ bgcolor: "rgba(255,255,255,0.16)", color: "#fff", fontWeight: 700, "& .MuiChip-label": { fontSize: "0.88rem" } }} />
              </Stack>
            </Stack>
            <Paper
              elevation={0}
              sx={{
                p: 1.2,
                bgcolor: isDark ? "rgba(0,0,0,0.6)" : "rgba(255,255,255,0.08)",
                border: isDark ? "1px solid rgba(255,255,255,0.2)" : "1px solid rgba(255,255,255,0.16)",
                color: "#fff",
                backdropFilter: "blur(14px)"
              }}
            >
              <Stack spacing={0.55}>
                <Typography sx={{ fontWeight: 900, fontSize: "1.05rem" }}>Quick Status</Typography>
                <Stack spacing={0.35}>
                  <Typography variant="body2" sx={{ opacity: 0.92, fontSize: "0.9rem" }}>
                    {subModule === "launcher"
                      ? "Choose a module to start quickly."
                      : hasParsed
                        ? "File converted and ready for review."
                        : "Upload a file, then convert to see the dashboard."}
                  </Typography>
                  <Typography variant="body2" sx={{ opacity: 0.92, fontSize: "0.9rem" }}>
                    Save uses the active workspace and client in PostgreSQL.
                  </Typography>
                  <Typography variant="body2" sx={{ opacity: 0.92, fontSize: "0.9rem" }}>
                    Use `ALL` quarter to view consolidated saved records.
                  </Typography>
                </Stack>
              </Stack>
            </Paper>
          </Box>
        </Box>
      </GlassCard>

      <Box sx={{ display: "grid", gap: 0.9, mt: -0.2 }}>
        {message ? <Alert severity="success">{message}</Alert> : null}
        {error ? <Alert severity="error">{error}</Alert> : null}
      </Box>

      {subModule === "launcher" ? (
        <GlassCard>
          <CardContent sx={{ p: { xs: 1.6, md: 2 } }}>
            <Typography sx={{ fontWeight: 950, fontSize: "1.08rem", mb: 1.3 }}>Launch a TRACES sub-module</Typography>
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 1.2 }}>
              <Paper
                variant="outlined"
                sx={{
                  p: 1.6,
                  borderRadius: 3,
                  borderColor: "rgba(29,78,216,0.2)",
                  background: "linear-gradient(145deg, rgba(29,78,216,0.10), rgba(15,118,110,0.06))"
                }}
              >
                <Stack spacing={1}>
                  <Chip label="SUB MODULE 01" size="small" sx={{ width: "fit-content", fontWeight: 800 }} />
                  <Typography sx={{ fontWeight: 900, fontSize: "1.12rem" }}>TDS Converter</Typography>
                  <Typography variant="body2" sx={{ color: "text.secondary" }}>
                    Upload `.tds`, convert, export to Excel/CSV, and save to client DB.
                  </Typography>
                  <Button variant="contained" onClick={() => setSubModule("converter")} sx={{ width: "fit-content" }}>
                    Open Converter
                  </Button>
                </Stack>
              </Paper>
              <Paper
                variant="outlined"
                sx={{
                  p: 1.6,
                  borderRadius: 3,
                  borderColor: "rgba(15,118,110,0.2)",
                  background: "linear-gradient(145deg, rgba(15,118,110,0.10), rgba(29,78,216,0.06))"
                }}
              >
                <Stack spacing={1}>
                  <Chip label="SUB MODULE 02" size="small" sx={{ width: "fit-content", fontWeight: 800 }} />
                  <Typography sx={{ fontWeight: 900, fontSize: "1.12rem" }}>View Saved Data</Typography>
                  <Typography variant="body2" sx={{ color: "text.secondary" }}>
                    Open saved workspace pages with Overview, Deductor, Challan, and Deduction quick navigation.
                  </Typography>
                  <Button
                    variant="contained"
                    color="secondary"
                    onClick={() => {
                      setSubModule("savedData");
                      setActiveTab("overview");
                    }}
                    sx={{ width: "fit-content" }}
                  >
                    Open Saved Data
                  </Button>
                </Stack>
              </Paper>
            </Box>
          </CardContent>
        </GlassCard>
      ) : null}

      {subModule === "converter" ? (
        <GlassCard>
          <Box id="import-view" sx={{ position: "relative", top: -88 }} />
          <CardContent sx={{ p: { xs: 1.5, md: 1.9 } }}>
            <Paper
              variant="outlined"
              sx={{
                p: 1.45,
                borderRadius: 3,
                background: "linear-gradient(180deg, #FFFFFF 0%, #FBFDFF 100%)"
              }}
            >
              <Stack spacing={2}>
                <Box>
                  <Typography sx={{ fontWeight: 950, fontSize: "1.05rem" }}>Return Setup</Typography>
                  <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.4 }}>
                    Choose the period and return type before converting or saving.
                  </Typography>
                </Box>

                <Stack direction={{ xs: "column", md: "row" }} spacing={1.2}>
                  <TextField select fullWidth label="Financial Year / Tax Year" value={financialYear} onChange={(e) => handleFinancialYearChange(e.target.value)}>
                    {fyOptions.map((value) => (
                      <MenuItem key={value} value={value}>
                        {value}
                      </MenuItem>
                    ))}
                  </TextField>
                  <TextField select fullWidth label="Assessment Year" value={assessmentYear} onChange={(e) => handleAssessmentYearChange(e.target.value)}>
                    {fyOptions.map((value) => (
                      <MenuItem key={deriveAssessmentYear(value)} value={deriveAssessmentYear(value)}>
                        {deriveAssessmentYear(value)}
                      </MenuItem>
                    ))}
                  </TextField>
                </Stack>
                <Stack direction={{ xs: "column", md: "row" }} spacing={1.2}>
                  <TextField select fullWidth label="TDS Return Type" value={returnType} onChange={(e) => setReturnType(e.target.value)}>
                    {returnTypeOptions.map((value) => (
                      <MenuItem key={value} value={value}>
                        {value}
                      </MenuItem>
                    ))}
                  </TextField>
                  <TextField select fullWidth label="Quarter" value={quarter} onChange={(e) => setQuarter(e.target.value)}>
                    {quarterOptions.map((value) => (
                      <MenuItem key={value} value={value}>
                        {value}
                      </MenuItem>
                    ))}
                  </TextField>
                </Stack>
              </Stack>
            </Paper>

            <Box
              sx={{
                mt: 1.1,
                border: "1.5px dashed",
                borderColor: dragActive ? "primary.main" : "divider",
                borderRadius: 3,
                p: 1.55,
                bgcolor: dragActive ? "rgba(29,78,216,0.05)" : "background.paper",
                transition: "all 180ms ease",
                boxShadow: dragActive ? "0 12px 28px rgba(29,78,216,0.12)" : "none"
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setDragActive(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                handleFilePick(e.dataTransfer.files?.[0] ?? null);
              }}
            >
              <Stack spacing={1.5}>
                <Typography sx={{ fontWeight: 950 }}>Upload .tds file</Typography>
                <Typography variant="body2" sx={{ color: "text.secondary", maxWidth: 760 }}>
                  Drag and drop a TRACES `.tds` file here, or browse from your computer. Once selected, convert to preview the data and save it to the client database.
                </Typography>

                <input ref={inputRef} hidden type="file" accept=".tds,.txt" onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)} />

                <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                  <Button variant="outlined" startIcon={<UploadFileIcon />} onClick={openPicker}>
                    Upload
                  </Button>
                  <Button variant="contained" onClick={handleConvert} disabled={!selectedFile || loading}>
                    {loading ? "Converting..." : "Convert"}
                  </Button>
                  <Button variant="contained" color="secondary" onClick={handleSave} disabled={!canSave || loading || saving}>
                    {saving ? "Saving..." : "Save to Client DB"}
                  </Button>
                  <Button variant="outlined" startIcon={<DownloadIcon />} onClick={handleDownloadExcel} disabled={!parsed || loading}>
                    Download Excel
                  </Button>
                  <Button variant="outlined" startIcon={<DownloadIcon />} onClick={handleDownloadCsv} disabled={!parsed || loading}>
                    Download CSV
                  </Button>
                  <Button
                    variant="outlined"
                    onClick={() => {
                      setSubModule("savedData");
                      setActiveTab("overview");
                    }}
                  >
                    Go to Saved Data
                  </Button>
                  <Button variant="text" startIcon={<RefreshIcon />} onClick={resetAll}>
                    Reset
                  </Button>
                </Stack>
              </Stack>
            </Box>
          </CardContent>
        </GlassCard>
      ) : null}

      {subModule === "savedData" ? (
        <GlassCard>
          <Box id="saved-view-controls" sx={{ position: "relative", top: -88 }} />
          <CardContent sx={{ p: { xs: 1.5, md: 1.9 } }}>
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: { xs: "1fr", md: "1fr 1fr 0.8fr" },
                gap: 1.1
              }}
            >
              <TextField select fullWidth label="Financial Year / Tax Year" value={financialYear} onChange={(e) => handleFinancialYearChange(e.target.value)}>
                {fyOptions.map((value) => (
                  <MenuItem key={value} value={value}>
                    {value}
                  </MenuItem>
                ))}
              </TextField>
              <TextField select fullWidth label="Assessment Year" value={assessmentYear} onChange={(e) => handleAssessmentYearChange(e.target.value)}>
                {fyOptions.map((value) => (
                  <MenuItem key={deriveAssessmentYear(value)} value={deriveAssessmentYear(value)}>
                    {deriveAssessmentYear(value)}
                  </MenuItem>
                ))}
              </TextField>
              <TextField select fullWidth label="TDS Return Type" value={returnType} onChange={(e) => setReturnType(e.target.value)}>
                {returnTypeOptions.map((value) => (
                  <MenuItem key={value} value={value}>
                    {value}
                  </MenuItem>
                ))}
              </TextField>
              <TextField select fullWidth label="Quarter" value={savedQuarterFilter} onChange={(e) => setSavedQuarterFilter(e.target.value as SavedQuarterFilter)}>
                {savedQuarterOptions.map((value) => (
                  <MenuItem key={value} value={value}>
                    {value}
                  </MenuItem>
                ))}
              </TextField>
              <Button variant="contained" onClick={() => loadSavedData(savedQuarterFilter)} disabled={loading}>
                {loading ? "Loading..." : "View Saved Data"}
              </Button>
              <Button variant="outlined" onClick={() => setSubModule("launcher")}>
                Back to Launcher
              </Button>
            </Box>
          </CardContent>
        </GlassCard>
      ) : null}

      {subModule === "savedData" && parsed ? (
        <GlassCard>
          <Box
            sx={{
              position: "sticky",
              top: 0,
              zIndex: 10,
              background: "rgba(255,255,255,0.96)",
              backdropFilter: "blur(12px)",
              borderBottom: "1px solid",
              borderColor: "rgba(29,78,216,0.12)",
              px: 1.5,
              pt: 1.2,
              pb: 0
            }}
          >
            <Stack direction={{ xs: "column", md: "row" }} spacing={0.9} sx={{ mb: 0.9, alignItems: { md: "center" }, justifyContent: "space-between" }}>
              <Typography sx={{ fontWeight: 950, fontSize: "1.08rem" }}>TRACES Workspace View</Typography>
              <Stack direction="row" spacing={0.7} sx={{ flexWrap: "wrap", pb: 1 }}>
                {([
                  { key: "overview" as const, label: "Overview", icon: <InsightsRoundedIcon sx={{ fontSize: 16 }} /> },
                  { key: "bh" as const, label: "Deductor", icon: <BusinessRoundedIcon sx={{ fontSize: 16 }} /> },
                  { key: "cd" as const, label: "Challan", icon: <ReceiptLongRoundedIcon sx={{ fontSize: 16 }} /> },
                  { key: "dd" as const, label: "Deductions", icon: <AccountTreeRoundedIcon sx={{ fontSize: 16 }} /> }
                ] as { key: TabValue; label: string; icon: ReactNode }[]).map(({ key, label, icon }) => (
                  <Button
                    key={key}
                    size="small"
                    startIcon={icon}
                    onClick={() => setActiveTab(key)}
                    sx={{
                      borderRadius: 99,
                      px: 1.6,
                      fontWeight: activeTab === key ? 800 : 600,
                      fontSize: "0.78rem",
                      transition: "all 180ms",
                      color: activeTab === key ? "#fff" : "text.secondary",
                      background: activeTab === key
                        ? "linear-gradient(135deg, #1D4ED8, #0e7490)"
                        : "transparent",
                      border: "1.5px solid",
                      borderColor: activeTab === key ? "transparent" : "rgba(0,0,0,0.13)",
                      boxShadow: activeTab === key ? "0 2px 10px rgba(29,78,216,0.28)" : "none",
                      "&:hover": {
                        background: activeTab === key
                          ? "linear-gradient(135deg, #1e40af, #0e7490)"
                          : "rgba(29,78,216,0.06)",
                        borderColor: activeTab === key ? "transparent" : "rgba(29,78,216,0.28)",
                        transform: "translateY(-1px)"
                      }
                    }}
                  >
                    {label}
                  </Button>
                ))}
              </Stack>
            </Stack>
          </Box>
          <CardContent sx={{ p: 1.5 }}>

            {activeTab === "overview" ? (
              <Stack id="overview" spacing={1.6}>
                <SummaryCards items={summaryItems} />
                <Stack direction={{ xs: "column", lg: "row" }} spacing={1.4}>
                  <Paper
                    variant="outlined"
                    sx={{
                      p: 2,
                      flex: 1,
                      background: "linear-gradient(135deg, rgba(29,78,216,0.06), rgba(15,118,110,0.06))"
                    }}
                  >
                    <Stack spacing={1.1}>
                      <Typography sx={{ fontWeight: 900 }}>Interactive Dashboard</Typography>
                      <Typography variant="body2" sx={{ color: "text.secondary" }}>
                        Monitor conversion health and compliance quality in real-time for the loaded dataset.
                      </Typography>
                      <Stack direction={{ xs: "column", md: "row" }} spacing={1}>
                        <Button variant="contained" onClick={() => loadSavedData(savedQuarterFilter)} disabled={loading}>
                          {loading ? "Loading..." : "Refresh Saved Data"}
                        </Button>
                        <Button variant="outlined" onClick={() => setActiveTab("cd")}>
                          Open Challan Page
                        </Button>
                        <Button variant="outlined" onClick={() => setActiveTab("dd")}>
                          Open Deductions Page
                        </Button>
                      </Stack>
                    </Stack>
                  </Paper>
                  <Paper variant="outlined" sx={{ p: 2, minWidth: { lg: 320 } }}>
                    <Stack spacing={1}>
                      <Typography sx={{ fontWeight: 900 }}>Performance Snapshot</Typography>
                      <Typography variant="caption" sx={{ color: "text.secondary" }}>
                        Avg TDS per challan
                      </Typography>
                      <Typography sx={{ fontWeight: 900, color: "primary.main" }}>
                        {formatIndianAmount(dashboardStats.avgTdsPerChallan)}
                      </Typography>
                      <Typography variant="caption" sx={{ color: "text.secondary", mt: 0.6 }}>
                        Avg deductees per challan
                      </Typography>
                      <Typography sx={{ fontWeight: 900 }}>{dashboardStats.avgDeducteesPerChallan.toFixed(2)}</Typography>
                      <Typography variant="caption" sx={{ color: "text.secondary", mt: 0.6 }}>
                        Completion indicator
                      </Typography>
                      <LinearProgress variant="determinate" value={dashboardStats.completionRatio} sx={{ height: 8, borderRadius: 99 }} />
                    </Stack>
                  </Paper>
                </Stack>
                <Paper variant="outlined" sx={{ p: 1.8 }}>
                  <Typography sx={{ fontWeight: 900, mb: 1 }}>Data Snapshot</Typography>
                  <Typography variant="body2">Financial Year / Tax Year: {parsed?.summary.financialYear ?? "-"}</Typography>
                  <Typography variant="body2">Assessment Year: {parsed?.summary.assessmentYear ?? "-"}</Typography>
                  <Typography variant="body2">Return Type: {parsed?.summary.returnType ?? "-"}</Typography>
                  <Typography variant="body2">Quarter: {parsed?.summary.quarter ?? "-"}</Typography>
                  <Typography variant="body2">Deductor: {parsed?.summary.deductorName ?? "-"}</Typography>
                </Paper>
                {parsed.warnings.length ? (
                  <Alert severity="warning">
                    {parsed.warnings.length} row warnings detected. First warning: Row {parsed.warnings[0].rowNo} - {parsed.warnings[0].message}
                  </Alert>
                ) : (
                  <Alert severity="success">No parser warnings detected.</Alert>
                )}
              </Stack>
            ) : null}

            {activeTab === "bh" ? (
              <Box id="deductor">
                <Stack direction="row" spacing={1} sx={{ mb: 2, alignItems: "center" }}>
                  <BusinessRoundedIcon sx={{ color: "primary.main", fontSize: 22 }} />
                  <Typography sx={{ fontWeight: 900, fontSize: "1rem" }}>Deductor Profile</Typography>
                </Stack>
                {parsed.deductor ? (
                  <Box
                    sx={{
                      borderRadius: 3,
                      overflow: "hidden",
                      border: "1px solid",
                      borderColor: "rgba(29,78,216,0.14)",
                      boxShadow: "0 4px 24px rgba(29,78,216,0.07)"
                    }}
                  >
                    {/* Header banner */}
                    <Box
                      sx={{
                        background: "linear-gradient(135deg, rgba(17,48,94,0.96) 0%, rgba(29,78,216,0.90) 55%, rgba(14,116,144,0.88) 100%)",
                        px: 3,
                        py: 2.5,
                        display: "flex",
                        alignItems: "center",
                        gap: 2
                      }}
                    >
                      <Box
                        sx={{
                          width: 52,
                          height: 52,
                          borderRadius: 2,
                          bgcolor: "rgba(255,255,255,0.15)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0
                        }}
                      >
                        <BusinessRoundedIcon sx={{ color: "#fff", fontSize: 28 }} />
                      </Box>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography
                          sx={{
                            fontWeight: 900,
                            fontSize: "1.18rem",
                            color: "#fff",
                            lineHeight: 1.2,
                            mb: 0.4,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap"
                          }}
                        >
                          {parsed.deductor.deductorName ?? "—"}
                        </Typography>

                      </Box>
                    </Box>

                    {/* Body grid */}
                    <Box sx={{ p: { xs: 2, md: 3 }, bgcolor: "rgba(248,250,255,0.8)" }}>
                      <Box
                        sx={{
                          display: "grid",
                          gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr", lg: "repeat(3, 1fr)" },
                          gap: 1.5
                        }}
                      >
                        {([
                          { label: "TAN", value: parsed.deductor.tan, mono: true, highlight: true },
                          { label: "PAN", value: parsed.deductor.pan, mono: true, highlight: true },
                          { label: "Assessment Year", value: parsed.deductor.assessmentYear, mono: false },
                          { label: "Email", value: parsed.deductor.email, mono: false },
                          { label: "Mobile", value: parsed.deductor.mobile, mono: true },
                          { label: "Address", value: parsed.deductor.address, mono: false, span: true }
                        ] as { label: string; value: string | null; mono: boolean; highlight?: boolean; span?: boolean }[]).map(
                          ({ label, value, mono, highlight, span }) => (
                            <Paper
                              key={label}
                              variant="outlined"
                              sx={{
                                p: 1.5,
                                borderRadius: 2,
                                borderColor: highlight ? "rgba(29,78,216,0.22)" : "rgba(0,0,0,0.09)",
                                bgcolor: highlight ? "rgba(29,78,216,0.04)" : "#fff",
                                gridColumn: span ? { sm: "1 / -1" } : undefined,
                                transition: "box-shadow 160ms",
                                "&:hover": { boxShadow: "0 2px 12px rgba(29,78,216,0.12)" }
                              }}
                            >
                              <Typography
                                variant="caption"
                                sx={{ fontWeight: 800, color: highlight ? "primary.main" : "text.secondary", letterSpacing: 0.8, textTransform: "uppercase", display: "block", mb: 0.4 }}
                              >
                                {label}
                              </Typography>
                              <Typography
                                variant="body2"
                                sx={{
                                  fontWeight: mono ? 700 : 500,
                                  fontFamily: mono ? "'Courier New', monospace" : undefined,
                                  color: value ? "text.primary" : "text.disabled",
                                  wordBreak: "break-word"
                                }}
                              >
                                {value ?? "—"}
                              </Typography>
                            </Paper>
                          )
                        )}
                      </Box>
                    </Box>
                  </Box>
                ) : (
                  <Alert severity="info">No deductor record found in this file.</Alert>
                )}
              </Box>
            ) : null}

            {activeTab === "cd" ? (
              <Box id="challan">
                <Stack direction="row" spacing={1} sx={{ mb: 1.2, alignItems: "center", flexWrap: "wrap" }}>
                  <Typography sx={{ fontWeight: 900 }}>Challan rows</Typography>
                  <Button size="small" variant="outlined" onClick={() => setShowUniqueId((prev) => !prev)}>
                    {showUniqueId ? "Hide Unique ID" : "Show Unique ID"}
                  </Button>
                </Stack>
                <DataTable<TdsChallanViewRow>
                  rows={cdRows}
                  searchPlaceholder="Search challan rows..."
                  onRowClick={(row) => openRecordPanel("Challan", row)}
                  columns={[
                    { id: "slNo", label: "SL.NO", align: "right" },
                    ...(showUniqueId ? ([{ id: "uniqueId", label: "Unique ID" }] as DataColumn<TdsChallanViewRow>[]) : []),
                    { id: "challanNo", label: "Challan No" },
                    { id: "bsrCode", label: "BSR Code" },
                    { id: "challanDate", label: "Challan Date" },
                    { id: "incomeTax", label: "Income Tax", align: "right", render: (row) => formatIndianAmount(row.incomeTax) },
                    { id: "surcharge", label: "Surcharge", align: "right", render: (row) => formatIndianAmount(row.surcharge) },
                    { id: "educationCess", label: "Education Cess", align: "right", render: (row) => formatIndianAmount(row.educationCess) },
                    { id: "interest", label: "Interest", align: "right", render: (row) => formatIndianAmount(row.interest) },
                    { id: "others", label: "Others", align: "right", render: (row) => formatIndianAmount(row.others) },
                    { id: "totalAmount", label: "Total Amount", align: "right", render: (row) => formatIndianAmount(row.totalAmount) },
                    { id: "deducteeCount", label: "Deductee Count", align: "right" }
                  ]}
                />
              </Box>
            ) : null}

            {activeTab === "dd" ? (
              <Box id="deduction">
                <Typography sx={{ fontWeight: 900, mb: 1.2 }}>Deductee rows</Typography>
                <DataTable<TdsDeductee>
                  rows={parsed.deductees}
                  searchPlaceholder="Search deductee rows..."
                  onRowClick={(row) => openRecordPanel("Deductee", row)}
                  columns={[
                    { id: "recordNo", label: "Record No", align: "right" },
                    { id: "challanLink", label: "Challan Link" },
                    { id: "challanNo", label: "Challan No" },
                    { id: "quarter", label: "Quarter" },
                    { id: "deducteeName", label: "Deductee Name" },
                    { id: "pan", label: "PAN" },
                    { id: "incomeTax", label: "Income Tax", align: "right", render: (row) => row.incomeTax.toFixed(2) },
                    { id: "surcharge", label: "Surcharge", align: "right", render: (row) => row.surcharge.toFixed(2) },
                    { id: "educationCess", label: "Education Cess", align: "right", render: (row) => row.educationCess.toFixed(2) },
                    { id: "totalTaxPaid", label: "Total Tax Paid", align: "right", render: (row) => row.totalTaxPaid.toFixed(2) },
                    { id: "section", label: "Section" },
                    { id: "amountPaid", label: "Amount Paid", align: "right", render: (row) => row.amountPaid.toFixed(2) },
                    { id: "paidDate", label: "Paid Date" },
                    { id: "creditedDate", label: "Credited Date" },
                    { id: "challanDateForDeductee", label: "Challan Date" },
                    { id: "totalPaymentAmount", label: "Total Payment", align: "right", render: (row) => row.totalPaymentAmount.toFixed(2) },
                    { id: "tdsAmount", label: "TDS Amount", align: "right", render: (row) => row.tdsAmount.toFixed(2) },
                    { id: "rate", label: "Rate", align: "right", render: (row) => (row.rate == null ? "-" : row.rate.toFixed(2)) }
                  ]}
                />
              </Box>
            ) : null}
          </CardContent>
        </GlassCard>
      ) : null}

      <Dialog open={duplicateDialogOpen} onClose={() => setDuplicateDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Saved data already exists</DialogTitle>
        <DialogContent>
          <Typography>
            This client already has TRACES data for the selected FY, AY, quarter, and return type. Choose whether to overwrite the existing data or append this file to it.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDuplicateDialogOpen(false)}>Cancel</Button>
          <Button
            onClick={() => {
              setDuplicateMode("overwrite");
              handleSaveClick("overwrite");
            }}
            variant="outlined"
          >
            Overwrite all
          </Button>
          <Button
            onClick={() => {
              setDuplicateMode("append");
              handleSaveClick("append");
            }}
            variant="contained"
          >
            Append
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
