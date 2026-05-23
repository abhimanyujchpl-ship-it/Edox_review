import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileUp, Plus, Save, Trash2, Upload, X, XCircle } from "lucide-react";
import * as XLSX from "xlsx";
import { useLocation } from "react-router-dom";
import { createPortal } from "react-dom";

import "./tracker-rent.css";
import {
  getSelectedTrackerEntityId,
  subscribeTrackerEntityChange
} from "../common/trackerEntity.js";
import ColumnVisibilityDropdown from "../common/components/ColumnVisibilityDropdown.jsx";
import TrackerPagination from "../common/components/TrackerPagination.jsx";
import TrackerRowActions from "../common/components/TrackerRowActions.jsx";
import TrackerToast from "../common/components/TrackerToast.jsx";
import { openAttachmentFile } from "../common/utils/attachment.js";
import { useColumnVisibility } from "../common/hooks/useColumnVisibility.js";

type RentRecord = {
  id: number;
  partyName?: string;
  address?: string;
  location?: string;
  deposit?: number;
  agreementDate?: string;
  startDate?: string;
  endDate?: string;
  rentPerMonth?: number;
  incrementPercent?: number;
  totalRentAmount?: number;
  renewalStatus?: string;
  attachments?: Array<{ id: number; filename?: string; file_url?: string; fileUrl?: string }>;
};

type RentForm = {
  partyName: string;
  address: string;
  location: string;
  deposit: string;
  agreementDate: string;
  startDate: string;
  endDate: string;
  rentPerMonth: string;
  incrementPercent: string;
  attachment: File | null;
};

const API_BASE = (import.meta.env.VITE_TRACKER_API_BASE_URL as string | undefined) || "/tracker-api";
const ENTITY_REQUIRED_MESSAGE = "Please select an entity to continue";
const RENEWAL_STATUS = {
  PENDING: "Renewal Pending",
  ACTIVE: "Active",
  UPCOMING: "Upcoming"
} as const;
const RENEWAL_STATUS_OPTIONS = [RENEWAL_STATUS.PENDING, RENEWAL_STATUS.ACTIVE, RENEWAL_STATUS.UPCOMING];
const RECORDS_ROWS_PER_PAGE = 10;
const UPLOAD_BATCH_ROWS_PER_PAGE = 8;
const IMPORT_OPTIONS = [
  { value: "overwrite_insert", label: "Add & Update Data", description: "Update existing assets and insert new assets." },
  { value: "insert_only", label: "Add New Only", description: "Insert only new records. Existing records are skipped." },
  { value: "update_only", label: "Update Existing Only", description: "Update only existing records. New records are skipped." }
] as const;
const EXPORT_OPTIONS = [
  { value: "xsl", label: "Excel (XLS)" },
  { value: "csv", label: "CSV" }
] as const;

const MODULE_META: Record<string, { label: string; apiPath: string }> = {
  rent: { label: "Rent", apiPath: "rent" },
  insurance: { label: "Insurance", apiPath: "insurance" },
  "prepaid-expenses": { label: "Prepaid Expenses", apiPath: "prepaid-expenses" },
  loans: { label: "Loans", apiPath: "loans" },
  investments: { label: "Investments", apiPath: "investments" },
  deposits: { label: "Deposits", apiPath: "deposits" },
  "share-capital": { label: "Share Capital", apiPath: "share-capital" },
  provisions: { label: "Provisions", apiPath: "provisions" }
};

type ImportMode = (typeof IMPORT_OPTIONS)[number]["value"];
type ExportFormat = (typeof EXPORT_OPTIONS)[number]["value"];
type ExportIntent = "records" | "template";
type ReviewStatus = "existing" | "new" | "invalid";
type ReviewRow = {
  id: number;
  data: Record<string, string>;
  status: ReviewStatus;
  reason?: string;
  selected: boolean;
};
type UploadBatch = {
  id: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  moduleName: string;
  uploadedBy: string;
  totalRows: number;
  successRows: number;
  failedRows: number;
  duplicateRows: number;
  skippedRows: number;
  status: string;
  validationStatus: string;
  createdAt: string;
  failedRowDetails?: Array<{ rowNumber: number; message: string }>;
  resultSummary?: Record<string, unknown>;
};
const REVIEW_COLUMNS = [
  "partyName",
  "address",
  "location",
  "deposit",
  "agreementDate",
  "startDate",
  "endDate",
  "rentPerMonth",
  "incrementPercent",
  "renewalStatus"
] as const;
const RENT_TABLE_COLUMNS = [
  "partyName",
  "location",
  "rentPerMonth",
  "incrementPercent",
  "renewalStatus",
  "totalRentAmount",
  "dateRange"
] as const;
type ReviewColumnKey = (typeof REVIEW_COLUMNS)[number];

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("token") || localStorage.getItem("platform_auth_token") || "";
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function withAuthHeaders(extra: Record<string, string> = {}, initHeaders?: HeadersInit): HeadersInit {
  const headers = new Headers(initHeaders || undefined);
  Object.entries(authHeaders()).forEach(([key, value]) => headers.set(key, value));
  Object.entries(extra).forEach(([key, value]) => headers.set(key, value));
  return headers;
}

function money(value: unknown) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number(value || 0));
}

function toInputDate(value?: string) {
  if (!value) return "";
  const m = String(value).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : String(value).slice(0, 10);
}

function toDisplayDate(value?: string) {
  if (!value) return "-";
  const normalized = normalizeDate(value);
  const d = new Date(`${normalized}T00:00:00`);
  if (Number.isNaN(d.getTime())) return value;
  return `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`;
}

function toDisplayDateTime(value?: string) {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}-${mm}-${yy} ${hh}:${min}`;
}

function parseDate(date: string) {
  const d = new Date(`${date}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function deriveRenewalStatus(startDate?: string, endDate?: string) {
  if (!startDate || !endDate) return RENEWAL_STATUS.PENDING;
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!start || !end) return RENEWAL_STATUS.PENDING;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (today < start) return RENEWAL_STATUS.UPCOMING;
  if (today > end) return RENEWAL_STATUS.PENDING;
  return RENEWAL_STATUS.ACTIVE;
}

function renewalTone(status?: string) {
  if (status === RENEWAL_STATUS.ACTIVE) return "active";
  if (status === RENEWAL_STATUS.UPCOMING) return "upcoming";
  return "pending";
}

function emptyForm(): RentForm {
  return {
    partyName: "",
    address: "",
    location: "",
    deposit: "",
    agreementDate: "",
    startDate: "",
    endDate: "",
    rentPerMonth: "",
    incrementPercent: "",
    attachment: null
  };
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: withAuthHeaders({}, init?.headers)
  });
  if (!res.ok) {
    const raw = await res.text();
    try {
      const parsed = JSON.parse(raw) as { detail?: string };
      throw new Error(parsed.detail || raw || `Request failed: ${res.status}`);
    } catch {
      throw new Error(raw || `Request failed: ${res.status}`);
    }
  }
  return (await res.json()) as T;
}

