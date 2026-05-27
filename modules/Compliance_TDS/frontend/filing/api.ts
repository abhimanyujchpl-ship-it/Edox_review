import api from "../../../../platform/frontend/src/lib/api";
import type {
  DashboardResponse,
  EntityListResponse,
  FilingManifest,
  FilingSetup,
  ImportPreviewResponse,
  ReportSnapshot,
  ValidationListResponse,
} from "./types";

export const tdsFilingApi = {
  manifest: async () => (await api.get<FilingManifest>("/compliance/tds/filing/manifest")).data,

  saveSetup: async (payload: {
    filing_id?: string;
    financial_year: string;
    quarter: string;
    form_type: "24Q" | "26Q" | "27Q" | "27EQ";
    return_type: "Original" | "Correction";
    token_number?: string;
    previous_token_number?: string;
    correction_sequence?: number;
    payload?: Record<string, unknown>;
  }) => (await api.post<FilingSetup>("/compliance/tds/filing/setup/save", payload)).data,

  listSetups: async (params?: {
    financial_year?: string;
    quarter?: string;
    form_type?: string;
    status?: string;
  }) => (await api.get<{ rows: FilingSetup[]; total: number }>("/compliance/tds/filing/setup/list", { params })).data,

  archiveSetup: async (filingId: string) =>
    (await api.delete(`/compliance/tds/filing/setup/${encodeURIComponent(filingId)}`)).data,

  updateStatus: async (filingId: string, to_status: string, notes = "") =>
    (
      await api.post(`/compliance/tds/filing/setup/${encodeURIComponent(filingId)}/status`, {
        to_status,
        notes,
      })
    ).data,

  dashboard: async (filingId: string) =>
    (await api.get<DashboardResponse>(`/compliance/tds/filing/dashboard/${encodeURIComponent(filingId)}`)).data,

  listEntity: async (
    entity: string,
    params: {
      filing_id: string;
      search?: string;
      status?: string;
      page?: number;
      page_size?: number;
    },
  ) =>
    (
      await api.get<EntityListResponse>(`/compliance/tds/filing/entities/${encodeURIComponent(entity)}`, {
        params,
      })
    ).data,

  saveEntity: async (entity: string, payload: {
    filing_id: string;
    record_key?: string;
    status?: string;
    payload: Record<string, unknown>;
  }) => (await api.post(`/compliance/tds/filing/entities/${encodeURIComponent(entity)}/save`, payload)).data,

  bulkSaveEntity: async (entity: string, payload: {
    filing_id: string;
    rows: Record<string, unknown>[];
    replace_existing?: boolean;
  }) => (await api.post(`/compliance/tds/filing/entities/${encodeURIComponent(entity)}/bulk-save`, payload)).data,

  deleteEntity: async (entity: string, filingId: string, recordId: number) =>
    (
      await api.delete(`/compliance/tds/filing/entities/${encodeURIComponent(entity)}/${recordId}`, {
        params: { filing_id: filingId },
      })
    ).data,

  downloadTemplate: async (entity: string, sample = false) =>
    (
      await api.get(`/compliance/tds/filing/entities/${encodeURIComponent(entity)}/template`, {
        params: { sample },
        responseType: "blob",
      })
    ).data,

  previewImport: async (entity: string, filingId: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return (
      await api.post<ImportPreviewResponse>(
        `/compliance/tds/filing/entities/${encodeURIComponent(entity)}/import/preview`,
        form,
        {
          params: { filing_id: filingId },
          headers: { "Content-Type": "multipart/form-data" },
        },
      )
    ).data;
  },

  commitImport: async (entity: string, filingId: string, importId: number, saveOnlyValidRows = true) =>
    (
      await api.post(`/compliance/tds/filing/entities/${encodeURIComponent(entity)}/import/commit`, {
        import_id: importId,
        save_only_valid_rows: saveOnlyValidRows,
      }, {
        params: { filing_id: filingId },
      })
    ).data,

  exportEntity: async (entity: string, filingId: string, format: "xlsx" | "csv" | "pdf" = "xlsx") =>
    (
      await api.get(`/compliance/tds/filing/entities/${encodeURIComponent(entity)}/export`, {
        params: { filing_id: filingId, format },
        responseType: "blob",
      })
    ).data,

  autoCompute: async (filingId: string) =>
    (await api.post("/compliance/tds/filing/compute/auto", null, { params: { filing_id: filingId } })).data,

  runValidation: async (payload: {
    filing_id: string;
    include_entities?: string[];
    clear_previous_open?: boolean;
  }) => (await api.post("/compliance/tds/filing/validation/run", payload)).data,

  listValidationErrors: async (params: {
    filing_id: string;
    status?: string;
    page?: number;
    page_size?: number;
  }) => (await api.get<ValidationListResponse>("/compliance/tds/filing/validation/errors", { params })).data,

  resolveValidationErrors: async (filingId: string, ids: number[]) =>
    (
      await api.post("/compliance/tds/filing/validation/resolve", { ids }, { params: { filing_id: filingId } })
    ).data,

  exportValidationErrors: async (filingId: string, format: "xlsx" | "csv" | "pdf" = "xlsx") =>
    (
      await api.get("/compliance/tds/filing/validation/export", {
        params: { filing_id: filingId, format },
        responseType: "blob",
      })
    ).data,

  generateReturn: async (payload: {
    filing_id: string;
    form_type: "24Q" | "26Q" | "27Q" | "27EQ";
    return_kind?: "Original" | "Correction";
    force_generate?: boolean;
  }) => (await api.post("/compliance/tds/filing/generation/return", payload)).data,

  listReturnFiles: async (filingId: string) =>
    (await api.get<{ rows: any[]; total: number }>("/compliance/tds/filing/generation/return/files", { params: { filing_id: filingId } })).data,

  downloadReturnFile: async (filingId: string, fileId: number) =>
    (
      await api.get(`/compliance/tds/filing/generation/return/${fileId}/download`, {
        params: { filing_id: filingId },
        responseType: "blob",
      })
    ).data,

  generateFvu: async (payload: { filing_id: string; return_file_id?: number }) =>
    (await api.post("/compliance/tds/filing/generation/fvu", payload)).data,

  listFvuFiles: async (filingId: string) =>
    (await api.get("/compliance/tds/filing/generation/fvu/files", { params: { filing_id: filingId } })).data,

  downloadFvuFile: async (filingId: string, fileId: number) =>
    (
      await api.get(`/compliance/tds/filing/generation/fvu/${fileId}/download`, {
        params: { filing_id: filingId },
        responseType: "blob",
      })
    ).data,

  correctionSetup: async (payload: {
    filing_id: string;
    correction_type: string;
    original_token_number: string;
    previous_token_number: string;
    notes?: string;
  }) => (await api.post("/compliance/tds/filing/corrections/setup", payload)).data,

  correctionImportConsolidated: async (filingId: string, correctionId: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return (
      await api.post(`/compliance/tds/filing/corrections/${encodeURIComponent(correctionId)}/consolidated/import`, form, {
        params: { filing_id: filingId },
        headers: { "Content-Type": "multipart/form-data" },
      })
    ).data;
  },

  correctionImportJustification: async (filingId: string, correctionId: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return (
      await api.post(`/compliance/tds/filing/corrections/${encodeURIComponent(correctionId)}/justification/import`, form, {
        params: { filing_id: filingId },
        headers: { "Content-Type": "multipart/form-data" },
      })
    ).data;
  },

  correctionDiff: async (payload: {
    filing_id: string;
    correction_id: string;
    entity_name: string;
  }) => (await api.post("/compliance/tds/filing/corrections/diff", payload)).data,

  correctionGenerate: async (payload: {
    filing_id: string;
    correction_id: string;
    correction_type: string;
  }) => (await api.post("/compliance/tds/filing/corrections/generate", payload)).data,

  correctionHistory: async (filingId: string) =>
    (await api.get("/compliance/tds/filing/corrections/history", { params: { filing_id: filingId } })).data,

  generateForms: async (payload: {
    filing_id: string;
    form: "form16" | "form16a";
    codes?: string[];
    bulk?: boolean;
  }) => (await api.post("/compliance/tds/filing/forms/generate", payload)).data,

  listFormRecords: async (filingId: string, form: "form16" | "form16a") =>
    (
      await api.get<{ rows: any[]; total: number }>(`/compliance/tds/filing/forms/${form}/records`, {
        params: { filing_id: filingId },
      })
    ).data,

  generateReport: async (payload: {
    filing_id: string;
    report_type: string;
    filters?: Record<string, unknown>;
  }) => (await api.post("/compliance/tds/filing/reports/generate", payload)).data,

  listReportSnapshots: async (params: { filing_id: string; report_type?: string }) =>
    (await api.get<{ rows: ReportSnapshot[]; total: number }>("/compliance/tds/filing/reports/snapshots", { params })).data,

  exportReportSnapshot: async (filingId: string, snapshotId: number, format: "xlsx" | "csv" | "pdf" = "xlsx") =>
    (
      await api.get(`/compliance/tds/filing/reports/${snapshotId}/export`, {
        params: { filing_id: filingId, format },
        responseType: "blob",
      })
    ).data,

  importHistory: async (params: { filing_id: string; entity_name?: string }) =>
    (await api.get("/compliance/tds/filing/history/imports", { params })).data,

  exportHistory: async (params: { filing_id: string; entity_name?: string }) =>
    (await api.get("/compliance/tds/filing/history/exports", { params })).data,

  statusHistory: async (filingId: string) =>
    (await api.get("/compliance/tds/filing/history/status", { params: { filing_id: filingId } })).data,

  auditHistory: async (params: { filing_id: string; module?: string }) =>
    (await api.get("/compliance/tds/filing/history/audit", { params })).data,
};
