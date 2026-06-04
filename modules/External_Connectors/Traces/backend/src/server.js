import cors from "cors";
import express from "express";
import fs from "fs";
import path from "path";
import { tracesPlaywrightService } from "./services/playwright/traces-playwright.service.js";

const app = express();
app.use(cors({ origin: true }));
app.use(express.json({ limit: "2mb" }));

const requestedDownloadHeaders = [
  "Request Date",
  "Request Number",
  "Financial Year",
  "Quarter",
  "Form Type",
  "File Processed",
  "Status",
];

const taxpayerRequestedDownloadHeaders = [
  "Request Date",
  "Request Number",
  "Assessment Year",
  "Form Type",
  "Ack No.",
  "File Processed",
  "Status",
  "Remarks",
];

const statementStatusHeaders = [
  "Token Number",
  "Statement Type",
  "Financial Year",
  "Quarter",
  "Form Type",
  "Date of Filing",
  "Status",
  "Status As On Date",
  "Remarks",
];

async function ensureEntityStorage(entityId) {
  const base = path.resolve(process.cwd(), "src", "storage", "entities", entityId);
  await Promise.all([
    fs.promises.mkdir(path.join(base, "downloads"), { recursive: true }),
    fs.promises.mkdir(path.join(base, "sessions"), { recursive: true }),
    fs.promises.mkdir(path.join(base, "screenshots"), { recursive: true }),
    fs.promises.mkdir(path.join(base, "temp"), { recursive: true }),
    fs.promises.mkdir(path.join(base, "logs"), { recursive: true }),
  ]);
}

function getEntityStorageBase(entityId) {
  return path.resolve(process.cwd(), "src", "storage", "entities", entityId);
}

function getRowsCachePath(entityId, type, sessionType = "deductor") {
  const normalizedSessionType = normalizeSessionType(sessionType);
  const suffix = normalizedSessionType === "deductor" ? "" : `.${normalizedSessionType}`;
  return path.join(getEntityStorageBase(entityId), "temp", `${type}${suffix}.rows-cache.json`);
}

async function writeRowsCache(entityId, type, rows, sessionType = "deductor") {
  const filePath = getRowsCachePath(entityId, type, sessionType);
  const payload = {
    updatedAt: new Date().toISOString(),
    rows: Array.isArray(rows) ? rows : [],
  };
  await fs.promises.writeFile(filePath, JSON.stringify(payload, null, 2), "utf8");
}

async function readRowsCache(entityId, type, sessionType = "deductor") {
  const filePath = getRowsCachePath(entityId, type, sessionType);
  try {
    const raw = await fs.promises.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return {
      rows: Array.isArray(parsed?.rows) ? parsed.rows : [],
      updatedAt: parsed?.updatedAt || null,
    };
  } catch {
    return {
      rows: [],
      updatedAt: null,
    };
  }
}

function normalizeSessionType(value) {
  const normalized = String(value || "deductor").trim().toLowerCase();
  if (normalized === "taxpayer" || normalized === "tax-payer" || normalized === "tax_payer") {
    return "taxpayer";
  }
  return "deductor";
}

function getSessionKey(userId, entityId, sessionType = "deductor") {
  const normalizedEntityId = String(entityId || "").trim();
  const normalizedUserId = String(userId || "").trim();
  const normalizedSessionType = normalizeSessionType(sessionType);
  if (!normalizedEntityId) return "";
  if (normalizedSessionType !== "deductor") {
    if (normalizedUserId.startsWith(`${normalizedSessionType}:`) && normalizedUserId.endsWith(`:${normalizedEntityId}`)) {
      return normalizedUserId;
    }
    return `${normalizedSessionType}:${normalizedUserId || normalizedEntityId}:${normalizedEntityId}`;
  }
  if (!normalizedUserId) return normalizedEntityId;
  if (normalizedUserId.includes(":")) {
    const parts = normalizedUserId.split(":");
    if (parts.length >= 2 && parts[parts.length - 1] === normalizedEntityId) {
      return normalizedUserId;
    }
  }
  return `${normalizedUserId}:${normalizedEntityId}`;
}

function resolveSessionKey(payload) {
  const entityId = String(payload?.entityId || "").trim();
  const userId = String(payload?.userId || "").trim();
  const sessionType = normalizeSessionType(payload?.sessionType || payload?.session_type);
  return getSessionKey(userId, entityId, sessionType);
}

function statusForResult(result) {
  if (result?.code === "TRACES_BUSY") return 409;
  return result?.success ? 200 : 400;
}

app.get("/api/health", (_req, res) => {
  res.json({ success: true, service: "traces-automation" });
});

