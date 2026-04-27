// @ts-nocheck
export type IndAsStatement = 'balance_sheet' | 'profit_loss';

export interface StatementConfigLine {
  id: string;
  section: string;
  label: string;
  note_ref: string | null;
  is_heading: boolean;
  is_total: boolean;
  indent: number;
  parent_id: string | null;
}

export interface StatementConfigResponse {
  standard?: string;
  balance_sheet?: StatementConfigLine[];
  profit_loss?: StatementConfigLine[];
  notes?: Array<Record<string, unknown> | [string, string]>;
}

export interface NoteRowCatalogRow {
  row_key: string;
  row_label: string;
  section_key?: string | null;
  section_label?: string | null;
}

export interface NoteRowCatalogEntryLike {
  note_ref: string;
  title: string;
  note_identifier: string;
  rows: NoteRowCatalogRow[];
}

export interface IndAsSubSubNoteOption {
  rowKey: string;
  rowLabel: string;
  sectionKey?: string | null;
  sectionLabel?: string | null;
}

export interface IndAsSubNoteOption {
  key: string;
  label: string;
  noteRef: string;
  noteTitle: string;
  noteIdentifier: string;
  rows: IndAsSubSubNoteOption[];
}

export interface IndAsPrimaryNoteOption {
  key: string;
  identifier: string;
  statement: IndAsStatement;
  label: string;
  noteRef: string;
  noteTitle: string;
  noteIdentifier: string;
  sign: number;
  subNotes: IndAsSubNoteOption[];
}

const MAIN_SUB_NOTE_KEY = '__main__';
const IND_AS_PRIMARY_IDENTIFIER_PREFIX = 'INDAS-PRM:';
const IND_AS_BS_CREDIT_REFS = new Set([
  '1', '2', '3', '4a', '4b', '5', '6', '7', '8', '9', '10', '11', '12', '13',
]);
const IND_AS_PL_CREDIT_REFS = new Set(['32', '33']);

function normalizeNoteRefSortValue(noteRef: string): [string, number, string] {
  let prefix = '';
  let digits = '';
  let suffix = '';
  for (const ch of noteRef) {
    if (ch >= '0' && ch <= '9') {
      digits += ch;
      continue;
    }
    if (digits) suffix += ch;
    else prefix += ch;
  }
  return [prefix, digits ? Number(digits) : 0, suffix];
}

function deriveSign(statement: IndAsStatement, noteRef: string): number {
  if (statement === 'balance_sheet') {
    return IND_AS_BS_CREDIT_REFS.has(noteRef) ? -1 : 1;
  }
  return IND_AS_PL_CREDIT_REFS.has(noteRef) ? -1 : 1;
}

function parseNotesMap(notes: Array<Record<string, unknown> | [string, string]> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(notes)) return out;

  for (const item of notes) {
    if (Array.isArray(item)) {
      const noteRef = String(item[0] ?? '').trim();
      const title = String(item[1] ?? '').trim();
      if (noteRef) out[noteRef] = title;
      continue;
    }
    const noteRef = String(item.note_number ?? '').trim();
    const title = String(item.title ?? '').trim();
    if (noteRef) out[noteRef] = title;
  }
  return out;
}

export function buildIndAsPrimaryIdentifier(primaryKey: string): string {
  return `${IND_AS_PRIMARY_IDENTIFIER_PREFIX}${primaryKey}`;
}

export function parseIndAsPrimaryIdentifier(noteIdentifier?: string | null): string | null {
  const raw = String(noteIdentifier || '').trim();
  if (!raw.startsWith(IND_AS_PRIMARY_IDENTIFIER_PREFIX)) return null;
  const key = raw.slice(IND_AS_PRIMARY_IDENTIFIER_PREFIX.length).trim();
  return key || null;
}

