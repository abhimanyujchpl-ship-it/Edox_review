import { RotateCcw, Save } from "lucide-react";
import type { ChangeEvent, ReactNode } from "react";

import { PayrollSelect } from "../PayrollSelect";
import type { CompanyDetailsFormValues } from "../../types/businessSettings";
import { COMPANY_TYPE_OPTIONS, INDIAN_STATE_OPTIONS } from "../../types/businessSettings";

type CompanyDetailsFormProps = {
  values: CompanyDetailsFormValues;
  errors: Record<string, string>;
  saving: boolean;
  readOnly: boolean;
  logoPreviewUrl: string;
  onFieldChange: (field: keyof CompanyDetailsFormValues, value: string | boolean) => void;
  onLogoFileChange: (file: File | null) => void;
  onSaveDraft: () => void;
  onSaveCompleted: () => void;
  onReset: () => void;
};

const inputClass =
  "w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-50 disabled:text-slate-500";
const textareaClass =
  "w-full min-h-[64px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-50 disabled:text-slate-500";

function currentDate(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function Field({
  label,
  htmlFor,
  required,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  required?: boolean;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-xs font-medium text-slate-700 mb-1">
        {label}
        {required && <span className="text-red-500"> *</span>}
      </label>
      {children}
      {error ? <p className="mt-1 text-xs text-red-600">{error}</p> : null}
    </div>
  );
}

function CardSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
      <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">{children}</div>
    </section>
  );
}

