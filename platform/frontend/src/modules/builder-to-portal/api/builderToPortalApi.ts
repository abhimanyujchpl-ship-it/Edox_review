import api from "../../../lib/api";
import type {
  BuilderDownloadItem,
  BuilderExecutionLog,
  BuilderOutput,
  BuilderPortal,
  BuilderSelector,
  BuilderSession,
  BuilderWorkflow,
  BuilderWorkflowRun,
  BuilderWorkflowStep,
  CreatePortalPayload,
  CreateSelectorPayload,
  CreateWorkflowPayload,
  RunWorkflowPayload,
  SelectorGenerateRequest,
  SelectorGenerateResponse,
} from "../types/builderTypes";

const API_ROOT = "/builder";

type RunDetailsResponse = {
  run: BuilderWorkflowRun;
  workflow: BuilderWorkflow | null;
  steps: BuilderWorkflowStep[];
};

function parseApiError(error: unknown): Error {
  const err = error as {
    response?: {
      data?: {
        message?: string;
        detail?: string;
        details?: {
          formErrors?: string[];
          fieldErrors?: Record<string, string[]>;
        };
      };
    };
    message?: string;
  };
  const fallbackMessage = err.response?.data?.message || err.response?.data?.detail || err.message || "Request failed";
  const details = err.response?.data?.details;
  const firstFormError = details?.formErrors?.[0];
  const firstFieldErrorEntry = details?.fieldErrors
    ? Object.entries(details.fieldErrors).find(([, messages]) => Array.isArray(messages) && messages.length > 0)
    : undefined;
  const firstFieldError = firstFieldErrorEntry ? `${firstFieldErrorEntry[0]}: ${firstFieldErrorEntry[1][0]}` : null;
  const message = firstFormError || firstFieldError || fallbackMessage;
  return new Error(message);
}

async function request<T>(execute: () => Promise<{ data: T }>): Promise<T> {
  try {
    const response = await execute();
    const payload = response.data as unknown;
    if (
      payload &&
      typeof payload === "object" &&
      "success" in payload &&
      "data" in payload
    ) {
      const wrapped = payload as { success: boolean; data: T };
      return wrapped.data;
    }
    return response.data;
  } catch (error) {
    throw parseApiError(error);
  }
}

export const builderToPortalApi = {
  listPortals() {
    return request(() => api.get<BuilderPortal[]>(`${API_ROOT}/portals`));
  },
  getPortal(portalId: number) {
    return request(() => api.get<BuilderPortal>(`${API_ROOT}/portals/${portalId}`));
  },
  createPortal(payload: CreatePortalPayload) {
    return request(() => api.post<BuilderPortal>(`${API_ROOT}/portals`, payload));
  },
  updatePortal(portalId: number, payload: Partial<CreatePortalPayload>) {
    return request(() => api.put<BuilderPortal>(`${API_ROOT}/portals/${portalId}`, payload));
  },
  deletePortal(portalId: number) {
    return request(() => api.delete<{ success: boolean }>(`${API_ROOT}/portals/${portalId}`));
  },
  exportPortal(portalId: number) {
    return request(() => api.get<{ portal: BuilderPortal; selectors: BuilderSelector[]; workflows: BuilderWorkflow[] }>(`${API_ROOT}/portals/${portalId}/export`));
  },

  listSelectors(portalId: number) {
    return request(() => api.get<BuilderSelector[]>(`${API_ROOT}/portals/${portalId}/selectors`));
  },
  createSelector(payload: CreateSelectorPayload) {
    return request(() => api.post<BuilderSelector>(`${API_ROOT}/selectors`, payload));
  },
  updateSelector(selectorId: number, payload: Partial<CreateSelectorPayload>) {
    return request(() => api.put<BuilderSelector>(`${API_ROOT}/selectors/${selectorId}`, payload));
  },
  deleteSelector(selectorId: number) {
    return request(() => api.delete<{ success: boolean }>(`${API_ROOT}/selectors/${selectorId}`));
  },
  generateSelector(payload: SelectorGenerateRequest) {
    return request(() => api.post<SelectorGenerateResponse>(`${API_ROOT}/selectors/generate`, payload));
  },
  testSelector(payload: { portal_id: number; selector: string; timeout_ms?: number; url?: string }) {
    return request(() => api.post<{ matched: boolean; count: number; message: string }>(`${API_ROOT}/selectors/test`, payload));
  },

  listWorkflows(portalId: number) {
    return request(() => api.get<BuilderWorkflow[]>(`${API_ROOT}/portals/${portalId}/workflows`));
  },
  getWorkflow(workflowId: number) {
    return request(() => api.get<{ workflow: BuilderWorkflow; steps: BuilderWorkflowStep[] }>(`${API_ROOT}/workflows/${workflowId}`));
  },
  createWorkflow(payload: CreateWorkflowPayload) {
    return request(() => api.post<BuilderWorkflow>(`${API_ROOT}/workflows`, payload));
  },
  updateWorkflow(workflowId: number, payload: Partial<CreateWorkflowPayload>) {
    return request(() => api.put<BuilderWorkflow>(`${API_ROOT}/workflows/${workflowId}`, payload));
  },
  deleteWorkflow(workflowId: number) {
    return request(() => api.delete<{ success: boolean }>(`${API_ROOT}/workflows/${workflowId}`));
  },
  duplicateWorkflow(workflowId: number) {
    return request(() => api.post<BuilderWorkflow>(`${API_ROOT}/workflows/${workflowId}/duplicate`));
  },
  importWorkflow(payload: { portal_id: number; definition: CreateWorkflowPayload }) {
    return request(() => api.post<BuilderWorkflow>(`${API_ROOT}/workflows/import`, payload));
  },
  exportWorkflow(workflowId: number) {
    return request(() => api.get<{ workflow: BuilderWorkflow; steps: BuilderWorkflowStep[] }>(`${API_ROOT}/workflows/${workflowId}/export`));
  },

  runWorkflow(workflowId: number, payload: RunWorkflowPayload) {
    return request(() => api.post<BuilderWorkflowRun>(`${API_ROOT}/workflows/${workflowId}/run`, payload));
  },
  cancelRun(runId: number) {
    return request(() => api.post<{ success: boolean }>(`${API_ROOT}/runs/${runId}/cancel`));
  },
  continueRun(runId: number) {
    return request(() => api.post<{ success: boolean }>(`${API_ROOT}/runs/${runId}/continue`));
  },
  listRuns(params?: { status?: string; portal_id?: number }) {
    return request(() => api.get<BuilderWorkflowRun[]>(`${API_ROOT}/runs`, { params }));
  },
  getRun(runId: number) {
    return request(() => api.get<RunDetailsResponse>(`${API_ROOT}/runs/${runId}`));
  },
  listRunLogs(runId: number) {
    return request(() => api.get<BuilderExecutionLog[]>(`${API_ROOT}/runs/${runId}/logs`));
  },
  listRunOutputs(runId: number) {
    return request(() => api.get<BuilderOutput[]>(`${API_ROOT}/runs/${runId}/outputs`));
  },

  listSessions() {
    return request(() => api.get<BuilderSession[]>(`${API_ROOT}/sessions`));
  },
  closeSession(sessionId: number) {
    return request(() => api.delete<{ success: boolean }>(`${API_ROOT}/sessions/${sessionId}`));
  },

  listDownloads() {
    return request(() => api.get<BuilderDownloadItem[]>(`${API_ROOT}/downloads`));
  },
  getDownloadLink(downloadId: number) {
    return request(() => api.get<{ url: string }>(`${API_ROOT}/downloads/${downloadId}/file`));
  },
};
