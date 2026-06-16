import axios from "axios";

import api from "../../../lib/api";
import type {
  PayrollOperationApiError,
  PayrollOperationEnvelope,
  PayrollOperationListEnvelope,
  PayrollOperationRecord,
  PayrollAttendanceSummary,
  PayrollLeaveDashboard,
  PayrollLeaveDashboardEnvelope,
  PayrollLopCalculationBasis,
  PayrollMonthlyProcessingRow,
  PayrollMissedPunchTreatment,
  PayrollPaymentStatus,
  PayrollProcessingExportEnvelope,
  PayrollProcessingExportPayload,
  PayrollProcessingGenerateEnvelope,
  PayrollProcessingImportEnvelope,
  PayrollProcessingImportResult,
  PayrollProcessingRowEnvelope,
  PayrollProcessingRowsEnvelope,
  PayrollProcessingSettings,
  PayrollProcessingSettingsEnvelope,
  PayrollSalaryAdviceBatch,
  PayrollSalaryAdviceEnvelope,
  PayrollSalaryAdviceLine,
  PayrollSalaryAdviceListEnvelope,
} from "../types/payrollOperations";

export type FetchOperationRecordsResult = {
  records: PayrollOperationRecord[];
  summary?: PayrollAttendanceSummary | null;
};

function normalizeApiError(error: unknown, fallback: string): PayrollOperationApiError {
  if (!axios.isAxiosError(error)) {
    return { message: fallback, fieldErrors: {} };
  }

  const payload = error.response?.data as { message?: unknown; detail?: unknown } | undefined;
  const detail = payload?.detail;
  if (typeof detail === "string" && detail.trim()) {
    return { message: detail, fieldErrors: {} };
  }

  if (detail && typeof detail === "object") {
    const detailObject = detail as { message?: unknown; errors?: unknown };
    const fieldErrors =
      detailObject.errors && typeof detailObject.errors === "object"
        ? Object.fromEntries(
            Object.entries(detailObject.errors as Record<string, unknown>).map(([key, value]) => [key, String(value || "")]),
          )
        : {};
    return {
      message: typeof detailObject.message === "string" ? detailObject.message : fallback,
      fieldErrors,
    };
  }

  return {
    message: typeof payload?.message === "string" ? payload.message : fallback,
    fieldErrors: {},
  };
}

export async function fetchOperationRecords(
  apiPath: string,
  entityId: number,
  filters?: { month?: string; date?: string; status?: string },
): Promise<FetchOperationRecordsResult> {
  const response = await api.get<PayrollOperationListEnvelope>(apiPath, {
    params: {
      entity_id: entityId,
      ...(filters?.month ? { month: filters.month } : {}),
      ...(filters?.date ? { date: filters.date } : {}),
      ...(filters?.status ? { status: filters.status } : {}),
    },
  });
  return {
    records: response.data?.data || [],
    summary: response.data?.summary || null,
  };
}

export async function saveOperationRecord({
  apiPath,
  entityId,
  values,
  recordId,
}: {
  apiPath: string;
  entityId: number;
  values: Record<string, unknown>;
  recordId?: number | null;
}): Promise<PayrollOperationEnvelope> {
  const payload = {
    ...values,
    entity_id: entityId,
  };

  if (recordId) {
    const response = await api.put<PayrollOperationEnvelope>(`${apiPath}/${recordId}`, payload);
    return response.data;
  }

  const response = await api.post<PayrollOperationEnvelope>(apiPath, payload);
  return response.data;
}

export async function updateOperationStatus(
  apiPath: string,
  entityId: number,
  recordId: number,
  status: string,
  remarks?: string,
): Promise<PayrollOperationEnvelope> {
  const response = await api.patch<PayrollOperationEnvelope>(`${apiPath}/${recordId}/status`, {
    entity_id: entityId,
    status,
    remarks,
  });
  return response.data;
}

export async function deleteOperationRecord(
  apiPath: string,
  entityId: number,
  recordId: number,
): Promise<PayrollOperationEnvelope> {
  const response = await api.delete<PayrollOperationEnvelope>(`${apiPath}/${recordId}`, {
    params: { entity_id: entityId },
  });
  return response.data;
}

export async function fetchLeaveDashboard(entityId: number, employeeId?: number | null): Promise<PayrollLeaveDashboard> {
  const response = await api.get<PayrollLeaveDashboardEnvelope>("/payroll/leave-dashboard", {
    params: {
      entity_id: entityId,
      ...(employeeId ? { employee_id: employeeId } : {}),
    },
  });
  return response.data.data;
}

