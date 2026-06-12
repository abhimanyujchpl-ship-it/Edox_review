const toAmount = (value) => {
  const parsed = Number.parseFloat(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

const firstNonBlank = (...values) => values.find((value) => {
  if (value === null || value === undefined) return false;
  return String(value).trim() !== '';
});

const parseRawData = (row) => {
  const raw = row?.raw_data;
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
};

const normalizeText = (value) =>
  String(value || '').trim().toUpperCase().replace(/\s+/g, ' ');

const normalizeToken = (value) =>
  normalizeText(value).replace(/[^A-Z0-9]/g, '');

const normalizeDate = (value) => {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }

  const text = String(value).trim();
  if (!text) return '';

  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  const dmy = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }

  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return text;
};

const normalizeInvoiceType = (value) => normalizeText(value).replace(/[^A-Z0-9-]/g, '');

const canonicalGstr1Type = (value) => {
  const type = normalizeInvoiceType(value);
  if (type.startsWith('B2BA')) return 'B2B';
  if (type.startsWith('B2CLA')) return 'B2CL';
  if (type.startsWith('B2CSA')) return 'B2CS';
  if (type.startsWith('CDNRA')) return type.includes('-D') ? 'CDNR-D' : 'CDNR-C';
  if (type.startsWith('CDNURA')) return type.includes('-D') ? 'CDNUR-D' : 'CDNUR-C';
  if (type === 'EXPA' || type === 'EXP-A') return 'EXP';
  return type || 'UNKNOWN';
};

const isAmendmentType = (value) => {
  const type = normalizeInvoiceType(value);
  return (
    type.startsWith('B2BA') ||
    type.startsWith('B2CLA') ||
    type.startsWith('B2CSA') ||
    type.startsWith('CDNRA') ||
    type.startsWith('CDNURA') ||
    type === 'EXPA' ||
    type === 'EXP-A'
  );
};

const getOriginalNumber = (row, raw) => firstNonBlank(
  row.original_invoice_number,
  raw.original_invoice_number,
  raw.originalInvoiceNumber,
  raw.oinum,
  raw.oidocnum,
  raw.ont_num,
  raw.ontnum,
  raw.orginum,
  raw.org_inum,
  raw.old_invoice_number,
  raw.oldInvoiceNumber
);

const getOriginalDate = (row, raw) => firstNonBlank(
  row.original_invoice_date,
  raw.original_invoice_date,
  raw.originalInvoiceDate,
  raw.oidt,
  raw.ont_dt,
  raw.ontdt,
  raw.orgidt,
  raw.org_idt,
  raw.old_invoice_date,
  raw.oldInvoiceDate
);

const periodToDate = (returnPeriod) => {
  const text = String(returnPeriod || '').trim();
  const match = text.match(/^(\d{2})(\d{4})$/);
  if (!match) return null;
  return new Date(Number(match[2]), Number(match[1]) - 1, 1);
};

const rowSortTime = (row) => {
  const candidates = [
    row.return_period ? periodToDate(row.return_period) : null,
    row.invoice_date ? new Date(row.invoice_date) : null,
    row.created_at ? new Date(row.created_at) : null,
  ].filter((date) => date && !Number.isNaN(date.getTime()));
  return candidates.length ? Math.max(...candidates.map((date) => date.getTime())) : 0;
};

const identityKey = (row, { original = false } = {}) => {
  const raw = parseRawData(row);
  const type = canonicalGstr1Type(row.invoice_type);
  const invoiceNumber = original ? getOriginalNumber(row, raw) : row.invoice_number;
  const invoiceDate = original ? getOriginalDate(row, raw) : row.invoice_date;
  const receiver = firstNonBlank(row.receiver_gstin, row.party_gstin, raw.ctin, raw.receiver_gstin);
  const aggregateKey = !invoiceNumber
    ? [
        normalizeToken(row.place_of_supply || raw.pos),
        normalizeToken(row.rate || raw.rt),
        normalizeToken(row.hsn_code || raw.hsn_sc),
      ].join(':')
    : '';

  return [
    row.client_id || '',
    row.financial_year_id || '',
    row.gstin_id || '',
    normalizeToken(receiver),
    type,
    normalizeToken(invoiceNumber) || aggregateKey,
    normalizeDate(invoiceDate),
  ].join('|');
};

