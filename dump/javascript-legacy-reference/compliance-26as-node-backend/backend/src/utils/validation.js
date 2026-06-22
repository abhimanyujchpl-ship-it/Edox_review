import {
  normalizeAmount,
  normalizeAY,
  normalizeDate,
  normalizeFY,
  normalizeInvoiceNo,
  normalizeName,
  normalizeNarration,
  normalizePAN,
  normalizeSection,
  normalizeTAN,
  normalizeVoucherNo
} from './matching.js';

export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
export const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]{1}$/;

export function validateRecord(record, options = {}) {
  const errors = [];
  const mandatoryPAN = options.mandatoryPAN ?? false;
  const mandatoryTAN = options.mandatoryTAN ?? false;
  const mandatorySection = options.mandatorySection ?? false;

  if (mandatoryPAN && (!record.pan || !PAN_RE.test(record.pan))) errors.push('Invalid PAN');
  if (mandatoryTAN && (!record.tan || !TAN_RE.test(record.tan))) errors.push('Invalid TAN');
  if (mandatorySection && !record.section) errors.push('Missing section');
  if (!record.financialYear) errors.push('Missing financial year');
  if (!record.assessmentYear) errors.push('Missing assessment year');
  if (!record.clientId) errors.push('Missing client id');
  return errors;
}

export function standardizeRecord(r, options = {}) {
  const mapping = options.sectionMappingDictionary || {};
  return {
    ...r,
    pan: normalizePAN(r.pan || r.party_pan),
    tan: normalizeTAN(r.tan || r.party_tan),
    section: normalizeSection(r.section || r.section_code || r.classification, mapping),
    deductorName: normalizeName(r.deductorName || r.deductor_name || r.party_name || r.collector_name),
    amountPaidCredited: normalizeAmount(r.amountPaidCredited || r.amount_paid_or_credited || r.total_invoice_amount || r.amount),
    tdsDeducted: normalizeAmount(r.tdsDeducted || r.tds_deducted || r.tds_payable_amount || r.tax_collected || r.tax),
    tdsDeposited: normalizeAmount(r.tdsDeposited || r.tds_deposited || r.tds_receivable_amount || r.deposited || r.tcs_deposited),
    transactionDate: normalizeDate(r.transactionDate || r.transaction_date || r.accounting_date || r.invoice_date || r.date),
    financialYear: normalizeFY(r.financialYear || r.financial_year),
    assessmentYear: normalizeAY(r.assessmentYear || r.assessment_year),
    invoiceNo: normalizeInvoiceNo(r.invoice_no || r.invoiceNo),
    voucherNo: normalizeVoucherNo(r.voucher_no || r.voucherNo),
    narration: normalizeNarration(r.narration || r.remarks || ''),
    quarter: String(r.quarter || '').trim()
  };
}