export async function selfCheckIn(
  entityId: number,
  payload: { remark?: string; location?: string; locationAddress?: string; latitude?: number | null; longitude?: number | null },
): Promise<PayrollOperationEnvelope> {
  const response = await api.post<PayrollOperationEnvelope>("/payroll/checkin/self", {
    entity_id: entityId,
    remark: payload.remark || null,
    location: payload.location || null,
    location_address: payload.locationAddress || null,
    latitude: payload.latitude ?? null,
    longitude: payload.longitude ?? null,
  });
  return response.data;
}

export async function selfCheckOut(
  entityId: number,
  payload: { remark?: string; location?: string; locationAddress?: string; latitude?: number | null; longitude?: number | null },
): Promise<PayrollOperationEnvelope> {
  const response = await api.post<PayrollOperationEnvelope>("/payroll/checkout/self", {
    entity_id: entityId,
    remark: payload.remark || null,
    location: payload.location || null,
    location_address: payload.locationAddress || null,
    latitude: payload.latitude ?? null,
    longitude: payload.longitude ?? null,
  });
  return response.data;
}

export async function fetchSalaryAdvice(entityId: number, payrollMonth?: string): Promise<PayrollSalaryAdviceListEnvelope["data"]> {
  const response = await api.get<PayrollSalaryAdviceListEnvelope>("/payroll/salary-advice", {
    params: {
      entity_id: entityId,
      ...(payrollMonth ? { month: payrollMonth } : {}),
    },
  });
  return response.data.data;
}

export async function generateDraftSalaryAdvice({
  entityId,
  payrollMonth,
  department,
  employeeGroup,
}: {
  entityId: number;
  payrollMonth: string;
  department?: string;
  employeeGroup?: string;
}): Promise<PayrollSalaryAdviceEnvelope> {
  const response = await api.post<PayrollSalaryAdviceEnvelope>("/payroll/salary-advice/generate-draft", {
    entity_id: entityId,
    payroll_month: payrollMonth,
    department: department || null,
    employee_group: employeeGroup || null,
  });
  return response.data;
}

export async function saveDraftSalaryAdvice(
  entityId: number,
  batchId: number,
  lines: PayrollSalaryAdviceLine[],
): Promise<PayrollSalaryAdviceEnvelope> {
  const response = await api.post<PayrollSalaryAdviceEnvelope>(`/payroll/salary-advice/${batchId}/save-draft`, {
    entity_id: entityId,
    lines,
  });
  return response.data;
}

export async function lockDraftSalaryAdvice(entityId: number, batchId: number): Promise<PayrollSalaryAdviceEnvelope> {
  const response = await api.post<PayrollSalaryAdviceEnvelope>(`/payroll/salary-advice/${batchId}/lock-draft`, {
    entity_id: entityId,
  });
  return response.data;
}

export async function fetchPayrollProcessingSettings(entityId: number): Promise<PayrollProcessingSettings> {
  const response = await api.get<PayrollProcessingSettingsEnvelope>("/payroll/salary-advice/processing-settings", {
    params: { entity_id: entityId },
  });
  return response.data.data;
}

export async function savePayrollProcessingSettings(
  entityId: number,
  lopCalculationBasis: PayrollLopCalculationBasis,
  missedPunchTreatment?: PayrollMissedPunchTreatment,
): Promise<PayrollProcessingSettingsEnvelope> {
  const response = await api.put<PayrollProcessingSettingsEnvelope>("/payroll/salary-advice/processing-settings", {
    entity_id: entityId,
    lop_calculation_basis: lopCalculationBasis,
    ...(missedPunchTreatment ? { missed_punch_payroll_treatment: missedPunchTreatment } : {}),
  });
  return response.data;
}

export async function fetchPayrollProcessingRows(
  entityId: number,
  filters: {
    payrollMonth: string;
    department?: string;
    employeeCategory?: string;
    paymentStatus?: PayrollPaymentStatus | "";
  },
): Promise<PayrollProcessingRowsEnvelope> {
  const response = await api.get<PayrollProcessingRowsEnvelope>("/payroll/salary-advice/monthly-processing", {
    params: {
      entity_id: entityId,
      payroll_month: filters.payrollMonth,
      ...(filters.department ? { department: filters.department } : {}),
      ...(filters.employeeCategory ? { employee_category: filters.employeeCategory } : {}),
      ...(filters.paymentStatus ? { payment_status: filters.paymentStatus } : {}),
    },
  });
  return response.data;
}

