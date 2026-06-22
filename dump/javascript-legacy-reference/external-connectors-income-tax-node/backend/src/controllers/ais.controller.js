function notImplemented(res, feature, extra = {}) {
  return res.status(501).json({
    success: false,
    error: `${feature} is not implemented yet`,
    code: "PHASE1_STUB",
    ...extra,
  });
}

export async function exportAis(_req, res) {
  return notImplemented(res, "AIS/TIS export");
}