app.post("/api/traces/open-login", async (req, res) => {
  try {
    const entityId = String(req.body?.entityId || "").trim();
    const userId = String(req.body?.userId || "").trim();
    const sessionType = normalizeSessionType(req.body?.sessionType || req.body?.session_type);
    const sessionKey = resolveSessionKey({ entityId, userId, sessionType });
    const tanNumber = String(req.body?.tanNumber || "").trim().toUpperCase();
    const panNumber = String(req.body?.panNumber || "").trim().toUpperCase();
    if (!entityId || !sessionKey) {
      return res.status(400).json({ success: false, message: "entityId is required" });
    }
    await ensureEntityStorage(entityId);
    const result = await tracesPlaywrightService.openLoginSession({
      userId: sessionKey,
      tracesUserId: tanNumber,
      panNumber,
      sessionType,
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    return res.status(500).json({ success: false, message: error?.message || "Failed to start login" });
  }
});

async function handleRefreshCaptchaRequest(req, res) {
  let requestedSessionType = "deductor";
  try {
    const entityId = String(req.body?.entityId || "").trim();
    const userId = String(req.body?.userId || "").trim();
    const sessionType = normalizeSessionType(req.body?.sessionType || req.body?.session_type);
    requestedSessionType = sessionType;
    const sessionKey = resolveSessionKey({ entityId, userId, sessionType });
    if (!entityId || !sessionKey) {
      return res.status(400).json({ success: false, message: "entityId is required" });
    }
    await ensureEntityStorage(entityId);
    const result = await tracesPlaywrightService.refreshCaptcha(sessionKey);
    if (sessionType === "deductor" && !result?.success) {
      return res.status(400).json({
        success: false,
        sessionType: "deductor",
        message: "Unable to refresh DEDUCTOR CAPTCHA. Please reopen login.",
      });
    }
    if (sessionType === "taxpayer" && !result?.success) {
      return res.status(400).json({
        success: false,
        sessionType: "taxpayer",
        message: "Unable to refresh TAX PAYER CAPTCHA. Please reopen login.",
      });
    }
    return res.status(result.success ? 200 : 400).json(result);
  } catch (error) {
    if (requestedSessionType === "deductor") {
      return res.status(400).json({
        success: false,
        sessionType: "deductor",
        message: "Unable to refresh DEDUCTOR CAPTCHA. Please reopen login.",
      });
    }
    if (requestedSessionType === "taxpayer") {
      return res.status(400).json({
        success: false,
        sessionType: "taxpayer",
        message: "Unable to refresh TAX PAYER CAPTCHA. Please reopen login.",
      });
    }
    return res.status(500).json({ success: false, message: error?.message || "Failed to refresh CAPTCHA." });
  }
}

app.post("/api/traces/refresh-captcha", handleRefreshCaptchaRequest);
app.post("/api/traces/captcha/refresh", handleRefreshCaptchaRequest);

app.post("/api/traces/submit-login", async (req, res) => {
  try {
    const entityId = String(req.body?.entityId || "").trim();
    const userId = String(req.body?.userId || "").trim();
    const sessionType = normalizeSessionType(req.body?.sessionType || req.body?.session_type);
    const sessionKey = resolveSessionKey({ entityId, userId, sessionType });
    if (!entityId || !sessionKey) {
      return res.status(400).json({ success: false, message: "entityId is required" });
    }
    const result = await tracesPlaywrightService.submitAssistedLogin({
      userId: sessionKey,
      tracesUserId: req.body?.tanNumber || req.body?.tracesUserId,
      panNumber: req.body?.panNumber,
      password: req.body?.password,
      captchaValue: req.body?.captchaValue || req.body?.captcha,
      sessionType,
    });
    return res.status(result.success ? 200 : (result.status_code || 400)).json(result);
  } catch (error) {
    return res.status(500).json({ success: false, message: error?.message || "TRACES login failed." });
  }
});

app.post("/api/traces/taxpayer/otp/send", async (req, res) => {
  try {
    const entityId = String(req.body?.entityId || "").trim();
    const userId = String(req.body?.userId || "").trim();
    const sessionType = normalizeSessionType(req.body?.sessionType || req.body?.session_type);
    const sessionKey = resolveSessionKey({ entityId, userId, sessionType });
    if (!entityId || !sessionKey) {
      return res.status(400).json({ success: false, message: "entityId is required" });
    }
    if (sessionType !== "taxpayer") {
      return res.status(400).json({ success: false, message: "Only TAX PAYER session can send OTP." });
    }
    const result = await tracesPlaywrightService.sendTaxpayerOtp({
      userId: sessionKey,
      otpMode: req.body?.otpMode,
    });
    return res.status(result.success ? 200 : (result.status_code || 400)).json(result);
  } catch (error) {
    return res.status(400).json({
      success: false,
      status_code: 400,
      message: error?.message || "Failed to send TAX PAYER OTP."
    });
  }
});

app.post("/api/traces/taxpayer/otp/submit", async (req, res) => {
  try {
    const entityId = String(req.body?.entityId || "").trim();
    const userId = String(req.body?.userId || "").trim();
    const sessionType = normalizeSessionType(req.body?.sessionType || req.body?.session_type);
    const sessionKey = resolveSessionKey({ entityId, userId, sessionType });
    if (!entityId || !sessionKey) {
      return res.status(400).json({ success: false, message: "entityId is required" });
    }
    if (sessionType !== "taxpayer") {
      return res.status(400).json({ success: false, message: "Only TAX PAYER session can submit OTP." });
    }
    const result = await tracesPlaywrightService.submitTaxpayerOtp({
      userId: sessionKey,
      otp: req.body?.otp,
    });
    const safeResult = result || {
      success: false,
      status_code: 400,
      requiresOtpSubmit: true,
      message: "TAX PAYER OTP submit did not return a response. Please try again."
    };
    return res.status(safeResult.otpInvalid ? 200 : (safeResult.success ? 200 : (safeResult.status_code || 400))).json(safeResult);
  } catch (error) {
    return res.status(400).json({
      success: false,
      status_code: 400,
      requiresOtpSubmit: true,
      message: error?.message || "Failed to submit TAX PAYER OTP."
    });
  }
});

app.post("/api/traces/taxpayer/otp/resend", async (req, res) => {
  try {
    const entityId = String(req.body?.entityId || "").trim();
    const userId = String(req.body?.userId || "").trim();
    const sessionType = normalizeSessionType(req.body?.sessionType || req.body?.session_type);
    const sessionKey = resolveSessionKey({ entityId, userId, sessionType });
    if (!entityId || !sessionKey) {
      return res.status(400).json({ success: false, message: "entityId is required" });
    }
    if (sessionType !== "taxpayer") {
      return res.status(400).json({ success: false, message: "Only TAX PAYER session can resend OTP." });
    }
    const result = await tracesPlaywrightService.resendTaxpayerOtp({
      userId: sessionKey,
      otpMode: req.body?.otpMode,
    });
    return res.status(result.success ? 200 : (result.status_code || 400)).json(result);
  } catch (error) {
    return res.status(400).json({
      success: false,
      status_code: 400,
      message: error?.message || "Failed to resend TAX PAYER OTP."
    });
  }
});

app.post("/api/traces/fetch-rows", async (req, res) => {
  try {
    const entityId = String(req.body?.entityId || "").trim();
    const userId = String(req.body?.userId || "").trim();
    const sessionType = normalizeSessionType(req.body?.sessionType || req.body?.session_type);
    const sessionKey = resolveSessionKey({ entityId, userId, sessionType });
    if (!entityId) return res.status(400).json({ success: false, message: "entityId is required" });
    await ensureEntityStorage(entityId);
    console.log("[traces] Downloads requested key:", sessionKey);
    const state = await tracesPlaywrightService.getSessionState(sessionKey);
    const hasActiveSession = Boolean(state?.active) && String(state?.status || "").toUpperCase() === "ACTIVE";
    console.log("[traces][downloads-fetch] live session gate", {
      sessionKey,
      active: state?.active,
      loggedIn: state?.loggedIn,
      complianceReady: state?.complianceReady,
      status: state?.status,
      sessionType,
      hasActiveSession,
    });
    if (!hasActiveSession) {
      const cached = await readRowsCache(entityId, "requested-downloads", sessionType);
      return res.status(200).json({
        success: true,
        headers: sessionType === "taxpayer" ? taxpayerRequestedDownloadHeaders : requestedDownloadHeaders,
        rows: cached.rows,
        source: "TRACES_CACHE",
        status: "INACTIVE",
        cachedRows: cached.rows,
        cachedAt: cached.updatedAt,
        message: cached.rows.length
          ? "Live TRACES session is inactive. Returning cached requested download rows."
          : "Live TRACES session is inactive and no cached requested download rows are available.",
      });
    }
    const filters = req.body?.filters || { mode: "viewAll" };
    const result = await tracesPlaywrightService.fetchRows(sessionKey, filters);
    if (result?.success && Array.isArray(result?.rows)) {
      await writeRowsCache(entityId, "requested-downloads", result.rows, sessionType);
    }
    console.log("[traces] API returning rows count", (result?.rows || []).length);
    return res.status(statusForResult(result)).json(result);
  } catch (error) {
    return res.status(500).json({ success: false, message: error?.message || "Failed to fetch requested downloads" });
  }
});

app.post("/api/traces/statement-status", async (req, res) => {
  try {
    const entityId = String(req.body?.entityId || "").trim();
    const userId = String(req.body?.userId || "").trim();
    const sessionKey = resolveSessionKey({ entityId, userId });
    if (!entityId) return res.status(400).json({ success: false, message: "entityId is required" });
    await ensureEntityStorage(entityId);
    const state = await tracesPlaywrightService.getSessionState(sessionKey);
    const hasActiveSession = Boolean(state?.active) && String(state?.status || "").toUpperCase() === "ACTIVE";
    if (!hasActiveSession) {
      const cached = await readRowsCache(entityId, "statement-status");
      return res.status(200).json({
        success: true,
        headers: statementStatusHeaders,
        rows: cached.rows,
        source: "TRACES_CACHE",
        status: "INACTIVE",
        cachedRows: cached.rows,
        cachedAt: cached.updatedAt,
        message: cached.rows.length
          ? "Live TRACES session is inactive. Returning cached statement status rows."
          : "Live TRACES session is inactive and no cached statement status rows are available.",
      });
    }
    const filters = req.body?.filters || {};
    const result = await tracesPlaywrightService.fetchStatementStatus(sessionKey, filters);
    if (result?.success && Array.isArray(result?.rows)) {
      await writeRowsCache(entityId, "statement-status", result.rows);
      result.cachedRows = result.rows;
    }
    return res.status(statusForResult(result)).json(result);
  } catch (error) {
    return res.status(500).json({ success: false, message: error?.message || "Failed to fetch statement status" });
  }
});

app.post("/api/traces/cached-rows", async (req, res) => {
  const entityId = String(req.body?.entityId || "").trim();
  const sessionType = normalizeSessionType(req.body?.sessionType || req.body?.session_type);
  if (!entityId) return res.status(400).json({ success: false, message: "entityId is required" });
  await ensureEntityStorage(entityId);
  const cached = await readRowsCache(entityId, "requested-downloads", sessionType);
  return res.json({
    success: true,
    headers: sessionType === "taxpayer" ? taxpayerRequestedDownloadHeaders : requestedDownloadHeaders,
    rows: cached.rows,
    cachedAt: cached.updatedAt
  });
});

app.post("/api/traces/statement-status/cached-rows", async (req, res) => {
  const entityId = String(req.body?.entityId || "").trim();
  if (!entityId) return res.status(400).json({ success: false, message: "entityId is required" });
  await ensureEntityStorage(entityId);
  const cached = await readRowsCache(entityId, "statement-status");
  return res.json({ success: true, headers: statementStatusHeaders, rows: cached.rows, cachedAt: cached.updatedAt });
});

app.post("/api/traces/download-row", async (req, res) => {
  try {
    const entityId = String(req.body?.entityId || "").trim();
    const userId = String(req.body?.userId || "").trim();
    const sessionType = normalizeSessionType(req.body?.sessionType || req.body?.session_type);
    const sessionKey = resolveSessionKey({ entityId, userId, sessionType });
    const requestNumber = String(req.body?.requestNumber || req.body?.request_number || "").trim();
    if (!entityId || !requestNumber || !sessionKey) {
      return res.status(400).json({ success: false, message: "entityId and requestNumber are required" });
    }
    await ensureEntityStorage(entityId);
    const result = await tracesPlaywrightService.selectRowAndDownload(sessionKey, { requestNumber });
    return res.status(statusForResult(result)).json(result);
  } catch (error) {
    return res.status(500).json({ success: false, message: error?.message || "Failed to download selected row" });
  }
});

app.post("/api/traces/select-row", async (req, res) => {
  try {
    console.log("[traces][select-row] request body:", req.body);
    const entityId = String(req.body?.entityId || "").trim();
    const userId = String(req.body?.userId || "").trim();
    const sessionType = normalizeSessionType(req.body?.sessionType || req.body?.session_type);
    const sessionKey = resolveSessionKey({ entityId, userId, sessionType });
    const requestNumber = String(req.body?.requestNumber || req.body?.request_number || "").trim();
    if (!entityId || !requestNumber || !sessionKey) {
      return res.status(400).json({ success: false, message: "entityId and requestNumber are required" });
    }
    await ensureEntityStorage(entityId);
    const result = await tracesPlaywrightService.selectRequestedDownloadRow(sessionKey, { requestNumber });
    return res.status(statusForResult(result)).json(result);
  } catch (error) {
    return res.status(500).json({ success: false, message: error?.message || "Failed to select requested row" });
  }
});

app.post("/api/traces/close-session", async (req, res) => {
  const entityId = String(req.body?.entityId || "").trim();
  const userId = String(req.body?.userId || "").trim();
  const sessionType = normalizeSessionType(req.body?.sessionType || req.body?.session_type);
  const sessionKey = resolveSessionKey({ entityId, userId, sessionType });
  if (!entityId || !sessionKey) return res.status(400).json({ success: false, message: "entityId is required" });
  await tracesPlaywrightService.closeSession(sessionKey);
  return res.json({ success: true });
});

app.post("/api/traces/session-status", async (req, res) => {
  const entityId = String(req.body?.entityId || "").trim();
  const userId = String(req.body?.userId || "").trim();
  const sessionType = normalizeSessionType(req.body?.sessionType || req.body?.session_type);
  const sessionKey = resolveSessionKey({ entityId, userId, sessionType });
  if (!entityId || !sessionKey) return res.status(400).json({ success: false, message: "entityId is required" });
  await ensureEntityStorage(entityId);
  const state = await tracesPlaywrightService.getSessionState(sessionKey);
  return res.json({
    success: true,
    active: state.active,
    loggedIn: state.loggedIn,
    complianceReady: Boolean(state.complianceReady),
    status: state.status || (state.active ? "ACTIVE" : "INACTIVE"),
    lastActiveAt: state.lastActiveAt || null,
    tanNumber: state.tanNumber || null,
    panNumber: state.panNumber || null,
    sessionType: state.sessionType || sessionType,
    sessionKey: state.sessionKey || sessionKey,
    currentModule: state.currentModule || null,
    isBusy: Boolean(state.isBusy),
    currentActionName: state.currentActionName || null,
  });
});

app.post("/api/traces/taxpayer-tax-credit/view-download", async (req, res) => {
  try {
    const entityId = String(req.body?.entityId || "").trim();
    const userId = String(req.body?.userId || "").trim();
    const sessionType = "taxpayer";
    const sessionKey = resolveSessionKey({ entityId, userId, sessionType });
    if (!entityId || !sessionKey) {
      return res.status(400).json({ success: false, message: "entityId is required" });
    }
    await ensureEntityStorage(entityId);
    const result = await tracesPlaywrightService.submitTaxpayerTaxCreditRequest(sessionKey, {
      assessmentYear: req.body?.assessmentYear || req.body?.assessment_year,
      viewType: req.body?.viewType || req.body?.view_type,
    });
    return res.status(statusForResult(result)).json(result);
  } catch (error) {
    return res.status(500).json({ success: false, message: error?.message || "Failed to fetch/download Form 26AS." });
  }
});

app.post("/api/traces/taxpayer-form26as/confirm-request", async (req, res) => {
  try {
    const entityId = String(req.body?.entityId || "").trim();
    const userId = String(req.body?.userId || "").trim();
    const sessionType = "taxpayer";
    const sessionKey = resolveSessionKey({ entityId, userId, sessionType });
    if (!entityId || !sessionKey) {
      return res.status(400).json({ success: false, message: "entityId is required" });
    }
    await ensureEntityStorage(entityId);
    const result = await tracesPlaywrightService.confirmTaxpayerForm26asRequest(sessionKey, {
      assessmentYear: req.body?.assessmentYear || req.body?.assessment_year,
      viewType: req.body?.viewType || req.body?.view_type,
    });
    return res.status(statusForResult(result)).json(result);
  } catch (error) {
    return res.status(500).json({ success: false, message: error?.message || "Failed to submit Form 26AS request." });
  }
});

app.post("/api/traces/taxpayer-form26as/cancel-request", async (req, res) => {
  try {
    const entityId = String(req.body?.entityId || "").trim();
    const userId = String(req.body?.userId || "").trim();
    const sessionType = "taxpayer";
    const sessionKey = resolveSessionKey({ entityId, userId, sessionType });
    if (!entityId || !sessionKey) {
      return res.status(400).json({ success: false, message: "entityId is required" });
    }
    const result = await tracesPlaywrightService.cancelTaxpayerForm26asRequest(sessionKey);
    return res.status(statusForResult(result)).json(result);
  } catch (error) {
    return res.status(500).json({ success: false, message: error?.message || "Failed to cancel Form 26AS request." });
  }
});

const port = Number(process.env.PORT || 4105);
app.listen(port, async () => {
  await tracesPlaywrightService.cleanupStaleTempDownloads();
  console.log(`[traces] automation server running on ${port}`);
});
