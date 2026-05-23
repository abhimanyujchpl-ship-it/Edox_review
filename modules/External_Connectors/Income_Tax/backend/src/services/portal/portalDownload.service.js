import fs from "fs";
import path from "path";
import { PATHS } from "../../utils/constants.js";
import { clickPortalElement, findVisiblePortalLocator, handlePortalPopup } from "./portalLogin.service.js";

function getResponseHeader(response, name) {
  const headers = response?.headers?.() || {};
  const lowerName = String(name || "").toLowerCase();
  return Object.entries(headers).find(([key]) => key.toLowerCase() === lowerName)?.[1] || "";
}

async function waitForFirstPortalEvent(page, events, timeoutMs = 2500) {
  if (!events.length) {
    return null;
  }

  return Promise.race([
    ...events.map(({ kind, promise }) => promise.then((value) => {
      if (!value) {
        return new Promise(() => {});
      }
      return { kind, value };
    })),
    page.waitForTimeout(timeoutMs).then(() => null),
  ]);
}

async function resolveDownloadFromSecondaryPage(secondaryPage) {
  if (!secondaryPage) {
    return null;
  }

  await secondaryPage.bringToFront().catch(() => {});
  await secondaryPage.waitForLoadState("domcontentloaded", { timeout: 15000 }).catch(() => {});
  await secondaryPage.waitForTimeout(800);
  await handlePortalPopup(secondaryPage);

  const directDownloadPromise = secondaryPage.waitForEvent("download", { timeout: 5000 }).catch(() => null);
  const directDownload = await waitForFirstPortalEvent(secondaryPage, [
    { kind: "download", promise: directDownloadPromise },
  ], 1200);
  if (directDownload?.value) {
    return directDownload.value;
  }

  const button = await findVisiblePortalLocator(secondaryPage, [
    "button:has-text('Download Receipt')",
    "button:has-text('Receipt')",
    "button:has-text('Download')",
    "a:has-text('Download Receipt')",
    "a:has-text('Receipt')",
    "a:has-text('Download')",
    "button[class*='download' i]",
    "a[class*='download' i]",
  ]);
  if (!button) {
    return directDownloadPromise;
  }

  const downloadPromise = secondaryPage.waitForEvent("download", { timeout: 15000 }).catch(() => null);
  await clickPortalElement(button);
  const followUpDownload = await waitForFirstPortalEvent(secondaryPage, [
    { kind: "download", promise: downloadPromise },
  ], 2500);
  return followUpDownload?.value || downloadPromise;
}

export async function waitForRelevantPortalResponse(page, patterns, timeoutMs = 15000) {
  const regexes = Array.isArray(patterns) ? patterns : [patterns];
  const normalizedPatterns = regexes
    .map((pattern) => (pattern instanceof RegExp ? pattern : new RegExp(String(pattern || ""), "i")))
    .filter(Boolean);

  if (!normalizedPatterns.length) {
    return null;
  }

  return page.waitForResponse((response) => {
    const url = String(response.url() || "").toLowerCase();
    return normalizedPatterns.some((pattern) => pattern.test(url));
  }, { timeout: timeoutMs }).catch(() => null);
}

export async function isPortalServerErrorResponse(response) {
  if (!response) {
    return false;
  }

  const status = typeof response.status === "function" ? response.status() : 0;
  return status >= 500;
}

export async function formatPortalServerFailureMessage(actionLabel, response) {
  if (!response) {
    return `${actionLabel} failed on the server.`;
  }

  const status = typeof response.status === "function" ? response.status() : 0;
  const url = typeof response.url === "function" ? response.url() : "";
  const method = typeof response.request === "function" && response.request()
    ? response.request().method()
    : "";
  const body = await response.text().catch(() => "");
  const snippet = String(body || "").replace(/\s+/g, " ").trim().slice(0, 240);

  return `${actionLabel} failed on the server with HTTP ${status}${url ? ` for ${url}` : ""}${method ? ` (${method})` : ""}${snippet ? `: ${snippet}` : ""}`.trim();
}

