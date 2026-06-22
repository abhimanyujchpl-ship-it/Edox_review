function sanitizeLabel(value, fallback = "document") {
  const text = String(value || "").trim().replace(/[^a-zA-Z0-9._-]+/g, "-");
  return text || fallback;
}

function normalizeYearForFile(value = "") {
  return String(value || "")
    .replace(/^A\.Y\.\s*/i, "")
    .replace(/\s+/g, "")
    .replace(/[^0-9-]/g, "") || "unknown-year";
}

export function buildItrFileName(payload = {}) {
  const year = normalizeYearForFile(payload.assessmentYear);
  const companyId = sanitizeLabel(payload.companyId || payload.entityId || "entity", "entity");
  const kind = sanitizeLabel(payload.documentKind || "receipt", "receipt");
  const ext = sanitizeLabel(payload.extension || "pdf", "pdf").replace(/^\.+/, "");
  return `income-tax-${companyId}-${kind}-AY-${year}-${Date.now()}.${ext}`;
}

export function buildForm26AsFileName(payload = {}) {
  const year = normalizeYearForFile(payload.assessmentYear);
  const ext = sanitizeLabel(payload.extension || "pdf", "pdf").replace(/^\.+/, "");
  return `FORM26AS-${year}-${Date.now()}.${ext}`;
}

export function buildAisFileName(payload = {}) {
  const financialYear = sanitizeLabel(payload.financialYear || "FY", "FY");
  const docType = sanitizeLabel(payload.documentType || "AIS", "AIS").toUpperCase();
  const ext = sanitizeLabel(payload.extension || "pdf", "pdf").replace(/^\.+/, "");
  return `${docType}-${financialYear}-${Date.now()}.${ext}`;
}

export function sanitizeFileName(fileName, fallback = `file-${Date.now()}`) {
  return sanitizeLabel(fileName, fallback);
}
