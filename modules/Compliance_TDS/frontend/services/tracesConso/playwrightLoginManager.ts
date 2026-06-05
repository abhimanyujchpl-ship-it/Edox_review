import {
  normalizeTracesSessionSnapshot,
  type TracesSessionSnapshot,
} from "./browserSessionManager";
import type { TracesAutomationService } from "./tracesAutomationService";

export type SessionActionResult = {
  success: boolean;
  session: TracesSessionSnapshot;
  raw: Record<string, unknown>;
};

function normalizeRawPayload(payload: unknown): Record<string, unknown> {
  return (payload && typeof payload === "object") ? payload as Record<string, unknown> : {};
}

function buildResult(payload: unknown, defaultSuccess = false): SessionActionResult {
  const raw = normalizeRawPayload(payload);
  const resolvedSuccess = raw.success;
  return {
    success: typeof resolvedSuccess === "boolean" ? resolvedSuccess : defaultSuccess,
    session: normalizeTracesSessionSnapshot(raw),
    raw,
  };
}

export class PlaywrightLoginManager {
  private readonly automationService: TracesAutomationService;

  constructor(automationService: TracesAutomationService) {
    this.automationService = automationService;
  }

  async enablePortalLogin(payload: {
    tan: string;
    password: string;
    skipCaptchaCapture?: boolean;
  }): Promise<SessionActionResult> {
    const raw = await this.automationService.startPortalLogin(payload.tan, payload.password, true, {
      skipCaptchaCapture: Boolean(payload.skipCaptchaCapture),
    });
    return buildResult(raw, true);
  }

  async submitCaptcha(payload: {
    sessionId: string;
    captcha: string;
    password: string;
    navigationTarget?: string;
  }): Promise<SessionActionResult> {
    const raw = await this.automationService.submitCaptcha(payload.sessionId, payload.captcha, {
      password: payload.password,
      autoLogin: true,
      navigationTarget: String(payload.navigationTarget || ""),
    });
    return buildResult(raw, false);
  }

  async refreshCaptcha(sessionId: string, options?: { skipCaptchaCapture?: boolean }): Promise<SessionActionResult> {
    const raw = await this.automationService.refreshCaptcha(sessionId, {
      skipCaptchaCapture: Boolean(options?.skipCaptchaCapture),
    });
    return buildResult(raw, true);
  }

  async getStatus(sessionId: string): Promise<SessionActionResult> {
    const raw = await this.automationService.getSessionStatus(sessionId);
    return buildResult(raw, true);
  }

  async stopSession(sessionId: string): Promise<SessionActionResult> {
    const raw = await this.automationService.stopSession(sessionId);
    return buildResult(raw, true);
  }

  async uploadAndSubmitPanVerificationCsv(
    sessionId: string,
    entityId: number,
    rows: Array<Record<string, unknown>>,
  ): Promise<SessionActionResult> {
    const raw = await this.automationService.uploadAndSubmitPanVerificationCsv(sessionId, entityId, rows);
    return buildResult(raw, false);
  }

  async fetchPanVerificationTokenDetails(
    sessionId: string,
    entityId: number,
    options?: { tokenNumber?: string; status?: string },
  ): Promise<SessionActionResult> {
    const raw = await this.automationService.fetchPanVerificationTokenDetails(sessionId, entityId, options);
    return buildResult(raw, true);
  }

  async downloadPanVerificationFile(
    sessionId: string,
    entityId: number,
    tokenNumber = "",
  ): Promise<SessionActionResult> {
    const raw = await this.automationService.downloadPanVerificationFile(sessionId, entityId, tokenNumber);
    return buildResult(raw, false);
  }
}