export function buildIndAsMasterHierarchy(
  statementConfig: StatementConfigResponse | null | undefined,
  noteCatalog: NoteRowCatalogEntryLike[],
): IndAsPrimaryNoteOption[] {
  const bsLines = Array.isArray(statementConfig?.balance_sheet) ? statementConfig!.balance_sheet! : [];
  const plLines = Array.isArray(statementConfig?.profit_loss) ? statementConfig!.profit_loss! : [];
  const noteTitles = parseNotesMap(statementConfig?.notes);

  const noteCatalogByRef: Record<string, NoteRowCatalogEntryLike> = {};
  for (const entry of noteCatalog || []) {
    if (!entry?.note_ref) continue;
    noteCatalogByRef[entry.note_ref] = entry;
  }

  const result: IndAsPrimaryNoteOption[] = [];
  const seenPrimary = new Set<string>();

  const pushPrimary = (line: StatementConfigLine, statement: IndAsStatement) => {
    const lineId = String(line.id || '').trim();
    const noteRef = String(line.note_ref || '').trim();
    if (!lineId || !noteRef || line.is_total) return;
    if (seenPrimary.has(lineId)) return;
    seenPrimary.add(lineId);

    const noteCfg = noteCatalogByRef[noteRef];
    const noteTitle = noteCfg?.title || noteTitles[noteRef] || `Note ${noteRef}`;
    const noteIdentifier = noteCfg?.note_identifier || `INDAS-N${noteRef}`;
    const rawRows = Array.isArray(noteCfg?.rows) ? noteCfg.rows : [];

    const subMap = new Map<string, IndAsSubNoteOption>();
    for (const row of rawRows) {
      const rowKey = String(row.row_key || '').trim();
      const rowLabel = String(row.row_label || rowKey).trim();
      if (!rowKey || !rowLabel) continue;

      const sectionKeyRaw = String(row.section_key || '').trim();
      const subKey = sectionKeyRaw || MAIN_SUB_NOTE_KEY;
      const subLabelRaw = String(row.section_label || '').trim();
      const subLabel = subLabelRaw || (subKey === MAIN_SUB_NOTE_KEY ? 'Main table' : subKey);

      if (!subMap.has(subKey)) {
        subMap.set(subKey, {
          key: subKey,
          label: subLabel,
          noteRef,
          noteTitle,
          noteIdentifier,
          rows: [],
        });
      }

      subMap.get(subKey)!.rows.push({
        rowKey,
        rowLabel,
        sectionKey: sectionKeyRaw || null,
        sectionLabel: subLabelRaw || null,
      });
    }

    for (const sub of subMap.values()) {
      sub.rows.sort((a, b) => a.rowLabel.localeCompare(b.rowLabel, undefined, { sensitivity: 'base' }));
    }

    const subNotes = Array.from(subMap.values()).sort((a, b) => {
      if (a.key === MAIN_SUB_NOTE_KEY) return -1;
      if (b.key === MAIN_SUB_NOTE_KEY) return 1;
      return a.label.localeCompare(b.label, undefined, { sensitivity: 'base' });
    });

    if (subNotes.length === 0) {
      subNotes.push({
        key: MAIN_SUB_NOTE_KEY,
        label: 'Main table',
        noteRef,
        noteTitle,
        noteIdentifier,
        rows: [],
      });
    }

    result.push({
      key: lineId,
      identifier: buildIndAsPrimaryIdentifier(lineId),
      statement,
      label: String(line.label || lineId).trim(),
      noteRef,
      noteTitle,
      noteIdentifier,
      sign: deriveSign(statement, noteRef),
      subNotes,
    });
  };

  for (const line of bsLines) {
    pushPrimary(line, 'balance_sheet');
  }
  for (const line of plLines) {
    pushPrimary(line, 'profit_loss');
  }

  result.sort((a, b) => {
    if (a.statement !== b.statement) return a.statement.localeCompare(b.statement);
    const [aP, aN, aS] = normalizeNoteRefSortValue(a.noteRef);
    const [bP, bN, bS] = normalizeNoteRefSortValue(b.noteRef);
    if (aP !== bP) return aP.localeCompare(bP);
    if (aN !== bN) return aN - bN;
    if (aS !== bS) return aS.localeCompare(bS);
    return a.label.localeCompare(b.label, undefined, { sensitivity: 'base' });
  });

  return result;
}


