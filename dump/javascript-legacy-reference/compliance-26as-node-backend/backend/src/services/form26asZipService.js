import fs from 'fs/promises';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import sevenBin from '7zip-bin';
import { db, createEntity, pushAudit } from '../store/db.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MODULE_ROOT = path.resolve(__dirname, '../../');
const TEMP_ROOT = path.resolve(MODULE_ROOT, 'storage/temp');
const PATH_7ZA = sevenBin.path7za;
const DATE_RE = /^(\d{1,2})[-/](\d{1,2}|[A-Za-z]{3,9})[-/](\d{2,4})$/;
const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const MAX_DYNAMIC_COLUMNS = 20;
const MONTHS = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12'
};

function normDate(value) {
  const raw = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const match = raw.match(DATE_RE);
  if (!match) return '';
  const monthToken = String(match[2] || '').toLowerCase();
  const month = MONTHS[monthToken] || (/^\d{1,2}$/.test(monthToken) ? monthToken.padStart(2, '0') : '');
  if (!month) return '';
  const year = match[3].length === 2 ? `20${match[3]}` : match[3];
  return `${year}-${month}-${match[1].padStart(2, '0')}`;
}
function toDecimal(value) {
  const sanitized = String(value ?? '').replace(/,/g, '').trim();
  if (!sanitized) return 0;
  const num = Number(sanitized);
  return Number.isFinite(num) ? Number(num.toFixed(2)) : 0;
}
function normalizeFinancialYear(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const text = raw
    .toUpperCase()
    .replace(/^F\.?\s*Y\.?\s*:?/, '')
    .replace(/\s+/g, '');
  const fullMatch = text.match(/(20\d{2})[-/:](20\d{2})/);
  if (fullMatch) return `${fullMatch[1]}-${fullMatch[2].slice(-2)}`;
  const shortMatch = text.match(/(20\d{2})[-/:](\d{2})/);
  if (shortMatch) return `${shortMatch[1]}-${shortMatch[2]}`;
  return raw;
}
async function run7z(args) {
  return execFileAsync(PATH_7ZA, args, { windowsHide: true, maxBuffer: 10 * 1024 * 1024 });
}
async function listZipEntries(zipPath, password = '') {
  const args = ['l', '-slt', zipPath];
  if (password) args.push(`-p${password}`);
  else args.push('-p');
  const { stdout } = await run7z(args);
  const lines = stdout.split(/\r?\n/);
  const entries = [];
  let encrypted = false;
  let currentPath = '';
  for (const line of lines) {
    if (line.startsWith('Path = ')) {
      currentPath = line.slice('Path = '.length).trim();
      if (currentPath && !currentPath.toLowerCase().endsWith('.zip')) entries.push(currentPath);
    }
    if (line.trim() === 'Encrypted = +') encrypted = true;
  }
  return { entries: Array.from(new Set(entries)), encrypted };
}
async function extractZip(zipPath, outputDir, password = '') {
  const args = ['x', zipPath, `-o${outputDir}`, '-y'];
  if (password) args.push(`-p${password}`);
  else args.push('-p');
  await run7z(args);
}
function pickCandidates(entries) {
  return entries.filter((entry) => /\.(txt|html|pdf)$/i.test(entry));
}
function extractHeader(lines, label) {
  const match = lines.find((line) => line.toUpperCase().includes(label));
  if (!match) return '';
  const parts = match.split(/:|-/);
  return parts.slice(1).join(':').trim();
}
function extractAddress(lines) {
  const index = lines.findIndex((line) => /ADDRESS\s*:/.test(line.toUpperCase()));
  if (index < 0) return '';
  const chunks = [];
  const first = lines[index].split(':').slice(1).join(':').trim();
  if (first) chunks.push(first);
  for (let offset = index + 1; offset < lines.length; offset += 1) {
    const upper = lines[offset].toUpperCase();
    if (upper.includes('PART-') || upper.includes('PAN') || upper.includes('ASSESSMENT YEAR') || upper.includes('FINANCIAL YEAR') || upper.includes('NAME OF ASSESSEE') || upper.includes('FILE CREATION DATE')) break;
    if (lines[offset]) chunks.push(lines[offset]);
    if (chunks.length >= 3) break;
  }
  return chunks.join(', ').replace(/\s+/g, ' ').trim();
}
function normalizeHeaderKey(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
function parseCaretHeaderRow(lines) {
  const headerIndex = lines.findIndex((line) => {
    if (!line.includes('^')) return false;
    const cols = line.split('^').map((x) => normalizeHeaderKey(x));
    const hasPan = cols.some((col) => col.includes('pan') || col.includes('permanent account number'));
    const hasAssessee = cols.some((col) => col.includes('assessee'));
    const hasFy = cols.some((col) => col.includes('financial year'));
    const hasAy = cols.some((col) => col.includes('assessment year'));
    return hasPan && hasAssessee && hasFy && hasAy;
  });
  if (headerIndex < 0) return null;
  const headerCols = lines[headerIndex].split('^').map((x) => x.trim());
  let dataLine = '';
  for (let row = headerIndex + 1; row < lines.length; row += 1) {
    const line = lines[row];
    if (!line) continue;
    if (line.toUpperCase().includes('PART-')) break;
    if (!line.includes('^')) continue;
    if (!dataLine) {
      dataLine = line;
      continue;
    }
    if (line.startsWith('^')) {
      dataLine += line;
      continue;
    }
    break;
  }
  if (!dataLine.includes('^')) return null;
  const values = dataLine.split('^');
  const findBy = (matcher) => {
    const idx = headerCols.findIndex((col) => matcher(normalizeHeaderKey(col)));
    return idx >= 0 ? String(values[idx] || '').trim() : '';
  };
  const addressParts = headerCols
    .map((col, idx) => ({ key: normalizeHeaderKey(col), value: String(values[idx] || '').trim() }))
    .filter((item) => item.value)
    .filter((item) =>
      item.key.includes('address line')
      || item.key === 'address1'
      || item.key === 'address2'
      || item.key === 'address3'
      || item.key === 'address4'
      || item.key === 'address5'
      || item.key.includes('state')
      || item.key.includes('pin')
    )
    .map((item) => item.value);
  return {
    file_creation_date: findBy((key) => key.includes('file creation date') || key.includes('creation date')),
    pan: findBy((key) => key.includes('pan') || key.includes('permanent account number')),
    financial_year: findBy((key) => key.includes('financial year')),
    assessment_year: findBy((key) => key.includes('assessment year')),
    name_of_assessee: findBy((key) => key.includes('name of assessee') || key === 'name'),
    address: addressParts.join(', ')
  };
}
function detectDelimiter(lines) {
  return lines.some((line) => line.includes('^')) ? '^' : '|';
}
function normalizePartToken(raw) {
  const upper = String(raw || '').toUpperCase().replace(/\s+/g, '');
  const match = upper.match(/^PART[-_]?([IVX]+)$/);
  return match ? `PART-${match[1]}` : '';
}
function dedupeColumns(columns) {
  const seen = new Map();
  return columns.slice(0, MAX_DYNAMIC_COLUMNS).map((column, index) => {
    const base = String(column || `Column_${index + 1}`).trim() || `Column_${index + 1}`;
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}_${count}`;
  });
}
function normalizeColumnName(column, prefix = '') {
  const normalized = String(column || '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const base = normalized || 'column';
  return prefix ? `${prefix}_${base}` : base;
}
function toBusinessLabel(raw) {
  return String(raw || '')
    .replace(/\(Rs\.\)/gi, ' Rs')
    .replace(/[()]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function buildHeaderMap(tokens, options = {}) {
  const { level = 'flat', existingKeys = new Set() } = options;
  const unique = new Set();
  const map = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const label = String(tokens[index] || '').trim();
    if (!label) continue;
    let key = normalizeColumnName(toBusinessLabel(label), '');
    if (level === 'parent' && key === 'sr_no') key = 'deductor_sr_no';
    if (level === 'child' && key === 'sr_no') key = 'transaction_sr_no';
    let suffix = 2;
    while (unique.has(key) || existingKeys.has(key)) {
      key = `${normalizeColumnName(toBusinessLabel(label), '')}_${suffix}`;
      suffix += 1;
    }
    unique.add(key);
    map.push({ index, label, key });
    if (map.length >= MAX_DYNAMIC_COLUMNS) break;
  }
  return map;
}
function mapTokensToRow(tokens, headerMap) {
  const row = {};
  for (const column of headerMap) row[column.key] = tokens[column.index] ?? '';
  return row;
}
function isLikelyHeader(tokens) {
  if (tokens.length < 2) return false;
  const nonEmpty = tokens.filter((token) => String(token).trim() !== '');
  if (nonEmpty.length < 2) return false;
  const textScore = nonEmpty.filter((token) => /[A-Za-z]/.test(token)).length;
  const numericScore = nonEmpty.filter((token) => /^-?\d+([.,]\d+)?$/.test(token.replace(/,/g, ''))).length;
  const headerKeywords = ['sr', 'name', 'tan', 'section', 'amount', 'tax', 'date', 'status', 'remarks', 'deductor', 'collector', 'financial year'];
  const keywordHit = nonEmpty.some((token) => headerKeywords.some((keyword) => token.toLowerCase().includes(keyword)));
  const strongHeaderPattern = nonEmpty.length >= 4 && textScore >= Math.max(3, numericScore + 2);
  return keywordHit || strongHeaderPattern;
}
function sanitizeLines(rawText) {
  const lines = String(rawText || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const merged = [];
  for (const line of lines) {
    if (!merged.length) {
      merged.push(line);
      continue;
    }
    if (!line.includes('^') && !line.includes('|') && merged[merged.length - 1].includes('^') && !/^(PART-|PAN|FINANCIAL YEAR|ASSESSMENT YEAR|NAME OF ASSESSEE|FILE CREATION DATE)/i.test(line)) {
      merged[merged.length - 1] = `${merged[merged.length - 1]} ${line}`;
      continue;
    }
    merged.push(line);
  }
  return merged;
}
function parsePartTables(partName, lines) {
  const caretLines = lines.filter((line) => line.includes('^') && !/NO TRANSACTIONS PRESENT/i.test(line));
  if (!caretLines.length) return [];

  const trimTrailingEmpty = (cells) => {
    const next = [...cells];
    while (next.length > 0 && String(next[next.length - 1] || '').trim() === '') next.pop();
    return next;
  };
  const hasAny = (tokens, hints) => tokens.some((token) => hints.some((hint) => String(token || '').toLowerCase().includes(hint)));
  const parentHints = ['deductor', 'collector', 'tan', 'total amount', 'total tax', 'total tds', 'total tcs'];
  const childHints = ['section', 'transaction', 'status of booking', 'date of booking', 'remarks', 'amount paid', 'tax deducted', 'tax collected', 'deposited'];

  let parentHeaderTokens = [];
  let childHeaderTokens = [];
  let flatHeaderTokens = [];
  let parentMap = [];
  let childMap = [];
  let flatMap = [];
  let currentParent = null;
  const rows = [];
  const isHierarchicalPart = partName === 'PART-I' || partName === 'PART-VI';

  for (let index = 0; index < caretLines.length; index += 1) {
    let raw = caretLines[index];
    let tokens = trimTrailingEmpty(raw.split('^'));
    while (tokens.length < 3 && index + 1 < caretLines.length && caretLines[index + 1].startsWith('^')) {
      index += 1;
      raw = `${raw}${caretLines[index]}`;
      tokens = trimTrailingEmpty(raw.split('^'));
    }

    const looksHeader = isLikelyHeader(tokens) && !tokens.some((token) => DATE_RE.test(String(token || '').trim()));
    if (looksHeader) {
      const isParentHeader = hasAny(tokens, parentHints);
      const isChildHeader = hasAny(tokens, childHints) || tokens[0] === '' || (/^sr\.?\s*no/i.test(String(tokens[1] || '').trim()) && hasAny(tokens, ['section', 'transaction']));
      if (isParentHeader || (!parentHeaderTokens.length && !isChildHeader)) {
        parentHeaderTokens = tokens;
        parentMap = buildHeaderMap(parentHeaderTokens, { level: 'parent' });
        continue;
      }
      if (isChildHeader && parentMap.length) {
        childHeaderTokens = tokens;
        childMap = buildHeaderMap(childHeaderTokens, { level: 'child', existingKeys: new Set(parentMap.map((column) => column.key)) });
        continue;
      }
      if (!flatHeaderTokens.length) {
        flatHeaderTokens = tokens;
        flatMap = buildHeaderMap(flatHeaderTokens, { level: 'flat' });
      }
      continue;
    }

    const hasTanLike = tokens.some((token) => TAN_RE.test(String(token || '').trim().toUpperCase()));
    const hasDateLike = tokens.some((token) => DATE_RE.test(String(token || '').trim()));
    const hasSectionLike = tokens.some((token) => /^[0-9]{3}[A-Z]$/i.test(String(token || '').trim()));
    let mappedChild = {};
    if (childMap.length) {
      // If child header started with empty leading column but row does not, align by prepending empty token.
      const childHeaderStartsBlank = childHeaderTokens.length > 0 && String(childHeaderTokens[0] || '').trim() === '';
      const dataStartsBlank = String(tokens[0] || '').trim() === '';
      const alignedTokens = childHeaderStartsBlank && !dataStartsBlank ? ['', ...tokens] : tokens;
      mappedChild = mapTokensToRow(alignedTokens, childMap);
    }
    const mappedParent = parentMap.length ? mapTokensToRow(tokens, parentMap) : {};
    const hasChildValues = Object.values(mappedChild).some((value) => String(value || '').trim() !== '');
    const hasParentValues = Object.values(mappedParent).some((value) => String(value || '').trim() !== '');

    if (childMap.length && (hasTanLike && !hasDateLike && !hasSectionLike) && hasParentValues) {
      currentParent = mappedParent;
      continue;
    }
    if (childMap.length && hasChildValues) {
      if (!currentParent) continue;
      rows.push({ ...currentParent, ...mappedChild, raw_row: raw });
      continue;
    }
    if (parentMap.length && !childMap.length && hasParentValues) {
      // Keep parent as context. In hierarchical parts do not emit parent-only rows.
      currentParent = mappedParent;
      if (!isHierarchicalPart) {
        rows.push({ ...mappedParent, raw_row: raw });
      }
      continue;
    }
    if (!flatMap.length) {
      flatHeaderTokens = tokens.map((_token, tokenIndex) => `column_${tokenIndex + 1}`);
      flatMap = buildHeaderMap(flatHeaderTokens, { level: 'flat' });
    }
    const mappedFlat = mapTokensToRow(tokens, flatMap);
    if (Object.values(mappedFlat).some((value) => String(value || '').trim() !== '')) {
      rows.push({ ...mappedFlat, raw_row: raw });
    }
  }

  const tableColumns = Array.from(rows.reduce((set, row) => {
    Object.keys(row).forEach((key) => { if (key !== 'raw_row') set.add(key); });
    return set;
  }, new Set())).slice(0, MAX_DYNAMIC_COLUMNS);

  const finalRows = rows.map((row) => {
    const item = {};
    tableColumns.forEach((column) => { item[column] = row[column] ?? ''; });
    item.raw_row = row.raw_row || '';
    return item;
  }).filter((row) => Object.keys(row).some((key) => key !== 'raw_row' && String(row[key] || '').trim() !== ''));

  return [{ table_name: 'Data', columns: tableColumns, rows: finalRows }];
}
function parse26AS(rawText) {
  const lines = sanitizeLines(rawText);
  const delimiter = detectDelimiter(lines);
  const caretHeader = parseCaretHeaderRow(lines);
  const header = {
    pan: caretHeader?.pan || extractHeader(lines, 'PAN'),
    financial_year: normalizeFinancialYear(caretHeader?.financial_year || extractHeader(lines, 'FINANCIAL YEAR')),
    assessment_year: normalizeFinancialYear(caretHeader?.assessment_year || extractHeader(lines, 'ASSESSMENT YEAR')),
    name_of_assessee: caretHeader?.name_of_assessee || extractHeader(lines, 'NAME OF ASSESSEE'),
    file_creation_date: caretHeader?.file_creation_date || normDate(extractHeader(lines, 'FILE CREATION DATE')),
    address: caretHeader?.address || extractAddress(lines)
  };
  const partOrder = ['PART-I', 'PART-II', 'PART-III', 'PART-IV', 'PART-V', 'PART-VI', 'PART-VII', 'PART-VIII', 'PART-IX', 'PART-X'];
  const sections = {};
  let currentPart = '';
  for (const line of lines) {
    const canonical = normalizePartToken((line.match(/PART\s*[-_ ]*\s*[IVX]+/i) || [''])[0]);
    if (canonical) {
      currentPart = canonical;
      const title = line.replace(/.*PART\s*[-_ ]*\s*[IVX]+\s*[-: ]*/i, '').trim();
      if (!sections[currentPart]) sections[currentPart] = { title: title || '', lines: [] };
      continue;
    }
    if (!currentPart) continue;
    if (!sections[currentPart]) sections[currentPart] = { title: '', lines: [] };
    sections[currentPart].lines.push(line);
  }
  const parts = partOrder.map((partName, index) => {
    const section = sections[partName];
    if (!section) return { part_name: partName, part_title: '', status: 'NO_TRANSACTIONS', order_no: index + 1, tables: [] };
    if (section.lines.some((line) => /NO TRANSACTIONS PRESENT/i.test(line))) {
      return { part_name: partName, part_title: section.title, status: 'NO_TRANSACTIONS', order_no: index + 1, tables: [] };
    }
    const tables = parsePartTables(partName, section.lines);
    return { part_name: partName, part_title: section.title, status: tables.length ? 'HAS_DATA' : 'NO_TRANSACTIONS', order_no: index + 1, tables };
  });
  if (!parts.some((part) => part.status === 'HAS_DATA')) {
    const caretLines = lines.filter((line) => line.includes('^') && !/NO TRANSACTIONS PRESENT/i.test(line));
    if (caretLines.length) {
      const fallbackTables = parsePartTables('PART-I', caretLines);
      if (fallbackTables.length) {
        const fallbackPart = { part_name: 'PART-I', part_title: 'Fallback Parsed Section', status: 'HAS_DATA', order_no: 1, tables: fallbackTables };
        const merged = [fallbackPart, ...parts.filter((part) => part.part_name !== 'PART-I')];
        return {
          header,
          parts: merged,
          summary: merged.map((part) => ({
            part_name: part.part_name,
            part_title: part.part_title,
            status: part.status,
            table_count: part.tables.length,
            record_count: part.tables.reduce((count, table) => count + table.rows.length, 0)
          })),
          normalized: { tds: [], tcs: [], defaults: [] }
        };
      }
    }
  }
  const normalized = { tds: [], tcs: [], defaults: [] };
  const numericTokenRe = /^-?\d[\d,]*(\.\d+)?$/;
  const sectionCodeRe = /^[0-9]{3}[A-Z]{0,2}$/i;
  const yearTokenRe = /20\d{2}[-/:](?:20\d{2}|\d{2})/;
  let partIContext = { tan: '', name: '' };
  let partVIContext = { tan: '', name: '' };
  const tokenizeRow = (row) => {
    const raw = String(row.raw_row || '').trim();
    if (raw.includes('^')) {
      return raw.split('^').map((value) => String(value || '').trim()).filter((value) => value !== '');
    }
    return Object.entries(row)
      .filter(([key]) => key !== 'raw_row')
      .map(([, value]) => String(value || '').trim())
      .filter((value) => value !== '');
  };
  const pickRowValue = (row, keys) => {
    for (const key of keys) {
      const value = row?.[key];
      if (value !== null && value !== undefined && String(value).trim() !== '') return value;
    }
    return '';
  };
  const structuredTransactionFromRow = (row, partName) => {
    const isTcs = partName === 'PART-VI';
    const partyName = pickRowValue(row, isTcs
      ? ['name_of_collector', 'collector_name', 'collectorName', 'name']
      : ['name_of_deductor', 'deductor_name', 'deductorName', 'name']);
    const tan = pickRowValue(row, isTcs
      ? ['tan_of_collector', 'collector_tan', 'tan']
      : ['tan_of_deductor', 'deductor_tan', 'tan']);
    const section = pickRowValue(row, ['section', 'section_code']);
    const transactionDate = pickRowValue(row, ['transaction_date', 'date_of_payment_credited', 'date']);
    const bookingDate = pickRowValue(row, ['date_of_booking', 'booking_date']);
    const bookingStatus = pickRowValue(row, ['status_of_booking', 'booking_status']);
    const remarks = pickRowValue(row, ['remarks']);
    const amount = toDecimal(pickRowValue(row, isTcs
      ? ['amount_paid_debited_rs', 'amount_paid_debited', 'amount_paid_or_debited', 'amount']
      : ['amount_paid_credited_rs', 'amount_paid_credited', 'amount_paid_or_credited', 'amount']));
    const taxValue = toDecimal(pickRowValue(row, isTcs
      ? ['tax_collected_rs', 'tax_collected', 'tax']
      : ['tax_deducted_rs', 'tax_deducted', 'tds_deducted', 'tax']));
    const deposited = toDecimal(pickRowValue(row, isTcs
      ? ['tcs_deposited_rs', 'tcs_deposited', 'deposited']
      : ['tds_deposited_rs', 'tds_deposited', 'deposited']));

    if (!section && !transactionDate) return null;

    if (isTcs) {
      return {
        collector_name: partyName,
        tan: String(tan || '').trim().toUpperCase(),
        section_code: section,
        transaction_date: normDate(transactionDate),
        booking_status: bookingStatus,
        booking_date: normDate(bookingDate),
        remarks,
        amount_paid_or_debited: amount,
        tax_collected: taxValue,
        tcs_deposited: deposited,
        raw_row: row.raw_row || ''
      };
    }

    return {
      deductor_name: partyName,
      tan: String(tan || '').trim().toUpperCase(),
      section_code: section,
      transaction_date: normDate(transactionDate),
      booking_status: bookingStatus,
      booking_date: normDate(bookingDate),
      remarks,
      amount_paid_or_credited: amount,
      tds_deducted: taxValue,
      tds_deposited: deposited,
      raw_row: row.raw_row || ''
    };
  };

  for (const part of parts) {
    for (const table of part.tables) {
      for (const row of table.rows) {
        const tokens = tokenizeRow(row);
        if (!tokens.length) continue;
        if (part.part_name === 'PART-I' || part.part_name === 'PART-VI') {
          const structured = structuredTransactionFromRow(row, part.part_name);
          if (structured) {
            if (part.part_name === 'PART-I') normalized.tds.push(structured);
            else normalized.tcs.push(structured);
            continue;
          }

          const context = part.part_name === 'PART-I' ? partIContext : partVIContext;
          const tanToken = tokens.find((value) => TAN_RE.test(value.toUpperCase())) || '';
          const sectionCode = tokens.find((value) => sectionCodeRe.test(value)) || '';
          const firstDateIndex = tokens.findIndex((value) => DATE_RE.test(value));
          const secondDate = firstDateIndex >= 0
            ? tokens.slice(firstDateIndex + 1).find((value) => DATE_RE.test(value))
            : '';
          const numericTokens = tokens.filter((value) => numericTokenRe.test(String(value || '').replace(/,/g, '')));
          const firstNumericIndex = tokens.findIndex((value) => numericTokenRe.test(String(value || '').replace(/,/g, '')));

          if (tanToken && !sectionCode && firstDateIndex < 0 && numericTokens.length === 0) {
            const nameToken = tokens.find((value) => /[A-Za-z]/.test(value) && !TAN_RE.test(value.toUpperCase())) || '';
            context.tan = tanToken.toUpperCase();
            if (nameToken) context.name = nameToken;
            continue;
          }

          if (!sectionCode && firstDateIndex < 0 && numericTokens.length < 2) continue;

          const textTokens = tokens.filter((value) => /[A-Za-z]/.test(value));
          const mappedTan = (tanToken || context.tan || '').toUpperCase();
          const mappedName = context.name
            || textTokens.find((value) => !TAN_RE.test(value.toUpperCase()) && !sectionCodeRe.test(value) && value.length > 1 && value !== 'F' && value !== 'U')
            || '';
          const amount = firstNumericIndex >= 0 ? toDecimal(tokens[firstNumericIndex]) : 0;
          const taxValue = firstNumericIndex >= 0 ? toDecimal(tokens[firstNumericIndex + 1] || 0) : 0;
          const deposited = firstNumericIndex >= 0 ? toDecimal(tokens[firstNumericIndex + 2] || 0) : 0;
          const bookingStatus = firstDateIndex >= 0 ? String(tokens[firstDateIndex + 1] || '') : '';
          const remarks = firstNumericIndex > 0 ? String(tokens[firstNumericIndex - 1] || '') : '';

          if (part.part_name === 'PART-I') {
            normalized.tds.push({
              deductor_name: mappedName,
              tan: mappedTan,
              section_code: sectionCode,
              transaction_date: normDate(tokens[firstDateIndex] || ''),
              booking_status: bookingStatus,
              booking_date: normDate(secondDate || ''),
              remarks,
              amount_paid_or_credited: amount,
              tds_deducted: taxValue,
              tds_deposited: deposited,
              raw_row: row.raw_row || ''
            });
          } else {
            normalized.tcs.push({
              collector_name: mappedName,
              tan: mappedTan,
              section_code: sectionCode,
              transaction_date: normDate(tokens[firstDateIndex] || ''),
              booking_status: bookingStatus,
              booking_date: normDate(secondDate || ''),
              remarks,
              amount_paid_or_debited: amount,
              tax_collected: taxValue,
              tcs_deposited: deposited,
              raw_row: row.raw_row || ''
            });
          }
          continue;
        }

        if (part.part_name === 'PART-X') {
          const numericTokens = tokens.filter((value) => numericTokenRe.test(String(value || '').replace(/,/g, '')));
          if (!numericTokens.length && !tokens.some((value) => TAN_RE.test(value.toUpperCase()))) continue;
          const fyToken = tokens.find((value) => yearTokenRe.test(value)) || tokens[1] || header.financial_year || '';
          normalized.defaults.push({
            financial_year: normalizeFinancialYear(fyToken),
            tan: tokens.find((value) => TAN_RE.test(value.toUpperCase())) || '',
            short_payment: toDecimal(numericTokens[0] || 0),
            short_deduction_or_collection: toDecimal(numericTokens[1] || 0),
            interest_payment_default: toDecimal(numericTokens[2] || 0),
            interest_deduction_collection_default: toDecimal(numericTokens[3] || 0),
            late_filing_fee_234e: toDecimal(numericTokens[4] || 0),
            interest_220_2: toDecimal(numericTokens[5] || 0),
            total_default: toDecimal(numericTokens[6] || 0),
            raw_row: row.raw_row || ''
          });
        }
      }
    }
  }
  const parseMissingTransactionsFromSection = (partName, linesInPart = []) => {
    const parsedRows = [];
    const context = { tan: '', name: '' };
    for (const line of linesInPart) {
      if (!String(line || '').includes('^') && !String(line || '').includes('|')) continue;
      const tokens = String(line || '')
        .split(String(line || '').includes('^') ? '^' : '|')
        .map((value) => String(value || '').trim())
        .filter((value) => value !== '');
      if (!tokens.length) continue;
      const tanToken = tokens.find((value) => TAN_RE.test(value.toUpperCase())) || '';
      const sectionCode = tokens.find((value) => sectionCodeRe.test(value)) || '';
      const firstDateIndex = tokens.findIndex((value) => DATE_RE.test(value));
      const secondDate = firstDateIndex >= 0
        ? tokens.slice(firstDateIndex + 1).find((value) => DATE_RE.test(value))
        : '';
      const numericTokens = tokens.filter((value) => numericTokenRe.test(String(value || '').replace(/,/g, '')));
      const firstNumericIndex = tokens.findIndex((value) => numericTokenRe.test(String(value || '').replace(/,/g, '')));
      if (tanToken && !sectionCode && firstDateIndex < 0 && numericTokens.length === 0) {
        const nameToken = tokens.find((value) => /[A-Za-z]/.test(value) && !TAN_RE.test(value.toUpperCase())) || '';
        context.tan = tanToken.toUpperCase();
        if (nameToken) context.name = nameToken;
        continue;
      }
      if (!sectionCode && firstDateIndex < 0 && numericTokens.length < 2) continue;
      const mappedTan = (tanToken || context.tan || '').toUpperCase();
      const amount = firstNumericIndex >= 0 ? toDecimal(tokens[firstNumericIndex]) : 0;
      const taxValue = firstNumericIndex >= 0 ? toDecimal(tokens[firstNumericIndex + 1] || 0) : 0;
      const deposited = firstNumericIndex >= 0 ? toDecimal(tokens[firstNumericIndex + 2] || 0) : 0;
      const bookingStatus = firstDateIndex >= 0 ? String(tokens[firstDateIndex + 1] || '') : '';
      const remarks = firstNumericIndex > 0 ? String(tokens[firstNumericIndex - 1] || '') : '';
      if (partName === 'PART-I') {
        parsedRows.push({
          deductor_name: context.name || '',
          tan: mappedTan,
          section_code: sectionCode,
          transaction_date: normDate(tokens[firstDateIndex] || ''),
          booking_status: bookingStatus,
          booking_date: normDate(secondDate || ''),
          remarks,
          amount_paid_or_credited: amount,
          tds_deducted: taxValue,
          tds_deposited: deposited,
          raw_row: line
        });
      } else {
        parsedRows.push({
          collector_name: context.name || '',
          tan: mappedTan,
          section_code: sectionCode,
          transaction_date: normDate(tokens[firstDateIndex] || ''),
          booking_status: bookingStatus,
          booking_date: normDate(secondDate || ''),
          remarks,
          amount_paid_or_debited: amount,
          tax_collected: taxValue,
          tcs_deposited: deposited,
          raw_row: line
        });
      }
    }
    return parsedRows;
  };
  if (!normalized.tds.length && sections['PART-I']?.lines?.length) {
    normalized.tds = parseMissingTransactionsFromSection('PART-I', sections['PART-I'].lines);
  }
  if (!normalized.tcs.length && sections['PART-VI']?.lines?.length) {
    normalized.tcs = parseMissingTransactionsFromSection('PART-VI', sections['PART-VI'].lines);
  }
  const summary = parts.map((part) => ({
    part_name: part.part_name,
    part_title: part.part_title,
    status: part.status,
    table_count: part.tables.length,
    record_count: part.tables.reduce((count, table) => count + table.rows.length, 0)
  }));
  return { header, parts, summary, normalized };
}
function duplicateKey(record, batch) {
  return [
    batch.pan, batch.financial_year, record.tan, record.section_code, record.transaction_date,
    String(record.amount), String(record.tax_value), record.booking_date
  ].join('|');
}
function shouldReparseParsedDocument(parsed) {
  if (!parsed || typeof parsed !== 'object') return true;
  const parts = Array.isArray(parsed.parts) ? parsed.parts : [];
  const normalized = parsed.normalized || {};
  const partIRecords = Number(parts.find((part) => part.part_name === 'PART-I')?.summary_record_count
    || parts.find((part) => part.part_name === 'PART-I')?.record_count
    || parts.find((part) => part.part_name === 'PART-I')?.tables?.reduce?.((count, table) => count + ((table.rows || []).length), 0)
    || 0);
  const partVIRecords = Number(parts.find((part) => part.part_name === 'PART-VI')?.summary_record_count
    || parts.find((part) => part.part_name === 'PART-VI')?.record_count
    || parts.find((part) => part.part_name === 'PART-VI')?.tables?.reduce?.((count, table) => count + ((table.rows || []).length), 0)
    || 0);
  const normalizedTdsCount = Array.isArray(normalized.tds) ? normalized.tds.length : 0;
  const normalizedTcsCount = Array.isArray(normalized.tcs) ? normalized.tcs.length : 0;
  return (partIRecords > 0 && normalizedTdsCount === 0) || (partVIRecords > 0 && normalizedTcsCount === 0);
}

export const form26asZipService = {
  async uploadAndParse({ file, payload, actorId }) {
    if (!file || !/\.zip$/i.test(file.originalname)) throw new Error('Only .zip files are supported');
    await fs.mkdir(TEMP_ROOT, { recursive: true });
    const importBatchId = payload.import_batch_id || `BATCH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const workDir = path.join(TEMP_ROOT, importBatchId);
    await fs.mkdir(workDir, { recursive: true });
    const zipPath = path.join(workDir, file.originalname);
    await fs.writeFile(zipPath, file.buffer);
    let entriesInfo;
    try {
      entriesInfo = await listZipEntries(zipPath, payload.password || '');
    } catch {
      throw new Error('Invalid or corrupted ZIP file');
    }
    if (entriesInfo.encrypted && !payload.password) {
      db.form26ASImportBatch.push(createEntity({ import_batch_id: importBatchId, upload_status: 'Uploaded', parse_status: 'Password Required', save_status: 'Pending', uploaded_file_name: file.originalname, created_by: actorId || 'system' }));
      pushAudit(actorId, 'FORM26AS_PASSWORD_REQUESTED', 'Form26ASImportBatch', importBatchId, null, { uploaded_file_name: file.originalname });
      return { import_batch_id: importBatchId, password_required: true, message: 'ZIP is password-protected. Enter password and retry.' };
    }
    const entries = entriesInfo.entries;
    const candidates = pickCandidates(entries);
    if (!candidates.length) throw new Error('No text/html/pdf file found inside ZIP');
    const selected = payload.selected_file || candidates.find((x) => x.toLowerCase().endsWith('.txt')) || candidates[0];
    if (!payload.selected_file && candidates.length > 1 && !candidates.some((x) => x.toLowerCase().endsWith('.txt'))) {
      return { import_batch_id: importBatchId, file_selection_required: true, candidates };
    }
    try {
      await extractZip(zipPath, workDir, payload.password || '');
    } catch {
      if (entriesInfo.encrypted) throw new Error('Wrong password for encrypted ZIP');
      throw new Error('Invalid or corrupted ZIP file');
    }
    const extractedPath = path.join(workDir, selected);
    const rawText = await fs.readFile(extractedPath, 'utf8');
    const parsed = parse26AS(rawText);
    if (!parsed.parts.some((part) => part.status === 'HAS_DATA')) throw new Error('Empty 26AS or parsing failed');
    const batch = createEntity({
      import_batch_id: importBatchId,
      entity_id: payload.entity_id || '',
      entity_name: payload.entity_name || parsed.header.name_of_assessee || '',
      client_id: payload.client_id || '',
      client_year_id: payload.client_year_id || '',
      pan: payload.pan || parsed.header.pan || '',
      financial_year: normalizeFinancialYear(parsed.header.financial_year || payload.financial_year || ''),
      assessment_year: normalizeFinancialYear(parsed.header.assessment_year || payload.assessment_year || ''),
      uploaded_file_name: file.originalname,
      extracted_file_name: selected,
      upload_status: 'Uploaded',
      parse_status: 'Parsed',
      save_status: 'Pending',
      total_records: parsed.summary.reduce((count, part) => count + part.record_count, 0),
      tds_records: parsed.normalized.tds.length,
      tcs_records: parsed.normalized.tcs.length,
      default_records: parsed.normalized.defaults.length,
      error_count: 0,
      created_by: actorId || 'system'
    });
    db.form26ASImportBatch = db.form26ASImportBatch.filter((x) => x.import_batch_id !== importBatchId);
    db.form26ASImportBatch.push(batch);
    db.form26ASDocument.push(createEntity({
      import_batch_id: importBatchId,
      source_file_name: file.originalname,
      extracted_file_name: selected,
      raw_text: rawText,
      parsed_json: parsed
    }));
    pushAudit(actorId, 'FORM26AS_FILE_PARSED', 'Form26ASImportBatch', importBatchId, null, { records: parsed.summary.reduce((count, part) => count + part.record_count, 0) });
    return { import_batch_id: importBatchId, header: parsed.header, candidates, selected_file: selected, parts: parsed.parts, summary: parsed.summary, preview_rows: [...parsed.normalized.tds, ...parsed.normalized.tcs, ...parsed.normalized.defaults] };
  },
  savePreview({
    import_batch_id,
    duplicate_action,
    entity_id,
    entity_name,
    client_id,
    client_year_id,
    financial_year,
    assessment_year
  }, actorId = 'system') {
    const batch = db.form26ASImportBatch.find((x) => x.import_batch_id === import_batch_id);
    if (!batch) throw new Error('Import batch not found');
    if (entity_id !== undefined) batch.entity_id = entity_id;
    if (entity_name !== undefined) batch.entity_name = entity_name;
    if (client_id !== undefined) batch.client_id = client_id;
    if (client_year_id !== undefined) batch.client_year_id = client_year_id;
    if (financial_year !== undefined) batch.financial_year = normalizeFinancialYear(financial_year);
    if (assessment_year !== undefined) batch.assessment_year = normalizeFinancialYear(assessment_year);
    const docs = db.form26ASDocument.find((x) => x.import_batch_id === import_batch_id);
    if (!docs) throw new Error('Parsed document not found');
    let parsed = docs.parsed_json;
    if (shouldReparseParsedDocument(parsed)) {
      parsed = parse26AS(docs.raw_text);
      docs.parsed_json = parsed;
    }
    const parsedFinancialYear = normalizeFinancialYear(parsed?.header?.financial_year);
    const parsedAssessmentYear = normalizeFinancialYear(parsed?.header?.assessment_year);
    if (parsedFinancialYear) batch.financial_year = parsedFinancialYear;
    if (parsedAssessmentYear) batch.assessment_year = parsedAssessmentYear;
    db.form26ASPart = db.form26ASPart.filter((part) => part.import_batch_id !== import_batch_id);
    db.form26ASTable = db.form26ASTable.filter((table) => table.import_batch_id !== import_batch_id);
    db.form26ASRow = db.form26ASRow.filter((row) => row.import_batch_id !== import_batch_id);
    for (const part of parsed.parts) {
      const partEntity = createEntity({ import_batch_id, part_name: part.part_name, part_title: part.part_title, status: part.status, order_no: part.order_no, created_at: new Date().toISOString() });
      db.form26ASPart.push(partEntity);
      let tableOrder = 0;
      for (const table of part.tables) {
        tableOrder += 1;
        const tableEntity = createEntity({
          import_batch_id,
          part_id: partEntity.id,
          table_name: table.table_name,
          columns_json: table.columns,
          row_count: table.rows.length,
          order_no: tableOrder,
          created_at: new Date().toISOString()
        });
        db.form26ASTable.push(tableEntity);
        let parentRowId = null;
        table.rows.forEach((row, rowIndex) => {
          const rowEntity = createEntity({
            import_batch_id,
            part_id: partEntity.id,
            table_id: tableEntity.id,
            parent_row_id: table.table_name === 'Summary' ? null : parentRowId,
            row_index: rowIndex + 1,
            row_data_json: row,
            raw_row: row.raw_row || '',
            created_at: new Date().toISOString()
          });
          if (table.table_name === 'Summary' && rowIndex === 0) parentRowId = rowEntity.id;
          db.form26ASRow.push(rowEntity);
        });
      }
    }
    const inScope = (record) =>
      String(record.pan || '') === String(batch.pan || '')
      && String(record.financial_year || '') === String(batch.financial_year || '');
    const existingKeys = new Set(
      [
        ...db.form26ASData.filter(inScope).map((record) => duplicateKey({
          tan: record.tan,
          section_code: record.section_code,
          transaction_date: record.transaction_date,
          amount: record.amount_paid_or_credited || record.amount_paid_or_debited,
          tax_value: record.tds_deducted ?? record.tax_collected,
          booking_date: record.booking_date
        }, batch)),
        ...db.form26ASTCSData.filter(inScope).map((record) => duplicateKey({
          tan: record.tan,
          section_code: record.section_code,
          transaction_date: record.transaction_date,
          amount: record.amount_paid_or_credited || record.amount_paid_or_debited,
          tax_value: record.tds_deducted ?? record.tax_collected,
          booking_date: record.booking_date
        }, batch)),
        ...db.form26ASDefaultData.filter(inScope).map((record) => duplicateKey({
          tan: record.tan,
          section_code: '',
          transaction_date: '',
          amount: record.short_payment,
          tax_value: record.short_deduction_or_collection,
          booking_date: ''
        }, batch))
      ]
    );
    const normalizedRows = [
      ...parsed.normalized.tds.map((row) => ({ ...row, part: 'PART-I', amount: row.amount_paid_or_credited, tax_value: row.tds_deducted, booking_date: row.booking_date })),
      ...parsed.normalized.tcs.map((row) => ({ ...row, part: 'PART-VI', amount: row.amount_paid_or_debited, tax_value: row.tax_collected, booking_date: row.booking_date })),
      ...parsed.normalized.defaults.map((row) => ({ ...row, part: 'PART-X', amount: row.short_payment, tax_value: row.short_deduction_or_collection, booking_date: '' }))
    ];
    const duplicates = normalizedRows.filter((row) => existingKeys.has(duplicateKey(row, batch)));
    if (duplicates.length && !duplicate_action) {
      return { duplicate_warning: true, duplicate_count: duplicates.length, options: ['skip', 'overwrite_all', 'append', 'replace', 'new_version'] };
    }
    if (duplicate_action === 'replace' || duplicate_action === 'overwrite_all') {
      db.form26ASData = db.form26ASData.filter((x) => !inScope(x));
      db.form26ASTCSData = db.form26ASTCSData.filter((x) => !inScope(x));
      db.form26ASDefaultData = db.form26ASDefaultData.filter((x) => !inScope(x));
    }
    let skipSet = new Set();
    if (duplicate_action === 'skip') {
      skipSet = new Set(duplicates.map((row) => duplicateKey(row, batch)));
    }
    for (const row of parsed.normalized.tds) {
      if (skipSet.has(duplicateKey(row, batch))) continue;
      db.form26ASData.push(createEntity({
        entity_id: batch.entity_id, entity_name: batch.entity_name, client_id: batch.client_id, client_year_id: batch.client_year_id || '', pan: batch.pan, financial_year: batch.financial_year, assessment_year: batch.assessment_year,
        source_type: 'ZIP Upload', source_file_name: batch.uploaded_file_name, import_batch_id, deductor_name: row.deductor_name, tan: row.tan, section_code: row.section_code,
        transaction_date: row.transaction_date, booking_status: row.booking_status, booking_date: row.booking_date, remarks: row.remarks,
        amount_paid_or_credited: row.amount_paid_or_credited, tds_deducted: row.tds_deducted, tds_deposited: row.tds_deposited, raw_row: row.raw_row, status: 'Saved', created_at: new Date().toISOString(), updated_at: new Date().toISOString()
      }));
    }
    for (const row of parsed.normalized.tcs) {
      if (skipSet.has(duplicateKey({ ...row, amount: row.amount_paid_or_debited, tax_value: row.tax_collected }, batch))) continue;
      db.form26ASTCSData.push(createEntity({
        entity_id: batch.entity_id, entity_name: batch.entity_name, client_id: batch.client_id, client_year_id: batch.client_year_id || '', pan: batch.pan, financial_year: batch.financial_year, assessment_year: batch.assessment_year,
        source_type: 'ZIP Upload', source_file_name: batch.uploaded_file_name, import_batch_id, collector_name: row.collector_name, tan: row.tan, section_code: row.section_code,
        transaction_date: row.transaction_date, booking_status: row.booking_status, booking_date: row.booking_date, remarks: row.remarks,
        amount_paid_or_debited: row.amount_paid_or_debited, tax_collected: row.tax_collected, tcs_deposited: row.tcs_deposited, raw_row: row.raw_row, status: 'Saved', created_at: new Date().toISOString(), updated_at: new Date().toISOString()
      }));
    }
    for (const row of parsed.normalized.defaults) {
      db.form26ASDefaultData.push(createEntity({
        entity_id: batch.entity_id, entity_name: batch.entity_name, client_id: batch.client_id, client_year_id: batch.client_year_id || '', pan: batch.pan, financial_year: batch.financial_year, assessment_year: batch.assessment_year,
        source_file_name: batch.uploaded_file_name, import_batch_id, tan: row.tan, ...row, raw_row: row.raw_row, status: 'Saved', created_at: new Date().toISOString(), updated_at: new Date().toISOString()
      }));
    }
    batch.save_status = 'Saved';
    batch.error_count = 0;
    pushAudit(actorId, 'FORM26AS_RECORDS_SAVED', 'Form26ASImportBatch', import_batch_id, null, { duplicate_action: duplicate_action || 'none' });
    return { import_batch_id, saved: true, duplicate_count: duplicates.length };
  },
  listPreview({ import_batch_id }) {
    const batch = db.form26ASImportBatch.find((x) => x.import_batch_id === import_batch_id);
    if (!batch) throw new Error('Import batch not found');
    const doc = db.form26ASDocument.find((x) => x.import_batch_id === import_batch_id);
    if (!doc) throw new Error('Document not found');
    let parsed = doc.parsed_json;
    if (shouldReparseParsedDocument(parsed)) {
      parsed = parse26AS(doc.raw_text);
      doc.parsed_json = parsed;
    }
    return parsed;
  }
};