export function isPdfLikeResponse(response) {
  if (!response) {
    return false;
  }

  const url = String(response.url?.() || "").toLowerCase();
  const contentType = String(getResponseHeader(response, "content-type") || "").toLowerCase();
  const disposition = String(getResponseHeader(response, "content-disposition") || "").toLowerCase();

  return (
    contentType.includes("application/pdf")
    || contentType.includes("application/json")
    || contentType.includes("application/xml")
    || disposition.includes("attachment")
    || /\.pdf(?:[?#].*)?$/i.test(url)
    || /\.json(?:[?#].*)?$/i.test(url)
    || /\.xml(?:[?#].*)?$/i.test(url)
  );
}

export function extractFilenameFromContentDisposition(value) {
  const raw = String(value || "");
  const utf8Match = raw.match(/filename\*\s*=\s*utf-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ""));
  }

  const quotedMatch = raw.match(/filename\s*=\s*"([^"]+)"/i);
  if (quotedMatch?.[1]) {
    return quotedMatch[1].trim();
  }

  const plainMatch = raw.match(/filename\s*=\s*([^;]+)/i);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim().replace(/^"|"$/g, "");
  }

  return "";
}

export async function responseToDownloadLike(response, fallbackName = "portal-download.pdf") {
  if (!isPdfLikeResponse(response)) {
    return null;
  }

  const buffer = await response.body().catch(() => null);
  if (!buffer || !buffer.length) {
    return null;
  }

  const responseName = extractFilenameFromContentDisposition(
    getResponseHeader(response, "content-disposition")
  );
  const fileName = path.basename(String(responseName || fallbackName || "portal-download.pdf"));
  const tempPath = path.join(
    PATHS.tmpRoot,
    `portal-response-${Date.now()}-${Math.floor(Math.random() * 100000)}-${fileName}`
  );
  fs.mkdirSync(PATHS.tmpRoot, { recursive: true });
  fs.writeFileSync(tempPath, buffer);

  return {
    path: async () => tempPath,
    suggestedFilename: () => fileName,
    saveAs: async (targetPath) => {
      fs.copyFileSync(tempPath, targetPath);
    },
    delete: async () => {
      fs.rmSync(tempPath, { force: true });
    },
  };
}

export async function waitForPdfResponseFromContext(context, timeoutMs = 30000) {
  return new Promise((resolve) => {
    const seen = new Set();

    const cleanup = () => {
      context.off("response", onResponse);
      if (timer) {
        clearTimeout(timer);
      }
    };

    const onResponse = (response) => {
      if (seen.has(response)) {
        return;
      }
      seen.add(response);
      if (!isPdfLikeResponse(response)) {
        return;
      }
      cleanup();
      resolve(response);
    };

    const timer = setTimeout(() => {
      cleanup();
      resolve(null);
    }, timeoutMs);

    context.on("response", onResponse);
  });
}

export async function startPortalDownloadOnce(page, control, responsePatterns = []) {
  const context = page.context();
  const downloadPromise = page.waitForEvent("download", { timeout: 30000 }).catch(() => null);
  const popupPromise = page.waitForEvent("popup", { timeout: 20000 }).catch(() => null);
  const contextPagePromise = context.waitForEvent("page", { timeout: 20000 }).catch(() => null);
  const pdfResponsePromise = waitForRelevantPortalResponse(page, responsePatterns, 30000).catch(() => null);
  const navigationPromise = page.waitForNavigation({
    waitUntil: "domcontentloaded",
    timeout: 30000,
  }).catch(() => null);

  await clickPortalElement(control);
  await page.waitForTimeout(1200);
  await handlePortalPopup(page);

  const firstEvent = await waitForFirstPortalEvent(page, [
    { kind: "download", promise: downloadPromise },
    { kind: "popup", promise: popupPromise },
    { kind: "page", promise: contextPagePromise },
    { kind: "response", promise: pdfResponsePromise },
    { kind: "navigation", promise: navigationPromise },
  ], 8000);

  if (firstEvent?.kind === "download") {
    return firstEvent.value;
  }

  if (firstEvent?.kind === "popup") {
    const popupDownload = await resolveDownloadFromSecondaryPage(firstEvent.value);
    if (popupDownload) {
      return popupDownload;
    }
  }

  if (firstEvent?.kind === "page" && firstEvent.value !== page) {
    const secondaryDownload = await resolveDownloadFromSecondaryPage(firstEvent.value);
    if (secondaryDownload) {
      return secondaryDownload;
    }
  }

  if (firstEvent?.kind === "response") {
    const responseDownload = await responseToDownloadLike(firstEvent.value, "portal-download.pdf");
    if (responseDownload) {
      return responseDownload;
    }
  }

  if (firstEvent?.kind === "navigation") {
    const navDownload = await responseToDownloadLike(firstEvent.value, "portal-download.pdf");
    if (navDownload) {
      return navDownload;
    }
  }

  const [directDownload, popup, contextPage] = await Promise.all([
    downloadPromise,
    popupPromise,
    contextPagePromise,
  ]);
  if (directDownload) {
    return directDownload;
  }

  if (popup) {
    const popupDownload = await resolveDownloadFromSecondaryPage(popup);
    if (popupDownload) {
      return popupDownload;
    }
  }

  if (contextPage && contextPage !== page && contextPage !== popup) {
    const secondaryDownload = await resolveDownloadFromSecondaryPage(contextPage);
    if (secondaryDownload) {
      return secondaryDownload;
    }
  }

  const [capturedResponse, capturedNavigation] = await Promise.all([
    pdfResponsePromise,
    navigationPromise,
  ]);
  const fallbackResponse = capturedResponse || capturedNavigation;
  if (fallbackResponse) {
    const responseDownload = await responseToDownloadLike(fallbackResponse, "portal-download.pdf");
    if (responseDownload) {
      return { download: responseDownload };
    }
  }

  return {
    download: null,
    response: null,
    page: null,
    error: new Error("Download click did not start a download or return a usable response."),
  };
}

export async function startPortalDownload(page, control, actionLabel = "Receipt download", responsePatterns = []) {
  let lastError = null;
  const retryAttempts = 3;
  const effectivePatterns = Array.isArray(responsePatterns) && responsePatterns.length > 0
    ? responsePatterns
    : [/receipt/i, /acknowledgement/i, /download/i, /reqtype=audit/i];

  for (let attempt = 1; attempt <= retryAttempts; attempt += 1) {
    const outcome = await startPortalDownloadOnce(page, control, effectivePatterns).catch((error) => ({ error }));

    if (outcome?.download || (outcome && typeof outcome.path === "function")) {
      return outcome.download || outcome;
    }

    if (outcome?.response && await isPortalServerErrorResponse(outcome.response)) {
      lastError = new Error(await formatPortalServerFailureMessage(actionLabel, outcome.response));
      await page.waitForTimeout(3000);
      continue;
    }

    if (outcome?.response && !await isPortalServerErrorResponse(outcome.response)) {
      const responseDownload = await responseToDownloadLike(outcome.response, "portal-download.pdf");
      if (responseDownload) {
        return responseDownload;
      }
    }

    if (outcome?.error) {
      lastError = outcome.error;
    } else {
      lastError = new Error(`${actionLabel} click did not start a download or return a usable response.`);
    }
    await page.waitForTimeout(3000);
  }

  throw lastError || new Error(`${actionLabel} click did not start a download.`);
}

export async function extractPortalDownloadBuffer(download, assessmentYear, fallbackExtension = "pdf") {
  const fallbackName = `ITR_${String(assessmentYear || "unknown").replace(/[^\d-]/g, "") || "unknown"}.${String(fallbackExtension || "pdf").replace(/^\.+/, "")}`;
  const suggestedName = typeof download?.suggestedFilename === "function"
    ? download.suggestedFilename()
    : "";
  const fileName = path.basename(String(suggestedName || fallbackName));

  let buffer = Buffer.alloc(0);
  const downloadPath = await download.path().catch(() => null);
  if (downloadPath && fs.existsSync(downloadPath)) {
    buffer = fs.readFileSync(downloadPath);
  } else {
    const tempPath = path.join(PATHS.tmpRoot, `tmp-portal-${Date.now()}-${Math.floor(Math.random() * 100000)}-${fileName}`);
    fs.mkdirSync(PATHS.tmpRoot, { recursive: true });
    await download.saveAs(tempPath).catch(() => {});
    if (fs.existsSync(tempPath)) {
      buffer = fs.readFileSync(tempPath);
      fs.unlinkSync(tempPath);
    }
  }

  if (!buffer.length) {
    throw new Error("Portal download completed without a file.");
  }

  return {
    buffer,
    fileName,
    contentType: getContentTypeFromFileName(fileName),
  };
}

export function getContentTypeFromFileName(fileName) {
  const ext = path.extname(String(fileName || "")).toLowerCase();
  return ({
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".pdf": "application/pdf",
    ".txt": "text/plain; charset=utf-8",
    ".xml": "application/xml; charset=utf-8",
    ".zip": "application/zip",
  })[ext] || "application/octet-stream";
}

export async function resolveDownloadFallback(context = null, options = {}) {
  const timeoutMs = Number(options.timeoutMs || 30000);
  const fallbackName = String(options.fallbackName || "portal-download.pdf");
  const response = await waitForPdfResponseFromContext(context, timeoutMs);
  if (!response) {
    return {
      success: false,
      error: "No downloadable response detected in portal fallback flow",
    };
  }
  const downloadLike = await responseToDownloadLike(response, fallbackName);
  if (!downloadLike) {
    return {
      success: false,
      error: "Portal response fallback did not produce a downloadable file",
    };
  }
  return {
    success: true,
    download: downloadLike,
  };
}
