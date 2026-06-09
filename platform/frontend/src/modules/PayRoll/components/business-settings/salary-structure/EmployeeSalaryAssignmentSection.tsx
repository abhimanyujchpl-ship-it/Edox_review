import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import * as XLSX from "xlsx";
import { Trash2 } from "lucide-react";

import {
  deleteEmployeeSalaryAssignment,
  exportEmployeeSalaryAssignments,
  fetchEmployeeSalaryAssignment,
  fetchEmployeeSalaryAssignmentOptions,
  fetchEmployeeSalaryAssignments,
  importEmployeeSalaryAssignments,
  parseSalaryStructureError,
  saveEmployeeSalaryAssignment,
} from "../../../api/businessSettingsApi";
import type {
  EmployeeSalaryAssignmentImportEnvelope,
  EmployeeSalaryAssignmentOptionEmployee,
  EmployeeSalaryAssignmentOptions,
  EmployeeSalaryAssignmentPayload,
  EmployeeSalaryAssignmentRecord,
} from "../../../types/salaryStructure";
import { exportCsv, exportExcel, type ExportColumn } from "../../../../../lib/export";
import { useToast } from "../../../../../contexts/ToastContext";
import { PayrollSelect, type PayrollSelectOption } from "../../PayrollSelect";
import { PayrollTablePagination, usePayrollPagination } from "../../PayrollTablePagination";

type AssignmentMode = "create" | "edit" | "view";

type AssignmentFormValues = {
  employee_id: string;
  salary_structure_id: string;
  fixed_monthly_salary: string;
  annual_ctc: string;
  annual_ctc_touched: boolean;
  pf_applicable: boolean;
  existing_pf_member: boolean;
  pf_deduct_on: "actual_salary" | "wage_ceiling";
  esi_applicable: boolean;
  disabled_employee: boolean;
  pt_applicable: boolean;
  work_state: string;
  tds_applicable: boolean;
  tax_regime: "old" | "new";
  pan_available: boolean;
  ot_applicable: boolean;
  payroll_start_month: string;
  effective_from: string;
  effective_to: string;
  status: "active" | "inactive";
};

type AssignmentImportPreview = {
  fileName: string;
  rows: Record<string, unknown>[];
  result: EmployeeSalaryAssignmentImportEnvelope;
};

type EmployeeSalaryAssignmentSectionProps = {
  entityId: number;
  readOnly?: boolean;
};

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const emptyOptions: EmployeeSalaryAssignmentOptions = {
  employees: [],
  salary_structures: [],
};

const emptyForm: AssignmentFormValues = {
  employee_id: "",
  salary_structure_id: "",
  fixed_monthly_salary: "",
  annual_ctc: "",
  annual_ctc_touched: false,
  pf_applicable: false,
  existing_pf_member: false,
  pf_deduct_on: "wage_ceiling",
  esi_applicable: false,
  disabled_employee: false,
  pt_applicable: false,
  work_state: "Karnataka",
  tds_applicable: false,
  tax_regime: "new",
  pan_available: true,
  ot_applicable: false,
  payroll_start_month: "",
  effective_from: "",
  effective_to: "",
  status: "active",
};

function formatCurrency(value?: number | null): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(Number(value || 0));
}

function formatBoolean(value: boolean): string {
  return value ? "Yes" : "No";
}

