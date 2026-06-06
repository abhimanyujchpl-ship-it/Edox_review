import { useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import api from "../../../../platform/frontend/src/lib/api";
import { tdsFilingApi } from "../filing/api";
import type { EntityRecord, FilingSetup } from "../filing/types";
import { downloadBlob, safeFileName } from "../filing/utils";
import { tdsApi } from "../lib/api";

type FinancialYearRow = {
  id: number;
  fy_year: string;
  is_active: boolean;
};

type ActionKey = "save" | "load" | "erase";
type FilingSection = "dashboard" | "form";
type FilingTypeOption = "Original" | "Revised";
type FormTypeOption = "24Q" | "26Q" | "27Q" | "27EQ";
type QuarterOption = "Q1" | "Q2" | "Q3" | "Q4";
type Form26QSection = "deductor" | "deductee" | "challan" | "deductions";
type DataSectionKey = Exclude<Form26QSection, "deductor">;
type FieldType = "text" | "number" | "date" | "select";

type InlineMessage = {
  type: "success" | "error" | "info";
  text: string;
} | null;

type ColumnDef = {
  key: string;
  label: string;
  type?: FieldType;
  options?: string[];
};

type SectionConfig = {
  key: DataSectionKey;
  label: string;
  entityName: "vendors" | "challans" | "deductee_transactions";
  columns: ColumnDef[];
  toPayload: (row: Record<string, unknown>) => Record<string, unknown>;
};

const STORAGE_KEYS = {
  financialYear: "tds_filing_selected_fy_tax_year",
  formType: "tds_filing_selected_form_type",
  quarter: "tds_filing_selected_quarter",
  filingType: "tds_filing_selected_return_type",
  filingId: "tds_filing_selected_filing_id",
} as const;

const DEFAULT_FORMS: FormTypeOption[] = ["24Q", "26Q", "27Q", "27EQ"];
const DEFAULT_QUARTERS: QuarterOption[] = ["Q1", "Q2", "Q3", "Q4"];
const ACTION_LABELS: Record<ActionKey, string> = {
  save: "Save",
  load: "Load",
  erase: "Erase",
};

const FY_FORM_OPTIONS: Record<string, FormTypeOption[]> = {
  "2025-26": ["24Q", "26Q", "27Q", "27EQ"],
};
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TAN_REGEX = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const DEDUCTOR_TYPE_OPTIONS = [
  "Artificial Juridical Person",
  "Association of Person (AOP)",
  "Association of Person (Trust)",
  "Autonomous body (Central Govt.)",
  "Autonomous body (State Govt.)",
  "Body of Individuals",
  "Branch / Division of Company",
  "Central Government",
  "Company",
  "Firm",
  "Individual/HUF",
  "Local Authority (Central Govt.)",
  "Local Authority (State Govt.)",
  "State Government",
];

const FORM_26Q_SECTIONS: Array<{ key: Form26QSection; label: string }> = [
  { key: "deductor", label: "Deductor" },
  { key: "deductee", label: "Deductee" },
  { key: "challan", label: "Challan" },
  { key: "deductions", label: "Deductions" },
];

const DEDUCTOR_LEFT_FIELDS: ColumnDef[] = [
  { key: "tan", label: "TAN" },
  { key: "pan", label: "PAN" },
  { key: "gstin", label: "GSTIN" },
  { key: "deductor_name", label: "Name" },
  { key: "name_as_per_department_records", label: "Name as per department records" },
  { key: "door_no", label: "Door No" },
  { key: "building", label: "Building" },
  { key: "road", label: "Road" },
  { key: "area", label: "Area" },
  { key: "city", label: "City" },
  { key: "state", label: "State" },
  { key: "pincode", label: "Pincode" },
  { key: "address_change", label: "Address Change", type: "select", options: ["No", "Yes"] },
  { key: "std_code", label: "STD Code" },
  { key: "telephone", label: "Telephone" },
  { key: "email", label: "E-Mail" },
  { key: "branch_division", label: "Branch/Division" },
];

const DEDUCTOR_RIGHT_FIELDS: ColumnDef[] = [
  { key: "deductor_type", label: "Deductor's Type", type: "select", options: DEDUCTOR_TYPE_OPTIONS },
  { key: "financial_year", label: "Financial Year" },
  { key: "responsible_person_name", label: "Name" },
  { key: "responsible_person_designation", label: "Designation" },
  { key: "responsible_person_door_no", label: "Door No" },
  { key: "responsible_person_building", label: "Building" },
  { key: "responsible_person_road", label: "Road" },
  { key: "responsible_person_area", label: "Area" },
  { key: "responsible_person_city", label: "City" },
  { key: "responsible_person_state", label: "State" },
  { key: "responsible_person_pincode", label: "Pincode" },
  { key: "responsible_person_address_change", label: "Address Change", type: "select", options: ["No", "Yes"] },
  { key: "responsible_person_std_code", label: "STD Code" },
  { key: "responsible_person_telephone", label: "Telephone" },
  { key: "responsible_person_email", label: "E-Mail" },
  { key: "responsible_person_pan", label: "PAN" },
  { key: "responsible_person_father_name", label: "Father's Name" },
  { key: "responsible_person_mobile", label: "Mobile No." },
  { key: "responsible_person_gender", label: "Gender", type: "select", options: ["Male", "Female", "Other"] },
];

const DEDUCTEE_COLUMNS: ColumnDef[] = [
  { key: "vendor_code", label: "ID No." },
  { key: "vendor_name", label: "Name" },
  { key: "pan", label: "PAN" },
  { key: "type_of_deductee", label: "Type of Deductee", type: "select", options: ["Company", "Non Company"] },
  { key: "pan_validation", label: "PAN Validation" },
  { key: "pan_holder_name", label: "PAN Holder Name" },
];

const CHALLAN_COLUMNS: ColumnDef[] = [
  { key: "id_no", label: "ID No." },
  { key: "challan_date", label: "Date of Challan", type: "date" },
  { key: "section_code", label: "Section" },
  { key: "tax_amount", label: "Deposited - Tax", type: "number" },
  { key: "interest", label: "Interest", type: "number" },
  { key: "late_fee", label: "Fee", type: "number" },
  { key: "other_amount", label: "Other Amount", type: "number" },
  { key: "total_amount", label: "Total Amount Deposited", type: "number" },
  { key: "challan_serial_number", label: "Challan / DDO Serial No." },
  { key: "bsr_code", label: "Bank Branch Code" },
  { key: "challan_verification_result", label: "Challan verification result" },
  { key: "interest_allocated_for_quarter", label: "Interest allocated for the quarter", type: "number" },
  { key: "others_allocated_for_quarter", label: "Others allocated for the quarter", type: "number" },
];

const DEDUCTION_COLUMNS: ColumnDef[] = [
  { key: "voucher_number", label: "ID No." },
  { key: "deductee_name", label: "Name" },
  { key: "pan", label: "PAN" },
  { key: "amount_paid_or_credited", label: "Amount Paid / Credited", type: "number" },
  { key: "payment_date", label: "Paid / Credited Date", type: "date" },
  { key: "cash_withdrawal_exceeding_limit", label: "Cash withdrawal exceeding limit" },
  { key: "deduction_date", label: "Deduction Date", type: "date" },
  { key: "deducted_and_deposited_tax", label: "Deducted and deposited - Tax", type: "number" },
  { key: "sc_amount", label: "SC", type: "number" },
  { key: "health_education_cess", label: "Health & Education Cess", type: "number" },
  { key: "tax_deposited", label: "Tax Deposited", type: "number" },
  { key: "tds_rate", label: "Deduction Rate", type: "number" },
  { key: "reason_for_lower_higher_deduction", label: "Reason for Lower/Higher Deduction" },
  { key: "lower_deduction_certificate", label: "Certificate number u/s 197" },
  { key: "section_code", label: "Section" },
  { key: "deduction_194n_type", label: "194N Deduction Type" },
  { key: "shortfall_excess", label: "Shortfall/Excess (-)", type: "number" },
];

const SECTION_CONFIGS: Record<DataSectionKey, SectionConfig> = {
  deductee: {
    key: "deductee",
    label: "Deductee",
    entityName: "vendors",
    columns: DEDUCTEE_COLUMNS,
    toPayload: (row) => {
      const vendorCode = normalizeText(row.vendor_code);
      const pan = normalizeText(row.pan).toUpperCase();
      const manualPanValidation = normalizeText(row.pan_validation);
      return {
        id_no: vendorCode,
        vendor_code: vendorCode,
        vendor_name: normalizeText(row.vendor_name),
        pan,
        type_of_deductee: normalizeText(row.type_of_deductee),
        pan_validation: manualPanValidation || (PAN_REGEX.test(pan) ? "Valid" : "Invalid"),
        pan_holder_name: normalizeText(row.pan_holder_name),
        residential_status: "Resident",
        section_applicability: "194C",
        address: "",
        email: "",
        mobile: "",
        lower_deduction_certificate_details: "",
      };
    },
  },
  challan: {
    key: "challan",
    label: "Challan",
    entityName: "challans",
    columns: CHALLAN_COLUMNS,
    toPayload: (row) => {
      const challanDate = normalizeText(row.challan_date);
      const tax = toNumber(row.tax_amount);
      const interest = toNumber(row.interest);
      const fee = toNumber(row.late_fee);
      const other = toNumber(row.other_amount);
      const totalFromRow = toNumber(row.total_amount);
      const total = totalFromRow > 0 ? totalFromRow : round2(tax + interest + fee + other);
      return {
        id_no: normalizeText(row.id_no),
        section_code: normalizeText(row.section_code),
        bsr_code: normalizeText(row.bsr_code),
        challan_serial_number: normalizeText(row.challan_serial_number),
        challan_date: challanDate,
        deposit_date: challanDate,
        tax_amount: tax,
        interest,
        late_fee: fee,
        other_amount: other,
        total_amount: total,
        challan_verification_result: normalizeText(row.challan_verification_result),
        interest_allocated_for_quarter: toNumber(row.interest_allocated_for_quarter),
        others_allocated_for_quarter: toNumber(row.others_allocated_for_quarter),
        minor_head: normalizeText(row.section_code),
        available_balance: total,
      };
    },
  },
  deductions: {
    key: "deductions",
    label: "Deductions",
    entityName: "deductee_transactions",
    columns: DEDUCTION_COLUMNS,
    toPayload: (row) => {
      const voucherNo = normalizeText(row.voucher_number);
      const amount = toNumber(row.amount_paid_or_credited);
      const rate = toNumber(row.tds_rate);
      const manualTax = toNumber(row.deducted_and_deposited_tax);
      const derivedTax = rate > 0 ? round2((amount * rate) / 100) : 0;
      const taxAmount = manualTax > 0 ? manualTax : derivedTax;
      const paymentDate = normalizeText(row.payment_date);
      const deductionDate = normalizeText(row.deduction_date);
      return {
        id_no: voucherNo,
        voucher_number: voucherNo,
        deductee_name: normalizeText(row.deductee_name),
        pan: normalizeText(row.pan).toUpperCase(),
        transaction_date: paymentDate || deductionDate,
        payment_date: paymentDate,
        deduction_date: deductionDate,
        vendor_code: voucherNo,
        section_code: normalizeText(row.section_code),
        nature_of_payment: normalizeText(row.section_code),
        amount_paid_or_credited: amount,
        cash_withdrawal_exceeding_limit: normalizeText(row.cash_withdrawal_exceeding_limit),
        deducted_and_deposited_tax: manualTax,
        sc_amount: toNumber(row.sc_amount),
        health_education_cess: toNumber(row.health_education_cess),
        tax_deposited: toNumber(row.tax_deposited),
        tds_rate: rate,
        tds_amount: taxAmount,
        reason_for_lower_higher_deduction: normalizeText(row.reason_for_lower_higher_deduction),
        lower_deduction_certificate: normalizeText(row.lower_deduction_certificate),
        deduction_194n_type: normalizeText(row.deduction_194n_type),
        shortfall_excess: toNumber(row.shortfall_excess),
        is_206aa_applicable: "No",
        is_206ab_applicable: "No",
      };
    },
  },
};

const EMPTY_ROWS_BY_SECTION: Record<DataSectionKey, EntityRecord[]> = {
  deductee: [],
  challan: [],
  deductions: [],
};

const EMPTY_LOADING_BY_SECTION: Record<DataSectionKey, boolean> = {
  deductee: false,
  challan: false,
  deductions: false,
};

const EMPTY_MESSAGE_BY_SECTION: Record<DataSectionKey, InlineMessage> = {
  deductee: null,
  challan: null,
  deductions: null,
};

function normalizeText(value: unknown): string {
  return String(value ?? "").trim();
}

function toNumber(value: unknown): number {
  const text = String(value ?? "").replace(/,/g, "").trim();
  if (!text) return 0;
  const n = Number(text);
  return Number.isFinite(n) ? n : 0;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function createEmptyRow(columns: ColumnDef[]): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const column of columns) {
    next[column.key] = column.type === "select" ? (column.options?.[0] || "") : "";
  }
  return next;
}

