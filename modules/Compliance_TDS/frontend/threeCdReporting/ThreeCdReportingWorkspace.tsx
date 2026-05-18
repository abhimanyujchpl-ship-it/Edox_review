import { useEffect, useMemo, useRef, useState } from "react";
import api from "../../../../platform/frontend/src/lib/api";
import { form3cdApi } from "./api";
import { CLAUSE21B_SUBSECTIONS, FORM3CD_HEADER_BADGES, FORM3CD_STATUSES, FORM3CD_TABS } from "./constants";
import type {
  Clause21bPayload,
  Clause21bRow,
  Clause26Payload,
  Clause26Row,
  Clause34Payload,
  Clause34ReturnDetailRow,
  Clause34TdsSummaryRow,
  Form3cdAuditRow,
  Form3cdBundle,
  Form3cdClauseKey,
  Form3cdManifest,
  Form3cdStatus,
  Form3cdSourceType,
} from "./types";
import "./three-cd-reporting.css";

type CompanyOption = {
  id: number;
  display_name: string;
  tally_company_name: string;
  is_active: boolean;
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_NAME_KEY = "selected_company_name";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const CSV_ACCEPT = ".csv,text/csv";

function getStoredCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function deriveAssessmentYear(fy: string): string {
  const clean = String(fy || "").replace(/\s+/g, "");
  const m = clean.match(/^(\d{4})-(\d{2}|\d{4})$/);
  if (!m) return "";
  const start = Number(m[1]);
  const ayStart = start + 1;
  return `${ayStart}-${String(ayStart + 1).slice(-2)}`;
}

function toNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

function parseSimpleCsv(text: string): Array<Record<string, string>> {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map((item) => item.trim());
  const rows: Array<Record<string, string>> = [];
  for (const line of lines.slice(1)) {
    const parts = line.split(",").map((item) => item.trim());
    const row: Record<string, string> = {};
    headers.forEach((header, idx) => {
      row[header] = parts[idx] || "";
    });
    rows.push(row);
  }
  return rows;
}

function sourceTypeOf(value: unknown): Form3cdSourceType {
  return String(value || "").toUpperCase() === "MANUAL" ? "MANUAL" : "AUTO";
}

export default function ThreeCdReportingWorkspace() {
  const [manifest, setManifest] = useState<Form3cdManifest | null>(null);
  const [bundle, setBundle] = useState<Form3cdBundle | null>(null);
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(getStoredCompanyId());
  const [financialYear, setFinancialYear] = useState("");
  const [assessmentYear, setAssessmentYear] = useState("");
  const [targetStatus, setTargetStatus] = useState<Form3cdStatus>("Locked");
  const [activeTab, setActiveTab] = useState<Form3cdClauseKey>("34");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dirtyTabs, setDirtyTabs] = useState<Record<Form3cdClauseKey, boolean>>({ "34": false, "21B": false, "26": false });
  const [auditRows, setAuditRows] = useState<Form3cdAuditRow[]>([]);
  const [showAudit, setShowAudit] = useState(false);

  const clause34CsvRef = useRef<HTMLInputElement | null>(null);
  const clause34ReturnCsvRef = useRef<HTMLInputElement | null>(null);
  const clause21CsvRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const clause26CsvRef = useRef<HTMLInputElement | null>(null);

  const selectedCompany = useMemo(
    () => companies.find((row) => row.id === selectedCompanyId) || null,
    [companies, selectedCompanyId],
  );

  const permissions = bundle?.meta?.permissions || manifest?.permissions;
  const status = bundle?.meta?.status || "Draft";
  const isReadOnly =
    status === "Finalized" ||
    (status === "Locked" && !(permissions?.is_admin ?? false)) ||
    !(permissions?.can_edit ?? false);

  useEffect(() => {
    loadManifest();
    loadCompanies();
  }, []);

  useEffect(() => {
    if (!financialYear && manifest?.financial_year_options?.length) {
      const first = manifest.financial_year_options[0];
      setFinancialYear(first);
      setAssessmentYear(deriveAssessmentYear(first));
    }
  }, [manifest, financialYear]);

  useEffect(() => {
    if (financialYear) {
      setAssessmentYear(deriveAssessmentYear(financialYear));
    }
  }, [financialYear]);

  useEffect(() => {
    if (!selectedCompanyId) return;
    const selectedCompanyName = String(selectedCompany?.display_name || selectedCompany?.tally_company_name || "").trim();
    localStorage.setItem(SELECTED_COMPANY_KEY, String(selectedCompanyId));
    if (selectedCompanyName) {
      localStorage.setItem(SELECTED_COMPANY_NAME_KEY, selectedCompanyName);
    } else {
      localStorage.removeItem(SELECTED_COMPANY_NAME_KEY);
    }
    window.dispatchEvent(new CustomEvent(SELECTED_COMPANY_EVENT, { detail: { companyId: selectedCompanyId, companyName: selectedCompanyName || null } }));
  }, [selectedCompany, selectedCompanyId]);

  async function loadManifest() {
    try {
      const data = await form3cdApi.manifest();
      setManifest(data);
      if (data.financial_year_options?.length > 0) {
        const first = data.financial_year_options[0];
        setFinancialYear((prev) => prev || first);
        setAssessmentYear((prev) => prev || deriveAssessmentYear(first));
      }
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to load Form 3CD manifest.");
    }
  }

  async function loadCompanies() {
    try {
      const response = await api.get<CompanyOption[]>("/companies");
      const rows = response.data || [];
      setCompanies(rows);
      if (!selectedCompanyId && rows.length > 0) {
        const active = rows.find((item) => item.is_active);
        setSelectedCompanyId(active?.id || rows[0].id);
      }
    } catch {
      setCompanies([]);
    }
  }

  async function loadBundle(forceRefresh = false) {
    if (!selectedCompanyId || !financialYear) {
      setError("Entity and Financial Year are mandatory.");
      return;
    }
    setLoading(true);
    setError("");
    setMessage("");
    try {
      const data = await form3cdApi.load({
        financial_year: financialYear,
        assessment_year: assessmentYear || undefined,
        force_refresh: forceRefresh,
      });
      setBundle(data);
      setDirtyTabs({ "34": false, "21B": false, "26": false });
      setMessage(forceRefresh ? "Data refreshed from source." : "Data loaded.");
      await loadAudit();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Failed to load Form 3CD data.");
    } finally {
      setLoading(false);
    }
  }

  async function loadAudit() {
    if (!financialYear) return;
    try {
      const data = await form3cdApi.audit({ financial_year: financialYear, limit: 200 });
      setAuditRows(data.rows || []);
    } catch {
      setAuditRows([]);
    }
  }

  function markDirty(tab: Form3cdClauseKey) {
    setDirtyTabs((prev) => ({ ...prev, [tab]: true }));
  }

  function setClause34Payload(next: Clause34Payload) {
    setBundle((prev) => (prev ? { ...prev, clause34: next } : prev));
    markDirty("34");
  }

  function setClause21bPayload(next: Clause21bPayload) {
    setBundle((prev) => (prev ? { ...prev, clause21b: next } : prev));
    markDirty("21B");
  }

  function setClause26Payload(next: Clause26Payload) {
    setBundle((prev) => (prev ? { ...prev, clause26: next } : prev));
    markDirty("26");
  }

  async function saveActiveTab() {
    if (!bundle) {
      setError("Load data before saving.");
      return;
    }
    if (!selectedCompanyId || !financialYear) {
      setError("Entity and Financial Year are mandatory.");
      return;
    }
    if (!(permissions?.can_edit ?? false)) {
      setError("You do not have permission to edit this report.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (activeTab === "34") {
        await form3cdApi.saveFromPayload({
          financial_year: financialYear,
          assessment_year: assessmentYear || undefined,
          clause_no: "34",
          payload: bundle.clause34 as unknown as Record<string, unknown>,
        });
      } else if (activeTab === "21B") {
        await form3cdApi.saveFromPayload({
          financial_year: financialYear,
          assessment_year: assessmentYear || undefined,
          clause_no: "21B",
          payload: bundle.clause21b as unknown as Record<string, unknown>,
        });
      } else {
        await form3cdApi.saveFromPayload({
          financial_year: financialYear,
          assessment_year: assessmentYear || undefined,
          clause_no: "26",
          payload: bundle.clause26 as unknown as Record<string, unknown>,
        });
      }
      setMessage(`Clause ${activeTab} saved successfully.`);
      setDirtyTabs((prev) => ({ ...prev, [activeTab]: false }));
      await loadBundle(false);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Failed to save.");
    } finally {
      setBusy(false);
    }
  }

  async function refreshFromSource() {
    if (!selectedCompanyId || !financialYear) {
      setError("Entity and Financial Year are mandatory.");
      return;
    }
    if (!(permissions?.can_refresh ?? false)) {
      setError("You do not have permission to refresh.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await form3cdApi.refresh({
        financial_year: financialYear,
        assessment_year: assessmentYear || undefined,
        clause_no: activeTab,
      });
      setMessage(`Clause ${activeTab} refreshed. AUTO rows overwritten, MANUAL rows preserved.`);
      await loadBundle(false);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Refresh failed.");
    } finally {
      setBusy(false);
    }
  }

  async function exportExcel() {
    if (!selectedCompanyId || !financialYear) {
      setError("Entity and Financial Year are mandatory.");
      return;
    }
    if (!bundle?.meta?.clause_meta?.some((x) => Boolean(x.report_id))) {
      setError("Export allowed only after Save.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const blob = await form3cdApi.exportExcel({
        financial_year: financialYear,
        assessment_year: assessmentYear || undefined,
      });
      downloadBlob(blob, `Form3CD_${financialYear}.xlsx`);
      setMessage("Excel export generated.");
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Excel export failed.");
    } finally {
      setBusy(false);
    }
  }

  async function exportPdf() {
    if (!selectedCompanyId || !financialYear) {
      setError("Entity and Financial Year are mandatory.");
      return;
    }
    if (!bundle?.meta?.clause_meta?.some((x) => Boolean(x.report_id))) {
      setError("Export allowed only after Save.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const blob = await form3cdApi.exportPdf({
        financial_year: financialYear,
        assessment_year: assessmentYear || undefined,
      });
      downloadBlob(blob, `Form3CD_${financialYear}.pdf`);
      setMessage("PDF export generated.");
    } catch (err: any) {
      setError(err?.response?.data?.detail || "PDF export failed.");
    } finally {
      setBusy(false);
    }
  }

  async function finalizeReport() {
    if (!selectedCompanyId || !financialYear) {
      setError("Entity and Financial Year are mandatory.");
      return;
    }
    if (!(permissions?.can_finalize ?? false)) {
      setError("You do not have permission to finalize.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await form3cdApi.finalize({
        financial_year: financialYear,
        assessment_year: assessmentYear || undefined,
        target_status: targetStatus === "Finalized" ? "Finalized" : "Locked",
      });
      setMessage(`Report moved to ${targetStatus}.`);
      await loadBundle(false);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Finalize failed.");
    } finally {
      setBusy(false);
    }
  }

  async function unlockReport() {
    if (!selectedCompanyId || !financialYear) {
      setError("Entity and Financial Year are mandatory.");
      return;
    }
    if (!(permissions?.can_unlock ?? false)) {
      setError("Only admin can unlock.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await form3cdApi.unlock({
        financial_year: financialYear,
        assessment_year: assessmentYear || undefined,
      });
      setMessage("Report unlocked to Draft.");
      await loadBundle(false);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unlock failed.");
    } finally {
      setBusy(false);
    }
  }

  function setClause34Flag(key: "tcs_applicable" | "interest_liability", value: boolean) {
    if (!bundle) return;
    setClause34Payload({
      ...bundle.clause34,
      [key]: value,
    });
  }

  function updateClause34SummaryRow(index: number, key: keyof Clause34TdsSummaryRow, value: unknown) {
    if (!bundle) return;
    const rows = [...(bundle.clause34.tds_summary_rows || [])];
    const row = { ...(rows[index] || {}) };
    (row as Record<string, unknown>)[key] =
      typeof (row as Record<string, unknown>)[key] === "number" ? toNumber(value) : String(value ?? "");
    row.source_type = "MANUAL";
    rows[index] = row;
    setClause34Payload({ ...bundle.clause34, tds_summary_rows: rows });
  }

  function updateClause34ReturnRow(index: number, key: keyof Clause34ReturnDetailRow, value: unknown) {
    if (!bundle) return;
    const rows = [...(bundle.clause34.return_detail_rows || [])];
    const row = { ...(rows[index] || {}) };
    if (key === "return_accurate") {
      row.return_accurate = Boolean(value);
    } else {
      (row as Record<string, unknown>)[key] = String(value ?? "");
    }
    row.source_type = "MANUAL";
    rows[index] = row;
    setClause34Payload({ ...bundle.clause34, return_detail_rows: rows });
  }

  function addClause34SummaryRow() {
    if (!bundle) return;
    const rows = [...(bundle.clause34.tds_summary_rows || [])];
    rows.push({
      row_id: uid("34A-manual"),
      deductor_branch_division: "",
      tan: "",
      tds_section: "",
      nature_of_payment: "",
      total_payments_specified_nature: 0,
      sum_liable_to_tds: 0,
      specified_rate_sum_liable: 0,
      specified_rate_tds: 0,
      lower_rate_sum_liable: 0,
      lower_rate_tds: 0,
      tds_deducted_not_deposited: 0,
      source_type: "MANUAL",
    });
    setClause34Payload({ ...bundle.clause34, tds_summary_rows: rows });
  }

  function addClause34ReturnRow() {
    if (!bundle) return;
    const rows = [...(bundle.clause34.return_detail_rows || [])];
    rows.push({
      row_id: uid("34C-manual"),
      deductor_branch_division_collector: "",
      tan: "",
      form_no: "",
      quarter: "",
      due_date: "",
      date_of_filing: "",
      inaccurate_details: "",
      return_accurate: true,
      source_type: "MANUAL",
    });
    setClause34Payload({ ...bundle.clause34, return_detail_rows: rows });
  }

  function deleteClause34SummaryRow(index: number) {
    if (!bundle) return;
    const rows = [...(bundle.clause34.tds_summary_rows || [])];
    rows.splice(index, 1);
    setClause34Payload({ ...bundle.clause34, tds_summary_rows: rows });
  }

  function deleteClause34ReturnRow(index: number) {
    if (!bundle) return;
    const rows = [...(bundle.clause34.return_detail_rows || [])];
    rows.splice(index, 1);
    setClause34Payload({ ...bundle.clause34, return_detail_rows: rows });
  }

  function updateClause21bRow(subsection: string, index: number, key: keyof Clause21bRow, value: unknown) {
    if (!bundle) return;
    const subsectionRows = [...(bundle.clause21b.subsections[subsection] || [])];
    const row = { ...(subsectionRows[index] || {}) };
    (row as Record<string, unknown>)[key] =
      typeof (row as Record<string, unknown>)[key] === "number" ? toNumber(value) : String(value ?? "");
    row.source_type = "MANUAL";
    subsectionRows[index] = row;
    setClause21bPayload({
      ...bundle.clause21b,
      subsections: {
        ...bundle.clause21b.subsections,
        [subsection]: subsectionRows,
      },
    });
  }

  function addClause21bRow(subsection: string) {
    if (!bundle) return;
    const subsectionRows = [...(bundle.clause21b.subsections[subsection] || [])];
    subsectionRows.push({
      row_id: uid(`21B-${subsection}`),
      deductee_name: "",
      date_of_payment: "",
      expense_amount: 0,
      tds_done_if_any: 0,
      tds_deposited_if_any: 0,
      tds_section: "",
      nature_of_payment: "",
      address: "",
      city: "",
      state: "",
      pin_zip_code: "",
      pan_aadhaar: "",
      exception_type: "",
      source_type: "MANUAL",
    });
    setClause21bPayload({
      ...bundle.clause21b,
      subsections: {
        ...bundle.clause21b.subsections,
        [subsection]: subsectionRows,
      },
    });
  }

  function deleteClause21bRow(subsection: string, index: number) {
    if (!bundle) return;
    const subsectionRows = [...(bundle.clause21b.subsections[subsection] || [])];
    subsectionRows.splice(index, 1);
    setClause21bPayload({
      ...bundle.clause21b,
      subsections: {
        ...bundle.clause21b.subsections,
        [subsection]: subsectionRows,
      },
    });
  }

  function updateClause26Row(index: number, key: keyof Clause26Row, value: unknown) {
    if (!bundle) return;
    const rows = [...(bundle.clause26.rows || [])];
    const row = { ...(rows[index] || {}) };
    (row as Record<string, unknown>)[key] =
      typeof (row as Record<string, unknown>)[key] === "number" ? toNumber(value) : String(value ?? "");
    row.source_type = "MANUAL";
    rows[index] = row;
    setClause26Payload({ ...bundle.clause26, rows });
  }

  function addClause26Row() {
    if (!bundle) return;
    const rows = [...(bundle.clause26.rows || [])];
    rows.push({
      row_id: uid("26-manual"),
      nature_of_liability: "",
      opening_balance: 0,
      incurred_during_year: 0,
      paid_on_or_before_due_date: 0,
      paid_after_due_date: 0,
      unpaid_as_on_year_end: 0,
      allowable: 0,
      disallowable: 0,
      relevant_section: "",
      source_type: "MANUAL",
    });
    setClause26Payload({ ...bundle.clause26, rows });
  }

  function deleteClause26Row(index: number) {
    if (!bundle) return;
    const rows = [...(bundle.clause26.rows || [])];
    rows.splice(index, 1);
    setClause26Payload({ ...bundle.clause26, rows });
  }

  async function importCsvForClause34Summary(file: File) {
    const text = await file.text();
    const parsed = parseSimpleCsv(text);
    if (!bundle || parsed.length === 0) return;
    const nextRows: Clause34TdsSummaryRow[] = parsed.map((row) => ({
      row_id: uid("34A-import"),
      deductor_branch_division: String(row.deductor_branch_division || row["Deductor / Branch / Division"] || ""),
      tan: String(row.tan || row.TAN || ""),
      tds_section: String(row.tds_section || row["TDS Section"] || ""),
      nature_of_payment: String(row.nature_of_payment || row["Nature of Payment"] || ""),
      total_payments_specified_nature: toNumber(row.total_payments_specified_nature || row["Total Payments of Specified Nature"]),
      sum_liable_to_tds: toNumber(row.sum_liable_to_tds || row["Sum Liable to TDS"]),
      specified_rate_sum_liable: toNumber(row.specified_rate_sum_liable || row["TDS at Specified Rate - Sum Liable"]),
      specified_rate_tds: toNumber(row.specified_rate_tds || row["TDS at Specified Rate - TDS"]),
      lower_rate_sum_liable: toNumber(row.lower_rate_sum_liable || row["TDS at Lower Rate - Sum Liable"]),
      lower_rate_tds: toNumber(row.lower_rate_tds || row["TDS at Lower Rate - TDS"]),
      tds_deducted_not_deposited: toNumber(row.tds_deducted_not_deposited || row["TDS Deducted but Not Deposited"]),
      source_type: "MANUAL",
    }));
    setClause34Payload({
      ...bundle.clause34,
      tds_summary_rows: [...(bundle.clause34.tds_summary_rows || []), ...nextRows],
    });
    setMessage(`Imported ${nextRows.length} manual rows into Clause 34 summary.`);
  }

  async function importCsvForClause34Return(file: File) {
    const text = await file.text();
    const parsed = parseSimpleCsv(text);
    if (!bundle || parsed.length === 0) return;
    const nextRows: Clause34ReturnDetailRow[] = parsed.map((row) => ({
      row_id: uid("34C-import"),
      deductor_branch_division_collector: String(row.deductor_branch_division_collector || row["Deductor/Branch/Division/Collector"] || ""),
      tan: String(row.tan || row.TAN || ""),
      form_no: String(row.form_no || row["Form No."] || ""),
      quarter: String(row.quarter || row.Quarter || ""),
      due_date: String(row.due_date || row["Due Date"] || ""),
      date_of_filing: String(row.date_of_filing || row["Date of Filing"] || ""),
      inaccurate_details: String(row.inaccurate_details || row["If Return is Inaccurate, Details"] || ""),
      return_accurate: String(row.return_accurate || row["Return Accurate?"] || "Yes").toLowerCase() !== "no",
      source_type: "MANUAL",
    }));
    setClause34Payload({
      ...bundle.clause34,
      return_detail_rows: [...(bundle.clause34.return_detail_rows || []), ...nextRows],
    });
    setMessage(`Imported ${nextRows.length} manual rows into Clause 34 return details.`);
  }

  async function importCsvForClause21b(subsection: string, file: File) {
    const text = await file.text();
    const parsed = parseSimpleCsv(text);
    if (!bundle || parsed.length === 0) return;
    const nextRows: Clause21bRow[] = parsed.map((row) => ({
      row_id: uid(`21B-${subsection}-import`),
      deductee_name: String(row.deductee_name || row["Deductee Name"] || ""),
      date_of_payment: String(row.date_of_payment || row["Date of Payment"] || ""),
      expense_amount: toNumber(row.expense_amount || row["Expense Amount"]),
      tds_done_if_any: toNumber(row.tds_done_if_any || row["TDS Done, If Any"]),
      tds_deposited_if_any: toNumber(row.tds_deposited_if_any || row["TDS Deposited, If Any"]),
      tds_section: String(row.tds_section || row["TDS Section"] || ""),
      nature_of_payment: String(row.nature_of_payment || row["Nature of Payment"] || ""),
      address: String(row.address || row.Address || ""),
      city: String(row.city || row.City || ""),
      state: String(row.state || row.State || ""),
      pin_zip_code: String(row.pin_zip_code || row["PIN / ZIP Code"] || ""),
      pan_aadhaar: String(row.pan_aadhaar || row["PAN / Aadhaar"] || ""),
      exception_type: String(row.exception_type || ""),
      source_type: "MANUAL",
    }));
    setClause21bPayload({
      ...bundle.clause21b,
      subsections: {
        ...bundle.clause21b.subsections,
        [subsection]: [...(bundle.clause21b.subsections[subsection] || []), ...nextRows],
      },
    });
    setMessage(`Imported ${nextRows.length} manual rows into ${subsection}.`);
  }

  async function importCsvForClause26(file: File) {
    const text = await file.text();
    const parsed = parseSimpleCsv(text);
    if (!bundle || parsed.length === 0) return;
    const nextRows: Clause26Row[] = parsed.map((row) => ({
      row_id: uid("26-import"),
      nature_of_liability: String(row.nature_of_liability || row["Nature of Liability"] || ""),
      opening_balance: toNumber(row.opening_balance || row["Opening Balance"]),
      incurred_during_year: toNumber(row.incurred_during_year || row["Incurred During Year"]),
      paid_on_or_before_due_date: toNumber(row.paid_on_or_before_due_date || row["Paid On or Before Due Date"]),
      paid_after_due_date: toNumber(row.paid_after_due_date || row["Paid After Due Date"]),
      unpaid_as_on_year_end: toNumber(row.unpaid_as_on_year_end || row["Unpaid as on Year End"]),
      allowable: toNumber(row.allowable || row.Allowable),
      disallowable: toNumber(row.disallowable || row.Disallowable),
      relevant_section: String(row.relevant_section || row["Relevant Section"] || ""),
      source_type: "MANUAL",
    }));
    setClause26Payload({
      ...bundle.clause26,
      rows: [...(bundle.clause26.rows || []), ...nextRows],
    });
    setMessage(`Imported ${nextRows.length} manual rows into Clause 26.`);
  }

  const clause34Totals = useMemo(() => {
    const rows = bundle?.clause34?.tds_summary_rows || [];
    return {
      total_payments_specified_nature: rows.reduce((sum, row) => sum + toNumber(row.total_payments_specified_nature), 0),
      sum_liable_to_tds: rows.reduce((sum, row) => sum + toNumber(row.sum_liable_to_tds), 0),
      specified_rate_sum_liable: rows.reduce((sum, row) => sum + toNumber(row.specified_rate_sum_liable), 0),
      specified_rate_tds: rows.reduce((sum, row) => sum + toNumber(row.specified_rate_tds), 0),
      lower_rate_sum_liable: rows.reduce((sum, row) => sum + toNumber(row.lower_rate_sum_liable), 0),
      lower_rate_tds: rows.reduce((sum, row) => sum + toNumber(row.lower_rate_tds), 0),
      tds_deducted_not_deposited: rows.reduce((sum, row) => sum + toNumber(row.tds_deducted_not_deposited), 0),
    };
  }, [bundle?.clause34?.tds_summary_rows]);

  const clause26Totals = useMemo(() => {
    const rows = bundle?.clause26?.rows || [];
    return {
      opening_balance: rows.reduce((sum, row) => sum + toNumber(row.opening_balance), 0),
      incurred_during_year: rows.reduce((sum, row) => sum + toNumber(row.incurred_during_year), 0),
      paid_on_or_before_due_date: rows.reduce((sum, row) => sum + toNumber(row.paid_on_or_before_due_date), 0),
      paid_after_due_date: rows.reduce((sum, row) => sum + toNumber(row.paid_after_due_date), 0),
      unpaid_as_on_year_end: rows.reduce((sum, row) => sum + toNumber(row.unpaid_as_on_year_end), 0),
      allowable: rows.reduce((sum, row) => sum + toNumber(row.allowable), 0),
      disallowable: rows.reduce((sum, row) => sum + toNumber(row.disallowable), 0),
    };
  }, [bundle?.clause26?.rows]);

  const totalClause21Rows = useMemo(() => {
    if (!bundle) return 0;
    return CLAUSE21B_SUBSECTIONS.reduce((sum, subsection) => sum + (bundle.clause21b.subsections[subsection.key]?.length || 0), 0);
  }, [bundle]);

  return (
    <div className="form3cd-shell">
      <div className="form3cd-hero">
        <div className="form3cd-hero-header">
          <div>
            <div className="form3cd-title">Form 3CD Reporting</div>
            <div className="form3cd-subtitle">Clause 34, Clause 21(b), and Clause 26 with clause-wise persistence, audit trail, and export pack.</div>
          </div>
          <div className="form3cd-badges">
            {FORM3CD_HEADER_BADGES.map((badge) => (
              <span key={badge.label} className={`form3cd-badge ${badge.tone}`}>
                {badge.label}
              </span>
            ))}
          </div>
        </div>

        <div className="form3cd-controls">
          <div className="form3cd-filter-grid">
            <div className="form3cd-field">
              <label>Entity</label>
              <select value={selectedCompanyId || ""} onChange={(e) => setSelectedCompanyId(Number(e.target.value) || null)}>
                <option value="">Select Entity</option>
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.display_name || company.tally_company_name || `Entity ${company.id}`}
                  </option>
                ))}
              </select>
            </div>
            <div className="form3cd-field">
              <label>Financial Year</label>
              <select value={financialYear} onChange={(e) => setFinancialYear(e.target.value)}>
                <option value="">Select FY</option>
                {(manifest?.financial_year_options || []).map((fy) => (
                  <option key={fy} value={fy}>
                    {fy}
                  </option>
                ))}
              </select>
            </div>
            <div className="form3cd-field">
              <label>Assessment Year</label>
              <input value={assessmentYear} readOnly />
            </div>
            <div className="form3cd-field">
              <label>Tax Audit Status</label>
              <select value={targetStatus} onChange={(e) => setTargetStatus(e.target.value as Form3cdStatus)}>
                {FORM3CD_STATUSES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form3cd-actions">
            <button className="form3cd-btn primary" onClick={() => loadBundle(false)} disabled={loading || busy}>
              {loading ? "Loading..." : "Load Data"}
            </button>
            <button className="form3cd-btn" onClick={saveActiveTab} disabled={busy || loading || !bundle}>
              Save
            </button>
            <button className="form3cd-btn" onClick={refreshFromSource} disabled={busy || loading || !bundle}>
              Refresh from Source
            </button>
            <button className="form3cd-btn" onClick={exportExcel} disabled={busy || loading}>
              Export Excel
            </button>
            <button className="form3cd-btn" onClick={exportPdf} disabled={busy || loading}>
              Export PDF
            </button>
            <button className="form3cd-btn warn" onClick={finalizeReport} disabled={busy || loading || !(permissions?.can_finalize ?? false)}>
              Finalize
            </button>
            <button className="form3cd-btn locked" onClick={unlockReport} disabled={busy || loading || !(permissions?.can_unlock ?? false)}>
              Unlock
            </button>
            <button className="form3cd-btn" onClick={() => setShowAudit((prev) => !prev)}>
              {showAudit ? "Hide Audit" : "Audit Trail"}
            </button>
          </div>

          <div className={`form3cd-status-pill ${status}`}>Current Status: {status}</div>

          {dirtyTabs[activeTab] ? <div className="form3cd-activity">Unsaved changes on active tab. Save before exporting/finalizing.</div> : null}
          {message ? <div className="form3cd-activity">{message}</div> : null}
          {error ? <div className="form3cd-activity" style={{ borderColor: "#fecaca", background: "#fff1f2", color: "#9f1239" }}>{error}</div> : null}
        </div>
      </div>

      <div className="form3cd-tabs">
        {FORM3CD_TABS.map((tab) => (
          <button key={tab.key} className={`form3cd-tab ${activeTab === tab.key ? "active" : ""}`} onClick={() => setActiveTab(tab.key)}>
            {tab.label}
          </button>
        ))}
      </div>

      {!bundle ? (
        <div className="form3cd-card">
          <div className="form3cd-card-title">Start With Load Data</div>
          <p className="text-xs text-slate-600">Select entity and financial year, then click <b>Load Data</b> to fetch saved rows or compute from accounting + TRACES sources.</p>
        </div>
      ) : null}

      {bundle && activeTab === "34" ? (
        <div className="form3cd-card">
          <div className="form3cd-card-title">Clause 34 - TDS/TCS Reporting</div>
          {isReadOnly ? <div className="form3cd-activity">This report is read-only in current status/role.</div> : null}
          <fieldset disabled={isReadOnly} style={{ border: 0, margin: 0, padding: 0 }}>
          <div className="form3cd-meta-panel">
            <label>
              <input type="checkbox" checked={Boolean(bundle.clause34.tcs_applicable)} onChange={(e) => setClause34Flag("tcs_applicable", e.target.checked)} /> Whether TCS is applicable?
            </label>
            <label>
              <input type="checkbox" checked={Boolean(bundle.clause34.interest_liability)} onChange={(e) => setClause34Flag("interest_liability", e.target.checked)} /> Interest liability u/s 201(1A)?
            </label>
            <div className="text-xs text-slate-600">Rows: {(bundle.clause34.tds_summary_rows || []).length} summary, {(bundle.clause34.return_detail_rows || []).length} return-detail</div>
          </div>

          <div className="mb-2 flex flex-wrap gap-2">
            <button className="form3cd-btn" onClick={addClause34SummaryRow}>Add Manual Summary Row</button>
            <button className="form3cd-btn" onClick={() => clause34CsvRef.current?.click()}>Import Summary CSV</button>
            <input ref={clause34CsvRef} type="file" accept={CSV_ACCEPT} style={{ display: "none" }} onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) importCsvForClause34Summary(file);
              e.currentTarget.value = "";
            }} />
          </div>

          <div className="form3cd-grid-wrap">
            <table className="form3cd-grid">
              <thead>
                <tr>
                  <th className="frozen">Deductor / Branch / Division</th>
                  <th>TAN</th>
                  <th>TDS Section</th>
                  <th>Nature of Payment</th>
                  <th>Total Payments</th>
                  <th>Sum Liable</th>
                  <th>Specified Rate Sum</th>
                  <th>Specified Rate TDS</th>
                  <th>Lower Rate Sum</th>
                  <th>Lower Rate TDS</th>
                  <th>TDS Deducted Not Deposited</th>
                  <th>Source</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {(bundle.clause34.tds_summary_rows || []).map((row, idx) => (
                  <tr key={row.row_id || idx}>
                    <td className="frozen"><input value={row.deductor_branch_division || ""} onChange={(e) => updateClause34SummaryRow(idx, "deductor_branch_division", e.target.value)} /></td>
                    <td><input value={row.tan || ""} onChange={(e) => updateClause34SummaryRow(idx, "tan", e.target.value)} /></td>
                    <td><input value={row.tds_section || ""} onChange={(e) => updateClause34SummaryRow(idx, "tds_section", e.target.value)} /></td>
                    <td><input value={row.nature_of_payment || ""} onChange={(e) => updateClause34SummaryRow(idx, "nature_of_payment", e.target.value)} /></td>
                    <td><input value={row.total_payments_specified_nature ?? 0} onChange={(e) => updateClause34SummaryRow(idx, "total_payments_specified_nature", e.target.value)} /></td>
                    <td><input value={row.sum_liable_to_tds ?? 0} onChange={(e) => updateClause34SummaryRow(idx, "sum_liable_to_tds", e.target.value)} /></td>
                    <td><input value={row.specified_rate_sum_liable ?? 0} onChange={(e) => updateClause34SummaryRow(idx, "specified_rate_sum_liable", e.target.value)} /></td>
                    <td><input value={row.specified_rate_tds ?? 0} onChange={(e) => updateClause34SummaryRow(idx, "specified_rate_tds", e.target.value)} /></td>
                    <td><input value={row.lower_rate_sum_liable ?? 0} onChange={(e) => updateClause34SummaryRow(idx, "lower_rate_sum_liable", e.target.value)} /></td>
                    <td><input value={row.lower_rate_tds ?? 0} onChange={(e) => updateClause34SummaryRow(idx, "lower_rate_tds", e.target.value)} /></td>
                    <td><input value={row.tds_deducted_not_deposited ?? 0} onChange={(e) => updateClause34SummaryRow(idx, "tds_deducted_not_deposited", e.target.value)} /></td>
                    <td>{sourceTypeOf(row.source_type)}</td>
                    <td><button className="form3cd-btn" onClick={() => deleteClause34SummaryRow(idx)} disabled={sourceTypeOf(row.source_type) !== "MANUAL"}>Delete</button></td>
                  </tr>
                ))}
                <tr className="form3cd-total-row">
                  <td className="frozen">TOTAL</td>
                  <td colSpan={3}></td>
                  <td>{clause34Totals.total_payments_specified_nature.toFixed(2)}</td>
                  <td>{clause34Totals.sum_liable_to_tds.toFixed(2)}</td>
                  <td>{clause34Totals.specified_rate_sum_liable.toFixed(2)}</td>
                  <td>{clause34Totals.specified_rate_tds.toFixed(2)}</td>
                  <td>{clause34Totals.lower_rate_sum_liable.toFixed(2)}</td>
                  <td>{clause34Totals.lower_rate_tds.toFixed(2)}</td>
                  <td>{clause34Totals.tds_deducted_not_deposited.toFixed(2)}</td>
                  <td colSpan={2}></td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="my-3 flex flex-wrap gap-2">
            <button className="form3cd-btn" onClick={addClause34ReturnRow}>Add Manual Return Row</button>
            <button className="form3cd-btn" onClick={() => clause34ReturnCsvRef.current?.click()}>Import Return CSV</button>
            <input ref={clause34ReturnCsvRef} type="file" accept={CSV_ACCEPT} style={{ display: "none" }} onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) importCsvForClause34Return(file);
              e.currentTarget.value = "";
            }} />
          </div>

          <div className="form3cd-grid-wrap">
            <table className="form3cd-grid">
              <thead>
                <tr>
                  <th className="frozen">Deductor/Branch/Division/Collector</th>
                  <th>TAN</th>
                  <th>Form No.</th>
                  <th>Quarter</th>
                  <th>Due Date</th>
                  <th>Date of Filing</th>
                  <th>If Return is Inaccurate, Details</th>
                  <th>Return Accurate?</th>
                  <th>Source</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {(bundle.clause34.return_detail_rows || []).map((row, idx) => (
                  <tr key={row.row_id || idx}>
                    <td className="frozen"><input value={row.deductor_branch_division_collector || ""} onChange={(e) => updateClause34ReturnRow(idx, "deductor_branch_division_collector", e.target.value)} /></td>
                    <td><input value={row.tan || ""} onChange={(e) => updateClause34ReturnRow(idx, "tan", e.target.value)} /></td>
                    <td><input value={row.form_no || ""} onChange={(e) => updateClause34ReturnRow(idx, "form_no", e.target.value)} /></td>
                    <td><input value={row.quarter || ""} onChange={(e) => updateClause34ReturnRow(idx, "quarter", e.target.value)} /></td>
                    <td><input value={row.due_date || ""} onChange={(e) => updateClause34ReturnRow(idx, "due_date", e.target.value)} /></td>
                    <td><input value={row.date_of_filing || ""} onChange={(e) => updateClause34ReturnRow(idx, "date_of_filing", e.target.value)} /></td>
                    <td className={!row.return_accurate ? "exception" : ""}><input value={row.inaccurate_details || ""} onChange={(e) => updateClause34ReturnRow(idx, "inaccurate_details", e.target.value)} /></td>
                    <td>
                      <select value={row.return_accurate ? "Yes" : "No"} onChange={(e) => updateClause34ReturnRow(idx, "return_accurate", e.target.value === "Yes")}>
                        <option value="Yes">Yes</option>
                        <option value="No">No</option>
                      </select>
                    </td>
                    <td>{sourceTypeOf(row.source_type)}</td>
                    <td><button className="form3cd-btn" onClick={() => deleteClause34ReturnRow(idx)} disabled={sourceTypeOf(row.source_type) !== "MANUAL"}>Delete</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </fieldset>
        </div>
      ) : null}

      {bundle && activeTab === "21B" ? (
        <div className="form3cd-card">
          <div className="form3cd-card-title">Clause 21(b) - Disallowances for Non-Compliance of TDS</div>
          <div className="form3cd-activity">Total exception rows: {totalClause21Rows}</div>
          {isReadOnly ? <div className="form3cd-activity">This report is read-only in current status/role.</div> : null}
          <fieldset disabled={isReadOnly} style={{ border: 0, margin: 0, padding: 0 }}>
          {CLAUSE21B_SUBSECTIONS.map((subsection) => {
            const rows = bundle.clause21b.subsections[subsection.key] || [];
            const subtotalExpense = rows.reduce((sum, row) => sum + toNumber(row.expense_amount), 0);
            return (
              <div key={subsection.key} className="mt-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-blue-900">{subsection.label}</div>
                  <div className="flex flex-wrap gap-2">
                    <button className="form3cd-btn" onClick={() => addClause21bRow(subsection.key)}>Add Manual Row</button>
                    <button className="form3cd-btn" onClick={() => clause21CsvRefs.current[subsection.key]?.click()}>Import CSV</button>
                    <input
                      ref={(el) => { clause21CsvRefs.current[subsection.key] = el; }}
                      type="file"
                      accept={CSV_ACCEPT}
                      style={{ display: "none" }}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) importCsvForClause21b(subsection.key, file);
                        e.currentTarget.value = "";
                      }}
                    />
                  </div>
                </div>

                <div className="form3cd-grid-wrap">
                  <table className="form3cd-grid">
                    <thead>
                      <tr>
                        <th className="frozen">Deductee Name</th>
                        <th>Date of Payment</th>
                        <th>Expense Amount</th>
                        <th>TDS Done</th>
                        <th>TDS Deposited</th>
                        <th>TDS Section</th>
                        <th>Nature of Payment</th>
                        <th>Address</th>
                        <th>City</th>
                        <th>State</th>
                        <th>PIN / ZIP</th>
                        <th>PAN / Aadhaar</th>
                        <th>Exception</th>
                        <th>Source</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, idx) => (
                        <tr key={row.row_id || idx}>
                          <td className="frozen"><input value={row.deductee_name || ""} onChange={(e) => updateClause21bRow(subsection.key, idx, "deductee_name", e.target.value)} /></td>
                          <td><input value={row.date_of_payment || ""} onChange={(e) => updateClause21bRow(subsection.key, idx, "date_of_payment", e.target.value)} /></td>
                          <td><input value={row.expense_amount ?? 0} onChange={(e) => updateClause21bRow(subsection.key, idx, "expense_amount", e.target.value)} /></td>
                          <td><input value={row.tds_done_if_any ?? 0} onChange={(e) => updateClause21bRow(subsection.key, idx, "tds_done_if_any", e.target.value)} /></td>
                          <td><input value={row.tds_deposited_if_any ?? 0} onChange={(e) => updateClause21bRow(subsection.key, idx, "tds_deposited_if_any", e.target.value)} /></td>
                          <td><input value={row.tds_section || ""} onChange={(e) => updateClause21bRow(subsection.key, idx, "tds_section", e.target.value)} /></td>
                          <td><input value={row.nature_of_payment || ""} onChange={(e) => updateClause21bRow(subsection.key, idx, "nature_of_payment", e.target.value)} /></td>
                          <td><input value={row.address || ""} onChange={(e) => updateClause21bRow(subsection.key, idx, "address", e.target.value)} /></td>
                          <td><input value={row.city || ""} onChange={(e) => updateClause21bRow(subsection.key, idx, "city", e.target.value)} /></td>
                          <td><input value={row.state || ""} onChange={(e) => updateClause21bRow(subsection.key, idx, "state", e.target.value)} /></td>
                          <td><input value={row.pin_zip_code || ""} onChange={(e) => updateClause21bRow(subsection.key, idx, "pin_zip_code", e.target.value)} /></td>
                          <td><input value={row.pan_aadhaar || ""} onChange={(e) => updateClause21bRow(subsection.key, idx, "pan_aadhaar", e.target.value)} /></td>
                          <td className={row.exception_type ? "exception" : "ok"}><input value={row.exception_type || ""} onChange={(e) => updateClause21bRow(subsection.key, idx, "exception_type", e.target.value)} /></td>
                          <td>{sourceTypeOf(row.source_type)}</td>
                          <td><button className="form3cd-btn" onClick={() => deleteClause21bRow(subsection.key, idx)} disabled={sourceTypeOf(row.source_type) !== "MANUAL"}>Delete</button></td>
                        </tr>
                      ))}
                      <tr className="form3cd-total-row">
                        <td className="frozen">Subtotal ({subsection.key})</td>
                        <td></td>
                        <td>{subtotalExpense.toFixed(2)}</td>
                        <td colSpan={12}></td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
          </fieldset>
        </div>
      ) : null}

      {bundle && activeTab === "26" ? (
        <div className="form3cd-card">
          <div className="form3cd-card-title">Clause 26 - Section 43B Reporting</div>
          {isReadOnly ? <div className="form3cd-activity">This report is read-only in current status/role.</div> : null}
          <fieldset disabled={isReadOnly} style={{ border: 0, margin: 0, padding: 0 }}>
          <div className="mb-2 flex flex-wrap gap-2">
            <button className="form3cd-btn" onClick={addClause26Row}>Add Manual Row</button>
            <button className="form3cd-btn" onClick={() => clause26CsvRef.current?.click()}>Import CSV</button>
            <input ref={clause26CsvRef} type="file" accept={CSV_ACCEPT} style={{ display: "none" }} onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) importCsvForClause26(file);
              e.currentTarget.value = "";
            }} />
          </div>
          <div className="form3cd-grid-wrap">
            <table className="form3cd-grid">
              <thead>
                <tr>
                  <th className="frozen">Nature of Liability</th>
                  <th>Opening Balance</th>
                  <th>Incurred During Year</th>
                  <th>Paid On or Before Due Date</th>
                  <th>Paid After Due Date</th>
                  <th>Unpaid as on Year End</th>
                  <th>Allowable</th>
                  <th>Disallowable</th>
                  <th>Relevant Section</th>
                  <th>Source</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {(bundle.clause26.rows || []).map((row, idx) => (
                  <tr key={row.row_id || idx}>
                    <td className="frozen"><input value={row.nature_of_liability || ""} onChange={(e) => updateClause26Row(idx, "nature_of_liability", e.target.value)} /></td>
                    <td><input value={row.opening_balance ?? 0} onChange={(e) => updateClause26Row(idx, "opening_balance", e.target.value)} /></td>
                    <td><input value={row.incurred_during_year ?? 0} onChange={(e) => updateClause26Row(idx, "incurred_during_year", e.target.value)} /></td>
                    <td><input value={row.paid_on_or_before_due_date ?? 0} onChange={(e) => updateClause26Row(idx, "paid_on_or_before_due_date", e.target.value)} /></td>
                    <td><input value={row.paid_after_due_date ?? 0} onChange={(e) => updateClause26Row(idx, "paid_after_due_date", e.target.value)} /></td>
                    <td><input value={row.unpaid_as_on_year_end ?? 0} onChange={(e) => updateClause26Row(idx, "unpaid_as_on_year_end", e.target.value)} /></td>
                    <td><input value={row.allowable ?? 0} onChange={(e) => updateClause26Row(idx, "allowable", e.target.value)} /></td>
                    <td className={toNumber(row.disallowable) > 0 ? "exception" : "ok"}><input value={row.disallowable ?? 0} onChange={(e) => updateClause26Row(idx, "disallowable", e.target.value)} /></td>
                    <td><input value={row.relevant_section || ""} onChange={(e) => updateClause26Row(idx, "relevant_section", e.target.value)} /></td>
                    <td>{sourceTypeOf(row.source_type)}</td>
                    <td><button className="form3cd-btn" onClick={() => deleteClause26Row(idx)} disabled={sourceTypeOf(row.source_type) !== "MANUAL"}>Delete</button></td>
                  </tr>
                ))}
                <tr className="form3cd-total-row">
                  <td className="frozen">TOTAL</td>
                  <td>{clause26Totals.opening_balance.toFixed(2)}</td>
                  <td>{clause26Totals.incurred_during_year.toFixed(2)}</td>
                  <td>{clause26Totals.paid_on_or_before_due_date.toFixed(2)}</td>
                  <td>{clause26Totals.paid_after_due_date.toFixed(2)}</td>
                  <td>{clause26Totals.unpaid_as_on_year_end.toFixed(2)}</td>
                  <td>{clause26Totals.allowable.toFixed(2)}</td>
                  <td>{clause26Totals.disallowable.toFixed(2)}</td>
                  <td colSpan={3}></td>
                </tr>
              </tbody>
            </table>
          </div>
          </fieldset>
        </div>
      ) : null}

      {showAudit ? (
        <div className="form3cd-audit">
          <div className="form3cd-audit-head">Audit Trail ({auditRows.length})</div>
          <div className="form3cd-audit-list">
            {auditRows.length === 0 ? (
              <div className="form3cd-audit-item">No audit events found for selected financial year.</div>
            ) : (
              auditRows.map((row) => (
                <div key={row.id} className="form3cd-audit-item">
                  <div className="font-semibold text-slate-700">{row.action} · Clause {row.clause_no}</div>
                  <div className="text-xs text-slate-500">{row.changed_by} · {row.changed_at || "-"}</div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