export default function CompanyDetailsForm({
  values,
  errors,
  saving,
  readOnly,
  logoPreviewUrl,
  onFieldChange,
  onLogoFileChange,
  onSaveDraft,
  onSaveCompleted,
  onReset,
}: CompanyDetailsFormProps) {
  function handleTextChange(field: keyof CompanyDetailsFormValues) {
    return (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      onFieldChange(field, event.target.value);
    };
  }

  return (
    <div className="payroll-action-form-shell space-y-4">
      <section className="payroll-form-toolbar payroll-form-toolbar--actions rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <p className="text-sm font-semibold text-slate-900">Company Details Actions</p>
            <p className="mt-1 text-xs text-slate-500">Save, complete, or reset this company setup without scrolling.</p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onSaveDraft}
              disabled={saving || readOnly}
              className="h-10 px-4 rounded-lg border border-slate-200 bg-white text-sm text-slate-700 hover:bg-slate-100 transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? "Saving..." : "Save Draft"}
            </button>
            <button
              type="button"
              onClick={onSaveCompleted}
              disabled={saving || readOnly}
              className="h-10 px-4 rounded-lg bg-slate-900 text-white text-sm hover:bg-slate-800 transition disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
            >
              <Save className="w-4 h-4" />
              Save & Mark Completed
            </button>
            <button
              type="button"
              onClick={onReset}
              disabled={saving}
              className="h-10 px-4 rounded-lg border border-slate-200 bg-white text-sm text-slate-700 hover:bg-slate-100 transition disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-4 h-4" />
              Reset
            </button>
          </div>
        </div>
      </section>

      <div className="payroll-action-form-body space-y-4">
      <CardSection title="Basic Company Information">
        <Field label="Entity / Company Name" htmlFor="company_name" required error={errors.company_name}>
          <input
            id="company_name"
            className={inputClass}
            value={values.company_name}
            onChange={handleTextChange("company_name")}
            placeholder="Entity name"
            disabled={readOnly}
          />
        </Field>

        <Field label="Payroll Display Name" htmlFor="payroll_display_name" required error={errors.payroll_display_name}>
          <input
            id="payroll_display_name"
            className={inputClass}
            value={values.payroll_display_name}
            onChange={handleTextChange("payroll_display_name")}
            placeholder="Ranju Testing Payroll"
            disabled={readOnly}
          />
        </Field>

        <Field label="Legal Name" htmlFor="legal_name" required error={errors.legal_name}>
          <input
            id="legal_name"
            className={inputClass}
            value={values.legal_name}
            onChange={handleTextChange("legal_name")}
            placeholder="Ranju Testing Private Limited"
            disabled={readOnly}
          />
        </Field>

        <Field label="Company Code" htmlFor="company_code" error={errors.company_code}>
          <input
            id="company_code"
            className={inputClass}
            value={values.company_code}
            onChange={handleTextChange("company_code")}
            placeholder="RANJU001"
            disabled={readOnly}
          />
        </Field>

        <Field label="Company Type" htmlFor="company_type" error={errors.company_type}>
          <PayrollSelect
            id="company_type"
            value={values.company_type}
            onChange={(nextValue) => onFieldChange("company_type", nextValue)}
            disabled={readOnly}
            options={COMPANY_TYPE_OPTIONS.map((item) => ({ value: item, label: item }))}
            placeholder="Select company type"
          />
        </Field>

        <Field label="Date of Incorporation" htmlFor="date_of_incorporation" error={errors.date_of_incorporation}>
          <input
            id="date_of_incorporation"
            type="date"
            className={inputClass}
            value={values.date_of_incorporation}
            max={currentDate()}
            onChange={handleTextChange("date_of_incorporation")}
            disabled={readOnly}
          />
        </Field>

        <Field label="Payroll Start Month" htmlFor="payroll_start_month" required error={errors.payroll_start_month}>
          <input
            id="payroll_start_month"
            type="month"
            className={inputClass}
            value={values.payroll_start_month}
            onChange={handleTextChange("payroll_start_month")}
            disabled={readOnly}
          />
        </Field>
      </CardSection>

      <CardSection title="Registered Address">
        <Field label="Address Line 1" htmlFor="address_line_1" required error={errors.address_line_1}>
          <input
            id="address_line_1"
            className={inputClass}
            value={values.address_line_1}
            onChange={handleTextChange("address_line_1")}
            disabled={readOnly}
          />
        </Field>

        <Field label="Address Line 2" htmlFor="address_line_2" error={errors.address_line_2}>
          <input
            id="address_line_2"
            className={inputClass}
            value={values.address_line_2}
            onChange={handleTextChange("address_line_2")}
            disabled={readOnly}
          />
        </Field>

        <Field label="City" htmlFor="city" required error={errors.city}>
          <input id="city" className={inputClass} value={values.city} onChange={handleTextChange("city")} disabled={readOnly} />
        </Field>

        <Field label="State" htmlFor="state" required error={errors.state}>
          <PayrollSelect
            id="state"
            value={values.state}
            onChange={(nextValue) => onFieldChange("state", nextValue)}
            disabled={readOnly}
            options={INDIAN_STATE_OPTIONS.map((stateOption) => ({ value: stateOption, label: stateOption }))}
            placeholder="Select state"
          />
        </Field>

        <Field label="Country" htmlFor="country" required error={errors.country}>
          <input
            id="country"
            className={inputClass}
            value={values.country}
            onChange={handleTextChange("country")}
            disabled={readOnly}
          />
        </Field>

        <Field label="PIN Code" htmlFor="pin_code" required error={errors.pin_code}>
          <input
            id="pin_code"
            className={inputClass}
            value={values.pin_code}
            onChange={handleTextChange("pin_code")}
            maxLength={6}
            disabled={readOnly}
          />
        </Field>
      </CardSection>

      <CardSection title="Contact Information">
        <Field label="HR/Payroll Contact Person" htmlFor="contact_person" required error={errors.contact_person}>
          <input
            id="contact_person"
            className={inputClass}
            value={values.contact_person}
            onChange={handleTextChange("contact_person")}
            disabled={readOnly}
          />
        </Field>

        <Field label="Contact Email" htmlFor="contact_email" required error={errors.contact_email}>
          <input
            id="contact_email"
            type="email"
            className={inputClass}
            value={values.contact_email}
            onChange={handleTextChange("contact_email")}
            disabled={readOnly}
          />
        </Field>

        <Field label="Contact Mobile Number" htmlFor="contact_mobile" required error={errors.contact_mobile}>
          <input
            id="contact_mobile"
            className={inputClass}
            value={values.contact_mobile}
            onChange={handleTextChange("contact_mobile")}
            maxLength={10}
            disabled={readOnly}
          />
        </Field>

        <Field label="Alternate Email" htmlFor="alternate_email" error={errors.alternate_email}>
          <input
            id="alternate_email"
            type="email"
            className={inputClass}
            value={values.alternate_email}
            onChange={handleTextChange("alternate_email")}
            disabled={readOnly}
          />
        </Field>

        <Field label="Website" htmlFor="website" error={errors.website}>
          <input
            id="website"
            className={inputClass}
            value={values.website}
            onChange={handleTextChange("website")}
            placeholder="https://example.com"
            disabled={readOnly}
          />
        </Field>
      </CardSection>

      <CardSection title="Tax and Statutory Identifiers">
        <Field label="PAN" htmlFor="pan" error={errors.pan}>
          <input id="pan" className={inputClass} value={values.pan} onChange={handleTextChange("pan")} disabled={readOnly} />
        </Field>

        <Field label="TAN" htmlFor="tan" error={errors.tan}>
          <input id="tan" className={inputClass} value={values.tan} onChange={handleTextChange("tan")} disabled={readOnly} />
        </Field>

        <Field label="GSTIN" htmlFor="gstin" error={errors.gstin}>
          <input id="gstin" className={inputClass} value={values.gstin} onChange={handleTextChange("gstin")} disabled={readOnly} />
        </Field>

        <Field label="CIN / LLPIN" htmlFor="cin_or_llpin" error={errors.cin_or_llpin}>
          <input
            id="cin_or_llpin"
            className={inputClass}
            value={values.cin_or_llpin}
            onChange={handleTextChange("cin_or_llpin")}
            disabled={readOnly}
          />
        </Field>

        <Field label="PF Establishment Code" htmlFor="pf_establishment_code" error={errors.pf_establishment_code}>
          <input
            id="pf_establishment_code"
            className={inputClass}
            value={values.pf_establishment_code}
            onChange={handleTextChange("pf_establishment_code")}
            disabled={readOnly}
          />
        </Field>

        <Field label="ESIC Employer Code" htmlFor="esic_employer_code" error={errors.esic_employer_code}>
          <input
            id="esic_employer_code"
            className={inputClass}
            value={values.esic_employer_code}
            onChange={handleTextChange("esic_employer_code")}
            disabled={readOnly}
          />
        </Field>

        <Field
          label="Professional Tax Registration Number"
          htmlFor="professional_tax_registration_number"
          error={errors.professional_tax_registration_number}
        >
          <input
            id="professional_tax_registration_number"
            className={inputClass}
            value={values.professional_tax_registration_number}
            onChange={handleTextChange("professional_tax_registration_number")}
            disabled={readOnly}
          />
        </Field>

        <Field
          label="Labour Welfare Fund Registration Number"
          htmlFor="labour_welfare_fund_registration_number"
          error={errors.labour_welfare_fund_registration_number}
        >
          <input
            id="labour_welfare_fund_registration_number"
            className={inputClass}
            value={values.labour_welfare_fund_registration_number}
            onChange={handleTextChange("labour_welfare_fund_registration_number")}
            disabled={readOnly}
          />
        </Field>
      </CardSection>

      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <h2 className="text-sm font-semibold text-slate-900">Payroll Branding</h2>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Company Logo" htmlFor="logo_upload" error={errors.logo_url}>
            <input
              id="logo_upload"
              type="file"
              accept=".png,.jpg,.jpeg,image/png,image/jpeg"
              className={inputClass}
              onChange={(event) => onLogoFileChange(event.target.files?.[0] || null)}
              disabled={readOnly}
            />
            <p className="mt-1 text-[11px] text-slate-500">PNG/JPG/JPEG supported. Logo upload API will be enabled in the next phase.</p>
            {logoPreviewUrl ? (
              <img src={logoPreviewUrl} alt="Company logo preview" className="mt-2 h-14 w-14 rounded-lg border border-slate-200 object-contain bg-white" />
            ) : null}
          </Field>

          <Field label="Payslip Footer Text" htmlFor="payslip_footer_text" error={errors.payslip_footer_text}>
            <textarea
              id="payslip_footer_text"
              className={textareaClass}
              value={values.payslip_footer_text}
              onChange={handleTextChange("payslip_footer_text")}
              disabled={readOnly}
            />
          </Field>

          <Field label="Authorized Signatory Name" htmlFor="authorized_signatory_name" error={errors.authorized_signatory_name}>
            <input
              id="authorized_signatory_name"
              className={inputClass}
              value={values.authorized_signatory_name}
              onChange={handleTextChange("authorized_signatory_name")}
              disabled={readOnly}
            />
          </Field>

          <Field
            label="Authorized Signatory Designation"
            htmlFor="authorized_signatory_designation"
            error={errors.authorized_signatory_designation}
          >
            <input
              id="authorized_signatory_designation"
              className={inputClass}
              value={values.authorized_signatory_designation}
              onChange={handleTextChange("authorized_signatory_designation")}
              disabled={readOnly}
            />
          </Field>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <h2 className="text-sm font-semibold text-slate-900">Status</h2>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Setup Status" htmlFor="setup_status">
            <input id="setup_status" className={`${inputClass} bg-slate-50`} value={values.setup_status} readOnly />
          </Field>

          <Field label="Is Active" htmlFor="is_active">
            <label className="inline-flex h-10 w-full items-center rounded-lg border border-slate-200 px-3 gap-2">
              <input
                id="is_active"
                type="checkbox"
                checked={values.is_active}
                onChange={(event) => onFieldChange("is_active", event.target.checked)}
                disabled={readOnly}
              />
              <span className="text-sm text-slate-700">{values.is_active ? "Active" : "Inactive"}</span>
            </label>
          </Field>
        </div>
      </section>

      </div>
    </div>
  );
}
