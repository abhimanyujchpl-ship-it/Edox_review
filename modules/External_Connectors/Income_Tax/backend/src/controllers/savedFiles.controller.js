function notImplemented(res, feature, extra = {}) {
  return res.status(501).json({
    success: false,
    error: `${feature} is not implemented yet`,
    code: "PHASE1_STUB",
    ...extra,
  });
}

export async function listSavedFiles(_req, res) {
  return notImplemented(res, "list saved files");
}

export async function downloadSavedFile(req, res) {
  return notImplemented(res, "download saved file", {
    fileId: String(req.params?.fileId || ""),
  });
}

export async function deleteSavedFile(req, res) {
  return notImplemented(res, "delete saved file", {
    fileId: String(req.params?.fileId || ""),
  });
}

