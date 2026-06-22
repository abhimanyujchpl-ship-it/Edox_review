const AMENDMENT_TYPES = new Set([
  'B2BA',
  'B2CLA',
  'B2CSA',
  'CDNRA',
  'CDNRA-C',
  'CDNRA-D',
  'CDNURA',
  'CDNURA-C',
  'CDNURA-D',
  'EXP-A',
  'EXPA',
]);

const ORIGINAL_NUMBER_KEYS = [
  'oinum',
  'ont_num',
  'old_inum',
  'old_nt_num',
  'orig_inum',
  'orig_nt_num',
  'original_invoice_number',
  'original_note_number',
  'odoc_num',
  'odocnum',
];

const ORIGINAL_DATE_KEYS = [
  'oidt',
  'ont_dt',
  'old_idt',
  'old_nt_dt',
  'orig_idt',
  'orig_nt_dt',
  'original_invoice_date',
  'original_note_date',
  'odoc_dt',
  'odocdt',
];

const CURRENT_NUMBER_KEYS = ['inum', 'nt_num', 'doc_num', 'invoice_number', 'note_number'];
const CURRENT_DATE_KEYS = ['idt', 'nt_dt', 'doc_dt', 'invoice_date', 'note_date'];

function parseRawData(rawData) {
  if (!rawData) return {};
  if (typeof rawData === 'object') return rawData;
  if (typeof rawData !== 'string') return {};
  try {
    const parsed = JSON.parse(rawData);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (error) {
    return {};
  }
}

function firstValue(source, keys) {
  for (const key of keys) {
    const value = source?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      return value;
    }
  }
  return '';
}

function normalizeType(type) {
  return String(type || '').toUpperCase().replace(/\s+/g, '').trim();
}

function normalizeGstin(gstin) {
  return String(gstin || '').toUpperCase().trim();
}

function normalizeDocNumber(value) {
  return String(value || '').toUpperCase().trim().replace(/[^A-Z0-9]/g, '');
}

function normalizeDate(value) {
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
    const [, day, month, year] = dmy;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return text;
}

function periodSortValue(period) {
  const match = String(period || '').match(/^(\d{2})(\d{4})$/);
  if (!match) return 0;
  return Number(`${match[2]}${match[1]}`);
}

function dateSortValue(value) {
  const normalized = normalizeDate(value);
  if (!normalized) return 0;
  const time = new Date(normalized).getTime();
  return Number.isNaN(time) ? 0 : time;
}

function recordSortTuple(row) {
  return [
    periodSortValue(row.return_period),
    dateSortValue(row.filing_date || row.invoice_date || row.created_at),
    dateSortValue(row.created_at),
    Number(row.id || 0),
  ];
}

function compareRecordVersion(a, b) {
  const av = recordSortTuple(a);
  const bv = recordSortTuple(b);
  for (let i = 0; i < av.length; i += 1) {
    if (av[i] !== bv[i]) return av[i] - bv[i];
  }
  return 0;
}

function getBaseInvoiceType(row) {
  const type = normalizeType(row.invoice_type);
  if (type === 'B2BA') return 'B2B';
  if (type === 'B2CLA') return 'B2CL';
  if (type === 'B2CSA') return 'B2CS';
  if (type === 'EXP-A' || type === 'EXPA') return 'EXP';
  if (type.startsWith('CDNRA')) {
    if (type.includes('-D')) return 'CDNR-D';
    if (type.includes('-C')) return 'CDNR-C';
    const noteType = normalizeType(row.note_type);
    return noteType.includes('DEBIT') ? 'CDNR-D' : 'CDNR-C';
  }
  if (type.startsWith('CDNURA')) {
    if (type.includes('-D')) return 'CDNUR-D';
    if (type.includes('-C')) return 'CDNUR-C';
    const noteType = normalizeType(row.note_type);
    return noteType.includes('DEBIT') ? 'CDNUR-D' : 'CDNUR-C';
  }
  return type;
}

