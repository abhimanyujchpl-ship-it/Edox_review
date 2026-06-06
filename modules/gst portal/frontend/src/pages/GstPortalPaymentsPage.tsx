import { useEffect, useMemo, useRef, useState } from "react";

import api from "../../../../../platform/frontend/src/lib/api";
import { useAuth } from "../../../../../platform/frontend/src/contexts/AuthContext";
import { useToast } from "../../../../../platform/frontend/src/contexts/ToastContext";

type TabKey = "vendor-details" | "add-request" | "approval" | "closing";
type Dict = Record<string, any>;

type BootstrapResponse = {
  success?: boolean;
  company?: { id?: number; name?: string; gstin?: string };
  initiated_by?: { user_id?: number; username?: string; full_name?: string; role?: string };
  settings?: Dict;
  capabilities?: Dict;
  options?: Dict;
  summary?: Dict;
};

type RequestsResponse = { success?: boolean; total?: number; rows?: Dict[] };
type DetailResponse = { success?: boolean; row?: Dict };
type PreviewResponse = { success?: boolean; approval?: Dict; errors?: string[]; warnings?: string[] };
type ExcelPreviewResponse = { success?: boolean; preview_id?: string; total_rows?: number; valid_rows?: number; invalid_rows?: number; rows?: Dict[] };
type ApprovalListResponse = { success?: boolean; total?: number; summary?: Dict; rows?: Dict[] };
type ClosingListResponse = { success?: boolean; total?: number; summary?: Dict; rows?: Dict[] };
type HistoryResponse = { success?: boolean; rows?: Dict[] };

type FormState = {
  request_id: string;
  scheduled_date: string;
  entity_id: number;
  ledger_id: number;
  ledger_name: string;
  vendor_id: string;
  vendor_name: string;
  vendor_code: string;
  gstn: string;
  bank_account_id: string;
  payment_type: string;
  payment_mode: string;
  urgency: string;
  urgency_remarks: string;
  gross_amount: string;
  remarks: string;
  is_recurring: boolean;
  recurring: Dict;
  payment_type_details: Dict;
  additions: Dict[];
  deductions: Dict[];
  attachments: Dict[];
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_ENTITY_GSTIN_EVENT = "selected-entity-gstin-id-change";

function asText(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/,/g, ""));
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function getCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeWorkspaceRole(value: unknown): "owner" | "admin" | "editor" | "reviewer" | "viewer" {
  const role = asText(value, "viewer").trim().toLowerCase();
  if (role === "owner" || role === "business_owner") return "owner";
  if (role === "admin") return "admin";
  if (role === "editor") return "editor";
  if (role === "reviewer") return "reviewer";
  return "viewer";
}

function workspaceRoleAllowsAction(roleValue: unknown, action: "create_edit" | "delete"): boolean {
  const role = normalizeWorkspaceRole(roleValue);
  if (action === "create_edit") return role === "owner" || role === "admin" || role === "editor";
  return role === "owner" || role === "admin";
}

function emptyForm(companyId: number): FormState {
  return {
    request_id: "",
    scheduled_date: todayIso(),
    entity_id: companyId,
    ledger_id: 0,
    ledger_name: "",
    vendor_id: "",
    vendor_name: "",
    vendor_code: "",
    gstn: "",
    bank_account_id: "",
    payment_type: "Advance",
    payment_mode: "NEFT",
    urgency: "Normal",
    urgency_remarks: "",
    gross_amount: "0",
    remarks: "",
    is_recurring: false,
    recurring: { periodicity: "Monthly", recurring_date: "", fixed_or_variable: "Fixed", expected_amount: "0", variance_tracking_enabled: true },
    payment_type_details: {
      approval_copy_attachment_id: "",
      advance_entries: [{ documentary_reference_no: "", reference_date: "", remarks: "" }],
      invoice_entries: [{ invoice_no: "", invoice_date: "", invoice_amount: "" }],
      loan_entries: [{ loan_type: "", lender_name: "", loan_account: "" }],
      salary_entries: [{ employee_name: "", employee_code: "" }],
      investment_entries: [{ investment_type: "Movable", investment_entity: "" }],
      custom_fields: [{ label: "", description: "", input_type: "text", value: "" }],
    },
    additions: [{ addition_type: "", ledger: "", amount: "0", remarks: "", attachment_id: "" }],
    deductions: [{ deduction_type: "", ledger: "", amount: "0", remarks: "" }],
    attachments: [],
  };
}

function netAmount(form: FormState): number {
  const gross = asNumber(form.gross_amount, 0);
  const adds = form.additions.reduce((sum, row) => sum + asNumber(row.amount, 0), 0);
  const deds = form.deductions.reduce((sum, row) => sum + asNumber(row.amount, 0), 0);
  return gross + adds - deds;
}

function statusClass(status: string): string {
  const s = status.toLowerCase();
  if (s.includes("approved") || s.includes("closed") || s.includes("reconciled")) return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (s.includes("reject") || s.includes("cancel")) return "border-rose-200 bg-rose-50 text-rose-700";
  if (s.includes("review") || s.includes("submitted") || s.includes("pending")) return "border-blue-200 bg-blue-50 text-blue-700";
  if (s.includes("hold") || s.includes("defer") || s.includes("sent back")) return "border-amber-200 bg-amber-50 text-amber-700";
  return "border-slate-200 bg-slate-50 text-slate-700";
}

function inr(value: unknown): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(asNumber(value, 0));
}

function apiErrorMessage(error: any, fallback: string): string {
  const detail = error?.response?.data?.detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  if (detail && typeof detail === "object") {
    const nested = (detail as any).message;
    if (typeof nested === "string" && nested.trim()) return nested;
    const errors = (detail as any).errors;
    if (Array.isArray(errors) && errors.length) return errors.map((item) => asText(item)).filter(Boolean).join(" | ");
  }
  const message = asText(error?.message);
  return message || fallback;
}

