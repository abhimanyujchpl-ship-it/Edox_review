function notImplemented(res, feature, extra = {}) {
  return res.status(501).json({
    success: false,
    error: `${feature} is not implemented yet`,
    code: "PHASE1_STUB",
    ...extra,
  });
}

export async function exportForm26AsPdf(_req, res) {
  return notImplemented(res, "Form 26AS export");
}

export async function getForm26AsExportStatus(req, res) {
  return notImplemented(res, "Form 26AS export status", {
    jobId: String(req.params?.jobId || ""),
  });
}

export async function viewForm26As(_req, res) {
  return notImplemented(res, "Form 26AS view");
}

