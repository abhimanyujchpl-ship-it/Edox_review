import axios from "axios";

import api from "../../../lib/api";

export type PayrollOutputApiError = {
  message: string;
  fieldErrors: Record<string, string>;
};

export type PayrollPayoutLine = {
  id: number;
  employee_code?: string | null;
  employee_name?: string | null;
  department?: string | null;
  designation?: string | null;
  net_payable: number;
  payment_mode?: string | null;
  payment_date?: string | null;
  payment_reference?: string | null;
  payment_remarks?: string | null;
  status: string;
  payload: Record<string, unknown>;
};

export type PayrollPayoutBatch = {
  id: number;
  entity_id: number;
  salary_advice_batch_id?: number | null;
  payroll_month: string;
  status: string;
  total_employees: number;
  total_net_payable: number;
  payload: Record<string, unknown>;
  lines: PayrollPayoutLine[];
  updated_at?: string | null;
};

export type PayrollReportData = {
  report_key: string;
  title: string;
  filters: Record<string, unknown>;
  columns: string[];
  rows: Record<string, unknown>[];
  totals: Record<string, number>;
  generated_at: string;
  disclaimer?: string | null;
};

export type PayrollDashboardData = {
  payroll_month: string;
  cards: Record<string, number | string>;
  charts: Record<string, Array<{ label: string; value: number }>>;
};

export type PayrollOnboardingData = {
  items: Array<{ key: string; label: string; path: string; completed: boolean }>;
  completed: number;
  total: number;
  percentage: number;
};

export type PayrollNotificationRecord = {
  id: number;
  entity_id: number;
  audience?: string | null;
  notification_type?: string | null;
  title: string;
  message: string;
  scheduled_at?: string | null;
  status: string;
  payload: Record<string, unknown>;
  updated_at?: string | null;
};

export type PayrollTicketComment = {
  id: number;
  comment_text: string;
  created_at?: string | null;
};

export type PayrollTicketRecord = {
  id: number;
  entity_id: number;
  employee_code?: string | null;
  employee_name?: string | null;
  category: string;
  priority: string;
  description: string;
  assigned_to?: string | null;
  status: string;
  payload: Record<string, unknown>;
  comments: PayrollTicketComment[];
  updated_at?: string | null;
};

function normalizeApiError(error: unknown, fallback: string): PayrollOutputApiError {
  if (!axios.isAxiosError(error)) return { message: fallback, fieldErrors: {} };
  const payload = error.response?.data as { message?: unknown; detail?: unknown } | undefined;
  const detail = payload?.detail;
  if (typeof detail === "string" && detail.trim()) return { message: detail, fieldErrors: {} };
  if (detail && typeof detail === "object") {
    const detailObject = detail as { message?: unknown; errors?: unknown };
    const fieldErrors =
      detailObject.errors && typeof detailObject.errors === "object"
        ? Object.fromEntries(Object.entries(detailObject.errors as Record<string, unknown>).map(([key, value]) => [key, String(value || "")]))
        : {};
    return { message: typeof detailObject.message === "string" ? detailObject.message : fallback, fieldErrors };
  }
  return { message: typeof payload?.message === "string" ? payload.message : fallback, fieldErrors: {} };
}

export function parsePayrollOutputError(error: unknown, fallback = "Unable to process Payroll request."): PayrollOutputApiError {
  return normalizeApiError(error, fallback);
}

export async function fetchPayouts(entityId: number, month: string) {
  const response = await api.get<{ success: boolean; data: { batches: PayrollPayoutBatch[]; active_batch: PayrollPayoutBatch | null } }>("/payroll/payouts", {
    params: { entity_id: entityId, month },
  });
  return response.data.data;
}

export async function createPayoutFromSalaryAdvice(entityId: number, payrollMonth: string) {
  const response = await api.post<{ success: boolean; data: PayrollPayoutBatch; message?: string }>("/payroll/payouts/create-from-salary-advice", {
    entity_id: entityId,
    payroll_month: payrollMonth,
  });
  return response.data;
}

