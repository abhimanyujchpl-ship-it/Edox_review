import { useEffect, useMemo, useState } from "react";

import { useAuth } from "../../../../contexts/AuthContext";
import { useToast } from "../../../../contexts/ToastContext";
import { isLicenseReadOnly } from "../../../../lib/permissions";
import { fetchCompanyDetails, parseCompanyDetailsError, saveCompanyDetails } from "../../api/businessSettingsApi";
import BusinessSettingsHeader from "../../components/business-settings/BusinessSettingsHeader";
import CompanyDetailsForm from "../../components/business-settings/CompanyDetailsForm";
import CompanyDetailsView from "../../components/business-settings/CompanyDetailsView";
import { usePayRollEntity } from "../../context/PayRollEntityContext";
import {
  COMPANY_DETAILS_REQUIRED_FIELDS,
  computeSetupStatus,
  createEmptyCompanyDetailsForm,
  type CompanyDetailsFormValues,
  type CompanyDetailsPayload,
  type CompanyDetailsRecord,
  type SaveMode,
} from "../../types/businessSettings";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PIN_RE = /^\d{6}$/;
const MOBILE_RE = /^\d{10}$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/;
const PAYROLL_START_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const REQUIRED_LABELS: Record<string, string> = {
  payroll_display_name: "Payroll Display Name",
  legal_name: "Legal Name",
  payroll_start_month: "Payroll Start Month",
  address_line_1: "Address Line 1",
  city: "City",
  state: "State",
  country: "Country",
  pin_code: "PIN Code",
  contact_person: "HR/Payroll Contact Person",
  contact_email: "Contact Email",
  contact_mobile: "Contact Mobile Number",
};

