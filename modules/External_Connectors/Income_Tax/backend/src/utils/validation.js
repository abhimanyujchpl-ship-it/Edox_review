import { AIS_TIS_TYPES, FORM26AS_VIEW_TYPES, ITR_DOCUMENT_KINDS } from "./constants.js";
import { isSupportedAssessmentYear, normalizeAssessmentYear } from "./assessmentYears.js";

export function requireEntityId(entityId) {
  const value = String(entityId || "").trim();
  if (!value) throw new Error("entity_id is required");
  return value;
}

export function requireCredentials(portalUserId, portalPassword) {
  const userId = String(portalUserId || "").trim();
  const password = String(portalPassword || "");
  if (!userId || !password) {
    throw new Error("portalUserId and portalPassword are required");
  }
  return { userId, password };
}

export function validateItrDocumentKind(documentKind) {
  const normalized = String(documentKind || "").trim().toLowerCase();
  if (!ITR_DOCUMENT_KINDS.has(normalized)) {
    throw new Error("documentKind is invalid");
  }
  return normalized;
}

export function validateAssessmentYear(assessmentYear) {
  const normalized = normalizeAssessmentYear(assessmentYear);
  if (!normalized) throw new Error("assessmentYear is required");
  if (!isSupportedAssessmentYear(normalized)) {
    throw new Error("assessmentYear is outside configured range");
  }
  return normalized;
}

export function validateForm26AsViewType(viewType) {
  const normalized = String(viewType || "").trim().toUpperCase();
  if (!FORM26AS_VIEW_TYPES.has(normalized)) {
    throw new Error("viewType is invalid");
  }
  return normalized;
}

export function validateAisTisType(documentType) {
  const normalized = String(documentType || "").trim().toUpperCase();
  if (!AIS_TIS_TYPES.has(normalized)) {
    throw new Error("documentType is invalid");
  }
  return normalized;
}

export function validateBulkAssessmentYears(values) {
  const list = Array.isArray(values) ? values : [];
  if (!list.length) throw new Error("assessmentYears must include at least one value");
  return list.map(validateAssessmentYear);
}

export function validateBulkDocumentKinds(values) {
  const list = Array.isArray(values) ? values : [];
  if (!list.length) throw new Error("documentKinds must include at least one value");
  return list.map(validateItrDocumentKind);
}