function formatMonth(value?: string | null): string {
  if (!value) return "-";
  const [year, month] = value.split("-");
  const date = new Date(Number(year), Number(month) - 1, 1);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

function formatDateTime(value?: string | null): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

function numberOrNull(value: string): number | null {
  const token = value.trim();
  if (!token) return null;
  const parsed = Number(token);
  return Number.isFinite(parsed) ? parsed : null;
}

function selectedEmployee(options: EmployeeSalaryAssignmentOptions, employeeId: string): EmployeeSalaryAssignmentOptionEmployee | null {
  return options.employees.find((employee) => String(employee.employee_id) === employeeId) || null;
}

function formFromRecord(record: EmployeeSalaryAssignmentRecord): AssignmentFormValues {
  return {
    employee_id: record.employee_id ? String(record.employee_id) : "",
    salary_structure_id: record.salary_structure_id ? String(record.salary_structure_id) : "",
    fixed_monthly_salary: record.fixed_monthly_salary === null || record.fixed_monthly_salary === undefined ? "" : String(record.fixed_monthly_salary),
    annual_ctc: record.annual_ctc === null || record.annual_ctc === undefined ? "" : String(record.annual_ctc),
    annual_ctc_touched: true,
    pf_applicable: record.pf_applicable,
    existing_pf_member: record.existing_pf_member,
    pf_deduct_on: record.pf_deduct_on || "wage_ceiling",
    esi_applicable: record.esi_applicable,
    disabled_employee: record.disabled_employee,
    pt_applicable: record.pt_applicable,
    work_state: record.work_state || "Karnataka",
    tds_applicable: record.tds_applicable,
    tax_regime: record.tax_regime || "new",
    pan_available: record.pan_available,
    ot_applicable: record.ot_applicable,
    payroll_start_month: record.payroll_start_month || "",
    effective_from: record.effective_from || "",
    effective_to: record.effective_to || "",
    status: record.status || "active",
  };
}

function payloadFromForm(values: AssignmentFormValues, entityId: number): EmployeeSalaryAssignmentPayload {
  const monthlySalary = numberOrNull(values.fixed_monthly_salary);
  const annualCtc = numberOrNull(values.annual_ctc);
  return {
    entity_id: entityId,
    employee_id: values.employee_id ? Number(values.employee_id) : null,
    salary_structure_id: values.salary_structure_id ? Number(values.salary_structure_id) : null,
    fixed_monthly_salary: monthlySalary,
    annual_ctc: annualCtc ?? (monthlySalary === null ? null : monthlySalary * 12),
    pf_applicable: values.pf_applicable,
    existing_pf_member: values.existing_pf_member,
    pf_deduct_on: values.pf_deduct_on,
    esi_applicable: values.esi_applicable,
    disabled_employee: values.disabled_employee,
    pt_applicable: values.pt_applicable,
    work_state: values.work_state.trim() || null,
    tds_applicable: values.tds_applicable,
    tax_regime: values.tax_regime,
    pan_available: values.pan_available,
    ot_applicable: values.ot_applicable,
    payroll_start_month: values.payroll_start_month || null,
    effective_from: values.effective_from || null,
    effective_to: values.effective_to || null,
    status: values.status,
  };
}

function validateForm(values: AssignmentFormValues): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!values.employee_id) errors.employee_id = "Employee Code is required.";
  if (!values.salary_structure_id) errors.salary_structure_id = "Salary Structure is required.";

  const monthlySalary = numberOrNull(values.fixed_monthly_salary);
  if (monthlySalary === null || monthlySalary <= 0) {
    errors.fixed_monthly_salary = "Fixed Monthly Salary is required.";
  }

  const annualCtc = numberOrNull(values.annual_ctc);
  if (values.annual_ctc.trim() && (annualCtc === null || annualCtc < 0)) {
    errors.annual_ctc = "Annual CTC must be zero or greater.";
  }

  if (!values.payroll_start_month) errors.payroll_start_month = "Payroll Start Month is required.";
  if (!values.effective_from) errors.effective_from = "Effective From Month is required.";
  for (const field of ["payroll_start_month", "effective_from", "effective_to"] as const) {
    if (values[field] && !MONTH_RE.test(values[field])) {
      errors[field] = "Month must be in YYYY-MM format.";
    }
  }
  if (values.effective_from && values.effective_to && values.effective_to < values.effective_from) {
    errors.effective_to = "Effective To cannot be before Effective From.";
  }
  return errors;
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="mt-1 text-[11px] text-red-600">{message}</p>;
}

