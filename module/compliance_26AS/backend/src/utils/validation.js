export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
export const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]{1}$/;

export function validateRecord(record) {
  const errors = [];
  if (!record.pan || !PAN_RE.test(record.pan)) errors.push('Invalid PAN');
  if (!record.tan || !TAN_RE.test(record.tan)) errors.push('Invalid TAN');
  if (!record.financialYear) errors.push('Missing financial year');
  if (!record.assessmentYear) errors.push('Missing assessment year');
  return errors;
}

export function standardizeRecord(r) {
  return {
    ...r,
    pan: String(r.pan || '').toUpperCase().trim(),
    tan: String(r.tan || '').toUpperCase().trim(),
    deductorName: String(r.deductorName || '').trim(),
    section: String(r.section || '').trim(),
    quarter: String(r.quarter || '').trim()
  };
}