function isAmendmentRow(row) {
  const type = normalizeType(row.invoice_type);
  if (AMENDMENT_TYPES.has(type)) return true;
  if (type.endsWith('A') && ['B2B', 'B2CL', 'B2CS', 'EXP'].some((prefix) => type.startsWith(prefix))) {
    return true;
  }
  const raw = parseRawData(row.raw_data);
  return Boolean(firstValue(raw, ORIGINAL_NUMBER_KEYS) || firstValue(raw, ORIGINAL_DATE_KEYS));
}

function getPartyKey(row) {
  return normalizeGstin(row.receiver_gstin || row.party_gstin || row.supplier_gstin);
}

function getOriginalReference(row) {
  const raw = parseRawData(row.raw_data);
  const number = firstValue(raw, ORIGINAL_NUMBER_KEYS) || row.original_invoice_number || row.invoice_number;
  const date = firstValue(raw, ORIGINAL_DATE_KEYS) || row.original_invoice_date || row.invoice_date;
  return {
    number: number || '',
    date: normalizeDate(date),
  };
}

function getCurrentReference(row) {
  const raw = parseRawData(row.raw_data);
  const number = row.invoice_number || firstValue(raw, CURRENT_NUMBER_KEYS);
  const date = row.invoice_date || firstValue(raw, CURRENT_DATE_KEYS);
  return {
    number: number || '',
    date: normalizeDate(date),
  };
}

function buildGroupKey(row, reference) {
  const number = normalizeDocNumber(reference.number);
  if (!number) return null;
  return [
    getBaseInvoiceType(row),
    getPartyKey(row),
    number,
    reference.date || '',
  ].join('|');
}

function compactTransaction(row, versionType = '') {
  if (!row) return null;
  return {
    id: row.id,
    version_type: versionType || undefined,
    invoice_type: row.invoice_type,
    note_type: row.note_type,
    return_period: row.return_period,
    invoice_number: row.invoice_number,
    invoice_date: row.invoice_date,
    original_invoice_number: row.original_invoice_number,
    original_invoice_date: row.original_invoice_date,
    receiver_gstin: row.receiver_gstin || row.party_gstin || '',
    receiver_name: row.receiver_name || '',
    place_of_supply: row.place_of_supply,
    taxable_value: row.taxable_value || 0,
    igst: row.igst || 0,
    cgst: row.cgst || 0,
    sgst: row.sgst || 0,
    cess: row.cess || 0,
    invoice_value: row.invoice_value || 0,
  };
}

function decorateAmendment(row, original, amendments) {
  const sortedAmendments = [...amendments].sort(compareRecordVersion);
  const latest = row || sortedAmendments[sortedAmendments.length - 1];
  const originalRef = getOriginalReference(latest);
  const originalSnapshot = compactTransaction(original, 'original');
  const history = [
    ...(originalSnapshot ? [originalSnapshot] : []),
    ...sortedAmendments.map((amendment, index) => ({
      ...compactTransaction(amendment, 'amendment'),
      amendment_sequence: index + 1,
      original_invoice_number: getOriginalReference(amendment).number || originalRef.number,
      original_invoice_date: getOriginalReference(amendment).date || originalRef.date,
    })),
  ];

  return {
    ...latest,
    is_amended: true,
    is_amendment_record: true,
    amendment_count: sortedAmendments.length,
    original_invoice_number: originalRef.number || original?.invoice_number || '',
    original_invoice_date: originalRef.date || normalizeDate(original?.invoice_date),
    original_transaction: originalSnapshot,
    amendment_history: history,
    superseded_gstr1_ids: [
      ...(original?.id ? [original.id] : []),
      ...sortedAmendments.map((amendment) => amendment.id).filter(Boolean),
    ],
  };
}

function markUnmatchedAmendment(row) {
  return decorateAmendment(row, null, [row]);
}

