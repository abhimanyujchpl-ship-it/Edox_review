// @ts-nocheck
/**
 * LedgerMappingTab â€” Shows all ledgers with their Schedule III mapping.
 *
 * Features:
 *  - Search by ledger name / group
 *  - Filter by statement (BS / PL / CF) and mapping status (Mapped / Unmapped / Custom)
 *  - Sort by any column (click header)
 *  - Inline edit per row: change note_ref, statement, sign with instant save
 *  - Checkbox multi-select + Bulk Change dialog
 *  - Clear custom override (revert to auto)
 *  - Optional period selector to show Dr / Cr movements
 */

import { useState, useMemo, useRef, useEffect, type ChangeEvent } from 'react';
import {
  Search, RefreshCw, ChevronUp, ChevronDown, Pencil, Check, X,
  Trash2, Layers, Filter, AlertTriangle, CheckCircle2, Sparkles, Download, Upload, Eye,
} from 'lucide-react';
import {
  useLedgerMapping,
  type LedgerMappingRow,
  type FinancialStandard,
  type NoteRowCatalogEntry,
  fmt,
} from '../hooks/useFinancials';
import { useCompany } from '../contexts/CompanyContext';
import { useToast } from '../contexts/ToastContext';
import api from '../lib/api';
import { formatDate } from '../lib/utils';
import { useFinancialBasisContext } from '../lib/financialBasis';
import {
  buildIndAsMasterHierarchy,
  parseIndAsPrimaryIdentifier,
  type StatementConfigResponse,
  type IndAsPrimaryNoteOption,
  type IndAsSubNoteOption,
  type IndAsSubSubNoteOption,
} from '../lib/indasMaster';

// â”€â”€ Schedule III reference labels â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const NOTE_LABELS: Record<string, string> = {
  "1": "Note 1 \u2014 Share Capital",
  "2": "Note 2 \u2014 Reserves and Surplus",
  "3": "Note 3 \u2014 Share Warrants Money",
  "4": "Note 4 \u2014 Long-Term Borrowings",
  "5": "Note 5 \u2014 Deferred Tax Liabilities",
  "6": "Note 6 \u2014 Other Long-Term Liabilities",
  "7": "Note 7 \u2014 Long-Term Provisions",
  "8": "Note 8 \u2014 Short-Term Borrowings",
  "9": "Note 9 \u2014 Trade Payables",
  "10": "Note 10 \u2014 Other Current Liabilities",
  "11": "Note 11 \u2014 Short-Term Provisions",
  "12": "Note 12 \u2014 Property, Plant & Equipment",
  "13": "Note 13 \u2014 Intangible Assets",
  "14": "Note 14 \u2014 Non-Current Investments",
  "15": "Note 15 \u2014 Deferred Tax Assets",
  "16": "Note 16 \u2014 L-T Loans & Advances",
  "17": "Note 17 \u2014 Other Non-Current Assets",
  "18": "Note 18 \u2014 Current Investments",
  "19": "Note 19 \u2014 Inventories",
  "20": "Note 20 \u2014 Trade Receivables",
  "21": "Note 21 \u2014 Cash & Cash Equivalents",
  "22": "Note 22 \u2014 S-T Loans & Advances",
  "23": "Note 23 \u2014 Other Current Assets",
  "24": "Note 24 \u2014 Revenue from Operations",
  "25": "Note 25 \u2014 Other Income",
  "26": "Note 26 \u2014 Cost of Materials / COGS",
  "27": "Note 27 \u2014 Purchases of Stock-in-Trade",
  "28": "Note 28 \u2014 Changes in Inventories",
  "29": "Note 29 \u2014 Employee Benefit Expense",
  "30": "Note 30 \u2014 Finance Costs",
  "31": "Note 31 \u2014 Depreciation & Amortisation",
  "32": "Note 32 \u2014 Other Expenses",
  "33": "Note 33 \u2014 Tax Expense",
};

const BS_REFS = Object.keys(NOTE_LABELS).filter(k => parseInt(k) <= 23);
const PL_REFS = Object.keys(NOTE_LABELS).filter(k => parseInt(k) >= 24 && parseInt(k) <= 33);

const IND_AS_NOTE_LABELS: Record<string, string> = {
  "1": "Note 1 - Equity Share Capital",
  "2": "Note 2 - Other Equity",
  "3": "Note 3 - Long-Term Borrowings",
  "4a": "Note 4a - Non-Current Trade Payables",
  "4b": "Note 4b - Other Non-Current Financial Liabilities",
  "5": "Note 5 - Non-Current Provisions",
  "6": "Note 6 - Deferred Tax Liabilities (Net)",
  "7": "Note 7 - Other Non-Current Liabilities",
  "8": "Note 8 - Short-Term Borrowings",
  "9": "Note 9 - Trade Payables",
  "10": "Note 10 - Other Current Financial Liabilities",
  "11": "Note 11 - Other Current Liabilities",
  "12": "Note 12 - Current Provisions",
  "13": "Note 13 - Current Tax Liabilities (Net)",
  "14": "Note 14 - Property, Plant & Equipment",
  "15": "Note 15 - Capital Work-in-Progress",
  "16": "Note 16 - Investment Property",
  "17": "Note 17 - Goodwill",
  "18": "Note 18 - Other Intangible Assets",
  "19": "Note 19 - Non-Current Investments",
  "20a": "Note 20a - Non-Current Trade Receivables",
  "20b": "Note 20b - Non-Current Loans",
  "20c": "Note 20c - Other Non-Current Financial Assets",
  "21": "Note 21 - Deferred Tax Assets (Net)",
  "22": "Note 22 - Other Non-Current Assets",
  "23": "Note 23 - Inventories",
  "24": "Note 24 - Current Investments",
  "25": "Note 25 - Trade Receivables",
  "26": "Note 26 - Cash and Cash Equivalents",
  "27": "Note 27 - Bank Balances other than Cash and Cash Equivalents",
  "28": "Note 28 - Current Loans",
  "29": "Note 29 - Other Current Financial Assets",
  "30": "Note 30 - Current Tax Assets (Net)",
  "31": "Note 31 - Other Current Assets",
  "32": "Note 32 - Revenue from Operations",
  "33": "Note 33 - Other Income",
  "34": "Note 34 - Cost of Materials Consumed",
  "35": "Note 35 - Purchases of Stock-in-Trade",
  "36": "Note 36 - Changes in Inventories",
  "37": "Note 37 - Employee Benefits Expense",
  "38": "Note 38 - Finance Costs",
  "39": "Note 39 - Depreciation and Amortisation Expense",
  "40": "Note 40 - Other Expenses",
  "41": "Note 41 - Current Tax",
};

const NOTE_LABELS_BY_STANDARD: Record<FinancialStandard, Record<string, string>> = {
  schedule_iii: NOTE_LABELS,
  ind_as: IND_AS_NOTE_LABELS,
};

const BS_REFS_BY_STANDARD: Record<FinancialStandard, string[]> = {
  schedule_iii: BS_REFS,
  ind_as: [
    "1", "2", "3", "4a", "4b", "5", "6", "7", "8", "9", "10", "11", "12", "13",
    "14", "15", "16", "17", "18", "19", "20a", "20b", "20c", "21", "22", "23",
    "24", "25", "26", "27", "28", "29", "30", "31",
  ],
};

const PL_REFS_BY_STANDARD: Record<FinancialStandard, string[]> = {
  schedule_iii: PL_REFS,
  ind_as: Array.from({ length: 10 }, (_, i) => String(i + 32)),
};

