import { RotateCcw, Save } from "lucide-react";
import type { ChangeEvent, ReactNode } from "react";

import { PayrollSelect, toPayrollSelectOptions } from "../PayrollSelect";
import PayoutDateRuleSummary from "./PayoutDateRuleSummary";
import {
  APPROVAL_LEVEL_OPTIONS,
  CUTOFF_TYPE_OPTIONS,
  HOLIDAY_CALENDAR_SOURCE_OPTIONS,
  MISSING_DAY_HANDLING_OPTIONS,
  PAYOUT_DATE_TYPE_OPTIONS,
  PAYOUT_MONTH_OPTIONS,
  PAYROLL_APPROVAL_DEADLINE_TYPE_OPTIONS,
  PAYROLL_CYCLE_OPTIONS,
  PAYROLL_FREQUENCY_OPTIONS,
  PAYSLIP_RELEASE_TIMING_OPTIONS,
  REMINDER_RECIPIENT_OPTIONS,
  WEEKEND_HOLIDAY_ADJUSTMENT_OPTIONS,
  type PayoutDateFormValues,
  type ReminderRecipient,
} from "../../types/businessSettings";

type ChecklistItem = {
  label: string;
  done: boolean;
};

type PayoutDateFormProps = {
  values: PayoutDateFormValues;
  errors: Record<string, string>;
  saving: boolean;
  readOnly: boolean;
  checklistItems: ChecklistItem[];
  onFieldChange: (field: keyof PayoutDateFormValues, value: any) => void;
  onSaveDraft: () => void;
  onSaveCompleted: () => void;
  onReset: () => void;
};

const inputClass =
  "w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-50 disabled:text-slate-500";
const textareaClass =
  "w-full min-h-[64px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-50 disabled:text-slate-500";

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

