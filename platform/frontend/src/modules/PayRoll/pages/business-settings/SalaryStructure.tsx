import { useEffect, useMemo, useState } from "react";

import { useAuth } from "../../../../contexts/AuthContext";
import { useToast } from "../../../../contexts/ToastContext";
import { isLicenseReadOnly } from "../../../../lib/permissions";
import {
  deleteSalaryStructure,
  duplicateSalaryStructure,
  fetchSalaryStructure,
  fetchSalaryStructures,
  parseSalaryStructureError,
  saveSalaryStructure,
  setDefaultSalaryStructure,
} from "../../api/businessSettingsApi";
import BusinessSettingsHeader from "../../components/business-settings/BusinessSettingsHeader";
import SalaryStructureForm from "../../components/business-settings/salary-structure/SalaryStructureForm";
import SalaryStructureList from "../../components/business-settings/salary-structure/SalaryStructureList";
import SalaryStructurePreviewButton from "../../components/business-settings/salary-structure/SalaryStructurePreviewButton";
import { usePayRollEntity } from "../../context/PayRollEntityContext";
import type { SaveMode, SetupStatus } from "../../types/businessSettings";
import {
  computeSalaryStructureSetupStatus,
  createDefaultMonthlyTemplateComponents,
  createEmptySalaryStructureForm,
  createSalaryComponent,
  type SalaryComponentFormValues,
  type SalaryStructureFormValues,
  type SalaryStructurePayload,
  type SalaryStructureRecord,
} from "../../types/salaryStructure";

type PageMode = "list" | "create" | "edit" | "view";

const PAYROLL_MASTER_RECORDS_UPDATED_EVENT = "payroll-master-records-updated";
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function trimOrNull(value: string): string | null {
  const token = value.trim();
  return token ? token : null;
}

