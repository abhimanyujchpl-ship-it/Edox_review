function notImplemented(res, feature, extra = {}) {
  return res.status(501).json({
    success: false,
    error: `${feature} is not implemented yet`,
    code: "PHASE1_STUB",
    ...extra,
  });
}

export async function health(_req, res) {
  return res.status(200).json({
    success: true,
    module: "income-tax",
    status: "ok",
    phase: "phase-1-stub",
  });
}

export async function refreshCaptcha(_req, res) {
  return notImplemented(res, "captcha refresh");
}

