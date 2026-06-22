import fsp from "fs/promises";
import path from "path";
import { PATHS } from "../../utils/constants.js";
import { normalizeSafeFileName, resolveSafePath } from "../../utils/safePath.js";

function toStamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function redactText(value, redactions = []) {
  let output = String(value || "");
  for (const candidate of redactions) {
    const token = String(candidate || "").trim();
    if (!token) continue;
    output = output.split(token).join("***REDACTED***");
  }
  return output;
}

function redactHtml(html, redactions = []) {
  let output = String(html || "");
  output = output.replace(
    /(<input[^>]*type=["']password["'][^>]*value=["'])([^"']*)(["'][^>]*>)/gi,
    "$1***REDACTED***$3"
  );
  return redactText(output, redactions);
}

async function ensureDiagnosticsDirectory() {
  await fsp.mkdir(PATHS.diagnosticsRoot, { recursive: true });
}

export async function capturePortalDiagnostics(page = null, label = "portal-diagnostic", options = {}) {
  const {
    includeHtml = true,
    includeScreenshot = true,
    redactions = [],
    extraMeta = {},
  } = options;

  await ensureDiagnosticsDirectory();
  const safeLabel = normalizeSafeFileName(label, "portal-diagnostic");
  const suffix = `${toStamp()}-${Math.random().toString(16).slice(2, 8)}`;
  const baseName = `${safeLabel}-${suffix}`;
  const screenshotPath = resolveSafePath(PATHS.diagnosticsRoot, `${baseName}.png`);
  const htmlPath = resolveSafePath(PATHS.diagnosticsRoot, `${baseName}.html`);

  const result = {
    success: false,
    screenshotPath: null,
    htmlPath: null,
    title: "",
    url: "",
  };

  if (!page) {
    return {
      ...result,
      error: "Diagnostics capture skipped: missing page instance",
    };
  }

  result.title = await page.title().catch(() => "");
  result.url = await Promise.resolve(page.url()).catch(() => "");

  if (includeScreenshot) {
    await page
      .screenshot({ path: screenshotPath, fullPage: true, type: "png" })
      .then(() => {
        result.screenshotPath = screenshotPath;
      })
      .catch(() => {});
  }

  if (includeHtml) {
    const htmlContent = await page.content().catch(() => "");
    const diagnosticMarkup = [
      `<!-- Portal URL: ${redactText(result.url, redactions)} -->`,
      `<!-- Portal Title: ${redactText(result.title, redactions)} -->`,
      `<!-- Captured At: ${new Date().toISOString()} -->`,
      `<!-- Metadata: ${redactText(JSON.stringify(extraMeta || {}), redactions)} -->`,
      "",
      redactHtml(htmlContent, redactions),
    ].join("\n");

    await fsp.writeFile(htmlPath, diagnosticMarkup, "utf8").then(() => {
      result.htmlPath = htmlPath;
    });
  }

  result.success = Boolean(result.screenshotPath || result.htmlPath);
  return result;
}

export async function writePortalDiagnosticTextFile(label = "portal-diagnostic", text = "", options = {}) {
  const redactions = Array.isArray(options.redactions) ? options.redactions : [];
  await ensureDiagnosticsDirectory();

  const safeLabel = normalizeSafeFileName(label, "portal-diagnostic");
  const fileName = `${safeLabel}-${toStamp()}-${Math.random().toString(16).slice(2, 8)}.log`;
  const logPath = resolveSafePath(PATHS.diagnosticsRoot, fileName);

  await fsp.writeFile(logPath, redactText(text, redactions), "utf8");
  return {
    success: true,
    logPath,
  };
}

export function toDiagnosticRelativePath(absolutePath = "") {
  const input = String(absolutePath || "").trim();
  if (!input) return "";
  const relative = path.relative(PATHS.moduleRoot, input);
  return relative && !relative.startsWith("..") ? relative : input;
}
