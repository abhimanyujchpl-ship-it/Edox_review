import { ASSESSMENT_YEAR_CONFIG } from "./constants.js";

export function getDefaultAssessmentYears(
  latestStart = ASSESSMENT_YEAR_CONFIG.latestStartYear,
  oldestStart = ASSESSMENT_YEAR_CONFIG.oldestStartYear,
) {
  const years = [];
  for (let startYear = Number(latestStart || 0); startYear >= Number(oldestStart || 0); startYear -= 1) {
    const endYear = String((startYear + 1) % 100).padStart(2, "0");
    years.push(`A.Y. ${startYear}-${endYear}`);
  }
  return years;
}

export function normalizeAssessmentYear(value = "") {
  return String(value || "").trim().replace(/\s+/g, " ");
}

export function buildAssessmentYearVariants(value = "") {
  const normalized = normalizeAssessmentYear(value);
  if (!normalized) return [];

  const compact = normalized.replace(/^A\.Y\.\s*/i, "");
  const hyphenLess = compact.replace(/-/g, "");
  const prefixed = compact.startsWith("A.Y.") ? compact : `A.Y. ${compact}`;

  return Array.from(new Set([normalized, compact, hyphenLess, prefixed]));
}

export function isSupportedAssessmentYear(value = "") {
  const target = normalizeAssessmentYear(value);
  if (!target) return false;
  return getDefaultAssessmentYears().includes(target);
}