function readStorage(key: string, fallback = ""): string {
  if (typeof window === "undefined") return fallback;
  return String(window.localStorage.getItem(key) || fallback).trim();
}

function writeStorage(key: string, value: string): void {
  if (typeof window === "undefined") return;
  const normalized = String(value || "").trim();
  if (normalized) {
    window.localStorage.setItem(key, normalized);
    return;
  }
  window.localStorage.removeItem(key);
}

function normalizeFinancialYear(value: unknown): string {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const withoutPrefix = raw.replace(/^FY\s*/i, "").trim();
  const match = withoutPrefix.match(/(\d{4})\s*[-/]\s*(\d{2,4})/);
  if (!match) return withoutPrefix;
  const start = match[1];
  const end = match[2].slice(-2).padStart(2, "0");
  return `${start}-${end}`;
}

function pickFirst(payload: Record<string, unknown>, keys: string[], fallback = ""): string {
  for (const key of keys) {
    const value = payload?.[key];
    if (value === undefined || value === null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return fallback;
}

function selectedEntityIdFromStorage(): number | undefined {
  if (typeof window === "undefined") return undefined;
  const value = Number(window.localStorage.getItem("selected_company_id") || "0");
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function normalizeDeducteeType(payload: Record<string, unknown>): "Company" | "Non Company" {
  const explicit = pickFirst(payload, ["type_of_deductee", "deductee_type", "person_status", "person_type"], "").toLowerCase();
  if (explicit.includes("company") && !explicit.includes("non")) return "Company";
  const category = pickFirst(payload, ["deductee_category", "constitution", "status"], "").toLowerCase();
  if (category.includes("company") && !category.includes("non")) return "Company";
  return "Non Company";
}

function normalizeDeductorType(value: string): string {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const direct = DEDUCTOR_TYPE_OPTIONS.find((item) => item.toLowerCase() === raw.toLowerCase());
  if (direct) return direct;
  const lower = raw.toLowerCase();
  if (lower === "aop" || lower === "association of person") return "Association of Person (AOP)";
  if (lower === "trust") return "Association of Person (Trust)";
  if (lower === "individual" || lower === "huf" || lower === "non company" || lower === "non-company") return "Individual/HUF";
  if (lower === "body of individual") return "Body of Individuals";
  if (lower === "government" || lower === "central govt" || lower === "central government") return "Central Government";
  if (lower === "state govt" || lower === "state government") return "State Government";
  return raw;
}

export default function TdsFilingPage() {
  const [activeSection, setActiveSection] = useState<FilingSection>("form");
  const [rows, setRows] = useState<FinancialYearRow[]>([]);
  const [loadingYears, setLoadingYears] = useState(true);
  const [yearError, setYearError] = useState("");

  const [selectedYear, setSelectedYear] = useState(() =>
    normalizeFinancialYear(readStorage(STORAGE_KEYS.financialYear, "2025-26")),
  );
  const [selectedFormType, setSelectedFormType] = useState<FormTypeOption>(() => {
    const stored = readStorage(STORAGE_KEYS.formType, "24Q").toUpperCase();
    return (DEFAULT_FORMS.includes(stored as FormTypeOption) ? stored : "24Q") as FormTypeOption;
  });
  const [selectedQuarter, setSelectedQuarter] = useState<QuarterOption>(() => {
    const stored = readStorage(STORAGE_KEYS.quarter, "Q1").toUpperCase();
    return (DEFAULT_QUARTERS.includes(stored as QuarterOption) ? stored : "Q1") as QuarterOption;
  });
  const [selectedFilingType, setSelectedFilingType] = useState<FilingTypeOption>(() => {
    const stored = readStorage(STORAGE_KEYS.filingType, "Original");
    return stored === "Correction" || stored === "Revised" ? "Revised" : "Original";
  });
  const [activeFilingId, setActiveFilingId] = useState(() => readStorage(STORAGE_KEYS.filingId, ""));

  const [setups, setSetups] = useState<FilingSetup[]>([]);
  const [setupsLoading, setSetupsLoading] = useState(false);
  const [setupsError, setSetupsError] = useState("");

  const [saving, setSaving] = useState(false);
  const [loadingSelection, setLoadingSelection] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [message, setMessage] = useState<InlineMessage>(null);

  const [popupOpen, setPopupOpen] = useState(false);
  const [lastAction, setLastAction] = useState<ActionKey | null>(null);
  const [progress, setProgress] = useState<Record<ActionKey, number>>({
    save: 0,
    load: 0,
    erase: 0,
  });

  const [active26QSection, setActive26QSection] = useState<Form26QSection>("deductor");
  const [deductorForm, setDeductorForm] = useState<Record<string, unknown>>(() => ({
    ...createEmptyRow([...DEDUCTOR_LEFT_FIELDS, ...DEDUCTOR_RIGHT_FIELDS]),
    financial_year: "2025-26",
  }));
  const [deductorBusy, setDeductorBusy] = useState(false);
  const [deductorMessage, setDeductorMessage] = useState<InlineMessage>(null);
  const [deducteeMasterSyncing, setDeducteeMasterSyncing] = useState(false);

  const [sectionRows, setSectionRows] = useState<Record<DataSectionKey, EntityRecord[]>>(EMPTY_ROWS_BY_SECTION);
  const [sectionLoading, setSectionLoading] = useState<Record<DataSectionKey, boolean>>(EMPTY_LOADING_BY_SECTION);
  const [sectionSaving, setSectionSaving] = useState<Record<DataSectionKey, boolean>>(EMPTY_LOADING_BY_SECTION);
  const [sectionImporting, setSectionImporting] = useState<Record<DataSectionKey, boolean>>(EMPTY_LOADING_BY_SECTION);
  const [sectionMessages, setSectionMessages] = useState<Record<DataSectionKey, InlineMessage>>(EMPTY_MESSAGE_BY_SECTION);
  const [sectionForms, setSectionForms] = useState<Record<DataSectionKey, Record<string, unknown>>>({
    deductee: createEmptyRow(SECTION_CONFIGS.deductee.columns),
    challan: createEmptyRow(SECTION_CONFIGS.challan.columns),
    deductions: createEmptyRow(SECTION_CONFIGS.deductions.columns),
  });

  const importInputRefs = useRef<Record<DataSectionKey, HTMLInputElement | null>>({
    deductee: null,
    challan: null,
    deductions: null,
  });

  const actionTimerRef = useRef<Partial<Record<ActionKey, ReturnType<typeof setInterval>>>>({});
  const popupCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoDeductorSyncByFilingRef = useRef<Record<string, boolean>>({});
  const autoDeducteeSyncByFilingRef = useRef<Record<string, boolean>>({});

  useEffect(() => {
    let mounted = true;
    async function loadYears() {
      setLoadingYears(true);
      setYearError("");
      try {
        const response = await api.get<FinancialYearRow[]>("/admin/financial-years");
        const list = Array.isArray(response.data) ? response.data : [];
        if (!mounted) return;
        setRows(list);
        if (!selectedYear && list.length > 0) {
          const active = list.find((item) => item?.is_active);
          const preferred = normalizeFinancialYear(active?.fy_year || list[0]?.fy_year || "2025-26");
          setSelectedYear(preferred);
          writeStorage(STORAGE_KEYS.financialYear, preferred);
        }
      } catch (error: any) {
        if (!mounted) return;
        setRows([]);
        setYearError(String(error?.response?.data?.detail || "Unable to load FY list."));
      } finally {
        if (mounted) setLoadingYears(false);
      }
    }
    loadYears();
    return () => {
      mounted = false;
    };
  }, [selectedYear]);

  useEffect(() => {
    let mounted = true;
    async function loadSetups() {
      if (!selectedYear) {
        setSetups([]);
        setSetupsError("");
        return;
      }
      setSetupsLoading(true);
      setSetupsError("");
      try {
        const response = await tdsFilingApi.listSetups({ financial_year: selectedYear });
        if (!mounted) return;
        setSetups(response.rows || []);
      } catch (error: any) {
        if (!mounted) return;
        setSetups([]);
        setSetupsError(String(error?.response?.data?.detail || "Unable to load filing setups."));
      } finally {
        if (mounted) setSetupsLoading(false);
      }
    }
    loadSetups();
    return () => {
      mounted = false;
    };
  }, [selectedYear]);

  useEffect(() => {
    setDeductorForm((prev) => ({ ...prev, financial_year: selectedYear || prev.financial_year || "" }));
  }, [selectedYear]);

  useEffect(() => {
    if (selectedFormType !== "26Q") return;
    if (!activeFilingId) return;

    if (!autoDeductorSyncByFilingRef.current[activeFilingId]) {
      autoDeductorSyncByFilingRef.current[activeFilingId] = true;
      syncDeductorFromMaster({ silent: true });
    } else {
      loadDeductorDetails(false);
    }

    if (!autoDeducteeSyncByFilingRef.current[activeFilingId]) {
      autoDeducteeSyncByFilingRef.current[activeFilingId] = true;
      syncDeducteeFromMaster({ silent: true });
    } else {
      loadDataSection("deductee", false);
    }

    loadDataSection("challan", false);
    loadDataSection("deductions", false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFormType, activeFilingId]);

  useEffect(() => {
    return () => {
      if (popupCloseTimerRef.current) {
        clearTimeout(popupCloseTimerRef.current);
      }
      (Object.keys(actionTimerRef.current) as ActionKey[]).forEach((key) => {
        const timer = actionTimerRef.current[key];
        if (timer) clearInterval(timer);
      });
    };
  }, []);

  const yearOptions = useMemo(() => {
    const options: Array<{ value: string; label: string }> = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const label = String(row?.fy_year || "").trim();
      const value = normalizeFinancialYear(label);
      if (!label || !value || seen.has(value)) continue;
      seen.add(value);
      options.push({ value, label });
    }
    if (options.length === 0 && selectedYear) {
      options.push({ value: selectedYear, label: `FY ${selectedYear}` });
    }
    return options;
  }, [rows, selectedYear]);

  const formTypeOptions = useMemo(() => {
    if (selectedYear && FY_FORM_OPTIONS[selectedYear]) return FY_FORM_OPTIONS[selectedYear];
    return DEFAULT_FORMS;
  }, [selectedYear]);

  useEffect(() => {
    if (!formTypeOptions.includes(selectedFormType)) {
      const fallback = formTypeOptions[0] || "24Q";
      setSelectedFormType(fallback);
      writeStorage(STORAGE_KEYS.formType, fallback);
    }
  }, [formTypeOptions, selectedFormType]);

  const returnTypeForApi: "Original" | "Correction" = selectedFilingType === "Revised" ? "Correction" : "Original";

  const selectedFormSetups = useMemo(
    () => setups.filter((item) => String(item.form_type || "").toUpperCase() === selectedFormType),
    [setups, selectedFormType],
  );

  const contextSetups = useMemo(
    () =>
      selectedFormSetups.filter(
        (item) =>
          String(item.quarter || "").toUpperCase() === selectedQuarter
          && String(item.return_type || "") === returnTypeForApi,
      ),
    [selectedFormSetups, selectedQuarter, returnTypeForApi],
  );

  const activeSetup = useMemo(() => {
    if (activeFilingId) return setups.find((item) => item.filing_id === activeFilingId) || null;
    return contextSetups[0] || null;
  }, [activeFilingId, setups, contextSetups]);

  const dashboardSummary = useMemo(() => {
    const total = setups.length;
    const draft = setups.filter((item) => item.filing_status === "Draft").length;
    const filed = setups.filter((item) => item.filing_status === "Filed" || item.filing_status === "Corrected").length;
    return { total, draft, filed };
  }, [setups]);

  function clearActionTimer(action: ActionKey) {
    const timer = actionTimerRef.current[action];
    if (timer) {
      clearInterval(timer);
      delete actionTimerRef.current[action];
    }
  }

  function beginActionProgress(action: ActionKey) {
    setPopupOpen(true);
    setLastAction(action);
    if (popupCloseTimerRef.current) {
      clearTimeout(popupCloseTimerRef.current);
      popupCloseTimerRef.current = null;
    }
    clearActionTimer(action);
    setProgress((prev) => ({ ...prev, [action]: prev[action] > 0 ? prev[action] : 8 }));
    actionTimerRef.current[action] = setInterval(() => {
      setProgress((prev) => {
        const current = prev[action];
        if (current >= 92) return prev;
        const step = current < 48 ? 9 : 4;
        return { ...prev, [action]: Math.min(92, current + step) };
      });
    }, 120);
  }

  function completeActionProgress(action: ActionKey) {
    clearActionTimer(action);
    setProgress((prev) => ({ ...prev, [action]: 100 }));
    popupCloseTimerRef.current = setTimeout(() => {
      setPopupOpen(false);
      setProgress({ save: 0, load: 0, erase: 0 });
      setLastAction(null);
    }, 1000);
  }

  function setSectionMessage(section: DataSectionKey, next: InlineMessage) {
    setSectionMessages((prev) => ({ ...prev, [section]: next }));
  }

  function setSectionFlag(
    setter: React.Dispatch<React.SetStateAction<Record<DataSectionKey, boolean>>>,
    section: DataSectionKey,
    value: boolean,
  ) {
    setter((prev) => ({ ...prev, [section]: value }));
  }

  async function saveSelection() {
    if (!selectedYear) {
      setMessage({ type: "error", text: "Select FY / Tax Year first." });
      return;
    }

    beginActionProgress("save");
    setSaving(true);
    setMessage(null);
    try {
      const saved = await tdsFilingApi.saveSetup({
        filing_id: activeFilingId || undefined,
        financial_year: selectedYear,
        quarter: selectedQuarter,
        form_type: selectedFormType,
        return_type: returnTypeForApi,
      });
      const refreshed = await tdsFilingApi.listSetups({ financial_year: selectedYear });
      setSetups(refreshed.rows || []);

      writeStorage(STORAGE_KEYS.financialYear, selectedYear);
      writeStorage(STORAGE_KEYS.formType, selectedFormType);
      writeStorage(STORAGE_KEYS.quarter, selectedQuarter);
      writeStorage(STORAGE_KEYS.filingType, selectedFilingType === "Revised" ? "Correction" : "Original");

      const savedId = String(saved?.filing_id || "").trim();
      if (savedId) {
        setActiveFilingId(savedId);
        writeStorage(STORAGE_KEYS.filingId, savedId);
      }

      setMessage({
        type: "success",
        text: savedId ? `Saved successfully. Filing ID: ${savedId}` : "Saved successfully.",
      });
    } catch (error: any) {
      setMessage({ type: "error", text: String(error?.response?.data?.detail || "Save failed.") });
    } finally {
      setSaving(false);
      completeActionProgress("save");
    }
  }

  function loadSelection() {
    beginActionProgress("load");
    setLoadingSelection(true);
    setMessage(null);
    try {
      const selected = contextSetups[0] || null;
      if (!selected) {
        setMessage({
          type: "error",
          text: "No saved filing found for selected FY/Form/Quarter/Filing Type.",
        });
        return;
      }
      setActiveFilingId(selected.filing_id);
      writeStorage(STORAGE_KEYS.filingId, selected.filing_id);
      setMessage({ type: "success", text: `Loaded filing ${selected.filing_id}.` });
    } finally {
      setLoadingSelection(false);
      completeActionProgress("load");
    }
  }

  function eraseSelection() {
    beginActionProgress("erase");
    setErasing(true);
    setMessage(null);
    window.setTimeout(() => {
      const fallbackForm = formTypeOptions[0] || "24Q";
      setSelectedFormType(fallbackForm);
      setSelectedQuarter("Q1");
      setSelectedFilingType("Original");
      setActiveFilingId("");
      writeStorage(STORAGE_KEYS.formType, fallbackForm);
      writeStorage(STORAGE_KEYS.quarter, "Q1");
      writeStorage(STORAGE_KEYS.filingType, "Original");
      writeStorage(STORAGE_KEYS.filingId, "");
      autoDeductorSyncByFilingRef.current = {};
      autoDeducteeSyncByFilingRef.current = {};
      setSectionRows(EMPTY_ROWS_BY_SECTION);
      setDeductorMessage(null);
      setSectionMessages(EMPTY_MESSAGE_BY_SECTION);
      setMessage({ type: "info", text: "Selection cleared. Existing saved setups are unchanged." });
      setErasing(false);
      completeActionProgress("erase");
    }, 300);
  }

  async function loadDeductorDetails(showMessage = true) {
    if (!activeFilingId) {
      setDeductorForm({ ...createEmptyRow([...DEDUCTOR_LEFT_FIELDS, ...DEDUCTOR_RIGHT_FIELDS]), financial_year: selectedYear });
      return;
    }
    setDeductorBusy(true);
    if (showMessage) {
      setDeductorMessage(null);
    }
    try {
      const response = await tdsFilingApi.listEntity("deductors", {
        filing_id: activeFilingId,
        status: "active",
        page: 1,
        page_size: 20,
      });
      const first = (response.rows || [])[0] || null;
      if (!first) {
        setDeductorForm({
          ...createEmptyRow([...DEDUCTOR_LEFT_FIELDS, ...DEDUCTOR_RIGHT_FIELDS]),
          financial_year: selectedYear,
        });
        if (showMessage) {
          setDeductorMessage({ type: "info", text: "No deductor row available. Sync from Deductor Master." });
        }
        return;
      }
      setDeductorForm({
        ...createEmptyRow([...DEDUCTOR_LEFT_FIELDS, ...DEDUCTOR_RIGHT_FIELDS]),
        ...first.payload,
        financial_year: selectedYear,
      });
      if (showMessage) {
        setDeductorMessage({ type: "success", text: "Deductor details loaded." });
      }
    } catch (error: any) {
      if (showMessage) {
        setDeductorMessage({ type: "error", text: String(error?.response?.data?.detail || "Unable to load deductor details.") });
      }
    } finally {
      setDeductorBusy(false);
    }
  }

  async function syncDeductorFromMaster(options?: { silent?: boolean }) {
    const silent = Boolean(options?.silent);
    if (!activeFilingId) {
      if (!silent) {
        setDeductorMessage({ type: "error", text: "Load or save filing setup first." });
      }
      return;
    }

    setDeductorBusy(true);
    if (!silent) {
      setDeductorMessage(null);
    }

    try {
      const entityId = selectedEntityIdFromStorage();
      const master = await tdsApi.listMaster("deductor", { entity_id: entityId, status: "active" });
      const sourceRows = (master?.rows || []).filter((row: any) => String(row?.status || "").toLowerCase() !== "deleted");

      if (sourceRows.length === 0) {
        setDeductorMessage({ type: "info", text: "No active rows found in Deductor Master. Add master row first in Masters & Config > Deductor." });
        return;
      }

      let skippedInvalid = 0;
      let invalidTanCount = 0;
      let invalidPanCount = 0;
      let invalidResponsiblePanCount = 0;
      let invalidTypeCount = 0;
      const missingFieldCounter = new Map<string, number>();
      const rows = sourceRows
        .map((row: any) => {
          const payload = (row?.payload || {}) as Record<string, unknown>;
          const tan = pickFirst(payload, ["tan", "deductor_tan", "deductorTan"], String(row?.record_key || "")).toUpperCase();
          const pan = pickFirst(payload, ["pan", "deductor_pan"], "").toUpperCase();
          const deductorName = pickFirst(payload, ["deductor_name", "name", "name_as_per_department_records", "name_as_per_department", "nameAsPerDepartment"]);
          const deductorType = normalizeDeductorType(pickFirst(payload, ["deductor_type", "deductorType"]));
          const responsiblePersonName = pickFirst(payload, ["responsible_person_name", "authorized_name", "authorizedName"]);
          const responsiblePersonPan = pickFirst(payload, ["responsible_person_pan", "authorized_pan"], pan).toUpperCase();
          const responsiblePersonDesignation = pickFirst(payload, ["responsible_person_designation", "authorized_designation", "authorizedDesignation"]);
          const responsiblePersonEmail = pickFirst(payload, ["responsible_person_email", "authorized_email"]);
          const responsiblePersonMobile = pickFirst(payload, ["responsible_person_mobile", "authorized_mobile", "phone_number", "phoneNumber"]);
          const deductorAddress = pickFirst(payload, ["address"]);
          const deductorCity = pickFirst(payload, ["city"]);
          const deductorState = pickFirst(payload, ["state"]);
          const deductorPincode = pickFirst(payload, ["pincode", "pin_code", "pinCode"]);
          const deductorPhone = pickFirst(payload, ["telephone", "phone_number", "phoneNumber"]);
          const deductorEmail = pickFirst(payload, ["email"]);

          const missingFields: string[] = [];
          if (!pan) missingFields.push("PAN");
          if (!deductorName) missingFields.push("Deductor Name");
          if (!deductorType) missingFields.push("Deductor Type");
          if (!deductorAddress) missingFields.push("Address");
          if (!deductorCity) missingFields.push("City");
          if (!deductorState) missingFields.push("State");
          if (!deductorPincode) missingFields.push("Pin Code");
          if (!deductorPhone) missingFields.push("Phone Number");
          if (!deductorEmail) missingFields.push("Email");
          if (!responsiblePersonName) missingFields.push("Authorized Person Name");
          if (!responsiblePersonDesignation) missingFields.push("Authorized Person Designation");
          if (!responsiblePersonEmail) missingFields.push("Authorized Person Email");
          if (!responsiblePersonMobile) missingFields.push("Authorized Person Mobile");
          if (missingFields.length > 0) {
            for (const field of missingFields) {
              missingFieldCounter.set(field, Number(missingFieldCounter.get(field) || 0) + 1);
            }
            skippedInvalid += 1;
            return null;
          }

          if (!TAN_REGEX.test(tan)) {
            invalidTanCount += 1;
            skippedInvalid += 1;
            return null;
          }
          if (!PAN_REGEX.test(pan)) {
            invalidPanCount += 1;
            skippedInvalid += 1;
            return null;
          }
          if (!PAN_REGEX.test(responsiblePersonPan)) {
            invalidResponsiblePanCount += 1;
            skippedInvalid += 1;
            return null;
          }
          if (!DEDUCTOR_TYPE_OPTIONS.includes(deductorType)) {
            invalidTypeCount += 1;
            skippedInvalid += 1;
            return null;
          }

          return {
            tan,
            pan,
            gstin: pickFirst(payload, ["gstin"]),
            deductor_name: deductorName,
            name_as_per_department_records: pickFirst(payload, ["name_as_per_department_records", "name_as_per_department", "nameAsPerDepartment", "deductor_name", "name"]),
            deductor_type: deductorType,
            financial_year: selectedYear,
            door_no: pickFirst(payload, ["door_no", "doorNo"]),
            building: pickFirst(payload, ["building"]),
            road: pickFirst(payload, ["road"]),
            area: pickFirst(payload, ["area"]),
            city: pickFirst(payload, ["city"]),
            address: pickFirst(payload, ["address"]),
            state: pickFirst(payload, ["state"]),
            pincode: pickFirst(payload, ["pincode", "pin_code", "pinCode"]),
            address_change: pickFirst(payload, ["address_change"], "No"),
            std_code: pickFirst(payload, ["std_code", "stdCode"]),
            telephone: pickFirst(payload, ["telephone", "phone_number", "phoneNumber"]),
            email: pickFirst(payload, ["email"]),
            mobile: pickFirst(payload, ["mobile", "phone_number", "phoneNumber", "authorized_mobile"]),
            branch_division: pickFirst(payload, ["branch_division", "branchDivision"]),
            responsible_person_name: responsiblePersonName,
            responsible_person_pan: responsiblePersonPan,
            responsible_person_designation: responsiblePersonDesignation,
            responsible_person_door_no: pickFirst(payload, ["responsible_person_door_no", "authorized_door_no"]),
            responsible_person_building: pickFirst(payload, ["responsible_person_building", "authorized_building"]),
            responsible_person_road: pickFirst(payload, ["responsible_person_road", "authorized_road"]),
            responsible_person_area: pickFirst(payload, ["responsible_person_area", "authorized_area"]),
            responsible_person_city: pickFirst(payload, ["responsible_person_city", "authorized_city"]),
            responsible_person_state: pickFirst(payload, ["responsible_person_state", "authorized_state"]),
            responsible_person_pincode: pickFirst(payload, ["responsible_person_pincode", "authorized_pincode", "authorized_pin_code"]),
            responsible_person_address_change: pickFirst(payload, ["responsible_person_address_change"], "No"),
            responsible_person_std_code: pickFirst(payload, ["responsible_person_std_code", "authorized_std_code"]),
            responsible_person_telephone: pickFirst(payload, ["responsible_person_telephone", "authorized_telephone", "authorized_mobile"]),
            responsible_person_email: responsiblePersonEmail,
            responsible_person_father_name: pickFirst(payload, ["responsible_person_father_name", "authorized_father_name"]),
            responsible_person_mobile: responsiblePersonMobile,
            responsible_person_gender: pickFirst(payload, ["responsible_person_gender"], "Male"),
          };
        })
        .filter(Boolean) as Record<string, unknown>[];

      if (rows.length === 0) {
        const missingSummary = Array.from(missingFieldCounter.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 8)
          .map(([field, count]) => `${field} (${count})`)
          .join(", ");
        const invalidSummaryParts: string[] = [];
        if (invalidTanCount > 0) invalidSummaryParts.push(`Invalid TAN (${invalidTanCount})`);
        if (invalidPanCount > 0) invalidSummaryParts.push(`Invalid PAN (${invalidPanCount})`);
        if (invalidResponsiblePanCount > 0) invalidSummaryParts.push(`Invalid Authorized PAN (${invalidResponsiblePanCount})`);
        if (invalidTypeCount > 0) invalidSummaryParts.push(`Invalid Deductor Type (${invalidTypeCount})`);
        const invalidSummary = invalidSummaryParts.join(", ");
        const reason = [missingSummary ? `Missing mandatory fields: ${missingSummary}` : "", invalidSummary]
          .filter(Boolean)
          .join(" | ");
        setDeductorMessage({
          type: "error",
          text: `${reason || "No valid Deductor Master rows found."} Please update Masters & Config > Deductor first, then sync again.`,
        });
        return;
      }

      const result = await tdsFilingApi.bulkSaveEntity("deductors", {
        filing_id: activeFilingId,
        rows,
        replace_existing: true,
      });

      autoDeductorSyncByFilingRef.current[activeFilingId] = true;
      await loadDeductorDetails(false);
      if (!silent) {
        const savedRows = Number(result?.saved_rows || 0);
        const errorRows = Number(result?.error_rows || 0);
        const skippedText = skippedInvalid > 0 ? ` Skipped ${skippedInvalid} invalid row(s).` : "";
        const errorText = errorRows > 0 ? ` ${errorRows} row(s) failed filing validation.` : "";
        setDeductorMessage({
          type: errorRows > 0 ? "info" : "success",
          text: `Deductor master synced. Saved ${savedRows} row(s).${errorText}${skippedText}`,
        });
      }
    } catch (error: any) {
      if (!silent) {
        const detail = error?.response?.data?.detail;
        const text = typeof detail === "string" ? detail : detail?.message || "Failed to sync Deductor Master.";
        setDeductorMessage({ type: "error", text });
      }
    } finally {
      setDeductorBusy(false);
    }
  }

  async function syncDeducteeFromMaster(options?: { silent?: boolean }) {
    const silent = Boolean(options?.silent);
    if (!activeFilingId) {
      if (!silent) {
        setSectionMessage("deductee", { type: "error", text: "Load or save filing setup first." });
      }
      return;
    }

    setDeducteeMasterSyncing(true);
    if (!silent) {
      setSectionMessage("deductee", null);
    }

    try {
      const entityId = selectedEntityIdFromStorage();
      const master = await tdsApi.listMaster("deductee", { entity_id: entityId, status: "active" });
      const sourceRows = (master?.rows || []).filter((row: any) => String(row?.status || "").toLowerCase() !== "deleted");

      if (sourceRows.length === 0) {
        await tdsFilingApi.bulkSaveEntity("vendors", {
          filing_id: activeFilingId,
          rows: [],
          replace_existing: true,
        });
        autoDeducteeSyncByFilingRef.current[activeFilingId] = true;
        setSectionRows((prev) => ({ ...prev, deductee: [] }));
        if (!silent) {
          setSectionMessage("deductee", { type: "info", text: "No active rows found in Deductee Master." });
        }
        return;
      }

      let skippedInvalid = 0;
      const rows = sourceRows
        .map((row: any) => {
          const payload = (row?.payload || {}) as Record<string, unknown>;
          const pan = pickFirst(payload, ["pan"], "").toUpperCase();
          const vendorCode = pickFirst(payload, ["vendor_code", "vendor_key", "deductee_id", "record_key"], String(row?.record_key || "")).toUpperCase();
          const vendorName = pickFirst(payload, ["vendor_name", "name", "deductee_name"]);
          const sectionApplicability = pickFirst(payload, ["section_applicability", "section_code", "default_section"], "194C");
          if (!vendorCode || !vendorName || !PAN_REGEX.test(pan) || !sectionApplicability) {
            skippedInvalid += 1;
            return null;
          }

          const panValidation = pickFirst(payload, ["pan_validation", "pan_validity_status", "pan_status"], PAN_REGEX.test(pan) ? "Valid" : "Invalid");
          return {
            id_no: vendorCode,
            vendor_code: vendorCode,
            vendor_name: vendorName,
            pan,
            type_of_deductee: normalizeDeducteeType(payload),
            pan_validation: panValidation,
            pan_holder_name: pickFirst(payload, ["pan_holder_name", "name_as_per_pan", "name"], vendorName),
            address: pickFirst(payload, ["address"]),
            email: pickFirst(payload, ["email"]),
            mobile: pickFirst(payload, ["mobile", "phone_number", "phoneNumber"]),
            residential_status: pickFirst(payload, ["residential_status"], "Resident"),
            section_applicability: sectionApplicability,
            lower_deduction_certificate_details: pickFirst(payload, ["lower_deduction_certificate_details", "lower_deduction_certificate", "certificate_number"]),
          };
        })
        .filter(Boolean) as Record<string, unknown>[];

      if (rows.length === 0) {
        if (!silent) {
          setSectionMessage("deductee", { type: "error", text: "No valid Deductee Master rows found for sync." });
        }
        return;
      }

      const result = await tdsFilingApi.bulkSaveEntity("vendors", {
        filing_id: activeFilingId,
        rows,
        replace_existing: true,
      });

      autoDeducteeSyncByFilingRef.current[activeFilingId] = true;
      await loadDataSection("deductee", false);
      if (!silent) {
        const savedRows = Number(result?.saved_rows || 0);
        const errorRows = Number(result?.error_rows || 0);
        const skippedText = skippedInvalid > 0 ? ` Skipped ${skippedInvalid} invalid row(s).` : "";
        const errorText = errorRows > 0 ? ` ${errorRows} row(s) failed filing validation.` : "";
        setSectionMessage("deductee", {
          type: errorRows > 0 ? "info" : "success",
          text: `Deductee master synced. Saved ${savedRows} row(s).${errorText}${skippedText}`,
        });
      }
    } catch (error: any) {
      if (!silent) {
        const detail = error?.response?.data?.detail;
        const text = typeof detail === "string" ? detail : detail?.message || "Failed to sync Deductee Master.";
        setSectionMessage("deductee", { type: "error", text });
      }
    } finally {
      setDeducteeMasterSyncing(false);
    }
  }

  async function loadDataSection(section: DataSectionKey, syncedMessage: boolean) {
    if (!activeFilingId) {
      setSectionMessage(section, { type: "error", text: "Load or save filing setup first." });
      return;
    }
    const config = SECTION_CONFIGS[section];
    setSectionFlag(setSectionLoading, section, true);
    if (syncedMessage) setSectionMessage(section, null);
    try {
      const response = await tdsFilingApi.listEntity(config.entityName, {
        filing_id: activeFilingId,
        status: "active",
        page: 1,
        page_size: 500,
      });
      setSectionRows((prev) => ({ ...prev, [section]: response.rows || [] }));
      if (syncedMessage) {
        setSectionMessage(section, { type: "success", text: `${config.label} synced successfully.` });
      }
    } catch (error: any) {
      setSectionMessage(section, {
        type: "error",
        text: String(error?.response?.data?.detail || `Unable to load ${config.label} rows.`),
      });
    } finally {
      setSectionFlag(setSectionLoading, section, false);
    }
  }

  async function addSectionRow(section: DataSectionKey) {
    if (!activeFilingId) {
      setSectionMessage(section, { type: "error", text: "Load or save filing setup first." });
      return;
    }
    const config = SECTION_CONFIGS[section];
    setSectionFlag(setSectionSaving, section, true);
    setSectionMessage(section, null);
    try {
      const payload = config.toPayload(sectionForms[section]);
      await tdsFilingApi.saveEntity(config.entityName, {
        filing_id: activeFilingId,
        status: "active",
        payload,
      });
      setSectionForms((prev) => ({ ...prev, [section]: createEmptyRow(config.columns) }));
      await loadDataSection(section, false);
      setSectionMessage(section, { type: "success", text: `${config.label} row saved.` });
    } catch (error: any) {
      const detail = error?.response?.data?.detail;
      const text = typeof detail === "string" ? detail : detail?.message || `Unable to save ${config.label} row.`;
      setSectionMessage(section, { type: "error", text });
    } finally {
      setSectionFlag(setSectionSaving, section, false);
    }
  }

  function downloadSectionTemplate(section: DataSectionKey) {
    const config = SECTION_CONFIGS[section];
    const workbook = XLSX.utils.book_new();
    const headers = config.columns.map((column) => column.label);
    const worksheet = XLSX.utils.aoa_to_sheet([headers]);
    XLSX.utils.book_append_sheet(workbook, worksheet, config.label);
    const bytes = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
    const blob = new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    downloadBlob(blob, safeFileName(`${config.label.toLowerCase()}-template`, "xlsx"));
  }

  async function importSectionFile(section: DataSectionKey, file: File) {
    if (!activeFilingId) {
      setSectionMessage(section, { type: "error", text: "Load or save filing setup first." });
      return;
    }
    if (!file) return;
    const config = SECTION_CONFIGS[section];
    setSectionFlag(setSectionImporting, section, true);
    setSectionMessage(section, null);
    try {
      const fileBytes = await file.arrayBuffer();
      const workbook = XLSX.read(fileBytes, { type: "array" });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rowsFromSheet = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: "" });
      const mappedRows = rowsFromSheet
        .map((sheetRow) => {
          const mapped: Record<string, unknown> = {};
          for (const column of config.columns) {
            mapped[column.key] = sheetRow[column.label] ?? sheetRow[column.key] ?? "";
          }
          return config.toPayload(mapped);
        })
        .filter((row) => Object.values(row).some((value) => normalizeText(value) !== ""));

      if (mappedRows.length === 0) {
        setSectionMessage(section, { type: "error", text: "Excel has no valid rows to import." });
        return;
      }

      const result = await tdsFilingApi.bulkSaveEntity(config.entityName, {
        filing_id: activeFilingId,
        rows: mappedRows,
        replace_existing: false,
      });
      await loadDataSection(section, false);
      setSectionMessage(section, {
        type: result?.error_rows > 0 ? "info" : "success",
        text: `Imported ${result?.saved_rows || 0} row(s). Errors: ${result?.error_rows || 0}.`,
      });
    } catch (error: any) {
      setSectionMessage(section, { type: "error", text: String(error?.response?.data?.detail || "Import failed.") });
    } finally {
      setSectionFlag(setSectionImporting, section, false);
    }
  }

  function renderInputField(
    field: ColumnDef,
    value: unknown,
    onChange: (next: string) => void,
    className = "h-10 w-full rounded-xl border border-slate-300 bg-white/90 px-3 text-sm text-slate-900 outline-none ring-cyan-400 focus:ring-2",
    options?: { readOnly?: boolean; disabled?: boolean },
  ) {
    if (field.type === "select") {
      if (options?.readOnly) {
        return (
          <input
            type="text"
            value={normalizeText(value)}
            readOnly
            className={className}
          />
        );
      }
      return (
        <select
          value={normalizeText(value)}
          onChange={(event) => onChange(event.target.value)}
          disabled={options?.disabled || options?.readOnly}
          className={className}
        >
          {(field.options || []).map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      );
    }
    return (
      <input
        type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
        value={normalizeText(value)}
        onChange={(event) => onChange(event.target.value)}
        readOnly={options?.readOnly}
        disabled={options?.disabled}
        className={className}
      />
    );
  }

  function renderMessageBox(messageValue: InlineMessage) {
    if (!messageValue) return null;
    return (
      <div
        className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
          messageValue.type === "success"
            ? "border-emerald-300 bg-emerald-100/80 text-emerald-800"
            : messageValue.type === "info"
              ? "border-cyan-300 bg-cyan-100/80 text-cyan-800"
              : "border-rose-300 bg-rose-100/85 text-rose-800"
        }`}
      >
        {messageValue.text}
      </div>
    );
  }

  function render26QWorkspace() {
    if (!activeFilingId) {
      return (
        <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-100/70 px-4 py-3 text-sm font-semibold text-amber-800">
          Save or load filing setup first. Then 26Q sections will open for data entry.
        </div>
      );
    }

    return (
      <div className="mt-4 space-y-3">
        <div className="rounded-3xl border border-slate-700/65 bg-white/55 p-4">
          <p className="text-xl font-black text-slate-900 md:text-2xl">Form 26Q Sections</p>
          <p className="text-xs font-medium text-slate-500">Deductor, Deductee, Challan and Deductions panels as requested.</p>

          <div className="mt-3 flex flex-wrap gap-2">
            {FORM_26Q_SECTIONS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setActive26QSection(item.key)}
                className={`h-10 rounded-2xl px-4 text-sm font-bold transition ${
                  active26QSection === item.key
                    ? "bg-slate-900 text-white shadow-sm"
                    : "border border-slate-300 bg-white/80 text-slate-700 hover:bg-white"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {active26QSection === "deductor" ? (
          <div className="rounded-3xl border border-slate-700/65 bg-white/55 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-lg font-black text-slate-900">Deductor</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => loadDeductorDetails(true)}
                  disabled={deductorBusy}
                  className="h-10 rounded-xl border border-slate-300 bg-white/80 px-4 text-xs font-bold text-slate-700 hover:bg-white disabled:opacity-60"
                >
                  {deductorBusy ? "Loading..." : "Refresh"}
                </button>
                <button
                  type="button"
                  onClick={() => syncDeductorFromMaster()}
                  disabled={deductorBusy}
                  className="h-10 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-600 px-4 text-xs font-bold text-white disabled:opacity-60"
                >
                  {deductorBusy ? "Syncing..." : "Sync Deductor Master"}
                </button>
              </div>
            </div>
            <p className="mt-1 text-xs text-slate-500">Structured as per your first reference image layout. This section is read-only and always sourced from Deductor Master.</p>
            <div className="mt-3 grid gap-3 xl:grid-cols-2">
              <div className="rounded-2xl border border-slate-300 bg-white/80 p-3">
                <p className="mb-2 text-sm font-black text-slate-800">Deductor's Details</p>
                <div className="grid gap-2">
                  {DEDUCTOR_LEFT_FIELDS.map((field) => (
                    <div key={field.key}>
                      <label className="mb-1 block text-[11px] font-bold text-slate-600">{field.label}</label>
                      {renderInputField(
                        field,
                        deductorForm[field.key],
                        () => undefined,
                        "h-10 w-full rounded-xl border border-slate-300 bg-slate-100/85 px-3 text-sm text-slate-800 outline-none",
                        { readOnly: true },
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <div className="rounded-2xl border border-slate-300 bg-white/80 p-3">
                <p className="mb-2 text-sm font-black text-slate-800">Responsible Person's Details</p>
                <div className="grid gap-2">
                  {DEDUCTOR_RIGHT_FIELDS.map((field) => (
                    <div key={field.key}>
                      <label className="mb-1 block text-[11px] font-bold text-slate-600">{field.label}</label>
                      {renderInputField(
                        field,
                        deductorForm[field.key],
                        () => undefined,
                        "h-10 w-full rounded-xl border border-slate-300 bg-slate-100/85 px-3 text-sm text-slate-800 outline-none",
                        { readOnly: true },
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="mt-3">{renderMessageBox(deductorMessage)}</div>
          </div>
        ) : null}

        {active26QSection !== "deductor" ? (() => {
          const section = active26QSection as DataSectionKey;
          const config = SECTION_CONFIGS[section];
          const isDeducteeSection = section === "deductee";
          const currentRows = sectionRows[section] || [];
          const currentForm = sectionForms[section] || {};
          const importing = sectionImporting[section];
          const savingRow = sectionSaving[section];
          const loadingRows = sectionLoading[section];
          const syncingRows = isDeducteeSection ? deducteeMasterSyncing : loadingRows;
          return (
            <div className="rounded-3xl border border-slate-700/65 bg-white/55 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-lg font-black text-slate-900">{config.label}</p>
                  <p className="text-xs text-slate-500">
                    {isDeducteeSection
                      ? "This section is always sourced from Deductee Master in TDS Module."
                      : "Sync, Download Excel Template, Import Excel and Add Details are available in this section."}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (isDeducteeSection) {
                        syncDeducteeFromMaster();
                        return;
                      }
                      loadDataSection(section, true);
                    }}
                    disabled={syncingRows}
                    className="h-10 rounded-xl border border-slate-300 bg-white/80 px-3 text-xs font-bold text-slate-700 hover:bg-white disabled:opacity-60"
                  >
                    {syncingRows ? "Syncing..." : "Sync"}
                  </button>
                  {!isDeducteeSection ? (
                    <>
                      <button
                        type="button"
                        onClick={() => downloadSectionTemplate(section)}
                        className="h-10 rounded-xl border border-slate-300 bg-white/80 px-3 text-xs font-bold text-slate-700 hover:bg-white"
                      >
                        Download Excel Template
                      </button>
                      <button
                        type="button"
                        onClick={() => importInputRefs.current[section]?.click()}
                        disabled={importing}
                        className="h-10 rounded-xl border border-slate-300 bg-white/80 px-3 text-xs font-bold text-slate-700 hover:bg-white disabled:opacity-60"
                      >
                        {importing ? "Importing..." : "Import Excel"}
                      </button>
                      <input
                        type="file"
                        accept=".xlsx,.xls"
                        className="hidden"
                        ref={(element) => {
                          importInputRefs.current[section] = element;
                        }}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file) {
                            importSectionFile(section, file);
                          }
                          event.currentTarget.value = "";
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => addSectionRow(section)}
                        disabled={savingRow}
                        className="h-10 rounded-xl bg-gradient-to-r from-fuchsia-600 to-indigo-600 px-3 text-xs font-bold text-white disabled:opacity-60"
                      >
                        {savingRow ? "Saving..." : "Add Details"}
                      </button>
                    </>
                  ) : null}
                </div>
              </div>

              <div className="mt-3">{renderMessageBox(sectionMessages[section])}</div>

              {!isDeducteeSection ? (
                <div className="mt-3 rounded-2xl border border-slate-300 bg-white/80 p-3">
                  <p className="mb-2 text-xs font-black uppercase tracking-wide text-slate-700">Add Details Form</p>
                  <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                    {config.columns.map((column) => (
                      <div key={column.key}>
                        <label className="mb-1 block text-[11px] font-bold text-slate-600">{column.label}</label>
                        {renderInputField(column, currentForm[column.key], (value) =>
                          setSectionForms((prev) => ({
                            ...prev,
                            [section]: {
                              ...prev[section],
                              [column.key]: value,
                            },
                          })))}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="mt-3 overflow-x-auto rounded-2xl border border-slate-300 bg-white/85">
                <table className="min-w-full text-xs">
                  <thead>
                    <tr className="bg-slate-100/80 text-slate-700">
                      {config.columns.map((column) => (
                        <th key={column.key} className="whitespace-nowrap px-2 py-2 text-left font-bold">
                          {column.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {loadingRows ? (
                      <tr>
                        <td colSpan={config.columns.length} className="px-2 py-3 text-center text-slate-500">
                          Loading rows...
                        </td>
                      </tr>
                    ) : currentRows.length === 0 ? (
                      <tr>
                        <td colSpan={config.columns.length} className="px-2 py-3 text-center text-slate-500">
                          No rows available.
                        </td>
                      </tr>
                    ) : (
                      currentRows.map((row) => (
                        <tr key={row.id} className="border-t border-slate-200/70">
                          {config.columns.map((column) => (
                            <td key={`${row.id}-${column.key}`} className="whitespace-nowrap px-2 py-2 text-slate-800">
                              {String(row.payload?.[column.key] ?? "")}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })() : null}
      </div>
    );
  }

  return (
    <div className="relative mx-auto w-full max-w-[1540px] overflow-hidden rounded-[30px] border border-slate-600/65 bg-gradient-to-br from-[#f8f0ea] via-[#e7eefb] to-[#d8f6eb] p-6 shadow-[0_30px_100px_-45px_rgba(15,23,42,0.7)]">
      <div className="absolute -left-20 top-8 h-36 w-36 rounded-full bg-cyan-300/25 blur-3xl" />
      <div className="absolute -right-16 top-10 h-32 w-32 rounded-full bg-lime-300/20 blur-3xl" />
      <div className="absolute bottom-4 right-1/4 h-32 w-44 rounded-full bg-indigo-300/15 blur-3xl" />

      <div className="relative z-10 space-y-4 text-slate-900">
        <section className="rounded-3xl border border-slate-700/70 bg-white/45 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-2xl font-black tracking-tight text-slate-900 md:text-[38px]">TDS Filing Studio</p>
              <p className="text-sm font-medium text-slate-500">Compact control panel with per-action processing popup.</p>
            </div>
            <div className="rounded-full border border-slate-800/75 bg-white/55 px-5 py-2 text-base font-semibold text-slate-900 md:text-2xl">
              Selected FY: {selectedYear || "-"}
            </div>
          </div>
        </section>

        <section className="rounded-3xl border border-slate-700/70 bg-white/45 p-5">
          <label className="mb-2 block text-lg font-bold uppercase tracking-wide text-slate-300">FY / Tax Year</label>
          <select
            value={selectedYear}
            onChange={(event) => {
              const value = normalizeFinancialYear(event.target.value);
              setSelectedYear(value);
              writeStorage(STORAGE_KEYS.financialYear, value);
            }}
            disabled={loadingYears || yearOptions.length === 0}
            className="h-14 w-full rounded-2xl border border-slate-800/90 bg-white/75 px-4 text-lg font-medium text-slate-900 outline-none ring-cyan-400 transition focus:ring-2 disabled:cursor-not-allowed disabled:opacity-60 md:text-3xl"
          >
            <option value="">{loadingYears ? "Loading FY..." : "Select FY / Tax Year"}</option>
            {yearOptions.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
          {yearError ? <p className="mt-2 text-sm font-medium text-rose-700">{yearError}</p> : null}
        </section>

        <div className="inline-flex rounded-3xl border border-slate-700/70 bg-white/50 p-1">
          <button
            type="button"
            onClick={() => setActiveSection("dashboard")}
            className={`h-11 rounded-2xl px-6 text-sm font-bold transition ${
              activeSection === "dashboard"
                ? "bg-white/80 text-slate-900 shadow-sm ring-2 ring-slate-700/65"
                : "text-slate-300 hover:bg-white/40"
            }`}
          >
            Dashboard
          </button>
          <button
            type="button"
            onClick={() => setActiveSection("form")}
            className={`h-11 rounded-2xl px-6 text-sm font-bold transition ${
              activeSection === "form"
                ? "bg-white/80 text-slate-900 shadow-sm ring-2 ring-slate-700/65"
                : "text-slate-300 hover:bg-white/40"
            }`}
          >
            Form
          </button>
        </div>

        {setupsError ? (
          <div className="rounded-2xl border border-rose-300 bg-rose-100/80 px-4 py-2 text-sm font-medium text-rose-800">{setupsError}</div>
        ) : null}

        {activeSection === "dashboard" ? (
          <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl border border-sky-300/80 bg-sky-100/65 p-4">
              <p className="text-xs font-bold uppercase text-sky-700">Total setups</p>
              <p className="mt-2 text-2xl font-black text-slate-900">{setupsLoading ? "-" : dashboardSummary.total}</p>
            </div>
            <div className="rounded-2xl border border-emerald-300/80 bg-emerald-100/65 p-4">
              <p className="text-xs font-bold uppercase text-emerald-700">Filed / Corrected</p>
              <p className="mt-2 text-2xl font-black text-slate-900">{setupsLoading ? "-" : dashboardSummary.filed}</p>
            </div>
            <div className="rounded-2xl border border-amber-300/80 bg-amber-100/70 p-4">
              <p className="text-xs font-bold uppercase text-amber-700">Draft</p>
              <p className="mt-2 text-2xl font-black text-slate-900">{setupsLoading ? "-" : dashboardSummary.draft}</p>
            </div>
            <div className="rounded-2xl border border-fuchsia-300/80 bg-fuchsia-100/65 p-4">
              <p className="text-xs font-bold uppercase text-fuchsia-700">Current context</p>
              <p className="mt-2 text-2xl font-black text-slate-900">{setupsLoading ? "-" : contextSetups.length}</p>
            </div>
          </section>
        ) : null}

        {activeSection === "form" ? (
          <section className="rounded-3xl border border-slate-700/70 bg-white/45 p-5">
            <p className="text-2xl font-black tracking-tight text-slate-900 md:text-4xl">Form Controls</p>
            <p className="mt-1 text-sm font-medium text-slate-400">Entity dropdown removed. Save, Load and Erase are the only actions.</p>

            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <div>
                <label className="mb-2 block text-sm font-bold uppercase tracking-wide text-slate-700">Form Type</label>
                <select
                  value={selectedFormType}
                  onChange={(event) => {
                    const value = String(event.target.value || "").toUpperCase() as FormTypeOption;
                    if (!formTypeOptions.includes(value)) return;
                    setSelectedFormType(value);
                    writeStorage(STORAGE_KEYS.formType, value);
                    if (value === "26Q") setActive26QSection("deductor");
                  }}
                  className="h-14 w-full rounded-2xl border border-slate-600/80 bg-white/80 px-4 text-lg font-medium text-slate-800 outline-none ring-sky-400 transition focus:ring-2 md:text-3xl"
                >
                  {formTypeOptions.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-2 block text-sm font-bold uppercase tracking-wide text-slate-700">Quarter</label>
                <select
                  value={selectedQuarter}
                  onChange={(event) => {
                    const value = String(event.target.value || "").toUpperCase() as QuarterOption;
                    if (!DEFAULT_QUARTERS.includes(value)) return;
                    setSelectedQuarter(value);
                    writeStorage(STORAGE_KEYS.quarter, value);
                  }}
                  className="h-14 w-full rounded-2xl border border-emerald-400/80 bg-white/80 px-4 text-lg font-medium text-slate-800 outline-none ring-emerald-400 transition focus:ring-2 md:text-3xl"
                >
                  {DEFAULT_QUARTERS.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-2 block text-sm font-bold uppercase tracking-wide text-slate-700">Filing Type</label>
                <select
                  value={selectedFilingType}
                  onChange={(event) => {
                    const value = event.target.value === "Revised" ? "Revised" : "Original";
                    setSelectedFilingType(value);
                    writeStorage(STORAGE_KEYS.filingType, value === "Revised" ? "Correction" : "Original");
                  }}
                  className="h-14 w-full rounded-2xl border border-cyan-300/90 bg-white/80 px-4 text-lg font-medium text-slate-800 outline-none ring-cyan-400 transition focus:ring-2 md:text-3xl"
                >
                  <option value="Original">Original</option>
                  <option value="Revised">Revised</option>
                </select>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={saveSelection}
                disabled={saving || erasing || !selectedYear}
                className="h-12 rounded-2xl bg-gradient-to-r from-blue-500 to-blue-700 px-6 text-sm font-bold text-white shadow-[0_8px_18px_-8px_rgba(37,99,235,0.85)] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving ? "Saving..." : "Save"}
              </button>
              <button
                type="button"
                onClick={loadSelection}
                disabled={loadingSelection || erasing || !selectedYear}
                className="h-12 rounded-2xl bg-white/60 px-6 text-sm font-bold text-slate-200 shadow-[0_8px_18px_-8px_rgba(15,23,42,0.35)] transition hover:bg-white/70 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loadingSelection ? "Loading..." : "Load"}
              </button>
              <button
                type="button"
                onClick={eraseSelection}
                disabled={saving || loadingSelection || erasing}
                className="h-12 rounded-2xl bg-gradient-to-r from-pink-500 to-rose-500 px-6 text-sm font-bold text-white shadow-[0_8px_18px_-8px_rgba(225,29,72,0.9)] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {erasing ? "Erasing..." : "Erase"}
              </button>
            </div>

            {message ? (
              <div className="mt-3">{renderMessageBox(message)}</div>
            ) : null}

            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <div className="rounded-2xl border border-cyan-300 bg-cyan-100/55 p-4">
                <p className="text-sm font-bold text-cyan-700">{selectedFormType} setups</p>
                <p className="mt-2 text-2xl font-black text-slate-900">{setupsLoading ? "-" : selectedFormSetups.length}</p>
              </div>
              <div className="rounded-2xl border border-emerald-300 bg-emerald-100/55 p-4">
                <p className="text-sm font-bold text-emerald-700">Matched ({selectedQuarter} / {selectedFilingType})</p>
                <p className="mt-2 text-2xl font-black text-slate-900">{setupsLoading ? "-" : contextSetups.length}</p>
              </div>
              <div className="rounded-2xl border border-slate-800 bg-white/60 p-4">
                <p className="text-sm font-bold text-fuchsia-700">Loaded Filing ID</p>
                <p className="mt-2 truncate text-2xl font-black text-slate-900">{activeSetup?.filing_id || "Not loaded"}</p>
              </div>
            </div>

            {selectedFormType === "26Q" ? render26QWorkspace() : null}
          </section>
        ) : null}
      </div>

      {popupOpen ? (
        <div className="fixed bottom-5 right-5 z-50 w-[300px] rounded-2xl border border-slate-700 bg-slate-950/95 p-3 shadow-2xl">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-200">Action Processing</p>
            <button
              type="button"
              onClick={() => setPopupOpen(false)}
              className="rounded-md border border-slate-600 px-2 py-0.5 text-[10px] font-semibold text-slate-300 hover:bg-slate-800"
            >
              Close
            </button>
          </div>
          <p className="mb-2 text-[11px] text-slate-400">Progress shown only for Save, Load and Erase.</p>
          {(["save", "load", "erase"] as ActionKey[]).map((action) => (
            <div key={action} className="mb-2 last:mb-0">
              <div className="mb-1 flex items-center justify-between">
                <span className={`text-xs font-semibold ${lastAction === action ? "text-cyan-200" : "text-slate-300"}`}>
                  {ACTION_LABELS[action]}
                </span>
                <span className={`text-xs font-bold ${lastAction === action ? "text-cyan-200" : "text-slate-300"}`}>
                  {progress[action]}%
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full rounded-full transition-all duration-200 ${
                    action === "save"
                      ? "bg-gradient-to-r from-sky-500 to-blue-500"
                      : action === "load"
                        ? "bg-gradient-to-r from-violet-500 to-fuchsia-500"
                        : "bg-gradient-to-r from-pink-500 to-rose-500"
                  }`}
                  style={{ width: `${progress[action]}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