const BS_CREDIT_REFS_BY_STANDARD: Record<FinancialStandard, Set<string>> = {
  schedule_iii: new Set(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"]),
  ind_as: new Set(["1", "2", "3", "4a", "4b", "5", "6", "7", "8", "9", "10", "11", "12", "13"]),
};

const PL_CREDIT_REFS_BY_STANDARD: Record<FinancialStandard, Set<string>> = {
  schedule_iii: new Set(["24", "25"]),
  ind_as: new Set(["32", "33"]),
};
const MAIN_SUB_NOTE_KEY = '__main__';

type SortKey = keyof LedgerMappingRow | '';
type SortDir = 'asc' | 'desc';

interface EditState {
  primary_note_key: string;
  sub_note_key: string;
  note_ref: string;
  statement: string;
  sign: number;
  note_identifier: string;
  note_section: string;
  note_row_key: string;
  note_row_label: string;
}

interface Props {
  periodId: number | null;
}

interface LedgerRegisterItem {
  line_id: number;
  voucher_id: number;
  voucher_date: string | null;
  voucher_number: string | null;
  voucher_type: string | null;
  party_name: string | null;
  narration: string | null;
  particulars: string;
  dr_amount: number;
  cr_amount: number;
  running_balance: number;
  running_side: 'Dr' | 'Cr';
}

interface LedgerRegisterResponse {
  ledger: {
    id: number;
    name: string;
    parent: string | null;
    primary_group: string | null;
    opening_balance: number;
    closing_balance_master: number;
  };
  filters: {
    company_id: number;
    date_from: string | null;
    date_to: string | null;
    page: number;
    page_size: number;
  };
  total_entries: number;
  totals: {
    dr_amount: number;
    cr_amount: number;
    net_movement: number;
    opening_for_range: number;
    closing_for_range: number;
  };
  items: LedgerRegisterItem[];
}

interface SubNoteLedgerPopupState {
  primaryKey: string;
  primaryLabel: string;
  noteRef: string;
  statement: string;
  subKey: string;
  subLabel: string;
}

export default function LedgerMappingTab({ periodId }: Props) {
  const { selectedCompanyId } = useCompany();
  const { financialBasis, standard: standardFromBasis } = useFinancialBasisContext();
  const toast = useToast();
  const [standard, setStandard] = useState<FinancialStandard>(standardFromBasis);
  const [includeMovements, setIncludeMovements] = useState(false);
  const {
    mapping,
    loading,
    updateMapping,
    bulkUpdateMapping,
    downloadMappingXlsx,
    uploadMappingXlsx,
    refetch,
  } = useLedgerMapping(
    selectedCompanyId, periodId, standard, financialBasis, includeMovements
  );
  const noteLabels = NOTE_LABELS_BY_STANDARD[standard];
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);

  // â”€â”€ filters / search / sort â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const [search, setSearch] = useState('');
  const [filterStmt, setFilterStmt] = useState('');
  const [filterStatus, setFilterStatus] = useState('');  // '' | 'mapped' | 'unmapped' | 'custom'
  const [sortKey, setSortKey] = useState<SortKey>('ledger');
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  // â”€â”€ row editing â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editState, setEditState] = useState<EditState>({
    primary_note_key: '',
    sub_note_key: '',
    note_ref: '',
    statement: 'balance_sheet',
    sign: 1,
    note_identifier: '',
    note_section: '',
    note_row_key: '',
    note_row_label: '',
  });
  const [saving, setSaving] = useState(false);
  const [noteRowCatalog, setNoteRowCatalog] = useState<NoteRowCatalogEntry[]>([]);
  const [statementConfig, setStatementConfig] = useState<StatementConfigResponse | null>(null);

  // â”€â”€ selection + bulk â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [showBulk, setShowBulk] = useState(false);
  const [bulkStmt, setBulkStmt] = useState('balance_sheet');
  const [bulkNoteRef, setBulkNoteRef] = useState('');
  const [bulkSign, setBulkSign] = useState<number>(1);
  const [bulkPrimaryKey, setBulkPrimaryKey] = useState('');
  const [bulkSubKey, setBulkSubKey] = useState('');
  const [bulkRowKey, setBulkRowKey] = useState('');
  const [bulkSaving, setBulkSaving] = useState(false);
  const [ledgerPopupOpen, setLedgerPopupOpen] = useState(false);
  const [ledgerPopupLoading, setLedgerPopupLoading] = useState(false);
  const [ledgerPopupError, setLedgerPopupError] = useState('');
  const [ledgerPopupData, setLedgerPopupData] = useState<LedgerRegisterResponse | null>(null);
  const [ledgerPopupSourceRow, setLedgerPopupSourceRow] = useState<LedgerMappingRow | null>(null);
  const [subNotePopup, setSubNotePopup] = useState<SubNoteLedgerPopupState | null>(null);

  useEffect(() => {
    setStandard(standardFromBasis);
  }, [standardFromBasis]);

  useEffect(() => {
    if (!periodId) {
      setIncludeMovements(false);
    }
  }, [periodId]);
  const asAmount = (value: unknown) => {
    const n = typeof value === 'number' ? value : Number(value ?? 0);
    return Number.isFinite(n) ? n : 0;
  };

  // â”€â”€ derived / filtered / sorted data â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const filtered = useMemo(() => {
    let rows = mapping;
    if (search.trim()) {
      const s = search.toLowerCase();
      const noteCatalogByRef = new Map<string, NoteRowCatalogEntry>();
      for (const item of noteRowCatalog) {
        if (item?.note_ref) noteCatalogByRef.set(String(item.note_ref), item);
      }

      rows = rows.filter(r => {
        const noteRef = String(r.note_ref || '').trim();
        const noteCatalog = noteRef ? noteCatalogByRef.get(noteRef) : undefined;
        const noteTitle = String(noteCatalog?.title || (noteRef ? noteLabels[noteRef] : '') || '').trim();

        const sectionKey = String(r.note_section || '').trim();
        const rowKey = String(r.note_row_key || '').trim();
        let rowLabel = String(r.note_row_label || '').trim();
        let sectionLabel = '';

        const catalogRows = noteCatalog?.rows ?? [];
        if (catalogRows.length > 0) {
          if (sectionKey) {
            const sectionMatch = catalogRows.find(item =>
              String(item.section_key || '').trim() === sectionKey &&
              String(item.section_label || '').trim().length > 0
            );
            sectionLabel = String(sectionMatch?.section_label || '').trim();
          } else {
            const mainSection = catalogRows.find(item =>
              !String(item.section_key || '').trim() &&
              String(item.section_label || '').trim().length > 0
            );
            sectionLabel = String(mainSection?.section_label || '').trim();
          }

          if (!rowLabel && rowKey) {
            const rowMatch = catalogRows.find(item => String(item.row_key || '').trim() === rowKey);
            rowLabel = String(rowMatch?.row_label || '').trim();
          }
        }

        const searchText = [
          r.ledger,
          r.group,
          r.primary_group,
          noteRef,
          noteTitle,
          r.note_identifier,
          sectionKey,
          sectionLabel,
          rowKey,
          rowLabel,
        ]
          .map(value => String(value || '').toLowerCase())
          .join(' ');

        return searchText.includes(s);
      });
    }
    if (filterStmt) rows = rows.filter(r => r.statement === filterStmt);
    if (filterStatus === 'mapped')   rows = rows.filter(r => r.is_mapped && !r.has_custom);
    if (filterStatus === 'unmapped') rows = rows.filter(r => !r.is_mapped);
    if (filterStatus === 'custom')   rows = rows.filter(r => r.has_custom);

    if (sortKey) {
      rows = [...rows].sort((a, b) => {
        const va = a[sortKey] ?? '';
        const vb = b[sortKey] ?? '';
        const cmp = String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' });
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }
    return rows;
  }, [mapping, search, filterStmt, filterStatus, sortKey, sortDir, noteLabels, noteRowCatalog]);

  const stats = useMemo(() => ({
    total: mapping.length,
    mapped: mapping.filter(r => r.is_mapped).length,
    custom: mapping.filter(r => r.has_custom).length,
    unmapped: mapping.filter(r => !r.is_mapped).length,
  }), [mapping]);
  const noteRowCatalogByRef = useMemo(() => {
    const map: Record<string, NoteRowCatalogEntry> = {};
    for (const item of noteRowCatalog) {
      if (item?.note_ref) map[item.note_ref] = item;
    }
    return map;
  }, [noteRowCatalog]);
  const indAsPrimaryOptions = useMemo<IndAsPrimaryNoteOption[]>(() => {
    if (standard !== 'ind_as') return [];
    return buildIndAsMasterHierarchy(statementConfig, noteRowCatalog);
  }, [standard, statementConfig, noteRowCatalog]);
  const indAsPrimaryByKey = useMemo(() => {
    const map: Record<string, IndAsPrimaryNoteOption> = {};
    for (const item of indAsPrimaryOptions) {
      map[item.key] = item;
    }
    return map;
  }, [indAsPrimaryOptions]);
  const indAsPrimaryByNoteRef = useMemo(() => {
    const map: Record<string, IndAsPrimaryNoteOption[]> = {};
    for (const item of indAsPrimaryOptions) {
      if (!map[item.noteRef]) map[item.noteRef] = [];
      map[item.noteRef].push(item);
    }
    return map;
  }, [indAsPrimaryOptions]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const requests: Promise<any>[] = [
          api.get('/financials/note-row-catalog', { params: { standard } }),
        ];
        if (standard === 'ind_as') {
          requests.push(api.get('/financials/statement-config', { params: { standard, compact: true } }));
        }
        const [noteRes, configRes] = await Promise.all(requests);
        if (!alive) return;
        setNoteRowCatalog(Array.isArray(noteRes.data) ? (noteRes.data as NoteRowCatalogEntry[]) : []);
        if (standard === 'ind_as') {
          setStatementConfig((configRes?.data as StatementConfigResponse) || null);
        } else {
          setStatementConfig(null);
        }
      } catch {
        if (!alive) return;
        setNoteRowCatalog([]);
        setStatementConfig(null);
      }
    })();
    return () => { alive = false; };
  }, [standard]);

  const ledgerPopupPage = ledgerPopupData?.filters.page ?? 1;
  const ledgerPopupPageSize = ledgerPopupData?.filters.page_size ?? 200;
  const ledgerPopupTotal = ledgerPopupData?.total_entries ?? 0;
  const ledgerPopupTotalPages = Math.max(1, Math.ceil(ledgerPopupTotal / Math.max(ledgerPopupPageSize, 1)));
  const bulkPrimary = bulkPrimaryKey ? indAsPrimaryByKey[bulkPrimaryKey] : null;
  const bulkSubNotes = bulkPrimary?.subNotes ?? [];
  const bulkSub = bulkSubKey
    ? (bulkSubNotes.find((sub) => sub.key === bulkSubKey) ?? null)
    : (bulkSubNotes[0] ?? null);
  const bulkRows = bulkSub?.rows ?? [];
  const bulkRow = bulkRowKey ? (bulkRows.find((row) => row.rowKey === bulkRowKey) ?? null) : null;
  const subNotePopupRows = useMemo(() => {
    if (!subNotePopup) return [] as LedgerMappingRow[];

    return mapping
      .filter((row) => {
        const rowNoteRef = String(row.note_ref || '').trim();
        const rowStatement = String(row.statement || '').trim();
        const explicitSubKey = String(row.note_section || '').trim();
        let rowSubKey = explicitSubKey;
        if (!rowSubKey) {
          const primaryCandidates = indAsPrimaryByNoteRef[rowNoteRef] || [];
          const scopedPrimary =
            primaryCandidates.find((opt) => opt.key === subNotePopup.primaryKey) ||
            primaryCandidates.find((opt) => opt.statement === rowStatement) ||
            primaryCandidates[0];
          rowSubKey = scopedPrimary?.subNotes?.[0]?.key || MAIN_SUB_NOTE_KEY;
        }
        if (rowNoteRef !== subNotePopup.noteRef) return false;
        if (rowStatement !== subNotePopup.statement) return false;
        if (rowSubKey !== subNotePopup.subKey) return false;

        const rowPrimaryKey = parseIndAsPrimaryIdentifier(row.note_identifier);
        if (rowPrimaryKey && rowPrimaryKey !== subNotePopup.primaryKey) return false;
        return true;
      })
      .sort((a, b) => {
        const ledgerCmp = String(a.ledger || '').localeCompare(String(b.ledger || ''), undefined, {
          numeric: true,
          sensitivity: 'base',
        });
        if (ledgerCmp !== 0) return ledgerCmp;
        return Number(a.ledger_id || 0) - Number(b.ledger_id || 0);
      });
  }, [mapping, subNotePopup, indAsPrimaryByNoteRef]);
  const subNotePopupTotals = useMemo(() => {
    return subNotePopupRows.reduce(
      (acc, row) => ({
        opening: acc.opening + asAmount(row.opening),
        dr: acc.dr + asAmount(row.dr),
        cr: acc.cr + asAmount(row.cr),
        net: acc.net + asAmount(row.net),
        closing: acc.closing + asAmount(row.closing),
      }),
      { opening: 0, dr: 0, cr: 0, net: 0, closing: 0 },
    );
  }, [subNotePopupRows]);

  useEffect(() => {
    if (!showBulk || standard !== 'ind_as') return;
    if (indAsPrimaryOptions.length === 0) return;
    if (bulkPrimaryKey && indAsPrimaryByKey[bulkPrimaryKey]) return;

    const firstPrimary = indAsPrimaryOptions[0];
    const firstSub = firstPrimary.subNotes[0];
    setBulkPrimaryKey(firstPrimary.key);
    setBulkSubKey(firstSub?.key || '');
    setBulkRowKey('');
  }, [showBulk, standard, indAsPrimaryOptions, indAsPrimaryByKey, bulkPrimaryKey]);

  // â”€â”€ helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir('asc'); }
  };

  const SortIcon = ({ col }: { col: SortKey }) => (
    sortKey === col
      ? (sortDir === 'asc' ? <ChevronUp className="w-3 h-3 inline ml-0.5" /> : <ChevronDown className="w-3 h-3 inline ml-0.5" />)
      : <span className="w-3 h-3 inline-block ml-0.5" />
  );

  const resolveIndAsPrimaryFromRow = (row: LedgerMappingRow): IndAsPrimaryNoteOption | null => {
    const fromIdentifier = parseIndAsPrimaryIdentifier(row.note_identifier);
    if (fromIdentifier && indAsPrimaryByKey[fromIdentifier]) {
      return indAsPrimaryByKey[fromIdentifier];
    }

    const noteRef = String(row.note_ref || '').trim();
    if (!noteRef) return null;

    const byNote = indAsPrimaryByNoteRef[noteRef] || [];
    if (byNote.length === 0) return null;

    const byStatement = row.statement
      ? byNote.filter(opt => opt.statement === row.statement)
      : byNote;
    const scoped = byStatement.length > 0 ? byStatement : byNote;

    const sectionKey = String(row.note_section || '').trim();
    if (sectionKey) {
      const sectionMatch = scoped.find(opt => opt.subNotes.some(sub => sub.key === sectionKey));
      if (sectionMatch) return sectionMatch;
    }

    return scoped[0] || null;
  };

  const startEdit = (row: LedgerMappingRow) => {
    if (standard === 'ind_as') {
      const primary = resolveIndAsPrimaryFromRow(row);
      if (primary) {
        const subMatch = primary.subNotes.find(sub => sub.key === row.note_section)
          || primary.subNotes[0];
        const selectedRow = subMatch?.rows.find(r => r.rowKey === row.note_row_key);
        setEditingId(row.ledger_id);
        setEditState({
          primary_note_key: primary.key,
          sub_note_key: subMatch?.key || '',
          note_ref: primary.noteRef,
          statement: primary.statement,
          sign: primary.sign,
          note_identifier: primary.identifier,
          note_section: subMatch?.key && subMatch.key !== MAIN_SUB_NOTE_KEY ? subMatch.key : '',
          note_row_key: selectedRow?.rowKey || '',
          note_row_label: selectedRow?.rowLabel || (row.note_row_label || ''),
        });
        return;
      }
    }

    setEditingId(row.ledger_id);
    setEditState({
      primary_note_key: '',
      sub_note_key: '',
      note_ref: row.note_ref || '',
      statement: row.statement || 'balance_sheet',
      sign: row.sign ?? 1,
      note_identifier: row.note_identifier || '',
      note_section: row.note_section || '',
      note_row_key: row.note_row_key || '',
      note_row_label: row.note_row_label || '',
    });
  };

  const saveEdit = async () => {
    if (!editingId) return;
    setSaving(true);
    try {
      if (standard === 'ind_as') {
        const selectedPrimary = indAsPrimaryByKey[editState.primary_note_key];
        if (!selectedPrimary) return;
        const selectedSub = selectedPrimary.subNotes.find(sub => sub.key === editState.sub_note_key)
          || selectedPrimary.subNotes[0];
        const selectedRow = selectedSub?.rows.find(r => r.rowKey === editState.note_row_key);

        await updateMapping(editingId, {
          note_ref: selectedPrimary.noteRef,
          statement: selectedPrimary.statement,
          sign: selectedPrimary.sign,
          note_identifier: selectedPrimary.identifier,
          note_section: selectedSub?.key && selectedSub.key !== MAIN_SUB_NOTE_KEY ? selectedSub.key : undefined,
          note_row_key: selectedRow?.rowKey || undefined,
          note_row_label: selectedRow?.rowLabel || undefined,
        });
        setEditingId(null);
        return;
      }

      if (!editState.note_ref) return;
      const current = mapping.find(r => r.ledger_id === editingId);
      const inferred = inferStatementAndSign(editState.note_ref, current);
      const noteConfig = noteRowCatalogByRef[editState.note_ref];
      const selectedRow = noteConfig?.rows?.find(r => r.row_key === editState.note_row_key);
      const noteIdentifier = noteConfig?.note_identifier || editState.note_identifier || `INDAS-N${editState.note_ref}`;
      await updateMapping(editingId, {
        note_ref: editState.note_ref,
        statement: inferred.statement,
        sign: inferred.sign,
        note_identifier: noteIdentifier,
        note_section: selectedRow?.section_key || editState.note_section || undefined,
        note_row_key: editState.note_row_key || undefined,
        note_row_label: selectedRow?.row_label || editState.note_row_label || undefined,
      });
      setEditingId(null);
    } finally { setSaving(false); }
  };

  const clearOverride = async (ledgerId: number) => {
    await updateMapping(ledgerId, { clear: true });
  };

  const toggleSelect = (id: number) =>
    setSelected(prev => { const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s; });

  const toggleSelectAll = () => {
    if (selected.size === filtered.length) setSelected(new Set());
    else setSelected(new Set(filtered.map(r => r.ledger_id)));
  };

  const applyBulk = async (clear = false) => {
    if (selected.size === 0) return;
    setBulkSaving(true);
    try {
      if (clear) {
        await bulkUpdateMapping([...selected], { clear: true });
      } else if (standard === 'ind_as') {
        if (!bulkPrimary) return;
        await bulkUpdateMapping([...selected], {
          note_ref: bulkPrimary.noteRef,
          statement: bulkPrimary.statement,
          sign: bulkPrimary.sign,
          note_identifier: bulkPrimary.identifier,
          note_section: bulkSub?.key && bulkSub.key !== MAIN_SUB_NOTE_KEY ? bulkSub.key : undefined,
          note_row_key: bulkRow?.rowKey || undefined,
          note_row_label: bulkRow?.rowLabel || undefined,
        });
      } else {
        await bulkUpdateMapping(
          [...selected],
          { note_ref: bulkNoteRef, statement: bulkStmt, sign: bulkSign }
        );
      }
      setSelected(new Set());
      setShowBulk(false);
    } finally { setBulkSaving(false); }
  };

  const noteRefsForStmt = (stmt: string) =>
    stmt === 'profit_loss' ? PL_REFS_BY_STANDARD[standard] : BS_REFS_BY_STANDARD[standard];
  const bulkNoteRefs = standard === 'ind_as' ? [] : noteRefsForStmt(bulkStmt);

  const inferStatementAndSign = (noteRef: string, current?: LedgerMappingRow): { statement: string; sign: number } => {
    if (BS_REFS_BY_STANDARD[standard].includes(noteRef)) {
      return {
        statement: 'balance_sheet',
        sign: BS_CREDIT_REFS_BY_STANDARD[standard].has(noteRef) ? -1 : 1,
      };
    }
    if (PL_REFS_BY_STANDARD[standard].includes(noteRef)) {
      return {
        statement: 'profit_loss',
        sign: PL_CREDIT_REFS_BY_STANDARD[standard].has(noteRef) ? -1 : 1,
      };
    }
    return {
      statement: current?.statement || editState.statement || 'balance_sheet',
      sign: current?.sign ?? editState.sign ?? 1,
    };
  };

  const downloadTemplate = async () => {
    setDownloading(true);
    try {
      await downloadMappingXlsx();
      toast.success(`${standard === 'ind_as' ? 'Ind AS' : 'Schedule III'} mapping template downloaded.`);
    } catch (e: any) {
      toast.error(e?.response?.data?.detail || e?.message || 'Failed to download mapping template.');
    } finally {
      setDownloading(false);
    }
  };

  const triggerUpload = () => {
    fileInputRef.current?.click();
  };

  const onUploadFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      toast.error('Please upload an .xlsx file.');
      e.target.value = '';
      return;
    }

    setUploadingFile(true);
    try {
      const result = await uploadMappingXlsx(file);
      const summary = `Updated: ${result.updated}, Cleared: ${result.cleared}, Skipped: ${result.skipped}`;
      if (result.error_count > 0) {
        const firstError = result.errors?.[0];
        const suffix = firstError ? ` First error (row ${firstError.row}): ${firstError.error}` : '';
        toast.warning(`Import completed with ${result.error_count} error(s). ${summary}.${suffix}`);
      } else if (result.updated === 0 && result.cleared === 0) {
        toast.info(`No mapping changes found. ${summary}.`);
      } else {
        toast.success(`Mapping imported successfully. ${summary}.`);
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || err?.message || 'Failed to import mapping workbook.');
    } finally {
      setUploadingFile(false);
      e.target.value = '';
    }
  };

  const loadLedgerRegister = async (row: LedgerMappingRow, page = 1) => {
    if (!selectedCompanyId) return;
    setLedgerPopupLoading(true);
    setLedgerPopupError('');
    try {
      const r = await api.get(`/reports/ledgers/${row.ledger_id}/register`, {
        params: { company_id: selectedCompanyId, page, page_size: 200 },
      });
      setLedgerPopupData(r.data as LedgerRegisterResponse);
    } catch (err: any) {
      const detail = err?.response?.data?.detail || err?.message || 'Failed to load ledger register.';
      setLedgerPopupError(String(detail));
      toast.error(String(detail));
    } finally {
      setLedgerPopupLoading(false);
    }
  };

  const openLedgerRegister = (row: LedgerMappingRow) => {
    if (!selectedCompanyId) {
      toast.error('Please select a company first.');
      return;
    }
    const url = `/ledger-register/${row.ledger_id}?company_id=${selectedCompanyId}`;
    const popup = window.open(url, '_blank', 'noopener,noreferrer');
    if (!popup) {
      toast.error('Popup was blocked by browser. Please allow popups and try again.');
    }
  };

  const closeLedgerRegister = () => {
    setLedgerPopupOpen(false);
    setLedgerPopupData(null);
    setLedgerPopupError('');
    setLedgerPopupSourceRow(null);
  };

  const gotoLedgerRegisterPage = async (nextPage: number) => {
    if (!ledgerPopupSourceRow || !ledgerPopupData) return;
    await loadLedgerRegister(ledgerPopupSourceRow, nextPage);
  };
  const openSubNotePopup = (
    primary: IndAsPrimaryNoteOption,
    sub: IndAsSubNoteOption,
  ) => {
    setSubNotePopup({
      primaryKey: primary.key,
      primaryLabel: primary.label,
      noteRef: primary.noteRef,
      statement: primary.statement,
      subKey: sub.key,
      subLabel: sub.label,
    });
  };
  const closeSubNotePopup = () => {
    setSubNotePopup(null);
  };

  const activeEditPrimary = editState.primary_note_key
    ? indAsPrimaryByKey[editState.primary_note_key]
    : null;
  const activeEditSubNotes: IndAsSubNoteOption[] = activeEditPrimary?.subNotes || [];
  const activeEditSubNote = activeEditSubNotes.find(sub => sub.key === editState.sub_note_key)
    || activeEditSubNotes[0]
    || null;
  const activeEditRows: IndAsSubSubNoteOption[] = activeEditSubNote?.rows || [];

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  return (
    <div className="space-y-4">
      {/* â”€â”€ Stats bar â”€â”€ */}
      <div className="grid grid-cols-4 gap-3">
        {[
          { label: 'Total Ledgers', val: stats.total, color: 'bg-slate-50 text-slate-700' },
          { label: 'Auto-Mapped', val: stats.mapped - stats.custom, color: 'bg-blue-50 text-blue-800' },
          { label: 'Custom Override', val: stats.custom, color: 'bg-amber-50 text-amber-800' },
          { label: 'Unmapped', val: stats.unmapped, color: 'bg-red-50 text-red-700' },
        ].map(({ label, val, color }) => (
          <div key={label} className={`rounded-xl px-4 py-3 ${color}`}>
            <p className="text-[10px] font-semibold uppercase tracking-wide opacity-70">{label}</p>
            <p className="text-2xl font-bold mt-0.5">{val}</p>
          </div>
        ))}
      </div>

      {/* â”€â”€ Toolbar â”€â”€ */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-end gap-3">
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          onChange={onUploadFileChange}
        />
        {/* Search */}
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search ledger, group, note..."
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/40"
          />
        </div>
        {/* Framework */}
        <div>
          <label className="block text-[9px] font-semibold text-slate-400 mb-1">Framework</label>
          <div className="h-9 rounded-lg border border-slate-200 bg-slate-50 p-0.5 flex items-center gap-1">
            <button
              onClick={() => setStandard('schedule_iii')}
              className={`px-2.5 h-7 rounded-md text-[11px] font-medium transition ${
                standard === 'schedule_iii'
                  ? 'bg-white text-teal-700 border border-slate-200'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              Schedule III
            </button>
            <button
              onClick={() => setStandard('ind_as')}
              className={`px-2.5 h-7 rounded-md text-[11px] font-medium transition ${
                standard === 'ind_as'
                  ? 'bg-white text-teal-700 border border-slate-200'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              Ind AS
            </button>
          </div>
        </div>
        {/* Filter: Statement */}
        <div>
          <label className="block text-[9px] font-semibold text-slate-400 mb-1">Statement</label>
          <select
            value={filterStmt}
            onChange={e => setFilterStmt(e.target.value)}
            className="h-9 px-2 rounded-lg border border-slate-200 text-xs bg-white min-w-[140px]"
          >
            <option value="">All Statements</option>
            <option value="balance_sheet">Balance Sheet</option>
            <option value="profit_loss">Profit & Loss</option>
            <option value="cash_flow">Cash Flow</option>
          </select>
        </div>
        {/* Filter: Status */}
        <div>
          <label className="block text-[9px] font-semibold text-slate-400 mb-1">Status</label>
          <select
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value)}
            className="h-9 px-2 rounded-lg border border-slate-200 text-xs bg-white min-w-[130px]"
          >
            <option value="">All Status</option>
            <option value="mapped">{'\u2713'} Auto-Mapped</option>
            <option value="custom">{'\u2605'} Custom Override</option>
            <option value="unmapped">{'\u2717'} Unmapped</option>
          </select>
        </div>
        {/* Bulk actions */}
        {selected.size > 0 && (
          <button
            onClick={() => setShowBulk(true)}
            className="h-9 px-4 rounded-lg text-xs font-semibold bg-teal-600 text-white hover:bg-teal-700 flex items-center gap-1.5"
          >
            <Layers className="w-3.5 h-3.5" />
            Bulk Change ({selected.size})
          </button>
        )}
        <button
          onClick={downloadTemplate}
          disabled={!selectedCompanyId || downloading}
          className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 flex items-center gap-1.5 disabled:opacity-50"
          title="Download mapping workbook with note dropdown"
        >
          <Download className="w-3.5 h-3.5" />
          {downloading ? 'Downloading...' : 'Download XLSX'}
        </button>
        <button
          onClick={triggerUpload}
          disabled={!selectedCompanyId || uploadingFile}
          className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 flex items-center gap-1.5 disabled:opacity-50"
          title="Upload updated mapping workbook"
        >
          <Upload className="w-3.5 h-3.5" />
          {uploadingFile ? 'Uploading...' : 'Upload XLSX'}
        </button>
        <button
          onClick={refetch}
          className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
        <button
          onClick={() => setIncludeMovements(v => !v)}
          className={`h-9 px-3 rounded-lg border text-xs flex items-center gap-1.5 ${
            includeMovements
              ? 'border-teal-300 bg-teal-50 text-teal-700 hover:bg-teal-100'
              : 'border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
          title={includeMovements ? 'Disable movement query for faster loading' : 'Fetch Dr/Cr movements'}
        >
          <Layers className="w-3.5 h-3.5" />
          {includeMovements ? 'Movements ON' : 'Load Movements'}
        </button>
        <span className="text-[10px] text-slate-400 self-end pb-2">
          Showing {filtered.length} of {mapping.length}
        </span>
        <div className="basis-full text-[10px] text-slate-500 mt-1">
          XLSX flow: Download template, edit only <span className="font-semibold">Selected Note Ref</span>, use
          <span className="font-semibold"> __AUTO__ </span>
          to clear custom mapping, then upload.
        </div>
        {!includeMovements && (
          <div className="basis-full text-[10px] text-amber-700 mt-1">
            Fast mode is ON. Dr/Cr columns are hidden until you click <span className="font-semibold">Load Movements</span>.
          </div>
        )}
      </div>

      {/* â”€â”€ Bulk Change Dialog â”€â”€ */}
      {showBulk && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-5 py-4">
          <div className="flex items-center justify-between mb-3">
            <h4 className="text-sm font-bold text-amber-900">
              Bulk Change {'\u2014'} {selected.size} ledger(s) selected
            </h4>
            <button onClick={() => setShowBulk(false)} className="text-amber-400 hover:text-amber-600">{'\u2715'}</button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {standard === 'ind_as' ? (
              <>
                <div>
                  <label className="block text-[9px] font-bold text-amber-700 mb-1">Primary Note</label>
                  <select
                    value={bulkPrimaryKey}
                    onChange={(e) => {
                      const selectedPrimary = indAsPrimaryByKey[e.target.value];
                      const defaultSub = selectedPrimary?.subNotes[0];
                      setBulkPrimaryKey(e.target.value);
                      setBulkSubKey(defaultSub?.key || '');
                      setBulkRowKey('');
                    }}
                    className="h-8 px-2 rounded-lg border border-amber-300 text-xs bg-white min-w-[320px]"
                  >
                    <option value="">- Select primary note -</option>
                    {indAsPrimaryOptions.map((primary) => (
                      <option key={primary.key} value={primary.key}>
                        {(primary.statement === 'balance_sheet' ? 'BS' : 'P&L')} | {primary.label} (Note {primary.noteRef})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-amber-700 mb-1">Sub Note</label>
                  <select
                    value={bulkSubKey}
                    onChange={(e) => {
                      setBulkSubKey(e.target.value);
                      setBulkRowKey('');
                    }}
                    className="h-8 px-2 rounded-lg border border-amber-300 text-xs bg-white min-w-[240px]"
                    disabled={!bulkPrimary || bulkSubNotes.length === 0}
                  >
                    <option value="">{bulkPrimary ? '- Select sub note -' : 'Select primary first'}</option>
                    {bulkSubNotes.map((sub) => (
                      <option key={sub.key} value={sub.key}>{sub.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-amber-700 mb-1">Sub-sub Note</label>
                  <select
                    value={bulkRowKey}
                    onChange={(e) => setBulkRowKey(e.target.value)}
                    className="h-8 px-2 rounded-lg border border-amber-300 text-xs bg-white min-w-[280px]"
                    disabled={!bulkSub || bulkRows.length === 0}
                  >
                    <option value="">Select sub-sub note (optional)</option>
                    {bulkRows.map((row) => (
                      <option key={row.rowKey} value={row.rowKey}>{row.rowLabel}</option>
                    ))}
                  </select>
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-[9px] font-bold text-amber-700 mb-1">Statement</label>
                  <select
                    value={bulkStmt}
                    onChange={e => { setBulkStmt(e.target.value); setBulkNoteRef(''); }}
                    className="h-8 px-2 rounded-lg border border-amber-300 text-xs bg-white w-36"
                  >
                    <option value="balance_sheet">Balance Sheet</option>
                    <option value="profit_loss">Profit &amp; Loss</option>
                    <option value="cash_flow">Cash Flow</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-amber-700 mb-1">Note Reference</label>
                  <select
                    value={bulkNoteRef}
                    onChange={e => setBulkNoteRef(e.target.value)}
                    className="h-8 px-2 rounded-lg border border-amber-300 text-xs bg-white w-64"
                  >
                    <option value="">- Select Note -</option>
                    {bulkNoteRefs.map(ref => (
                      <option key={ref} value={ref}>{noteLabels[ref] || `Note ${ref}`}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-amber-700 mb-1">Nature</label>
                  <select
                    value={bulkSign}
                    onChange={e => setBulkSign(parseInt(e.target.value))}
                    className="h-8 px-2 rounded-lg border border-amber-300 text-xs bg-white w-36"
                  >
                    <option value={1}>Dr. (Assets/Expenses)</option>
                    <option value={-1}>Cr. (Liabilities/Income)</option>
                  </select>
                </div>
              </>
            )}
            <button
              onClick={() => applyBulk(false)}
              disabled={standard === 'ind_as' ? !bulkPrimaryKey || bulkSaving : !bulkNoteRef || bulkSaving}
              className="h-8 px-4 rounded-lg text-xs font-semibold bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-50"
            >
              {bulkSaving ? 'Saving...' : 'Apply'}
            </button>
            <button
              onClick={() => applyBulk(true)}
              disabled={bulkSaving}
              className="h-8 px-4 rounded-lg text-xs font-semibold bg-white border border-red-300 text-red-600 hover:bg-red-50"
            >
              Clear All Overrides
            </button>
          </div>
        </div>
      )}

      {/* â”€â”€ Table â”€â”€ */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-16 gap-2 text-sm text-slate-400">
            <RefreshCw className="w-4 h-4 animate-spin" /> Loading mapping{'\u2026'}
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16">
            <Filter className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm text-slate-400">No ledgers match the current filters.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10">
                <tr>
                  <th className="px-3 py-2.5 w-8">
                    <input
                      type="checkbox"
                      checked={selected.size === filtered.length && filtered.length > 0}
                      onChange={toggleSelectAll}
                      className="rounded border-slate-300"
                    />
                  </th>
                  {(
                    [
                      ['ledger', 'Ledger'],
                      ['group', 'Tally Group'],
                    ] as [SortKey, string][]
                  ).map(([key, label]) => (
                    <th
                      key={key}
                      className="px-3 py-2.5 text-left text-[10px] font-bold text-slate-500 uppercase tracking-wider cursor-pointer select-none hover:text-slate-700"
                      onClick={() => toggleSort(key)}
                    >
                      {label}<SortIcon col={key} />
                    </th>
                  ))}
                  {standard === 'ind_as' ? (
                    <>
                      <th
                        className="px-3 py-2.5 text-left text-[10px] font-bold text-slate-500 uppercase tracking-wider cursor-pointer select-none hover:text-slate-700"
                        onClick={() => toggleSort('note_ref')}
                      >
                        Primary Note<SortIcon col="note_ref" />
                      </th>
                      <th className="px-3 py-2.5 text-left text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                        Sub Note
                      </th>
                      <th className="px-3 py-2.5 text-left text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                        Sub-sub Note
                      </th>
                    </>
                  ) : (
                    <th
                      className="px-3 py-2.5 text-left text-[10px] font-bold text-slate-500 uppercase tracking-wider cursor-pointer select-none hover:text-slate-700"
                      onClick={() => toggleSort('note_ref')}
                    >
                      Note<SortIcon col="note_ref" />
                    </th>
                  )}
                  <th className="px-3 py-2.5 text-right text-[10px] font-bold text-slate-500 uppercase tracking-wider cursor-pointer select-none hover:text-slate-700" onClick={() => toggleSort('opening')}>
                    Opening<SortIcon col="opening" />
                  </th>
                  <th className="px-3 py-2.5 text-right text-[10px] font-bold text-slate-500 uppercase tracking-wider cursor-pointer select-none hover:text-slate-700" onClick={() => toggleSort('dr')}>
                    Dr<SortIcon col="dr" />
                  </th>
                  <th className="px-3 py-2.5 text-right text-[10px] font-bold text-slate-500 uppercase tracking-wider cursor-pointer select-none hover:text-slate-700" onClick={() => toggleSort('cr')}>
                    Cr<SortIcon col="cr" />
                  </th>
                  <th className="px-3 py-2.5 text-center text-[10px] font-bold text-slate-500 uppercase tracking-wider">Status</th>
                  <th className="px-3 py-2.5 text-center text-[10px] font-bold text-slate-500 uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map(row => {
                  const isEditing = editingId === row.ledger_id;
                  const isSelected = selected.has(row.ledger_id);
                  const editableNoteRefs = Object.keys(noteLabels).sort((a, b) =>
                    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
                  );
                  const editRowOptions = editState.note_ref
                    ? (noteRowCatalogByRef[editState.note_ref]?.rows ?? [])
                    : [];
                  const resolvedPrimary = standard === 'ind_as' ? resolveIndAsPrimaryFromRow(row) : null;
                  const resolvedSub = resolvedPrimary
                    ? resolvedPrimary.subNotes.find(sub => sub.key === row.note_section)
                      || resolvedPrimary.subNotes[0]
                    : null;
                  const resolvedRow = resolvedSub
                    ? resolvedSub.rows.find(subRow => subRow.rowKey === row.note_row_key)
                    : null;

                  return (
                    <tr
                      key={row.ledger_id}
                      className={`transition-colors ${isSelected ? 'bg-teal-50/50' : 'hover:bg-slate-50/70'} ${!row.is_mapped ? 'bg-red-50/30 hover:bg-red-50/50' : ''}`}
                    >
                      {/* Checkbox */}
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(row.ledger_id)}
                          className="rounded border-slate-300"
                        />
                      </td>

                      {/* Ledger name */}
                      <td className="px-3 py-2 font-medium text-slate-800 max-w-[200px]">
                        <div className="truncate">{row.ledger}</div>
                        {row.has_custom && (
                          <div className="flex items-center gap-1 mt-0.5">
                            <Sparkles className="w-2.5 h-2.5 text-amber-500" />
                            <span className="text-[9px] text-amber-600 font-medium">Custom override</span>
                          </div>
                        )}
                      </td>

                      {/* Tally Group */}
                      <td className="px-3 py-2 text-slate-500">
                        <div className="truncate max-w-[140px]">{row.group || '\u2014'}</div>
                        {row.primary_group && row.primary_group !== row.group && (
                          <div className="text-[9px] text-slate-400 truncate">{row.primary_group}</div>
                        )}
                      </td>

                      {/* Note Ref / Hierarchy */}
                      {standard === 'ind_as' ? (
                        <>
                          <td className="px-3 py-2 align-top">
                            {isEditing ? (
                              <select
                                value={editState.primary_note_key}
                                onChange={(e) => {
                                  const selectedPrimaryKey = e.target.value;
                                  const selectedPrimary = indAsPrimaryByKey[selectedPrimaryKey];
                                  const defaultSub = selectedPrimary?.subNotes[0];
                                  setEditState((s) => ({
                                    ...s,
                                    primary_note_key: selectedPrimaryKey,
                                    sub_note_key: defaultSub?.key || '',
                                    note_ref: selectedPrimary?.noteRef || '',
                                    statement: selectedPrimary?.statement || 'balance_sheet',
                                    sign: selectedPrimary?.sign ?? 1,
                                    note_identifier: selectedPrimary?.identifier || '',
                                    note_section: defaultSub?.key && defaultSub.key !== MAIN_SUB_NOTE_KEY ? defaultSub.key : '',
                                    note_row_key: '',
                                    note_row_label: '',
                                  }));
                                }}
                                className="h-7 px-2 rounded border border-teal-300 text-[11px] bg-white min-w-[260px] w-full"
                              >
                                <option value="">- Select primary note -</option>
                                {indAsPrimaryOptions.map(primary => (
                                  <option key={primary.key} value={primary.key}>
                                    {(primary.statement === 'balance_sheet' ? 'BS' : 'P&L')} | {primary.label} (Note {primary.noteRef})
                                  </option>
                                ))}
                              </select>
                            ) : row.note_ref ? (
                              <div className="space-y-0.5">
                                <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 font-bold text-[10px] inline-block">
                                  {row.note_ref}
                                </span>
                                <div className="text-[9px] text-slate-600 leading-tight max-w-[260px]">
                                  {resolvedPrimary?.label || (noteLabels[row.note_ref]?.replace(`Note ${row.note_ref} \u2014 `, '')?.replace(`Note ${row.note_ref} - `, '') ?? '')}
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-300 italic text-[10px]">{'\u2014'}</span>
                            )}
                          </td>

                          <td className="px-3 py-2 align-top">
                            {isEditing ? (
                              <select
                                value={editState.sub_note_key}
                                onChange={(e) => {
                                  const selectedSubKey = e.target.value;
                                  setEditState((s) => ({
                                    ...s,
                                    sub_note_key: selectedSubKey,
                                    note_section: selectedSubKey && selectedSubKey !== MAIN_SUB_NOTE_KEY ? selectedSubKey : '',
                                    note_row_key: '',
                                    note_row_label: '',
                                  }));
                                }}
                                className="h-7 px-2 rounded border border-cyan-200 text-[11px] bg-white min-w-[220px] w-full"
                                disabled={!activeEditPrimary || activeEditSubNotes.length === 0}
                              >
                                <option value="">{activeEditPrimary ? '- Select sub note -' : 'Select primary first'}</option>
                                {activeEditSubNotes.map(sub => (
                                  <option key={sub.key} value={sub.key}>{sub.label}</option>
                                ))}
                              </select>
                            ) : resolvedSub ? (
                              <button
                                type="button"
                                onClick={() => {
                                  if (!resolvedPrimary) return;
                                  openSubNotePopup(resolvedPrimary, resolvedSub);
                                }}
                                className="text-left text-[10px] text-cyan-700 leading-tight max-w-[240px] hover:text-cyan-800 hover:underline underline-offset-2"
                                title="Show mapped ledgers for this sub note"
                              >
                                {resolvedSub.label}
                              </button>
                            ) : (
                              <span className="text-slate-300 italic text-[10px]">{'\u2014'}</span>
                            )}
                          </td>

                          <td className="px-3 py-2 align-top">
                            {isEditing ? (
                              <select
                                value={editState.note_row_key}
                                onChange={(e) => {
                                  const selectedKey = e.target.value;
                                  const selectedRow = activeEditRows.find(opt => opt.rowKey === selectedKey);
                                  setEditState((s) => ({
                                    ...s,
                                    note_row_key: selectedKey,
                                    note_row_label: selectedRow?.rowLabel || '',
                                    note_section: selectedRow?.sectionKey || (s.sub_note_key !== MAIN_SUB_NOTE_KEY ? s.sub_note_key : ''),
                                  }));
                                }}
                                className="h-7 px-2 rounded border border-indigo-200 text-[11px] bg-white min-w-[260px] w-full"
                                disabled={!activeEditSubNote || activeEditRows.length === 0}
                              >
                                <option value="">Select sub-sub note (optional)</option>
                                {activeEditRows.map(opt => (
                                  <option key={opt.rowKey} value={opt.rowKey}>{opt.rowLabel}</option>
                                ))}
                              </select>
                            ) : (resolvedRow || row.note_row_key) ? (
                              <div className="text-[10px] text-indigo-700 leading-tight max-w-[280px]">
                                {resolvedRow?.rowLabel || row.note_row_label || row.note_row_key}
                              </div>
                            ) : (
                              <span className="text-slate-300 italic text-[10px]">{'\u2014'}</span>
                            )}
                          </td>
                        </>
                      ) : (
                        <td className="px-3 py-2">
                          {isEditing ? (
                            <div className="space-y-1.5">
                              <select
                                value={editState.note_ref}
                                onChange={(e) => {
                                  const selectedRef = e.target.value;
                                  const noteCfg = noteRowCatalogByRef[selectedRef];
                                  setEditState((s) => ({
                                    ...s,
                                    note_ref: selectedRef,
                                    note_identifier: noteCfg?.note_identifier || (selectedRef ? `INDAS-N${selectedRef}` : ''),
                                    note_section: '',
                                    note_row_key: '',
                                    note_row_label: '',
                                  }));
                                }}
                                className="h-7 px-2 rounded border border-teal-300 text-[11px] bg-white w-56"
                              >
                                <option value="">- Select note -</option>
                                {editableNoteRefs.map(ref => (
                                  <option key={ref} value={ref}>{noteLabels[ref] || `Note ${ref}`}</option>
                                ))}
                              </select>
                              <select
                                value={editState.note_row_key}
                                onChange={(e) => {
                                  const selectedKey = e.target.value;
                                  const selectedRow = editRowOptions.find(opt => opt.row_key === selectedKey);
                                  setEditState((s) => ({
                                    ...s,
                                    note_row_key: selectedKey,
                                    note_row_label: selectedRow?.row_label || '',
                                    note_section: selectedRow?.section_key || '',
                                  }));
                                }}
                                className="h-7 px-2 rounded border border-indigo-200 text-[11px] bg-white w-56"
                                disabled={!editState.note_ref || editRowOptions.length === 0}
                              >
                                <option value="">Auto note-row (optional)</option>
                                {editRowOptions.map(opt => (
                                  <option key={opt.row_key} value={opt.row_key}>{opt.row_label}</option>
                                ))}
                              </select>
                            </div>
                          ) : (
                            row.note_ref ? (
                              <div className="space-y-0.5">
                                <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 font-bold text-[10px]">
                                  {row.note_ref}
                                </span>
                                <div className="text-[9px] text-slate-500 leading-tight max-w-[160px]">
                                  {noteLabels[row.note_ref]?.replace(`Note ${row.note_ref} \u2014 `, '')?.replace(`Note ${row.note_ref} - `, '') ?? ''}
                                </div>
                                {row.note_row_key && (
                                  <div className="text-[9px] text-indigo-600 leading-tight max-w-[180px]">
                                    Row: {row.note_row_label || row.note_row_key}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-300 italic text-[10px]">{'\u2014'}</span>
                            )
                          )}
                        </td>
                      )}
                      {/* Amounts */}
                      <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                        {fmt(asAmount(row.opening))}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-green-700 font-medium">
                        {includeMovements ? fmt(asAmount(row.dr)) : '\u2014'}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-red-600 font-medium">
                        {includeMovements ? fmt(asAmount(row.cr)) : '\u2014'}
                      </td>

                      {/* Status */}
                      <td className="px-3 py-2 text-center">
                        {row.has_custom ? (
                          <span title="Custom override"><Sparkles className="w-3.5 h-3.5 text-amber-500 mx-auto" /></span>
                        ) : row.is_mapped ? (
                          <span title="Auto-mapped"><CheckCircle2 className="w-3.5 h-3.5 text-teal-500 mx-auto" /></span>
                        ) : (
                          <span title="Not mapped"><AlertTriangle className="w-3.5 h-3.5 text-red-400 mx-auto" /></span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="px-3 py-2">
                        <div className="flex items-center justify-center gap-1">
                          {isEditing ? (
                            <>
                              <button
                                onClick={saveEdit}
                                disabled={saving || (standard === 'ind_as' ? !editState.primary_note_key : !editState.note_ref)}
                                className="p-1 rounded-md bg-teal-100 text-teal-700 hover:bg-teal-200 disabled:opacity-50"
                                title="Save"
                              >
                                <Check className="w-3 h-3" />
                              </button>
                              <button
                                onClick={() => setEditingId(null)}
                                className="p-1 rounded-md bg-slate-100 text-slate-500 hover:bg-slate-200"
                                title="Cancel"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                onClick={() => openLedgerRegister(row)}
                                className="p-1 rounded-md hover:bg-indigo-50 text-slate-400 hover:text-indigo-600"
                                title="View ledger register"
                              >
                                <Eye className="w-3 h-3" />
                              </button>
                              <button
                                onClick={() => startEdit(row)}
                                className="p-1 rounded-md hover:bg-slate-100 text-slate-400 hover:text-teal-600"
                                title="Edit mapping"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              {row.has_custom && (
                                <button
                                  onClick={() => clearOverride(row.ledger_id)}
                                  className="p-1 rounded-md hover:bg-red-50 text-slate-400 hover:text-red-500"
                                  title="Clear custom override (revert to auto)"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {subNotePopup && (
        <div className="fixed inset-0 z-[1090] flex items-center justify-center p-4">
          <button
            className="absolute inset-0 bg-slate-900/40"
            onClick={closeSubNotePopup}
            aria-label="Close sub note popup"
          />
          <div className="relative w-[min(96vw,1100px)] max-h-[88vh] bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-800">Sub Note Ledger Details</h3>
                <p className="text-[11px] text-slate-500">
                  {(subNotePopup.statement === 'balance_sheet' ? 'BS' : 'P&L')} | Note {subNotePopup.noteRef} | {subNotePopup.primaryLabel}
                </p>
                <p className="text-[11px] text-cyan-700 font-medium mt-0.5">
                  Sub note: {subNotePopup.subLabel}
                </p>
              </div>
              <button
                onClick={closeSubNotePopup}
                className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-3 border-b border-slate-100 grid grid-cols-2 md:grid-cols-5 gap-2 bg-slate-50/50">
              <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                <p className="text-[10px] text-slate-500">Ledgers</p>
                <p className="text-xs font-semibold text-slate-800">{subNotePopupRows.length}</p>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                <p className="text-[10px] text-slate-500">Opening Total</p>
                <p className="text-xs font-semibold text-slate-800">{fmt(subNotePopupTotals.opening)}</p>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                <p className="text-[10px] text-slate-500">Dr Total</p>
                <p className="text-xs font-semibold text-emerald-700">{includeMovements ? fmt(subNotePopupTotals.dr) : '-'}</p>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                <p className="text-[10px] text-slate-500">Cr Total</p>
                <p className="text-xs font-semibold text-rose-700">{includeMovements ? fmt(subNotePopupTotals.cr) : '-'}</p>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                <p className="text-[10px] text-slate-500">Closing Total</p>
                <p className="text-xs font-semibold text-slate-800">{fmt(subNotePopupTotals.closing)}</p>
              </div>
            </div>

            {!includeMovements && (
              <div className="px-4 py-2 text-[11px] text-amber-700 bg-amber-50 border-b border-amber-100">
                Movement values are not loaded. Click <span className="font-semibold">Load Movements</span> on the mapping page to see Dr/Cr values.
              </div>
            )}

            <div className="flex-1 overflow-auto">
              {subNotePopupRows.length === 0 ? (
                <div className="py-16 text-center text-sm text-slate-500">
                  No ledgers are currently mapped to this sub note.
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500 sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-semibold">Ledger</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Group</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Opening</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Dr</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Cr</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Net</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Closing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {subNotePopupRows.map((row) => (
                      <tr key={row.ledger_id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 text-slate-800 font-medium">{row.ledger}</td>
                        <td className="px-3 py-2.5 text-slate-600">{row.group || '-'}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">{fmt(asAmount(row.opening))}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">{includeMovements ? fmt(asAmount(row.dr)) : '-'}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-rose-700">{includeMovements ? fmt(asAmount(row.cr)) : '-'}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">{includeMovements ? fmt(asAmount(row.net)) : '-'}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-800">{fmt(asAmount(row.closing))}</td>
                      </tr>
                    ))}
                    <tr className="bg-slate-50/70 border-t border-slate-200">
                      <td className="px-3 py-2.5 text-slate-800 font-bold" colSpan={2}>Total</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-900 font-bold">{fmt(subNotePopupTotals.opening)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-emerald-800 font-bold">{includeMovements ? fmt(subNotePopupTotals.dr) : '-'}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-rose-800 font-bold">{includeMovements ? fmt(subNotePopupTotals.cr) : '-'}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-900 font-bold">{includeMovements ? fmt(subNotePopupTotals.net) : '-'}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-900 font-bold">{fmt(subNotePopupTotals.closing)}</td>
                    </tr>
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {ledgerPopupOpen && (
        <div className="fixed inset-0 z-[1100] flex items-center justify-center p-4">
          <button
            className="absolute inset-0 bg-slate-900/45"
            onClick={closeLedgerRegister}
            aria-label="Close ledger popup"
          />
          <div className="relative w-[min(96vw,1200px)] max-h-[88vh] bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-800">
                  Ledger Register{ledgerPopupData?.ledger?.name ? ` - ${ledgerPopupData.ledger.name}` : ''}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Tally-style voucher view with running balance
                </p>
              </div>
              <button
                onClick={closeLedgerRegister}
                className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {ledgerPopupData && (
              <div className="px-4 py-3 border-b border-slate-100 grid grid-cols-2 md:grid-cols-4 gap-2 bg-slate-50/50">
                <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                  <p className="text-[10px] text-slate-500">Opening</p>
                  <p className="text-xs font-semibold text-slate-800">{fmt(ledgerPopupData.totals.opening_for_range)}</p>
                </div>
                <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                  <p className="text-[10px] text-slate-500">Total Dr</p>
                  <p className="text-xs font-semibold text-emerald-700">{fmt(ledgerPopupData.totals.dr_amount)}</p>
                </div>
                <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                  <p className="text-[10px] text-slate-500">Total Cr</p>
                  <p className="text-xs font-semibold text-rose-700">{fmt(ledgerPopupData.totals.cr_amount)}</p>
                </div>
                <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                  <p className="text-[10px] text-slate-500">Closing</p>
                  <p className="text-xs font-semibold text-slate-800">
                    {fmt(Math.abs(ledgerPopupData.totals.closing_for_range))} {ledgerPopupData.totals.closing_for_range >= 0 ? 'Dr' : 'Cr'}
                  </p>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-auto">
              {ledgerPopupLoading ? (
                <div className="py-16 flex items-center justify-center text-sm text-slate-500 gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  Loading ledger register...
                </div>
              ) : ledgerPopupError ? (
                <div className="py-16 text-center text-sm text-red-600">{ledgerPopupError}</div>
              ) : !ledgerPopupData || ledgerPopupData.items.length === 0 ? (
                <div className="py-16 text-center text-sm text-slate-500">No entries found for this ledger.</div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500 sticky top-0">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-semibold">Date</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Voucher</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Type</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Particulars</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Narration</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Dr</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Cr</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ledgerPopupData.items.map((item) => (
                      <tr key={item.line_id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{formatDate(item.voucher_date)}</td>
                        <td className="px-3 py-2.5 font-medium text-indigo-700 whitespace-nowrap">
                          <a href={`/vouchers/${item.voucher_id}`} target="_blank" rel="noreferrer" className="hover:underline">
                            {item.voucher_number || `#${item.voucher_id}`}
                          </a>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{item.voucher_type || '-'}</td>
                        <td className="px-3 py-2.5 text-slate-700 min-w-[220px]">{item.particulars || item.party_name || '-'}</td>
                        <td className="px-3 py-2.5 text-slate-500 max-w-[260px] truncate">{item.narration || '-'}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">
                          {item.dr_amount ? fmt(item.dr_amount) : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-rose-700">
                          {item.cr_amount ? fmt(item.cr_amount) : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums font-medium text-slate-800 whitespace-nowrap">
                          {fmt(Math.abs(item.running_balance))} {item.running_side}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50/60 flex items-center justify-between">
              <div className="text-[11px] text-slate-600">
                {ledgerPopupTotal} entries
                {ledgerPopupData ? ` | Page ${ledgerPopupPage} of ${ledgerPopupTotalPages}` : ''}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => gotoLedgerRegisterPage(ledgerPopupPage - 1)}
                  disabled={ledgerPopupLoading || ledgerPopupPage <= 1 || !ledgerPopupData}
                  className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-white disabled:opacity-40"
                >
                  Prev
                </button>
                <button
                  onClick={() => gotoLedgerRegisterPage(ledgerPopupPage + 1)}
                  disabled={ledgerPopupLoading || ledgerPopupPage >= ledgerPopupTotalPages || !ledgerPopupData}
                  className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-white disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Auto-mapping legend */}
      <div className="text-[10px] text-slate-400 flex items-center gap-4">
        <span className="flex items-center gap-1"><CheckCircle2 className="w-3 h-3 text-teal-500" /> Auto-mapped by Tally group hierarchy</span>
        <span className="flex items-center gap-1"><Sparkles className="w-3 h-3 text-amber-500" /> Custom override (takes priority over auto)</span>
        <span className="flex items-center gap-1"><AlertTriangle className="w-3 h-3 text-red-400" /> Unmapped (enter manually or set override)</span>
      </div>
    </div>
  );
}





