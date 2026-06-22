import { getDefaultAssessmentYears } from "../utils/assessmentYears.js";
import { downloadItrDocument, bulkDownloadItrDocuments, normalizeItrDownloadKind } from "../services/portal/itrDownload.service.js";

function notImplemented(res, feature, extra = {}) {
  return res.status(501).json({
    success: false,
    error: `${feature} is not implemented yet`,
    code: "PHASE1_STUB",
    ...extra,
  });
}

export async function getYears(req, res) {
  const kind = String(req.query?.kind || "itr").trim().toLowerCase();
  return res.status(200).json({
    success: true,
    kind,
    years: getDefaultAssessmentYears(),
  });
}

export async function downloadItr(_req, res) {
  try {
    const payload = _req?.body && typeof _req.body === "object" ? _req.body : {};
    const result = await downloadItrDocument({
      ...payload,
      documentKind: normalizeItrDownloadKind(payload.documentKind),
    });
    if (!result?.success) {
      return res.status(400).json({
        success: false,
        error: result?.error || "ITR download failed",
        code: result?.code || "ITR_DOWNLOAD_FAILED",
        data: result,
      });
    }
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: String(error?.message || error || "ITR download failed"),
      code: "INTERNAL_ERROR",
    });
  }
}

export async function bulkDownloadItr(_req, res) {
  try {
    const payload = _req?.body && typeof _req.body === "object" ? _req.body : {};
    const documentKind = payload.documentKind || (Array.isArray(payload.documentKinds) ? payload.documentKinds[0] : "");
    const result = await bulkDownloadItrDocuments({
      ...payload,
      documentKind: normalizeItrDownloadKind(documentKind),
    });
    if (!result?.success) {
      return res.status(400).json({
        success: false,
        error: result?.error || "ITR bulk download failed",
        code: result?.code || "ITR_BULK_DOWNLOAD_FAILED",
        data: result,
      });
    }
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: String(error?.message || error || "ITR bulk download failed"),
      code: "INTERNAL_ERROR",
    });
  }
}