function numberOrNull(value: string): number | null {
  const token = value.trim();
  if (!token) return null;
  const parsed = Number(token);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatLastUpdated(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `Last updated ${date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`;
}

function toFormValues(record: SalaryStructureRecord, entityName: string): SalaryStructureFormValues {
  const components = (record.components || []).map<SalaryComponentFormValues>((component, index) => createSalaryComponent(
    component.component_type || "earning",
    component.display_order || index + 1,
    {
      component_name: component.component_name || "",
      component_code: component.component_code || "",
      calculation_method: component.calculation_method || "",
      calculation_value: component.calculation_value === null || component.calculation_value === undefined ? "" : String(component.calculation_value),
      statutory_mapping: component.statutory_mapping || "",
      taxable: component.taxable ?? true,
      included_in_gross: component.included_in_gross ?? false,
      included_in_ctc: component.included_in_ctc ?? true,
      affect_pf_wages: component.affect_pf_wages ?? false,
      affect_esi_wages: component.affect_esi_wages ?? false,
      deduct_from_net_pay: component.deduct_from_net_pay ?? false,
      show_in_payslip: component.show_in_payslip ?? true,
      display_order: component.display_order ? String(component.display_order) : String(index + 1),
      is_active: component.is_active ?? true,
    },
  ));

  const values: SalaryStructureFormValues = {
    entity_name: entityName,
    structure_name: record.structure_name || "",
    structure_code: record.structure_code || "",
    description: record.description || "",
    employee_category: record.employee_category || "",
    salary_frequency: record.salary_frequency || "monthly",
    salary_input_basis: record.salary_input_basis || "ctc_based",
    payable_days_basis: record.payable_days_basis || "calendar_days",
    default_monthly_days: record.default_monthly_days === null || record.default_monthly_days === undefined ? "30" : String(record.default_monthly_days),
    round_off_rule: record.round_off_rule || "nearest_rupee",
    decimal_precision: record.decimal_precision === 2 ? "2" : record.decimal_precision === 0 ? "0" : "0",
    effective_from_month: record.effective_from_month || "",
    effective_to_month: record.effective_to_month || "",
    is_default: record.is_default ?? false,
    is_active: record.is_active ?? true,
    show_ctc_in_payslip: record.show_ctc_in_payslip ?? false,
    show_employer_contributions_in_payslip: record.show_employer_contributions_in_payslip ?? false,
    show_ytd_values_in_payslip: record.show_ytd_values_in_payslip ?? true,
    show_leave_balance_in_payslip: record.show_leave_balance_in_payslip ?? true,
    show_attendance_days_in_payslip: record.show_attendance_days_in_payslip ?? true,
    payslip_component_grouping: record.payslip_component_grouping || "earnings_deductions",
    setup_status: record.setup_status || "draft",
    components,
  };

  return {
    ...values,
    setup_status: record.setup_status || computeSalaryStructureSetupStatus(values),
  };
}

function toPayload(values: SalaryStructureFormValues, entityId: number, saveMode: SaveMode): SalaryStructurePayload {
  return {
    entity_id: entityId,
    save_mode: saveMode,
    structure_name: trimOrNull(values.structure_name),
    structure_code: trimOrNull(values.structure_code)?.toUpperCase() || null,
    description: trimOrNull(values.description),
    employee_category: values.employee_category || null,
    salary_frequency: values.salary_frequency || null,
    salary_input_basis: values.salary_input_basis || null,
    payable_days_basis: values.payable_days_basis || null,
    default_monthly_days: numberOrNull(values.default_monthly_days),
    round_off_rule: values.round_off_rule || null,
    decimal_precision: numberOrNull(values.decimal_precision),
    effective_from_month: trimOrNull(values.effective_from_month),
    effective_to_month: trimOrNull(values.effective_to_month),
    is_default: values.is_default,
    is_active: values.is_active,
    show_ctc_in_payslip: values.show_ctc_in_payslip,
    show_employer_contributions_in_payslip: values.show_employer_contributions_in_payslip,
    show_ytd_values_in_payslip: values.show_ytd_values_in_payslip,
    show_leave_balance_in_payslip: values.show_leave_balance_in_payslip,
    show_attendance_days_in_payslip: values.show_attendance_days_in_payslip,
    payslip_component_grouping: values.payslip_component_grouping || null,
    components: values.components.map((component) => ({
      component_name: trimOrNull(component.component_name),
      component_code: trimOrNull(component.component_code)?.toUpperCase() || null,
      component_type: component.component_type || null,
      calculation_method: component.calculation_method || null,
      calculation_value: numberOrNull(component.calculation_value),
      statutory_mapping: component.statutory_mapping || null,
      taxable: component.taxable,
      included_in_gross: component.included_in_gross,
      included_in_ctc: component.included_in_ctc,
      affect_pf_wages: component.affect_pf_wages,
      affect_esi_wages: component.affect_esi_wages,
      deduct_from_net_pay: component.deduct_from_net_pay,
      show_in_payslip: component.show_in_payslip,
      display_order: numberOrNull(component.display_order),
      is_active: component.is_active,
    })),
  };
}

function validate(values: SalaryStructureFormValues, saveMode: SaveMode, structures: SalaryStructureRecord[], recordId: number | null): Record<string, string> {
  const errors: Record<string, string> = {};

  if (values.structure_code.trim()) {
    const duplicate = structures.some((record) => (
      record.id !== recordId &&
      (record.structure_code || "").toUpperCase() === values.structure_code.trim().toUpperCase()
    ));
    if (duplicate) {
      errors.structure_code = "Structure code already exists for this entity.";
    }
  }

  if (values.effective_from_month && !MONTH_RE.test(values.effective_from_month)) {
    errors.effective_from_month = "Effective From Month must be in YYYY-MM format.";
  }
  if (values.effective_to_month && !MONTH_RE.test(values.effective_to_month)) {
    errors.effective_to_month = "Effective To Month must be in YYYY-MM format.";
  }

  const defaultMonthlyDays = numberOrNull(values.default_monthly_days);
  if (values.payable_days_basis === "fixed_30_days" && saveMode === "completed" && defaultMonthlyDays === null) {
    errors.default_monthly_days = "Default Monthly Days is required for fixed days basis.";
  }
  if (defaultMonthlyDays !== null && (defaultMonthlyDays < 1 || defaultMonthlyDays > 31)) {
    errors.default_monthly_days = "Default Monthly Days must be between 1 and 31.";
  }

  if (saveMode === "completed") {
    const required: Array<[keyof SalaryStructureFormValues, string]> = [
      ["structure_name", "Structure Name"],
      ["structure_code", "Structure Code"],
      ["employee_category", "Employee Category"],
      ["salary_frequency", "Salary Frequency"],
      ["salary_input_basis", "Salary Input Basis"],
      ["payable_days_basis", "Payable Days Basis"],
      ["round_off_rule", "Round Off Rule"],
      ["decimal_precision", "Decimal Precision"],
      ["effective_from_month", "Effective From Month"],
    ];
    for (const [field, label] of required) {
      if (!String(values[field] || "").trim()) {
        errors[field] = `${label} is required to mark setup completed.`;
      }
    }
  }

  const activeComponents = values.components
    .map((component, index) => ({ component, index }))
    .filter((item) => item.component.is_active);

  const seenComponentCodes = new Map<string, number>();
  for (const { component, index } of activeComponents) {
    const code = component.component_code.trim().toUpperCase();
    if (code) {
      const existingIndex = seenComponentCodes.get(code);
      if (existingIndex !== undefined) {
        errors[`components.${index}.component_code`] = "Component code must be unique within the salary structure.";
        errors[`components.${existingIndex}.component_code`] = "Component code must be unique within the salary structure.";
      } else {
        seenComponentCodes.set(code, index);
      }
    }

    const value = numberOrNull(component.calculation_value);
    if (value !== null && value < 0) {
      errors[`components.${index}.calculation_value`] = "Calculation value cannot be negative.";
    }
    const order = numberOrNull(component.display_order);
    if (order !== null && order < 1) {
      errors[`components.${index}.display_order`] = "Display order must be 1 or greater.";
    }

    if (saveMode === "completed") {
      if (!component.component_name.trim()) errors[`components.${index}.component_name`] = "Component Name is required.";
      if (!component.component_code.trim()) errors[`components.${index}.component_code`] = "Component Code is required.";
      if (!component.component_type) errors[`components.${index}.component_type`] = "Component Type is required.";
      if (!component.calculation_method) errors[`components.${index}.calculation_method`] = "Calculation Method is required.";
      if (!component.display_order.trim()) errors[`components.${index}.display_order`] = "Display Order is required.";
      if (component.calculation_method === "statutory_rule" && !component.statutory_mapping) {
        errors[`components.${index}.statutory_mapping`] = "Statutory Mapping is required for statutory rule components.";
      }
    }
  }

  if (saveMode === "completed" && !activeComponents.some((item) => item.component.component_type === "earning")) {
    errors.components = "At least one earning component is required to mark setup completed.";
  }

  return errors;
}

export default function SalaryStructure() {
  const { user } = useAuth();
  const toast = useToast();
  const { selectedEntityId, selectedEntityName, loading: entityLoading } = usePayRollEntity();
  const readOnly = isLicenseReadOnly(user);

  const [mode, setMode] = useState<PageMode>("list");
  const [structures, setStructures] = useState<SalaryStructureRecord[]>([]);
  const [recordId, setRecordId] = useState<number | null>(null);
  const [values, setValues] = useState<SalaryStructureFormValues>(() => createEmptySalaryStructureForm(""));
  const [savedValues, setSavedValues] = useState<SalaryStructureFormValues>(() => createEmptySalaryStructureForm(""));
  const [loading, setLoading] = useState(false);
  const [formLoading, setFormLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [lastUpdatedText, setLastUpdatedText] = useState("");
  const [deleteCandidate, setDeleteCandidate] = useState<SalaryStructureRecord | null>(null);

  async function loadList(entityId: number) {
    setLoading(true);
    setLoadError("");
    try {
      const rows = await fetchSalaryStructures(entityId);
      setStructures(rows);
      const newest = rows.find((row) => row.updated_at);
      setLastUpdatedText(formatLastUpdated(newest?.updated_at));
    } catch (error) {
      const parsed = parseSalaryStructureError(error, "Unable to load salary structures. Please try again.");
      setLoadError(parsed.message);
      setStructures([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;

    async function load() {
      if (!selectedEntityId) {
        setStructures([]);
        setMode("list");
        setRecordId(null);
        setLoadError("");
        setFieldErrors({});
        setLastUpdatedText("");
        const empty = createEmptySalaryStructureForm(selectedEntityName);
        setValues(empty);
        setSavedValues(empty);
        return;
      }

      setLoading(true);
      setLoadError("");
      setFieldErrors({});
      try {
        const rows = await fetchSalaryStructures(selectedEntityId);
        if (cancelled) return;
        setStructures(rows);
        setMode("list");
        setRecordId(null);
        const empty = createEmptySalaryStructureForm(selectedEntityName);
        setValues(empty);
        setSavedValues(empty);
        const newest = rows.find((row) => row.updated_at);
        setLastUpdatedText(formatLastUpdated(newest?.updated_at));
      } catch (error) {
        if (cancelled) return;
        const parsed = parseSalaryStructureError(error, "Unable to load salary structures. Please try again.");
        setLoadError(parsed.message);
        setStructures([]);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [selectedEntityId, selectedEntityName]);

  const effectiveStatus = useMemo<SetupStatus>(() => {
    if (mode !== "list") return computeSalaryStructureSetupStatus(values);
    return structures.some((record) => record.setup_status === "completed") ? "completed" : "draft";
  }, [mode, structures, values]);

  function openCreate() {
    const empty = createEmptySalaryStructureForm(selectedEntityName);
    setMode("create");
    setRecordId(null);
    setValues(empty);
    setSavedValues(empty);
    setFieldErrors({});
  }

  async function openRecord(record: SalaryStructureRecord, nextMode: PageMode) {
    if (!selectedEntityId) return;
    setFormLoading(true);
    setFieldErrors({});
    try {
      const detail = await fetchSalaryStructure(record.id, selectedEntityId);
      if (!detail) throw new Error("Salary structure not found.");
      const mapped = toFormValues(detail, selectedEntityName);
      setRecordId(detail.id);
      setValues(mapped);
      setSavedValues(mapped);
      setLastUpdatedText(formatLastUpdated(detail.updated_at));
      setMode(nextMode);
    } catch (error) {
      const parsed = parseSalaryStructureError(error, "Unable to load salary structure. Please try again.");
      toast.error(parsed.message);
    } finally {
      setFormLoading(false);
    }
  }

  function updateValues(next: SalaryStructureFormValues) {
    setValues({
      ...next,
      setup_status: computeSalaryStructureSetupStatus(next),
    });
    setFieldErrors({});
  }

  async function submit(saveMode: SaveMode) {
    if (!selectedEntityId) {
      toast.error("Please select an entity to manage payroll salary structures.");
      return;
    }
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot save changes.");
      return;
    }

    const validationErrors = validate(values, saveMode, structures, recordId);
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      if (saveMode === "completed") {
        toast.error("Please fix required and validation errors before marking completed.");
      } else {
        toast.error("Please fix validation errors before saving.");
      }
      return;
    }

    setSaving(true);
    setFieldErrors({});
    try {
      const response = await saveSalaryStructure(toPayload(values, selectedEntityId, saveMode), recordId);
      const record = response.data;
      if (!record) throw new Error("Empty response from server.");
      const mapped = toFormValues(record, selectedEntityName);
      setRecordId(record.id);
      setValues(mapped);
      setSavedValues(mapped);
      setMode("edit");
      setLastUpdatedText(formatLastUpdated(record.updated_at));
      await loadList(selectedEntityId);
      window.dispatchEvent(new CustomEvent(PAYROLL_MASTER_RECORDS_UPDATED_EVENT, { detail: { configId: "salary-structure", entityId: selectedEntityId } }));
      toast.success(response.message || (record.setup_status === "completed" ? "Salary structure setup completed successfully." : "Salary structure saved successfully."));
    } catch (error) {
      const parsed = parseSalaryStructureError(error, "Unable to save salary structure. Please try again.");
      if (Object.keys(parsed.fieldErrors).length > 0) {
        setFieldErrors(parsed.fieldErrors);
      }
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function duplicateRecord(record: SalaryStructureRecord) {
    if (!selectedEntityId) return;
    setSaving(true);
    try {
      const response = await duplicateSalaryStructure(record.id, selectedEntityId);
      await loadList(selectedEntityId);
      window.dispatchEvent(new CustomEvent(PAYROLL_MASTER_RECORDS_UPDATED_EVENT, { detail: { configId: "salary-structure", entityId: selectedEntityId } }));
      toast.success(response.message || "Salary structure duplicated successfully.");
    } catch (error) {
      const parsed = parseSalaryStructureError(error, "Unable to duplicate salary structure. Please try again.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function markDefault(record: SalaryStructureRecord) {
    if (!selectedEntityId) return;
    setSaving(true);
    try {
      const response = await setDefaultSalaryStructure(record.id, selectedEntityId);
      await loadList(selectedEntityId);
      window.dispatchEvent(new CustomEvent(PAYROLL_MASTER_RECORDS_UPDATED_EVENT, { detail: { configId: "salary-structure", entityId: selectedEntityId } }));
      toast.success(response.message || "Default salary structure updated successfully.");
    } catch (error) {
      const parsed = parseSalaryStructureError(error, "Unable to set default salary structure. Please try again.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!selectedEntityId || !deleteCandidate) return;
    setSaving(true);
    try {
      const response = await deleteSalaryStructure(deleteCandidate.id, selectedEntityId);
      setDeleteCandidate(null);
      if (recordId === deleteCandidate.id) {
        setMode("list");
        setRecordId(null);
      }
      await loadList(selectedEntityId);
      window.dispatchEvent(new CustomEvent(PAYROLL_MASTER_RECORDS_UPDATED_EVENT, { detail: { configId: "salary-structure", entityId: selectedEntityId } }));
      toast.success(response.message || "Salary structure deleted successfully.");
    } catch (error) {
      const parsed = parseSalaryStructureError(error, "Unable to delete salary structure. Please try again.");
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  const deleteCandidateLabel = deleteCandidate?.structure_name || deleteCandidate?.structure_code || "this row";

  function useDefaultTemplate() {
    setValues((previous) => {
      const next = {
        ...previous,
        structure_name: previous.structure_name || "Default Monthly Staff Salary Structure",
        structure_code: previous.structure_code || "MONTHLY_STAFF_DEFAULT",
        salary_frequency: previous.salary_frequency || "monthly",
        salary_input_basis: previous.salary_input_basis || "ctc_based",
        payable_days_basis: previous.payable_days_basis || "calendar_days",
        round_off_rule: previous.round_off_rule || "nearest_rupee",
        decimal_precision: previous.decimal_precision || "0",
        components: createDefaultMonthlyTemplateComponents(),
      };
      return {
        ...next,
        setup_status: computeSalaryStructureSetupStatus(next),
      };
    });
    setFieldErrors({});
  }

  return (
    <div className="space-y-4">
      <BusinessSettingsHeader
        title="Salary Structure"
        subtitle="Configure payroll earnings, deductions, CTC breakup, and salary templates for the selected entity."
        selectedEntityName={selectedEntityName}
        setupStatus={effectiveStatus}
        lastUpdatedText={lastUpdatedText}
        heroClassName="payroll-hero-card--soft-gradient-edge"
        actions={selectedEntityId && mode !== "list" ? <SalaryStructurePreviewButton components={values.components} /> : undefined}
      />

      {!selectedEntityId ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-sm font-medium text-slate-900">Please select an entity to manage payroll salary structures.</p>
        </section>
      ) : entityLoading || loading ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-600">Loading salary structures...</p>
        </section>
      ) : loadError ? (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5">
          <p className="text-sm text-red-700">{loadError}</p>
        </section>
      ) : (
        <>
          {readOnly ? (
            <section className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
              This workspace is read-only. You can view salary structures but cannot save changes.
            </section>
          ) : null}

          {mode === "list" ? (
            <SalaryStructureList
              structures={structures}
              loading={loading || saving}
              readOnly={readOnly}
              onCreate={openCreate}
              onView={(record) => void openRecord(record, "view")}
              onEdit={(record) => void openRecord(record, "edit")}
              onDuplicate={(record) => void duplicateRecord(record)}
              onSetDefault={(record) => void markDefault(record)}
              onDelete={(record) => setDeleteCandidate(record)}
            />
          ) : formLoading ? (
            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <p className="text-sm text-slate-600">Loading salary structure...</p>
            </section>
          ) : (
            <SalaryStructureForm
              values={values}
              fieldErrors={fieldErrors}
              readOnly={readOnly || mode === "view"}
              saving={saving}
              onChange={updateValues}
              onSave={(saveMode) => void submit(saveMode)}
              onReset={() => {
                setValues(savedValues);
                setFieldErrors({});
              }}
              onBack={() => {
                setMode("list");
                setFieldErrors({});
                void loadList(selectedEntityId);
              }}
              onUseDefaultTemplate={useDefaultTemplate}
            />
          )}
        </>
      )}

      {deleteCandidate ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <p className="text-sm font-semibold text-slate-900">Delete Salary Structure?</p>
            <p className="mt-2 text-xs leading-5 text-slate-600">
              Are you sure you want to delete "{deleteCandidateLabel}"? This row will be removed from the list.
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
      ) : null}
    </div>
  );
}