function attachmentPreviewUrl(value: unknown): string {
  const raw = asText(value).trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  let normalized = raw;
  while (normalized.startsWith("/api/api/")) normalized = normalized.replace("/api/api/", "/api/");
  if (normalized.startsWith("/api/compliance/gst/")) normalized = normalized.replace("/api/compliance/gst/", "/gst-portal/");
  else if (normalized.startsWith("/compliance/gst/")) normalized = normalized.replace("/compliance/gst/", "/gst-portal/");
  else if (normalized.startsWith("/api/gst-portal/")) normalized = normalized.replace("/api/gst-portal/", "/gst-portal/");
  else if (normalized.startsWith("api/compliance/gst/")) normalized = normalized.replace(/^api\/compliance\/gst\//, "gst-portal/");
  else if (normalized.startsWith("api/gst-portal/")) normalized = normalized.replace(/^api\/gst-portal\//, "gst-portal/");
  if (!normalized.startsWith("/")) normalized = `/${normalized}`;
  return normalized;
}

function resolveVendorLedgerName(row: Dict, ledgerById?: Map<string, string>, fallback = ""): string {
  const directCandidates = [
    row?.ledger_name,
    row?.ledger,
    row?.default_ledger_mapping,
    row?.mapped_ledger,
    row?.mapped_ledger_name,
    row?.ledger_expense_head,
    row?.expense_ledger,
    row?.vendor_ledger,
  ];
  for (const value of directCandidates) {
    const label = asText(value).trim();
    if (label) return label;
  }
  const ledgerId = asText(row?.ledger_id).trim();
  if (ledgerById && ledgerId) {
    const mapped = asText(ledgerById.get(ledgerId)).trim();
    if (mapped) return mapped;
  }
  const payload = row?.payload;
  if (payload && typeof payload === "object") {
    const payloadRow = payload as Dict;
    for (const value of [
      payloadRow.ledger_name,
      payloadRow.ledger,
      payloadRow.default_ledger_mapping,
      payloadRow.mapped_ledger,
      payloadRow.mapped_ledger_name,
      payloadRow.ledger_expense_head,
      payloadRow.expense_ledger,
      payloadRow.vendor_ledger,
    ]) {
      const label = asText(value).trim();
      if (label) return label;
    }
    for (const [key, value] of Object.entries(payloadRow)) {
      if (!key.toLowerCase().includes("ledger")) continue;
      const label = asText(value).trim();
      if (label) return label;
    }
  }
  const source = asText(row?.source).trim().toLowerCase();
  if (source === "payment_quick_create") {
    const vendorBased = asText(row?.vendor_name).trim();
    if (vendorBased) return vendorBased;
  }
  return asText(fallback).trim();
}

function resolveAttachmentDownloadPath(row: Dict, companyId: number | null): string {
  const direct = attachmentPreviewUrl(row?.download_url);
  if (direct) return direct;
  const attachmentId = asText(row?.attachment_id).trim();
  if (!attachmentId) return "";
  if (companyId) {
    return `/gst-portal/payments/module/attachments/${encodeURIComponent(attachmentId)}/download?company_id=${companyId}`;
  }
  return `/gst-portal/payments/module/attachments/${encodeURIComponent(attachmentId)}/download`;
}

function optionText(row: unknown): string {
  if (typeof row === "string") return row;
  if (row && typeof row === "object") {
    const data = row as Dict;
    return asText(
      data.label ?? data.name ?? data.value ?? data.title ?? data.ledger_name ?? data.employee_name ?? data.employee_code ?? data.id,
      "",
    );
  }
  return "";
}

function mapCompanyEntity(row: unknown): Dict | null {
  if (!row || typeof row !== "object") return null;
  const data = row as Dict;
  const id = asNumber(data.id, 0);
  if (!id) return null;
  return {
    id,
    display_name: asText(data.display_name || data.name || data.tally_company_name || `Entity ${id}`),
    gstin: asText(data.gstin).trim().toUpperCase(),
    is_active: data.is_active !== false,
  };
}

function normalizeToForm(row: Dict, companyId: number): FormState {
  const base = emptyForm(companyId);
  return {
    ...base,
    request_id: asText(row.request_id),
    scheduled_date: asText(row.scheduled_date) || todayIso(),
    entity_id: asNumber(row.entity_id, companyId),
    ledger_id: asNumber(row.ledger_id, 0),
    ledger_name: asText(row.ledger_name),
    vendor_id: asText(row.vendor_id),
    vendor_name: asText(row.vendor_name),
    vendor_code: asText(row.vendor_code),
    gstn: asText(row.gstn),
    bank_account_id: asText(row.bank_account_id),
    payment_type: asText(row.payment_type, "Advance"),
    payment_mode: asText(row.payment_mode, "NEFT"),
    urgency: asText(row.urgency, "Normal"),
    urgency_remarks: asText(row.urgency_remarks),
    gross_amount: String(asNumber(row.gross_amount, 0)),
    remarks: asText(row.remarks),
    is_recurring: Boolean(row.is_recurring),
    recurring: { ...base.recurring, ...(row.recurring || {}) },
    payment_type_details: { ...base.payment_type_details, ...(row.payment_type_details || {}) },
    additions: Array.isArray(row.additions) && row.additions.length ? row.additions : base.additions,
    deductions: Array.isArray(row.deductions) && row.deductions.length ? row.deductions : base.deductions,
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
  };
}

export default function GstPortalPaymentsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<TabKey>("add-request");
  const [companyId, setCompanyId] = useState<number | null>(() => getCompanyId());
  const [scopeRevision, setScopeRevision] = useState(0);
  const [bootstrap, setBootstrap] = useState<BootstrapResponse | null>(null);
  const [settingsDraft, setSettingsDraft] = useState<Dict>({});
  const [form, setForm] = useState<FormState>(() => emptyForm(getCompanyId() || 0));
  const [entitySearch, setEntitySearch] = useState("");
  const [entitySuggestionsOpen, setEntitySuggestionsOpen] = useState(false);
  const [gstinSearch, setGstinSearch] = useState("");
  const [gstinSuggestionsOpen, setGstinSuggestionsOpen] = useState(false);
  const [isAddRequestModalOpen, setIsAddRequestModalOpen] = useState(false);
  const [workspaceEntities, setWorkspaceEntities] = useState<Dict[]>([]);
  const [rows, setRows] = useState<Dict[]>([]);
  const [selected, setSelected] = useState<Dict | null>(null);
  const [approvalData, setApprovalData] = useState<{ total: number; summary: Dict; rows: Dict[] }>({ total: 0, summary: {}, rows: [] });
  const [closingData, setClosingData] = useState<{ total: number; summary: Dict; rows: Dict[] }>({ total: 0, summary: {}, rows: [] });
  const [approvalFilters, setApprovalFilters] = useState<Dict>({
    entity: "",
    vendor: "",
    payment_type: "",
    ledger: "",
    urgency: "",
    status: "",
    date_from: "",
    date_to: "",
    amount_min: "",
    amount_max: "",
    assigned_to_me: false,
    bank_changed: "",
    recurring: "",
    planned: "",
  });
  const [closingFilters, setClosingFilters] = useState<Dict>({
    entity: "",
    vendor: "",
    payment_type: "",
    ledger: "",
    payment_mode: "",
    status: "",
    date_from: "",
    date_to: "",
    bank_date_from: "",
    bank_date_to: "",
    amount_min: "",
    amount_max: "",
    utr_available: "",
    recurring: "",
    planned: "",
    deferred_only: false,
  });
  const [approvalDetail, setApprovalDetail] = useState<Dict | null>(null);
  const [closingDetail, setClosingDetail] = useState<Dict | null>(null);
  const [approvalHistory, setApprovalHistory] = useState<Dict[]>([]);
  const [approvalActionModal, setApprovalActionModal] = useState<{
    open: boolean;
    action: "approve" | "reject" | "hold" | "send_back";
    row: Dict | null;
    remarks: string;
    confirmed: boolean;
    file: File | null;
  }>({ open: false, action: "approve", row: null, remarks: "", confirmed: false, file: null });
  const [closingActionModal, setClosingActionModal] = useState<{
    open: boolean;
    action: string;
    row: Dict | null;
    confirmed: boolean;
    file: File | null;
    form: Dict;
  }>({ open: false, action: "", row: null, confirmed: false, file: null, form: {} });
  const [bulkUtrSelection, setBulkUtrSelection] = useState<Record<string, boolean>>({});
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [excelPreview, setExcelPreview] = useState<ExcelPreviewResponse | null>(null);
  const [reports, setReports] = useState<Dict | null>(null);
  const [vendorSearch, setVendorSearch] = useState("");
  const [pendingAttachmentFile, setPendingAttachmentFile] = useState<File | null>(null);
  const [attachmentInputKey, setAttachmentInputKey] = useState(0);
  const attachmentFileInputRef = useRef<HTMLInputElement | null>(null);
  const [deletingVendorId, setDeletingVendorId] = useState("");
  const [bootstrapError, setBootstrapError] = useState("");
  const [ledgerFilter, setLedgerFilter] = useState("");
  const [loading, setLoading] = useState({
    bootstrap: true,
    rows: false,
    approvals: false,
    closing: false,
    detail: false,
    action: false,
    bulkMail: false,
    save: false,
    submit: false,
    preview: false,
    reports: false,
    settings: false,
    excelImport: false,
    attachmentPreview: false,
    attachmentUpload: false,
  });

  const permissionSet = useMemo(
    () => new Set((user?.permissions || []).map((value) => asText(value).trim().toLowerCase()).filter(Boolean)),
    [user?.permissions],
  );
  const isMasterAdmin = asText(user?.role).trim().toUpperCase() === "MASTER_ADMIN";
  const canCreateOrEditVendor = useMemo(
    () =>
      isMasterAdmin ||
      workspaceRoleAllowsAction(user?.workspace_role, "create_edit") ||
      permissionSet.has("gst_portal.create") ||
      permissionSet.has("gst_portal.edit"),
    [isMasterAdmin, permissionSet, user?.workspace_role],
  );
  const canDeleteVendor = useMemo(
    () =>
      isMasterAdmin ||
      workspaceRoleAllowsAction(user?.workspace_role, "delete") ||
      permissionSet.has("gst_portal.delete"),
    [isMasterAdmin, permissionSet, user?.workspace_role],
  );

  const opts = bootstrap?.options || {};
  const caps = bootstrap?.capabilities || {};
  const vendors: Dict[] = Array.isArray(opts.vendors) ? opts.vendors : [];
  const ledgers: Dict[] = Array.isArray(opts.ledgers) ? opts.ledgers : [];
  const entities: Dict[] = Array.isArray(opts.entities) ? opts.entities : [];
  const employees: Dict[] = Array.isArray(opts.employees) ? opts.employees : [];
  const additionTypes: string[] = (Array.isArray(opts.addition_types) ? opts.addition_types : []).map((row: unknown) => optionText(row)).filter(Boolean);
  const deductionTypes: string[] = (Array.isArray(opts.deduction_types) ? opts.deduction_types : []).map((row: unknown) => optionText(row)).filter(Boolean);
  const ledgerNames: string[] = ledgers.map((row) => asText(row.ledger_name)).filter(Boolean);
  const vendorLedgerNames: string[] = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    const ledgerNameById = new Map<string, string>();
    for (const row of ledgers) {
      const id = asText(row.ledger_id).trim();
      const name = asText(row.ledger_name).trim();
      if (!id || !name) continue;
      ledgerNameById.set(id, name);
    }
    const pushLabel = (value: unknown) => {
      const label = asText(value).trim();
      const key = label.toLowerCase();
      if (/^\d+$/.test(label)) return;
      if (label === "-") return;
      if (!label || seen.has(key)) return;
      seen.add(key);
      out.push(label);
    };
    for (const row of vendors) {
      const candidates = [
        asText(row.ledger_name),
        asText(row.default_ledger_mapping),
        asText(row.ledger),
        asText(row.ledger_expense_head),
        asText(row.expense_ledger),
        asText(row.mapped_ledger),
        asText(row.mapped_ledger_name),
        asText(row.ledgerName),
      ];
      for (const raw of candidates) pushLabel(raw);
      for (const [key, value] of Object.entries(row)) {
        if (!key.toLowerCase().includes("ledger")) continue;
        pushLabel(value);
      }
      if (row.payload && typeof row.payload === "object") {
        for (const [key, value] of Object.entries(row.payload as Dict)) {
          if (!key.toLowerCase().includes("ledger")) continue;
          pushLabel(value);
        }
      }
      const vendorLedgerLabel = resolveVendorLedgerName(row, ledgerNameById, asText(settingsDraft.default_ledger_mapping));
      pushLabel(vendorLedgerLabel);
    }
    pushLabel(settingsDraft.default_ledger_mapping);
    return out;
  }, [vendors, ledgers, settingsDraft.default_ledger_mapping]);
  const requestLedgerNames: string[] = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const label = asText(row.ledger_name || row.ledger).trim();
      const key = label.toLowerCase();
      if (!label || seen.has(key)) continue;
      seen.add(key);
      out.push(label);
    }
    return out;
  }, [rows]);
  const ledgerSuggestionNames: string[] = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const source of [ledgerNames, vendorLedgerNames, requestLedgerNames]) {
      for (const raw of source) {
        const label = asText(raw).trim();
        const key = label.toLowerCase();
        if (!label || seen.has(key)) continue;
        seen.add(key);
        out.push(label);
      }
    }
    return out;
  }, [ledgerNames, vendorLedgerNames, requestLedgerNames]);
  const ledgerSelectOptions = useMemo(() => {
    const rows: Array<{ value: string; label: string }> = [];
    const seen = new Set<string>();
    for (const row of ledgers) {
      const id = asText(row.ledger_id).trim();
      const label = asText(row.ledger_name).trim();
      if (!id || !label) continue;
      rows.push({ value: id, label });
      seen.add(label.toLowerCase());
    }
    for (const label of vendorLedgerNames) {
      const normalized = label.trim();
      if (!normalized || seen.has(normalized.toLowerCase())) continue;
      rows.push({ value: `vendor-ledger::${normalized}`, label: `${normalized} (Vendor Master)` });
      seen.add(normalized.toLowerCase());
    }
    return rows;
  }, [ledgers, vendorLedgerNames]);
  const filteredLedgerSelectOptions = useMemo(() => {
    return ledgerSelectOptions;
  }, [ledgerSelectOptions]);
  const ledgerById = useMemo(() => {
    const out = new Map<string, string>();
    for (const row of ledgers) {
      const id = asText(row.ledger_id);
      const name = asText(row.ledger_name);
      if (!id || !name) continue;
      out.set(id, name);
    }
    return out;
  }, [ledgers]);
  const employeeNames: string[] = employees.map((row) => asText(row.employee_name)).filter(Boolean);
  const employeeCodes: string[] = employees.map((row) => asText(row.employee_code)).filter(Boolean);
  const entityOptions = useMemo(() => {
    const out: Dict[] = [];
    const byId = new Set<number>();
    for (const source of [entities, workspaceEntities]) {
      for (const row of source) {
        const id = asNumber(row.id, 0);
        if (!id || byId.has(id)) continue;
        byId.add(id);
        out.push({
          id,
          display_name: asText(row.display_name || row.name || `Entity ${id}`),
          gstin: asText(row.gstin).trim().toUpperCase(),
          is_active: row.is_active !== false,
        });
      }
    }
    out.sort((a, b) => asText(a.display_name).localeCompare(asText(b.display_name), "en-IN", { sensitivity: "base" }));
    return out;
  }, [entities, workspaceEntities]);
  const selectedEntityOption = useMemo(() => {
    return entityOptions.find((row) => asNumber(row.id, 0) === form.entity_id) || null;
  }, [entityOptions, form.entity_id]);
  const filteredEntityOptions = useMemo(() => {
    const q = entitySearch.trim().toLowerCase();
    if (!q) return entityOptions;
    if (selectedEntityOption && q === asText(selectedEntityOption.display_name).trim().toLowerCase()) return entityOptions;
    return entityOptions.filter((row) => {
      const name = asText(row.display_name).toLowerCase();
      const gstin = asText(row.gstin).toLowerCase();
      return name.includes(q) || gstin.includes(q);
    });
  }, [entityOptions, entitySearch, selectedEntityOption]);
  const workspaceGstinOptions = useMemo(() => {
    const out: Dict[] = [];
    const seen = new Set<string>();
    for (const row of entityOptions) {
      const gstin = asText(row.gstin).trim().toUpperCase();
      if (!gstin || seen.has(gstin)) continue;
      seen.add(gstin);
      out.push({ gstin, display_name: asText(row.display_name) });
    }
    return out;
  }, [entityOptions]);

  const vendor = useMemo(() => {
    return vendors.find((row) => asText(row.vendor_id) === form.vendor_id || asText(row.vendor_code) === form.vendor_code || asText(row.vendor_name) === form.vendor_name) || null;
  }, [vendors, form.vendor_id, form.vendor_code, form.vendor_name]);

  const banks: Dict[] = useMemo(() => {
    const all = Array.isArray(vendor?.bank_accounts) ? vendor?.bank_accounts : [];
    if (!form.gstn) return all;
    const filtered = all.filter((row: Dict) => !asText(row.gstn) || asText(row.gstn) === form.gstn);
    return filtered.length ? filtered : all;
  }, [vendor, form.gstn]);

  const defaultBankId = useMemo(() => asText((banks.find((row) => Boolean(row.is_default)) || banks[0] || {}).bank_account_id), [banks]);
  const bankChanged = Boolean(form.bank_account_id && defaultBankId && form.bank_account_id !== defaultBankId);
  const ledgerSelectValue = useMemo(() => {
    const selectedLedgerId = asNumber(form.ledger_id, 0);
    if (selectedLedgerId > 0) return String(selectedLedgerId);
    const selectedLedgerName = asText(form.ledger_name).trim();
    if (!selectedLedgerName) return "";
    const mapped = ledgers.find((row) => asText(row.ledger_name).trim().toLowerCase() === selectedLedgerName.toLowerCase());
    if (mapped) return asText(mapped.ledger_id);
    const vendorValue = `vendor-ledger::${selectedLedgerName}`;
    return ledgerSelectOptions.some((row) => row.value === vendorValue) ? vendorValue : "";
  }, [form.ledger_id, form.ledger_name, ledgers, ledgerSelectOptions]);
  const gstinOptions = useMemo(() => {
    const out: Dict[] = [];
    const seen = new Set<string>();
    const vendorRows = Array.isArray(vendor?.gstns) ? vendor!.gstns : [];
    for (const row of vendorRows) {
      const gstin = asText(row.gstn || row.gstin).trim().toUpperCase();
      if (!gstin || seen.has(gstin)) continue;
      seen.add(gstin);
      out.push({ gstin, source: "vendor", display_name: asText(vendor?.vendor_name) });
    }
    for (const row of workspaceGstinOptions) {
      const gstin = asText(row.gstin).trim().toUpperCase();
      if (!gstin || seen.has(gstin)) continue;
      seen.add(gstin);
      out.push({ gstin, source: "workspace", display_name: asText(row.display_name) });
    }
    return out;
  }, [vendor, workspaceGstinOptions]);
  const filteredGstinOptions = useMemo(() => {
    const q = gstinSearch.trim().toLowerCase();
    if (!q) return gstinOptions;
    return gstinOptions.filter((row) => asText(row.gstin).toLowerCase().includes(q) || asText(row.display_name).toLowerCase().includes(q));
  }, [gstinOptions, gstinSearch]);

  useEffect(() => {
    const sync = () => {
      const next = getCompanyId();
      setCompanyId(next);
      setForm((prev) => ({ ...prev, entity_id: next || 0 }));
      setVendorSearch("");
      setLedgerFilter("");
    };
    const onChange = (event: Event) => {
      const payload = (event as CustomEvent<{ companyId?: number | null }>).detail;
      if (payload && typeof payload.companyId === "number") {
        setCompanyId(payload.companyId);
        setForm((prev) => ({ ...prev, entity_id: payload.companyId || 0 }));
        setVendorSearch("");
        setLedgerFilter("");
      } else {
        sync();
      }
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, onChange as EventListener);
    window.addEventListener("storage", sync);
    window.addEventListener("focus", sync);
    const onGstinChange = () => {
      setSelected(null);
      setPreview(null);
      setApprovalDetail(null);
      setClosingDetail(null);
      setReports(null);
      setRows([]);
      setApprovalData({ total: 0, summary: {}, rows: [] });
      setClosingData({ total: 0, summary: {}, rows: [] });
      setScopeRevision((current) => current + 1);
    };
    window.addEventListener(SELECTED_ENTITY_GSTIN_EVENT, onGstinChange);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, onChange as EventListener);
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener(SELECTED_ENTITY_GSTIN_EVENT, onGstinChange);
    };
  }, []);

  async function loadBootstrap() {
    if (!companyId) {
      setBootstrap(null);
      setBootstrapError("");
      setLoading((prev) => ({ ...prev, bootstrap: false }));
      return;
    }
    setLoading((prev) => ({ ...prev, bootstrap: true }));
    setBootstrapError("");
    try {
      const response = await api.get<BootstrapResponse>("/gst-portal/payments/module/bootstrap", { params: { company_id: companyId } });
      setBootstrap(response.data || null);
      setSettingsDraft(response.data?.settings || {});
      setForm((prev) => (prev.request_id ? { ...prev, entity_id: companyId } : { ...emptyForm(companyId), payment_mode: asText(response.data?.settings?.default_payment_mode, "NEFT") }));
    } catch (error: any) {
      const message = asText(error?.response?.data?.detail, "Failed to load Payment Module.");
      toast.error(message);
      setBootstrapError(message);
      setBootstrap(null);
    } finally {
      setLoading((prev) => ({ ...prev, bootstrap: false }));
    }
  }

  useEffect(() => {
    void loadBootstrap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, scopeRevision]);

  async function loadWorkspaceEntities() {
    if (!companyId) {
      setWorkspaceEntities([]);
      return;
    }
    try {
      const response = await api.get<unknown[]>("/companies");
      const mapped = (Array.isArray(response.data) ? response.data : [])
        .map((row) => mapCompanyEntity(row))
        .filter(Boolean) as Dict[];
      setWorkspaceEntities(mapped);
    } catch {
      setWorkspaceEntities([]);
    }
  }

  useEffect(() => {
    void loadWorkspaceEntities();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  async function loadRows() {
    if (!companyId) return;
    setLoading((prev) => ({ ...prev, rows: true }));
    try {
      const response = await api.get<RequestsResponse>("/gst-portal/payments/module/requests", { params: { company_id: companyId } });
      setRows(Array.isArray(response.data?.rows) ? response.data!.rows! : []);
    } catch (error: any) {
      toast.error(apiErrorMessage(error, "Failed to load payment requests."));
    } finally {
      setLoading((prev) => ({ ...prev, rows: false }));
    }
  }

  async function loadApprovalRows() {
    if (!companyId) return;
    setLoading((prev) => ({ ...prev, approvals: true }));
    try {
      const response = await api.get<ApprovalListResponse>("/gst-portal/payments/approvals", {
        params: {
          company_id: companyId,
          entity: approvalFilters.entity || undefined,
          vendor: approvalFilters.vendor || undefined,
          payment_type: approvalFilters.payment_type || undefined,
          ledger: approvalFilters.ledger || undefined,
          urgency: approvalFilters.urgency || undefined,
          status: approvalFilters.status || undefined,
          date_from: approvalFilters.date_from || undefined,
          date_to: approvalFilters.date_to || undefined,
          amount_min: approvalFilters.amount_min ? Number(approvalFilters.amount_min) : undefined,
          amount_max: approvalFilters.amount_max ? Number(approvalFilters.amount_max) : undefined,
          assigned_to_me: approvalFilters.assigned_to_me ? "true" : undefined,
          bank_changed: approvalFilters.bank_changed || undefined,
          recurring: approvalFilters.recurring || undefined,
          planned: approvalFilters.planned || undefined,
        },
      });
      setApprovalData({
        total: asNumber(response.data?.total, 0),
        summary: (response.data?.summary && typeof response.data.summary === "object") ? response.data.summary : {},
        rows: Array.isArray(response.data?.rows) ? response.data!.rows! : [],
      });
    } catch (error: any) {
      toast.error(apiErrorMessage(error, "Failed to load approvals."));
    } finally {
      setLoading((prev) => ({ ...prev, approvals: false }));
    }
  }

  async function loadClosingRows() {
    if (!companyId) return;
    setLoading((prev) => ({ ...prev, closing: true }));
    try {
      const response = await api.get<ClosingListResponse>("/gst-portal/payments/closing", {
        params: {
          company_id: companyId,
          entity: closingFilters.entity || undefined,
          vendor: closingFilters.vendor || undefined,
          payment_type: closingFilters.payment_type || undefined,
          ledger: closingFilters.ledger || undefined,
          payment_mode: closingFilters.payment_mode || undefined,
          status: closingFilters.status || undefined,
          date_from: closingFilters.date_from || undefined,
          date_to: closingFilters.date_to || undefined,
          bank_date_from: closingFilters.bank_date_from || undefined,
          bank_date_to: closingFilters.bank_date_to || undefined,
          amount_min: closingFilters.amount_min ? Number(closingFilters.amount_min) : undefined,
          amount_max: closingFilters.amount_max ? Number(closingFilters.amount_max) : undefined,
          utr_available: closingFilters.utr_available || undefined,
          recurring: closingFilters.recurring || undefined,
          planned: closingFilters.planned || undefined,
          deferred_only: closingFilters.deferred_only ? "true" : undefined,
        },
      });
      setClosingData({
        total: asNumber(response.data?.total, 0),
        summary: (response.data?.summary && typeof response.data.summary === "object") ? response.data.summary : {},
        rows: Array.isArray(response.data?.rows) ? response.data!.rows! : [],
      });
    } catch (error: any) {
      toast.error(apiErrorMessage(error, "Failed to load closing queue."));
    } finally {
      setLoading((prev) => ({ ...prev, closing: false }));
    }
  }

  useEffect(() => {
    if (!companyId) return;
    if (tab === "add-request") void loadRows();
    if (tab === "approval") void loadApprovalRows();
    if (tab === "closing") void loadClosingRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, scopeRevision, tab, bootstrap, approvalFilters, closingFilters]);

  useEffect(() => {
    if (!entityOptions.length) {
      setEntitySearch("");
      return;
    }
    const selected = entityOptions.find((row) => asNumber(row.id, 0) === form.entity_id) || null;
    if (!selected) return;
    const label = asText(selected.display_name);
    setEntitySearch((prev) => (prev === label ? prev : label));
  }, [form.entity_id, entityOptions]);

  useEffect(() => {
    const next = asText(form.gstn).trim().toUpperCase();
    setGstinSearch((prev) => (prev === next ? prev : next));
  }, [form.gstn]);

  function setField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function openAddRequestModal(isNewRequest = true) {
    if (isNewRequest && companyId) {
      setForm({ ...emptyForm(companyId), payment_mode: asText(settingsDraft.default_payment_mode, "NEFT") });
      setSelected(null);
      setPreview(null);
      setLedgerFilter("");
    }
    setIsAddRequestModalOpen(true);
  }

  function selectEntity(row: Dict) {
    const id = asNumber(row.id, 0);
    setField("entity_id", id);
    setEntitySearch(asText(row.display_name));
    setEntitySuggestionsOpen(false);
  }

  function selectGstin(gstin: string) {
    const value = asText(gstin).trim().toUpperCase();
    setField("gstn", value);
    setGstinSearch(value);
    setGstinSuggestionsOpen(false);
  }

  function updateAdd(index: number, key: string, value: string) {
    setForm((prev) => ({ ...prev, additions: prev.additions.map((row, idx) => (idx === index ? { ...row, [key]: value } : row)) }));
  }

  function updateDed(index: number, key: string, value: string) {
    setForm((prev) => ({ ...prev, deductions: prev.deductions.map((row, idx) => (idx === index ? { ...row, [key]: value } : row)) }));
  }

  function selectVendor(token: string) {
    const row = vendors.find((item) => asText(item.vendor_id) === token);
    if (!row) return;
    const gstnRows = Array.isArray(row.gstns) ? row.gstns : [];
    const firstGstn = asText((gstnRows[0] || {}).gstn);
    const bankRows = Array.isArray(row.bank_accounts) ? row.bank_accounts : [];
    const firstBank = bankRows.find((item) => Boolean(item.is_default)) || bankRows[0] || {};
    const vendorLedgerId = asText(row.ledger_id).trim();
    const vendorLedgerLabel = resolveVendorLedgerName(row, ledgerById, asText(settingsDraft.default_ledger_mapping));
    const matchedLedger =
      (vendorLedgerId ? ledgers.find((item) => asText(item.ledger_id).trim() === vendorLedgerId) : null)
      || ledgers.find((item) => asText(item.ledger_name).trim().toLowerCase() === vendorLedgerLabel.toLowerCase());
    setLedgerFilter(vendorLedgerLabel);
    setForm((prev) => ({
      ...prev,
      vendor_id: asText(row.vendor_id),
      vendor_name: asText(row.vendor_name),
      vendor_code: asText(row.vendor_code),
      gstn: firstGstn,
      ledger_id: matchedLedger ? asNumber(matchedLedger.ledger_id, 0) : 0,
      ledger_name: vendorLedgerLabel,
      bank_account_id: asText(firstBank.bank_account_id),
      payment_mode: asText(firstBank.payment_mode || prev.payment_mode || settingsDraft.default_payment_mode || "NEFT"),
    }));
  }

  async function quickVendor() {
    if (!companyId) return;
    if (!canCreateOrEditVendor) {
      toast.error("Your role does not allow vendor create or edit actions.");
      return;
    }
    const vendor_name = (window.prompt("Vendor Name", "") || "").trim();
    if (!vendor_name) return;
    const gstn_or_pan = window.prompt("GSTN or PAN", "") || "";
    const ledger_name = (window.prompt("Ledger Name", "") || "").trim();
    if (!ledger_name) {
      toast.error("Ledger Name is required for Quick Create Vendor.");
      return;
    }
    const bank_name = window.prompt("Bank Name", "") || "";
    const account_number = window.prompt("Account Number", "") || "";
    const ifsc = window.prompt("IFSC", "") || "";
    try {
      await api.post(
        "/gst-portal/payments/module/vendors/quick-create",
        { vendor_name, gstn_or_pan, ledger_name, bank_name, account_number, ifsc },
        { params: { company_id: companyId } },
      );
      toast.success("Vendor created.");
      await loadBootstrap();
    } catch (error: any) {
      toast.error(asText(error?.response?.data?.detail, "Failed to create vendor."));
    }
  }

  async function deleteVendor(row: Dict) {
    if (!companyId) return;
    if (!canDeleteVendor) {
      toast.error("Your role does not allow vendor delete actions.");
      return;
    }
    const vendorId = asText(row.vendor_id);
    if (!vendorId) {
      toast.error("Vendor ID is missing.");
      return;
    }
    const vendorName = asText(row.vendor_name, "this vendor");
    const confirmed = window.confirm(`Delete ${vendorName} from Vendor Master table?`);
    if (!confirmed) return;
    setDeletingVendorId(vendorId);
    try {
      const response = await api.delete(`/gst-portal/payments/module/vendors/${encodeURIComponent(vendorId)}`, {
        params: { company_id: companyId },
      });
      const mode = asText(response.data?.mode).toLowerCase();
      toast.success(mode === "hidden" ? "Vendor removed from table." : "Vendor deleted.");
      await loadBootstrap();
    } catch (error: any) {
      toast.error(asText(error?.response?.data?.detail, "Failed to delete vendor."));
    } finally {
      setDeletingVendorId("");
    }
  }

  async function setVendorLedger(row: Dict) {
    if (!companyId) return;
    if (!canCreateOrEditVendor) {
      toast.error("Your role does not allow vendor create or edit actions.");
      return;
    }
    const vendorId = asText(row.vendor_id).trim();
    if (!vendorId) {
      toast.error("Vendor ID is missing.");
      return;
    }
    const currentLedger = resolveVendorLedgerName(row, ledgerById, asText(settingsDraft.default_ledger_mapping)).trim();
    const nextLedger = (window.prompt("Update Ledger Name", currentLedger) || "").trim();
    if (!nextLedger) return;
    try {
      await api.put(
        `/gst-portal/payments/module/vendors/${encodeURIComponent(vendorId)}/ledger`,
        { ledger_name: nextLedger },
        { params: { company_id: companyId } },
      );
      toast.success("Vendor ledger updated.");
      await loadBootstrap();
    } catch (error: any) {
      toast.error(apiErrorMessage(error, "Failed to update vendor ledger."));
    }
  }

  async function uploadAttachment(file: File, related = "general") {
    if (!companyId) {
      toast.error("Please select an entity before uploading attachments.");
      return;
    }
    setLoading((prev) => ({ ...prev, attachmentUpload: true }));
    try {
      const data = new FormData();
      data.append("file", file);
      data.append("related_field", related);
      data.append("attachment_type", "General");
      data.append("request_id", form.request_id || "");
      const response = await api.post("/gst-portal/payments/module/attachments/upload", data, { params: { company_id: companyId } });
      const attachment = response.data?.attachment;
      if (attachment) {
        setForm((prev) => {
          const attachmentId = asText(attachment.attachment_id).trim();
          const nextAdditions = prev.additions.map((row) => {
            const amount = asNumber(row.amount, 0);
            const hasAttachment = asText(row.attachment_id).trim().length > 0;
            if (!attachmentId || hasAttachment || amount <= 0) return row;
            return { ...row, attachment_id: attachmentId };
          });
          const details = prev.payment_type_details && typeof prev.payment_type_details === "object"
            ? { ...prev.payment_type_details }
            : {};
          if (!asText(details.approval_copy_attachment_id).trim() && attachmentId) {
            details.approval_copy_attachment_id = attachmentId;
          }
          return {
            ...prev,
            payment_type_details: details,
            attachments: [...prev.attachments, attachment],
            additions: nextAdditions,
          };
        });
      }
      setPendingAttachmentFile(null);
      setAttachmentInputKey((prev) => prev + 1);
      toast.success("Attachment uploaded.");
    } catch (error: any) {
      toast.error(apiErrorMessage(error, "Attachment upload failed."));
    } finally {
      setLoading((prev) => ({ ...prev, attachmentUpload: false }));
    }
  }

  function payload(): Dict {
    const defaultAttachmentId = asText((form.attachments[0] || {}).attachment_id).trim();
    const fallbackLedgerName = asText(form.ledger_name).trim();
    const details = form.payment_type_details && typeof form.payment_type_details === "object"
      ? { ...form.payment_type_details }
      : {};
    if (!asText(details.approval_copy_attachment_id).trim() && defaultAttachmentId) {
      details.approval_copy_attachment_id = defaultAttachmentId;
    }
    return {
      ...form,
      payment_type_details: details,
      gross_amount: asNumber(form.gross_amount, 0),
      net_amount: netAmount(form),
      bank_changed_from_default: bankChanged,
      additions: form.additions.map((row) => {
        const amount = asNumber(row.amount, 0);
        const ledger = asText(row.ledger).trim() || fallbackLedgerName;
        const attachmentId = asText(row.attachment_id).trim() || (amount > 0 ? defaultAttachmentId : "");
        return {
          ...row,
          ledger,
          ledger_name: ledger,
          ledger_expense_head: ledger,
          amount,
          attachment_id: attachmentId,
        };
      }),
      deductions: form.deductions.map((row) => {
        const ledger = asText(row.ledger).trim() || fallbackLedgerName;
        return {
          ...row,
          ledger,
          ledger_name: ledger,
          ledger_expense_head: ledger,
          amount: asNumber(row.amount, 0),
        };
      }),
      recurring: { ...form.recurring, expected_amount: asNumber(form.recurring.expected_amount, netAmount(form)) },
    };
  }

  async function saveDraft() {
    if (!companyId) return;
    setLoading((prev) => ({ ...prev, save: true }));
    try {
      const response = await api.post<DetailResponse>("/gst-portal/payments/module/requests", { request_id: form.request_id || undefined, payload: payload() }, { params: { company_id: companyId } });
      const row = response.data?.row;
      if (row) setForm(normalizeToForm(row, companyId));
      toast.success("Saved as draft.");
      await loadRows();
    } catch (error: any) {
      const detail = error?.response?.data?.detail;
      if (detail && typeof detail === "object" && Array.isArray(detail.errors)) toast.error(detail.errors.join(" | "));
      else toast.error(asText(detail, "Failed to save draft."));
    } finally {
      setLoading((prev) => ({ ...prev, save: false }));
    }
  }

  async function submitRequest() {
    if (!companyId) return;
    setLoading((prev) => ({ ...prev, submit: true }));
    try {
      let requestId = form.request_id;
      if (!requestId) {
        const draft = await api.post<DetailResponse>("/gst-portal/payments/module/requests", { payload: payload() }, { params: { company_id: companyId } });
        requestId = asText(draft.data?.row?.request_id);
      }
      if (!requestId) throw new Error("Unable to create draft before submit.");
      const response = await api.post<DetailResponse>(`/gst-portal/payments/module/requests/${encodeURIComponent(requestId)}/submit`, { payload: payload() }, { params: { company_id: companyId } });
      const row = response.data?.row;
      if (row) setForm(normalizeToForm(row, companyId));
      toast.success("Submitted for approval.");
      await loadRows();
      await loadApprovalRows();
    } catch (error: any) {
      const detail = error?.response?.data?.detail;
      if (detail && typeof detail === "object" && Array.isArray(detail.errors)) toast.error(detail.errors.join(" | "));
      else toast.error(asText(detail, "Failed to submit request."));
    } finally {
      setLoading((prev) => ({ ...prev, submit: false }));
    }
  }

  async function approvalPreview() {
    if (!companyId) return;
    setLoading((prev) => ({ ...prev, preview: true }));
    try {
      const response = await api.post<PreviewResponse>("/gst-portal/payments/module/approval-preview", { request_id: form.request_id || undefined, payload: payload() }, { params: { company_id: companyId } });
      setPreview(response.data || null);
    } catch (error: any) {
      toast.error(asText(error?.response?.data?.detail, "Failed to preview approval flow."));
    } finally {
      setLoading((prev) => ({ ...prev, preview: false }));
    }
  }

  async function refreshRequest(id: string) {
    if (!companyId) return;
    try {
      const response = await api.get<DetailResponse>(`/gst-portal/payments/module/requests/${encodeURIComponent(id)}`, { params: { company_id: companyId } });
      if (response.data?.row) setSelected(response.data.row);
      await loadRows();
      await loadApprovalRows();
      await loadClosingRows();
    } catch {
      // ignore
    }
  }

  async function fetchApprovalDetail(requestId: string) {
    if (!companyId) return;
    setLoading((prev) => ({ ...prev, detail: true }));
    try {
      const [detailRes, historyRes] = await Promise.all([
        api.get<DetailResponse>(`/gst-portal/payments/approvals/${encodeURIComponent(requestId)}`, { params: { company_id: companyId } }),
        api.get<HistoryResponse>(`/gst-portal/payments/approvals/${encodeURIComponent(requestId)}/history`, { params: { company_id: companyId } }),
      ]);
      setApprovalDetail(detailRes.data?.row || null);
      setApprovalHistory(Array.isArray(historyRes.data?.rows) ? historyRes.data!.rows! : []);
    } catch (error: any) {
      toast.error(asText(error?.response?.data?.detail, "Failed to load approval details."));
    } finally {
      setLoading((prev) => ({ ...prev, detail: false }));
    }
  }

  async function fetchClosingDetail(requestId: string) {
    if (!companyId) return;
    setLoading((prev) => ({ ...prev, detail: true }));
    try {
      const response = await api.get<DetailResponse>(`/gst-portal/payments/closing/${encodeURIComponent(requestId)}`, { params: { company_id: companyId } });
      setClosingDetail(response.data?.row || null);
    } catch (error: any) {
      toast.error(asText(error?.response?.data?.detail, "Failed to load closing details."));
    } finally {
      setLoading((prev) => ({ ...prev, detail: false }));
    }
  }

  async function uploadActionAttachmentForRequest(requestId: string, file: File, related: string): Promise<string> {
    if (!companyId) return "";
    const data = new FormData();
    data.append("file", file);
    data.append("related_field", related);
    data.append("attachment_type", "Action Proof");
    data.append("request_id", requestId);
    const response = await api.post("/gst-portal/payments/module/attachments/upload", data, {
      params: { company_id: companyId },
    });
    return asText(response.data?.attachment?.attachment_id);
  }

  async function openAttachmentPreview(row: Dict) {
    const filePath = resolveAttachmentDownloadPath(row, companyId);
    if (!filePath) {
      toast.error("Attachment preview is unavailable for this row.");
      return;
    }
    setLoading((prev) => ({ ...prev, attachmentPreview: true }));
    try {
      const response = await api.get(filePath, { responseType: "blob" });
      const blob = response.data as Blob;
      if (!(blob instanceof Blob) || blob.size <= 0) {
        throw new Error("Attachment file is empty.");
      }
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const fileName = asText(row?.file_name).trim();
      if (fileName) link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch (error: any) {
      toast.error(apiErrorMessage(error, "Failed to open attachment preview."));
    } finally {
      setLoading((prev) => ({ ...prev, attachmentPreview: false }));
    }
  }

  function openApprovalAction(action: "approve" | "reject" | "hold" | "send_back", row: Dict) {
    setApprovalActionModal({ open: true, action, row, remarks: "", confirmed: false, file: null });
  }

  async function submitApprovalAction() {
    if (!companyId || !approvalActionModal.row) return;
    const action = approvalActionModal.action;
    const requestId = asText(approvalActionModal.row.request_id);
    const remarks = approvalActionModal.remarks.trim();
    const mandatory = action === "reject" || action === "hold" || action === "send_back" || (action === "approve" && approvalActionModal.row.bank_changed_from_default && approvalActionModal.row.approval_required_for_bank_change);
    if (!approvalActionModal.confirmed) {
      toast.error("Please confirm the action.");
      return;
    }
    if (mandatory && !remarks) {
      toast.error("Remarks are mandatory for this action.");
      return;
    }
    setLoading((prev) => ({ ...prev, action: true }));
    try {
      let attachmentId = "";
      if (approvalActionModal.file) attachmentId = await uploadActionAttachmentForRequest(requestId, approvalActionModal.file, `approval_${action}`);
      const endpointMap: Record<string, string> = {
        approve: "approve",
        reject: "reject",
        hold: "hold",
        send_back: "send-back",
      };
      await api.post(
        `/gst-portal/payments/approvals/${encodeURIComponent(requestId)}/${endpointMap[action]}`,
        { remarks, metadata: { attachment_id: attachmentId } },
        { params: { company_id: companyId } },
      );
      setApprovalActionModal({ open: false, action: "approve", row: null, remarks: "", confirmed: false, file: null });
      toast.success("Approval action completed.");
      await loadApprovalRows();
      await loadClosingRows();
      if (approvalDetail && asText(approvalDetail.request_id) === requestId) await fetchApprovalDetail(requestId);
    } catch (error: any) {
      toast.error(asText(error?.response?.data?.detail, "Approval action failed."));
    } finally {
      setLoading((prev) => ({ ...prev, action: false }));
    }
  }

  function openClosingAction(action: string, row: Dict) {
    const defaults: Dict = {
      value_date: asText(row.scheduled_date) || todayIso(),
      entity_bank_account_id: "",
      vendor_bank_account_id: asText(row.bank_account_id),
      payment_mode: asText(row.payment_mode, "NEFT"),
      remarks: "",
      bank_date: todayIso(),
      utr_reference: asText(row.utr_reference),
      to_email: asText(row.vendor_email),
      bank_statement_reference: "",
      matched_amount: String(asNumber(row.net_amount, 0)),
      matched_date: todayIso(),
      deferred_date: todayIso(),
      reason: "",
    };
    setClosingActionModal({ open: true, action, row, confirmed: false, file: null, form: defaults });
  }

  async function submitClosingAction() {
    if (!companyId || !closingActionModal.row) return;
    const requestId = asText(closingActionModal.row.request_id);
    const action = closingActionModal.action;
    const formValues = closingActionModal.form || {};
    if (!closingActionModal.confirmed) {
      toast.error("Please confirm the action.");
      return;
    }
    const payload: Dict = { ...formValues };
    if (action === "schedule") {
      if (!asText(payload.value_date) || !asText(payload.payment_mode) || (!asText(payload.entity_bank_account_id) && !asText(payload.vendor_bank_account_id))) {
        toast.error("Value Date, Payment Mode, and Bank Account are mandatory.");
        return;
      }
    }
    if (action === "disburse") {
      if (!asText(payload.bank_date) || !asText(payload.utr_reference) || !asText(payload.payment_mode)) {
        toast.error("Bank Date, UTR, and Payment Mode are mandatory.");
        return;
      }
    }
    if (action === "reconcile") {
      if (!asText(payload.bank_statement_reference) || !asText(payload.matched_date) || !asText(payload.matched_amount)) {
        toast.error("Bank Statement Reference, Matched Amount, and Matched Date are mandatory.");
        return;
      }
    }
    if (action === "defer") {
      if (!asText(payload.deferred_date) || !asText(payload.reason)) {
        toast.error("Deferred Date and Reason are mandatory.");
        return;
      }
    }
    if (action === "cancel") {
      if (!asText(payload.reason)) {
        toast.error("Cancellation reason is mandatory.");
        return;
      }
    }
    setLoading((prev) => ({ ...prev, action: true }));
    try {
      if (closingActionModal.file) payload.attachment_id = await uploadActionAttachmentForRequest(requestId, closingActionModal.file, `closing_${action}`);
      if (action === "send_utr_mail") {
        await api.post(`/gst-portal/payments/closing/${encodeURIComponent(requestId)}/send-utr-mail`, { payload: { to_email: asText(payload.to_email) } }, { params: { company_id: companyId } });
      } else {
        const endpointMap: Record<string, string> = {
          schedule: "schedule",
          disburse: "disburse",
          mark_pending_reconciliation: "mark-pending-reconciliation",
          reconcile: "reconcile",
          close: "close",
          defer: "defer",
          push_next_date: "push-next-date",
          cancel: "cancel",
        };
        await api.post(`/gst-portal/payments/closing/${encodeURIComponent(requestId)}/${endpointMap[action]}`, { payload }, { params: { company_id: companyId } });
      }
      setClosingActionModal({ open: false, action: "", row: null, confirmed: false, file: null, form: {} });
      toast.success("Closing action completed.");
      await loadClosingRows();
      await loadApprovalRows();
      if (closingDetail && asText(closingDetail.request_id) === requestId) await fetchClosingDetail(requestId);
    } catch (error: any) {
      toast.error(asText(error?.response?.data?.detail, "Closing action failed."));
    } finally {
      setLoading((prev) => ({ ...prev, action: false }));
    }
  }

  async function sendBulkUtrMail() {
    if (!companyId) return;
    const requestIds = Object.keys(bulkUtrSelection).filter((id) => bulkUtrSelection[id]);
    if (!requestIds.length) {
      toast.error("Select at least one row for bulk UTR mail.");
      return;
    }
    setLoading((prev) => ({ ...prev, bulkMail: true }));
    try {
      await api.post("/gst-portal/payments/closing/send-bulk-utr-mail", { request_ids: requestIds, mode: "bulk" }, { params: { company_id: companyId } });
      toast.success("Bulk UTR mail queued.");
      await loadClosingRows();
    } catch (error: any) {
      toast.error(asText(error?.response?.data?.detail, "Bulk UTR mail failed."));
    } finally {
      setLoading((prev) => ({ ...prev, bulkMail: false }));
    }
  }

  async function saveSettings() {
    if (!companyId) return;
    setLoading((prev) => ({ ...prev, settings: true }));
    try {
      const response = await api.put("/gst-portal/payments/module/settings", { settings: settingsDraft }, { params: { company_id: companyId } });
      setBootstrap((prev) => ({ ...(prev || {}), settings: response.data?.settings || settingsDraft }));
      toast.success("Settings updated.");
    } catch (error: any) {
      toast.error(asText(error?.response?.data?.detail, "Failed to update settings."));
    } finally {
      setLoading((prev) => ({ ...prev, settings: false }));
    }
  }

  async function downloadTemplate() {
    if (!companyId) return;
    try {
      const response = await api.get("/gst-portal/payments/module/excel/template", { params: { company_id: companyId }, responseType: "blob" });
      const blob = response.data as Blob;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `payment_request_template_${companyId}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Template downloaded.");
    } catch (error: any) {
      toast.error(asText(error?.response?.data?.detail, "Failed to download template."));
    }
  }

  async function previewExcel(file: File) {
    if (!companyId) return;
    const data = new FormData();
    data.append("file", file);
    try {
      const response = await api.post<ExcelPreviewResponse>("/gst-portal/payments/module/excel/preview", data, { params: { company_id: companyId }, headers: { "Content-Type": "multipart/form-data" } });
      setExcelPreview(response.data || null);
      toast.success("Excel preview generated.");
    } catch (error: any) {
      toast.error(asText(error?.response?.data?.detail, "Excel preview failed."));
    }
  }

  async function importExcel() {
    if (!companyId || !excelPreview?.preview_id) return;
    setLoading((prev) => ({ ...prev, excelImport: true }));
    try {
      const response = await api.post("/gst-portal/payments/module/excel/import", { preview_id: excelPreview.preview_id }, { params: { company_id: companyId } });
      toast.success(`Imported ${asNumber(response.data?.created_count, 0)} draft row(s).`);
      await loadRows();
      setExcelPreview(null);
    } catch (error: any) {
      toast.error(asText(error?.response?.data?.detail, "Excel import failed."));
    } finally {
      setLoading((prev) => ({ ...prev, excelImport: false }));
    }
  }

  async function loadReports() {
    if (!companyId) return;
    setLoading((prev) => ({ ...prev, reports: true }));
    try {
      const response = await api.get("/gst-portal/payments/module/reports", { params: { company_id: companyId } });
      setReports(response.data || null);
    } catch (error: any) {
      toast.error(asText(error?.response?.data?.detail, "Failed to load reports."));
    } finally {
      setLoading((prev) => ({ ...prev, reports: false }));
    }
  }

  const addRows = useMemo(() => rows.filter((row) => {
    const status = asText(row.status).toLowerCase();
    return status === "draft" || status.includes("submitted") || status.includes("review") || status.includes("hold") || status.includes("sent back");
  }), [rows]);
  const vendorRows = useMemo(() => {
    const activeRows = vendors.filter((row) => row.is_active !== false);
    const query = vendorSearch.trim().toLowerCase();
    if (!query) return activeRows;
    return activeRows.filter((row) => {
      const gstnRows = Array.isArray(row.gstns) ? row.gstns : [];
      const bankRows = Array.isArray(row.bank_accounts) ? row.bank_accounts : [];
      const indexText = [
        asText(row.vendor_name),
        asText(row.vendor_code),
        asText(row.gstn),
        asText(row.vendor_pan),
        resolveVendorLedgerName(row, ledgerById, asText(settingsDraft.default_ledger_mapping)),
        asText(row.email),
        asText(row.vendor_status || row.status),
        ...gstnRows.map((item: Dict) => asText(item.gstn || item.gstin)),
        ...bankRows.map((item: Dict) => `${asText(item.bank_name)} ${asText(item.account_number)} ${asText(item.ifsc)}`),
      ]
        .join(" ")
        .toLowerCase();
      return indexText.includes(query);
    });
  }, [vendors, vendorSearch, ledgerById, settingsDraft.default_ledger_mapping]);
  const approvalRows = approvalData.rows;
  const closingRows = closingData.rows;
  const lifecycle = ["Draft", "Submitted", "Under Review", "Approved", "Scheduled", "Disbursed", "Pending for Reconciliation", "Reconciled", "Closed"];

  return (
    <div className="space-y-4">
      <header className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Payment Module</h1>
            <p className="text-xs text-slate-500">Workflow: Add Request to Approval to Closing, with lifecycle, validations, and reports.</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <p className="font-semibold text-slate-800">{asText(bootstrap?.company?.name, "Entity not selected")}</p>
            <p>GSTIN: {asText(bootstrap?.company?.gstin, "-")}</p>
            <p>Maker: {asText(bootstrap?.initiated_by?.full_name || bootstrap?.initiated_by?.username, "-")}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {([
            { key: "vendor-details", label: "Vendor Details" },
            { key: "add-request", label: "Add Request" },
            { key: "approval", label: "Approval" },
            { key: "closing", label: "Closing" },
          ] as Array<{ key: TabKey; label: string }>).map((item) => (
            <button key={item.key} type="button" onClick={() => setTab(item.key)} className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${tab === item.key ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-700"}`}>
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {loading.bootstrap ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-4 py-6 text-sm text-slate-600">Loading Payment Module...</div>
      ) : !companyId ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-6 text-sm text-amber-700">Select an entity first.</div>
      ) : (
        <div className="space-y-4">
          {tab === "vendor-details" && (
            <>
              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">Vendor Details</h3>
                    <p className="text-xs text-slate-500">View active vendors, GSTIN mapping, and bank details used in Payments workflow.</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={quickVendor} disabled={!canCreateOrEditVendor} className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700 disabled:opacity-60">
                      + Quick Create Vendor
                    </button>
                    <button type="button" onClick={() => void loadBootstrap()} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700">
                      Refresh Vendors
                    </button>
                  </div>
                </div>
                <div className="mt-3">
                  <input
                    value={vendorSearch}
                    onChange={(e) => setVendorSearch(e.target.value)}
                    placeholder="Search vendor name, code, GSTIN, PAN, bank..."
                    className="h-9 w-full rounded border border-slate-300 px-3 text-xs md:max-w-md"
                  />
                </div>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-sm font-semibold text-slate-900">Vendor Master Table</h3>
                {vendorRows.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">No vendor records found for the selected entity.</p>
                ) : (
                  <div className="mt-2 overflow-auto rounded border border-slate-200">
                    <table className="min-w-full text-left text-[11px]">
                      <thead className="bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-2 py-2">Vendor Name</th>
                          <th className="px-2 py-2">Vendor Code</th>
                          <th className="px-2 py-2">GSTIN / PAN</th>
                          <th className="px-2 py-2">Email</th>
                          <th className="px-2 py-2">Ledger</th>
                          <th className="px-2 py-2">Status</th>
                          <th className="px-2 py-2">GSTINs</th>
                          <th className="px-2 py-2">Bank Accounts</th>
                          <th className="px-2 py-2">Default Bank</th>
                          <th className="px-2 py-2">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {vendorRows.map((row) => {
                          const gstnRows = Array.isArray(row.gstns) ? row.gstns : [];
                          const bankRows = Array.isArray(row.bank_accounts) ? row.bank_accounts : [];
                          const defaultBank = bankRows.find((item: Dict) => Boolean(item.is_default)) || bankRows[0] || {};
                          const status = asText(row.vendor_status || row.status || (row.is_active === false ? "Inactive" : "Active"));
                          const ledgerLabel = resolveVendorLedgerName(row, ledgerById, asText(settingsDraft.default_ledger_mapping)) || "-";
                          return (
                            <tr key={`vendor-row-${asText(row.vendor_id)}-${asText(row.vendor_code)}`} className="border-t border-slate-100">
                              <td className="px-2 py-2 font-medium text-slate-800">{asText(row.vendor_name, "-")}</td>
                              <td className="px-2 py-2">{asText(row.vendor_code, "-")}</td>
                              <td className="px-2 py-2">{asText(row.gstn || row.vendor_pan, "-")}</td>
                              <td className="px-2 py-2">{asText(row.email, "-")}</td>
                              <td className="px-2 py-2">{ledgerLabel}</td>
                              <td className="px-2 py-2">
                                <span className={`rounded-full border px-2 py-0.5 ${statusClass(status)}`}>{status}</span>
                              </td>
                              <td className="px-2 py-2">{gstnRows.length ? gstnRows.map((item: Dict) => asText(item.gstn || item.gstin)).filter(Boolean).join(", ") : "-"}</td>
                              <td className="px-2 py-2">{bankRows.length || 0}</td>
                              <td className="px-2 py-2">
                                {bankRows.length ? `${asText(defaultBank.bank_name, "-")} / ${asText(defaultBank.account_number, "-")}` : "-"}
                              </td>
                              <td className="px-2 py-2">
                                <button
                                  type="button"
                                  onClick={() => void setVendorLedger(row)}
                                  disabled={!canCreateOrEditVendor}
                                  className="mr-1 rounded border border-blue-200 bg-blue-50 px-2 py-1 text-[10px] font-semibold text-blue-700 disabled:opacity-60"
                                >
                                  Set Ledger
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void deleteVendor(row)}
                                  disabled={!canDeleteVendor || deletingVendorId === asText(row.vendor_id)}
                                  title="Delete vendor row from Vendor Master table"
                                  className="rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-semibold text-rose-700 disabled:opacity-60"
                                >
                                  {deletingVendorId === asText(row.vendor_id) ? "Deleting..." : "Delete"}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          {tab === "add-request" && (
            <>
              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">Payment Requests</h3>
                    <p className="text-xs text-slate-500">Create a new request from popup form.</p>
                  </div>
                  <button type="button" onClick={() => openAddRequestModal(true)} className="rounded-lg border border-blue-700 bg-blue-700 px-3 py-2 text-xs font-semibold text-white">
                    + Add Request
                  </button>
                </div>
              </section>

              {isAddRequestModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={() => setIsAddRequestModalOpen(false)}>
                  <div className="w-full max-w-7xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">Add Request Form</h3>
                        <p className="text-xs text-slate-500">Mandatory: Payment Type, Vendor, Scheduled Date, Net Amount, Bank, Entity.</p>
                      </div>
                      <button type="button" onClick={() => setIsAddRequestModalOpen(false)} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700">Close</button>
                    </div>
                    <div className="max-h-[82vh] overflow-y-auto p-4">
                      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-sm font-semibold text-slate-900">Add Request Form</h3>
                <p className="mb-3 text-xs text-slate-500">Mandatory: Payment Type, Vendor, Scheduled Date, Net Amount, Bank, Entity.</p>
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                  <label className="text-xs text-slate-600">Scheduled Date *<input type="date" value={form.scheduled_date} onChange={(e) => setField("scheduled_date", e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" /></label>
                  <label className="text-xs text-slate-600">Entity *
                    <div className="relative mt-1">
                      <input
                        value={entitySearch}
                        onFocus={() => setEntitySuggestionsOpen(true)}
                        onClick={() => setEntitySuggestionsOpen(true)}
                        onBlur={() => window.setTimeout(() => setEntitySuggestionsOpen(false), 120)}
                        onChange={(e) => {
                          const value = e.target.value;
                          setEntitySearch(value);
                          setEntitySuggestionsOpen(true);
                          const normalized = value.trim().toLowerCase();
                          if (!normalized) {
                            setField("entity_id", 0);
                            return;
                          }
                          const exact = entityOptions.find((row) => asText(row.display_name).trim().toLowerCase() === normalized || asText(row.gstin).trim().toLowerCase() === normalized) || null;
                          if (exact) {
                            setField("entity_id", asNumber(exact.id, 0));
                            return;
                          }
                          setField("entity_id", 0);
                        }}
                        placeholder={entityOptions.length ? "Type to search entity" : "No entities found"}
                        autoComplete="off"
                        className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                      />
                      {entitySuggestionsOpen && (
                        <div className="absolute z-30 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                          {filteredEntityOptions.length ? filteredEntityOptions.map((row) => (
                            <button
                              type="button"
                              key={`entity-opt-${asText(row.id)}`}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                selectEntity(row);
                              }}
                              className="block w-full border-b border-slate-100 px-3 py-2 text-left text-xs text-slate-700 last:border-b-0 hover:bg-slate-50"
                            >
                              <span className="font-medium text-slate-800">{asText(row.display_name)}</span>
                            </button>
                          )) : (
                            <div className="px-3 py-2 text-xs text-slate-500">No matching entities</div>
                          )}
                        </div>
                      )}
                    </div>
                  </label>
                  <label className="text-xs text-slate-600">
                    Ledger
                    <select
                      value={ledgerSelectValue}
                      onChange={(e) => {
                        const next = e.target.value;
                        if (!next) {
                          setForm((prev) => ({ ...prev, ledger_id: 0, ledger_name: "" }));
                          setLedgerFilter("");
                          return;
                        }
                        if (next.startsWith("vendor-ledger::")) {
                          const label = next.replace("vendor-ledger::", "");
                          setForm((prev) => ({ ...prev, ledger_id: 0, ledger_name: label }));
                          setLedgerFilter(label);
                          return;
                        }
                        const row = ledgers.find((item) => String(item.ledger_id) === next);
                        const nextLabel = row ? asText(row.ledger_name) : asText(form.ledger_name);
                        setLedgerFilter(nextLabel);
                        setForm((prev) => ({
                          ...prev,
                          ledger_id: row ? asNumber(row.ledger_id, 0) : 0,
                          ledger_name: row ? asText(row.ledger_name) : asText(prev.ledger_name),
                        }));
                      }}
                      className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                    >
                      <option value="">{loading.bootstrap ? "Loading ledgers..." : "Select ledger"}</option>
                      {filteredLedgerSelectOptions.map((row) => (
                        <option key={`ledger-opt-${row.value}`} value={row.value}>
                          {row.label}
                        </option>
                      ))}
                      {!loading.bootstrap && ledgerSelectOptions.length > 0 && filteredLedgerSelectOptions.length === 0 ? (
                        <option value="__no_ledger_match__" disabled>No matching ledger</option>
                      ) : null}
                    </select>
                    {!loading.bootstrap && ledgerSelectOptions.length === 0 ? (
                      <p className="mt-1 text-[11px] text-slate-500">Ledger list is empty. Select vendor to auto-fill, or create vendor with ledger.</p>
                    ) : null}
                    {bootstrapError ? <p className="mt-1 text-[11px] text-rose-600">{bootstrapError}</p> : null}
                  </label>
                  <label className="text-xs text-slate-600">Payment Type *<select value={form.payment_type} onChange={(e) => setField("payment_type", e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm">{(opts.payment_types || ["Advance", "Invoice Payment", "Loan Repayment", "Salaries", "Investment", "Others / Custom Type"]).map((type: string) => <option key={type}>{type}</option>)}</select></label>
                  <label className="text-xs text-slate-600 xl:col-span-2">Vendor *<div className="mt-1 flex gap-2"><select value={form.vendor_id} onChange={(e) => selectVendor(e.target.value)} className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"><option value="">Select vendor</option>{vendors.filter((row) => row.is_active !== false).map((row) => <option key={asText(row.vendor_id)} value={asText(row.vendor_id)}>{asText(row.vendor_name)} ({asText(row.vendor_code)})</option>)}</select><button type="button" onClick={quickVendor} disabled={!canCreateOrEditVendor} className="rounded-lg border border-blue-200 bg-blue-50 px-2 text-xs font-semibold text-blue-700 disabled:opacity-60">Create</button></div></label>
                  <label className="text-xs text-slate-600">Vendor Code<input readOnly value={form.vendor_code} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm" /></label>
                  <label className="text-xs text-slate-600">GSTIN
                    <div className="relative mt-1">
                      <input
                        value={gstinSearch}
                        onFocus={() => setGstinSuggestionsOpen(true)}
                        onClick={() => setGstinSuggestionsOpen(true)}
                        onBlur={() => window.setTimeout(() => setGstinSuggestionsOpen(false), 120)}
                        onChange={(e) => {
                          const value = e.target.value.toUpperCase();
                          setGstinSearch(value);
                          setField("gstn", value.trim());
                          setGstinSuggestionsOpen(true);
                        }}
                        placeholder={gstinOptions.length ? "Type to search GSTIN" : "No GSTIN found"}
                        autoComplete="off"
                        className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                      />
                      {gstinSuggestionsOpen && (
                        <div className="absolute z-30 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                          {filteredGstinOptions.length ? filteredGstinOptions.map((row, idx) => (
                            <button
                              type="button"
                              key={`gstin-opt-${asText(row.gstin)}-${idx}`}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                selectGstin(asText(row.gstin));
                              }}
                              className="block w-full border-b border-slate-100 px-3 py-2 text-left text-xs text-slate-700 last:border-b-0 hover:bg-slate-50"
                            >
                              <span className="font-medium text-slate-800">{asText(row.gstin)}</span>
                              <span className="ml-2 text-slate-500">{asText(row.display_name)}</span>
                            </button>
                          )) : (
                            <div className="px-3 py-2 text-xs text-slate-500">No matching GSTIN</div>
                          )}
                        </div>
                      )}
                    </div>
                  </label>
                  <label className="text-xs text-slate-600">Bank Account *<select value={form.bank_account_id} onChange={(e) => setField("bank_account_id", e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"><option value="">Select</option>{banks.map((row) => <option key={asText(row.bank_account_id)} value={asText(row.bank_account_id)}>{asText(row.bank_name)} | {asText(row.account_number)} {row.is_default ? "(Default)" : ""}</option>)}</select></label>
                  <label className="text-xs text-slate-600">Payment Mode<select value={form.payment_mode} onChange={(e) => setField("payment_mode", e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm">{(opts.payment_modes || ["CSV", "IMPS", "NEFT", "RTGS", "UPI", "Manual", "Direct Payment", "Net Banking", "Others"]).map((mode: string) => <option key={mode}>{mode}</option>)}</select></label>
                  <label className="text-xs text-slate-600">Urgency<select value={form.urgency} onChange={(e) => setField("urgency", e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm">{(opts.urgency_levels || ["Normal", "High", "Critical"]).map((mode: string) => <option key={mode}>{mode}</option>)}</select></label>
                  <label className="text-xs text-slate-600 xl:col-span-2">Urgency Remarks {(form.urgency === "High" || form.urgency === "Critical") ? "*" : ""}<input value={form.urgency_remarks} onChange={(e) => setField("urgency_remarks", e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" /></label>
                  <label className="text-xs text-slate-600">Gross Amount *<input value={form.gross_amount} onChange={(e) => setField("gross_amount", e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" /></label>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">Net Amount<div className="mt-1 text-sm font-semibold text-slate-900">{inr(netAmount(form))}</div></div>
                  <label className="flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={form.is_recurring} onChange={(e) => setField("is_recurring", e.target.checked)} />Recurring payment?</label>
                  <label className="text-xs text-slate-600">Recurring Periodicity<select value={asText(form.recurring.periodicity)} onChange={(e) => setForm((prev) => ({ ...prev, recurring: { ...prev.recurring, periodicity: e.target.value } }))} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm">{(opts.periodicity || ["Weekly", "Monthly", "Quarterly", "Custom"]).map((p: string) => <option key={p}>{p}</option>)}</select></label>
                  <label className="text-xs text-slate-600">Recurring Date<input type="date" value={asText(form.recurring.recurring_date)} onChange={(e) => setForm((prev) => ({ ...prev, recurring: { ...prev.recurring, recurring_date: e.target.value } }))} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" /></label>
                </div>
                {bankChanged && <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">Bank account changed from default. Approval may become mandatory.</div>}

                <div className="mt-4 grid gap-3 xl:grid-cols-2">
                  <div className="rounded-lg border border-slate-200 p-3">
                    <p className="mb-2 text-xs font-semibold text-slate-800">Additions</p>
                    {form.additions.map((row, idx) => (
                      <div key={`add-${idx}`} className="mb-2 grid gap-2 md:grid-cols-4">
                        <input list="payment-addition-type-suggestions" value={asText(row.addition_type)} onChange={(e) => updateAdd(idx, "addition_type", e.target.value)} placeholder="Type" className="h-9 rounded border border-slate-300 px-2 text-xs" />
                        <input list="payment-ledger-suggestions" value={asText(row.ledger)} onChange={(e) => updateAdd(idx, "ledger", e.target.value)} placeholder="Ledger" className="h-9 rounded border border-slate-300 px-2 text-xs" />
                        <input value={asText(row.amount)} onChange={(e) => updateAdd(idx, "amount", e.target.value)} placeholder="Amount" className="h-9 rounded border border-slate-300 px-2 text-xs" />
                        <input value={asText(row.remarks)} onChange={(e) => updateAdd(idx, "remarks", e.target.value)} placeholder="Remarks *" className="h-9 rounded border border-slate-300 px-2 text-xs" />
                      </div>
                    ))}
                    <button type="button" onClick={() => setForm((prev) => ({ ...prev, additions: [...prev.additions, { addition_type: "", ledger: "", amount: "0", remarks: "", attachment_id: asText((prev.attachments[0] || {}).attachment_id) }] }))} className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]">+ Add Addition Row</button>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <p className="mb-2 text-xs font-semibold text-slate-800">Deductions</p>
                    {form.deductions.map((row, idx) => (
                      <div key={`ded-${idx}`} className="mb-2 grid gap-2 md:grid-cols-4">
                        <input list="payment-deduction-type-suggestions" value={asText(row.deduction_type)} onChange={(e) => updateDed(idx, "deduction_type", e.target.value)} placeholder="Type" className="h-9 rounded border border-slate-300 px-2 text-xs" />
                        <input list="payment-ledger-suggestions" value={asText(row.ledger)} onChange={(e) => updateDed(idx, "ledger", e.target.value)} placeholder="Ledger" className="h-9 rounded border border-slate-300 px-2 text-xs" />
                        <input value={asText(row.amount)} onChange={(e) => updateDed(idx, "amount", e.target.value)} placeholder="Amount" className="h-9 rounded border border-slate-300 px-2 text-xs" />
                        <input value={asText(row.remarks)} onChange={(e) => updateDed(idx, "remarks", e.target.value)} placeholder="Remarks *" className="h-9 rounded border border-slate-300 px-2 text-xs" />
                      </div>
                    ))}
                    <button type="button" onClick={() => setForm((prev) => ({ ...prev, deductions: [...prev.deductions, { deduction_type: "", ledger: "", amount: "0", remarks: "" }] }))} className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]">+ Add Deduction Row</button>
                  </div>
                </div>

                <div className="mt-4 grid gap-3 xl:grid-cols-2">
                  <div className="rounded-lg border border-slate-200 p-3">
                    <p className="mb-2 text-xs font-semibold text-slate-800">Payment-Type Details</p>
                    {form.payment_type === "Advance" && (
                      <div className="space-y-2 text-xs">
                        <input value={asText(form.payment_type_details.advance_entries?.[0]?.documentary_reference_no)} onChange={(e) => setForm((prev) => ({ ...prev, payment_type_details: { ...prev.payment_type_details, advance_entries: [{ ...(prev.payment_type_details.advance_entries?.[0] || {}), documentary_reference_no: e.target.value }] } }))} placeholder="Documentary Reference No." className="h-9 w-full rounded border border-slate-300 px-2" />
                        <input type="date" value={asText(form.payment_type_details.advance_entries?.[0]?.reference_date)} onChange={(e) => setForm((prev) => ({ ...prev, payment_type_details: { ...prev.payment_type_details, advance_entries: [{ ...(prev.payment_type_details.advance_entries?.[0] || {}), reference_date: e.target.value }] } }))} className="h-9 w-full rounded border border-slate-300 px-2" />
                        <input value={asText(form.payment_type_details.approval_copy_attachment_id)} onChange={(e) => setForm((prev) => ({ ...prev, payment_type_details: { ...prev.payment_type_details, approval_copy_attachment_id: e.target.value } }))} placeholder="Approval Copy Attachment ID *" className="h-9 w-full rounded border border-slate-300 px-2" />
                      </div>
                    )}
                    {form.payment_type === "Invoice Payment" && (
                      <div className="space-y-2 text-xs">
                        <input value={asText(form.payment_type_details.invoice_entries?.[0]?.invoice_no)} onChange={(e) => setForm((prev) => ({ ...prev, payment_type_details: { ...prev.payment_type_details, invoice_entries: [{ ...(prev.payment_type_details.invoice_entries?.[0] || {}), invoice_no: e.target.value }] } }))} placeholder="Invoice No." className="h-9 w-full rounded border border-slate-300 px-2" />
                        <input type="date" value={asText(form.payment_type_details.invoice_entries?.[0]?.invoice_date)} onChange={(e) => setForm((prev) => ({ ...prev, payment_type_details: { ...prev.payment_type_details, invoice_entries: [{ ...(prev.payment_type_details.invoice_entries?.[0] || {}), invoice_date: e.target.value }] } }))} className="h-9 w-full rounded border border-slate-300 px-2" />
                        <input value={asText(form.payment_type_details.invoice_entries?.[0]?.invoice_amount)} onChange={(e) => setForm((prev) => ({ ...prev, payment_type_details: { ...prev.payment_type_details, invoice_entries: [{ ...(prev.payment_type_details.invoice_entries?.[0] || {}), invoice_amount: e.target.value }] } }))} placeholder="Invoice Amount" className="h-9 w-full rounded border border-slate-300 px-2" />
                      </div>
                    )}
                    {form.payment_type === "Salaries" && (
                      <div className="space-y-2 text-xs">
                        <input list="payment-employee-name-suggestions" value={asText(form.payment_type_details.salary_entries?.[0]?.employee_name)} onChange={(e) => setForm((prev) => ({ ...prev, payment_type_details: { ...prev.payment_type_details, salary_entries: [{ ...(prev.payment_type_details.salary_entries?.[0] || {}), employee_name: e.target.value }] } }))} placeholder="Employee Name" className="h-9 w-full rounded border border-slate-300 px-2" />
                        <input list="payment-employee-code-suggestions" value={asText(form.payment_type_details.salary_entries?.[0]?.employee_code)} onChange={(e) => setForm((prev) => ({ ...prev, payment_type_details: { ...prev.payment_type_details, salary_entries: [{ ...(prev.payment_type_details.salary_entries?.[0] || {}), employee_code: e.target.value }] } }))} placeholder="Employee Code" className="h-9 w-full rounded border border-slate-300 px-2" />
                      </div>
                    )}
                    {(form.payment_type === "Loan Repayment" || form.payment_type === "Salaries" || form.payment_type === "Investment" || form.payment_type === "Others / Custom Type") && (
                      form.payment_type !== "Salaries" ? <textarea value={JSON.stringify(form.payment_type_details, null, 2)} onChange={(e) => { try { setForm((prev) => ({ ...prev, payment_type_details: JSON.parse(e.target.value) })); } catch {} }} className="h-40 w-full rounded border border-slate-300 px-2 py-2 text-xs" /> : null
                    )}
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <p className="mb-2 text-xs font-semibold text-slate-800">Attachments + Approval Preview</p>
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <input
                        key={attachmentInputKey}
                        ref={attachmentFileInputRef}
                        type="file"
                        className="text-xs"
                        onChange={(e) => setPendingAttachmentFile(e.target.files?.[0] || null)}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!pendingAttachmentFile) {
                            attachmentFileInputRef.current?.click();
                            toast.info("Choose a file, then click Upload.");
                            return;
                          }
                          void uploadAttachment(pendingAttachmentFile);
                        }}
                        disabled={loading.attachmentUpload || !companyId}
                        className="rounded border border-blue-700 bg-blue-700 px-2 py-1 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:border-slate-300 disabled:bg-slate-200 disabled:text-slate-600"
                      >
                        {loading.attachmentUpload ? "Uploading..." : "Upload"}
                      </button>
                      <span className="text-[11px] text-slate-500">
                        {pendingAttachmentFile ? pendingAttachmentFile.name : "No file selected"}
                      </span>
                    </div>
                    <div className="mb-2 overflow-auto rounded border border-slate-200">
                      <table className="min-w-full text-left text-[11px]">
                        <thead className="bg-slate-50 text-slate-500"><tr><th className="px-2 py-1">Attachment ID</th><th className="px-2 py-1">File</th><th className="px-2 py-1">Link</th></tr></thead>
                        <tbody>
                          {form.attachments.length === 0 ? <tr><td colSpan={3} className="px-2 py-2 text-slate-400">No attachments</td></tr> : form.attachments.map((row, idx) => (
                            <tr key={`att-${idx}`} className="border-t border-slate-100">
                              <td className="px-2 py-1">{asText(row.attachment_id)}</td>
                              <td className="px-2 py-1">{asText(row.file_name)}</td>
                              <td className="px-2 py-1">{resolveAttachmentDownloadPath(row, companyId) ? <button type="button" onClick={() => void openAttachmentPreview(row)} disabled={loading.attachmentPreview} className="text-blue-700 underline disabled:cursor-not-allowed disabled:text-slate-400">Preview</button> : "-"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={approvalPreview} disabled={loading.preview} className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700">{loading.preview ? "Computing..." : "Refresh Approval Flow"}</button>
                      <button type="button" onClick={saveDraft} disabled={!caps.maker || loading.save} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700">{loading.save ? "Saving..." : "Save Draft"}</button>
                      <button type="button" onClick={submitRequest} disabled={!caps.maker || loading.submit} className="rounded border border-blue-700 bg-blue-700 px-2 py-1 text-xs font-semibold text-white">{loading.submit ? "Submitting..." : "Submit for Approval"}</button>
                      <button type="button" onClick={() => { if (companyId) setForm(emptyForm(companyId)); setSelected(null); setPreview(null); }} className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-700">Reset</button>
                    </div>
                    {preview && (
                      <div className="mt-2 rounded border border-slate-200 bg-slate-50 p-2 text-xs">
                        <p>Approval required: <span className="font-semibold">{preview.approval?.approval_required ? "Yes" : "No"}</span></p>
                        <p>Reason: {asText(preview.approval?.reason, "-")}</p>
                        <p>Errors: {(preview.errors || []).join(" | ") || "-"}</p>
                        <p>Warnings: {(preview.warnings || []).join(" | ") || "-"}</p>
                      </div>
                    )}
                  </div>
                </div>
                <datalist id="payment-addition-type-suggestions">
                  {additionTypes.map((label) => <option key={`add-type-${label}`} value={label} />)}
                </datalist>
                <datalist id="payment-deduction-type-suggestions">
                  {deductionTypes.map((label) => <option key={`ded-type-${label}`} value={label} />)}
                </datalist>
                <datalist id="payment-ledger-suggestions">
                  {ledgerSuggestionNames.map((label) => <option key={`ledger-${label}`} value={label} />)}
                </datalist>
                <datalist id="payment-employee-name-suggestions">
                  {employeeNames.map((label) => <option key={`emp-name-${label}`} value={label} />)}
                </datalist>
                <datalist id="payment-employee-code-suggestions">
                  {employeeCodes.map((label) => <option key={`emp-code-${label}`} value={label} />)}
                </datalist>
                      </section>
                    </div>
                  </div>
                </div>
              )}

              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-sm font-semibold text-slate-900">Excel Upload</h3>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={downloadTemplate} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700">Download Template</button>
                  <label className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700">Preview Excel<input type="file" accept=".xlsx,.xls" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (file) void previewExcel(file); e.currentTarget.value = ""; }} /></label>
                  {excelPreview?.preview_id && <button type="button" onClick={importExcel} disabled={loading.excelImport} className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700">{loading.excelImport ? "Importing..." : "Import Valid Rows as Draft"}</button>}
                </div>
                {excelPreview && (
                  <div className="mt-2 text-xs text-slate-700">
                    <p>Preview ID: <span className="font-semibold">{excelPreview.preview_id}</span></p>
                    <p>Total: {asText(excelPreview.total_rows)} | Valid: {asText(excelPreview.valid_rows)} | Invalid: {asText(excelPreview.invalid_rows)}</p>
                    <div className="mt-2 overflow-auto rounded border border-slate-200">
                      <table className="min-w-full text-left text-[11px]">
                        <thead className="bg-slate-50 text-slate-500"><tr><th className="px-2 py-1">Row</th><th className="px-2 py-1">Status</th><th className="px-2 py-1">Errors</th></tr></thead>
                        <tbody>{(excelPreview.rows || []).map((row, idx) => <tr key={`${row.row_number}-${idx}`} className="border-t border-slate-100"><td className="px-2 py-1">{asText(row.row_number)}</td><td className="px-2 py-1">{asText(row.status)}</td><td className="px-2 py-1 text-rose-700">{Array.isArray(row.errors) ? row.errors.join(" | ") : "-"}</td></tr>)}</tbody>
                      </table>
                    </div>
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-sm font-semibold text-slate-900">Settings</h3>
                <div className="mt-2 grid gap-3 md:grid-cols-2 xl:grid-cols-4 text-xs">
                  <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(settingsDraft.allow_backdated_entry)} onChange={(e) => setSettingsDraft((prev) => ({ ...prev, allow_backdated_entry: e.target.checked }))} />Allow backdated entry</label>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(settingsDraft.bank_account_change_approval_required)} onChange={(e) => setSettingsDraft((prev) => ({ ...prev, bank_account_change_approval_required: e.target.checked }))} />Bank change approval required</label>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(settingsDraft.maker_checker_enabled)} onChange={(e) => setSettingsDraft((prev) => ({ ...prev, maker_checker_enabled: e.target.checked }))} />Maker-checker enabled</label>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(settingsDraft.payment_carry_forward_enabled)} onChange={(e) => setSettingsDraft((prev) => ({ ...prev, payment_carry_forward_enabled: e.target.checked }))} />Carry-forward enabled</label>
                </div>
                <div className="mt-3">
                  <button type="button" disabled={!caps.admin || loading.settings} onClick={saveSettings} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700">{loading.settings ? "Saving..." : "Save Settings"}</button>
                  {!caps.admin && <p className="mt-1 text-xs text-amber-700">Only Admin can update settings.</p>}
                </div>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-sm font-semibold text-slate-900">Draft / Submitted Requests</h3>
                {loading.rows ? <p className="mt-2 text-xs text-slate-500">Loading...</p> : addRows.length === 0 ? <p className="mt-2 text-xs text-slate-500">No requests.</p> : (
                  <div className="mt-2 overflow-auto rounded border border-slate-200">
                    <table className="min-w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500"><tr><th className="px-2 py-2">Request ID</th><th className="px-2 py-2">Vendor</th><th className="px-2 py-2">Type</th><th className="px-2 py-2">Net</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">Action</th></tr></thead>
                      <tbody>{addRows.map((row) => <tr key={asText(row.request_id)} className="border-t border-slate-100"><td className="px-2 py-2 font-medium">{asText(row.request_id)}</td><td className="px-2 py-2">{asText(row.vendor_name)}</td><td className="px-2 py-2">{asText(row.payment_type)}</td><td className="px-2 py-2">{inr(row.net_amount)}</td><td className="px-2 py-2"><span className={`rounded-full border px-2 py-0.5 text-[11px] ${statusClass(asText(row.display_status || row.status))}`}>{asText(row.display_status || row.status)}</span></td><td className="px-2 py-2"><button type="button" onClick={() => { if (!companyId) return; setSelected(row); setForm(normalizeToForm(row, companyId)); setPreview(null); setIsAddRequestModalOpen(true); }} className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]">Open</button></td></tr>)}</tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          {tab === "approval" && (
            <>
              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-sm font-semibold text-slate-900">Approval Dashboard</h3>
                <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-5 text-xs">
                  <div className="rounded border border-blue-200 bg-blue-50 p-3">Total Pending Approvals<div className="mt-1 text-base font-semibold text-blue-900">{asNumber(approvalData.summary.total_pending_approvals, 0)}</div></div>
                  <div className="rounded border border-rose-200 bg-rose-50 p-3">High / Critical<div className="mt-1 text-base font-semibold text-rose-900">{asNumber(approvalData.summary.high_critical_urgency_requests, 0)}</div></div>
                  <div className="rounded border border-amber-200 bg-amber-50 p-3">Bank Changed<div className="mt-1 text-base font-semibold text-amber-900">{asNumber(approvalData.summary.bank_changed_requests, 0)}</div></div>
                  <div className="rounded border border-indigo-200 bg-indigo-50 p-3">Planned Awaiting Approval<div className="mt-1 text-base font-semibold text-indigo-900">{asNumber(approvalData.summary.planned_payments_awaiting_approval, 0)}</div></div>
                  <div className="rounded border border-violet-200 bg-violet-50 p-3">Sent Back / On Hold<div className="mt-1 text-base font-semibold text-violet-900">{asNumber(approvalData.summary.sent_back_or_on_hold_requests, 0)}</div></div>
                </div>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-sm font-semibold text-slate-900">Filters</h3>
                <div className="mt-3 grid gap-2 md:grid-cols-3 xl:grid-cols-6 text-xs">
                  <select value={asText(approvalFilters.entity)} onChange={(e) => setApprovalFilters((prev) => ({ ...prev, entity: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Entity</option>{entityOptions.map((row) => <option key={`af-entity-${asText(row.id)}`} value={asText(row.display_name)}>{asText(row.display_name)}</option>)}</select>
                  <select value={asText(approvalFilters.vendor)} onChange={(e) => setApprovalFilters((prev) => ({ ...prev, vendor: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Vendor</option>{vendors.map((row) => <option key={`af-vendor-${asText(row.vendor_id)}`} value={asText(row.vendor_name)}>{asText(row.vendor_name)}</option>)}</select>
                  <select value={asText(approvalFilters.payment_type)} onChange={(e) => setApprovalFilters((prev) => ({ ...prev, payment_type: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Payment Type</option>{(opts.payment_types || []).map((type: string) => <option key={`af-pt-${type}`} value={type}>{type}</option>)}</select>
                  <select value={asText(approvalFilters.ledger)} onChange={(e) => setApprovalFilters((prev) => ({ ...prev, ledger: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Ledger</option>{ledgers.map((row) => <option key={`af-led-${asText(row.ledger_id)}`} value={asText(row.ledger_name)}>{asText(row.ledger_name)}</option>)}</select>
                  <select value={asText(approvalFilters.urgency)} onChange={(e) => setApprovalFilters((prev) => ({ ...prev, urgency: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Urgency</option>{(opts.urgency_levels || []).map((level: string) => <option key={`af-urg-${level}`} value={level}>{level}</option>)}</select>
                  <select value={asText(approvalFilters.status)} onChange={(e) => setApprovalFilters((prev) => ({ ...prev, status: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Status</option><option>Submitted</option><option>Under Review</option><option>On Hold</option><option>Sent Back for Changes</option></select>
                  <input type="date" value={asText(approvalFilters.date_from)} onChange={(e) => setApprovalFilters((prev) => ({ ...prev, date_from: e.target.value }))} className="h-9 rounded border border-slate-300 px-2" />
                  <input type="date" value={asText(approvalFilters.date_to)} onChange={(e) => setApprovalFilters((prev) => ({ ...prev, date_to: e.target.value }))} className="h-9 rounded border border-slate-300 px-2" />
                  <input value={asText(approvalFilters.amount_min)} onChange={(e) => setApprovalFilters((prev) => ({ ...prev, amount_min: e.target.value }))} placeholder="Amount Min" className="h-9 rounded border border-slate-300 px-2" />
                  <input value={asText(approvalFilters.amount_max)} onChange={(e) => setApprovalFilters((prev) => ({ ...prev, amount_max: e.target.value }))} placeholder="Amount Max" className="h-9 rounded border border-slate-300 px-2" />
                  <select value={asText(approvalFilters.bank_changed)} onChange={(e) => setApprovalFilters((prev) => ({ ...prev, bank_changed: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Bank Changed</option><option value="true">Yes</option><option value="false">No</option></select>
                  <select value={asText(approvalFilters.recurring)} onChange={(e) => setApprovalFilters((prev) => ({ ...prev, recurring: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Recurring</option><option value="true">Yes</option><option value="false">No</option></select>
                  <select value={asText(approvalFilters.planned)} onChange={(e) => setApprovalFilters((prev) => ({ ...prev, planned: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Planned</option><option value="true">Yes</option><option value="false">No</option></select>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(approvalFilters.assigned_to_me)} onChange={(e) => setApprovalFilters((prev) => ({ ...prev, assigned_to_me: e.target.checked }))} />Assigned To Me</label>
                  <button type="button" onClick={() => void loadApprovalRows()} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700">Refresh</button>
                </div>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-sm font-semibold text-slate-900">Approval Queue</h3>
                {loading.approvals ? <p className="mt-2 text-xs text-slate-500">Loading approvals...</p> : approvalRows.length === 0 ? <p className="mt-2 text-xs text-slate-500">No payment requests are pending for approval.</p> : (
                  <div className="mt-2 overflow-auto rounded border border-slate-200">
                    <table className="min-w-full text-left text-[11px]">
                      <thead className="bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-2 py-2">Request ID</th>
                          <th className="px-2 py-2">Entity</th>
                          <th className="px-2 py-2">Vendor</th>
                          <th className="px-2 py-2">Vendor Code</th>
                          <th className="px-2 py-2">GSTIN</th>
                          <th className="px-2 py-2">Ledger</th>
                          <th className="px-2 py-2">Payment Type</th>
                          <th className="px-2 py-2">Gross</th>
                          <th className="px-2 py-2">Additions</th>
                          <th className="px-2 py-2">Deductions</th>
                          <th className="px-2 py-2">Net</th>
                          <th className="px-2 py-2">Scheduled Date</th>
                          <th className="px-2 py-2">Payment Mode</th>
                          <th className="px-2 py-2">Urgency</th>
                          <th className="px-2 py-2">Maker</th>
                          <th className="px-2 py-2">Level</th>
                          <th className="px-2 py-2">Assigned</th>
                          <th className="px-2 py-2">Status</th>
                          <th className="px-2 py-2">Bank Changed?</th>
                          <th className="px-2 py-2">Recurring?</th>
                          <th className="px-2 py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {approvalRows.map((row) => (
                          <tr key={asText(row.request_id)} className="border-t border-slate-100">
                            <td className="px-2 py-2 font-medium">{asText(row.request_id)}</td>
                            <td className="px-2 py-2">{asText(row.entity_name)}</td>
                            <td className="px-2 py-2">{asText(row.vendor_name)}</td>
                            <td className="px-2 py-2">{asText(row.vendor_code)}</td>
                            <td className="px-2 py-2">{asText(row.gstn, "-")}</td>
                            <td className="px-2 py-2">{asText(row.ledger_name)}</td>
                            <td className="px-2 py-2">{asText(row.payment_type)}</td>
                            <td className="px-2 py-2">{inr(row.gross_amount)}</td>
                            <td className="px-2 py-2">{inr(row.additions_total)}</td>
                            <td className="px-2 py-2">{inr(row.deductions_total)}</td>
                            <td className="px-2 py-2">{inr(row.net_amount)}</td>
                            <td className="px-2 py-2">{asText(row.scheduled_date)}</td>
                            <td className="px-2 py-2">{asText(row.payment_mode)}</td>
                            <td className="px-2 py-2">{asText(row.urgency)}</td>
                            <td className="px-2 py-2">{asText(row.created_by_name || row.created_by_username)}</td>
                            <td className="px-2 py-2">{asText(row.current_approval_level)}/{asText(row.approval_level_total)}</td>
                            <td className="px-2 py-2">{asText((row.approval_flow_rows || []).find((step: Dict) => asNumber(step.sequence, 0) === asNumber(row.current_approval_level, 0))?.title, "-")}</td>
                            <td className="px-2 py-2"><span className={`rounded-full border px-2 py-0.5 text-[11px] ${statusClass(asText(row.display_status || row.status))}`}>{asText(row.display_status || row.status)}</span></td>
                            <td className="px-2 py-2">{row.bank_changed_from_default ? "Yes" : "No"}</td>
                            <td className="px-2 py-2">{row.is_recurring ? "Yes" : "No"}</td>
                            <td className="px-2 py-2">
                              <div className="flex flex-wrap gap-1">
                                <button type="button" onClick={() => void fetchApprovalDetail(asText(row.request_id))} className="rounded border border-slate-300 bg-white px-2 py-1">View</button>
                                <button type="button" disabled={!caps.checker && !caps.approver && !caps.admin} onClick={() => openApprovalAction("approve", row)} className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-emerald-700 disabled:opacity-50">Approve</button>
                                <button type="button" disabled={!caps.checker && !caps.approver && !caps.admin} onClick={() => openApprovalAction("reject", row)} className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-rose-700 disabled:opacity-50">Reject</button>
                                <button type="button" disabled={!caps.checker && !caps.approver && !caps.admin} onClick={() => openApprovalAction("hold", row)} className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-amber-700 disabled:opacity-50">Hold</button>
                                <button type="button" disabled={!caps.checker && !caps.approver && !caps.admin} onClick={() => openApprovalAction("send_back", row)} className="rounded border border-violet-300 bg-violet-50 px-2 py-1 text-violet-700 disabled:opacity-50">Send Back</button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          {tab === "closing" && (
            <>
              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-sm font-semibold text-slate-900">Closing Dashboard</h3>
                <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4 text-xs">
                  <div className="rounded border border-blue-200 bg-blue-50 p-3">Approved<div className="mt-1 text-base font-semibold text-blue-900">{asNumber(closingData.summary.approved_payments, 0)}</div></div>
                  <div className="rounded border border-indigo-200 bg-indigo-50 p-3">Scheduled<div className="mt-1 text-base font-semibold text-indigo-900">{asNumber(closingData.summary.scheduled_payments, 0)}</div></div>
                  <div className="rounded border border-emerald-200 bg-emerald-50 p-3">Disbursed<div className="mt-1 text-base font-semibold text-emerald-900">{asNumber(closingData.summary.disbursed_payments, 0)}</div></div>
                  <div className="rounded border border-amber-200 bg-amber-50 p-3">Pending Reconciliation<div className="mt-1 text-base font-semibold text-amber-900">{asNumber(closingData.summary.pending_reconciliation, 0)}</div></div>
                  <div className="rounded border border-teal-200 bg-teal-50 p-3">Reconciled<div className="mt-1 text-base font-semibold text-teal-900">{asNumber(closingData.summary.reconciled, 0)}</div></div>
                  <div className="rounded border border-slate-200 bg-slate-50 p-3">Closed<div className="mt-1 text-base font-semibold text-slate-900">{asNumber(closingData.summary.closed, 0)}</div></div>
                  <div className="rounded border border-violet-200 bg-violet-50 p-3">Deferred<div className="mt-1 text-base font-semibold text-violet-900">{asNumber(closingData.summary.deferred, 0)}</div></div>
                  <div className="rounded border border-rose-200 bg-rose-50 p-3">Cancelled<div className="mt-1 text-base font-semibold text-rose-900">{asNumber(closingData.summary.cancelled, 0)}</div></div>
                </div>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
                  <div className="grid flex-1 gap-2 md:grid-cols-3 xl:grid-cols-6 text-xs">
                    <select value={asText(closingFilters.entity)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, entity: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Entity</option>{entityOptions.map((row) => <option key={`cf-entity-${asText(row.id)}`} value={asText(row.display_name)}>{asText(row.display_name)}</option>)}</select>
                    <select value={asText(closingFilters.vendor)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, vendor: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Vendor</option>{vendors.map((row) => <option key={`cf-v-${asText(row.vendor_id)}`} value={asText(row.vendor_name)}>{asText(row.vendor_name)}</option>)}</select>
                    <select value={asText(closingFilters.payment_type)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, payment_type: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Payment Type</option>{(opts.payment_types || []).map((type: string) => <option key={`cf-pt-${type}`} value={type}>{type}</option>)}</select>
                    <select value={asText(closingFilters.ledger)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, ledger: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Ledger</option>{ledgers.map((row) => <option key={`cf-led-${asText(row.ledger_id)}`} value={asText(row.ledger_name)}>{asText(row.ledger_name)}</option>)}</select>
                    <select value={asText(closingFilters.payment_mode)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, payment_mode: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Payment Mode</option>{(opts.payment_modes || []).map((mode: string) => <option key={`cf-pm-${mode}`} value={mode}>{mode}</option>)}</select>
                    <select value={asText(closingFilters.status)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, status: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Status</option><option>Approved</option><option>Scheduled</option><option>Disbursed</option><option>Pending for Reconciliation</option><option>Reconciled</option><option>Closed</option><option>Deferred</option><option>Cancelled</option></select>
                    <input type="date" value={asText(closingFilters.date_from)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, date_from: e.target.value }))} className="h-9 rounded border border-slate-300 px-2" />
                    <input type="date" value={asText(closingFilters.date_to)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, date_to: e.target.value }))} className="h-9 rounded border border-slate-300 px-2" />
                    <input type="date" value={asText(closingFilters.bank_date_from)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, bank_date_from: e.target.value }))} className="h-9 rounded border border-slate-300 px-2" />
                    <input type="date" value={asText(closingFilters.bank_date_to)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, bank_date_to: e.target.value }))} className="h-9 rounded border border-slate-300 px-2" />
                    <input value={asText(closingFilters.amount_min)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, amount_min: e.target.value }))} placeholder="Amount Min" className="h-9 rounded border border-slate-300 px-2" />
                    <input value={asText(closingFilters.amount_max)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, amount_max: e.target.value }))} placeholder="Amount Max" className="h-9 rounded border border-slate-300 px-2" />
                    <select value={asText(closingFilters.utr_available)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, utr_available: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">UTR</option><option value="true">Available</option><option value="false">Missing</option></select>
                    <select value={asText(closingFilters.recurring)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, recurring: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Recurring</option><option value="true">Yes</option><option value="false">No</option></select>
                    <select value={asText(closingFilters.planned)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, planned: e.target.value }))} className="h-9 rounded border border-slate-300 px-2"><option value="">Planned</option><option value="true">Yes</option><option value="false">No</option></select>
                    <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(closingFilters.deferred_only)} onChange={(e) => setClosingFilters((prev) => ({ ...prev, deferred_only: e.target.checked }))} />Deferred Only</label>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => void loadClosingRows()} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700">Refresh</button>
                    <button type="button" onClick={sendBulkUtrMail} disabled={loading.bulkMail} className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700">{loading.bulkMail ? "Sending..." : "Send Bulk UTR Mail"}</button>
                  </div>
                </div>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-sm font-semibold text-slate-900">Closing Payment Queue</h3>
                {loading.closing ? <p className="mt-2 text-xs text-slate-500">Loading closing queue...</p> : closingRows.length === 0 ? <p className="mt-2 text-xs text-slate-500">No approved payments are pending for closing.</p> : (
                  <div className="mt-2 overflow-auto rounded border border-slate-200">
                    <table className="min-w-full text-left text-[11px]">
                      <thead className="bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-2 py-2"></th>
                          <th className="px-2 py-2">Request ID</th>
                          <th className="px-2 py-2">Entity</th>
                          <th className="px-2 py-2">Vendor</th>
                          <th className="px-2 py-2">Vendor Code</th>
                          <th className="px-2 py-2">GSTIN</th>
                          <th className="px-2 py-2">Ledger</th>
                          <th className="px-2 py-2">Payment Type</th>
                          <th className="px-2 py-2">Net Amount</th>
                          <th className="px-2 py-2">Scheduled Date</th>
                          <th className="px-2 py-2">Value Date</th>
                          <th className="px-2 py-2">Payment Mode</th>
                          <th className="px-2 py-2">Bank Account</th>
                          <th className="px-2 py-2">Bank Date</th>
                          <th className="px-2 py-2">UTR</th>
                          <th className="px-2 py-2">Status</th>
                          <th className="px-2 py-2">Recurring?</th>
                          <th className="px-2 py-2">Deferred Date</th>
                          <th className="px-2 py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {closingRows.map((row) => {
                          const rowStatus = asText(row.status);
                          return (
                            <tr key={asText(row.request_id)} className="border-t border-slate-100">
                              <td className="px-2 py-2"><input type="checkbox" checked={Boolean(bulkUtrSelection[asText(row.request_id)])} onChange={(e) => setBulkUtrSelection((prev) => ({ ...prev, [asText(row.request_id)]: e.target.checked }))} /></td>
                              <td className="px-2 py-2 font-medium">{asText(row.request_id)}</td>
                              <td className="px-2 py-2">{asText(row.entity_name)}</td>
                              <td className="px-2 py-2">{asText(row.vendor_name)}</td>
                              <td className="px-2 py-2">{asText(row.vendor_code)}</td>
                              <td className="px-2 py-2">{asText(row.gstn, "-")}</td>
                              <td className="px-2 py-2">{asText(row.ledger_name)}</td>
                              <td className="px-2 py-2">{asText(row.payment_type)}</td>
                              <td className="px-2 py-2">{inr(row.net_amount)}</td>
                              <td className="px-2 py-2">{asText(row.scheduled_date)}</td>
                              <td className="px-2 py-2">{asText(row.value_date, "-")}</td>
                              <td className="px-2 py-2">{asText(row.payment_mode)}</td>
                              <td className="px-2 py-2">{asText(row.bank_name)} / {asText(row.bank_account_number)}</td>
                              <td className="px-2 py-2">{asText(row.bank_date, "-")}</td>
                              <td className="px-2 py-2">{asText(row.utr_reference, "-")}</td>
                              <td className="px-2 py-2"><span className={`rounded-full border px-2 py-0.5 text-[11px] ${statusClass(rowStatus)}`}>{rowStatus}</span></td>
                              <td className="px-2 py-2">{row.is_recurring ? "Yes" : "No"}</td>
                              <td className="px-2 py-2">{asText(row.deferred_date, "-")}</td>
                              <td className="px-2 py-2">
                                <div className="flex flex-wrap gap-1">
                                  <button type="button" onClick={() => void fetchClosingDetail(asText(row.request_id))} className="rounded border border-slate-300 bg-white px-2 py-1">View</button>
                                  {rowStatus === "Approved" && <>
                                    <button type="button" disabled={!caps.finance_disburser && !caps.admin} onClick={() => openClosingAction("schedule", row)} className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-blue-700 disabled:opacity-50">Schedule</button>
                                    <button type="button" disabled={!caps.finance_disburser && !caps.admin} onClick={() => openClosingAction("defer", row)} className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-amber-700 disabled:opacity-50">Defer</button>
                                    <button type="button" disabled={!caps.finance_disburser && !caps.admin} onClick={() => openClosingAction("cancel", row)} className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-rose-700 disabled:opacity-50">Cancel</button>
                                  </>}
                                  {rowStatus === "Scheduled" && <>
                                    <button type="button" disabled={!caps.finance_disburser && !caps.admin} onClick={() => openClosingAction("disburse", row)} className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-emerald-700 disabled:opacity-50">Disburse</button>
                                    <button type="button" disabled={!caps.finance_disburser && !caps.admin} onClick={() => openClosingAction("push_next_date", row)} className="rounded border border-violet-300 bg-violet-50 px-2 py-1 text-violet-700 disabled:opacity-50">Push Next Date</button>
                                    <button type="button" disabled={!caps.finance_disburser && !caps.admin} onClick={() => openClosingAction("defer", row)} className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-amber-700 disabled:opacity-50">Defer</button>
                                    <button type="button" disabled={!caps.finance_disburser && !caps.admin} onClick={() => openClosingAction("cancel", row)} className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-rose-700 disabled:opacity-50">Cancel</button>
                                  </>}
                                  {rowStatus === "Disbursed" && <>
                                    <button type="button" disabled={!caps.finance_disburser && !caps.admin} onClick={() => openClosingAction("send_utr_mail", row)} className="rounded border border-teal-300 bg-teal-50 px-2 py-1 text-teal-700 disabled:opacity-50">Send UTR Mail</button>
                                    <button type="button" disabled={!caps.finance_disburser && !caps.admin} onClick={() => openClosingAction("mark_pending_reconciliation", row)} className="rounded border border-indigo-300 bg-indigo-50 px-2 py-1 text-indigo-700 disabled:opacity-50">Mark Pending Recon</button>
                                    <button type="button" disabled={!caps.finance_disburser && !caps.admin} onClick={() => openClosingAction("reconcile", row)} className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-blue-700 disabled:opacity-50">Reconcile</button>
                                  </>}
                                  {rowStatus === "Pending for Reconciliation" && <button type="button" disabled={!caps.finance_disburser && !caps.admin} onClick={() => openClosingAction("reconcile", row)} className="rounded border border-indigo-300 bg-indigo-50 px-2 py-1 text-indigo-700 disabled:opacity-50">Reconcile</button>}
                                  {rowStatus === "Reconciled" && <button type="button" disabled={!caps.finance_disburser && !caps.admin} onClick={() => openClosingAction("close", row)} className="rounded border border-slate-300 bg-slate-50 px-2 py-1 text-slate-700 disabled:opacity-50">Close</button>}
                                  {rowStatus === "Deferred" && <>
                                    <button type="button" disabled={!caps.finance_disburser && !caps.admin} onClick={() => openClosingAction("schedule", row)} className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-blue-700 disabled:opacity-50">Reschedule</button>
                                    <button type="button" disabled={!caps.finance_disburser && !caps.admin} onClick={() => openClosingAction("cancel", row)} className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-rose-700 disabled:opacity-50">Cancel</button>
                                  </>}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          {approvalDetail && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={() => setApprovalDetail(null)}>
              <div className="w-full max-w-6xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                  <h3 className="text-sm font-semibold text-slate-900">Approval Details: {asText(approvalDetail.request_id)}</h3>
                  <button type="button" onClick={() => setApprovalDetail(null)} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs">Close</button>
                </div>
                <div className="max-h-[82vh] space-y-3 overflow-y-auto p-4 text-xs text-slate-700">
                  <section className="rounded border border-slate-200 p-3">
                    <p><span className="font-semibold">Status:</span> {asText(approvalDetail.status)}</p>
                    <p><span className="font-semibold">Entity:</span> {asText(approvalDetail.entity_name)}</p>
                    <p><span className="font-semibold">Maker:</span> {asText(approvalDetail.created_by_name || approvalDetail.created_by_username)}</p>
                    <p><span className="font-semibold">Created At:</span> {asText(approvalDetail.created_at)}</p>
                    <p><span className="font-semibold">Scheduled Date:</span> {asText(approvalDetail.scheduled_date)}</p>
                    <p><span className="font-semibold">Planned:</span> {approvalDetail.is_planned_payment ? "Yes" : "No"}</p>
                    <div className="mt-2 flex flex-wrap gap-1">{lifecycle.map((step) => <span key={`lf-ap-${step}`} className={`rounded border px-2 py-0.5 ${step === asText(approvalDetail.status) ? "border-blue-500 bg-blue-50 text-blue-700" : "border-slate-200 bg-slate-50 text-slate-600"}`}>{step}</span>)}</div>
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p><span className="font-semibold">Vendor:</span> {asText(approvalDetail.vendor_name)} ({asText(approvalDetail.vendor_code)})</p>
                    <p><span className="font-semibold">GSTIN:</span> {asText(approvalDetail.gstn, "-")}</p>
                    <p><span className="font-semibold">PAN:</span> {asText(approvalDetail.vendor_pan, "-")}</p>
                    <p><span className="font-semibold">Email:</span> {asText(approvalDetail.vendor_email, "-")}</p>
                    <p><span className="font-semibold">Status:</span> {asText(approvalDetail.vendor_status, "-")}</p>
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p><span className="font-semibold">Selected Bank:</span> {asText(approvalDetail.bank_name)} / {asText(approvalDetail.bank_account_number)}</p>
                    <p><span className="font-semibold">Default Bank Account:</span> {asText(approvalDetail.default_bank_account_id, "-")}</p>
                    <p><span className="font-semibold">Payment Mode:</span> {asText(approvalDetail.payment_mode)}</p>
                    {approvalDetail.bank_changed_from_default && <p className="font-semibold text-amber-700">Bank account changed from default</p>}
                    {approvalDetail.approval_required_for_bank_change && <p className="font-semibold text-amber-700">Bank change approval included in this approval flow</p>}
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p className="mb-1 font-semibold">Amount Breakup</p>
                    <p>Gross: {inr(approvalDetail.gross_amount)} | Additions: {inr(approvalDetail.additions_total)} | Deductions: {inr(approvalDetail.deductions_total)} | Net: {inr(approvalDetail.net_amount)}</p>
                    <div className="mt-2 overflow-auto rounded border border-slate-200">
                      <table className="min-w-full text-left text-[11px]"><thead className="bg-slate-50"><tr><th className="px-2 py-1">Addition Type</th><th className="px-2 py-1">Ledger</th><th className="px-2 py-1">Amount</th><th className="px-2 py-1">Remarks</th></tr></thead><tbody>{(approvalDetail.additions || []).map((item: Dict, idx: number) => <tr key={`ap-add-${idx}`} className="border-t border-slate-100"><td className="px-2 py-1">{asText(item.addition_type)}</td><td className="px-2 py-1">{asText(item.ledger)}</td><td className="px-2 py-1">{inr(item.amount)}</td><td className="px-2 py-1">{asText(item.remarks)}</td></tr>)}</tbody></table>
                    </div>
                    <div className="mt-2 overflow-auto rounded border border-slate-200">
                      <table className="min-w-full text-left text-[11px]"><thead className="bg-slate-50"><tr><th className="px-2 py-1">Deduction Type</th><th className="px-2 py-1">Ledger</th><th className="px-2 py-1">Amount</th><th className="px-2 py-1">Remarks</th></tr></thead><tbody>{(approvalDetail.deductions || []).map((item: Dict, idx: number) => <tr key={`ap-ded-${idx}`} className="border-t border-slate-100"><td className="px-2 py-1">{asText(item.deduction_type)}</td><td className="px-2 py-1">{asText(item.ledger)}</td><td className="px-2 py-1">{inr(item.amount)}</td><td className="px-2 py-1">{asText(item.remarks)}</td></tr>)}</tbody></table>
                    </div>
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p className="font-semibold">Payment Type Details</p>
                    <pre className="mt-1 overflow-auto rounded bg-slate-50 p-2 text-[11px]">{JSON.stringify(approvalDetail.payment_type_details || {}, null, 2)}</pre>
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p className="font-semibold">Recurring Payment</p>
                    {approvalDetail.is_recurring ? <pre className="mt-1 overflow-auto rounded bg-slate-50 p-2 text-[11px]">{JSON.stringify(approvalDetail.recurring || {}, null, 2)}</pre> : <p className="mt-1">Not a recurring payment</p>}
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p className="font-semibold">Attachments</p>
                    <div className="mt-1 overflow-auto rounded border border-slate-200">
                      <table className="min-w-full text-left text-[11px]"><thead className="bg-slate-50"><tr><th className="px-2 py-1">Attachment Type</th><th className="px-2 py-1">File</th><th className="px-2 py-1">Uploaded By</th><th className="px-2 py-1">Uploaded At</th><th className="px-2 py-1">Link</th></tr></thead><tbody>{(approvalDetail.attachments || []).map((att: Dict, idx: number) => <tr key={`ap-att-${idx}`} className="border-t border-slate-100"><td className="px-2 py-1">{asText(att.attachment_type, "General")}</td><td className="px-2 py-1">{asText(att.file_name)}</td><td className="px-2 py-1">{asText(att.uploaded_by_name || att.uploaded_by_username)}</td><td className="px-2 py-1">{asText(att.uploaded_at)}</td><td className="px-2 py-1">{resolveAttachmentDownloadPath(att, companyId) ? <button type="button" onClick={() => void openAttachmentPreview(att)} disabled={loading.attachmentPreview} className="text-blue-700 underline disabled:cursor-not-allowed disabled:text-slate-400">Preview</button> : "-"}</td></tr>)}</tbody></table>
                    </div>
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p className="font-semibold">Approval Flow</p>
                    <p>Approval Required: {approvalDetail.approval_required ? "Yes" : "No"}</p>
                    <p>Rule Applied: {asText(approvalDetail.approval_rule_applied)}</p>
                    <p>Reason: {asText(approvalDetail.approval_reason)}</p>
                    <div className="mt-2 space-y-2">{(approvalDetail.approval_flow_rows || []).map((step: Dict, idx: number) => <div key={`ap-flow-${idx}`} className="rounded border border-slate-200 p-2"><p className="font-semibold">Level {asText(step.sequence)}: {asText(step.title)}</p><p>Assigned: {asText(step.assigned_to, asText(step.role))}</p><p>Status: {asText(step.status)}</p><p>Remarks: {asText(step.remarks, "-")}</p><p>Action Date: {asText(step.updated_at, "-")}</p></div>)}</div>
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p className="font-semibold">Approval History</p>
                    <div className="mt-1 space-y-1">{approvalHistory.map((item, idx) => <div key={`aph-${idx}`} className="rounded border border-slate-200 bg-slate-50 px-2 py-1">{asText(item.created_at)} | {asText(item.action)} | {asText(item.status_from)} → {asText(item.status_to)} | {asText(item.actor_username)} | {asText(item.remarks, "-")}</div>)}</div>
                  </section>
                </div>
              </div>
            </div>
          )}

          {closingDetail && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={() => setClosingDetail(null)}>
              <div className="w-full max-w-6xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                  <h3 className="text-sm font-semibold text-slate-900">Closing Details: {asText(closingDetail.request_id)}</h3>
                  <button type="button" onClick={() => setClosingDetail(null)} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs">Close</button>
                </div>
                <div className="max-h-[82vh] space-y-3 overflow-y-auto p-4 text-xs text-slate-700">
                  <section className="rounded border border-slate-200 p-3">
                    <p><span className="font-semibold">Entity:</span> {asText(closingDetail.entity_name)}</p>
                    <p><span className="font-semibold">Vendor:</span> {asText(closingDetail.vendor_name)}</p>
                    <p><span className="font-semibold">Payment Type:</span> {asText(closingDetail.payment_type)}</p>
                    <p><span className="font-semibold">Ledger:</span> {asText(closingDetail.ledger_name)}</p>
                    <p><span className="font-semibold">Net Amount:</span> {inr(closingDetail.net_amount)}</p>
                    <p><span className="font-semibold">Payment Mode:</span> {asText(closingDetail.payment_mode)}</p>
                    <p><span className="font-semibold">Current Status:</span> {asText(closingDetail.status)}</p>
                    <div className="mt-2 flex flex-wrap gap-1">{lifecycle.map((step) => <span key={`lf-cl-${step}`} className={`rounded border px-2 py-0.5 ${step === asText(closingDetail.status) ? "border-blue-500 bg-blue-50 text-blue-700" : "border-slate-200 bg-slate-50 text-slate-600"}`}>{step}</span>)}</div>
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p className="font-semibold">Approval Summary</p>
                    <div className="mt-1 space-y-1">{(closingDetail.approval_history || []).map((item: Dict, idx: number) => <div key={`cl-ah-${idx}`} className="rounded border border-slate-200 bg-slate-50 px-2 py-1">{asText(item.created_at)} | {asText(item.action)} | {asText(item.actor_username)} | {asText(item.remarks, "-")}</div>)}</div>
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p className="font-semibold">Scheduling Details</p>
                    <p>Scheduled Date: {asText(closingDetail.scheduled_date)}</p>
                    <p>Value Date: {asText(closingDetail.value_date, "-")}</p>
                    <p>Vendor Bank: {asText(closingDetail.bank_name)} / {asText(closingDetail.bank_account_number)}</p>
                    <div className="mt-1 space-y-1">{(closingDetail.closing_details || []).filter((item: Dict) => asText(item.action) === "schedule").map((item: Dict, idx: number) => <div key={`cl-sch-${idx}`} className="rounded border border-slate-200 bg-slate-50 px-2 py-1">{asText(item.created_at)} | {asText(item.actor)} | {asText(item.remarks, "-")}</div>)}</div>
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p className="font-semibold">Disbursement Details</p>
                    <p>Bank Date: {asText(closingDetail.bank_date, "-")}</p>
                    <p>UTR: {asText(closingDetail.utr_reference, "-")}</p>
                    <div className="mt-1 space-y-1">{(closingDetail.disbursement_details || []).map((item: Dict, idx: number) => <div key={`cl-dsb-${idx}`} className="rounded border border-slate-200 bg-slate-50 px-2 py-1">{asText(item.created_at)} | {asText(item.actor)} | {asText(item.utr_reference)} | {asText(item.remarks, "-")}</div>)}</div>
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p className="font-semibold">Vendor UTR Email</p>
                    <p>Vendor Email: {asText(closingDetail.vendor_email, "-")}</p>
                    <p>Last Email Sent Date: {asText(closingDetail.last_utr_mail_sent_at, "-")}</p>
                    <p>Sent By: {asText(closingDetail.last_utr_mail_sent_by, "-")}</p>
                    <div className="mt-1 space-y-1">{(closingDetail.utr_mail_logs || []).map((item: Dict, idx: number) => <div key={`cl-mail-${idx}`} className="rounded border border-slate-200 bg-slate-50 px-2 py-1">{asText(item.sent_at)} | {asText(item.vendor_email)} | {asText(item.mail_status)} | {asText(item.sent_by_username)}</div>)}</div>
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p className="font-semibold">Reconciliation Details</p>
                    <div className="mt-1 space-y-1">{(closingDetail.reconciliation_details || []).map((item: Dict, idx: number) => <div key={`cl-rec-${idx}`} className="rounded border border-slate-200 bg-slate-50 px-2 py-1">{asText(item.created_at)} | Ref: {asText(item.bank_statement_reference)} | Matched: {inr(item.matched_amount)} | Diff: {inr(item.difference_amount)} | {asText(item.remarks, "-")}</div>)}</div>
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p className="font-semibold">Cancellation / Deferred</p>
                    <p>Cancellation Reason: {asText(closingDetail.cancellation_reason, "-")}</p>
                    <p>Cancelled By: {asText(closingDetail.cancelled_by, "-")} at {asText(closingDetail.cancelled_at, "-")}</p>
                    <p>Deferred Date: {asText(closingDetail.deferred_date, "-")}</p>
                    <p>Deferred Reason: {asText(closingDetail.defer_reason, "-")}</p>
                  </section>
                  <section className="rounded border border-slate-200 p-3">
                    <p className="font-semibold">Audit Trail</p>
                    <div className="mt-1 space-y-1">{(closingDetail.audit_trail || []).map((item: Dict, idx: number) => <div key={`cl-aud-${idx}`} className="rounded border border-slate-200 bg-slate-50 px-2 py-1">{asText(item.created_at)} | {asText(item.event_type)} | {asText(item.status_from)} → {asText(item.status_to)} | {asText(item.actor_username)}</div>)}</div>
                  </section>
                </div>
              </div>
            </div>
          )}

          {approvalActionModal.open && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={() => setApprovalActionModal({ open: false, action: "approve", row: null, remarks: "", confirmed: false, file: null })}>
              <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-4 shadow-xl" onMouseDown={(e) => e.stopPropagation()}>
                <h3 className="text-sm font-semibold text-slate-900">Approval Action: {approvalActionModal.action.replace("_", " ").toUpperCase()}</h3>
                <p className="mt-1 text-xs text-slate-600">Request ID: {asText(approvalActionModal.row?.request_id)}</p>
                <textarea value={approvalActionModal.remarks} onChange={(e) => setApprovalActionModal((prev) => ({ ...prev, remarks: e.target.value }))} placeholder="Remarks" className="mt-3 h-24 w-full rounded border border-slate-300 px-2 py-2 text-xs" />
                <input type="file" className="mt-2 text-xs" onChange={(e) => setApprovalActionModal((prev) => ({ ...prev, file: e.target.files?.[0] || null }))} />
                <label className="mt-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={approvalActionModal.confirmed} onChange={(e) => setApprovalActionModal((prev) => ({ ...prev, confirmed: e.target.checked }))} />I confirm this action</label>
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={submitApprovalAction} disabled={loading.action} className="rounded border border-blue-700 bg-blue-700 px-3 py-1 text-xs font-semibold text-white">{loading.action ? "Processing..." : "Submit Action"}</button>
                  <button type="button" onClick={() => setApprovalActionModal({ open: false, action: "approve", row: null, remarks: "", confirmed: false, file: null })} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">Cancel</button>
                </div>
              </div>
            </div>
          )}

          {closingActionModal.open && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={() => setClosingActionModal({ open: false, action: "", row: null, confirmed: false, file: null, form: {} })}>
              <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-4 shadow-xl" onMouseDown={(e) => e.stopPropagation()}>
                <h3 className="text-sm font-semibold text-slate-900">Closing Action: {closingActionModal.action.replace(/_/g, " ").toUpperCase()}</h3>
                <p className="mt-1 text-xs text-slate-600">Request ID: {asText(closingActionModal.row?.request_id)}</p>
                <div className="mt-3 grid gap-2 md:grid-cols-2 text-xs">
                  {(closingActionModal.action === "schedule" || closingActionModal.action === "defer") && <input type="date" value={asText(closingActionModal.action === "schedule" ? closingActionModal.form.value_date : closingActionModal.form.deferred_date)} onChange={(e) => setClosingActionModal((prev) => ({ ...prev, form: { ...prev.form, ...(prev.action === "schedule" ? { value_date: e.target.value } : { deferred_date: e.target.value }) } }))} className="h-9 rounded border border-slate-300 px-2" />}
                  {closingActionModal.action === "schedule" && <>
                    <input value={asText(closingActionModal.form.entity_bank_account_id)} onChange={(e) => setClosingActionModal((prev) => ({ ...prev, form: { ...prev.form, entity_bank_account_id: e.target.value } }))} placeholder="Entity Bank Account" className="h-9 rounded border border-slate-300 px-2" />
                    <input value={asText(closingActionModal.form.vendor_bank_account_id)} onChange={(e) => setClosingActionModal((prev) => ({ ...prev, form: { ...prev.form, vendor_bank_account_id: e.target.value } }))} placeholder="Vendor Bank Account" className="h-9 rounded border border-slate-300 px-2" />
                    <input value={asText(closingActionModal.form.payment_mode)} onChange={(e) => setClosingActionModal((prev) => ({ ...prev, form: { ...prev.form, payment_mode: e.target.value } }))} placeholder="Payment Mode" className="h-9 rounded border border-slate-300 px-2" />
                  </>}
                  {closingActionModal.action === "disburse" && <>
                    <input type="date" value={asText(closingActionModal.form.bank_date)} onChange={(e) => setClosingActionModal((prev) => ({ ...prev, form: { ...prev.form, bank_date: e.target.value } }))} className="h-9 rounded border border-slate-300 px-2" />
                    <input value={asText(closingActionModal.form.utr_reference)} onChange={(e) => setClosingActionModal((prev) => ({ ...prev, form: { ...prev.form, utr_reference: e.target.value } }))} placeholder="UTR / Reference No." className="h-9 rounded border border-slate-300 px-2" />
                    <input value={asText(closingActionModal.form.payment_mode)} onChange={(e) => setClosingActionModal((prev) => ({ ...prev, form: { ...prev.form, payment_mode: e.target.value } }))} placeholder="Payment Mode" className="h-9 rounded border border-slate-300 px-2" />
                  </>}
                  {closingActionModal.action === "reconcile" && <>
                    <input value={asText(closingActionModal.form.bank_statement_reference)} onChange={(e) => setClosingActionModal((prev) => ({ ...prev, form: { ...prev.form, bank_statement_reference: e.target.value } }))} placeholder="Bank Statement Reference" className="h-9 rounded border border-slate-300 px-2" />
                    <input value={asText(closingActionModal.form.matched_amount)} onChange={(e) => setClosingActionModal((prev) => ({ ...prev, form: { ...prev.form, matched_amount: e.target.value } }))} placeholder="Matched Amount" className="h-9 rounded border border-slate-300 px-2" />
                    <input type="date" value={asText(closingActionModal.form.matched_date)} onChange={(e) => setClosingActionModal((prev) => ({ ...prev, form: { ...prev.form, matched_date: e.target.value } }))} className="h-9 rounded border border-slate-300 px-2" />
                  </>}
                  {closingActionModal.action === "send_utr_mail" && <input value={asText(closingActionModal.form.to_email)} onChange={(e) => setClosingActionModal((prev) => ({ ...prev, form: { ...prev.form, to_email: e.target.value } }))} placeholder="Vendor Email (optional override)" className="h-9 rounded border border-slate-300 px-2" />}
                  {(closingActionModal.action === "defer" || closingActionModal.action === "cancel") && <input value={asText(closingActionModal.form.reason)} onChange={(e) => setClosingActionModal((prev) => ({ ...prev, form: { ...prev.form, reason: e.target.value } }))} placeholder="Reason" className="h-9 rounded border border-slate-300 px-2" />}
                  <input value={asText(closingActionModal.form.remarks)} onChange={(e) => setClosingActionModal((prev) => ({ ...prev, form: { ...prev.form, remarks: e.target.value } }))} placeholder="Remarks" className="h-9 rounded border border-slate-300 px-2 md:col-span-2" />
                </div>
                <input type="file" className="mt-2 text-xs" onChange={(e) => setClosingActionModal((prev) => ({ ...prev, file: e.target.files?.[0] || null }))} />
                <label className="mt-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={closingActionModal.confirmed} onChange={(e) => setClosingActionModal((prev) => ({ ...prev, confirmed: e.target.checked }))} />I confirm this action</label>
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={submitClosingAction} disabled={loading.action} className="rounded border border-blue-700 bg-blue-700 px-3 py-1 text-xs font-semibold text-white">{loading.action ? "Processing..." : "Submit Action"}</button>
                  <button type="button" onClick={() => setClosingActionModal({ open: false, action: "", row: null, confirmed: false, file: null, form: {} })} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">Cancel</button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
