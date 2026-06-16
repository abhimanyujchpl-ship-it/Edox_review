import axios from "axios";

import api from "../../../lib/api";
import type {
  PayrollMasterEnvelope,
  PayrollMasterListEnvelope,
  PayrollMasterRecord,
} from "../types/masterSetup";
import type { BusinessSettingsApiError, SaveMode } from "../types/businessSettings";

function normalizeApiError(error: unknown, fallback: string): BusinessSettingsApiError {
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
    const firstFieldError = Object.values(fieldErrors).find((message) => message.trim());
    const message = typeof detailObject.message === "string" ? detailObject.message : fallback;
    return {
      message: message === "Please fix the validation errors." && firstFieldError ? firstFieldError : message,
      fieldErrors,
    };
  }

  return {
    message: typeof payload?.message === "string" ? payload.message : fallback,
    fieldErrors: {},
  };
}

export async function fetchMasterRecords(apiPath: string, entityId: number): Promise<PayrollMasterRecord[]> {
  const response = await api.get<PayrollMasterListEnvelope>(apiPath, {
    params: { entity_id: entityId },
  });
  return response.data?.data || [];
}

export async function saveMasterRecord({
  apiPath,
  entityId,
  saveMode,
  values,
  recordId,
}: {
  apiPath: string;
  entityId: number;
  saveMode: SaveMode;
  values: Record<string, unknown>;
  recordId?: number | null;
}): Promise<PayrollMasterEnvelope> {
  const payload = {
    ...values,
    entity_id: entityId,
    save_mode: saveMode,
  };

  if (recordId) {
    const response = await api.put<PayrollMasterEnvelope>(`${apiPath}/${recordId}`, payload);
    return response.data;
  }

  const response = await api.post<PayrollMasterEnvelope>(apiPath, payload);
  return response.data;
}

export async function updateMasterRecordStatus(
  apiPath: string,
  entityId: number,
  recordId: number,
  isActive: boolean,
): Promise<PayrollMasterEnvelope> {
  const response = await api.patch<PayrollMasterEnvelope>(`${apiPath}/${recordId}/status`, {
    entity_id: entityId,
    is_active: isActive,
  });
  return response.data;
}

export async function deleteMasterRecord(
  apiPath: string,
  entityId: number,
  recordId: number,
): Promise<PayrollMasterEnvelope> {
  const response = await api.delete<PayrollMasterEnvelope>(`${apiPath}/${recordId}`, {
    params: { entity_id: entityId },
  });
  return response.data;
}

export function parseMasterSetupError(
  error: unknown,
  fallback = "Unable to process payroll master setup request.",
): BusinessSettingsApiError {
  return normalizeApiError(error, fallback);
}
