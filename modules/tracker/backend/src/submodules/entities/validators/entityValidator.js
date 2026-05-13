function normalizeString(value) {
  return String(value || "").trim();
}

export function validateEntityPayload(input, { partial = false } = {}) {
  const payload = input && typeof input === "object" ? input : {};

  const normalized = {
    entity_name: normalizeString(payload.entity_name),
    entity_code: normalizeString(payload.entity_code),
    financial_year: normalizeString(payload.financial_year),
    status: normalizeString(payload.status || "active").toLowerCase() || "active"
  };

  if (!partial && !normalized.entity_name) {
    const err = new Error("entity_name is required");
    err.status = 400;
    throw err;
  }

  if (normalized.status && !["active", "inactive"].includes(normalized.status)) {
    const err = new Error("status must be either active or inactive");
    err.status = 400;
    throw err;
  }

  if (!partial) return normalized;

  const out = {};
  Object.keys(payload).forEach((key) => {
    if (Object.prototype.hasOwnProperty.call(normalized, key)) {
      out[key] = normalized[key];
    }
  });
  if (!Object.keys(out).length) {
    const err = new Error("No valid entity fields provided");
    err.status = 400;
    throw err;
  }
  return out;
}
