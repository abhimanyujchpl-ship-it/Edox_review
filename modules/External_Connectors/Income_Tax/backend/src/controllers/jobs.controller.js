function notImplemented(res, feature, extra = {}) {
  return res.status(501).json({
    success: false,
    error: `${feature} is not implemented yet`,
    code: "PHASE1_STUB",
    ...extra,
  });
}

export async function getJobById(req, res) {
  return notImplemented(res, "get job by id", {
    jobId: String(req.params?.jobId || ""),
  });
}

export async function listJobs(_req, res) {
  return notImplemented(res, "list jobs");
}