function Toggle({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-primary-500/40"
      />
      <span>
        <span className="block text-xs font-medium text-slate-800">{label}</span>
        {description ? <span className="mt-0.5 block text-[11px] text-slate-500">{description}</span> : null}
      </span>
    </label>
  );
}

function DetailItem({ label, value }: { label: string; value: string | number | null | undefined }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-xs font-medium text-slate-800">{value || "-"}</p>
    </div>
  );
}

function ModalPortal({ children }: { children: ReactNode }) {
  if (typeof document === "undefined") return null;
  return createPortal(children, document.body);
}

export default function EmployeeSalaryAssignmentSection({ entityId, readOnly = false }: EmployeeSalaryAssignmentSectionProps) {
  const toast = useToast();
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const [assignments, setAssignments] = useState<EmployeeSalaryAssignmentRecord[]>([]);
  const [options, setOptions] = useState<EmployeeSalaryAssignmentOptions>(emptyOptions);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [modalMode, setModalMode] = useState<AssignmentMode | null>(null);
  const [selectedRecord, setSelectedRecord] = useState<EmployeeSalaryAssignmentRecord | null>(null);
  const [values, setValues] = useState<AssignmentFormValues>(emptyForm);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [deleteCandidate, setDeleteCandidate] = useState<EmployeeSalaryAssignmentRecord | null>(null);
  const [importPreview, setImportPreview] = useState<AssignmentImportPreview | null>(null);
  const [importSaving, setImportSaving] = useState(false);

  const tablePagination = usePayrollPagination(assignments);
  const employee = selectedEmployee(options, values.employee_id);
  const isView = modalMode === "view";
  const formDisabled = readOnly || isView || saving;

  const employeeOptions = useMemo<PayrollSelectOption[]>(() => options.employees.map((item) => ({
    value: item.employee_id,
    label: item.employee_name || item.employee_code,
    secondary: item.employee_code,
    note: [item.department_name, item.designation_name].filter(Boolean).join(" • "),
  })), [options.employees]);

  const structureOptions = useMemo<PayrollSelectOption[]>(() => options.salary_structures.map((item) => ({
    value: item.id,
    label: item.structure_name || item.structure_code || `Structure #${item.id}`,
    secondary: item.structure_code || undefined,
  })), [options.salary_structures]);

  async function loadData() {
    setLoading(true);
    setLoadError("");
    try {
      const [nextOptions, rows] = await Promise.all([
        fetchEmployeeSalaryAssignmentOptions(entityId),
        fetchEmployeeSalaryAssignments(entityId),
      ]);
      setOptions(nextOptions || emptyOptions);
      setAssignments(rows);
    } catch (error) {
      const parsed = parseSalaryStructureError(error, "Unable to load employee salary assignments.");
      setLoadError(parsed.message);
      setAssignments([]);
      setOptions(emptyOptions);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, [entityId]);

  function update<K extends keyof AssignmentFormValues>(field: K, value: AssignmentFormValues[K]) {
    setValues((previous) => {
      if (field === "fixed_monthly_salary") {
        const monthlySalary = numberOrNull(String(value));
        return {
          ...previous,
          fixed_monthly_salary: String(value),
          annual_ctc: previous.annual_ctc_touched || monthlySalary === null ? previous.annual_ctc : String(monthlySalary * 12),
        };
      }
      if (field === "annual_ctc") {
        return {
          ...previous,
          annual_ctc: String(value),
          annual_ctc_touched: true,
        };
      }
      return { ...previous, [field]: value };
    });
    setFieldErrors({});
  }

  function openCreate() {
    setSelectedRecord(null);
    setValues(emptyForm);
    setFieldErrors({});
    setModalMode("create");
  }

  async function openRecord(record: EmployeeSalaryAssignmentRecord, mode: AssignmentMode) {
    setSaving(true);
    setFieldErrors({});
    try {
      const detail = await fetchEmployeeSalaryAssignment(entityId, record.id);
      if (!detail) throw new Error("Employee salary assignment not found.");
      setSelectedRecord(detail);
      setValues(formFromRecord(detail));
      setModalMode(mode);
    } catch (error) {
      const parsed = parseSalaryStructureError(error, "Unable to load employee salary assignment.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  function closeModal() {
    setModalMode(null);
    setSelectedRecord(null);
    setFieldErrors({});
    setValues(emptyForm);
  }

  async function submit() {
    if (readOnly || isView) return;
    const errors = validateForm(values);
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      toast.error("Please fix validation errors before saving assignment.");
      return;
    }
    setSaving(true);
    try {
      const response = await saveEmployeeSalaryAssignment(payloadFromForm(values, entityId), selectedRecord?.id);
      toast.success(response.message || "Employee salary assignment saved successfully.");
      closeModal();
      await loadData();
    } catch (error) {
      const parsed = parseSalaryStructureError(error, "Unable to save employee salary assignment.");
      setFieldErrors(parsed.fieldErrors);
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteCandidate) return;
    setSaving(true);
    try {
      const response = await deleteEmployeeSalaryAssignment(entityId, deleteCandidate.id);
      toast.success(response.message || "Employee salary assignment deleted successfully.");
      setDeleteCandidate(null);
      await loadData();
    } catch (error) {
      const parsed = parseSalaryStructureError(error, "Unable to delete employee salary assignment.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function exportAssignments(format: "excel" | "csv") {
    try {
      const data = await exportEmployeeSalaryAssignments(entityId);
      const columns: Array<ExportColumn<Record<string, unknown>>> = data.columns.map((header) => ({
        header,
        value: (row) => row[header],
      }));
      if (format === "csv") {
        exportCsv("employee_salary_assignments", columns, data.rows);
      } else {
        exportExcel("employee_salary_assignments", columns, data.rows);
      }
      toast.success("Employee salary assignment export downloaded successfully.");
    } catch (error) {
      const parsed = parseSalaryStructureError(error, "Unable to export employee salary assignments.");
      toast.error(parsed.message);
    }
  }

  async function importAssignmentFile(file: File) {
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot import salary assignments.");
      return;
    }
    setImportSaving(true);
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: "array" });
      const sheetName = workbook.SheetNames[0];
      const sheet = sheetName ? workbook.Sheets[sheetName] : null;
      const rows = sheet ? XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: false }) : [];
      if (!rows.length) {
        toast.error("The selected import file has no rows.");
        return;
      }
      const result = await importEmployeeSalaryAssignments({ entity_id: entityId, rows, commit: false });
      setImportPreview({ fileName: file.name, rows, result });
      toast.success(result.message || "Employee salary assignment import preview completed.");
    } catch (error) {
      const parsed = parseSalaryStructureError(error, "Unable to preview employee salary assignment import.");
      toast.error(parsed.message);
    } finally {
      setImportSaving(false);
    }
  }

  async function commitImportPreview() {
    if (!importPreview) return;
    setImportSaving(true);
    try {
      const result = await importEmployeeSalaryAssignments({
        entity_id: entityId,
        rows: importPreview.rows,
        commit: true,
      });
      setImportPreview({ ...importPreview, result });
      await loadData();
      toast.success(result.message || "Employee salary assignment import completed.");
      if (!result.data.error_rows) {
        setImportPreview(null);
      }
    } catch (error) {
      const parsed = parseSalaryStructureError(error, "Unable to import employee salary assignments.");
      toast.error(parsed.message);
    } finally {
      setImportSaving(false);
    }
  }

  function downloadImportErrors() {
    if (!importPreview?.result.data.row_errors.length) return;
    const rows = importPreview.result.data.row_errors.map((row) => ({
      row_number: row.row_number || "",
      employee_code: row.employee_code || "",
      errors: row.errors.join("; "),
    }));
    exportCsv("employee_salary_assignment_import_errors", [
      { header: "Row Number", value: (row) => row.row_number },
      { header: "Employee Code", value: (row) => row.employee_code },
      { header: "Errors", value: (row) => row.errors },
    ], rows);
  }

  const inputClass =
    "mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100";

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="payroll-form-toolbar flex flex-col gap-3 border-b border-slate-100 px-4 py-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <p className="text-sm font-semibold text-slate-900">Employee Salary Assignment</p>
            <p className="mt-1 text-xs text-slate-500">Assign completed salary structures and employee-specific statutory applicability.</p>
          </div>
          {!readOnly ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <input
                ref={importInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void importAssignmentFile(file);
                  event.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                disabled={loading || importSaving}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Import
              </button>
              <button
                type="button"
                onClick={() => void exportAssignments("excel")}
                disabled={loading}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Export Excel
              </button>
              <button
                type="button"
                onClick={() => void exportAssignments("csv")}
                disabled={loading}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Export CSV
              </button>
              <button
                type="button"
                onClick={openCreate}
                disabled={loading}
                className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Add Assignment
              </button>
            </div>
          ) : null}
        </div>

        {loadError ? (
          <div className="p-4">
            <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{loadError}</p>
          </div>
        ) : loading ? (
          <div className="p-5">
            <p className="text-sm font-medium text-slate-700">Loading employee salary assignments...</p>
          </div>
        ) : assignments.length ? (
          <>
            <div className="payroll-table-scroll overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-left">
                <thead className="bg-slate-50">
                  <tr>
                    {[
                      "Employee Code",
                      "Employee Name",
                      "Department",
                      "Designation",
                      "Salary Structure",
                      "Fixed Monthly Salary",
                      "Annual CTC",
                      "PF Applicable",
                      "ESI Applicable",
                      "PT Applicable",
                      "TDS Applicable",
                      "OT Applicable",
                      "Payroll Start Month",
                      "Effective From",
                      "Effective To",
                      "Status",
                      "Actions",
                    ].map((header) => (
                      <th key={header} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tablePagination.pageRows.map((record) => (
                    <tr key={record.id} className="align-top">
                      <td className="px-4 py-3 text-xs font-semibold text-slate-900">{record.employee_code || "-"}</td>
                      <td className="px-4 py-3 text-xs text-slate-700">{record.employee_name || "-"}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{record.department_name || "-"}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{record.designation_name || "-"}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{record.salary_structure_name || "-"}</td>
                      <td className="px-4 py-3 text-xs text-slate-700">{formatCurrency(record.fixed_monthly_salary)}</td>
                      <td className="px-4 py-3 text-xs text-slate-700">{formatCurrency(record.annual_ctc)}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{formatBoolean(record.pf_applicable)}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{formatBoolean(record.esi_applicable)}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{formatBoolean(record.pt_applicable)}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{formatBoolean(record.tds_applicable)}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{formatBoolean(record.ot_applicable)}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{formatMonth(record.payroll_start_month)}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{formatMonth(record.effective_from)}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{formatMonth(record.effective_to)}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            record.status === "active" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {record.status === "active" ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openRecord(record, "view")}
                            className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            View
                          </button>
                          {!readOnly ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void openRecord(record, "edit")}
                                className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteCandidate(record)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50"
                                title="Delete employee salary assignment"
                                aria-label="Delete employee salary assignment"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PayrollTablePagination pagination={tablePagination} />
          </>
        ) : (
          <div className="p-5">
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-5 text-center">
              <p className="text-sm font-semibold text-slate-900">No employee salary assignments yet.</p>
              <p className="mt-1 text-xs text-slate-500">Create an assignment after completing at least one salary structure.</p>
              {!readOnly ? (
                <button
                  type="button"
                  onClick={openCreate}
                  className="mt-3 h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Add Assignment
                </button>
              ) : null}
            </div>
          </div>
        )}
      </section>

      {modalMode ? (
        <ModalPortal>
        <div className="fixed inset-0 z-[180] isolate flex items-center justify-center bg-slate-900/45 px-4 py-6 backdrop-blur-[1px]">
          <div className="max-h-[calc(100vh-3rem)] w-full max-w-5xl overflow-auto rounded-2xl bg-white shadow-2xl">
            <div className="sticky top-0 z-20 flex flex-col gap-3 border-b border-slate-100 bg-white/95 px-5 py-4 backdrop-blur lg:flex-row lg:items-start lg:justify-between">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {modalMode === "create" ? "Add Employee Salary Assignment" : modalMode === "edit" ? "Edit Employee Salary Assignment" : "View Employee Salary Assignment"}
                </p>
                <p className="mt-1 text-xs text-slate-500">Employee, salary structure, monthly salary, and statutory applicability.</p>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={saving}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Close
                </button>
                {!isView && !readOnly ? (
                  <button
                    type="button"
                    onClick={() => void submit()}
                    disabled={saving}
                    className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Save
                  </button>
                ) : null}
              </div>
            </div>

            <div className="grid gap-4 p-5">
              <section className="rounded-2xl border border-slate-200 bg-white p-4">
                <p className="text-sm font-semibold text-slate-900">Employee Information</p>
                {!isView ? (
                  <div className="mt-3 grid gap-3 lg:grid-cols-2">
                    <label>
                      <span className="text-[11px] font-medium text-slate-600">Employee Code</span>
                      <PayrollSelect
                        value={values.employee_id}
                        disabled={formDisabled}
                        loading={loading}
                        searchable
                        searchPlaceholder="Search employee code or name"
                        onChange={(nextValue) => update("employee_id", nextValue)}
                        options={employeeOptions}
                        placeholder="Select employee"
                        emptyText="No active employees found."
                      />
                      <FieldError message={fieldErrors.employee_id || fieldErrors.employee_code} />
                    </label>
                    <DetailItem label="Employee Name" value={employee?.employee_name || selectedRecord?.employee_name} />
                    <DetailItem label="Department" value={employee?.department_name || selectedRecord?.department_name} />
                    <DetailItem label="Designation" value={employee?.designation_name || selectedRecord?.designation_name} />
                  </div>
                ) : (
                  <div className="mt-3 grid gap-3 lg:grid-cols-4">
                    <DetailItem label="Employee Code" value={selectedRecord?.employee_code} />
                    <DetailItem label="Employee Name" value={selectedRecord?.employee_name} />
                    <DetailItem label="Department" value={selectedRecord?.department_name} />
                    <DetailItem label="Designation" value={selectedRecord?.designation_name} />
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-4">
                <p className="text-sm font-semibold text-slate-900">Salary Assignment</p>
                <div className="mt-3 grid gap-3 lg:grid-cols-3">
                  <label>
                    <span className="text-[11px] font-medium text-slate-600">Salary Structure</span>
                    <PayrollSelect
                      value={values.salary_structure_id}
                      disabled={formDisabled}
                      onChange={(nextValue) => update("salary_structure_id", nextValue)}
                      options={structureOptions}
                      placeholder="Select completed structure"
                      emptyText="No completed salary structures found."
                    />
                    <FieldError message={fieldErrors.salary_structure_id} />
                  </label>
                  <label>
                    <span className="text-[11px] font-medium text-slate-600">Fixed Monthly Salary</span>
                    <input
                      type="number"
                      min="0"
                      value={values.fixed_monthly_salary}
                      disabled={formDisabled}
                      onChange={(event) => update("fixed_monthly_salary", event.target.value)}
                      className={inputClass}
                    />
                    <FieldError message={fieldErrors.fixed_monthly_salary} />
                  </label>
                  <label>
                    <span className="text-[11px] font-medium text-slate-600">Annual CTC</span>
                    <input
                      type="number"
                      min="0"
                      value={values.annual_ctc}
                      disabled={formDisabled}
                      onChange={(event) => update("annual_ctc", event.target.value)}
                      className={inputClass}
                    />
                    <FieldError message={fieldErrors.annual_ctc} />
                  </label>
                  <label>
                    <span className="text-[11px] font-medium text-slate-600">Payroll Start Month</span>
                    <input
                      type="month"
                      value={values.payroll_start_month}
                      disabled={formDisabled}
                      onChange={(event) => update("payroll_start_month", event.target.value)}
                      className={inputClass}
                    />
                    <FieldError message={fieldErrors.payroll_start_month} />
                  </label>
                  <label>
                    <span className="text-[11px] font-medium text-slate-600">Effective From Month</span>
                    <input
                      type="month"
                      value={values.effective_from}
                      disabled={formDisabled}
                      onChange={(event) => update("effective_from", event.target.value)}
                      className={inputClass}
                    />
                    <FieldError message={fieldErrors.effective_from} />
                  </label>
                  <label>
                    <span className="text-[11px] font-medium text-slate-600">Effective To Month</span>
                    <input
                      type="month"
                      value={values.effective_to}
                      disabled={formDisabled}
                      onChange={(event) => update("effective_to", event.target.value)}
                      className={inputClass}
                    />
                    <FieldError message={fieldErrors.effective_to} />
                  </label>
                  <label>
                    <span className="text-[11px] font-medium text-slate-600">Active Status</span>
                    <PayrollSelect
                      value={values.status}
                      disabled={formDisabled}
                      onChange={(nextValue) => update("status", nextValue as "active" | "inactive")}
                      options={[
                        { value: "active", label: "Active" },
                        { value: "inactive", label: "Inactive" },
                      ]}
                      placeholder="Select status"
                    />
                    <FieldError message={fieldErrors.status} />
                  </label>
                </div>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-sm font-semibold text-slate-900">Statutory Applicability</p>
                <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  <Toggle
                    label="PF Applicable"
                    description="Enable employee-specific PF applicability."
                    checked={values.pf_applicable}
                    disabled={formDisabled}
                    onChange={(checked) => update("pf_applicable", checked)}
                  />
                  <Toggle
                    label="Existing PF Member"
                    checked={values.existing_pf_member}
                    disabled={formDisabled}
                    onChange={(checked) => update("existing_pf_member", checked)}
                  />
                  <label>
                    <span className="text-[11px] font-medium text-slate-600">PF Deduction Basis</span>
                    <PayrollSelect
                      value={values.pf_deduct_on}
                      disabled={formDisabled}
                      onChange={(nextValue) => update("pf_deduct_on", nextValue as "actual_salary" | "wage_ceiling")}
                      options={[
                        { value: "actual_salary", label: "Deduct on Actual Salary" },
                        { value: "wage_ceiling", label: "Deduct on Wage Ceiling" },
                      ]}
                      placeholder="Select PF basis"
                    />
                    <FieldError message={fieldErrors.pf_deduct_on} />
                  </label>
                  <Toggle
                    label="ESI Applicable"
                    checked={values.esi_applicable}
                    disabled={formDisabled}
                    onChange={(checked) => update("esi_applicable", checked)}
                  />
                  <Toggle
                    label="Disabled Employee"
                    checked={values.disabled_employee}
                    disabled={formDisabled}
                    onChange={(checked) => update("disabled_employee", checked)}
                  />
                  <Toggle
                    label="PT Applicable"
                    checked={values.pt_applicable}
                    disabled={formDisabled}
                    onChange={(checked) => update("pt_applicable", checked)}
                  />
                  <label>
                    <span className="text-[11px] font-medium text-slate-600">Work State</span>
                    <input
                      value={values.work_state}
                      disabled={formDisabled}
                      onChange={(event) => update("work_state", event.target.value)}
                      className={inputClass}
                    />
                  </label>
                  <Toggle
                    label="TDS Applicable"
                    checked={values.tds_applicable}
                    disabled={formDisabled}
                    onChange={(checked) => update("tds_applicable", checked)}
                  />
                  <label>
                    <span className="text-[11px] font-medium text-slate-600">Tax Regime</span>
                    <PayrollSelect
                      value={values.tax_regime}
                      disabled={formDisabled}
                      onChange={(nextValue) => update("tax_regime", nextValue as "old" | "new")}
                      options={[
                        { value: "new", label: "New" },
                        { value: "old", label: "Old" },
                      ]}
                      placeholder="Select tax regime"
                    />
                  </label>
                  <Toggle
                    label="PAN Available"
                    checked={values.pan_available}
                    disabled={formDisabled}
                    onChange={(checked) => update("pan_available", checked)}
                  />
                  <Toggle
                    label="OT Applicable"
                    description="Enable OT calculation for workers when needed."
                    checked={values.ot_applicable}
                    disabled={formDisabled}
                    onChange={(checked) => update("ot_applicable", checked)}
                  />
                </div>
              </section>

              {isView ? (
                <section className="rounded-2xl border border-slate-200 bg-white p-4">
                  <p className="text-sm font-semibold text-slate-900">Assignment History</p>
                  <div className="mt-3 grid gap-3 lg:grid-cols-4">
                    <DetailItem label="Created By" value={selectedRecord?.created_by} />
                    <DetailItem label="Created Date" value={formatDateTime(selectedRecord?.created_at)} />
                    <DetailItem label="Last Updated By" value={selectedRecord?.updated_by} />
                    <DetailItem label="Last Updated Date" value={formatDateTime(selectedRecord?.updated_at)} />
                  </div>
                </section>
              ) : null}
            </div>
          </div>
        </div>
        </ModalPortal>
      ) : null}

      {importPreview ? (
        <ModalPortal>
        <div className="fixed inset-0 z-[190] isolate flex items-center justify-center bg-slate-900/45 px-4 backdrop-blur-[1px]">
          <div className="w-full max-w-2xl rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">Import Employee Salary Assignment Preview</p>
                <p className="mt-1 text-xs text-slate-500">{importPreview.fileName}</p>
              </div>
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                disabled={importSaving}
              >
                Close
              </button>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {[
                ["Total Rows", importPreview.result.data.total_rows],
                ["Valid Rows", importPreview.result.data.valid_rows],
                ["Rejected Rows", importPreview.result.data.error_rows],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[10px] uppercase tracking-wide text-slate-500">{label}</p>
                  <p className="mt-1 text-lg font-semibold text-slate-900">{value}</p>
                </div>
              ))}
            </div>
            {importPreview.result.data.row_errors.length ? (
              <div className="mt-4 max-h-56 overflow-auto rounded-xl border border-red-100 bg-red-50">
                <table className="min-w-full divide-y divide-red-100 text-left">
                  <thead>
                    <tr>
                      {["Row", "Employee", "Errors"].map((header) => (
                        <th key={header} className="px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-red-700">{header}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-red-100">
                    {importPreview.result.data.row_errors.map((row, index) => (
                      <tr key={`${row.row_number || row.employee_code || "row"}-${index}`}>
                        <td className="px-3 py-2 text-xs text-red-700">{row.row_number || "-"}</td>
                        <td className="px-3 py-2 text-xs text-red-700">{row.employee_code || "-"}</td>
                        <td className="px-3 py-2 text-xs text-red-700">{row.errors.join("; ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-4 rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
                All rows passed validation.
              </p>
            )}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={downloadImportErrors}
                disabled={!importPreview.result.data.row_errors.length}
                className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Download Errors
              </button>
              <button
                type="button"
                onClick={() => void commitImportPreview()}
                disabled={importSaving || importPreview.result.data.valid_rows < 1}
                className="h-8 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                Save Valid Rows
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      ) : null}

      {deleteCandidate ? (
        <ModalPortal>
        <div className="fixed inset-0 z-[190] isolate flex items-center justify-center bg-slate-900/45 px-4 backdrop-blur-[1px]">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <p className="text-sm font-semibold text-slate-900">Delete Employee Salary Assignment?</p>
            <p className="mt-2 text-xs leading-5 text-slate-600">
              Are you sure you want to delete "{deleteCandidate.employee_code || deleteCandidate.employee_name || "this assignment"}"?
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteCandidate(null)}
                className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDelete()}
                className="h-8 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                disabled={saving}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      ) : null}
    </div>
  );
}
