const NAME_SUFFIXES = new Set([
  'LTD', 'LIMITED', 'PVT', 'PRIVATE', 'LLP', 'CO', 'COMPANY', 'INC', 'CORP', 'CORPORATION'
]);

export const RULE_PRESETS = {
  Strict: {
    name: 'Strict',
    amountTolerance: 5,
    tdsTolerance: 5,
    dateToleranceDays: 7,
    matchThreshold: 82,
    partialThreshold: 60,
    mandatoryPAN: true,
    mandatoryTAN: true,
    mandatorySection: true,
    fuzzyNameThreshold: 0.82,
    enableGroupedMatching: false,
    enableInvoiceVoucherHints: true,
    sectionMappingDictionary: {},
    fieldWeights: {
      pan: 18,
      tan: 22,
      section: 10,
      name: 10,
      amount: 17,
      tds: 16,
      date: 5,
      invoiceVoucher: 1,
      narration: 1
    }
  },
  Balanced: {
    name: 'Balanced',
    amountTolerance: 10,
    tdsTolerance: 10,
    dateToleranceDays: 30,
    matchThreshold: 75,
    partialThreshold: 52,
    mandatoryPAN: false,
    mandatoryTAN: false,
    mandatorySection: false,
    fuzzyNameThreshold: 0.72,
    enableGroupedMatching: true,
    enableInvoiceVoucherHints: true,
    sectionMappingDictionary: {},
    fieldWeights: {
      pan: 17,
      tan: 20,
      section: 10,
      name: 12,
      amount: 16,
      tds: 15,
      date: 6,
      invoiceVoucher: 2,
      narration: 2
    }
  },
  Flexible: {
    name: 'Flexible',
    amountTolerance: 25,
    tdsTolerance: 25,
    dateToleranceDays: 60,
    matchThreshold: 65,
    partialThreshold: 42,
    mandatoryPAN: false,
    mandatoryTAN: false,
    mandatorySection: false,
    fuzzyNameThreshold: 0.62,
    enableGroupedMatching: true,
    enableInvoiceVoucherHints: true,
    sectionMappingDictionary: {},
    fieldWeights: {
      pan: 15,
      tan: 17,
      section: 9,
      name: 13,
      amount: 18,
      tds: 16,
      date: 6,
      invoiceVoucher: 3,
      narration: 3
    }
  }
};

export function createRuleConfig(patch = {}) {
  const presetName = patch.preset && RULE_PRESETS[patch.preset] ? patch.preset : 'Balanced';
  const base = RULE_PRESETS[presetName];
  return {
    ...base,
    ...patch,
    preset: presetName,
    fieldWeights: {
      ...base.fieldWeights,
      ...(patch.fieldWeights || {})
    }
  };
}