function currentDate(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function trimOrNull(value: string): string | null {
  const cleaned = value.trim();
  return cleaned ? cleaned : null;
}

function toFormValues(record: CompanyDetailsRecord, entityName: string): CompanyDetailsFormValues {
  const normalized: CompanyDetailsFormValues = {
    company_name: record.company_name || entityName || "",
    payroll_display_name: record.payroll_display_name || "",
    legal_name: record.legal_name || "",
    company_code: record.company_code || "",
    company_type: record.company_type || "",
    date_of_incorporation: record.date_of_incorporation || "",
    payroll_start_month: record.payroll_start_month || "",
    address_line_1: record.address_line_1 || "",
    address_line_2: record.address_line_2 || "",
    city: record.city || "",
    state: record.state || "",
    country: record.country || "India",
    pin_code: record.pin_code || "",
    contact_person: record.contact_person || "",
    contact_email: record.contact_email || "",
    contact_mobile: record.contact_mobile || "",
    alternate_email: record.alternate_email || "",
    website: record.website || "",
    pan: record.pan || "",
    tan: record.tan || "",
    gstin: record.gstin || "",
    cin_or_llpin: record.cin_or_llpin || "",
    pf_establishment_code: record.pf_establishment_code || "",
    esic_employer_code: record.esic_employer_code || "",
    professional_tax_registration_number: record.professional_tax_registration_number || "",
    labour_welfare_fund_registration_number: record.labour_welfare_fund_registration_number || "",
    logo_url: record.logo_url || "",
    payslip_footer_text: record.payslip_footer_text || "",
    authorized_signatory_name: record.authorized_signatory_name || "",
    authorized_signatory_designation: record.authorized_signatory_designation || "",
    setup_status: record.setup_status || "draft",
    is_active: record.is_active ?? true,
  };
  return {
    ...normalized,
    setup_status: computeSetupStatus(normalized),
  };
}

function toPayload(values: CompanyDetailsFormValues, entityId: number, saveMode: SaveMode): CompanyDetailsPayload {
  return {
    entity_id: entityId,
    save_mode: saveMode,
    company_name: trimOrNull(values.company_name),
    payroll_display_name: trimOrNull(values.payroll_display_name),
    legal_name: trimOrNull(values.legal_name),
    company_code: trimOrNull(values.company_code),
    company_type: trimOrNull(values.company_type),
    date_of_incorporation: trimOrNull(values.date_of_incorporation),
    payroll_start_month: trimOrNull(values.payroll_start_month),
    address_line_1: trimOrNull(values.address_line_1),
    address_line_2: trimOrNull(values.address_line_2),
    city: trimOrNull(values.city),
    state: trimOrNull(values.state),
    country: trimOrNull(values.country) || "India",
    pin_code: trimOrNull(values.pin_code),
    contact_person: trimOrNull(values.contact_person),
    contact_email: trimOrNull(values.contact_email),
    contact_mobile: trimOrNull(values.contact_mobile),
    alternate_email: trimOrNull(values.alternate_email),
    website: trimOrNull(values.website),
    pan: trimOrNull(values.pan)?.toUpperCase() || null,
    tan: trimOrNull(values.tan)?.toUpperCase() || null,
    gstin: trimOrNull(values.gstin)?.toUpperCase() || null,
    cin_or_llpin: trimOrNull(values.cin_or_llpin),
    pf_establishment_code: trimOrNull(values.pf_establishment_code),
    esic_employer_code: trimOrNull(values.esic_employer_code),
    professional_tax_registration_number: trimOrNull(values.professional_tax_registration_number),
    labour_welfare_fund_registration_number: trimOrNull(values.labour_welfare_fund_registration_number),
    logo_url: trimOrNull(values.logo_url),
    payslip_footer_text: trimOrNull(values.payslip_footer_text),
    authorized_signatory_name: trimOrNull(values.authorized_signatory_name),
    authorized_signatory_designation: trimOrNull(values.authorized_signatory_designation),
    is_active: values.is_active,
  };
}

function isValidUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function validate(values: CompanyDetailsFormValues, saveMode: SaveMode): Record<string, string> {
  const errors: Record<string, string> = {};

  if (saveMode === "completed") {
    for (const field of COMPANY_DETAILS_REQUIRED_FIELDS) {
      const value = values[field];
      if (typeof value === "string" && !value.trim()) {
        const label = REQUIRED_LABELS[field] || String(field);
        errors[field] = `${label} is required to mark setup completed.`;
      }
    }
  }

  if (values.payroll_start_month && !PAYROLL_START_MONTH_RE.test(values.payroll_start_month)) {
    errors.payroll_start_month = "Payroll Start Month must be in YYYY-MM format.";
  }
  if (values.date_of_incorporation && values.date_of_incorporation > currentDate()) {
    errors.date_of_incorporation = "Future dates are not allowed.";
  }
  if (values.contact_email && !EMAIL_RE.test(values.contact_email)) {
    errors.contact_email = "Enter a valid contact email.";
  }
  if (values.alternate_email && !EMAIL_RE.test(values.alternate_email)) {
    errors.alternate_email = "Enter a valid alternate email.";
  }
  if (values.contact_mobile && !MOBILE_RE.test(values.contact_mobile)) {
    errors.contact_mobile = "Contact mobile must be 10 digits.";
  }
  if (values.pin_code && !PIN_RE.test(values.pin_code)) {
    errors.pin_code = "PIN Code must be 6 digits.";
  }
  if (values.pan && !PAN_RE.test(values.pan.toUpperCase())) {
    errors.pan = "PAN format must be AAAAA9999A.";
  }
  if (values.tan && !TAN_RE.test(values.tan.toUpperCase())) {
    errors.tan = "TAN format is invalid.";
  }
  if (values.gstin && !GSTIN_RE.test(values.gstin.toUpperCase())) {
    errors.gstin = "GSTIN format is invalid.";
  }
  if (values.website && !isValidUrl(values.website)) {
    errors.website = "Website must be a valid URL (http/https).";
  }

  return errors;
}

function revokeBlobUrl(url: string) {
  if (url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}

export default function CompanyDetails() {
  const { user } = useAuth();
  const toast = useToast();
  const { selectedEntityId, selectedEntityName, loading: entityLoading } = usePayRollEntity();
  const readOnly = isLicenseReadOnly(user);

  const [recordId, setRecordId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [values, setValues] = useState<CompanyDetailsFormValues>(() => createEmptyCompanyDetailsForm(""));
  const [savedValues, setSavedValues] = useState<CompanyDetailsFormValues>(() => createEmptyCompanyDetailsForm(""));
  const [logoPreviewUrl, setLogoPreviewUrl] = useState("");

  useEffect(() => {
    return () => {
      revokeBlobUrl(logoPreviewUrl);
    };
  }, [logoPreviewUrl]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      if (!selectedEntityId) {
        setRecordId(null);
        setLoadError("");
        setFieldErrors({});
        const empty = createEmptyCompanyDetailsForm(selectedEntityName);
        setValues(empty);
        setSavedValues(empty);
        setLogoPreviewUrl("");
        return;
      }

      setLoading(true);
      setLoadError("");
      setFieldErrors({});

      try {
        const record = await fetchCompanyDetails(selectedEntityId);
        if (cancelled) return;

        if (!record) {
          setRecordId(null);
          const empty = createEmptyCompanyDetailsForm(selectedEntityName);
          setValues(empty);
          setSavedValues(empty);
          revokeBlobUrl(logoPreviewUrl);
          setLogoPreviewUrl("");
          return;
        }

        const mapped = toFormValues(record, selectedEntityName);
        setRecordId(record.id);
        setValues(mapped);
        setSavedValues(mapped);
        revokeBlobUrl(logoPreviewUrl);
        setLogoPreviewUrl(mapped.logo_url || "");
      } catch (error) {
        if (cancelled) return;
        const parsed = parseCompanyDetailsError(error, "Unable to load company details. Please try again.");
        setLoadError(parsed.message);
        setRecordId(null);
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

  const effectiveStatus = useMemo(() => computeSetupStatus(values), [values]);

  function updateField(field: keyof CompanyDetailsFormValues, nextValue: string | boolean) {
    setValues((previous) => {
      const next = {
        ...previous,
        [field]: nextValue,
      } as CompanyDetailsFormValues;
      next.setup_status = computeSetupStatus(next);
      return next;
    });

    setFieldErrors((previous) => {
      if (!previous[field]) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
  }

  function handleLogoFileChange(file: File | null) {
    if (!file) {
      setLogoPreviewUrl((previous) => {
        revokeBlobUrl(previous);
        return values.logo_url || "";
      });
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    setLogoPreviewUrl((previous) => {
      revokeBlobUrl(previous);
      return previewUrl;
    });
  }

  async function submit(saveMode: SaveMode) {
    if (!selectedEntityId) {
      toast.error("Please select an entity to manage payroll company details.");
      return;
    }
    if (readOnly) {
      toast.error("Workspace is read-only. You cannot save changes.");
      return;
    }

    const validationErrors = validate(values, saveMode);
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
      const payload = toPayload(values, selectedEntityId, saveMode);
      const response = await saveCompanyDetails(payload, recordId);
      const record = response.data;

      if (!record) {
        throw new Error("Empty response from server.");
      }

      const mapped = toFormValues(record, selectedEntityName);
      mapped.setup_status = record.setup_status || mapped.setup_status;
      setRecordId(record.id);
      setValues(mapped);
      setSavedValues(mapped);
      revokeBlobUrl(logoPreviewUrl);
      setLogoPreviewUrl(mapped.logo_url || "");

      if (record.setup_status === "completed") {
        toast.success(response.message || "Company details completed successfully.");
      } else {
        toast.success(response.message || "Company details saved successfully.");
      }
    } catch (error) {
      const parsed = parseCompanyDetailsError(error, "Unable to save company details. Please try again.");
      if (Object.keys(parsed.fieldErrors).length > 0) {
        setFieldErrors(parsed.fieldErrors);
      }
      toast.error(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  function handleReset() {
    setValues(savedValues);
    setFieldErrors({});
    revokeBlobUrl(logoPreviewUrl);
    setLogoPreviewUrl(savedValues.logo_url || "");
  }

  return (
    <div className="payroll-action-page space-y-4">
      <BusinessSettingsHeader
        title="Company Details"
        subtitle="Configure payroll company profile for the selected entity."
        selectedEntityName={selectedEntityName}
        setupStatus={effectiveStatus}
      />

      {!selectedEntityId ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-sm font-medium text-slate-900">Please select an entity to manage payroll company details.</p>
        </section>
      ) : entityLoading || loading ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-sm text-slate-600">Loading company details...</p>
        </section>
      ) : loadError ? (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5">
          <p className="text-sm text-red-700">{loadError}</p>
        </section>
      ) : (
        <>
          <CompanyDetailsView readOnly={readOnly} />

          <CompanyDetailsForm
            values={{ ...values, setup_status: effectiveStatus }}
            errors={fieldErrors}
            saving={saving}
            readOnly={readOnly}
            logoPreviewUrl={logoPreviewUrl}
            onFieldChange={updateField}
            onLogoFileChange={handleLogoFileChange}
            onSaveDraft={() => void submit("draft")}
            onSaveCompleted={() => void submit("completed")}
            onReset={handleReset}
          />
        </>
      )}
    </div>
  );
}