function addEntityToPath(path: string, entityId: string) {
  const joiner = path.includes("?") ? "&" : "?";
  return `${path}${joiner}entity_id=${encodeURIComponent(entityId)}`;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read attachment file"));
    reader.readAsDataURL(file);
  });
}

function splitDelimitedLine(line: string, delimiter: string) {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const next = line[i + 1];
    if (ch === "\"") {
      if (inQuotes && next === "\"") {
        current += "\"";
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === delimiter && !inQuotes) {
      result.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  result.push(current);
  return result;
}

function parseSpreadsheetContent(text: string) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return [];
  const delimiter = lines[0].includes("\t") ? "\t" : ",";
  const headers = splitDelimitedLine(lines[0], delimiter).map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cols = splitDelimitedLine(line, delimiter);
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = (cols[idx] || "").trim();
    });
    return row;
  });
}

function normalizeDate(value: unknown) {
  if (!value) return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const raw = String(value).trim();
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const dmy = raw.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, "0");
    const mm = dmy[2].padStart(2, "0");
    const yy = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${yy}-${mm}-${dd}`;
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, "0");
    const d = String(parsed.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return raw;
}

function getSpreadsheetRows(file: File): Promise<Record<string, unknown>[]> {
  const ext = file.name.split(".").pop()?.toLowerCase();
  const isExcel = ext === "xlsx" || ext === "xls";
  if (!isExcel) {
    return file.text().then((text) => parseSpreadsheetContent(text));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const workbook = XLSX.read(reader.result, { type: "array", cellDates: true });
        const sheetName = workbook.SheetNames[0];
        if (!sheetName) return resolve([]);
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheetName], { raw: false, defval: "" });
        resolve(rows);
      } catch {
        reject(new Error("Unable to read Excel file."));
      }
    };
    reader.onerror = () => reject(new Error("Unable to read selected file."));
    reader.readAsArrayBuffer(file);
  });
}

export default function TrackerRentPage() {
  const location = useLocation();
  const moduleKey = useMemo(() => {
    const m = location.pathname.match(/\/module\/tracker\/masters\/([^/]+)/);
    return m?.[1] && MODULE_META[m[1]] ? m[1] : "rent";
  }, [location.pathname]);
  const moduleMeta = MODULE_META[moduleKey];
  const routeBase = `/masters/${moduleKey}`;
  const apiBasePath = `/${moduleMeta.apiPath}`;
  const [selectedEntityId, setSelectedEntityId] = useState(() => getSelectedTrackerEntityId());
  const isEntityMissing = !selectedEntityId;
  const [records, setRecords] = useState<RentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [form, setForm] = useState<RentForm>(emptyForm());
  const [editingId, setEditingId] = useState<number | null>(null);
  const [renewalFilter, setRenewalFilter] = useState("");
  const [recordsPage, setRecordsPage] = useState(1);
  const [deleteRecordId, setDeleteRecordId] = useState<number | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importMode, setImportMode] = useState<ImportMode>("overwrite_insert");
  const [reviewRows, setReviewRows] = useState<ReviewRow[]>([]);
  const [draftColumnFilters, setDraftColumnFilters] = useState<Partial<Record<ReviewColumnKey, string[]>>>(() => ({}));
  const [appliedColumnFilters, setAppliedColumnFilters] = useState<Partial<Record<ReviewColumnKey, string[]>>>(() => ({}));
  const [openReviewFilter, setOpenReviewFilter] = useState<ReviewColumnKey | null>(null);
  const [importFileName, setImportFileName] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [importFileMeta, setImportFileMeta] = useState<{ fileName: string; fileType: string; fileSize: number }>({ fileName: "", fileType: "", fileSize: 0 });
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat | "">("");
  const [exportIntent, setExportIntent] = useState<ExportIntent>("records");
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string; visible: boolean; id: number } | null>(null);
  const [uploadItems, setUploadItems] = useState<Array<{ name: string; status: "pending" | "success" | "error" }>>([]);
  const [uploadBatches, setUploadBatches] = useState<UploadBatch[]>([]);
  const [batchPage, setBatchPage] = useState(1);
  const [activeBatch, setActiveBatch] = useState<UploadBatch | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const reviewFilterWrapRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastHideRef = useRef<number | null>(null);
  const isCreateRecordsRoute = location.pathname.endsWith(routeBase) || location.pathname.endsWith(`${routeBase}/create-records`);
  const isImportRecordsRoute = location.pathname.endsWith(`${routeBase}/import-records`);
  const isViewTableRecordsRoute = location.pathname.endsWith(`${routeBase}/view-table-records`);
  const isExportRecordsRoute = location.pathname.endsWith(`${routeBase}/export-records`);
  const isUploadBatchRoute = location.pathname.endsWith(`${routeBase}/upload-batch`);
  const { visibleColumns, toggleColumn, setVisibleColumns } = useColumnVisibility(moduleKey, RENT_TABLE_COLUMNS);
  const activeColumns = useMemo(
    () => RENT_TABLE_COLUMNS.filter((column) => visibleColumns.includes(column)),
    [visibleColumns]
  );

  useEffect(() => subscribeTrackerEntityChange((id) => setSelectedEntityId(id)), []);

  const showToast = (type: "success" | "error", messageText: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    if (toastHideRef.current) window.clearTimeout(toastHideRef.current);
    const id = Date.now();
    setToast({ type, message: messageText, visible: true, id });
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev ? { ...prev, visible: false } : prev));
      toastHideRef.current = window.setTimeout(() => setToast(null), 300);
    }, 5000);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (toastHideRef.current) window.clearTimeout(toastHideRef.current);
    };
  }, []);

  useEffect(() => {
    document.body.style.overflow = "";
    document.body.style.pointerEvents = "";
    setIsEditModalOpen(false);
    setIsExportModalOpen(false);
    setDeleteRecordId(null);
    setOpenReviewFilter(null);
  }, [location.pathname]);

  useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      const node = reviewFilterWrapRef.current;
      if (!node) return;
      if (!node.contains(event.target as Node)) setOpenReviewFilter(null);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const loadRent = async () => {
    if (!selectedEntityId) {
      setRecords([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const list = await fetchJson<RentRecord[]>(addEntityToPath(apiBasePath, selectedEntityId));
      const normalized = (list || []).map((r) => {
        const startDate = toInputDate(r.startDate);
        const endDate = toInputDate(r.endDate);
        return { ...r, startDate, endDate, agreementDate: toInputDate(r.agreementDate), renewalStatus: deriveRenewalStatus(startDate, endDate) };
      });
      setRecords(normalized);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load rent records.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRent();
  }, [apiBasePath, selectedEntityId]);

  const loadUploadBatches = async () => {
    if (!selectedEntityId) {
      setUploadBatches([]);
      return;
    }
    try {
      const rows = await fetchJson<UploadBatch[]>(addEntityToPath(`${apiBasePath}/upload-batches`, selectedEntityId));
      setUploadBatches(Array.isArray(rows) ? rows : []);
    } catch {
      setUploadBatches([]);
    }
  };

  useEffect(() => {
    void loadUploadBatches();
  }, [apiBasePath, selectedEntityId]);

  const filteredRecords = useMemo(() => {
    const filter = renewalFilter.trim().toLowerCase();
    if (!filter) return records;
    return records.filter((r) => (r.renewalStatus || "").toLowerCase().includes(filter));
  }, [records, renewalFilter]);

  const totalRecordPages = Math.max(1, Math.ceil(filteredRecords.length / RECORDS_ROWS_PER_PAGE));
  const currentRecordsPage = Math.min(recordsPage, totalRecordPages);
  const paginatedRecords = useMemo(() => {
    const start = (currentRecordsPage - 1) * RECORDS_ROWS_PER_PAGE;
    return filteredRecords.slice(start, start + RECORDS_ROWS_PER_PAGE);
  }, [filteredRecords, currentRecordsPage]);
  const visibleRecordsCount = paginatedRecords.length;

  const setField = (key: keyof RentForm, value: string | File | null) => {
    setForm((prev) => ({ ...prev, [key]: value as never }));
  };

  const clearForm = () => {
    setForm(emptyForm());
    setEditingId(null);
    setIsEditModalOpen(false);
  };

  const openCreateModal = () => {
    setForm(emptyForm());
    setEditingId(null);
    setIsEditModalOpen(true);
  };

  const toPayload = () => ({
    partyName: form.partyName,
    address: form.address,
    location: form.location,
    deposit: form.deposit || "0",
    agreementDate: form.agreementDate,
    startDate: form.startDate,
    endDate: form.endDate,
    rentPerMonth: form.rentPerMonth || "0",
    incrementPercent: form.incrementPercent || "0"
  });

  const submitForm = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedEntityId) {
      setMessage(ENTITY_REQUIRED_MESSAGE);
      showToast("error", ENTITY_REQUIRED_MESSAGE);
      return;
    }
    setMessage("");
    try {
      let recordId: string | number;
      if (editingId) {
        const updated = await fetchJson<RentRecord>(addEntityToPath(`${apiBasePath}/${editingId}`, selectedEntityId), {
          method: "PUT",
          headers: withAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ ...toPayload(), entity_id: selectedEntityId })
        });
        recordId = updated.id;
        setMessage(`${moduleMeta.label} record updated.`);
        showToast("success", `${moduleMeta.label} record updated.`);
      } else {
        const created = await fetchJson<RentRecord>(addEntityToPath(apiBasePath, selectedEntityId), {
          method: "POST",
          headers: withAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ ...toPayload(), entity_id: selectedEntityId })
        });
        recordId = created.id;
        setMessage(`${moduleMeta.label} record created.`);
        showToast("success", `${moduleMeta.label} record created.`);
      }

      if (form.attachment) {
        const fileUrl = await fileToDataUrl(form.attachment);
        await fetchJson(addEntityToPath(`${apiBasePath}/${recordId}/attachments`, selectedEntityId), {
          method: "POST",
          headers: withAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ filename: form.attachment.name, fileUrl, entity_id: selectedEntityId })
        });
      }

      clearForm();
      await loadRent();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Save failed.";
      setMessage(msg);
      showToast("error", msg);
    }
  };

  const startEdit = (record: RentRecord) => {
    if (isViewTableRecordsRoute) setIsEditModalOpen(true);
    setEditingId(record.id);
    setForm({
      partyName: String(record.partyName || ""),
      address: String(record.address || ""),
      location: String(record.location || ""),
      deposit: String(record.deposit ?? ""),
      agreementDate: toInputDate(record.agreementDate),
      startDate: toInputDate(record.startDate),
      endDate: toInputDate(record.endDate),
      rentPerMonth: String(record.rentPerMonth ?? ""),
      incrementPercent: String(record.incrementPercent ?? ""),
      attachment: null
    });
  };

  const removeRecord = async (id: number) => {
    if (!selectedEntityId) {
      setMessage(ENTITY_REQUIRED_MESSAGE);
      showToast("error", ENTITY_REQUIRED_MESSAGE);
      return;
    }
    try {
      await fetchJson(addEntityToPath(`${apiBasePath}/${id}`, selectedEntityId), { method: "DELETE" });
      setDeleteRecordId(null);
      setMessage(`${moduleMeta.label} record deleted.`);
      showToast("success", `${moduleMeta.label} record deleted.`);
      await loadRent();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Delete failed.";
      setMessage(msg);
      showToast("error", msg);
    }
  };

  const openAttachment = (attachments?: RentRecord["attachments"]) => {
    const first = attachments?.[0];
    if (!first) return;
    openAttachmentFile(first);
  };

  const applyModeSelection = (mode: ImportMode, rows: ReviewRow[]) =>
    rows.map((row) => {
      if (row.status === "invalid") return { ...row, selected: false };
      if (mode === "insert_only") return { ...row, selected: row.status === "new" };
      if (mode === "update_only") return { ...row, selected: row.status === "existing" };
      return { ...row, selected: true };
    });

  const importRows = async (file: File) => {
    if (!selectedEntityId) {
      setMessage(ENTITY_REQUIRED_MESSAGE);
      showToast("error", ENTITY_REQUIRED_MESSAGE);
      return;
    }
    try {
      setUploadItems((prev) => [{ name: file.name, status: "pending" as const }, ...prev].slice(0, 5));
      const rawRows = await getSpreadsheetRows(file);
      if (!rawRows.length) {
        setMessage("Selected file has no data rows.");
        showToast("error", "Selected file has no data rows.");
        return;
      }
      const preview = await fetchJson<{ rows: Array<{ rowNumber: number; status: ReviewStatus; reason?: string; data: Record<string, string> }> }>(addEntityToPath(`${apiBasePath}/import/preview`, selectedEntityId), {
        method: "POST",
        headers: withAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ rows: rawRows, entity_id: selectedEntityId })
      });
      const normalized: ReviewRow[] = (preview.rows || []).map((row, idx) => ({
        id: idx + 1,
        data: {
          partyName: String(row.data?.partyName || "").trim(),
          address: String(row.data?.address || "").trim(),
          location: String(row.data?.location || "").trim(),
          deposit: String(row.data?.deposit || "").trim(),
          agreementDate: normalizeDate(row.data?.agreementDate || ""),
          startDate: normalizeDate(row.data?.startDate || ""),
          endDate: normalizeDate(row.data?.endDate || ""),
          rentPerMonth: String(row.data?.rentPerMonth || "").trim(),
          incrementPercent: String(row.data?.incrementPercent || "").trim(),
          renewalStatus: deriveRenewalStatus(
            normalizeDate(row.data?.startDate || ""),
            normalizeDate(row.data?.endDate || "")
          )
        },
        status: row.status,
        reason: row.reason || "",
        selected: row.status !== "invalid"
      }));
      setReviewRows(applyModeSelection("overwrite_insert", normalized));
      setImportMode("overwrite_insert");
      setDraftColumnFilters({});
      setAppliedColumnFilters({});
      setImportFileName(file.name);
      const ext = file.name.split(".").pop()?.toLowerCase() || "";
      setImportFileMeta({ fileName: file.name, fileType: ext === "csv" ? "CSV" : "Excel", fileSize: file.size || 0 });
      setIsImportModalOpen(true);
      setUploadItems((prev) => prev.map((item, idx) => (idx === 0 ? { ...item, status: "success" } : item)));
      showToast("success", `File parsed successfully: ${file.name}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Import failed.";
      setMessage(msg);
      setUploadItems((prev) => prev.map((item, idx) => (idx === 0 ? { ...item, status: "error" } : item)));
      showToast("error", msg);
    }
  };

  const exportCsv = () => {
    const headers = ["Party Name", "Address", "Location", "Deposit", "Agreement Date", "Start Date", "End Date", "Rent Per Month", "Increment Percent", "Renewal Status", "Total Rent Amount"];
    const rows = filteredRecords.map((r) => [
      r.partyName || "",
      r.address || "",
      r.location || "",
      String(r.deposit ?? ""),
      toDisplayDate(r.agreementDate),
      toDisplayDate(r.startDate),
      toDisplayDate(r.endDate),
      String(r.rentPerMonth ?? ""),
      String(r.incrementPercent ?? ""),
      r.renewalStatus || "",
      String(r.totalRentAmount ?? "")
    ]);
    const csv = [headers, ...rows].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${moduleMeta.apiPath.replace(/-/g, "_")}_records.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const exportXls = () => {
    const rows = filteredRecords.map((r) => ({
      "Party Name": r.partyName || "",
      Address: r.address || "",
      Location: r.location || "",
      Deposit: r.deposit ?? "",
      "Agreement Date": toDisplayDate(r.agreementDate),
      "Start Date": toDisplayDate(r.startDate),
      "End Date": toDisplayDate(r.endDate),
      "Rent per month": r.rentPerMonth ?? "",
      "Increment %": r.incrementPercent ?? "",
      "Renewal Status": r.renewalStatus || "",
      "Total Rent Amount": r.totalRentAmount ?? ""
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, moduleMeta.label);
    XLSX.writeFile(wb, `${moduleMeta.apiPath.replace(/-/g, "_")}_records.xlsx`, { bookType: "xlsx" });
  };

  const exportTemplateCsv = () => {
    const headers = ["Party Name", "Address", "Location", "Deposit", "Agreement Date", "Start Date", "End Date", "Rent Per Month", "Increment Percent"];
    const sample = ["ABC Pvt Ltd", "Bangalore Office", "Bangalore", "100000", "01-12-2025", "01-01-2026", "31-12-2026", "25000", "5"];
    const csv = [headers, sample].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${moduleMeta.apiPath.replace(/-/g, "_")}_template.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const exportTemplateXls = () => {
    const rows = [{
      "Party Name": "ABC Pvt Ltd",
      Address: "Bangalore Office",
      Location: "Bangalore",
      Deposit: 100000,
      "Agreement Date": "01-12-2025",
      "Start Date": "01-01-2026",
      "End Date": "31-12-2026",
      "Rent per month": 25000,
      "Increment %": 5
    }];
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, moduleMeta.label);
    XLSX.writeFile(wb, `${moduleMeta.apiPath.replace(/-/g, "_")}_template.xlsx`, { bookType: "xlsx" });
  };

  const confirmImport = async () => {
    if (!selectedEntityId) {
      setMessage(ENTITY_REQUIRED_MESSAGE);
      showToast("error", ENTITY_REQUIRED_MESSAGE);
      return;
    }
    const selectedRows = reviewRows.filter((row) => row.selected && row.status !== "invalid").map((row) => row.data);
    if (!selectedRows.length) {
      setMessage("No valid rows selected for import.");
      return;
    }
    setIsImporting(true);
    try {
      const result = await fetchJson<{ inserted?: number; updated?: number; skipped?: number }>(addEntityToPath(`${apiBasePath}/import`, selectedEntityId), {
        method: "POST",
        headers: withAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          entity_id: selectedEntityId,
          rows: selectedRows,
          mode: importMode,
          meta: {
            ...importFileMeta,
            uploadedBy: localStorage.getItem("user_email") || localStorage.getItem("username") || ""
          }
        })
      });
      setIsImportModalOpen(false);
      const msg = `Import completed. Inserted: ${result?.inserted ?? 0}, Updated: ${result?.updated ?? 0}, Skipped: ${result?.skipped ?? 0}`;
      setMessage(msg);
      showToast("success", msg);
      await loadRent();
      await loadUploadBatches();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Import failed.";
      setMessage(msg);
      showToast("error", msg);
    } finally {
      setIsImporting(false);
    }
  };

  const modeVisibleReviewRows = useMemo(() => {
    const byMode = reviewRows.filter((row) => {
      if (importMode === "insert_only") return row.status === "new" && row.selected;
      if (importMode === "update_only") return row.status === "existing" && row.selected;
      return true;
    });

    return byMode.filter((row) =>
      REVIEW_COLUMNS.every((column) => {
        const selectedValues = (appliedColumnFilters[column] || []).map((v) => String(v).toLowerCase());
        if (!selectedValues.length) return true;
        const rawCellValue = String(row.data[column] || "");
        if (column.toLowerCase().includes("date")) {
          const normalizedCellDate = normalizeDate(rawCellValue);
          return selectedValues.includes(normalizedCellDate.toLowerCase());
        }
        return selectedValues.includes(rawCellValue.toLowerCase());
      })
    );
  }, [reviewRows, appliedColumnFilters, importMode]);

  const filterSuggestions = useMemo(() => {
    const baseRows = reviewRows.filter((row) => {
      if (importMode === "insert_only") return row.status === "new";
      if (importMode === "update_only") return row.status === "existing";
      return true;
    });

    const result: Partial<Record<ReviewColumnKey, string[]>> = {};
    REVIEW_COLUMNS.forEach((column) => {
      const values = Array.from(
        new Set<string>(
          baseRows
            .map((row) => String(row.data[column] || "").trim())
            .filter((value): value is string => Boolean(value))
        )
      ).slice(0, 200);
      result[column] = values;
    });
    return result;
  }, [reviewRows, importMode]);

  function getInvalidReason(reason?: string) {
    const text = String(reason || "").toLowerCase();
    if (text.includes("missing required fields")) return "Missing required fields";
    return "Invalid data";
  }

  const allSelected = reviewRows.length > 0 && reviewRows.every((row) => row.selected || row.status === "invalid");

  if (isImportModalOpen) {
    return (
      <main className="content-area">
        <div className="module-live-grid">
          <section className="panel-card review-page-card">
            <div className="section-head records-head-row">
              <div>
                <h1>Review Import Data</h1>
                <p className="muted">File: {importFileName}</p>
                <p className="muted">Rows detected: {reviewRows.length}</p>
              </div>
              <button type="button" className="outline-btn" onClick={() => setIsImportModalOpen(false)} disabled={isImporting}>Back</button>
            </div>

            <div className="review-legend">
              <span className="legend-chip legend-existing">Yellow - Existing (Update)</span>
              <span className="legend-chip legend-new">Green - New (Insert)</span>
              <span className="legend-chip legend-invalid">Red - Invalid (Error)</span>
            </div>

            <div className="import-options-list import-mode-list">
              {IMPORT_OPTIONS.map((option) => (
                <label key={option.value} className={`import-option ${importMode === option.value ? "selected" : ""}`}>
                  <input
                    type="radio"
                    name="import-mode-rent"
                    value={option.value}
                    checked={importMode === option.value}
                    onChange={() => {
                      setImportMode(option.value);
                      setReviewRows((prev) => applyModeSelection(option.value, prev));
                    }}
                    disabled={isImporting}
                  />
                  <div>
                    <strong>{option.label}</strong>
                    <br />
                    <span className="muted">{option.description}</span>
                  </div>
                </label>
              ))}
            </div>

            <div className="review-actions-row">
              <label className="review-select-all">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setReviewRows((prev) => prev.map((row) => (row.status === "invalid" ? row : { ...row, selected: checked })));
                  }}
                  disabled={isImporting}
                />
                <span>Select All</span>
              </label>
              <span className="muted">Selected: {reviewRows.filter((row) => row.selected).length}</span>
            </div>

            <div className="review-table-wrap" ref={reviewFilterWrapRef}>
              <table className="module-table review-table">
                <thead>
                  <tr>
                    <th>Select</th>
                    <th>Status</th>
                    <th>Party Name</th>
                    <th>Address</th>
                    <th>Location</th>
                    <th>Deposit</th>
                    <th>Agreement Date</th>
                    <th>Start Date</th>
                    <th>End Date</th>
                    <th>Rent per month</th>
                    <th>Increment %</th>
                    <th>Renewal Status</th>
                  </tr>
                  <tr>
                    <th />
                    <th />
                    {REVIEW_COLUMNS.map((column) => (
                      <th key={`filter-${column}`}>
                        {column === "startDate" || column === "endDate" ? (
                          <input
                            className="review-filter-input"
                            type="date"
                            value={(draftColumnFilters[column] || [])[0] || ""}
                            onChange={(event) => setDraftColumnFilters((prev) => ({ ...prev, [column]: event.target.value ? [event.target.value] : [] }))}
                          />
                        ) : (
                          <div className="review-filter-multi">
                            <button type="button" className="review-filter-summary" onClick={() => setOpenReviewFilter((prev) => (prev === column ? null : column))}>
                              {(draftColumnFilters[column] || []).length ? `${(draftColumnFilters[column] || []).length} selected` : "All"}
                            </button>
                            {openReviewFilter === column && (
                              <div className="review-filter-menu">
                                {(filterSuggestions[column] || []).map((value) => {
                                  const checked = (draftColumnFilters[column] || []).includes(value);
                                  return (
                                    <label key={`${column}-${value}`} className="review-filter-option">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={(event) => {
                                          setDraftColumnFilters((prev) => {
                                            const existing = prev[column] || [];
                                            const next = event.target.checked ? [...existing, value] : existing.filter((v) => v !== value);
                                            return { ...prev, [column]: next };
                                          });
                                        }}
                                      />
                                      <span>{value}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {modeVisibleReviewRows.map((row) => (
                    <tr key={row.id} className={`review-row review-row-${row.status}`}>
                      <td><input type="checkbox" checked={row.selected} disabled={row.status === "invalid"} onChange={(event) => setReviewRows((prev) => prev.map((x) => (x.id === row.id ? { ...x, selected: event.target.checked } : x)))} /></td>
                      <td>{row.status === "invalid" ? `Invalid: ${getInvalidReason(row.reason)}` : row.status === "existing" ? "Existing" : "New"}</td>
                      <td>{row.data.partyName}</td>
                      <td>{row.data.address}</td>
                      <td>{row.data.location}</td>
                      <td>{row.data.deposit}</td>
                      <td>{toDisplayDate(row.data.agreementDate)}</td>
                      <td>{toDisplayDate(row.data.startDate)}</td>
                      <td>{toDisplayDate(row.data.endDate)}</td>
                      <td>{row.data.rentPerMonth}</td>
                      <td>{row.data.incrementPercent}</td>
                      <td><span className={`renewal-chip renewal-chip-${renewalTone(row.data.renewalStatus)}`}>{row.data.renewalStatus || RENEWAL_STATUS.PENDING}</span></td>
                    </tr>
                  ))}
                  {!modeVisibleReviewRows.length && (
                    <tr>
                      <td colSpan={12} className="muted empty-row">No rows match current filters.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="form-actions confirm-actions review-footer-actions">
              <div className="left-review-actions">
                <button type="button" className="primary-btn apply-filter-btn review-static-btn" onClick={() => setAppliedColumnFilters({ ...draftColumnFilters })} disabled={isImporting}>Apply Filters</button>
                <button
                  type="button"
                  className="primary-btn remove-filter-btn review-static-btn"
                  onClick={() => {
                    setDraftColumnFilters({});
                    setAppliedColumnFilters({});
                  }}
                  disabled={isImporting}
                >
                  Remove Filters
                </button>
              </div>
              <div className="right-review-actions">
                <button type="button" className="primary-btn import-btn review-static-btn" onClick={confirmImport} disabled={isImporting || isEntityMissing}>
                  {isImporting ? "Importing..." : "Import"}
                </button>
                <button type="button" className="outline-btn" onClick={() => setIsImportModalOpen(false)} disabled={isImporting}>Cancel</button>
              </div>
            </div>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="content-area">
      <input
        ref={importInputRef}
        type="file"
        accept=".csv,.xlsx,.xls"
        className="hidden-file-input"
        disabled={isEntityMissing}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importRows(f);
          if (e.target) e.target.value = "";
        }}
      />
      <TrackerToast toast={toast} onClose={() => setToast((prev) => (prev ? { ...prev, visible: false } : prev))} />
      <div className="module-live-grid">
        {isEntityMissing && <p className="status error">{ENTITY_REQUIRED_MESSAGE}</p>}
        <section className="panel-card" style={{ display: isViewTableRecordsRoute || isUploadBatchRoute ? "none" : undefined }}>
          {isImportRecordsRoute ? (
            <>
              <div className="section-head upload-section-head">
                <h1>Import Records</h1>
                <p className="muted">Documents uploaded here will be stored for import processing.</p>
              </div>
              <div className="upload-card">
                <button type="button" className="upload-drop-area" disabled={isEntityMissing} onClick={() => importInputRef.current?.click()}>
                  <span className="upload-icon-wrap"><Download size={28} /></span>
                  <span className="upload-main-text"><strong>Click to upload</strong> or drag and drop</span>
                  <span className="upload-sub-text">CSV, XLS, XLSX (max size 400MB)</span>
                </button>
                <div className="form-actions">
                  <button type="button" className="primary-btn import-btn" disabled={isEntityMissing} onClick={() => importInputRef.current?.click()}>
                    <Download size={16} />
                    Import File
                  </button>
                </div>
                <div className="upload-list">
                  <p className="muted">Uploaded Files</p>
                  {uploadItems.map((item, idx) => (
                    <div key={`${item.name}-${idx}`} className="upload-list-item">
                      <span className="upload-file-name">{item.name}</span>
                      <span className={`upload-status upload-status-${item.status}`}>{item.status}</span>
                    </div>
                  ))}
                </div>
              </div>
              {message && <p className="status info">{message}</p>}
              {error && <p className="status error">{error}</p>}
            </>
          ) : isExportRecordsRoute ? (
            <>
              <div className="section-head upload-section-head">
                <h1>Export Records</h1>
                <p className="muted">Choose a file format and export rent records.</p>
              </div>
              <div className="upload-card">
                <button
                  type="button"
                  className="upload-drop-area export-drop-area"
                  onClick={() => {
                    setExportIntent("records");
                    setExportFormat("");
                    setIsExportModalOpen(true);
                  }}
                >
                  <span className="upload-icon-wrap"><Upload size={28} /></span>
                  <span className="upload-main-text"><strong>Click to export</strong> and choose format</span>
                  <span className="upload-sub-text">Available formats: CSV, Excel (XLS)</span>
                </button>
                <div className="form-actions">
                  <button
                    type="button"
                    className="primary-btn export-file-btn"
                    onClick={() => {
                      setExportIntent("records");
                      setExportFormat("");
                      setIsExportModalOpen(true);
                    }}
                  >
                    <Upload size={16} />
                    Export File
                  </button>
                </div>
              </div>
              {message && <p className="status info">{message}</p>}
              {error && <p className="status error">{error}</p>}
            </>
          ) : (
            <>
          <div className="section-head">
            <h1>{isCreateRecordsRoute ? "Create Records" : moduleMeta.label}</h1>
            <p className="muted">Manage {moduleMeta.label.toLowerCase()} agreements and monthly calculations.</p>
          </div>

          <form className="stack-form" onSubmit={submitForm}>
            <div className="module-form-grid">
              <label><span className="label-title">Party Name</span><input value={form.partyName} onChange={(e) => setField("partyName", e.target.value)} required /></label>
              <label><span className="label-title">Address</span><input value={form.address} onChange={(e) => setField("address", e.target.value)} required /></label>
              <label><span className="label-title">Location</span><input value={form.location} onChange={(e) => setField("location", e.target.value)} required /></label>
              <label><span className="label-title">Deposit</span><input type="number" step="0.01" value={form.deposit} onChange={(e) => setField("deposit", e.target.value)} required /></label>
              <label><span className="label-title">Agreement Date</span><input type="date" value={form.agreementDate} onChange={(e) => setField("agreementDate", e.target.value)} required /></label>
              <label><span className="label-title">Start Date</span><input type="date" value={form.startDate} onChange={(e) => setField("startDate", e.target.value)} required /></label>
              <label><span className="label-title">End Date</span><input type="date" value={form.endDate} onChange={(e) => setField("endDate", e.target.value)} required /></label>
              <label><span className="label-title">Rent per month</span><input type="number" step="0.01" value={form.rentPerMonth} onChange={(e) => setField("rentPerMonth", e.target.value)} required /></label>
              <label><span className="label-title">Increment %</span><input type="number" step="0.01" value={form.incrementPercent} onChange={(e) => setField("incrementPercent", e.target.value)} required /></label>
              <label>
                <span className="label-title">Attachment</span>
                <input type="file" onChange={(e) => setField("attachment", e.target.files?.[0] || null)} />
              </label>
            </div>

            <div className="form-actions">
              <button type="submit" className="primary-btn module-submit-btn" disabled={isEntityMissing}><Save size={16} />{editingId ? `Update ${moduleMeta.label}` : `Create ${moduleMeta.label}`}</button>
              {editingId && <button type="button" className="outline-btn" onClick={clearForm}><XCircle size={16} />Cancel</button>}
              <button type="button" className="primary-btn import-btn" disabled={isEntityMissing} onClick={() => importInputRef.current?.click()}><FileUp size={16} />Import File</button>
            </div>
          </form>

          {message && <p className="status info">{message}</p>}
          {error && <p className="status error">{error}</p>}
            </>
          )}
        </section>

        {isViewTableRecordsRoute && <section className="panel-card records-panel">
          <div className="section-head records-head-row">
            <div>
              <h2 style={{ fontSize: "1.15rem" }}>{moduleMeta.label.toUpperCase()}</h2>
              <p className="muted">
                {loading ? "Loading records..." : `${visibleRecordsCount} shown of ${filteredRecords.length} filtered (${records.length} total)`}
              </p>
            </div>
            <div className="row-actions">
              <ColumnVisibilityDropdown
                columns={RENT_TABLE_COLUMNS}
                visibleColumns={visibleColumns}
                onToggleColumn={toggleColumn}
                onApplyColumns={setVisibleColumns}
                labelFormatter={(column) => {
                  if (column === "partyName") return "Party Name";
                  if (column === "location") return "Location";
                  if (column === "rentPerMonth") return "Rent per month";
                  if (column === "incrementPercent") return "Increment %";
                  if (column === "renewalStatus") return "Renewal Status";
                  if (column === "totalRentAmount") return "Total Rent Amount";
                  if (column === "dateRange") return "Date";
                  return column;
                }}
              />
              <button
                type="button"
                className="primary-btn rent-export-btn"
                onClick={() => {
                  setExportIntent("records");
                  setExportFormat("");
                  setIsExportModalOpen(true);
                }}
              >
                <Download size={16} />
                Export
              </button>
              <button type="button" className="primary-btn import-btn" disabled={isEntityMissing} onClick={() => importInputRef.current?.click()}>
                <FileUp size={16} />
                Import
              </button>
              <button
                type="button"
                className="primary-btn rent-template-btn"
                disabled={isEntityMissing}
                onClick={() => {
                  setExportIntent("template");
                  setExportFormat("");
                  setIsExportModalOpen(true);
                }}
              >
                <Download size={16} />
                Download Template
              </button>
              <button type="button" className="primary-btn" disabled={isEntityMissing} onClick={openCreateModal}>
                <Plus size={16} />
                Create
              </button>
            </div>
          </div>

          <div className="records-filter-row">
            <label className="records-filter-label">
              <span>Renewal Status</span>
              <input type="text" list={`renewal-status-list-${moduleMeta.apiPath}`} value={renewalFilter} onChange={(e) => setRenewalFilter(e.target.value)} className="records-filter-input" placeholder="All Statuses" />
              <datalist id={`renewal-status-list-${moduleMeta.apiPath}`}>
                {RENEWAL_STATUS_OPTIONS.map((status) => (<option key={status} value={status}>{status}</option>))}
              </datalist>
            </label>
          </div>

          <div className="review-legend renewal-legend">
            <span className="legend-chip legend-existing">Yellow - Upcoming</span>
            <span className="legend-chip legend-new">Green - Active</span>
            <span className="legend-chip legend-invalid">Red - Renewal Pending</span>
          </div>

          <div className="table-wrap">
            <table className="module-table">
              <thead>
                <tr>
                  <th>Sl No.</th>
                  {activeColumns.map((column) => (
                    <th key={column}>
                      {column === "partyName" ? "Party Name" :
                        column === "location" ? "Location" :
                          column === "rentPerMonth" ? "Rent per month" :
                            column === "incrementPercent" ? "Increment %" :
                              column === "renewalStatus" ? "Renewal Status" :
                                column === "totalRentAmount" ? "Total Rent Amount" : "Date"}
                    </th>
                  ))}
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {paginatedRecords.map((record, index) => (
                  <tr key={record.id} className={`renewal-row renewal-row-${renewalTone(record.renewalStatus)}`}>
                    <td>{(currentRecordsPage - 1) * RECORDS_ROWS_PER_PAGE + index + 1}</td>
                    {activeColumns.map((column) => {
                      if (column === "partyName") return <td key={column}>{record.partyName || "-"}</td>;
                      if (column === "location") return <td key={column}>{record.location || "-"}</td>;
                      if (column === "rentPerMonth") return <td key={column}>{money(record.rentPerMonth)}</td>;
                      if (column === "incrementPercent") return <td key={column}>{Number(record.incrementPercent || 0).toFixed(2)}%</td>;
                      if (column === "renewalStatus") return <td key={column}><span className={`renewal-chip renewal-chip-${renewalTone(record.renewalStatus)}`}>{record.renewalStatus || RENEWAL_STATUS.PENDING}</span></td>;
                      if (column === "totalRentAmount") return <td key={column}>{money(record.totalRentAmount)}</td>;
                      return (
                        <td key={column} className="date-column-cell">
                          <span className="date-line">Start: {toDisplayDate(record.startDate)}</span>
                          <span className="date-line">End: {toDisplayDate(record.endDate)}</span>
                        </td>
                      );
                    })}
                    <td className="row-actions">
                      <TrackerRowActions
                        onEdit={() => startEdit(record)}
                        onDelete={() => setDeleteRecordId(record.id)}
                        onAttachment={() => openAttachment(record.attachments)}
                        hasAttachment={Boolean(record.attachments?.length)}
                      />
                    </td>
                  </tr>
                ))}
                {!filteredRecords.length && !loading && (<tr><td colSpan={activeColumns.length + 2} className="muted empty-row">No records match the selected renewal status.</td></tr>)}
              </tbody>
            </table>
          </div>

          {filteredRecords.length > 0 && (
            <TrackerPagination
              currentPage={currentRecordsPage}
              totalPages={totalRecordPages}
              totalItems={filteredRecords.length}
              pageSize={RECORDS_ROWS_PER_PAGE}
              onPageChange={setRecordsPage}
            />
          )}
        </section>}
        {isUploadBatchRoute && (
          <section className="panel-card records-panel">
            <div className="section-head records-head-row">
              <div>
                <h2>Upload Batch</h2>
                <p className="muted">{uploadBatches.length} batches</p>
              </div>
            </div>
            <div className="table-wrap">
              <table className="module-table">
                <thead>
                  <tr>
                    <th>Sl No.</th><th>File Name</th><th>File Type</th><th>Module</th><th>Date & Time</th><th>Total Rows</th><th>Success Rows</th><th>Failed Rows</th><th>Duplicate Rows</th><th>Skipped Rows</th><th>Status</th><th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {uploadBatches.slice((batchPage - 1) * UPLOAD_BATCH_ROWS_PER_PAGE, batchPage * UPLOAD_BATCH_ROWS_PER_PAGE).map((batch, index) => (
                    <tr key={batch.id}>
                      <td>{(batchPage - 1) * UPLOAD_BATCH_ROWS_PER_PAGE + index + 1}</td>
                      <td>{batch.fileName || "-"}</td>
                      <td>{batch.fileType || "-"}</td>
                      <td>{batch.moduleName || moduleMeta.label}</td>
                      <td>{toDisplayDateTime(batch.createdAt)}</td>
                      <td>{batch.totalRows}</td>
                      <td>{batch.successRows}</td>
                      <td>{batch.failedRows}</td>
                      <td>{batch.duplicateRows}</td>
                      <td>{batch.skippedRows}</td>
                      <td>{batch.status}</td>
                      <td className="row-actions">
                        <button
                          type="button"
                          className="outline-btn danger-btn"
                          disabled={isEntityMissing}
                          onClick={async () => {
                            if (!selectedEntityId) {
                              showToast("error", ENTITY_REQUIRED_MESSAGE);
                              return;
                            }
                            await fetchJson(addEntityToPath(`${apiBasePath}/upload-batches/${batch.id}`, selectedEntityId), { method: "DELETE" });
                            await loadUploadBatches();
                          }}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!uploadBatches.length && <tr><td colSpan={12} className="empty-row muted">No upload batches found.</td></tr>}
                </tbody>
              </table>
            </div>
            {uploadBatches.length > 0 && (
              <TrackerPagination
                currentPage={batchPage}
                totalPages={Math.max(1, Math.ceil(uploadBatches.length / UPLOAD_BATCH_ROWS_PER_PAGE))}
                totalItems={uploadBatches.length}
                pageSize={UPLOAD_BATCH_ROWS_PER_PAGE}
                onPageChange={setBatchPage}
              />
            )}
          </section>
        )}
      </div>

      {activeBatch && null}

      {isEditModalOpen && createPortal(
        <div className="modal-overlay tracker-modal-backdrop" onClick={() => setIsEditModalOpen(false)}>
          <div className="modal-card modal-edit-card tracker-modal-panel" onClick={(event) => event.stopPropagation()}>
            <div className="tracker-modal-header">
              <div className="tracker-modal-title-wrap">
                <h2>{editingId ? `Edit ${moduleMeta.label} Record` : `Create ${moduleMeta.label}`}</h2>
                <p className="muted">{editingId ? "Update selected record details." : "Create a new rent record with grouped details."}</p>
              </div>
              <button
                type="button"
                className="tracker-modal-close"
                aria-label="Close create popup"
                onClick={() => setIsEditModalOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <form className="tracker-modal-form" onSubmit={submitForm}>
              <div className="tracker-modal-body">
                <section className="tracker-form-section">
                  <div className="tracker-form-section-head">
                    <h3>Basic Details</h3>
                  </div>
                  <div className="tracker-form-grid">
                    <label className="tracker-field">
                      <span className="tracker-field-label">Party Name<span className="tracker-field-required">*</span></span>
                      <input className="tracker-form-control" value={form.partyName} onChange={(event) => setField("partyName", event.target.value)} required />
                    </label>
                    <label className="tracker-field tracker-field--full">
                      <span className="tracker-field-label">Address<span className="tracker-field-required">*</span></span>
                      <input className="tracker-form-control" value={form.address} onChange={(event) => setField("address", event.target.value)} required />
                    </label>
                    <label className="tracker-field">
                      <span className="tracker-field-label">Location<span className="tracker-field-required">*</span></span>
                      <input className="tracker-form-control" value={form.location} onChange={(event) => setField("location", event.target.value)} required />
                    </label>
                  </div>
                </section>

                <section className="tracker-form-section">
                  <div className="tracker-form-section-head">
                    <h3>Agreement / Period Details</h3>
                  </div>
                  <div className="tracker-form-grid">
                    <label className="tracker-field">
                      <span className="tracker-field-label">Agreement Date<span className="tracker-field-required">*</span></span>
                      <input className="tracker-form-control" type="date" value={form.agreementDate} onChange={(event) => setField("agreementDate", event.target.value)} required />
                    </label>
                    <label className="tracker-field">
                      <span className="tracker-field-label">Start Date<span className="tracker-field-required">*</span></span>
                      <input className="tracker-form-control" type="date" value={form.startDate} onChange={(event) => setField("startDate", event.target.value)} required />
                    </label>
                    <label className="tracker-field">
                      <span className="tracker-field-label">End Date<span className="tracker-field-required">*</span></span>
                      <input className="tracker-form-control" type="date" value={form.endDate} onChange={(event) => setField("endDate", event.target.value)} required />
                    </label>
                  </div>
                </section>

                <section className="tracker-form-section">
                  <div className="tracker-form-section-head">
                    <h3>Amount / Payment Details</h3>
                  </div>
                  <div className="tracker-form-grid">
                    <label className="tracker-field">
                      <span className="tracker-field-label">Deposit<span className="tracker-field-required">*</span></span>
                      <input className="tracker-form-control" type="number" step="0.01" value={form.deposit} onChange={(event) => setField("deposit", event.target.value)} required />
                    </label>
                    <label className="tracker-field">
                      <span className="tracker-field-label">Rent per month<span className="tracker-field-required">*</span></span>
                      <input className="tracker-form-control" type="number" step="0.01" value={form.rentPerMonth} onChange={(event) => setField("rentPerMonth", event.target.value)} required />
                    </label>
                    <label className="tracker-field">
                      <span className="tracker-field-label">Increment %<span className="tracker-field-required">*</span></span>
                      <input className="tracker-form-control" type="number" step="0.01" value={form.incrementPercent} onChange={(event) => setField("incrementPercent", event.target.value)} required />
                    </label>
                  </div>
                </section>

                <section className="tracker-form-section">
                  <div className="tracker-form-section-head">
                    <h3>Attachment</h3>
                  </div>
                  <div className="tracker-form-grid">
                    <label className="tracker-field tracker-field--full">
                      <span className="tracker-field-label">Attachment</span>
                      <div className="tracker-upload-box">
                        <input
                          className="tracker-form-control tracker-file-control"
                          type="file"
                          onChange={(event) => setField("attachment", event.target.files?.[0] || null)}
                        />
                        <span className="tracker-upload-name">{form.attachment?.name || "No file chosen"}</span>
                      </div>
                    </label>
                  </div>
                </section>
              </div>
              <div className="tracker-modal-footer">
                <div className="tracker-modal-actions">
                  <button type="button" className="outline-btn" onClick={clearForm}><XCircle size={16} />Cancel</button>
                  <button type="submit" className="primary-btn module-submit-btn" disabled={isEntityMissing}><Save size={16} />{editingId ? `Update ${moduleMeta.label}` : `Create ${moduleMeta.label}`}</button>
                </div>
              </div>
            </form>
          </div>
        </div>
      , document.body)}

      {deleteRecordId !== null && (
        <div className="modal-overlay" onClick={() => setDeleteRecordId(null)}>
          <div className="modal-card modal-confirm-card" onClick={(event) => event.stopPropagation()}>
            <h2>Confirm Delete</h2>
            <p className="muted">Are you sure you want to delete this record? This action cannot be undone.</p>
            <div className="form-actions confirm-actions">
              <button type="button" className="primary-btn delete-profile-btn" disabled={isEntityMissing} onClick={() => void removeRecord(deleteRecordId)}>Delete</button>
              <button type="button" className="outline-btn" onClick={() => setDeleteRecordId(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {isExportModalOpen && (
        <div className="modal-overlay" onClick={() => setIsExportModalOpen(false)}>
          <div className="modal-card modal-confirm-card" onClick={(event) => event.stopPropagation()}>
            <h2>{exportIntent === "template" ? "Download Template" : "Export File"}</h2>
            <p className="muted">Choose file format for download.</p>
            <div className="import-options-list">
              {(exportIntent === "template" ? EXPORT_OPTIONS.filter((option) => option.value !== "csv") : EXPORT_OPTIONS).map((option) => (
                <label key={option.value} className={`import-option ${exportFormat === option.value ? "selected" : ""}`}>
                  <input type="radio" name="export-format-rent" value={option.value} checked={exportFormat === option.value} onChange={() => setExportFormat(option.value)} />
                  <div><strong>{option.label}</strong></div>
                </label>
              ))}
            </div>
            <div className="form-actions confirm-actions">
              <button
                type="button"
                className="primary-btn"
                disabled={!exportFormat}
                onClick={() => {
                  if (exportIntent === "template") {
                    if (exportFormat === "csv") exportTemplateCsv();
                    if (exportFormat === "xsl") exportTemplateXls();
                  } else {
                    if (exportFormat === "csv") exportCsv();
                    if (exportFormat === "xsl") exportXls();
                  }
                  setIsExportModalOpen(false);
                }}
              >
                Download
              </button>
              <button type="button" className="outline-btn" onClick={() => setIsExportModalOpen(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