function sanitizeAlnum(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizeSpaces(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function levenshtein(a, b) {
  const s = a || '';
  const t = b || '';
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  const m = Array.from({ length: s.length + 1 }, () => new Array(t.length + 1).fill(0));
  for (let i = 0; i <= s.length; i += 1) m[i][0] = i;
  for (let j = 0; j <= t.length; j += 1) m[0][j] = j;
  for (let i = 1; i <= s.length; i += 1) {
    for (let j = 1; j <= t.length; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      m[i][j] = Math.min(
        m[i - 1][j] + 1,
        m[i][j - 1] + 1,
        m[i - 1][j - 1] + cost
      );
    }
  }
  return m[s.length][t.length];
}

function textSimilarity(a, b) {
  const x = normalizeSpaces(a).toUpperCase();
  const y = normalizeSpaces(b).toUpperCase();
  if (!x || !y) return 0;
  if (x === y) return 1;
  const dist = levenshtein(x, y);
  return Math.max(0, 1 - dist / Math.max(x.length, y.length));
}

function tokenizeName(name) {
  return normalizeSpaces(name)
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .split(' ')
    .filter((token) => token && !NAME_SUFFIXES.has(token));
}

function jaccard(tokensA, tokensB) {
  if (!tokensA.length || !tokensB.length) return 0;
  const a = new Set(tokensA);
  const b = new Set(tokensB);
  let inter = 0;
  a.forEach((token) => { if (b.has(token)) inter += 1; });
  const union = a.size + b.size - inter;
  return union ? inter / union : 0;
}

export function normalizePAN(value) {
  return sanitizeAlnum(value);
}

export function normalizeTAN(value) {
  return sanitizeAlnum(value);
}

export function normalizeSection(value, mapping = {}) {
  const raw = sanitizeAlnum(value);
  if (!raw) return '';
  const upperMap = Object.fromEntries(Object.entries(mapping || {}).map(([k, v]) => [sanitizeAlnum(k), sanitizeAlnum(v)]));
  return upperMap[raw] || raw;
}

export function normalizeName(value) {
  return tokenizeName(value).join(' ');
}

export function normalizeAmount(value) {
  const n = Number(String(value ?? '').replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : 0;
}

export function normalizeDate(value) {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const raw = String(value).trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function parseRaw26ASTransactionRow(rawRow) {
  const raw = String(rawRow || '').trim();
  if (!raw) return null;
  const tokens = raw
    .split('^')
    .map((token) => String(token || '').trim())
    .filter((token, index) => !(index === 0 && token === ''));
  if (tokens.length < 9) return null;
  const isSectionCode = (value) => /^[0-9]{3}[A-Z0-9]{0,4}$/.test(String(value || '').trim().toUpperCase());
  let sectionIndex = -1;
  if (/^\d+$/.test(tokens[0]) && isSectionCode(tokens[1])) {
    sectionIndex = 1;
  } else if (isSectionCode(tokens[0])) {
    sectionIndex = 0;
  } else if (isSectionCode(tokens[1])) {
    sectionIndex = 1;
  }
  if (sectionIndex < 0) return null;

  const section = tokens[sectionIndex] || '';
  const transactionDate = tokens[sectionIndex + 1] || '';
  const bookingStatus = tokens[sectionIndex + 2] || '';
  const bookingDate = tokens[sectionIndex + 3] || '';
  const remarks = tokens[sectionIndex + 4] || '';
  const amountPaidCredited = tokens[sectionIndex + 5] || '';
  const tdsDeducted = tokens[sectionIndex + 6] || '';
  const tdsDeposited = tokens[sectionIndex + 7] || '';
  return {
    section_code: section,
    transaction_date: transactionDate,
    booking_status: bookingStatus,
    booking_date: bookingDate,
    remarks,
    amount_paid_or_credited: amountPaidCredited,
    tds_deducted: tdsDeducted,
    tds_deposited: tdsDeposited
  };
}

function pickNumeric(primary, fallback) {
  const a = normalizeAmount(primary);
  const b = normalizeAmount(fallback);
  if (Math.abs(a) > 0 && Math.abs(b) > 0) {
    const aAbs = Math.abs(a);
    const bAbs = Math.abs(b);
    if (aAbs <= 500 && bAbs >= 5000) return b;
    if (aAbs > 0 && bAbs / aAbs >= 25) return b;
    return a;
  }
  if (Math.abs(a) > 0) return a;
  return b;
}

export function normalizeFY(value) {
  const v = String(value || '').trim();
  const match = v.match(/^(\d{4})-(\d{2,4})$/);
  if (!match) return v;
  const start = match[1];
  const end = match[2].length === 2 ? `${start.slice(0, 2)}${match[2]}` : match[2];
  return `${start}-${end}`;
}

export function normalizeAY(value) {
  return normalizeFY(value);
}

export function normalizeInvoiceNo(value) {
  return sanitizeAlnum(value);
}

export function normalizeVoucherNo(value) {
  return sanitizeAlnum(value);
}

export function normalizeNarration(value) {
  return normalizeSpaces(value).toUpperCase();
}

export function normalize26ASForMatch(row, config, fallbackYearMeta = {}) {
  const rawFallback = parseRaw26ASTransactionRow(row.raw_row);
  const preferredName = String(row.deductor_name || row.collector_name || row.deductorName || '').trim();
  return {
    id: row.id,
    sourceType: '26AS',
    clientId: String(row.clientId || row.client_id || ''),
    clientYearId: String(row.clientYearId || row.client_year_id || ''),
    financialYear: normalizeFY(row.financial_year || row.financialYear || fallbackYearMeta.financialYear || ''),
    assessmentYear: normalizeAY(row.assessment_year || row.assessmentYear || fallbackYearMeta.assessmentYear || ''),
    pan: normalizePAN(row.pan),
    tan: normalizeTAN(row.tan),
    section: normalizeSection(row.section_code || row.section || rawFallback?.section_code || '', config.sectionMappingDictionary),
    name: normalizeName(preferredName || ''),
    grossAmount: pickNumeric(row.amount_paid_or_credited ?? row.amount_paid_or_debited ?? row.amount, rawFallback?.amount_paid_or_credited),
    tdsAmount: pickNumeric(row.tds_deducted ?? row.tax_collected ?? row.tax, rawFallback?.tds_deducted),
    depositedAmount: pickNumeric(row.tds_deposited ?? row.tcs_deposited ?? row.deposited, rawFallback?.tds_deposited),
    date: normalizeDate(row.transaction_date || row.date || rawFallback?.transaction_date || rawFallback?.booking_date),
    invoiceNo: normalizeInvoiceNo(row.invoice_no || ''),
    voucherNo: normalizeVoucherNo(row.voucher_no || ''),
    narration: normalizeNarration(row.narration || row.remarks || rawFallback?.remarks || ''),
    raw: row
  };
}

export function normalizeBooksForMatch(row, config, fallbackYearMeta = {}) {
  const payableTds = normalizeAmount(row.tds_payable_amount ?? row.tds_deducted ?? row.tdsAmount);
  const receivableTds = normalizeAmount(row.tds_receivable_amount ?? row.tds_deposited);
  return {
    id: row.id,
    sourceType: 'Books',
    clientId: String(row.clientId || row.client_id || ''),
    clientYearId: String(row.clientYearId || row.client_year_id || ''),
    financialYear: normalizeFY(row.financial_year || row.financialYear || fallbackYearMeta.financialYear || ''),
    assessmentYear: normalizeAY(row.assessment_year || row.assessmentYear || fallbackYearMeta.assessmentYear || ''),
    pan: normalizePAN(row.party_pan || row.pan),
    tan: normalizeTAN(row.party_tan || row.tan),
    section: normalizeSection(row.section || row.section_code || row.classification || '', config.sectionMappingDictionary),
    name: normalizeName(row.party_name || row.deductorName || row.deductor_name || ''),
    grossAmount: normalizeAmount(row.total_invoice_amount ?? row.amount_paid_or_credited ?? row.amount),
    tdsAmount: Math.abs(payableTds) > 0 ? payableTds : receivableTds,
    depositedAmount: receivableTds,
    date: normalizeDate(row.accounting_date || row.invoice_date || row.date),
    invoiceNo: normalizeInvoiceNo(row.invoice_no || ''),
    voucherNo: normalizeVoucherNo(row.voucher_no || ''),
    narration: normalizeNarration(row.narration || ''),
    raw: row
  };
}

function dateDiffDays(a, b) {
  if (!a || !b) return null;
  const d1 = new Date(a);
  const d2 = new Date(b);
  if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime())) return null;
  return Math.abs(Math.round((d1.getTime() - d2.getTime()) / (1000 * 60 * 60 * 24)));
}

function gradedScoreByDelta(delta, tolerance, weight) {
  if (delta === null || delta === undefined) return 0;
  if (delta === 0) return weight;
  if (delta <= tolerance) {
    const ratio = Math.max(0, 1 - (delta / Math.max(tolerance, 1)));
    return Number((weight * ratio).toFixed(4));
  }
  if (delta <= tolerance * 2) {
    const ratio = Math.max(0, 1 - ((delta - tolerance) / Math.max(tolerance, 1)));
    return Number((weight * 0.35 * ratio).toFixed(4));
  }
  return 0;
}

function narrationHintScore(aNarration, bNarration, weight) {
  if (!aNarration || !bNarration) return 0;
  const aTokens = aNarration.split(' ').filter(Boolean);
  const bTokens = bNarration.split(' ').filter(Boolean);
  const score = jaccard(aTokens, bTokens);
  return Number((weight * score).toFixed(4));
}

function invoiceVoucherHintScore(a, b, weight) {
  if (!weight) return 0;
  let score = 0;
  if (a.invoiceNo && b.invoiceNo && a.invoiceNo === b.invoiceNo) score += weight * 0.7;
  if (a.voucherNo && b.voucherNo && a.voucherNo === b.voucherNo) score += weight * 0.7;
  if (a.invoiceNo && b.voucherNo && a.invoiceNo === b.voucherNo) score += weight * 0.3;
  if (a.voucherNo && b.invoiceNo && a.voucherNo === b.invoiceNo) score += weight * 0.3;
  return Math.min(weight, Number(score.toFixed(4)));
}

function reasonCodesFromBreakdown(breakdown, config) {
  const weights = config?.fieldWeights || RULE_PRESETS.Balanced.fieldWeights;
  const reasons = [];
  if (breakdown.panScore === 0 && (breakdown.panA || breakdown.panB)) reasons.push('PAN_MISMATCH');
  if (breakdown.tanScore === 0 && (breakdown.tanA || breakdown.tanB)) reasons.push('TAN_MISMATCH');
  if (breakdown.sectionScore === 0 && (breakdown.sectionA || breakdown.sectionB)) reasons.push('SECTION_MISMATCH');
  if (breakdown.nameScore < weights.name * 0.35) reasons.push('NAME_LOW_SIMILARITY');
  if (breakdown.amountDelta > (config?.amountTolerance || RULE_PRESETS.Balanced.amountTolerance)) reasons.push('AMOUNT_GAP');
  if (breakdown.tdsDelta > (config?.tdsTolerance || RULE_PRESETS.Balanced.tdsTolerance)) reasons.push('TDS_GAP');
  if (breakdown.dateDeltaDays !== null && breakdown.dateDeltaDays > (config?.dateToleranceDays || RULE_PRESETS.Balanced.dateToleranceDays)) reasons.push('DATE_GAP');
  if (breakdown.invoiceVoucherScore > 0) reasons.push('INVOICE_VOUCHER_HINT');
  if (breakdown.narrationScore > 0) reasons.push('NARRATION_HINT');
  if (!reasons.length) reasons.push('FIELD_ALIGNMENT');
  return reasons;
}

function coerceConfig(configOrTolerance, dateRangeDays) {
  if (typeof configOrTolerance === 'number') {
    return createRuleConfig({
      amountTolerance: configOrTolerance,
      tdsTolerance: configOrTolerance,
      dateToleranceDays: typeof dateRangeDays === 'number' ? dateRangeDays : RULE_PRESETS.Balanced.dateToleranceDays
    });
  }
  return createRuleConfig(configOrTolerance || {});
}

function ensureScoringShape(record) {
  return {
    ...record,
    pan: record.pan || '',
    tan: record.tan || '',
    section: record.section || record.section_code || '',
    name: record.name || record.deductorName || record.deductor_name || record.party_name || '',
    grossAmount: Number(record.grossAmount ?? record.amountPaidCredited ?? record.amount_paid_or_credited ?? record.total_invoice_amount ?? record.amount ?? 0),
    tdsAmount: Number(record.tdsAmount ?? record.tdsDeducted ?? record.tds_deducted ?? record.tds_payable_amount ?? record.tax_collected ?? record.tax ?? 0),
    date: record.date || record.transactionDate || record.transaction_date || record.accounting_date || record.invoice_date || '',
    narration: record.narration || record.remarks || '',
    invoiceNo: record.invoiceNo || record.invoice_no || '',
    voucherNo: record.voucherNo || record.voucher_no || ''
  };
}

export function scoreMatch(a, b, configOrTolerance = createRuleConfig(), dateRangeDays) {
  const legacyMode = typeof configOrTolerance === 'number';
  const config = coerceConfig(configOrTolerance, dateRangeDays);
  const left = ensureScoringShape(a || {});
  const right = ensureScoringShape(b || {});
  const weights = config.fieldWeights || RULE_PRESETS.Balanced.fieldWeights;
  const panMatch = !!(left.pan && right.pan && left.pan === right.pan);
  const tanMatch = !!(left.tan && right.tan && left.tan === right.tan);
  const sectionMatch = !!(left.section && right.section && left.section === right.section);
  const nameTokenScore = jaccard(tokenizeName(left.name), tokenizeName(right.name));
  const nameEditScore = textSimilarity(left.name, right.name);
  const nameSimilarity = Math.max(nameTokenScore, nameEditScore);
  const amountDelta = Math.abs((left.grossAmount || 0) - (right.grossAmount || 0));
  const tdsDelta = Math.abs((left.tdsAmount || 0) - (right.tdsAmount || 0));
  const dateDeltaDays = dateDiffDays(left.date, right.date);

  const panScore = panMatch ? weights.pan : 0;
  const tanScore = tanMatch ? weights.tan : 0;
  const sectionScore = sectionMatch ? weights.section : 0;
  const nameScore = Number((weights.name * (nameSimilarity >= config.fuzzyNameThreshold ? nameSimilarity : nameSimilarity * 0.5)).toFixed(4));
  const amountScore = gradedScoreByDelta(amountDelta, config.amountTolerance, weights.amount);
  const tdsScore = gradedScoreByDelta(tdsDelta, config.tdsTolerance, weights.tds);
  const dateScore = dateDeltaDays === null ? 0 : gradedScoreByDelta(dateDeltaDays, config.dateToleranceDays, weights.date);
  const invoiceVoucherScore = config.enableInvoiceVoucherHints ? invoiceVoucherHintScore(left, right, weights.invoiceVoucher || 0) : 0;
  const narrationScore = narrationHintScore(left.narration, right.narration, weights.narration || 0);

  let mandatoryPenalty = 0;
  if (config.mandatoryPAN && !panMatch) mandatoryPenalty += 25;
  if (config.mandatoryTAN && !tanMatch) mandatoryPenalty += 28;
  if (config.mandatorySection && !sectionMatch) mandatoryPenalty += 12;

  const maxWeight = Object.values(weights).reduce((acc, value) => acc + Number(value || 0), 0);
  const rawScore = panScore + tanScore + sectionScore + nameScore + amountScore + tdsScore + dateScore + invoiceVoucherScore + narrationScore;
  const finalScore = Math.max(0, Number((rawScore - mandatoryPenalty).toFixed(4)));
  const confidence = Math.max(0, Math.min(100, Number(((finalScore / Math.max(maxWeight, 1)) * 100).toFixed(2))));

  const breakdown = {
    panScore,
    tanScore,
    sectionScore,
    nameScore,
    amountDelta: Number(amountDelta.toFixed(2)),
    amountScore,
    tdsDelta: Number(tdsDelta.toFixed(2)),
    tdsScore,
    dateDeltaDays,
    dateScore,
    invoiceVoucherScore,
    narrationScore,
    finalScore,
    confidence,
    panA: left.pan,
    panB: right.pan,
    tanA: left.tan,
    tanB: right.tan,
    sectionA: left.section,
    sectionB: right.section
  };

  const reasonCodes = reasonCodesFromBreakdown(breakdown, config);
  const explanation = [
    `PAN ${panMatch ? 'matched' : 'mismatch'}`,
    `TAN ${tanMatch ? 'matched' : 'mismatch'}`,
    `Section ${sectionMatch ? 'matched' : 'mismatch'}`,
    `Name similarity ${(nameSimilarity * 100).toFixed(1)}%`,
    `Amount delta ${breakdown.amountDelta}`,
    `TDS delta ${breakdown.tdsDelta}`,
    `Date delta ${dateDeltaDays === null ? '-' : `${dateDeltaDays} day(s)`}`
  ].join(' | ');

  const detailed = {
    finalScore,
    confidence,
    breakdown,
    reasonCodes,
    explanation,
    rawScore
  };
  if (legacyMode) return confidence;
  return detailed;
}

function tieKey(candidate) {
  return {
    tanExact: candidate.breakdown.tanScore > 0 ? 1 : 0,
    panExact: candidate.breakdown.panScore > 0 ? 1 : 0,
    tdsExact: candidate.breakdown.tdsDelta === 0 ? 1 : 0,
    amountExact: candidate.breakdown.amountDelta === 0 ? 1 : 0,
    amountNear: candidate.breakdown.amountDelta <= 1 ? 1 : 0,
    dateNear: candidate.breakdown.dateDeltaDays === null ? 0 : -candidate.breakdown.dateDeltaDays,
    nameScore: candidate.breakdown.nameScore,
    hintScore: candidate.breakdown.invoiceVoucherScore + candidate.breakdown.narrationScore,
    ambiguity: -candidate.ambiguity
  };
}

export function compareCandidates(a, b) {
  const ka = tieKey(a);
  const kb = tieKey(b);
  const checks = [
    ['tanExact', 'Exact TAN match'],
    ['panExact', 'Exact PAN match'],
    ['tdsExact', 'Exact TDS amount match'],
    ['amountExact', 'Exact gross amount match'],
    ['amountNear', 'Near gross amount match'],
    ['dateNear', 'Closest date match'],
    ['nameScore', 'Better name similarity'],
    ['hintScore', 'Invoice/voucher/narration hint'],
    ['ambiguity', 'Lowest unmatched ambiguity']
  ];
  for (const [key] of checks) {
    if (ka[key] !== kb[key]) return ka[key] > kb[key] ? -1 : 1;
  }
  return 0;
}

export function classifyStatus(scoreResult, a, b, config = createRuleConfig()) {
  const score = scoreResult?.confidence ?? Number(scoreResult || 0);
  if (!b) return 'Missing Books';
  if (!a) return 'Missing 26AS';
  const amountDelta = Math.abs((a.grossAmount || 0) - (b.grossAmount || 0));
  const tdsDelta = Math.abs((a.tdsAmount || 0) - (b.tdsAmount || 0));
  const tanMismatch = Boolean((a.tan || b.tan) && a.tan !== b.tan);
  const panMismatch = Boolean((a.pan || b.pan) && a.pan !== b.pan);
  const sectionMismatch = Boolean(a.section && b.section && a.section !== b.section);
  if (tanMismatch) return 'TAN Gap';
  if (panMismatch) return 'PAN Gap';
  if (sectionMismatch) return 'Section Gap';
  if (amountDelta > config.amountTolerance) return 'Amount Gap';
  if (tdsDelta > config.tdsTolerance) return 'TDS Gap';
  if (score >= config.matchThreshold) return 'Matched';
  if (score >= config.partialThreshold) return 'Partial';
  return 'Needs Review';
}

export function riskFromStatus(status, absGap) {
  if (status === 'Matched') return 'Low';
  if (status === 'Partial') return absGap > 50000 ? 'High' : 'Medium';
  if (status === 'Missing Books' || status === 'Missing 26AS') return absGap > 50000 ? 'Critical' : 'High';
  if (status === 'TDS Gap' || status === 'Amount Gap') return absGap > 100000 ? 'Critical' : absGap > 25000 ? 'High' : 'Medium';
  return 'Medium';
}

export function blockCandidates(record26, booksRows, config = createRuleConfig()) {
  const tan = record26.tan;
  const pan = record26.pan;
  const section = record26.section;
  const amountTolerance = Math.max(config.amountTolerance || 0, 1);
  const dateTolerance = Math.max(config.dateToleranceDays || 0, 1);

  let candidates = [];
  if (tan) candidates = booksRows.filter((b) => b.tan && b.tan === tan);
  if (!candidates.length && section) candidates = booksRows.filter((b) => b.section && b.section === section);
  if (!candidates.length && pan) candidates = booksRows.filter((b) => b.pan && b.pan === pan);
  if (!candidates.length) candidates = booksRows;

  candidates = candidates.filter((b) => {
    const amountDelta = Math.abs((record26.grossAmount || 0) - (b.grossAmount || 0));
    if (amountDelta > amountTolerance * 10) return false;
    const dd = dateDiffDays(record26.date, b.date);
    if (dd !== null && dd > dateTolerance * 4) return false;
    return true;
  });

  return candidates.slice(0, 200);
}

function classifyGroupedType(aSize, bSize) {
  if (aSize === 1 && bSize === 1) return 'One-to-One';
  if (aSize === 1 && bSize > 1) return 'One-to-Many';
  if (aSize > 1 && bSize === 1) return 'Many-to-One';
  return 'Grouped';
}

export function buildMatchExplanation(matchType, scoreResult, tieBreakReason = '') {
  const bits = [
    `${matchType} match`,
    `confidence ${scoreResult.confidence.toFixed(2)}%`,
    scoreResult.explanation
  ];
  if (tieBreakReason) bits.push(`Tie-break: ${tieBreakReason}`);
  return bits.join(' | ');
}

export function scoreGroupedRecords(group26, groupBooks, config = createRuleConfig()) {
  const sum26Gross = group26.reduce((sum, row) => sum + (row.grossAmount || 0), 0);
  const sumBooksGross = groupBooks.reduce((sum, row) => sum + (row.grossAmount || 0), 0);
  const sum26Tds = group26.reduce((sum, row) => sum + (row.tdsAmount || 0), 0);
  const sumBooksTds = groupBooks.reduce((sum, row) => sum + (row.tdsAmount || 0), 0);
  const repr26 = { ...group26[0], grossAmount: sum26Gross, tdsAmount: sum26Tds };
  const reprBooks = { ...groupBooks[0], grossAmount: sumBooksGross, tdsAmount: sumBooksTds };
  const score = scoreMatch(repr26, reprBooks, config);
  return { score, sum26Gross, sumBooksGross, sum26Tds, sumBooksTds };
}

export function buildGapRecord({ runId, status, riskLevel, description, aRows, bRows, scoreResult, suggestedAction = '' }) {
  const a = aRows[0] || null;
  const b = bRows[0] || null;
  const prefer26ASSection = String(status || '').toLowerCase().includes('missing books');
  const financialImpact = Math.abs((aRows.reduce((sum, row) => sum + (row.grossAmount || 0), 0)) - (bRows.reduce((sum, row) => sum + (row.grossAmount || 0), 0)));
  const tdsImpact = Math.abs((aRows.reduce((sum, row) => sum + (row.tdsAmount || 0), 0)) - (bRows.reduce((sum, row) => sum + (row.tdsAmount || 0), 0)));
  const today = new Date();
  const oldestDate = [a?.date, b?.date].filter(Boolean).map((x) => new Date(x)).filter((x) => !Number.isNaN(x.getTime())).sort((x, y) => x.getTime() - y.getTime())[0];
  const agingDays = oldestDate ? Math.max(0, Math.round((today.getTime() - oldestDate.getTime()) / (1000 * 60 * 60 * 24))) : 0;
  const rootCause = status.includes('Missing') ? 'Missing counterpart record' :
    status.includes('TAN') ? 'TAN mismatch' :
      status.includes('PAN') ? 'PAN mismatch' :
        status.includes('Section') ? 'Section mismatch' :
          status.includes('Amount') ? 'Gross amount mismatch' :
            status.includes('TDS') ? 'TDS mismatch' :
              status.includes('Date') ? 'Date mismatch' : 'Low confidence';
  const priority = riskLevel === 'Critical' ? 'P0' : riskLevel === 'High' ? 'P1' : riskLevel === 'Medium' ? 'P2' : 'P3';
  return {
    runId,
    gapType: status,
    type: status,
    rootCause,
    status: 'Open',
    workflowStatus: 'Open',
    riskLevel,
    priority,
    financialImpact: Number(financialImpact.toFixed(2)),
    tdsImpact: Number(tdsImpact.toFixed(2)),
    agingDays,
    deductorGroup: a?.name || b?.name || '-',
    sectionGroup: prefer26ASSection ? (a?.section || b?.section || '-') : (b?.section || a?.section || '-'),
    repeatedIssue: false,
    suggestedAction: suggestedAction || 'Review and resolve in Reconciliation Center',
    linked26ASRows: aRows.map((row) => row.id),
    linkedBooksRows: bRows.map((row) => row.id),
    reviewed: false,
    ignored: false,
    reviewedBy: null,
    reviewedAt: null,
    assignedTo: null,
    reviewerComments: [],
    ignoreReason: null,
    resolutionReason: null,
    manualOverride: false,
    manualMatchReferences: [],
    scoreBreakdown: scoreResult?.breakdown || null,
    confidence: scoreResult?.confidence ?? 0,
    matchReasonCodes: scoreResult?.reasonCodes || [],
    description
  };
}

export function summarizeRun({ matches, mismatches, total26, totalBooks }) {
  const matchedCount = matches.filter((m) => m.status === 'Matched').length;
  const partialCount = matches.filter((m) => m.status === 'Partial').length;
  const needsReviewCount = matches.filter((m) => m.status === 'Needs Review').length;
  const missingBooksCount = mismatches.filter((x) => x.gapType === 'Missing Books' || x.type === 'Missing Books').length;
  const missing26ASCount = mismatches.filter((x) => x.gapType === 'Missing 26AS' || x.type === 'Missing 26AS').length;
  const duplicateCount = mismatches.filter((x) => x.gapType === 'Duplicate Entry' || x.type === 'Duplicate Entry').length;
  const groupedMatchCount = matches.filter((m) => m.matchType && m.matchType !== 'One-to-One').length;
  const totalMismatchValue = mismatches.reduce((sum, gap) => sum + Number(gap.financialImpact || 0), 0);
  const matchPercentage = total26 > 0 ? Number((((matchedCount + partialCount) / total26) * 100).toFixed(2)) : 0;
  return {
    total26Rows: total26,
    totalBooksRows: totalBooks,
    matchedCount,
    partialCount,
    needsReviewCount,
    missingBooksCount,
    missing26ASCount,
    duplicateCount,
    groupedMatchCount,
    totalMismatchValue: Number(totalMismatchValue.toFixed(2)),
    matchPercentage
  };
}