const decorateAmendment = (row, groupRows) => {
  const raw = parseRawData(row);
  const supersededIds = groupRows
    .filter((candidate) => candidate !== row && candidate.id !== undefined && candidate.id !== null)
    .map((candidate) => candidate.id);

  return {
    ...row,
    effective_invoice_type: canonicalGstr1Type(row.invoice_type),
    original_invoice_number: getOriginalNumber(row, raw) || null,
    original_invoice_date: normalizeDate(getOriginalDate(row, raw)) || null,
    superseded_gstr1_ids: supersededIds,
    supersedes_gstr1_id: supersededIds[0] || null,
    is_amendment_effective: true,
  };
};

const buildEffectiveGstr1Rows = (rows = []) => {
  const groups = new Map();
  const passthrough = [];

  rows.forEach((row, index) => {
    const amendment = isAmendmentType(row.invoice_type);
    const key = amendment ? identityKey(row, { original: true }) : identityKey(row);
    if (!key || key.includes('||UNKNOWN||')) {
      passthrough.push({ ...row, _input_order: index });
      return;
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...row, _input_order: index });
  });

  const effectiveRows = [...passthrough];

  groups.forEach((groupRows) => {
    const amendments = groupRows.filter((row) => isAmendmentType(row.invoice_type));
    if (amendments.length === 0) {
      effectiveRows.push(...groupRows);
      return;
    }

    const sortedAmendments = [...amendments].sort((a, b) => {
      const byTime = rowSortTime(a) - rowSortTime(b);
      if (byTime !== 0) return byTime;
      return (Number(a.id || 0) - Number(b.id || 0)) || (a._input_order - b._input_order);
    });
    effectiveRows.push(decorateAmendment(sortedAmendments[sortedAmendments.length - 1], groupRows));
  });

  return effectiveRows
    .map(({ _input_order, ...row }) => row)
    .sort((a, b) => rowSortTime(b) - rowSortTime(a) || Number(b.id || 0) - Number(a.id || 0));
};

const rowFilterDate = (row) => {
  const date = row.invoice_date ? new Date(row.invoice_date) : periodToDate(row.return_period);
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

const filterEffectiveGstr1Rows = (rows = [], { returnPeriod, startDate, endDate } = {}) => {
  const start = startDate ? new Date(startDate) : null;
  const end = endDate ? new Date(endDate) : null;
  if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

  return rows.filter((row) => {
    if (returnPeriod && String(row.return_period || '') !== String(returnPeriod)) return false;
    const date = rowFilterDate(row);
    if (start && !Number.isNaN(start.getTime()) && date && date < start) return false;
    if (end && !Number.isNaN(end.getTime()) && date && date > end) return false;
    return true;
  });
};

const summarizeGstr1Rows = (rows = []) => {
  const summary = {
    totalInvoices: rows.length,
    totalTaxableValue: 0,
    totalIgst: 0,
    totalCgst: 0,
    totalSgst: 0,
    totalCess: 0,
    totalInvoiceValue: 0,
    totalTaxable: 0,
    totalTax: 0,
    byInvoiceType: {},
  };

  rows.forEach((row) => {
    const type = row.invoice_type || 'Unknown';
    if (!summary.byInvoiceType[type]) {
      summary.byInvoiceType[type] = {
        count: 0,
        taxable: 0,
        igst: 0,
        cgst: 0,
        sgst: 0,
        cess: 0,
        invoiceValue: 0,
      };
    }

    const bucket = summary.byInvoiceType[type];
    bucket.count += 1;
    bucket.taxable += toAmount(row.taxable_value);
    bucket.igst += toAmount(row.igst);
    bucket.cgst += toAmount(row.cgst);
    bucket.sgst += toAmount(row.sgst);
    bucket.cess += toAmount(row.cess);
    bucket.invoiceValue += toAmount(row.invoice_value);
  });

  Object.values(summary.byInvoiceType).forEach((bucket) => {
    summary.totalTaxableValue += bucket.taxable;
    summary.totalIgst += bucket.igst;
    summary.totalCgst += bucket.cgst;
    summary.totalSgst += bucket.sgst;
    summary.totalCess += bucket.cess;
    summary.totalInvoiceValue += bucket.invoiceValue;
  });

  summary.totalTaxable = summary.totalTaxableValue;
  summary.totalTax = summary.totalIgst + summary.totalCgst + summary.totalSgst + summary.totalCess;
  return summary;
};

module.exports = {
  buildEffectiveGstr1Rows,
  filterEffectiveGstr1Rows,
  summarizeGstr1Rows,
  canonicalGstr1Type,
  isAmendmentType,
};