function buildEffectiveGstr1Rows(rows = []) {
  const groups = new Map();
  const passthrough = [];

  rows.forEach((row) => {
    if (!row) return;
    if (isAmendmentRow(row)) {
      const key = buildGroupKey(row, getOriginalReference(row));
      if (!key) {
        passthrough.push(markUnmatchedAmendment(row));
        return;
      }
      if (!groups.has(key)) groups.set(key, { originals: [], amendments: [] });
      groups.get(key).amendments.push(row);
      return;
    }

    const key = buildGroupKey(row, getCurrentReference(row));
    if (!key) {
      passthrough.push(row);
      return;
    }
    if (!groups.has(key)) groups.set(key, { originals: [], amendments: [] });
    groups.get(key).originals.push(row);
  });

  const effective = [...passthrough];
  groups.forEach((group) => {
    if (group.amendments.length === 0) {
      effective.push(...group.originals);
      return;
    }

    const original = [...group.originals].sort(compareRecordVersion)[0] || null;
    const latestAmendment = [...group.amendments].sort(compareRecordVersion).slice(-1)[0];
    effective.push(decorateAmendment(latestAmendment, original, group.amendments));
  });

  return effective.sort((a, b) => compareRecordVersion(b, a));
}

function hasDateInRange(row, startDate, endDate) {
  if (!startDate && !endDate) return true;
  const candidates = [
    row.invoice_date,
    row.original_invoice_date,
    row.original_transaction?.invoice_date,
  ].filter(Boolean);
  if (candidates.length === 0) return false;

  return candidates.some((candidate) => {
    const normalized = normalizeDate(candidate);
    if (!normalized) return false;
    if (startDate && normalized < normalizeDate(startDate)) return false;
    if (endDate && normalized > normalizeDate(endDate)) return false;
    return true;
  });
}

function matchesReturnPeriod(row, returnPeriod) {
  if (!returnPeriod) return true;
  if (row.return_period === returnPeriod) return true;
  if (row.original_transaction?.return_period === returnPeriod) return true;
  return Array.isArray(row.amendment_history) &&
    row.amendment_history.some((item) => item.return_period === returnPeriod);
}

function filterEffectiveGstr1Rows(rows = [], { returnPeriod, startDate, endDate } = {}) {
  return rows.filter((row) => (
    matchesReturnPeriod(row, returnPeriod) &&
    hasDateInRange(row, startDate, endDate)
  ));
}

function numberValue(value) {
  const parsed = parseFloat(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function noteSignal(row = {}) {
  return [
    row.note_type,
    row.document_type,
    row.invoice_type,
    row.vch_type,
    row.voucher_reference,
    row.invoice_number,
  ].map((value) => String(value || '').toLowerCase()).join(' ');
}

function hasDebitNoteSignal(row = {}) {
  return /\b(debit|dr[ ._-]?note|dn|dbn|cdnr-d|cdnur-d|cdnra-d|cdnura-d)\b/.test(noteSignal(row));
}

function hasCreditNoteSignal(row = {}) {
  if (hasDebitNoteSignal(row)) return false;
  return /\b(credit|cr[ ._-]?note|cn|crn|cdnr-c|cdnur-c|cdnra-c|cdnura-c)\b/.test(noteSignal(row))
    || numberValue(row.taxable_value) < 0
    || numberValue(row.invoice_value) < 0;
}

function signedAmount(row = {}, field) {
  const value = numberValue(row[field]);
  if (hasDebitNoteSignal(row)) return Math.abs(value);
  if (hasCreditNoteSignal(row)) return -Math.abs(value);
  return value;
}

function summarizeGstr1Rows(rows = []) {
  const summary = new Map();
  rows.forEach((row) => {
    const type = row.invoice_type || 'UNKNOWN';
    if (!summary.has(type)) {
      summary.set(type, {
        invoice_type: type,
        count: 0,
        total_taxable: 0,
        total_igst: 0,
        total_cgst: 0,
        total_sgst: 0,
        total_cess: 0,
      });
    }
    const bucket = summary.get(type);
    bucket.count += 1;
    bucket.total_taxable += signedAmount(row, 'taxable_value');
    bucket.total_igst += signedAmount(row, 'igst');
    bucket.total_cgst += signedAmount(row, 'cgst');
    bucket.total_sgst += signedAmount(row, 'sgst');
    bucket.total_cess += signedAmount(row, 'cess');
  });
  return Array.from(summary.values());
}

module.exports = {
  buildEffectiveGstr1Rows,
  filterEffectiveGstr1Rows,
  isAmendmentRow,
  normalizeDate,
  summarizeGstr1Rows,
};
