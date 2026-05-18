import api from "../../../../platform/frontend/src/lib/api";
import type { Form3cdAuditRow, Form3cdBundle, Form3cdClauseKey, Form3cdManifest, Form3cdSaveRow, Form3cdStatus } from "./types";

export const form3cdApi = {
  manifest: async () => (await api.get<Form3cdManifest>("/compliance/tds/form-3cd/manifest")).data,
  load: async (payload: { financial_year: string; assessment_year?: string; force_refresh?: boolean }) =>
    (await api.post<Form3cdBundle>("/compliance/tds/form-3cd/load", payload)).data,
  save: async (payload: {
    financial_year: string;
    assessment_year?: string;
    clause_no: Form3cdClauseKey;
    rows: Form3cdSaveRow[];
  }) => (await api.post("/compliance/tds/form-3cd/save", payload)).data,
  saveFromPayload: async (payload: {
    financial_year: string;
    assessment_year?: string;
    clause_no: Form3cdClauseKey;
    payload: Record<string, unknown>;
  }) => (await api.post("/compliance/tds/form-3cd/save-from-payload", payload)).data,
  refresh: async (payload: { financial_year: string; assessment_year?: string; clause_no?: Form3cdClauseKey }) =>
    (await api.post("/compliance/tds/form-3cd/refresh", payload)).data,
  finalize: async (payload: {
    financial_year: string;
    assessment_year?: string;
    target_status?: Extract<Form3cdStatus, "Finalized" | "Locked">;
    clause_no?: Form3cdClauseKey;
  }) => (await api.post("/compliance/tds/form-3cd/finalize", payload)).data,
  unlock: async (payload: { financial_year: string; assessment_year?: string; clause_no?: Form3cdClauseKey }) =>
    (await api.post("/compliance/tds/form-3cd/unlock", payload)).data,
  exportExcel: async (params: { financial_year: string; assessment_year?: string }) =>
    (
      await api.get("/compliance/tds/form-3cd/export/excel", {
        params,
        responseType: "blob",
      })
    ).data,
  exportPdf: async (params: { financial_year: string; assessment_year?: string }) =>
    (
      await api.get("/compliance/tds/form-3cd/export/pdf", {
        params,
        responseType: "blob",
      })
    ).data,
  audit: async (params: { financial_year: string; clause_no?: Form3cdClauseKey; limit?: number }) =>
    (await api.get<{ rows: Form3cdAuditRow[]; total: number }>("/compliance/tds/form-3cd/audit", { params })).data,
};