export async function generatePayrollProcessing({
  entityId,
  payrollMonth,
  department,
  employeeCategory,
  lopCalculationBasis,
  missedPunchTreatment,
  regenerate,
}: {
  entityId: number;
  payrollMonth: string;
  department?: string;
  employeeCategory?: string;
  lopCalculationBasis: PayrollLopCalculationBasis;
  missedPunchTreatment?: PayrollMissedPunchTreatment;
  regenerate?: boolean;
}): Promise<PayrollProcessingGenerateEnvelope> {
  const response = await api.post<PayrollProcessingGenerateEnvelope>(
    regenerate ? "/payroll/salary-advice/regenerate-payroll" : "/payroll/salary-advice/generate-payroll",
    {
      entity_id: entityId,
      payroll_month: payrollMonth,
      department: department || null,
      employee_category: employeeCategory || null,
      lop_calculation_basis: lopCalculationBasis,
      missed_punch_payroll_treatment: missedPunchTreatment || null,
    },
  );
  return response.data;
}

export async function fetchPayrollProcessingRow(entityId: number, rowId: number): Promise<PayrollMonthlyProcessingRow> {
  const response = await api.get<PayrollProcessingRowEnvelope>(`/payroll/salary-advice/monthly-processing/${rowId}`, {
    params: { entity_id: entityId },
  });
  if (!response.data.data) throw new Error("Payroll row not found.");
  return response.data.data;
}

export async function updatePayrollProcessingRow(
  entityId: number,
  rowId: number,
  values: Pick<PayrollMonthlyProcessingRow, "bonus_incentive" | "ot_amount" | "other_deduction"> & { food_other_deduction?: number; remarks?: string | null },
): Promise<PayrollProcessingRowEnvelope> {
  const response = await api.put<PayrollProcessingRowEnvelope>(`/payroll/salary-advice/monthly-processing/${rowId}`, {
    entity_id: entityId,
    bonus_incentive: values.bonus_incentive,
    ot_amount: values.ot_amount,
    food_other_deduction: values.food_other_deduction || 0,
    other_deduction: values.other_deduction,
    remarks: values.remarks || null,
  });
  return response.data;
}

export async function updatePayrollPaymentStatus(
  entityId: number,
  rowId: number,
  paymentStatus: PayrollPaymentStatus,
): Promise<PayrollProcessingRowEnvelope> {
  const response = await api.patch<PayrollProcessingRowEnvelope>(`/payroll/salary-advice/monthly-processing/${rowId}/payment-status`, {
    entity_id: entityId,
    payment_status: paymentStatus,
  });
  return response.data;
}

export async function deletePayrollProcessingRow(entityId: number, rowId: number): Promise<PayrollProcessingRowEnvelope> {
  const response = await api.delete<PayrollProcessingRowEnvelope>(`/payroll/salary-advice/monthly-processing/${rowId}`, {
    params: { entity_id: entityId },
  });
  return response.data;
}

export async function importPayrollProcessingRows({
  entityId,
  rows,
  commit,
}: {
  entityId: number;
  rows: Record<string, unknown>[];
  commit?: boolean;
}): Promise<PayrollProcessingImportResult> {
  const response = await api.post<PayrollProcessingImportEnvelope>("/payroll/salary-advice/monthly-processing/import", {
    entity_id: entityId,
    rows,
    commit: Boolean(commit),
  });
  return response.data.data;
}

export async function exportPayrollProcessingRows(
  entityId: number,
  filters: {
    payrollMonth: string;
    department?: string;
    employeeCategory?: string;
    paymentStatus?: PayrollPaymentStatus | "";
  },
): Promise<PayrollProcessingExportPayload> {
  const response = await api.get<PayrollProcessingExportEnvelope>("/payroll/salary-advice/monthly-processing/export", {
    params: {
      entity_id: entityId,
      payroll_month: filters.payrollMonth,
      ...(filters.department ? { department: filters.department } : {}),
      ...(filters.employeeCategory ? { employee_category: filters.employeeCategory } : {}),
      ...(filters.paymentStatus ? { payment_status: filters.paymentStatus } : {}),
    },
  });
  return response.data.data;
}

export function parsePayrollOperationError(
  error: unknown,
  fallback = "Unable to process payroll operation request.",
): PayrollOperationApiError {
  return normalizeApiError(error, fallback);
}
