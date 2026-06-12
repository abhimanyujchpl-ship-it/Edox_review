const AMENDMENT_TYPE_MAP = new Map([
  ['B2BA', 'B2B'],
  ['B2CLA', 'B2CL'],
  ['B2CSA', 'B2CS'],
  ['CDNRA', 'CDNR'],
  ['CDNRA-C', 'CDNR-C'],
  ['CDNRA-D', 'CDNR-D'],
  ['CDNURA', 'CDNUR'],
  ['CDNURA-C', 'CDNUR-C'],
  ['CDNURA-D', 'CDNUR-D'],
  ['EXPA', 'EXP'],
  ['EXP-A', 'EXP'],
]);

const ORIGINAL_NUMBER_KEYS = [
  'oinum',
  'o_inum',
  'orginum',
  'original_invoice_number',
  'originalInvoiceNumber',
  'ont_num',
  'ontnum',
  'ontNum',
  'odoc_num',
];

const ORIGINAL_DATE_KEYS = [
  'oidt',
  'o_idt',
  'orgidt',
  'original_invoice_date',
  'originalInvoiceDate',
  'ont_dt',
  'ontdt',
  'ontDt',
  'odoc_dt',
];

const toStringValue = (value) => (value === null || value === undefined ? '' : String(value).trim());

const normalizeToken = (value) => toStringValue(value).toUpperCase();

const normalizeInvoiceType = (value) => normalizeToken(value).replace(/\s+/g, '');

const baseInvoiceType = (value) => {
  const normalized = normalizeInvoiceType(value);
  return AMENDMENT_TYPE_MAP.get(normalized) || normalized;
};

const isAmendmentRow = (row) => {
  const type = normalizeInvoiceType(row?.invoice_type);
  if (AMENDMENT_TYPE_MAP.has(type)) return true;
  if (type.includes('AMEND')) return true;

  const raw = getRawData(row);
  return Boolean(pickFirst(raw, ORIGINAL_NUMBER_KEYS) || pickFirst(raw, ORIGINAL_DATE_KEYS));
};

const toNumber = (value) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

function getRawData(row) {
  if (!row || !row.raw_data) return {};
  if (typeof row.raw_data === 'object') return row.raw_data;
  if (typeof row.raw_data !== 'string') return {};
  try {
    return JSON.parse(row.raw_data);
  } catch {
    return {};
  }
}

function pickFirst(source, keys) {
  if (!source || typeof source !== 'object') return '';
  for (const key of keys) {
    const value = source[key];
    if (value !== null && value !== undefined && String(value).trim() !== '') {
      return value;
    }
  }
  return '';
}

function normalizeDateValue(value) {
  const raw = toStringValue(value);
  if (!raw) return '';

  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }

  const dmy = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  }

  const date = new Date(raw);
  if (!Number.isNaN(date.getTime())) {
    return date.toISOString().slice(0, 10);
  }

  return raw;
}

function periodToDateValue(returnPeriod) {
  const raw = toStringValue(returnPeriod);
  if (!/^\d{6}$/.test(raw)) return '';
  return `${raw.slice(2)}-${raw.slice(0, 2)}-01`;
}

function comparableDateValue(row) {
  return normalizeDateValue(row?.invoice_date) || periodToDateValue(row?.return_period) || '';
}

function getOriginalInvoiceNumber(row) {
  const raw = getRawData(row);
  return toStringValue(pickFirst(raw, ORIGINAL_NUMBER_KEYS));
}

function getOriginalInvoiceDate(row) {
  const raw = getRawData(row);
  return normalizeDateValue(pickFirst(raw, ORIGINAL_DATE_KEYS));
}

function buildNaturalKey(row, amendmentTarget = false) {
  const originalNumber = amendmentTarget ? getOriginalInvoiceNumber(row) : '';
  const originalDate = amendmentTarget ? getOriginalInvoiceDate(row) : '';
  const invoiceNumber = originalNumber || toStringValue(row?.invoice_number);
  const invoiceDate = originalDate || normalizeDateValue(row?.invoice_date);

  if (!invoiceNumber && !invoiceDate) {
    return `row:${row?.id || row?.fingerprint || JSON.stringify(row || {})}`;
  }

  return [
    row?.client_id || '',
    row?.financial_year_id || '',
    baseInvoiceType(row?.invoice_type),
    normalizeToken(row?.receiver_gstin || row?.party_gstin || ''),
    normalizeToken(invoiceNumber),
    invoiceDate,
  ].join('|');
}