export async function approvePayout(entityId: number, batchId: number) {
  const response = await api.post<{ success: boolean; data: PayrollPayoutBatch; message?: string }>(`/payroll/payouts/${batchId}/approve`, { entity_id: entityId });
  return response.data;
}

export async function holdPayoutLine(entityId: number, batchId: number, lineId?: number, remarks?: string) {
  const response = await api.post<{ success: boolean; data: PayrollPayoutBatch; message?: string }>(`/payroll/payouts/${batchId}/hold`, {
    entity_id: entityId,
    line_id: lineId,
    remarks,
  });
  return response.data;
}

export async function releasePayoutHold(entityId: number, batchId: number, lineId?: number) {
  const response = await api.post<{ success: boolean; data: PayrollPayoutBatch; message?: string }>(`/payroll/payouts/${batchId}/release-hold`, {
    entity_id: entityId,
    line_id: lineId,
  });
  return response.data;
}

export async function recordPayoutPayment(
  entityId: number,
  batchId: number,
  values: { payment_mode: string; payment_date: string; payment_reference?: string; payment_remarks?: string; line_ids?: number[] },
) {
  const response = await api.post<{ success: boolean; data: PayrollPayoutBatch; message?: string }>(`/payroll/payouts/${batchId}/record-payment`, {
    entity_id: entityId,
    ...values,
  });
  return response.data;
}

export async function fetchPayrollReport(reportKey: string, entityId: number, filters: Record<string, string>) {
  const response = await api.get<{ success: boolean; data: PayrollReportData }>(`/payroll/reports/${reportKey}`, {
    params: { entity_id: entityId, ...filters },
  });
  return response.data.data;
}

export async function fetchPayrollDashboard(entityId: number, month: string) {
  const response = await api.get<{ success: boolean; data: PayrollDashboardData }>("/payroll/dashboard", {
    params: { entity_id: entityId, month },
  });
  return response.data.data;
}

export async function fetchPayrollOnboarding(entityId: number) {
  const response = await api.get<{ success: boolean; data: PayrollOnboardingData }>("/payroll/onboarding-status", {
    params: { entity_id: entityId },
  });
  return response.data.data;
}

export async function fetchPayrollNotifications(entityId: number) {
  const response = await api.get<{ success: boolean; data: PayrollNotificationRecord[] }>("/payroll/notifications", {
    params: { entity_id: entityId },
  });
  return response.data.data || [];
}

export async function savePayrollNotification(entityId: number, values: Record<string, unknown>) {
  const response = await api.post<{ success: boolean; data: PayrollNotificationRecord; message?: string }>("/payroll/notifications", {
    ...values,
    entity_id: entityId,
  });
  return response.data;
}

export async function updatePayrollNotificationStatus(entityId: number, id: number, status: string) {
  const response = await api.patch<{ success: boolean; data: PayrollNotificationRecord; message?: string }>(`/payroll/notifications/${id}/status`, {
    entity_id: entityId,
    status,
  });
  return response.data;
}

export async function fetchPayrollTickets(entityId: number) {
  const response = await api.get<{ success: boolean; data: PayrollTicketRecord[] }>("/payroll/tickets", {
    params: { entity_id: entityId },
  });
  return response.data.data || [];
}

export async function savePayrollTicket(entityId: number, values: Record<string, unknown>, id?: number | null) {
  if (id) {
    const response = await api.put<{ success: boolean; data: PayrollTicketRecord; message?: string }>(`/payroll/tickets/${id}`, {
      ...values,
      entity_id: entityId,
    });
    return response.data;
  }
  const response = await api.post<{ success: boolean; data: PayrollTicketRecord; message?: string }>("/payroll/tickets", {
    ...values,
    entity_id: entityId,
  });
  return response.data;
}

export async function addPayrollTicketComment(entityId: number, ticketId: number, commentText: string) {
  const response = await api.post<{ success: boolean; data: PayrollTicketComment; message?: string }>(`/payroll/tickets/${ticketId}/comments`, {
    entity_id: entityId,
    comment_text: commentText,
  });
  return response.data;
}
