import { tdsApi } from "../../lib/api";

export class TracesAutomationService {
  async fetchDeductorTan(entityId: number | null): Promise<string> {
    if (!entityId) return "";
    const response = await tdsApi.listMaster("deductor", { entity_id: entityId });
    const rows = Array.isArray(response?.rows) ? response.rows : [];
    const activeRow = rows.find((row: any) => String(row?.status || "").toLowerCase() !== "deleted");
    if (!activeRow) return "";
    const payload = (activeRow?.payload && typeof activeRow.payload === "object") ? activeRow.payload : {};
    return String(payload.tan || payload.deductor_tan || "").trim().toUpperCase();
  }

  async startPortalLogin(
    tan: string,
    password: string,
    showBrowser = true,
    options?: { skipCaptchaCapture?: boolean },
  ): Promise<Record<string, unknown>> {
    const response = await tdsApi.startTracesSession(
      String(tan || "").trim().toUpperCase(),
      String(password || ""),
      showBrowser,
      { skipCaptchaCapture: Boolean(options?.skipCaptchaCapture) },
    );
    return (response && typeof response === "object") ? response as Record<string, unknown> : {};
  }

  async submitCaptcha(
    sessionId: string,
    captcha: string,
    options?: { password?: string; autoLogin?: boolean; navigationTarget?: string },
  ): Promise<Record<string, unknown>> {
    const response = await tdsApi.submitTracesSessionCaptcha(
      String(sessionId || "").trim(),
      String(captcha || "").trim(),
      {
        password: String(options?.password || ""),
        autoLogin: options?.autoLogin ?? true,
        navigationTarget: String(options?.navigationTarget || ""),
      },
    );
    return (response && typeof response === "object") ? response as Record<string, unknown> : {};
  }

  async refreshCaptcha(sessionId: string, options?: { skipCaptchaCapture?: boolean }): Promise<Record<string, unknown>> {
    const response = await tdsApi.refreshTracesSessionCaptcha(
      String(sessionId || "").trim(),
      { skipCaptchaCapture: Boolean(options?.skipCaptchaCapture) },
    );
    return (response && typeof response === "object") ? response as Record<string, unknown> : {};
  }

  async getSessionStatus(sessionId: string): Promise<Record<string, unknown>> {
    const response = await tdsApi.getTracesSessionStatus(String(sessionId || "").trim());
    return (response && typeof response === "object") ? response as Record<string, unknown> : {};
  }

  async stopSession(sessionId: string): Promise<Record<string, unknown>> {
    const response = await tdsApi.stopTracesSession(String(sessionId || "").trim());
    return (response && typeof response === "object") ? response as Record<string, unknown> : {};
  }

  async uploadAndSubmitPanVerificationCsv(
    sessionId: string,
    entityId: number,
    rows: Array<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    const response = await tdsApi.uploadAndSubmitPanVerificationCsv(
      String(sessionId || "").trim(),
      Number(entityId || 0),
      Array.isArray(rows) ? rows : [],
    );
    return (response && typeof response === "object") ? response as Record<string, unknown> : {};
  }

  async fetchPanVerificationTokenDetails(
    sessionId: string,
    entityId: number,
    options?: { tokenNumber?: string; status?: string },
  ): Promise<Record<string, unknown>> {
    const response = await tdsApi.fetchPanVerificationTokenDetails(
      String(sessionId || "").trim(),
      Number(entityId || 0),
      {
        tokenNumber: String(options?.tokenNumber || ""),
        status: String(options?.status || ""),
      },
    );
    return (response && typeof response === "object") ? response as Record<string, unknown> : {};
  }

  async downloadPanVerificationFile(
    sessionId: string,
    entityId: number,
    tokenNumber = "",
  ): Promise<Record<string, unknown>> {
    const response = await tdsApi.downloadPanVerificationFile(
      String(sessionId || "").trim(),
      Number(entityId || 0),
      String(tokenNumber || "").trim(),
    );
    return (response && typeof response === "object") ? response as Record<string, unknown> : {};
  }
}

export const tracesAutomationService = new TracesAutomationService();