function withVersion(row, versionType) {
  return {
    ...row,
    version_type: versionType,
  };
}

function sortByVersionDate(a, b) {
  const dateCompare = comparableDateValue(a).localeCompare(comparableDateValue(b));
  if (dateCompare !== 0) return dateCompare;
  return toNumber(a?.id) - toNumber(b?.id);
}

function buildEffectiveGstr1Rows(rows = []) {
  const groups = new Map();

  rows.forEach((row, index) => {
    const amendment = isAmendmentRow(row);
    const key = buildNaturalKey(row, amendment);
    if (!groups.has(key)) {
      groups.set(key, { index, originals: [], amendments: [] });
    }

    const group = groups.get(key);
    group.index = Math.min(group.index, index);
    if (amendment) {
      group.amendments.push(withVersion(row, 'amendment'));
    } else {
      group.originals.push(withVersion(row, 'original'));
    }
  });

  return [...groups.values()]
    .sort((a, b) => a.index - b.index)
    .flatMap((group) => {
      if (group.amendments.length === 0) {
        return group.originals.map((row) => ({ ...row }));
      }

      const originals = [...group.originals].sort(sortByVersionDate);
      const amendments = [...group.amendments].sort(sortByVersionDate);
      const original = originals[0] || null;
      const effective = amendments[amendments.length - 1];

      return [{
        ...effective,
        base_invoice_type: baseInvoiceType(effective.invoice_type),
        original_transaction: original ? { ...original } : null,
        amendment_history: amendments.map((row) => ({ ...row })),
        amendment_count: amendments.length,
        is_amended: true,
      }];
    });
}

function isWithinDateRange(row, startDate, endDate) {
  const rowDate = comparableDateValue(row);
  if (!rowDate) return true;
  if (startDate && rowDate < normalizeDateValue(startDate)) return false;
  if (endDate && rowDate > normalizeDateValue(endDate)) return false;
  return true;
}

function filterEffectiveGstr1Rows(rows = [], { returnPeriod, startDate, endDate } = {}) {
  return rows.filter((row) => {
    if (returnPeriod && row.return_period !== returnPeriod) return false;
    return isWithinDateRange(row, startDate, endDate);
  });
}

function emptySummary() {
  return {
    count: 0,
    totalInvoices: 0,
    taxable_value: 0,
    totalTaxableValue: 0,
    igst: 0,
    cgst: 0,
    sgst: 0,
    cess: 0,
    totalIgst: 0,
    totalCgst: 0,
    totalSgst: 0,
    totalCess: 0,
    totalTax: 0,
    invoice_value: 0,
    totalInvoiceValue: 0,
    byType: {},
  };
}

function summarizeGstr1Rows(rows = []) {
  return rows.reduce((summary, row) => {
    const taxable = toNumber(row.taxable_value);
    const igst = toNumber(row.igst);
    const cgst = toNumber(row.cgst);
    const sgst = toNumber(row.sgst);
    const cess = toNumber(row.cess);
    const invoiceValue = toNumber(row.invoice_value);
    const type = baseInvoiceType(row.invoice_type) || 'UNKNOWN';

    summary.count += 1;
    summary.totalInvoices += 1;
    summary.taxable_value += taxable;
    summary.totalTaxableValue += taxable;
    summary.igst += igst;
    summary.cgst += cgst;
    summary.sgst += sgst;
    summary.cess += cess;
    summary.totalIgst += igst;
    summary.totalCgst += cgst;
    summary.totalSgst += sgst;
    summary.totalCess += cess;
    summary.totalTax += igst + cgst + sgst + cess;
    summary.invoice_value += invoiceValue;
    summary.totalInvoiceValue += invoiceValue;

    if (!summary.byType[type]) {
      summary.byType[type] = {
        count: 0,
        taxable_value: 0,
        igst: 0,
        cgst: 0,
        sgst: 0,
        cess: 0,
        invoice_value: 0,
      };
    }

    summary.byType[type].count += 1;
    summary.byType[type].taxable_value += taxable;
    summary.byType[type].igst += igst;
    summary.byType[type].cgst += cgst;
    summary.byType[type].sgst += sgst;
    summary.byType[type].cess += cess;
    summary.byType[type].invoice_value += invoiceValue;

    return summary;
  }, emptySummary());
}

module.exports = {
  buildEffectiveGstr1Rows,
  filterEffectiveGstr1Rows,
  summarizeGstr1Rows,
};