export default function PayoutDateForm({
  values,
  errors,
  saving,
  readOnly,
  checklistItems,
  onFieldChange,
  onSaveDraft,
  onSaveCompleted,
  onReset,
}: PayoutDateFormProps) {
  function handleTextChange(field: keyof PayoutDateFormValues) {
    return (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      onFieldChange(field, event.target.value);
    };
  }

  function handleSelectChange(field: keyof PayoutDateFormValues) {
    return (nextValue: string) => {
      onFieldChange(field, nextValue);
    };
  }

  function handleBooleanChange(field: keyof PayoutDateFormValues) {
    return (event: ChangeEvent<HTMLInputElement>) => {
      onFieldChange(field, event.target.checked);
    };
  }

  function toggleReminderRecipient(recipient: ReminderRecipient) {
    const current = values.reminder_recipients || [];
    const next = current.includes(recipient) ? current.filter((item) => item !== recipient) : [...current, recipient];
    onFieldChange("reminder_recipients", next);
  }

  return (
    <div className="payroll-action-form-shell space-y-4">
      <section className="payroll-form-toolbar payroll-form-toolbar--actions rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <p className="text-sm font-semibold text-slate-900">Payout Date Actions</p>
            <p className="mt-1 text-xs text-slate-500">Save, complete, or reset this payout configuration without scrolling.</p>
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
      <CardSection title="Basic Payout Configuration">
        <Field label="Entity Name" htmlFor="entity_name">
          <input id="entity_name" className={`${inputClass} bg-slate-50`} value={values.entity_name} readOnly />
        </Field>

        <Field label="Configuration Name" htmlFor="configuration_name" required error={errors.configuration_name}>
          <input
            id="configuration_name"
            className={inputClass}
            value={values.configuration_name}
            onChange={handleTextChange("configuration_name")}
            disabled={readOnly}
          />
        </Field>

        <Field label="Payroll Frequency" htmlFor="payroll_frequency" required error={errors.payroll_frequency}>
          <PayrollSelect
            id="payroll_frequency"
            value={values.payroll_frequency}
            onChange={handleSelectChange("payroll_frequency")}
            disabled={readOnly}
            options={toPayrollSelectOptions(PAYROLL_FREQUENCY_OPTIONS)}
            placeholder="Select payroll frequency"
          />
        </Field>

        <Field label="Effective From Month" htmlFor="effective_from_month" required error={errors.effective_from_month}>
          <input
            id="effective_from_month"
            type="month"
            className={inputClass}
            value={values.effective_from_month}
            onChange={handleTextChange("effective_from_month")}
            disabled={readOnly}
          />
        </Field>

        <Field label="Effective To Month" htmlFor="effective_to_month" error={errors.effective_to_month}>
          <input
            id="effective_to_month"
            type="month"
            className={inputClass}
            value={values.effective_to_month}
            onChange={handleTextChange("effective_to_month")}
            disabled={readOnly}
          />
        </Field>

        <Field label="Is Default Configuration" htmlFor="is_default">
          <label className="inline-flex h-10 w-full items-center rounded-lg border border-slate-200 px-3 gap-2">
            <input id="is_default" type="checkbox" checked={values.is_default} onChange={handleBooleanChange("is_default")} disabled={readOnly} />
            <span className="text-sm text-slate-700">{values.is_default ? "Default" : "Not Default"}</span>
          </label>
        </Field>

        <Field label="Is Active" htmlFor="is_active">
          <label className="inline-flex h-10 w-full items-center rounded-lg border border-slate-200 px-3 gap-2">
            <input id="is_active" type="checkbox" checked={values.is_active} onChange={handleBooleanChange("is_active")} disabled={readOnly} />
            <span className="text-sm text-slate-700">{values.is_active ? "Active" : "Inactive"}</span>
          </label>
        </Field>
      </CardSection>

      <CardSection title="Payroll Cycle Rule">
        <Field label="Payroll Cycle Type" htmlFor="payroll_cycle_type" required error={errors.payroll_cycle_type}>
          <PayrollSelect
            id="payroll_cycle_type"
            value={values.payroll_cycle_type}
            onChange={handleSelectChange("payroll_cycle_type")}
            disabled={readOnly}
            options={toPayrollSelectOptions(PAYROLL_CYCLE_OPTIONS)}
            placeholder="Select cycle type"
          />
        </Field>

        {values.payroll_cycle_type === "custom_cycle" ? (
          <>
            <Field label="Cycle Start Day" htmlFor="cycle_start_day" required error={errors.cycle_start_day}>
              <input
                id="cycle_start_day"
                type="number"
                className={inputClass}
                value={values.cycle_start_day}
                onChange={handleTextChange("cycle_start_day")}
                min={1}
                max={31}
                disabled={readOnly}
              />
            </Field>
            <Field label="Cycle End Day" htmlFor="cycle_end_day" required error={errors.cycle_end_day}>
              <input
                id="cycle_end_day"
                type="number"
                className={inputClass}
                value={values.cycle_end_day}
                onChange={handleTextChange("cycle_end_day")}
                min={1}
                max={31}
                disabled={readOnly}
              />
            </Field>
          </>
        ) : (
          <div className="sm:col-span-2 xl:col-span-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs text-slate-600">Calendar Month: Salary period will be 1st to last day of the selected payroll month.</p>
          </div>
        )}
      </CardSection>

      <CardSection title="Salary Payout Date Rule">
        <Field label="Payout Month" htmlFor="payout_month" required error={errors.payout_month}>
          <PayrollSelect
            id="payout_month"
            value={values.payout_month}
            onChange={handleSelectChange("payout_month")}
            disabled={readOnly}
            options={toPayrollSelectOptions(PAYOUT_MONTH_OPTIONS)}
            placeholder="Select payout month"
          />
        </Field>

        <Field label="Payout Date Type" htmlFor="payout_date_type" required error={errors.payout_date_type}>
          <PayrollSelect
            id="payout_date_type"
            value={values.payout_date_type}
            onChange={handleSelectChange("payout_date_type")}
            disabled={readOnly}
            options={toPayrollSelectOptions(PAYOUT_DATE_TYPE_OPTIONS)}
            placeholder="Select payout date type"
          />
        </Field>

        {values.payout_date_type === "fixed_day" ? (
          <>
            <Field label="Fixed Payout Day" htmlFor="fixed_payout_day" required error={errors.fixed_payout_day}>
              <input
                id="fixed_payout_day"
                type="number"
                className={inputClass}
                value={values.fixed_payout_day}
                onChange={handleTextChange("fixed_payout_day")}
                min={1}
                max={31}
                disabled={readOnly}
              />
            </Field>

            <Field label="Missing Day Handling" htmlFor="missing_day_handling" required error={errors.missing_day_handling}>
              <PayrollSelect
                id="missing_day_handling"
                value={values.missing_day_handling}
                onChange={handleSelectChange("missing_day_handling")}
                disabled={readOnly}
                options={toPayrollSelectOptions(MISSING_DAY_HANDLING_OPTIONS)}
                placeholder="Select handling"
              />
            </Field>
          </>
        ) : null}

        <Field
          label="Weekend / Holiday Adjustment"
          htmlFor="weekend_holiday_adjustment"
          required
          error={errors.weekend_holiday_adjustment}
        >
          <PayrollSelect
            id="weekend_holiday_adjustment"
            value={values.weekend_holiday_adjustment}
            onChange={handleSelectChange("weekend_holiday_adjustment")}
            disabled={readOnly}
            options={toPayrollSelectOptions(WEEKEND_HOLIDAY_ADJUSTMENT_OPTIONS)}
            placeholder="Select adjustment"
          />
        </Field>

        <Field label="Holiday Calendar Source" htmlFor="holiday_calendar_source" error={errors.holiday_calendar_source}>
          <PayrollSelect
            id="holiday_calendar_source"
            value={values.holiday_calendar_source}
            onChange={handleSelectChange("holiday_calendar_source")}
            disabled={readOnly}
            options={toPayrollSelectOptions(HOLIDAY_CALENDAR_SOURCE_OPTIONS)}
            placeholder="Select source"
          />
        </Field>

        <div className="sm:col-span-2 xl:col-span-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <p className="text-xs text-slate-600">
            Holiday calendar adjustment will be connected when Holiday Settings are implemented.
          </p>
        </div>
      </CardSection>

      <CardSection title="Payroll Cutoff Dates">
        <Field label="Attendance Cutoff Type" htmlFor="attendance_cutoff_type" required error={errors.attendance_cutoff_type}>
          <PayrollSelect
            id="attendance_cutoff_type"
            value={values.attendance_cutoff_type}
            onChange={handleSelectChange("attendance_cutoff_type")}
            disabled={readOnly}
            options={toPayrollSelectOptions(CUTOFF_TYPE_OPTIONS)}
            placeholder="Select cutoff type"
          />
        </Field>
        <Field label="Attendance Cutoff Day" htmlFor="attendance_cutoff_day" required error={errors.attendance_cutoff_day}>
          <input
            id="attendance_cutoff_day"
            type="number"
            className={inputClass}
            value={values.attendance_cutoff_day}
            onChange={handleTextChange("attendance_cutoff_day")}
            disabled={readOnly}
          />
        </Field>

        <Field label="Leave Approval Cutoff Type" htmlFor="leave_approval_cutoff_type" required error={errors.leave_approval_cutoff_type}>
          <PayrollSelect
            id="leave_approval_cutoff_type"
            value={values.leave_approval_cutoff_type}
            onChange={handleSelectChange("leave_approval_cutoff_type")}
            disabled={readOnly}
            options={toPayrollSelectOptions(CUTOFF_TYPE_OPTIONS)}
            placeholder="Select cutoff type"
          />
        </Field>
        <Field label="Leave Approval Cutoff Day" htmlFor="leave_approval_cutoff_day" required error={errors.leave_approval_cutoff_day}>
          <input
            id="leave_approval_cutoff_day"
            type="number"
            className={inputClass}
            value={values.leave_approval_cutoff_day}
            onChange={handleTextChange("leave_approval_cutoff_day")}
            disabled={readOnly}
          />
        </Field>

        <Field label="Reimbursement Cutoff Type" htmlFor="reimbursement_cutoff_type" required error={errors.reimbursement_cutoff_type}>
          <PayrollSelect
            id="reimbursement_cutoff_type"
            value={values.reimbursement_cutoff_type}
            onChange={handleSelectChange("reimbursement_cutoff_type")}
            disabled={readOnly}
            options={toPayrollSelectOptions(CUTOFF_TYPE_OPTIONS)}
            placeholder="Select cutoff type"
          />
        </Field>
        <Field label="Reimbursement Cutoff Day" htmlFor="reimbursement_cutoff_day" required error={errors.reimbursement_cutoff_day}>
          <input
            id="reimbursement_cutoff_day"
            type="number"
            className={inputClass}
            value={values.reimbursement_cutoff_day}
            onChange={handleTextChange("reimbursement_cutoff_day")}
            disabled={readOnly}
          />
        </Field>

        <Field label="Variable Pay Input Cutoff Type" htmlFor="variable_pay_cutoff_type" required error={errors.variable_pay_cutoff_type}>
          <PayrollSelect
            id="variable_pay_cutoff_type"
            value={values.variable_pay_cutoff_type}
            onChange={handleSelectChange("variable_pay_cutoff_type")}
            disabled={readOnly}
            options={toPayrollSelectOptions(CUTOFF_TYPE_OPTIONS)}
            placeholder="Select cutoff type"
          />
        </Field>
        <Field label="Variable Pay Input Cutoff Day" htmlFor="variable_pay_cutoff_day" required error={errors.variable_pay_cutoff_day}>
          <input
            id="variable_pay_cutoff_day"
            type="number"
            className={inputClass}
            value={values.variable_pay_cutoff_day}
            onChange={handleTextChange("variable_pay_cutoff_day")}
            disabled={readOnly}
          />
        </Field>

        <Field
          label="Payroll Approval Deadline Type"
          htmlFor="payroll_approval_deadline_type"
          required
          error={errors.payroll_approval_deadline_type}
        >
          <PayrollSelect
            id="payroll_approval_deadline_type"
            value={values.payroll_approval_deadline_type}
            onChange={handleSelectChange("payroll_approval_deadline_type")}
            disabled={readOnly}
            options={toPayrollSelectOptions(PAYROLL_APPROVAL_DEADLINE_TYPE_OPTIONS)}
            placeholder="Select deadline type"
          />
        </Field>
        <Field
          label="Payroll Approval Deadline Day"
          htmlFor="payroll_approval_deadline_day"
          required
          error={errors.payroll_approval_deadline_day}
        >
          <input
            id="payroll_approval_deadline_day"
            type="number"
            className={inputClass}
            value={values.payroll_approval_deadline_day}
            onChange={handleTextChange("payroll_approval_deadline_day")}
            disabled={readOnly}
          />
        </Field>
      </CardSection>

      <CardSection title="Payslip Release Rule">
        <Field label="Auto Release Payslip" htmlFor="auto_release_payslip">
          <label className="inline-flex h-10 w-full items-center rounded-lg border border-slate-200 px-3 gap-2">
            <input
              id="auto_release_payslip"
              type="checkbox"
              checked={values.auto_release_payslip}
              onChange={handleBooleanChange("auto_release_payslip")}
              disabled={readOnly}
            />
            <span className="text-sm text-slate-700">{values.auto_release_payslip ? "Enabled" : "Disabled"}</span>
          </label>
        </Field>

        <Field label="Payslip Release Timing" htmlFor="payslip_release_timing" error={errors.payslip_release_timing}>
          <PayrollSelect
            id="payslip_release_timing"
            value={values.payslip_release_timing}
            onChange={handleSelectChange("payslip_release_timing")}
            disabled={readOnly || !values.auto_release_payslip}
            options={toPayrollSelectOptions(PAYSLIP_RELEASE_TIMING_OPTIONS)}
            placeholder="Select release timing"
          />
        </Field>

        {values.auto_release_payslip && values.payslip_release_timing === "fixed_days_after_payout" ? (
          <Field label="Release Days After Payout" htmlFor="release_days_after_payout" required error={errors.release_days_after_payout}>
            <input
              id="release_days_after_payout"
              type="number"
              className={inputClass}
              value={values.release_days_after_payout}
              onChange={handleTextChange("release_days_after_payout")}
              min={0}
              max={30}
              disabled={readOnly}
            />
          </Field>
        ) : null}

        <Field label="Send Payslip Email Notification" htmlFor="send_payslip_email_notification">
          <label className="inline-flex h-10 w-full items-center rounded-lg border border-slate-200 px-3 gap-2">
            <input
              id="send_payslip_email_notification"
              type="checkbox"
              checked={values.send_payslip_email_notification}
              onChange={handleBooleanChange("send_payslip_email_notification")}
              disabled={readOnly}
            />
            <span className="text-sm text-slate-700">{values.send_payslip_email_notification ? "Enabled" : "Disabled"}</span>
          </label>
        </Field>

        <Field label="Send Employee App Notification" htmlFor="send_employee_app_notification">
          <label className="inline-flex h-10 w-full items-center rounded-lg border border-slate-200 px-3 gap-2">
            <input
              id="send_employee_app_notification"
              type="checkbox"
              checked={values.send_employee_app_notification}
              onChange={handleBooleanChange("send_employee_app_notification")}
              disabled={readOnly}
            />
            <span className="text-sm text-slate-700">{values.send_employee_app_notification ? "Enabled" : "Disabled"}</span>
          </label>
        </Field>
      </CardSection>

      <CardSection title="Payroll Lock and Hold Rules">
        <Field label="Allow Salary Hold" htmlFor="allow_salary_hold">
          <label className="inline-flex h-10 w-full items-center rounded-lg border border-slate-200 px-3 gap-2">
            <input id="allow_salary_hold" type="checkbox" checked={values.allow_salary_hold} onChange={handleBooleanChange("allow_salary_hold")} disabled={readOnly} />
            <span className="text-sm text-slate-700">{values.allow_salary_hold ? "Enabled" : "Disabled"}</span>
          </label>
        </Field>

        <Field label="Allow Payroll Reopen After Lock" htmlFor="allow_payroll_reopen_after_lock">
          <label className="inline-flex h-10 w-full items-center rounded-lg border border-slate-200 px-3 gap-2">
            <input
              id="allow_payroll_reopen_after_lock"
              type="checkbox"
              checked={values.allow_payroll_reopen_after_lock}
              onChange={handleBooleanChange("allow_payroll_reopen_after_lock")}
              disabled={readOnly}
            />
            <span className="text-sm text-slate-700">{values.allow_payroll_reopen_after_lock ? "Enabled" : "Disabled"}</span>
          </label>
        </Field>

        <Field label="Auto Lock Payroll After Payout" htmlFor="auto_lock_payroll_after_payout">
          <label className="inline-flex h-10 w-full items-center rounded-lg border border-slate-200 px-3 gap-2">
            <input
              id="auto_lock_payroll_after_payout"
              type="checkbox"
              checked={values.auto_lock_payroll_after_payout}
              onChange={handleBooleanChange("auto_lock_payroll_after_payout")}
              disabled={readOnly}
            />
            <span className="text-sm text-slate-700">{values.auto_lock_payroll_after_payout ? "Enabled" : "Disabled"}</span>
          </label>
        </Field>

        <Field label="Lock After Days" htmlFor="lock_after_days" error={errors.lock_after_days}>
          <input
            id="lock_after_days"
            type="number"
            className={inputClass}
            value={values.lock_after_days}
            onChange={handleTextChange("lock_after_days")}
            min={0}
            max={30}
            disabled={readOnly || !values.auto_lock_payroll_after_payout}
          />
        </Field>

        <Field label="Require Approval Before Payout" htmlFor="require_approval_before_payout">
          <label className="inline-flex h-10 w-full items-center rounded-lg border border-slate-200 px-3 gap-2">
            <input
              id="require_approval_before_payout"
              type="checkbox"
              checked={values.require_approval_before_payout}
              onChange={handleBooleanChange("require_approval_before_payout")}
              disabled={readOnly}
            />
            <span className="text-sm text-slate-700">{values.require_approval_before_payout ? "Enabled" : "Disabled"}</span>
          </label>
        </Field>

        <Field label="Approval Levels" htmlFor="approval_levels" error={errors.approval_levels}>
          <PayrollSelect
            id="approval_levels"
            value={values.approval_levels}
            onChange={handleSelectChange("approval_levels")}
            disabled={readOnly || !values.require_approval_before_payout}
            options={toPayrollSelectOptions(APPROVAL_LEVEL_OPTIONS)}
            placeholder="Select approval levels"
          />
        </Field>
      </CardSection>

      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <h2 className="text-sm font-semibold text-slate-900">Reminder Settings</h2>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Enable Payroll Reminders" htmlFor="enable_payroll_reminders">
            <label className="inline-flex h-10 w-full items-center rounded-lg border border-slate-200 px-3 gap-2">
              <input
                id="enable_payroll_reminders"
                type="checkbox"
                checked={values.enable_payroll_reminders}
                onChange={handleBooleanChange("enable_payroll_reminders")}
                disabled={readOnly}
              />
              <span className="text-sm text-slate-700">{values.enable_payroll_reminders ? "Enabled" : "Disabled"}</span>
            </label>
          </Field>

          <Field label="Reminder Days Before Payout" htmlFor="reminder_days_before_payout" error={errors.reminder_days_before_payout}>
            <input
              id="reminder_days_before_payout"
              className={inputClass}
              value={values.reminder_days_before_payout}
              onChange={handleTextChange("reminder_days_before_payout")}
              placeholder="7, 3, 1"
              disabled={readOnly || !values.enable_payroll_reminders}
            />
          </Field>

          <div className="sm:col-span-2 xl:col-span-2">
            <p className="block text-xs font-medium text-slate-700 mb-2">Send Reminder To</p>
            <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-3 md:grid-cols-2">
              {REMINDER_RECIPIENT_OPTIONS.map((option) => (
                <label key={option.value} className="inline-flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={values.reminder_recipients.includes(option.value)}
                    onChange={() => toggleReminderRecipient(option.value)}
                    disabled={readOnly || !values.enable_payroll_reminders}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
            {errors.reminder_recipients ? <p className="mt-1 text-xs text-red-600">{errors.reminder_recipients}</p> : null}
          </div>

          <Field label="Reminder Message" htmlFor="reminder_message" error={errors.reminder_message}>
            <textarea
              id="reminder_message"
              className={textareaClass}
              value={values.reminder_message}
              onChange={handleTextChange("reminder_message")}
              disabled={readOnly || !values.enable_payroll_reminders}
            />
          </Field>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">Setup Status</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Setup Status" htmlFor="setup_status">
            <input id="setup_status" className={`${inputClass} bg-slate-50`} value={values.setup_status} readOnly />
          </Field>
        </div>

        <PayoutDateRuleSummary items={checklistItems} />

      </section>
      </div>
    </div>
  );
}
