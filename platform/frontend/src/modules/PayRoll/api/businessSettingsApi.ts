import axios from "axios";

import api from "../../../lib/api";
import type {
  BusinessSettingsApiError,
  CompanyDetailsEnvelope,
  CompanyDetailsRecord,
  CompanyDetailsPayload,
  PayoutDateEnvelope,
  PayoutDatePayload,
  PayoutDateRecord,
} from "../types/businessSettings";
import type {
  SalaryStructureEnvelope,
  SalaryStructureListEnvelope,
  SalaryStructurePayload,
  SalaryStructureRecord,
} from "../types/salaryStructure";

function normalizeApiError(error: unknown, fallback: string): BusinessSettingsApiError {
  if (!axios.isAxiosError(error)) {
    return { message: fallback, fieldErrors: {} };
  }

  const payload = error.response?.data as
    | {
        message?: unknown;
        detail?: unknown;
      }
    | undefined;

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
    const detailMessage = typeof detailObject.message === "string" ? detailObject.message : "";
    return {
      message: detailMessage || fallback,
      fieldErrors,
    };
  }

  const message = typeof payload?.message === "string" ? payload.message : "";
  return {
    message: message || fallback,
    fieldErrors: {},
  };
}

export async function fetchCompanyDetails(entityId: number): Promise<CompanyDetailsRecord | null> {
  const response = await api.get<CompanyDetailsEnvelope>("/payroll/business-settings/company-details", {
    params: { entity_id: entityId },
  });
  return response.data?.data || null;
}

export async function saveCompanyDetails(
  payload: CompanyDetailsPayload,
  recordId?: number | null,
): Promise<CompanyDetailsEnvelope> {
  if (recordId) {
    const response = await api.put<CompanyDetailsEnvelope>(
      `/payroll/business-settings/company-details/${recordId}`,
      payload,
    );
    return response.data;
  }

  const response = await api.post<CompanyDetailsEnvelope>("/payroll/business-settings/company-details", payload);
  return response.data;
}

export async function fetchPayoutDateSettings(entityId: number): Promise<PayoutDateRecord | null> {
  const response = await api.get<PayoutDateEnvelope>("/payroll/business-settings/payout-date", {
    params: { entity_id: entityId },
  });
  return response.data?.data || null;
}

export async function savePayoutDateSettings(
  payload: PayoutDatePayload,
  recordId?: number | null,
): Promise<PayoutDateEnvelope> {
  if (recordId) {
    const response = await api.put<PayoutDateEnvelope>(
      `/payroll/business-settings/payout-date/${recordId}`,
      payload,
    );
    return response.data;
  }

  const response = await api.post<PayoutDateEnvelope>("/payroll/business-settings/payout-date", payload);
  return response.data;
}

export async function fetchSalaryStructures(entityId: number): Promise<SalaryStructureRecord[]> {
  const response = await api.get<SalaryStructureListEnvelope>("/payroll/business-settings/salary-structures", {
    params: { entity_id: entityId },
  });
  return response.data?.data || [];
}

export async function fetchSalaryStructure(
  recordId: number,
  entityId: number,
): Promise<SalaryStructureRecord | null> {
  const response = await api.get<SalaryStructureEnvelope>(
    `/payroll/business-settings/salary-structures/${recordId}`,
    {
      params: { entity_id: entityId },
    },
  );
  return response.data?.data || null;
}

export async function saveSalaryStructure(
  payload: SalaryStructurePayload,
  recordId?: number | null,
): Promise<SalaryStructureEnvelope> {
  if (recordId) {
    const response = await api.put<SalaryStructureEnvelope>(
      `/payroll/business-settings/salary-structures/${recordId}`,
      payload,
    );
    return response.data;
  }

  const response = await api.post<SalaryStructureEnvelope>("/payroll/business-settings/salary-structures", payload);
  return response.data;
}

export async function duplicateSalaryStructure(
  recordId: number,
  entityId: number,
): Promise<SalaryStructureEnvelope> {
  const response = await api.post<SalaryStructureEnvelope>(
    `/payroll/business-settings/salary-structures/${recordId}/duplicate`,
    { entity_id: entityId },
  );
  return response.data;
}

export async function setDefaultSalaryStructure(
  recordId: number,
  entityId: number,
): Promise<SalaryStructureEnvelope> {
  const response = await api.post<SalaryStructureEnvelope>(
    `/payroll/business-settings/salary-structures/${recordId}/set-default`,
    { entity_id: entityId },
  );
  return response.data;
}

export async function updateSalaryStructureStatus(
  recordId: number,
  entityId: number,
  isActive: boolean,
): Promise<SalaryStructureEnvelope> {
  const response = await api.patch<SalaryStructureEnvelope>(
    `/payroll/business-settings/salary-structures/${recordId}/status`,
    { entity_id: entityId, is_active: isActive },
  );
  return response.data;
}

export async function deleteSalaryStructure(
  recordId: number,
  entityId: number,
): Promise<SalaryStructureEnvelope> {
  const response = await api.delete<SalaryStructureEnvelope>(
    `/payroll/business-settings/salary-structures/${recordId}`,
    {
      params: { entity_id: entityId },
    },
  );
  return response.data;
}

export function parseCompanyDetailsError(
  error: unknown,
  fallback = "Unable to process company details request.",
): BusinessSettingsApiError {
  return normalizeApiError(error, fallback);
}

export function parsePayoutDateError(
  error: unknown,
  fallback = "Unable to process payout date request.",
): BusinessSettingsApiError {
  return normalizeApiError(error, fallback);
}

export function parseSalaryStructureError(
  error: unknown,
  fallback = "Unable to process salary structure request.",
): BusinessSettingsApiError {
  return normalizeApiError(error, fallback);
}
