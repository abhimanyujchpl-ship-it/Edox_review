import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Badge, Card, GridTable } from '../components/Ui';
import { apiDelete, apiGet, apiPatch, apiPost } from '../lib/api';
import { get26asApiBase, get26asApiBases, set26asApiBase } from '../lib/apiBase';
import { formatInr, getShowAmountDecimals, onAmountDecimalPreferenceChange, setShowAmountDecimals } from '../lib/currency';
import DataIngestionPage from '../tdsIsolated/pages/DataIngestionPage';

type Dashboard = {
  totalClients: number;
  clientsPending26AS: number;
  clientsPendingBooks: number;
  reconciliationInProgress: number;
  completed: number;
  highRiskMismatches: number;
  total26AS: number;
  totalBooks: number;
  recentActivity: Array<{ action: string; createdAt: string; entityName: string }>;
};

type Client = { id: string; pan: string; name: string; entityType: string; status: string; archived: boolean };
type ClientYear = {
  id: string;
  clientId: string;
  financialYear: string;
  assessmentYear: string;
  status: string;
  locked?: boolean;
  createdAt?: string;
  updatedAt?: string;
};
type Mismatch = { id: string; type: string; riskLevel: string; status: string; reviewed: boolean; ignored: boolean };
type UploadedDocument = {
  id: string;
  clientId: string;
  clientYearId: string;
  name: string;
  type: string;
  sourceTag: string;
  fileSize: number;
  createdAt: string;
};

type SaveSummarySortDir = 'asc' | 'desc';
type Save26asSummarySortBy = 'part' | 'name' | 'tan' | 'section' | 'transaction_date' | 'amount' | 'tax' | 'deposited';
type BooksSaveSummaryCategory = 'new' | 'modified' | 'deleted' | 'duplicate' | 'invalid';
type SaveBooksSummarySortBy = 'row' | 'category' | 'status' | 'accounting_date' | 'voucher_type' | 'invoice_no' | 'party_name' | 'pan' | 'invoice_total' | 'tds_payable' | 'tds_receivable';

type Save26asSummaryRow = {
  row_no: number;
  part: string;
  name: string;
  tan: string;
  section_code: string;
  transaction_date: string;
  booking_date: string;
  booking_status: string;
  amount: number;
  tax_value: number;
  deposited: number;
  remarks: string;
};

type SaveBooksSummaryRow = {
  local_id: string;
  row_no: number;
  category: BooksSaveSummaryCategory;
  row_status: string;
  saveable: boolean;
  status: 'Valid' | 'Invalid';
  selected: boolean;
  accounting_date: string;
  voucher_type: string;
  voucher_no: string;
  invoice_date: string;
  invoice_no: string;
  party_name: string;
  party_pan: string;
  party_tan: string;
  taxable_value: number;
  gst_amount: number;
  other: number;
  total_invoice_amount: number;
  tds_payable_amount: number;
  tds_receivable_amount: number;
  narration: string;
  error_text: string;
  changed_fields: string[];
  validation_errors: string[];
  existing_id: string | null;
  record_key: string;
  existing_data: Record<string, unknown>;
  new_data: Record<string, unknown>;
  row_payload: Record<string, unknown>;
};

const SELECTED_COMPANY_KEY = 'selected_company_id';
const SELECTED_COMPANY_NAME_KEY = 'selected_company_name';
const SELECTED_COMPANY_PAN_KEY = 'selected_company_pan';
const SELECTED_COMPANY_EVENT = 'selected-company-id-change';
const DEFAULT_PLACEHOLDER_PAN = 'ABCDE1234F';
const ACTIVE_CLIENT_YEAR_KEY = 'taxlens_26as_active_client_year_id';
const ACTIVE_FINANCIAL_YEAR_KEY = 'taxlens_26as_active_financial_year';

function rememberActiveClientYear(year: ClientYear | null) {
  if (!year) return;
  localStorage.setItem(ACTIVE_CLIENT_YEAR_KEY, String(year.id || ''));
  localStorage.setItem(ACTIVE_FINANCIAL_YEAR_KEY, normalizeFinancialYear(year.financialYear || ''));
}

function resolvePreferredClientYear(years: ClientYear[]) {
  if (!years.length) return null;
  const activeId = String(localStorage.getItem(ACTIVE_CLIENT_YEAR_KEY) || '');
  if (activeId) {
    const byId = years.find((year) => String(year.id || '') === activeId);
    if (byId) return byId;
  }
  const activeFy = normalizeFinancialYear(localStorage.getItem(ACTIVE_FINANCIAL_YEAR_KEY) || '');
  if (activeFy) {
    const byFy = years.find((year) => normalizeFinancialYear(year.financialYear || '') === activeFy);
    if (byFy) return byFy;
  }
  const sorted = [...years].sort((left, right) => Number(String(left.financialYear || '0').slice(0, 4)) - Number(String(right.financialYear || '0').slice(0, 4)));
  return sorted[0] || years[0];
}

function normalizePanValue(value: unknown) {
  return String(value ?? '').trim().toUpperCase();
}

function resolvePreferredPan(...values: unknown[]) {
  for (const value of values) {
    const pan = normalizePanValue(value);
    if (pan && pan !== DEFAULT_PLACEHOLDER_PAN) return pan;
  }
  return '';
}

function moduleApiUrl(path: string) {
  return `${get26asApiBase()}${path}`;
}

function getEntityContext() {
  const fromGlobal = (globalThis as any).__TAXLENS_26AS_ENTITY__;
  const rawId = localStorage.getItem(SELECTED_COMPANY_KEY);
  const cachedName = localStorage.getItem(SELECTED_COMPANY_NAME_KEY);
  const cachedPan = localStorage.getItem(SELECTED_COMPANY_PAN_KEY);
  const parsedId = rawId ? Number(rawId) : null;
  const localId = parsedId && Number.isInteger(parsedId) && parsedId > 0 ? parsedId : null;
  const id = localId ?? fromGlobal?.id ?? null;
  const name = (fromGlobal?.id === id ? fromGlobal?.name : null) || cachedName || null;
  const pan = resolvePreferredPan((fromGlobal?.id === id ? fromGlobal?.pan : null), cachedPan) || null;
  return { id, name, pan };
}

function currentFinancialYear() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const start = month >= 4 ? year : year - 1;
  const endShort = String((start + 1) % 100).padStart(2, '0');
  return `${start}-${endShort}`;
}

function assessmentYearFromFinancialYear(financialYear: string) {
  const parts = financialYear.split('-');
  const start = Number(parts[0]);
  if (!Number.isFinite(start)) return '2026-27';
  const ayStart = start + 1;
  const ayEndShort = String((ayStart + 1) % 100).padStart(2, '0');
  return `${ayStart}-${ayEndShort}`;
}

function buildFinancialYearOptions(count = 8) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const currentStart = month >= 4 ? year : year - 1;
  const options: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const start = currentStart - i;
    options.push(`${start}-${String((start + 1) % 100).padStart(2, '0')}`);
  }
  return options;
}
function buildFinancialYearOptionsFrom(startYear = 2020, futureYears = 2) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const currentStart = month >= 4 ? year : year - 1;
  const endYear = Math.max(currentStart + futureYears, startYear);
  const options: string[] = [];
  for (let start = startYear; start <= endYear; start += 1) {
    options.push(`${start}-${String((start + 1) % 100).padStart(2, '0')}`);
  }
  return options;
}

function normalizeFinancialYear(value: string) {
  const raw = String(value || '').trim();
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

function dedupeClientYears(rows: ClientYear[]) {
  const byScope = new Map<string, ClientYear>();
  rows.forEach((row) => {
    const financialYear = normalizeFinancialYear(row.financialYear);
    const key = `${row.clientId}::${financialYear}`;
    const existing = byScope.get(key);
    if (!existing) {
      byScope.set(key, { ...row, financialYear });
      return;
    }
    const existingTs = String(existing.updatedAt || existing.createdAt || '');
    const rowTs = String((row as any).updatedAt || (row as any).createdAt || '');
    if (rowTs > existingTs) {
      byScope.set(key, { ...row, financialYear });
    }
  });
  return Array.from(byScope.values());
}

function fmt(n: number) {
  return formatInr(n);
}
function fmtNumber(n: number) {
  return new Intl.NumberFormat('en-IN').format(Math.round(n || 0));
}
function compactYearRange(value: string) {
  const match = String(value || '').match(/^(\d{4})-(\d{4})$/);
  if (!match) return value;
  return `${match[1]}-${match[2].slice(-2)}`;
}
function friendlyColumn(column: string) {
  const source = String(column || '');
  const prefix = source.startsWith('parent_') ? 'Parent ' : source.startsWith('child_') ? 'Child ' : '';
  const raw = source.replace(/^parent_/, '').replace(/^child_/, '');
  return `${prefix}${raw.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())}`;
}

function stableNumericScopeId(seed: string) {
  let hash = 0;
  const text = String(seed || '');
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

function buildIsolatedTdsCompanyId(entityId: unknown, clientId: string) {
  const parsedEntityId = Number(entityId || 0);
  if (Number.isFinite(parsedEntityId) && parsedEntityId > 0) {
    return 260000000 + parsedEntityId;
  }
  return 260000000 + (stableNumericScopeId(clientId || '26as-default') % 100000000);
}

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
function toErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  return 'Unexpected error';
}
function isNotFoundHttpError(error: unknown) {
  const message = toErrorMessage(error);
  return message.includes('(404)') || /not found/i.test(message);
}

function csvCell(value: unknown) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function triggerDownload(fileName: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

function exportRowsAsExcelCsv(fileName: string, headers: string[], rows: Array<Array<unknown>>) {
  const csv = [
    headers.map(csvCell).join(','),
    ...rows.map((row) => row.map(csvCell).join(','))
  ].join('\n');
  triggerDownload(fileName, new Blob([csv], { type: 'text/csv;charset=utf-8' }));
}

const BOOKS_PREVIEW_COLUMNS: Array<{ key: string; label: string }> = [
  { key: '_row_no', label: 'Row' },
  { key: 'accounting_date', label: 'Accounting Date' },
  { key: 'voucher_type', label: 'Voucher Type' },
  { key: 'voucher_no', label: 'Voucher No' },
  { key: 'invoice_date', label: 'Invoice Date' },
  { key: 'invoice_no', label: 'Invoice No' },
  { key: 'party_name', label: 'Party Name' },
  { key: 'party_pan', label: 'PAN' },
  { key: 'party_tan', label: 'TAN' },
  { key: 'taxable_value', label: 'Taxable' },
  { key: 'gst_amount', label: 'GST' },
  { key: 'other', label: 'Other' },
  { key: 'total_invoice_amount', label: 'Invoice Total' },
  { key: 'tds_payable_amount', label: 'TDS Payable' },
  { key: 'tds_receivable_amount', label: 'TDS Receivable' },
  { key: '_errors', label: 'Errors' }
];

const BOOKS_NUMERIC_FIELDS = new Set([
  'taxable_value',
  'gst_amount',
  'other',
  'total_invoice_amount',
  'tds_payable_amount',
  'tds_receivable_amount'
]);

const BOOKS_EDITABLE_FIELDS = [
  'accounting_date',
  'voucher_type',
  'voucher_no',
  'invoice_date',
  'invoice_no',
  'party_name',
  'party_pan',
  'party_tan',
  'party_accounts_classification',
  'party_head_classification',
  'books_ledger_name',
  'expense_accounts_classification',
  'expense_head_classification',
  'taxable_value',
  'gst_amount',
  'other',
  'total_invoice_amount',
  'tds_payable_amount',
  'tds_receivable_amount',
  'narration'
];

const BOOKS_SUMMARY_FIELD_LABELS: Record<string, string> = {
  accounting_date: 'Accounting Date',
  voucher_type: 'Voucher Type',
  voucher_no: 'Voucher No',
  invoice_date: 'Invoice Date',
  invoice_no: 'Invoice No',
  party_name: 'Party Name',
  party_pan: 'PAN',
  party_tan: 'TAN',
  party_accounts_classification: 'Party A/cs Classification',
  party_head_classification: 'Party Head Classification',
  books_ledger_name: 'Books Ledger Name',
  expense_accounts_classification: 'Expense A/cs Classification',
  expense_head_classification: 'Expense Head Classification',
  taxable_value: 'Taxable',
  gst_amount: 'GST',
  other: 'Other',
  total_invoice_amount: 'Invoice Total',
  tds_payable_amount: 'TDS Payable',
  tds_receivable_amount: 'TDS Receivable',
  narration: 'Narration'
};

function normalizeBooksPreviewRow(row: any, index: number) {
  return {
    ...row,
    _local_id: String(row?._local_id || `books-row-${Date.now()}-${index + 1}`),
    _row_no: Number(row?._row_no || index + 1),
    _row_deleted: Boolean(row?._row_deleted),
    _is_valid: row?._is_valid !== false,
    _errors: Array.isArray(row?._errors) ? row._errors : []
  };
}

function stripBooksPreviewUiRow(row: any) {
  const payload: Record<string, unknown> = {};
  BOOKS_EDITABLE_FIELDS.forEach((field) => {
    payload[field] = row?.[field] ?? '';
  });
  return payload;
}

function saveCategoryLabel(category: BooksSaveSummaryCategory) {
  if (category === 'new') return 'New';
  if (category === 'modified') return 'Modified';
  if (category === 'deleted') return 'Deleted';
  if (category === 'duplicate') return 'Duplicate';
  return 'Invalid';
}

function booksSummaryFieldLabel(field: string) {
  return BOOKS_SUMMARY_FIELD_LABELS[field] || friendlyColumn(field);
}

function IsolatedTdsWorkspace({ companyId, companyName }: { companyId: number; companyName: string }) {
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const scopeKey = '__TAXLENS_26AS_TDS_SCOPE__';
    (globalThis as any)[scopeKey] = {
      companyId,
      companyName,
      source: 'taxlens-26as'
    };
    setReady(true);
    return () => {
      if ((globalThis as any)[scopeKey]) delete (globalThis as any)[scopeKey];
    };
  }, [companyId, companyName]);

  if (!ready) {
    return <div style={{ padding: 8, color: '#475569', fontSize: 12 }}>Preparing isolated workspace...</div>;
  }

  return <DataIngestionPage key={`isolated-tds-${companyId}`} />;
}

function useClientsYears() {
  const [clients, setClients] = useState<Client[]>([]);
  const [years, setYears] = useState<ClientYear[]>([]);
  const [entityRefreshTick, setEntityRefreshTick] = useState(0);
  async function load() {
    try {
      const entity = getEntityContext();
      let allClients: Client[] = [];
      let allYearsRaw: ClientYear[] = [];
      try { allClients = await apiGet<Client[]>('/clients'); } catch { allClients = []; }
      try { allYearsRaw = await apiGet<ClientYear[]>('/years'); } catch { allYearsRaw = []; }
      const allYears = dedupeClientYears(allYearsRaw);

      if (!entity.id) {
        setClients(allClients);
        setYears(allYears);
        return;
      }
      const entityPan = normalizePanValue(entity.pan);
      const scopedEntityPan = PAN_RE.test(entityPan) ? entityPan : '';

      let selectedClient = allClients.find((client: any) => String((client as any).externalEntityId || '') === String(entity.id));

      if (!selectedClient && entity.name) {
        const byName = allClients.find((client) => String(client.name || '').trim().toLowerCase() === String(entity.name || '').trim().toLowerCase());
        if (byName) {
          selectedClient = byName;
          if (String((byName as any).externalEntityId || '') !== String(entity.id)) {
            try {
              const patched = await apiPatch<Client>(`/clients/${byName.id}`, { externalEntityId: entity.id });
              selectedClient = patched;
            } catch {
              selectedClient = { ...(byName as any), externalEntityId: entity.id } as Client;
            }
          }
        }
      }

      if (!selectedClient && scopedEntityPan) {
        const byPan = allClients.find((client) => normalizePanValue(client.pan) === scopedEntityPan);
        if (byPan) {
          selectedClient = byPan;
          if (String((byPan as any).externalEntityId || '') !== String(entity.id)) {
            try {
              const patched = await apiPatch<Client>(`/clients/${byPan.id}`, { externalEntityId: entity.id });
              selectedClient = patched;
            } catch {
              selectedClient = { ...(byPan as any), externalEntityId: entity.id } as Client;
            }
          }
        }
      }

      if (!selectedClient) {
        selectedClient = await apiPost<Client>('/clients', {
          name: entity.name || `Selected Entity ${entity.id}`,
          pan: scopedEntityPan || '',
          entityType: 'Company',
          contactEmail: '',
          contactPhone: '',
          status: 'Not Started',
          externalEntityId: entity.id
        });
      }

      if (selectedClient && scopedEntityPan && String(selectedClient.pan || '').trim().toUpperCase() !== scopedEntityPan) {
        try {
          selectedClient = await apiPatch<Client>(`/clients/${selectedClient.id}`, { pan: scopedEntityPan });
        } catch {
          selectedClient = { ...selectedClient, pan: scopedEntityPan } as Client;
        }
      }

      const resolvedPan = resolvePreferredPan(scopedEntityPan, selectedClient?.pan);
      if (entity.name) {
        localStorage.setItem(SELECTED_COMPANY_NAME_KEY, entity.name);
        if (resolvedPan) localStorage.setItem(SELECTED_COMPANY_PAN_KEY, resolvedPan);
        else localStorage.removeItem(SELECTED_COMPANY_PAN_KEY);
        (globalThis as any).__TAXLENS_26AS_ENTITY__ = { id: entity.id, name: entity.name, pan: resolvedPan || null };
      } else if (selectedClient?.name) {
        localStorage.setItem(SELECTED_COMPANY_NAME_KEY, selectedClient.name);
        if (resolvedPan) localStorage.setItem(SELECTED_COMPANY_PAN_KEY, resolvedPan);
        else localStorage.removeItem(SELECTED_COMPANY_PAN_KEY);
        (globalThis as any).__TAXLENS_26AS_ENTITY__ = { id: entity.id, name: selectedClient.name, pan: resolvedPan || null };
      }

      const entityYears = allYears.filter((year) => year.clientId === selectedClient!.id);
      setClients([selectedClient]);
      if (entityYears.length === 0) {
        const fy = currentFinancialYear();
        try {
          const createdYear = await apiPost<ClientYear>('/years', {
            clientId: selectedClient.id,
            financialYear: fy,
            assessmentYear: assessmentYearFromFinancialYear(fy),
            status: 'Not Started'
          });
          setYears([createdYear]);
        } catch {
          setYears([]);
        }
        return;
      }

      setYears(entityYears);
    } catch {
      // Keep previous state to avoid blanking selected entity on transient failures.
    }
  }
  useEffect(() => { load(); }, [entityRefreshTick]);
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === SELECTED_COMPANY_KEY) setEntityRefreshTick((x) => x + 1);
    }
    function onSelectedCompanyChanged() {
      setEntityRefreshTick((x) => x + 1);
    }
    function onEntityChanged() {
      setEntityRefreshTick((x) => x + 1);
    }
    window.addEventListener('storage', onStorage);
    window.addEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChanged as EventListener);
    window.addEventListener('taxlens-entity-changed', onEntityChanged as EventListener);
    const interval = window.setInterval(() => {
      const current = localStorage.getItem(SELECTED_COMPANY_KEY);
      const marker = (window as any).__TAXLENS_26AS_LAST_ENTITY__;
      if (current !== marker) {
        (window as any).__TAXLENS_26AS_LAST_ENTITY__ = current;
        setEntityRefreshTick((x) => x + 1);
      }
    }, 1000);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChanged as EventListener);
      window.removeEventListener('taxlens-entity-changed', onEntityChanged as EventListener);
      window.clearInterval(interval);
    };
  }, []);
  return { clients, years, reload: load };
}

export function TaxHubDashboard() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState('');
  const entity = getEntityContext();
  useEffect(() => {
    (async () => {
      try {
        setData(await apiGet<Dashboard>('/dashboard'));
      } catch {
        setError('Unable to load dashboard. Start compliance_26AS backend at :3210.');
      }
    })();
  }, []);
  if (error) return <Card title="Tax Hub"><p>{error}</p></Card>;
  if (!data) return <Card title="Tax Hub"><p>Loading...</p></Card>;
  const items = [
    ['Selected Entity', entity.name || 'Not Selected'], ['Pending 26AS', data.clientsPending26AS], ['Pending Books', data.clientsPendingBooks], ['In Progress', data.reconciliationInProgress],
    ['Completed', data.completed], ['High Risk', data.highRiskMismatches], ['26AS TDS', fmt(data.total26AS)], ['Books TDS', fmt(data.totalBooks)]
  ];
  return (
    <div className="panel">
      <div className="grid">{items.map(([k, v]) => <Card key={String(k)} title={String(k)} value={String(v)} tone="mint" />)}</div>
      <Card title="Recent Activity"><GridTable columns={['Event', 'Entity', 'At']} rows={data.recentActivity.slice(0, 10).map((x) => ({ Event: x.action, Entity: x.entityName, At: new Date(x.createdAt).toLocaleString() }))} /></Card>
    </div>
  );
}

export function ClientVaultList() {
  const { clients, years, reload } = useClientsYears();
  const entity = getEntityContext();

  const rows = clients.map((c) => {
    const y = years.filter((x) => x.clientId === c.id).slice(-1)[0];
    return { PAN: c.pan, Client: c.name, Entity: c.entityType, FY: y?.financialYear || '-', AY: y?.assessmentYear || '-', Status: y?.status || c.status };
  });

  return (
    <div className="panel">
      <Card title="Entity Sync">
        <p>26AS uses the global top-bar selected entity.</p>
        <p><strong>Current Entity:</strong> {entity.name || 'No entity selected'}</p>
        <button onClick={reload}>Refresh Entity Sync</button>
      </Card>
      <Card title="Entity Mapping"><GridTable columns={['PAN', 'Client', 'Entity', 'FY', 'AY', 'Status']} rows={rows} /></Card>
    </div>
  );
}

export function PortalSync() {
  const { clients, years } = useClientsYears();
  const [clientId, setClientId] = useState('');
  const [clientYearId, setClientYearId] = useState('');
  const [financialYear, setFinancialYear] = useState(currentFinancialYear());
  const [portalType, setPortalType] = useState<'TRACES' | 'IT_PORTAL'>('TRACES');
  const [pan, setPan] = useState('');
  const [password, setPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [saveCredentials, setSaveCredentials] = useState(false);
  const [otp, setOtp] = useState('');
  const [captcha, setCaptcha] = useState('');
  const [session, setSession] = useState<any>(null);
  const [automationRun, setAutomationRun] = useState<any>(null);
  const [history, setHistory] = useState<{ sessions: any[]; history: any[]; audit: any[] }>({ sessions: [], history: [], audit: [] });
  const [records, setRecords] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [search, setSearch] = useState('');
  const [filterTan, setFilterTan] = useState('');
  const [filterSection, setFilterSection] = useState('');
  const [stateMsg, setStateMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [sourceFile, setSourceFile] = useState<any>(null);
  const fyOptions = Array.from(new Set([
    ...buildFinancialYearOptions(20),
    ...years.filter((y) => y.clientId === clientId).map((y) => y.financialYear)
  ]));

  useEffect(() => {
    if (!clients.length) {
      setClientId('');
      return;
    }
    setClientId((current) => (clients.some((client) => client.id === current) ? current : clients[0].id));
  }, [clients]);

  useEffect(() => {
    setBooksShowDecimals(getShowAmountDecimals());
    return onAmountDecimalPreferenceChange((show) => setBooksShowDecimals(show));
  }, []);
  useEffect(() => {
    const y = years.find((x) => x.clientId === clientId && x.financialYear === financialYear) || years.find((x) => x.clientId === clientId);
    if (y) {
      setClientYearId(y.id);
      setFinancialYear(y.financialYear);
    }
  }, [clientId, years]);
  useEffect(() => {
    const c = clients.find((x) => x.id === clientId);
    if (c) setPan(c.pan || '');
  }, [clientId, clients]);

  const selectedClient = clients.find((x) => x.id === clientId);
  const selectedYear = years.find((x) => x.id === clientYearId);
  const assessmentYear = assessmentYearFromFinancialYear(financialYear);

  async function ensureClientYearForSelectedFY() {
    if (!clientId) return '';
    const existing = years.find((y) => y.clientId === clientId && y.financialYear === financialYear);
    if (existing) return existing.id;
    const created = await apiPost<ClientYear>('/years', {
      clientId,
      financialYear,
      assessmentYear: assessmentYearFromFinancialYear(financialYear),
      status: 'Not Started'
    });
    setClientYearId(created.id);
    return created.id;
  }

  async function loadHistoryAndPreview(nextPage = page) {
    const [h, p] = await Promise.all([
      apiGet<{ sessions: any[]; history: any[]; audit: any[] }>('/portal/form26as/history'),
      apiGet<{ rows: any[]; total: number }>(`/portal/form26as/preview?page=${nextPage}&pageSize=${pageSize}&sortBy=${encodeURIComponent(sortBy)}&sortOrder=${sortOrder}&search=${encodeURIComponent(search)}&financial_year=${encodeURIComponent(financialYear)}&entity_id=${encodeURIComponent(String(getEntityContext().id || ''))}&tan=${encodeURIComponent(filterTan)}&section_code=${encodeURIComponent(filterSection)}`)
    ]);
    setHistory(h);
    setRecords(p.rows);
    setTotal(p.total);
  }
  useEffect(() => {
    loadHistoryAndPreview().catch(() => setStateMsg('Unable to load portal sync history.'));
  }, [page, pageSize, sortBy, sortOrder]);

  async function startSync() {
    if (!selectedClient) {
      setStateMsg('Select entity first.');
      return;
    }
    if (!PAN_RE.test(pan.trim().toUpperCase())) {
      setStateMsg('Enter a valid PAN before starting sync.');
      return;
    }
    if (!consent) {
      setStateMsg('Consent is required before login.');
      return;
    }
    setBusy(true);
    try {
      const ensuredClientYearId = await ensureClientYearForSelectedFY();
      const started = await apiPost<any>('/portal/form26as/sync/start', {
        entity_id: getEntityContext().id || selectedClient.id,
        entity_name: selectedClient.name,
        client_id: selectedClient.id,
        pan: pan.toUpperCase(),
        financial_year: financialYear,
        portal_type: portalType,
        password,
        save_credentials: saveCredentials
      });
      setSession(started);
      let run: any = null;
      try {
        run = await apiPost<any>('/portal/form26as/automation/start', {
          session_id: started.id,
          portal_type: portalType,
          pan: pan.toUpperCase(),
          password,
          financial_year: financialYear,
          assessment_year: assessmentYear
        });
        setAutomationRun(run);
      } catch (automationError) {
        setAutomationRun(null);
        setStateMsg(`Sync started. Automation launch failed: ${toErrorMessage(automationError)}. You can continue via OTP/CAPTCHA/manual upload fallback.`);
      }
      if (ensuredClientYearId) setClientYearId(ensuredClientYearId);
      if (run) setStateMsg(`Sync started. Automation status: ${run.status}.`);
      await loadHistoryAndPreview(1);
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function syncStep(step: 'login' | 'otp' | 'captcha' | 'download') {
    if (!session) return;
    setBusy(true);
    try {
      if (step === 'otp' && automationRun?.id) {
        const nextRun = await apiPost<any>(`/portal/form26as/automation/${automationRun.id}/otp`, { otp });
        setAutomationRun(nextRun);
        setStateMsg(`Automation status: ${nextRun.status}`);
      } else if (step === 'captcha' && automationRun?.id) {
        const nextRun = await apiPost<any>(`/portal/form26as/automation/${automationRun.id}/captcha`, { captcha });
        setAutomationRun(nextRun);
        setStateMsg(`Automation status: ${nextRun.status}`);
      } else {
        const next = await apiPost<any>(`/portal/form26as/sync/${session.id}/step`, { step, otp, captcha });
        setSession(next);
        setStateMsg(`Sync status: ${next.status}`);
      }
      await loadHistoryAndPreview();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function uploadFallback(file: File | null) {
    if (!file || !session) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('source_type', 'Manual Upload');
      const response = await fetch(moduleApiUrl(`/portal/form26as/upload/${session.id}`), { method: 'POST', body: form });
      const parsed = await response.json();
      if (!response.ok) throw new Error(parsed?.error || 'Manual upload failed');
      setStateMsg(`Parsed ${parsed.parsedRows.length} rows from manual upload.`);
      await loadHistoryAndPreview(1);
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function saveBatch() {
    if (!session?.sync_batch_id) return;
    setBusy(true);
    try {
      const result = await apiPost<any>('/portal/form26as/save', { sync_batch_id: session.sync_batch_id });
      setStateMsg(`Saved ${result.recordsSaved} records.`);
      await loadHistoryAndPreview();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function download(format: 'pdf' | 'xlsx') {
    if (!session?.sync_batch_id) return;
    const resp = await fetch(moduleApiUrl(`/portal/form26as/download/${session.sync_batch_id}/${format}`));
    if (!resp.ok) {
      const msg = await resp.text();
      setStateMsg(msg || 'Download failed.');
      return;
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = format === 'pdf' ? `26AS_${financialYear}_${selectedClient?.name || 'ENTITY'}.pdf` : `26AS_${financialYear}_${selectedClient?.name || 'ENTITY'}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    setStateMsg(`Downloaded ${format.toUpperCase()} and saved to document history.`);
  }

  async function loadSourceFile() {
    if (!session?.sync_batch_id) return;
    try {
      const file = await apiGet<any>(`/portal/form26as/source-file/${session.sync_batch_id}`);
      setSourceFile(file);
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }

  async function retrySync() {
    if (!session) return;
    const retried = await apiPost<any>(`/portal/form26as/retry/${session.id}`, { error_message: 'Retry requested by user' });
    setSession(retried);
    setStateMsg('Retry status marked. Continue with login/download steps.');
    await loadHistoryAndPreview();
  }

  async function refreshAutomationStatus() {
    if (!automationRun?.id) return;
    try {
      const s = await apiGet<any>(`/portal/form26as/automation/${automationRun.id}/status`);
      setAutomationRun(s);
      if (s.status === 'Failed') {
        const debugHint = s.debugPath ? ` Debug: ${s.debugPath}` : '';
        setStateMsg(`Automation failed: ${s.error || s.message || 'Unknown error'}.${debugHint} Use Retry Sync or manual upload fallback.`);
      }
      if (String(s?.error || '').toLowerCase().includes('permission denied')) {
        setStateMsg('TRACES blocked direct access (Permission Denied). System switched to fallback path. If still blocked, use Retry Sync or manual upload.');
      }
      if (s.status === 'Preview Ready') {
        setStateMsg(s.message || 'Automation completed and preview is ready.');
        await loadHistoryAndPreview(1);
      }
    } catch {
      // no-op
    }
  }
  useEffect(() => {
    if (!automationRun?.id) return;
    const id = window.setInterval(() => { refreshAutomationStatus(); }, 4000);
    return () => window.clearInterval(id);
  }, [automationRun?.id]);

  async function deleteStoredCredential() {
    if (!session) return;
    await apiDelete(`/portal/form26as/credentials/${session.id}`);
    setStateMsg('Stored credentials deleted.');
  }

  return (
    <div className="panel portal-sync-screen">
      <div className="portal-sync-hero">
        <div className="portal-sync-hero-orb" />
        <h3>Portal Sync Workspace</h3>
        <p>Securely sync Form 26AS, parse records, preview data, and save batches with full auditability.</p>
      </div>
      <Card title="Portal Sync - Simple 26AS Reconciliation">
        <div className="portal-sync-grid">
          <div className="portal-field">
            <label>Entity</label>
            <select value={clientId} onChange={(e) => setClientId(e.target.value)}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          </div>
          <div className="portal-field">
            <label>Financial Year</label>
            <select value={financialYear} onChange={(e) => setFinancialYear(e.target.value)}>{fyOptions.map((fy) => <option key={fy} value={fy}>{fy}</option>)}</select>
          </div>
          <div className="portal-field">
            <label>Assessment Year</label>
            <input value={assessmentYear} readOnly />
          </div>
          <div className="portal-field">
            <label>Portal Selection</label>
            <select value={portalType} onChange={(e) => setPortalType(e.target.value as any)}>
            <option value="TRACES">TRACES Portal</option>
            <option value="IT_PORTAL">Income Tax Portal</option>
            </select>
          </div>
          <div className="portal-field">
            <label>PAN / User ID</label>
            <input placeholder="PAN/User ID" value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} />
          </div>
          <div className="portal-field">
            <label>Password</label>
            <input placeholder="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <label className="portal-check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> Consent before login</label>
          <label className="portal-check"><input type="checkbox" checked={saveCredentials} onChange={(e) => setSaveCredentials(e.target.checked)} /> Save credentials encrypted</label>
        </div>
        <div className="portal-actions-row">
          <button className="btn-primary" onClick={startSync} disabled={busy}>Start Sync</button>
          <button className="btn-secondary" onClick={deleteStoredCredential} disabled={!session}>Delete Stored Credential</button>
        </div>
        <div className="portal-auth-block">
          <div className="portal-field"><label>OTP</label><input placeholder="OTP" value={otp} onChange={(e) => setOtp(e.target.value)} /></div>
          <div className="portal-field"><label>CAPTCHA</label><input placeholder="CAPTCHA" value={captcha} onChange={(e) => setCaptcha(e.target.value)} /></div>
          <div className="portal-actions-row">
            <button className="btn-secondary" onClick={() => syncStep('login')} disabled={!session || busy}>Login</button>
            <button className="btn-secondary" onClick={() => syncStep('otp')} disabled={!session || busy}>Submit OTP</button>
            <button className="btn-secondary" onClick={() => syncStep('captcha')} disabled={!session || busy}>Submit CAPTCHA</button>
            <button className="btn-primary" onClick={() => syncStep('download')} disabled={!session || busy}>Download & Parse</button>
          </div>
          <div className="portal-actions-row">
            <div className="portal-file"><input type="file" onChange={(e) => uploadFallback(e.target.files?.[0] || null)} /></div>
            <button className="btn-warning" onClick={retrySync} disabled={!session}>Retry Sync</button>
          </div>
        </div>
        <p className="portal-message">{stateMsg}</p>
        <div className="portal-badge-row">
          <Badge label={`Portal URL: ${portalType === 'TRACES' ? 'https://www.tdscpc.gov.in' : 'https://www.incometax.gov.in/iec/foportal/'}`} kind="info" />
          <Badge label={`Current Status: ${session?.status || 'Not Started'}`} kind={session?.status === 'Failed' ? 'risk' : 'info'} />
          <Badge label={`Automation: ${automationRun?.status || 'Not Started'}`} kind={automationRun?.status === 'Failed' ? 'risk' : 'info'} />
          {automationRun?.debugPath ? <Badge label={`Debug saved`} kind="warn" /> : null}
        </div>
      </Card>

      <Card title="Parsed 26AS Table">
        <div className="portal-filters-grid">
          <input placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
          <input placeholder="Filter TAN" value={filterTan} onChange={(e) => setFilterTan(e.target.value)} />
          <input placeholder="Filter Section" value={filterSection} onChange={(e) => setFilterSection(e.target.value)} />
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
            <option value="createdAt">Created</option><option value="entity_name">Entity Name</option><option value="tan">TAN</option><option value="amount_paid_or_credited">Amount</option>
          </select>
          <select value={sortOrder} onChange={(e) => setSortOrder(e.target.value as any)}><option value="desc">Desc</option><option value="asc">Asc</option></select>
          <button className="btn-primary" onClick={() => loadHistoryAndPreview(1)}>Apply</button>
        </div>
        <GridTable columns={['Entity Name', 'PAN', 'Financial Year', 'Assessment Year', 'TAN', 'Deductor Name', 'Section', 'Transaction Date', 'Booking Date', 'Amount Paid/Credited', 'TDS Deducted', 'TDS Deposited', 'Quarter', 'Source', 'Status', 'Remarks']} rows={records.map((r) => ({ 'Entity Name': r.entity_name, PAN: r.pan, 'Financial Year': r.financial_year, 'Assessment Year': r.assessment_year, TAN: r.tan, 'Deductor Name': r.deductor_name, Section: r.section_code, 'Transaction Date': r.transaction_date, 'Booking Date': r.booking_date, 'Amount Paid/Credited': r.amount_paid_or_credited, 'TDS Deducted': r.tds_deducted, 'TDS Deposited': r.tds_deposited, Quarter: r.quarter, Source: r.source_type, Status: r.status, Remarks: r.remarks }))} />
        <div className="portal-table-actions">
          <button className="btn-secondary" onClick={() => setPage(Math.max(1, page - 1))}>Prev</button>
          <span className="portal-page-text">Page {page} | Total {total}</span>
          <button className="btn-secondary" onClick={() => setPage(page + 1)}>Next</button>
          <select value={String(pageSize)} onChange={(e) => setPageSize(Number(e.target.value))}><option value="10">10</option><option value="20">20</option><option value="50">50</option></select>
          <button className="btn-secondary" onClick={loadSourceFile}>View Source File</button>
          <button className="btn-primary" onClick={saveBatch}>Save</button>
          <button className="btn-secondary" onClick={() => download('pdf')}>Download PDF</button>
          <button className="btn-secondary" onClick={() => download('xlsx')}>Download Excel</button>
        </div>
        {sourceFile ? <p className="portal-source-note">Source: {sourceFile.source_file_name} ({sourceFile.source_type})</p> : null}
      </Card>

      <Card title="Sync History">
        <GridTable columns={['Sync Date/Time', 'Status', 'Error Message', 'File Name', 'Record Count']} rows={history.history.slice(-25).reverse().map((x) => ({ 'Sync Date/Time': new Date(x.sync_date_time).toLocaleString(), Status: x.status, 'Error Message': x.error_message || '-', 'File Name': x.file_name || '-', 'Record Count': x.record_count || 0 }))} />
      </Card>
    </div>
  );
}

export function DataDockUpload() {
  const { clients, years } = useClientsYears();
  const [clientId, setClientId] = useState('');
  const [financialYear, setFinancialYear] = useState(currentFinancialYear());
  const [clientYearId, setClientYearId] = useState('');
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [pickedFiles, setPickedFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [booksFiles, setBooksFiles] = useState<File[]>([]);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [password, setPassword] = useState('');
  const [requirePassword, setRequirePassword] = useState(false);
  const [importBatchId, setImportBatchId] = useState('');
  const [selectedFile, setSelectedFile] = useState('');
  const [candidates, setCandidates] = useState<string[]>([]);
  const [previewRows, setPreviewRows] = useState<any[]>([]);
  const [partsData, setPartsData] = useState<any[]>([]);
  const [partsSummary, setPartsSummary] = useState<any[]>([]);
  const [selectedPart, setSelectedPart] = useState('PART-I');
  const [uploadedReady, setUploadedReady] = useState(false);
  const [convertBusy, setConvertBusy] = useState(false);
  const [headerReady, setHeaderReady] = useState(false);
  const [header, setHeader] = useState<any>({});
  const [search, setSearch] = useState('');
  const [partFilter, setPartFilter] = useState('');
  const [tanFilter, setTanFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [duplicateAction, setDuplicateAction] = useState('skip');
  const [busy, setBusy] = useState(false);
  const [loading26asPreview, setLoading26asPreview] = useState(false);
  const [booksBusy, setBooksBusy] = useState(false);
  const [loadingBooksPreview, setLoadingBooksPreview] = useState(false);
  const [booksPreviewRows, setBooksPreviewRows] = useState<any[]>([]);
  const [booksDraftIds, setBooksDraftIds] = useState<string[]>([]);
  const [booksPreviewSessionId, setBooksPreviewSessionId] = useState('');
  const [booksShowDecimals, setBooksShowDecimals] = useState<boolean>(() => getShowAmountDecimals());
  const [booksPreviewPageSize, setBooksPreviewPageSize] = useState(20);
  const [booksPreviewFilters, setBooksPreviewFilters] = useState<Record<string, string[]>>({});
  const [booksFilterPopup, setBooksFilterPopup] = useState<{ open: boolean; column: string; top: number; left: number }>({ open: false, column: '', top: 0, left: 0 });
  const [booksFilterPopupSearch, setBooksFilterPopupSearch] = useState('');
  const [booksFilterPopupSelection, setBooksFilterPopupSelection] = useState<string[]>([]);
  const [booksRowEditing, setBooksRowEditing] = useState<Record<string, boolean>>({});
  const [booksRowDrafts, setBooksRowDrafts] = useState<Record<string, Record<string, unknown>>>({});
  const [booksRowBaselines, setBooksRowBaselines] = useState<Record<string, Record<string, unknown>>>({});
  const [booksRowUndoSnapshots, setBooksRowUndoSnapshots] = useState<Record<string, Record<string, unknown>>>({});
  const [booksSummaryRows, setBooksSummaryRows] = useState<SaveBooksSummaryRow[]>([]);
  const [booksSummaryLoading, setBooksSummaryLoading] = useState(false);
  const [booksSummaryDuplicateMode, setBooksSummaryDuplicateMode] = useState<'overwrite' | 'append'>('overwrite');
  const [booksSavedRows, setBooksSavedRows] = useState<any[]>([]);
  const [booksSavedTotals, setBooksSavedTotals] = useState<any>({});
  const [booksEditId, setBooksEditId] = useState('');
  const [booksEditField, setBooksEditField] = useState('narration');
  const [booksEditValue, setBooksEditValue] = useState('');
  const [booksFilterFromDate, setBooksFilterFromDate] = useState('');
  const [booksFilterToDate, setBooksFilterToDate] = useState('');
  const [booksFilterPartyName, setBooksFilterPartyName] = useState('');
  const [booksFilterPan, setBooksFilterPan] = useState('');
  const [booksFilterInvoiceNo, setBooksFilterInvoiceNo] = useState('');
  const [booksFilterVoucherType, setBooksFilterVoucherType] = useState('');
  const [sortBy, setSortBy] = useState('part');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [booksPage, setBooksPage] = useState(1);
  const [booksSearch, setBooksSearch] = useState('');
  const [booksSortBy, setBooksSortBy] = useState('invoice_no');
  const [booksSortDir, setBooksSortDir] = useState<'asc' | 'desc'>('asc');
  const [show26asPreview, setShow26asPreview] = useState(true);
  const [showBooksWorkspace, setShowBooksWorkspace] = useState(true);
  const [booksWorkspaceMode, setBooksWorkspaceMode] = useState<'tds_full' | 'compact'>('tds_full');
  const [activeDockSection, setActiveDockSection] = useState<'overview' | '26as' | 'books'>('overview');
  const [save26asPopupOpen, setSave26asPopupOpen] = useState(false);
  const [saveBooksPopupOpen, setSaveBooksPopupOpen] = useState(false);
  const [save26asSummarySearch, setSave26asSummarySearch] = useState('');
  const [save26asSummaryPartFilter, setSave26asSummaryPartFilter] = useState<string>('all');
  const [save26asSummarySortBy, setSave26asSummarySortBy] = useState<Save26asSummarySortBy>('part');
  const [save26asSummarySortDir, setSave26asSummarySortDir] = useState<SaveSummarySortDir>('asc');
  const [save26asSummaryPage, setSave26asSummaryPage] = useState(1);
  const [save26asSummaryPageSize, setSave26asSummaryPageSize] = useState(10);
  const [saveBooksSummarySearch, setSaveBooksSummarySearch] = useState('');
  const [saveBooksSummaryStatusFilter, setSaveBooksSummaryStatusFilter] = useState<'all' | 'valid' | 'invalid'>('all');
  const [saveBooksSummaryCategoryFilter, setSaveBooksSummaryCategoryFilter] = useState<'all' | BooksSaveSummaryCategory>('all');
  const [saveBooksSummarySortBy, setSaveBooksSummarySortBy] = useState<SaveBooksSummarySortBy>('row');
  const [saveBooksSummarySortDir, setSaveBooksSummarySortDir] = useState<SaveSummarySortDir>('asc');
  const [saveBooksSummaryPage, setSaveBooksSummaryPage] = useState(1);
  const [saveBooksSummaryPageSize, setSaveBooksSummaryPageSize] = useState(10);
  const pageSize = 12;

  useEffect(() => {
    if (!clients.length) {
      setClientId('');
      return;
    }
    setClientId((current) => (clients.some((client) => client.id === current) ? current : clients[0].id));
  }, [clients]);

  useEffect(() => {
    if (!clientId) return;
    const entityYears = years
      .filter((year) => year.clientId === clientId)
      .sort((a, b) => Number(String(b.financialYear || '0').slice(0, 4)) - Number(String(a.financialYear || '0').slice(0, 4)));
    if (!entityYears.length) return;
    const hasSelected = entityYears.some((year) => year.financialYear === financialYear);
    if (!hasSelected) setFinancialYear(entityYears[0].financialYear);
  }, [clientId, years]);

  useEffect(() => {
    if (!clientId) {
      setClientYearId('');
      return;
    }
    const matchingYear = years.find((year) => year.clientId === clientId && year.financialYear === financialYear);
    setClientYearId(matchingYear?.id || '');
  }, [clientId, financialYear, years]);

  const clientYearRows = years.filter((year) => year.clientId === clientId);
  const fyOptions = Array.from(new Set([
    ...buildFinancialYearOptionsFrom(2020, 3),
    ...clientYearRows.map((year) => year.financialYear)
  ])).sort((left, right) => Number(String(left || '0').slice(0, 4)) - Number(String(right || '0').slice(0, 4)));

  const currentEntityContext = getEntityContext();
  const selectedClient = clients.find((client) => client.id === clientId);
  const selectedEntityName = selectedClient?.name || currentEntityContext.name || 'Not Selected';
  const assessmentYear = assessmentYearFromFinancialYear(financialYear);
  const headerFinancialYear = normalizeFinancialYear(String(header?.financial_year || ''));
  const headerAssessmentYear = normalizeFinancialYear(String(header?.assessment_year || ''));
  const saveFinancialYear = headerFinancialYear || normalizeFinancialYear(financialYear) || financialYear;
  const saveAssessmentYear = headerAssessmentYear || assessmentYearFromFinancialYear(saveFinancialYear);
  const isolatedTdsCompanyId = useMemo(
    () => buildIsolatedTdsCompanyId(currentEntityContext.id, clientId),
    [currentEntityContext.id, clientId]
  );
  const isolatedTdsCompanyName = `${selectedEntityName} (26AS Isolated)`;

  async function ensureClientYearForSelectedFY(
    scopeClientId = clientId,
    scopeFinancialYear = financialYear,
    scopeAssessmentYear = assessmentYearFromFinancialYear(scopeFinancialYear),
    syncClientYearState = true
  ) {
    if (!scopeClientId) throw new Error('Select entity first.');
    const normalizedScopeFinancialYear = normalizeFinancialYear(scopeFinancialYear || '');
    if (!normalizedScopeFinancialYear) throw new Error('Financial year is required.');
    const normalizedScopeAssessmentYear = normalizeFinancialYear(scopeAssessmentYear || '') || assessmentYearFromFinancialYear(normalizedScopeFinancialYear);
    const existing = years.find((year) => year.clientId === scopeClientId && year.financialYear === normalizedScopeFinancialYear);
    if (existing) {
      if (syncClientYearState) setClientYearId(existing.id);
      return existing.id;
    }
    const created = await apiPost<ClientYear>('/years', {
      clientId: scopeClientId,
      financialYear: normalizedScopeFinancialYear,
      assessmentYear: normalizedScopeAssessmentYear,
      status: 'Not Started'
    });
    if (syncClientYearState) setClientYearId(created.id);
    return created.id;
  }

  async function resolveClientIdFromSelectedEntity() {
    const inMemoryClientId = clientId || selectedClient?.id || clients[0]?.id || '';
    if (inMemoryClientId) return inMemoryClientId;

    const entity = getEntityContext();
    if (!entity.id) return '';
    const entityPan = normalizePanValue(entity.pan);
    const scopedEntityPan = PAN_RE.test(entityPan) ? entityPan : '';

    try {
      const allClients = await apiGet<Client[]>('/clients');
      let mappedClient = allClients.find((client: any) => String((client as any).externalEntityId || '') === String(entity.id));

      if (!mappedClient && entity.name) {
        mappedClient = allClients.find((client) => String(client.name || '').trim().toLowerCase() === String(entity.name || '').trim().toLowerCase());
      }
      if (!mappedClient && scopedEntityPan) {
        mappedClient = allClients.find((client) => normalizePanValue(client.pan) === scopedEntityPan);
      }

      if (!mappedClient) {
        mappedClient = await apiPost<Client>('/clients', {
          name: entity.name || `Selected Entity ${entity.id}`,
          pan: scopedEntityPan || '',
          entityType: 'Company',
          contactEmail: '',
          contactPhone: '',
          status: 'Not Started',
          externalEntityId: entity.id
        });
      } else if (String((mappedClient as any).externalEntityId || '') !== String(entity.id)) {
        try {
          mappedClient = await apiPatch<Client>(`/clients/${mappedClient.id}`, { externalEntityId: entity.id });
        } catch {
          mappedClient = { ...(mappedClient as any), externalEntityId: entity.id } as Client;
        }
      }
      if (mappedClient && scopedEntityPan && String(mappedClient.pan || '').trim().toUpperCase() !== scopedEntityPan) {
        try {
          mappedClient = await apiPatch<Client>(`/clients/${mappedClient.id}`, { pan: scopedEntityPan });
        } catch {
          mappedClient = { ...(mappedClient as any), pan: scopedEntityPan } as Client;
        }
      }

      if (mappedClient?.id) {
        setClientId(mappedClient.id);
        return mappedClient.id;
      }
    } catch {
      // Fall through and let caller show a scoped selection error.
    }

    return '';
  }

  function normalize26asPreviewRows(parsed: any) {
    const tdsRows = (parsed?.normalized?.tds || []).map((row: any) => ({
      ...row,
      part: 'PART-I',
      amount: Number(row.amount_paid_or_credited || 0),
      tax_value: Number(row.tds_deducted || 0),
      deposited: Number(row.tds_deposited || 0)
    }));
    const tcsRows = (parsed?.normalized?.tcs || []).map((row: any) => ({
      ...row,
      part: 'PART-VI',
      amount: Number(row.amount_paid_or_debited || 0),
      tax_value: Number(row.tax_collected || 0),
      deposited: Number(row.tcs_deposited || 0)
    }));
    const defaultRows = (parsed?.normalized?.defaults || []).map((row: any) => ({
      ...row,
      part: 'PART-X',
      amount: Number(row.short_payment || 0),
      tax_value: Number(row.short_deduction_or_collection || 0),
      deposited: Number(row.total_default || 0)
    }));
    return [...tdsRows, ...tcsRows, ...defaultRows];
  }

  function clear26asPreviewState() {
    setImportBatchId('');
    setPreviewRows([]);
    setPartsData([]);
    setPartsSummary([]);
    setHeader({});
    setHeaderReady(false);
    setUploadedReady(false);
  }

  function applyBooksPreviewRows(nextRows: any[]) {
    const normalized = (nextRows || []).map((row, index) => normalizeBooksPreviewRow(row, index));
    setBooksPreviewRows(normalized);
    setBooksRowEditing({});
    setBooksRowDrafts({});
    setBooksRowBaselines({});
    setBooksRowUndoSnapshots({});
    setBooksPreviewFilters({});
    setBooksFilterPopup({ open: false, column: '', top: 0, left: 0 });
    setBooksFilterPopupSearch('');
    setBooksFilterPopupSelection([]);
  }

  function open26asSaveSummary() {
    if (!previewRows.length) {
      setStatusMsg('No parsed 26AS rows available. Upload and convert before saving.');
      return;
    }
    setSave26asSummarySearch('');
    setSave26asSummaryPartFilter('all');
    setSave26asSummarySortBy('part');
    setSave26asSummarySortDir('asc');
    setSave26asSummaryPage(1);
    setSave26asSummaryPageSize(10);
    setSave26asPopupOpen(true);
  }

  async function openBooksSaveSummary() {
    if (!booksPreviewRows.length) {
      setStatusMsg('Upload and validate Books data before opening save summary.');
      return;
    }
    setBooksSummaryLoading(true);
    try {
      const payload = await apiPost<any>('/data-dock/books/save-summary', {
        clientId,
        clientYearId,
        entity_id: String(getEntityContext().id || clientId || ''),
        financial_year: financialYear,
        rows: booksPreviewRows.map((row) => ({
          ...stripBooksPreviewUiRow(row),
          _local_id: row._local_id,
          _row_no: row._row_no,
          _row_deleted: Boolean(row._row_deleted)
        }))
      });
      const summaryRows = (payload.summary_rows || []).map((item: any) => {
        const rowPayload = item.row_payload || {};
        const existingData = item.existing_data || {};
        const newData = item.new_data || rowPayload;
        const validationErrors = Array.isArray(item.validation_errors) ? item.validation_errors : [];
        const status: 'Valid' | 'Invalid' = validationErrors.length || item.category === 'invalid' ? 'Invalid' : 'Valid';
        return {
          local_id: String(item.local_id || ''),
          row_no: Number(item.row_no || 0),
          category: (item.category || 'new') as BooksSaveSummaryCategory,
          row_status: String(item.row_status || (status === 'Invalid' ? 'Invalid' : saveCategoryLabel((item.category || 'new') as BooksSaveSummaryCategory))),
          saveable: item.saveable !== false,
          selected: item.saveable !== false && item.category !== 'invalid',
          status,
          accounting_date: String(rowPayload.accounting_date || ''),
          voucher_type: String(rowPayload.voucher_type || ''),
          voucher_no: String(rowPayload.voucher_no || ''),
          invoice_date: String(rowPayload.invoice_date || ''),
          invoice_no: String(rowPayload.invoice_no || ''),
          party_name: String(rowPayload.party_name || ''),
          party_pan: String(rowPayload.party_pan || ''),
          party_tan: String(rowPayload.party_tan || ''),
          taxable_value: Number(rowPayload.taxable_value || 0),
          gst_amount: Number(rowPayload.gst_amount || 0),
          other: Number(rowPayload.other || 0),
          total_invoice_amount: Number(rowPayload.total_invoice_amount || 0),
          tds_payable_amount: Number(rowPayload.tds_payable_amount || 0),
          tds_receivable_amount: Number(rowPayload.tds_receivable_amount || 0),
          narration: String(rowPayload.narration || ''),
          error_text: validationErrors.join(' | '),
          changed_fields: Array.isArray(item.changed_fields) ? item.changed_fields : [],
          validation_errors: validationErrors,
          existing_id: item.existing_id ? String(item.existing_id) : null,
          record_key: String(item.record_key || ''),
          existing_data: existingData,
          new_data: newData,
          row_payload: newData
        } as SaveBooksSummaryRow;
      });
      setBooksSummaryRows(summaryRows);
      setSaveBooksSummarySearch('');
      setSaveBooksSummaryStatusFilter('all');
      setSaveBooksSummaryCategoryFilter('all');
      setSaveBooksSummarySortBy('row');
      setSaveBooksSummarySortDir('asc');
      setSaveBooksSummaryPage(1);
      setSaveBooksSummaryPageSize(10);
      setBooksSummaryDuplicateMode('overwrite');
      setSaveBooksPopupOpen(true);
    } catch (error) {
      setStatusMsg(toErrorMessage(error));
    } finally {
      setBooksSummaryLoading(false);
    }
  }

  function closeBooksFilterPopup() {
    setBooksFilterPopup({ open: false, column: '', top: 0, left: 0 });
    setBooksFilterPopupSearch('');
    setBooksFilterPopupSelection([]);
  }

  function openBooksFilterPopup(column: string, anchor: HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    setBooksFilterPopup({
      open: true,
      column,
      top: Math.min(rect.bottom + window.scrollY + 8, window.scrollY + window.innerHeight - 420),
      left: Math.min(rect.left + window.scrollX, window.scrollX + window.innerWidth - 380)
    });
    setBooksFilterPopupSearch('');
    setBooksFilterPopupSelection([...(booksPreviewFilters[column] || [])]);
  }

  function startBooksRowEdit(localId: string) {
    const row = booksPreviewRows.find((item) => String(item._local_id) === localId);
    if (!row || row._row_deleted) return;
    const baseline = stripBooksPreviewUiRow(row);
    setBooksRowBaselines((prev) => ({ ...prev, [localId]: baseline }));
    setBooksRowDrafts((prev) => ({ ...prev, [localId]: { ...baseline } }));
    setBooksRowEditing((prev) => ({ ...prev, [localId]: true }));
  }

  function cancelBooksRowEdit(localId: string) {
    setBooksRowEditing((prev) => ({ ...prev, [localId]: false }));
    setBooksRowDrafts((prev) => {
      const next = { ...prev };
      delete next[localId];
      return next;
    });
  }

  function updateBooksDraftValue(localId: string, field: string, value: string) {
    setBooksRowDrafts((prev) => ({
      ...prev,
      [localId]: {
        ...(prev[localId] || {}),
        [field]: value
      }
    }));
  }

  function commitBooksRowEdit(localId: string) {
    const draft = booksRowDrafts[localId];
    if (!draft) return;
    setBooksPreviewRows((rows) => rows.map((row, index) => {
      if (String(row._local_id) !== localId) return row;
      return normalizeBooksPreviewRow({ ...row, ...draft }, index);
    }));
    setBooksRowUndoSnapshots((prev) => ({ ...prev, [localId]: booksRowBaselines[localId] || {} }));
    cancelBooksRowEdit(localId);
  }

  function undoBooksCommittedRowEdit(localId: string) {
    const snapshot = booksRowUndoSnapshots[localId];
    if (!snapshot) return;
    setBooksPreviewRows((rows) => rows.map((row, index) => {
      if (String(row._local_id) !== localId) return row;
      return normalizeBooksPreviewRow({ ...row, ...snapshot }, index);
    }));
    setBooksRowUndoSnapshots((prev) => {
      const next = { ...prev };
      delete next[localId];
      return next;
    });
  }

  function toggleBooksRowDelete(localId: string) {
    setBooksPreviewRows((rows) => rows.map((row, index) => (
      String(row._local_id) === localId
        ? normalizeBooksPreviewRow({ ...row, _row_deleted: !row._row_deleted }, index)
        : row
    )));
    setBooksRowEditing((prev) => ({ ...prev, [localId]: false }));
  }

  function applyBooksFilterSelection() {
    const column = booksFilterPopup.column;
    if (!column) return;
    setBooksPreviewFilters((prev) => ({ ...prev, [column]: [...booksFilterPopupSelection] }));
    setBooksPage(1);
    closeBooksFilterPopup();
  }

  function clearBooksFilterSelection(column: string) {
    setBooksPreviewFilters((prev) => ({ ...prev, [column]: [] }));
    setBooksPage(1);
  }

  function toggleBooksSummarySelection(localId: string, checked: boolean) {
    setBooksSummaryRows((rows) => rows.map((row) => (
      row.local_id === localId
        ? { ...row, selected: checked && row.saveable }
        : row
    )));
  }

  function applyBooksSummaryGlobalSelection(selectSaveable: boolean) {
    setBooksSummaryRows((rows) => rows.map((row) => ({
      ...row,
      selected: selectSaveable ? row.saveable : false
    })));
  }

  async function downloadBooksTemplate(format: 'csv' | 'xlsx') {
    const response = await fetch(moduleApiUrl(`/data-dock/books/template?format=${format}`));
    if (!response.ok) {
      setStatusMsg('Unable to download Books template.');
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = format === 'xlsx' ? 'books_data_template.xlsx' : 'books_data_template.csv';
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('Books template downloaded.');
  }

  async function uploadBooksAndSync() {
    if (!clientId || booksFiles.length === 0) {
      setStatusMsg('Select entity and at least one Books file.');
      return;
    }
    setBooksBusy(true);
    try {
      const ensuredClientYearId = await ensureClientYearForSelectedFY();
      const entityId = String(getEntityContext().id || clientId || '');
      const previewSessionId = `BOOKS-PREVIEW-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const previewPayloads = await Promise.all(booksFiles.map(async (file) => {
        const formPreview = new FormData();
        formPreview.append('file', file);
        formPreview.append('clientId', clientId);
        formPreview.append('clientYearId', ensuredClientYearId);
        formPreview.append('entity_id', entityId);
        formPreview.append('entity_name', selectedEntityName);
        formPreview.append('financial_year', financialYear);
        formPreview.append('assessment_year', assessmentYear);
        formPreview.append('preview_session_id', previewSessionId);
        const previewResponse = await fetch(moduleApiUrl('/data-dock/books/upload-preview'), { method: 'POST', body: formPreview });
        const preview = await previewResponse.json();
        if (!previewResponse.ok) throw new Error(preview?.error || `Books preview upload failed for ${file.name}`);
        return preview;
      }));

      const resolvedSessionId = String(previewPayloads.find((item: any) => item?.preview_session_id)?.preview_session_id || previewSessionId);
      setBooksPreviewSessionId(resolvedSessionId);
      setBooksDraftIds(previewPayloads.map((item: any) => item.draft_id).filter(Boolean));
      applyBooksPreviewRows(previewPayloads.flatMap((item: any) => item.rows || []));
      setBooksPage(1);

      const form = new FormData();
      form.append('clientId', clientId);
      form.append('clientYearId', ensuredClientYearId);
      form.append('type', 'Books');
      form.append('sourceTag', 'Client Upload');
      for (const file of booksFiles) form.append('files', file);
      const uploadResponse = await fetch(moduleApiUrl('/data/upload'), { method: 'POST', body: form });
      if (!uploadResponse.ok) throw new Error('Books upload failed');

      const uploadedRows = previewPayloads.flatMap((item: any) => item.rows || []);
      const errorCount = uploadedRows.filter((row: any) => !row._is_valid).length;
      setStatusMsg(errorCount ? `Books file uploaded with ${errorCount} validation errors. Fix and reupload.` : 'Books file uploaded and validated. Review preview and then Save Books Data.');
      setBooksFiles([]);
    } catch (error) {
      setStatusMsg(toErrorMessage(error));
    } finally {
      setBooksBusy(false);
    }
  }

  async function loadLatestBooksPreview(options: { manual?: boolean } = {}) {
    if (!clientId) {
      setBooksDraftIds([]);
      applyBooksPreviewRows([]);
      setBooksPreviewSessionId('');
      return;
    }
    setLoadingBooksPreview(true);
    try {
      const entityId = String(getEntityContext().id || clientId || '');
      const params = new URLSearchParams();
      params.set('client_id', clientId);
      if (clientYearId) params.set('client_year_id', clientYearId);
      if (entityId) params.set('entity_id', entityId);
      if (financialYear) params.set('financial_year', financialYear);

      const payload = await apiGet<any>(`/data-dock/books/preview?${params.toString()}`);
      setBooksDraftIds(payload.draft_ids || []);
      applyBooksPreviewRows(payload.rows || []);
      setBooksPreviewSessionId(String(payload.preview_session_id || ''));
      setBooksPage(1);
      if (options.manual) {
        const sourceLabel = payload.preview_source === 'saved_db' ? 'database' : 'draft preview';
        setStatusMsg(`Loaded Books preview from ${sourceLabel} (${payload.total_rows || 0} rows).`);
      }
    } catch (error) {
      if (isNotFoundHttpError(error)) {
        setBooksDraftIds([]);
        applyBooksPreviewRows([]);
        setBooksPreviewSessionId('');
        if (options.manual) setStatusMsg('No saved Books preview found for selected entity and FY.');
        return;
      }
      if (options.manual) setStatusMsg(toErrorMessage(error));
    } finally {
      setLoadingBooksPreview(false);
    }
  }

  async function performSaveBooksData() {
    const selectedSummaryRows = booksSummaryRows.filter((row) => row.selected && row.saveable);
    if (!selectedSummaryRows.length) {
      setStatusMsg('Select at least one saveable Books summary row.');
      return;
    }
    setBooksBusy(true);
    try {
      const ensuredClientYearId = await ensureClientYearForSelectedFY();
      const entityId = String(getEntityContext().id || clientId || '');
      const result = await apiPost<any>('/data-dock/books/commit-summary', {
        clientId,
        clientYearId: ensuredClientYearId,
        entity_id: entityId,
        entity_name: selectedEntityName,
        financial_year: financialYear,
        assessment_year: assessmentYear,
        duplicate_mode: booksSummaryDuplicateMode,
        selected_local_ids: selectedSummaryRows.map((row) => row.local_id),
        items: booksSummaryRows.map((row) => ({
          local_id: row.local_id,
          category: row.category,
          saveable: row.saveable,
          row_payload: row.row_payload,
          selected: row.selected
        }))
      });
      const summary = [
        `Inserted ${Number(result.inserted || 0)}`,
        `Updated ${Number(result.updated || 0)}`,
        `Deleted ${Number(result.deleted || 0)}`,
        `Skipped ${Number(result.skipped || 0)}`
      ].join(' | ');
      setStatusMsg(`Books save completed (${summary}).`);
      setSaveBooksPopupOpen(false);
      setBooksSummaryRows([]);
      await loadSavedBooksData({ scopeClientYearId: ensuredClientYearId });
      await loadLatestBooksPreview();
    } catch (error) {
      setStatusMsg(toErrorMessage(error));
    } finally {
      setBooksBusy(false);
    }
  }

  async function loadSavedBooksData(scope: { scopeClientId?: string; scopeClientYearId?: string } = {}) {
    const scopedClientId = scope.scopeClientId || clientId;
    const scopedClientYearId = scope.scopeClientYearId || clientYearId;
    if (!scopedClientId) {
      setBooksSavedRows([]);
      setBooksSavedTotals({});
      return;
    }

    const params = new URLSearchParams();
    params.set('client_id', scopedClientId);
    if (scopedClientYearId) params.set('client_year_id', scopedClientYearId);
    if (financialYear) params.set('financial_year', financialYear);
    if (booksFilterFromDate) params.set('from_date', booksFilterFromDate);
    if (booksFilterToDate) params.set('to_date', booksFilterToDate);
    if (booksFilterPartyName) params.set('party_name', booksFilterPartyName);
    if (booksFilterPan) params.set('pan', booksFilterPan);
    if (booksFilterInvoiceNo) params.set('invoice_no', booksFilterInvoiceNo);
    if (booksFilterVoucherType) params.set('voucher_type', booksFilterVoucherType);

    const data = await apiGet<any>(`/data-dock/books/saved?${params.toString()}`);
    setBooksSavedRows(data.rows || []);
    setBooksSavedTotals(data.totals || {});
  }

  async function deleteSavedBooksRow(id: string) {
    await apiDelete(`/data-dock/books/saved/${id}`);
    await loadSavedBooksData();
    setStatusMsg('Books row deleted.');
  }

  async function updateSavedBooksRow() {
    if (!booksEditId || !booksEditField) return;
    const payload: any = { [booksEditField]: booksEditValue };
    if (['taxable_value', 'gst_amount', 'other', 'total_invoice_amount', 'tds_payable_amount', 'tds_receivable_amount'].includes(booksEditField)) {
      payload[booksEditField] = Number(booksEditValue || 0);
    }
    await apiPatch(`/data-dock/books/saved/${booksEditId}`, payload);
    await loadSavedBooksData();
    setStatusMsg('Books row updated.');
  }

  async function exportSavedBooks(format: 'csv' | 'xlsx') {
    const params = new URLSearchParams();
    if (clientId) params.set('client_id', clientId);
    if (clientYearId) params.set('client_year_id', clientYearId);
    if (financialYear) params.set('financial_year', financialYear);
    const response = await fetch(moduleApiUrl(`/data-dock/books/export/${format}${params.toString() ? `?${params.toString()}` : ''}`));
    if (!response.ok) {
      setStatusMsg('Unable to export saved Books data.');
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = format === 'xlsx' ? `books_saved_${financialYear}.xlsx` : `books_saved_${financialYear}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  useEffect(() => {
    if (!clientId) {
      setBooksSavedRows([]);
      setBooksSavedTotals({});
      return;
    }
    loadSavedBooksData().catch(() => undefined);
  }, [clientId, clientYearId, financialYear]);

  async function loadLatest26asPreview(options: { manual?: boolean } = {}) {
    if (!clientId) {
      clear26asPreviewState();
      return;
    }
    setLoading26asPreview(true);
    try {
      const entityId = String(getEntityContext().id || clientId || '');
      const scopedPan = resolvePreferredPan(getEntityContext().pan, selectedClient?.pan, header?.pan);
      const fetchPreview = async (scope: { withClientId: boolean; withClientYearId: boolean; withEntityId: boolean }) => {
        const params = new URLSearchParams();
        if (scope.withClientId && clientId) params.set('client_id', clientId);
        if (scope.withClientYearId && clientYearId) params.set('client_year_id', clientYearId);
        if (scope.withEntityId && entityId) params.set('entity_id', entityId);
        if (financialYear) params.set('financial_year', financialYear);
        if (scopedPan) params.set('pan', scopedPan);
        return apiGet<any>(`/data-dock/26as/preview?${params.toString()}`);
      };

      let data: any;
      let loadMode: 'strict' | 'entity_fallback' | 'client_fallback' = 'strict';
      try {
        data = await fetchPreview({ withClientId: true, withClientYearId: true, withEntityId: true });
      } catch (primaryError) {
        if (!isNotFoundHttpError(primaryError)) throw primaryError;
        try {
          data = await fetchPreview({ withClientId: false, withClientYearId: false, withEntityId: true });
          loadMode = 'entity_fallback';
        } catch (entityFallbackError) {
          if (!isNotFoundHttpError(entityFallbackError)) throw entityFallbackError;
          data = await fetchPreview({ withClientId: true, withClientYearId: true, withEntityId: false });
          loadMode = 'client_fallback';
        }
      }

      const nextImportBatchId = String(data.import_batch_id || '');
      setImportBatchId(nextImportBatchId);
      setPreviewRows(normalize26asPreviewRows(data));
      setPartsData(data.parts || []);
      setPartsSummary(data.summary || []);
      setHeader(data.header || {});
      setHeaderReady(Boolean((data.parts || []).length || Object.keys(data.header || {}).length));
      setUploadedReady(Boolean(nextImportBatchId));
      if (options.manual) {
        const totalRows = (data.summary || []).reduce((count: number, part: any) => count + Number(part.record_count || 0), 0);
        const sourceLabel = data.preview_source === 'saved_db' ? 'database' : 'saved upload batch';
        const scopeLabel = loadMode === 'strict' ? '' : loadMode === 'entity_fallback' ? ' using entity+FY recovery' : ' using client+FY recovery';
        setStatusMsg(`Loaded 26AS preview from ${sourceLabel}${scopeLabel} (${totalRows} rows).`);
      }
    } catch (error) {
      if (isNotFoundHttpError(error)) {
        clear26asPreviewState();
        if (options.manual) setStatusMsg('No saved 26AS preview found for selected entity and FY.');
        return;
      }
      if (options.manual) setStatusMsg(toErrorMessage(error));
    } finally {
      setLoading26asPreview(false);
    }
  }

  useEffect(() => {
    if (!clientId) {
      clear26asPreviewState();
      setBooksDraftIds([]);
      applyBooksPreviewRows([]);
      setBooksPreviewSessionId('');
      return;
    }
    loadLatest26asPreview().catch(() => undefined);
    loadLatestBooksPreview().catch(() => undefined);
  }, [clientId, clientYearId, financialYear]);

  async function uploadZip() {
    const scopeClientId = await resolveClientIdFromSelectedEntity();
    const scopeEntityId = String(getEntityContext().id || '');
    if (!scopeClientId && !scopeEntityId) {
      setStatusMsg('Select entity first.');
      return;
    }
    if (!zipFile || !/\.zip$/i.test(zipFile.name)) {
      setStatusMsg('Please select a valid .zip file.');
      return;
    }
    setUploadedReady(false);
    setHeaderReady(false);
    setPreviewRows([]);
    setPartsData([]);
    setPartsSummary([]);
    setHeader({});
    try {
      const ensuredClientYearId = scopeClientId ? await ensureClientYearForSelectedFY(scopeClientId) : '';
      const entityId = String(scopeEntityId || scopeClientId || '');
      const scopeClient = clients.find((client) => client.id === scopeClientId) || selectedClient;
      const scopeEntityName = scopeClient?.name || selectedEntityName || currentEntityContext.name || '';
      const scopeEntityPan = (() => {
        const fromEntity = normalizePanValue(currentEntityContext.pan);
        if (PAN_RE.test(fromEntity)) return fromEntity;
        const fromClient = resolvePreferredPan(scopeClient?.pan);
        return PAN_RE.test(fromClient) ? fromClient : '';
      })();
      const form = new FormData();
      form.append('file', zipFile);
      if (scopeClientId) form.append('client_id', scopeClientId);
      if (ensuredClientYearId) form.append('client_year_id', ensuredClientYearId);
      form.append('entity_name', scopeEntityName);
      form.append('entity_id', entityId);
      form.append('pan', scopeEntityPan);
      form.append('financial_year', financialYear);
      form.append('assessment_year', assessmentYear);
      if (password) form.append('password', password);
      if (importBatchId) form.append('import_batch_id', importBatchId);
      if (selectedFile) form.append('selected_file', selectedFile);

      const currentBase = get26asApiBase();
      const uploadBases = [currentBase, ...get26asApiBases().filter((candidate) => candidate !== currentBase)];
      const shouldRetryBase = (status: number, errorMessage: string, attemptIndex: number) => (
        attemptIndex < uploadBases.length - 1
        && (
          status === 502
          || status === 503
          || status === 504
          || String(errorMessage || '').toLowerCase().includes('26as backend unavailable')
          || String(errorMessage || '').toLowerCase().includes('all connection attempts failed')
        )
      );

      setUploadProgress(0);

      const sendUpload = (attemptIndex: number) => {
        const base = uploadBases[attemptIndex];
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${base}/data-dock/26as/upload-zip`);
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) setUploadProgress(Math.round((event.loaded / event.total) * 100));
        };
        xhr.onload = () => {
          try {
            const data = JSON.parse(xhr.responseText || '{}');
            if (xhr.status >= 400) {
              const errorText = String(data?.error || 'Upload failed');
              if (shouldRetryBase(xhr.status, errorText, attemptIndex)) {
                sendUpload(attemptIndex + 1);
                return;
              }
              setStatusMsg(errorText);
              return;
            }
            set26asApiBase(base);
            setImportBatchId(data.import_batch_id || importBatchId);
            setRequirePassword(!!data.password_required);
            setCandidates(data.candidates || []);
            if (data.password_required) {
              setUploadedReady(false);
              setStatusMsg('Password required. Enter password and click Upload ZIP again.');
              return;
            }
            if (data.file_selection_required) {
              setUploadedReady(false);
              setStatusMsg('Multiple files found. Select extracted file and click Upload ZIP again.');
              return;
            }
            setStatusMsg(`Uploaded ${zipFile.name}. Click Convert to parse and preview.`);
            setRequirePassword(false);
            setUploadedReady(true);
          } catch {
            if (attemptIndex < uploadBases.length - 1) {
              sendUpload(attemptIndex + 1);
              return;
            }
            setStatusMsg('Invalid server response');
          }
        };
        xhr.onerror = () => {
          if (attemptIndex < uploadBases.length - 1) {
            sendUpload(attemptIndex + 1);
            return;
          }
          setStatusMsg('Network error during upload');
        };
        xhr.send(form);
      };

      sendUpload(0);
    } catch (error) {
      setStatusMsg(toErrorMessage(error));
    }
  }

  async function convertUploadedData() {
    if (!importBatchId) {
      setStatusMsg('Upload ZIP first.');
      return;
    }
    setConvertBusy(true);
    try {
      const data = await apiGet<any>(`/data-dock/26as/preview/${importBatchId}`);
      setPreviewRows(normalize26asPreviewRows(data));
      setPartsData(data.parts || []);
      setPartsSummary(data.summary || []);
      setHeader(data.header || {});
      setHeaderReady(true);
      const totalRows = (data.summary || []).reduce((count: number, part: any) => count + Number(part.record_count || 0), 0);
      setStatusMsg(`Converted and loaded ${totalRows} rows.`);
    } catch (error) {
      const message = toErrorMessage(error);
      if (message.includes('Document not found')) {
        setStatusMsg('Upload is not parse-ready yet. Complete password/file selection step and click Upload ZIP again, then Convert.');
      } else {
        setStatusMsg(message);
      }
    } finally {
      setConvertBusy(false);
    }
  }

  async function performSaveRecords() {
    if (!importBatchId) {
      setStatusMsg('Upload and convert 26AS data before saving.');
      return;
    }
    if (!previewRows.length) {
      setStatusMsg('No parsed 26AS rows available. Upload and convert before saving.');
      return;
    }
    setBusy(true);
    try {
      const ensuredClientYearId = await ensureClientYearForSelectedFY(clientId, saveFinancialYear, saveAssessmentYear, false);
      const entityId = String(getEntityContext().id || clientId || '');
      const result = await apiPost<any>('/data-dock/26as/save', {
        import_batch_id: importBatchId,
        duplicate_action: duplicateAction || undefined,
        entity_id: entityId,
        entity_name: selectedEntityName,
        client_id: clientId,
        client_year_id: ensuredClientYearId,
        financial_year: saveFinancialYear,
        assessment_year: saveAssessmentYear
      });
      if (result.duplicate_warning) {
        setStatusMsg(`Detected ${result.duplicate_count} duplicate rows. Duplicate handling is currently set to "${duplicateAction}". Confirm save again to continue.`);
        open26asSaveSummary();
        return;
      }
      setStatusMsg(`Saved batch ${importBatchId} for ${selectedEntityName} (${saveFinancialYear}). Duplicates: ${result.duplicate_count || 0}`);
      setSave26asPopupOpen(false);
    } catch (error) {
      setStatusMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function downloadExcel() {
    if (!importBatchId) return;
    const response = await fetch(moduleApiUrl(`/data-dock/26as/download/${importBatchId}/excel`));
    if (!response.ok) {
      setStatusMsg('Unable to download Excel');
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `26AS_${financialYear}_${(selectedEntityName || 'ENTITY').replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('Excel downloaded.');
  }

  function onPickSource(files: FileList | null) {
    const picked = Array.from(files || []);
    setPickedFiles(picked);
    const zip = picked.find((file) => /\.zip$/i.test(file.name)) || null;
    setZipFile(zip);
    setStatusMsg(zip ? `ZIP selected: ${zip.name}` : 'No ZIP selected. Please choose a .zip file.');
  }

  function onDropFiles(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    onPickSource(event.dataTransfer.files);
  }

  const filtered = previewRows.filter((row) => (
    (!search || JSON.stringify(row).toLowerCase().includes(search.toLowerCase()))
    && (!partFilter || row.part === partFilter)
    && (!tanFilter || String(row.tan || '').includes(tanFilter))
    && (!sectionFilter || String(row.section_code || '').includes(sectionFilter))
  ));
  const sorted = [...filtered].sort((a, b) => {
    const av = String(a[sortBy] || '');
    const bv = String(b[sortBy] || '');
    return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
  });
  const paged = sorted.slice((page - 1) * pageSize, page * pageSize);
  const totals = {
    amount: filtered.reduce((sum, row) => sum + Number(row.amount || 0), 0),
    tax: filtered.reduce((sum, row) => sum + Number(row.tax_value || 0), 0),
    deposited: filtered.reduce((sum, row) => sum + Number(row.deposited || 0), 0)
  };

  const filteredBooks = booksPreviewRows.filter((row) => {
    if (booksSearch && !JSON.stringify(row).toLowerCase().includes(booksSearch.toLowerCase())) return false;
    for (const [column, selectedValues] of Object.entries(booksPreviewFilters)) {
      if (!selectedValues.length) continue;
      const rawValue = column === '_errors'
        ? (Array.isArray(row._errors) ? row._errors.join(' | ') : '')
        : row[column];
      const normalizedValue = String(rawValue ?? '');
      if (!selectedValues.includes(normalizedValue)) return false;
    }
    return true;
  });
  const sortedBooks = [...filteredBooks].sort((a, b) => {
    if (BOOKS_NUMERIC_FIELDS.has(booksSortBy)) {
      const av = Number(a[booksSortBy] || 0);
      const bv = Number(b[booksSortBy] || 0);
      return booksSortDir === 'asc' ? av - bv : bv - av;
    }
    const av = String(a[booksSortBy] || '');
    const bv = String(b[booksSortBy] || '');
    return booksSortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
  });
  const booksPreviewTotalPages = Math.max(1, Math.ceil(sortedBooks.length / booksPreviewPageSize));
  const booksPreviewSafePage = Math.min(booksPage, booksPreviewTotalPages);
  const pagedBooks = sortedBooks.slice((booksPreviewSafePage - 1) * booksPreviewPageSize, booksPreviewSafePage * booksPreviewPageSize);
  const booksTotals = {
    amount: filteredBooks.reduce((sum, row) => sum + (row._row_deleted ? 0 : Number(row.total_invoice_amount || 0)), 0),
    tax: filteredBooks.reduce((sum, row) => sum + (row._row_deleted ? 0 : Number(row.tds_payable_amount || 0)), 0),
    deposited: filteredBooks.reduce((sum, row) => sum + (row._row_deleted ? 0 : Number(row.tds_receivable_amount || 0)), 0)
  };
  const booksValidCount = booksPreviewRows.filter((row) => row._is_valid && !row._row_deleted).length;
  const booksInvalidCount = booksPreviewRows.filter((row) => !row._is_valid && !row._row_deleted).length;
  const booksDeletedCount = booksPreviewRows.filter((row) => row._row_deleted).length;

  const booksFilterPopupOptions = useMemo(() => {
    if (!booksFilterPopup.open || !booksFilterPopup.column) return [];
    const rawValues = filteredBooks.map((row) => {
      if (booksFilterPopup.column === '_errors') return Array.isArray(row._errors) ? row._errors.join(' | ') : '';
      return String(row[booksFilterPopup.column] ?? '');
    });
    const unique = Array.from(new Set(rawValues.map((value) => String(value ?? ''))));
    const q = booksFilterPopupSearch.trim().toLowerCase();
    if (!q) return unique;
    return unique.filter((value) => value.toLowerCase().includes(q));
  }, [booksFilterPopup.open, booksFilterPopup.column, filteredBooks, booksFilterPopupSearch]);

  const save26asSummaryRows = useMemo<Save26asSummaryRow[]>(() => {
    const pickField = (source: any, keys: string[]) => {
      for (const key of keys) {
        const value = source?.[key];
        if (value !== undefined && value !== null && String(value).trim()) return String(value);
      }
      return '';
    };
    const pickNumber = (source: any, keys: string[]) => {
      for (const key of keys) {
        const value = source?.[key];
        if (value === undefined || value === null || value === '') continue;
        const parsed = Number(String(value).replace(/,/g, '').trim());
        if (Number.isFinite(parsed)) return parsed;
      }
      return 0;
    };

    let nextRowNo = 1;
    const rowsFromParts = (partsData || []).flatMap((part: any) => {
      const partName = String(part?.part_name || '');
      const tables = Array.isArray(part?.tables) ? part.tables : [];
      return tables.flatMap((table: any) => {
        const tableRows = Array.isArray(table?.rows) ? table.rows : [];
        return tableRows.map((row: any) => ({
          row_no: nextRowNo++,
          part: partName || String(row?.part || ''),
          name: pickField(row, [
            'deductor_name',
            'collector_name',
            'name_of_deductor_collector',
            'name_of_deductor',
            'name_of_collector',
            'deductor',
            'collector',
            'name'
          ]),
          tan: pickField(row, [
            'tan',
            'tan_of_deductor_collector',
            'tan_of_deductor',
            'tan_of_collector',
            'parent_tan_of_deductor_collector',
            'child_tan_of_deductor_collector'
          ]),
          section_code: pickField(row, ['section_code', 'section', 'tds_section']),
          transaction_date: pickField(row, ['transaction_date', 'date_of_payment_credited', 'date_of_payment_credit']),
          booking_date: pickField(row, ['booking_date', 'date_of_booking']),
          booking_status: pickField(row, ['booking_status', 'status_of_booking']),
          amount: pickNumber(row, ['amount_paid_or_credited', 'amount_paid_or_debited', 'amount', 'short_payment']),
          tax_value: pickNumber(row, ['tds_deducted', 'tax_collected', 'tax_value', 'short_deduction_or_collection']),
          deposited: pickNumber(row, ['tds_deposited', 'tcs_deposited', 'deposited', 'total_default']),
          remarks: pickField(row, ['remarks', 'remark'])
        }));
      });
    });

    if (rowsFromParts.length) return rowsFromParts;

    return previewRows.map((row, index) => ({
      row_no: index + 1,
      part: String(row.part || ''),
      name: String(row.deductor_name || row.collector_name || row.name || ''),
      tan: String(row.tan || ''),
      section_code: String(row.section_code || ''),
      transaction_date: String(row.transaction_date || ''),
      booking_date: String(row.booking_date || ''),
      booking_status: String(row.booking_status || row.status_of_booking || ''),
      amount: Number(row.amount || 0),
      tax_value: Number(row.tax_value || 0),
      deposited: Number(row.deposited || 0),
      remarks: String(row.remarks || '')
    }));
  }, [partsData, previewRows]);

  const save26asSummaryPartOptions = useMemo(() => {
    const fromSummary = (partsSummary || [])
      .map((part: any) => String(part?.part_name || '').trim())
      .filter(Boolean);
    const fromRows = save26asSummaryRows
      .map((row) => String(row.part || '').trim())
      .filter(Boolean);
    const ordered: string[] = [];
    for (const part of fromSummary) {
      if (!ordered.includes(part)) ordered.push(part);
    }
    for (const part of fromRows) {
      if (!ordered.includes(part)) ordered.push(part);
    }
    return ordered;
  }, [partsSummary, save26asSummaryRows]);

  const save26asSummaryCounts = useMemo(() => {
    const perPart: Record<string, number> = {};
    for (const partName of save26asSummaryPartOptions) {
      const partSummary = (partsSummary || []).find((part: any) => String(part?.part_name || '') === partName);
      const partSummaryCount = Number(partSummary?.record_count || 0);
      const rowCount = save26asSummaryRows.filter((row) => row.part === partName).length;
      perPart[partName] = partSummaryCount || rowCount;
    }
    return {
      total: Object.values(perPart).reduce((sum, value) => sum + Number(value || 0), 0),
      perPart
    };
  }, [partsSummary, save26asSummaryRows, save26asSummaryPartOptions]);

  const save26asFilteredRows = useMemo(() => {
    const q = save26asSummarySearch.trim().toLowerCase();
    let rows = [...save26asSummaryRows];
    if (save26asSummaryPartFilter !== 'all') {
      rows = rows.filter((row) => row.part === save26asSummaryPartFilter);
    }
    if (q) {
      rows = rows.filter((row) => (
        row.part.toLowerCase().includes(q)
        || row.name.toLowerCase().includes(q)
        || row.tan.toLowerCase().includes(q)
        || row.section_code.toLowerCase().includes(q)
        || row.transaction_date.toLowerCase().includes(q)
        || row.booking_date.toLowerCase().includes(q)
        || row.booking_status.toLowerCase().includes(q)
        || row.remarks.toLowerCase().includes(q)
        || String(row.row_no).includes(q)
      ));
    }
    const direction = save26asSummarySortDir === 'asc' ? 1 : -1;
    rows.sort((left, right) => {
      if (save26asSummarySortBy === 'amount') return (left.amount - right.amount) * direction;
      if (save26asSummarySortBy === 'tax') return (left.tax_value - right.tax_value) * direction;
      if (save26asSummarySortBy === 'deposited') return (left.deposited - right.deposited) * direction;
      if (save26asSummarySortBy === 'part') return left.part.localeCompare(right.part) * direction;
      if (save26asSummarySortBy === 'name') return left.name.localeCompare(right.name) * direction;
      if (save26asSummarySortBy === 'tan') return left.tan.localeCompare(right.tan) * direction;
      if (save26asSummarySortBy === 'section') return left.section_code.localeCompare(right.section_code) * direction;
      return left.transaction_date.localeCompare(right.transaction_date) * direction;
    });
    return rows;
  }, [
    save26asSummaryRows,
    save26asSummarySearch,
    save26asSummaryPartFilter,
    save26asSummarySortBy,
    save26asSummarySortDir
  ]);

  const save26asSummaryTotalPages = Math.max(1, Math.ceil(save26asFilteredRows.length / save26asSummaryPageSize));
  const save26asSummarySafePage = Math.min(save26asSummaryPage, save26asSummaryTotalPages);
  const save26asSummaryPageRows = save26asFilteredRows.slice(
    (save26asSummarySafePage - 1) * save26asSummaryPageSize,
    save26asSummarySafePage * save26asSummaryPageSize
  );

  const saveBooksSummaryRows = booksSummaryRows;

  const saveBooksSummaryCounts = useMemo(() => {
    const valid = saveBooksSummaryRows.filter((row) => row.status === 'Valid').length;
    const invalid = saveBooksSummaryRows.filter((row) => row.status === 'Invalid').length;
    const selected = saveBooksSummaryRows.filter((row) => row.selected).length;
    const selectedSaveable = saveBooksSummaryRows.filter((row) => row.selected && row.saveable).length;
    const saveable = saveBooksSummaryRows.filter((row) => row.saveable).length;
    const categories = saveBooksSummaryRows.reduce((acc, row) => {
      acc[row.category] = Number(acc[row.category] || 0) + 1;
      return acc;
    }, { new: 0, modified: 0, deleted: 0, duplicate: 0, invalid: 0 } as Record<BooksSaveSummaryCategory, number>);
    return { total: saveBooksSummaryRows.length, valid, invalid, selected, selectedSaveable, saveable, categories };
  }, [saveBooksSummaryRows]);

  const saveBooksFilteredRows = useMemo(() => {
    const q = saveBooksSummarySearch.trim().toLowerCase();
    let rows = [...saveBooksSummaryRows];
    if (saveBooksSummaryCategoryFilter !== 'all') {
      rows = rows.filter((row) => row.category === saveBooksSummaryCategoryFilter);
    }
    if (saveBooksSummaryStatusFilter !== 'all') {
      const requiredStatus = saveBooksSummaryStatusFilter === 'valid' ? 'Valid' : 'Invalid';
      rows = rows.filter((row) => row.status === requiredStatus);
    }
    if (q) {
      rows = rows.filter((row) => (
        String(row.row_no).includes(q)
        || row.category.toLowerCase().includes(q)
        || row.status.toLowerCase().includes(q)
        || row.row_status.toLowerCase().includes(q)
        || row.accounting_date.toLowerCase().includes(q)
        || row.voucher_type.toLowerCase().includes(q)
        || row.voucher_no.toLowerCase().includes(q)
        || row.invoice_date.toLowerCase().includes(q)
        || row.invoice_no.toLowerCase().includes(q)
        || row.party_name.toLowerCase().includes(q)
        || row.party_pan.toLowerCase().includes(q)
        || row.party_tan.toLowerCase().includes(q)
        || row.changed_fields.join(' ').toLowerCase().includes(q)
        || row.error_text.toLowerCase().includes(q)
      ));
    }
    const direction = saveBooksSummarySortDir === 'asc' ? 1 : -1;
    rows.sort((left, right) => {
      if (saveBooksSummarySortBy === 'row') return (left.row_no - right.row_no) * direction;
      if (saveBooksSummarySortBy === 'category') return left.category.localeCompare(right.category) * direction;
      if (saveBooksSummarySortBy === 'status') return (left.row_status || left.status).localeCompare(right.row_status || right.status) * direction;
      if (saveBooksSummarySortBy === 'accounting_date') return left.accounting_date.localeCompare(right.accounting_date) * direction;
      if (saveBooksSummarySortBy === 'voucher_type') return left.voucher_type.localeCompare(right.voucher_type) * direction;
      if (saveBooksSummarySortBy === 'invoice_no') return left.invoice_no.localeCompare(right.invoice_no) * direction;
      if (saveBooksSummarySortBy === 'party_name') return left.party_name.localeCompare(right.party_name) * direction;
      if (saveBooksSummarySortBy === 'pan') return left.party_pan.localeCompare(right.party_pan) * direction;
      if (saveBooksSummarySortBy === 'invoice_total') return (left.total_invoice_amount - right.total_invoice_amount) * direction;
      if (saveBooksSummarySortBy === 'tds_payable') return (left.tds_payable_amount - right.tds_payable_amount) * direction;
      return (left.tds_receivable_amount - right.tds_receivable_amount) * direction;
    });
    return rows;
  }, [
    saveBooksSummaryRows,
    saveBooksSummarySearch,
    saveBooksSummaryCategoryFilter,
    saveBooksSummaryStatusFilter,
    saveBooksSummarySortBy,
    saveBooksSummarySortDir
  ]);

  const saveBooksSummaryTotalPages = Math.max(1, Math.ceil(saveBooksFilteredRows.length / saveBooksSummaryPageSize));
  const saveBooksSummarySafePage = Math.min(saveBooksSummaryPage, saveBooksSummaryTotalPages);
  const saveBooksSummaryPageRows = saveBooksFilteredRows.slice(
    (saveBooksSummarySafePage - 1) * saveBooksSummaryPageSize,
    saveBooksSummarySafePage * saveBooksSummaryPageSize
  );

  function exportBooksPreviewExcel() {
    const rowsToExport = sortedBooks.filter((row) => !row._row_deleted);
    if (!rowsToExport.length) {
      setStatusMsg('No Books preview rows available for export.');
      return;
    }
    exportRowsAsExcelCsv(
      `Books_Preview_${financialYear}_${String(selectedEntityName || 'ENTITY').replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`,
      ['Row', 'Accounting Date', 'Voucher Type', 'Voucher No', 'Invoice Date', 'Invoice No', 'Party Name', 'PAN', 'TAN', 'Taxable', 'GST', 'Other', 'Invoice Total', 'TDS Payable', 'TDS Receivable', 'Narration', 'Status', 'Errors'],
      rowsToExport.map((row, index) => ([
        row._row_no || index + 1,
        row.accounting_date || '',
        row.voucher_type || '',
        row.voucher_no || '',
        row.invoice_date || '',
        row.invoice_no || '',
        row.party_name || '',
        row.party_pan || '',
        row.party_tan || '',
        Number(row.taxable_value || 0),
        Number(row.gst_amount || 0),
        Number(row.other || 0),
        Number(row.total_invoice_amount || 0),
        Number(row.tds_payable_amount || 0),
        Number(row.tds_receivable_amount || 0),
        row.narration || '',
        row._is_valid ? 'Valid' : 'Invalid',
        Array.isArray(row._errors) ? row._errors.join(' | ') : ''
      ]))
    );
    setStatusMsg(`Exported ${rowsToExport.length} Books preview row(s) to Excel.`);
  }

  function export26asSaveSummaryExcel() {
    if (!save26asFilteredRows.length) {
      setStatusMsg('No 26AS summary rows available for export.');
      return;
    }
    exportRowsAsExcelCsv(
      `26AS_Save_Summary_${financialYear}_${String(selectedEntityName || 'ENTITY').replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`,
      ['Row', 'Part', 'Deductor/Collector', 'TAN', 'Section', 'Transaction Date', 'Booking Date', 'Booking Status', 'Amount', 'Tax', 'Deposited', 'Remarks'],
      save26asFilteredRows.map((row) => ([
        row.row_no,
        row.part,
        row.name,
        row.tan,
        row.section_code,
        row.transaction_date,
        row.booking_date,
        row.booking_status,
        row.amount,
        row.tax_value,
        row.deposited,
        row.remarks
      ]))
    );
    setStatusMsg(`Exported ${save26asFilteredRows.length} 26AS summary row(s) to Excel.`);
  }

  function exportBooksSaveSummaryExcel() {
    if (!saveBooksFilteredRows.length) {
      setStatusMsg('No Books summary rows available for export.');
      return;
    }
    exportRowsAsExcelCsv(
      `Books_Save_Summary_${financialYear}_${String(selectedEntityName || 'ENTITY').replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`,
      ['Row', 'Category', 'Status', 'Accounting Date', 'Voucher Type', 'Voucher No', 'Invoice Date', 'Invoice No', 'Party Name', 'PAN', 'TAN', 'Invoice Total', 'TDS Payable', 'TDS Receivable', 'Details'],
      saveBooksFilteredRows.map((row) => ([
        row.row_no,
        saveCategoryLabel(row.category),
        row.row_status || row.status,
        row.accounting_date,
        row.voucher_type,
        row.voucher_no,
        row.invoice_date,
        row.invoice_no,
        row.party_name,
        row.party_pan,
        row.party_tan,
        row.total_invoice_amount,
        row.tds_payable_amount,
        row.tds_receivable_amount,
        row.changed_fields.length ? `Changed: ${row.changed_fields.join(', ')}` : row.error_text || row.row_status || 'Ready to save'
      ]))
    );
    setStatusMsg(`Exported ${saveBooksFilteredRows.length} Books summary row(s) to Excel.`);
  }

  const activePart = partsData.find((part) => part.part_name === selectedPart) || partsData[0];
  const activePartHasParentChild = !!activePart?.tables?.some((table: any) =>
    (table.columns || []).some((column: string) => String(column).includes('deductor_') || String(column).includes('collector_') || String(column).includes('total_'))
    && (table.columns || []).some((column: string) => String(column).includes('transaction_') || String(column).includes('section') || String(column).includes('status_of_booking'))
  );
  const scopedEntityPan = resolvePreferredPan(currentEntityContext.pan, selectedClient?.pan);
  const displayedEntityPan = resolvePreferredPan(currentEntityContext.pan, selectedClient?.pan, header?.pan) || '-';
  const matchChecks = {
    pan: header.pan && scopedEntityPan ? String(header.pan).toUpperCase() === scopedEntityPan : null,
    fy: header.financial_year && financialYear ? String(header.financial_year) === String(financialYear) : null,
    ay: header.assessment_year && assessmentYear ? String(header.assessment_year) === String(assessmentYear) : null
  };
  const overallMatchStatus =
    [matchChecks.pan, matchChecks.fy, matchChecks.ay].every((value) => value === true) ? 'Matched'
      : [matchChecks.pan, matchChecks.fy, matchChecks.ay].some((value) => value === false) ? 'Mismatch'
        : 'Not Checked';
  const has26asWork = Boolean(importBatchId || previewRows.length || headerReady);
  const hasBooksWork = Boolean(booksDraftIds.length || booksPreviewRows.length || booksSavedRows.length);

  return (
    <div className="panel portal-sync-screen data-dock-screen">
      <div className="portal-sync-hero"><div className="portal-sync-hero-orb" /><h3>Data Dock Upload</h3></div>

      <Card title="Entity Scope">
        <div className="portal-sync-grid">
          <div className="portal-field">
            <label>Entity</label>
            <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
              {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
              {!clients.length && currentEntityContext.id ? (
                <option value="">
                  {currentEntityContext.name || `Entity #${currentEntityContext.id}`}
                </option>
              ) : null}
            </select>
          </div>
          <div className="portal-field">
            <label>FY / Tax Year</label>
            <select value={financialYear} onChange={(e) => setFinancialYear(e.target.value)}>
              {fyOptions.map((fy) => <option key={fy} value={fy}>{`FY ${fy}`}</option>)}
            </select>
          </div>
          <div className="portal-field">
            <label>Entity PAN</label>
            <input value={displayedEntityPan} readOnly />
          </div>
        </div>
        <div className="portal-badge-row">
          <Badge label={`Entity: ${selectedEntityName}`} kind="info" />
          <Badge label={`FY: ${financialYear}`} kind="ok" />
          <Badge label={`Scope ID: ${clientYearId || 'Will create on save'}`} kind={clientYearId ? 'ok' : 'warn'} />
        </div>
      </Card>

      <Card title="Data Dock Modules">
        <div className="dd-module-grid">
          <button
            className={`dd-module-card ${activeDockSection === '26as' ? 'active' : ''}`}
            onClick={() => setActiveDockSection('26as')}
          >
            <h4>26AS</h4>
            <p>Upload ZIP, convert, preview and save 26AS data.</p>
            <div className="portal-badge-row">
              <Badge label={has26asWork ? 'In Progress' : 'Not Started'} kind={has26asWork ? 'ok' : 'warn'} />
              <Badge label={`Rows: ${previewRows.length}`} kind="info" />
            </div>
          </button>
          <button
            className={`dd-module-card ${activeDockSection === 'books' ? 'active' : ''}`}
            onClick={() => setActiveDockSection('books')}
          >
            <h4>Books Upload</h4>
            <p>Upload books files, validate preview, and save books data.</p>
            <div className="portal-badge-row">
              <Badge label={hasBooksWork ? 'In Progress' : 'Not Started'} kind={hasBooksWork ? 'ok' : 'warn'} />
              <Badge label={`Drafts: ${booksDraftIds.length}`} kind={booksDraftIds.length ? 'ok' : 'info'} />
            </div>
          </button>
        </div>
        <div className="quick-row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
          <button className="btn-secondary dd-btn" onClick={() => { setActiveDockSection('26as'); void loadLatest26asPreview({ manual: true }); }} disabled={loading26asPreview}>
            {loading26asPreview ? 'Loading 26AS...' : 'Load 26AS From Database'}
          </button>
          <button className="btn-secondary dd-btn" onClick={() => { setActiveDockSection('books'); void loadLatestBooksPreview({ manual: true }); }} disabled={loadingBooksPreview}>
            {loadingBooksPreview ? 'Loading Books...' : 'Load Books From Database'}
          </button>
        </div>
        {activeDockSection !== 'overview' ? (
          <div className="quick-row" style={{ marginTop: 8 }}>
            <button className="btn-secondary dd-btn" onClick={() => setActiveDockSection('overview')}>Back To Module Cards</button>
          </div>
        ) : null}
      </Card>

      {activeDockSection !== 'overview' && statusMsg ? <Card title="Status"><p>{statusMsg}</p></Card> : null}

      {activeDockSection === '26as' ? (
        <>
      <Card title="Upload 26AS (ZIP + Parse)">
        <div className="quick-row dd-upload-row" style={{ flexWrap: 'wrap' }}>
          <div
            className={`dd-dropzone ${dragOver ? 'active' : ''}`}
            onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDropFiles}
            onClick={() => folderInputRef.current?.click()}
          >
            <input ref={folderInputRef} type="file" accept=".zip,application/zip" onChange={(e) => onPickSource(e.target.files)} />
            <span>Drag and drop ZIP here or click to choose ZIP</span>
          </div>
          <button className="btn-upload dd-btn dd-upload-btn" onClick={uploadZip}>{requirePassword ? 'Retry with Password' : 'Upload ZIP'}</button>
          <button className="btn-primary dd-btn dd-convert-btn" onClick={convertUploadedData} disabled={!uploadedReady || convertBusy}>{convertBusy ? 'Converting...' : 'Convert'}</button>
          <button className="btn-secondary dd-btn" onClick={() => loadLatest26asPreview({ manual: true })} disabled={loading26asPreview || convertBusy}>{loading26asPreview ? 'Loading Preview...' : 'Load From Database'}</button>
        </div>
        <div className="quick-row dd-upload-meta-row" style={{ flexWrap: 'wrap' }}>
          <input
            type="password"
            placeholder="ZIP password (only if required)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <select value={selectedFile} onChange={(e) => setSelectedFile(e.target.value)} disabled={candidates.length <= 1}>
            <option value="">Select extracted file (if prompted)</option>
            {candidates.map((entry) => <option key={entry}>{entry}</option>)}
          </select>
          {requirePassword ? <Badge label="Password Required" kind="warn" /> : null}
          {candidates.length > 1 ? <Badge label="File Selection Required" kind="warn" /> : null}
        </div>
        <p>Picked: {pickedFiles.length} file(s) | ZIP: {zipFile?.name || '-'} | Progress: {uploadProgress}%</p>
        <div style={{ height: 8, background: '#dbeafe', borderRadius: 12 }}>
          <div style={{ width: `${uploadProgress}%`, height: '100%', background: 'linear-gradient(90deg,#06b6d4,#2563eb)', borderRadius: 12, transition: 'width .25s ease' }} />
        </div>
      </Card>

      <Card title="Header Extracted">
        {!headerReady ? <p style={{ margin: 0, color: '#6b7280' }}>No extracted data yet. Upload and Convert to view details.</p>
          : (
            <div className="quick-row header-badges" style={{ flexWrap: 'wrap' }}>
              <Badge label={`Assessee: ${header.name_of_assessee || '-'}`} kind="warn" />
              <Badge label={`PAN: ${header.pan || '-'}`} kind="info" />
              <Badge label={`Created: ${header.file_creation_date || '-'}`} kind="info" />
              <Badge label={`FY: ${compactYearRange(header.financial_year || '-')}`} kind="ok" />
              <Badge label={`AY: ${compactYearRange(header.assessment_year || '-')}`} kind="ok" />
              <Badge label={`Address: ${header.address || '-'}`} kind="info" />
              <Badge label={`Match Status: ${overallMatchStatus}`} kind={overallMatchStatus === 'Matched' ? 'ok' : overallMatchStatus === 'Mismatch' ? 'risk' : 'warn'} />
            </div>
          )}
      </Card>

      <Card title="26AS Data Preview">
        <section className="preview-section">
          <div className="quick-row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <div className="portal-badge-row">
              <Badge label={`Rows: ${filtered.length}`} kind="info" />
              <Badge label={`Batch: ${importBatchId || '-'}`} kind="warn" />
            </div>
            <button className={`preview-toggle ${show26asPreview ? 'expanded' : 'collapsed'}`} onClick={() => setShow26asPreview((value) => !value)}>
              <span className="preview-toggle-label">{show26asPreview ? 'Hide Preview' : 'Show Preview'}</span>
              <span className="preview-toggle-icon">{show26asPreview ? '^' : 'v'}</span>
            </button>
          </div>

          {show26asPreview ? (
            <>
              <div className="quick-row filters" style={{ flexWrap: 'wrap' }}>
                <input placeholder="Search any field" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
                <select value={partFilter} onChange={(e) => setPartFilter(e.target.value)}><option value="">All Parts</option><option>PART-I</option><option>PART-VI</option><option>PART-X</option></select>
                <input placeholder="Filter TAN" value={tanFilter} onChange={(e) => setTanFilter(e.target.value)} />
                <input placeholder="Filter section" value={sectionFilter} onChange={(e) => setSectionFilter(e.target.value)} />
                <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}><option value="part">Part</option><option value="tan">TAN</option><option value="section_code">Section</option><option value="transaction_date">Transaction Date</option></select>
                <select value={sortDir} onChange={(e) => setSortDir(e.target.value as 'asc' | 'desc')}><option value="asc">Asc</option><option value="desc">Desc</option></select>
              </div>

              <div className="quick-row part-tabs" style={{ flexWrap: 'nowrap', marginBottom: 6 }}>
                {partsSummary.map((part) => <button key={part.part_name} className={selectedPart === part.part_name ? 'btn-primary dd-btn' : 'btn-secondary dd-btn'} onClick={() => setSelectedPart(part.part_name)}>{part.part_name} ({part.record_count})</button>)}
              </div>

              {activePart ? (
                <>
                  <p style={{ margin: '4px 0', fontWeight: 600 }}>
                    {activePart.part_name} {activePart.part_title ? `- ${activePart.part_title}` : ''} ({activePart.status})
                    {' '}| Parent-child mode: <span style={{ color: activePartHasParentChild ? '#15803d' : '#64748b' }}>{activePartHasParentChild ? 'ON' : 'OFF'}</span>
                  </p>
                  {activePart.status === 'NO_TRANSACTIONS' ? <p style={{ margin: 0 }}>No Transactions Present</p> : null}
                  {activePart.tables.map((table: any, tableIndex: number) => {
                    const tableRows = table.rows || [];
                    const filteredTableRows = tableRows.filter((row: any) => !search || JSON.stringify(row).toLowerCase().includes(search.toLowerCase()));
                    const startIndex = (page - 1) * pageSize;
                    const pagedTableRows = filteredTableRows.slice(startIndex, startIndex + pageSize);
                    return (
                      <div key={`${activePart.part_name}-${table.table_name}-${tableIndex}`} style={{ marginTop: 8 }}>
                        <p style={{ margin: '4px 0', fontWeight: 600 }}>{table.table_name} (Rows: {filteredTableRows.length})</p>
                        <GridTable
                          columns={table.columns.map((column: string) => friendlyColumn(column))}
                          rows={pagedTableRows.map((row: any) => {
                            const mapped: Record<string, any> = {};
                            table.columns.forEach((column: string) => { mapped[friendlyColumn(column)] = row[column] ?? ''; });
                            return mapped;
                          })}
                        />
                      </div>
                    );
                  })}
                </>
              ) : null}

              <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
                <Badge label={`Total Amount: ${fmt(totals.amount)}`} kind="ok" />
                <Badge label={`Total TDS/TCS: ${fmt(totals.tax)}`} kind="warn" />
                <Badge label={`Total Deposited: ${fmt(totals.deposited)}`} kind="ok" />
                <button className="btn-secondary dd-btn" onClick={() => setPage((p) => Math.max(1, p - 1))}>Prev</button>
                <button className="btn-secondary dd-btn" onClick={() => setPage((p) => p + 1)}>Next</button>
                <button className="btn-secondary dd-btn" onClick={downloadExcel} disabled={!importBatchId}>Download Excel</button>
                <button className="btn-primary dd-btn" onClick={open26asSaveSummary} disabled={busy || !importBatchId}>{busy ? 'Saving...' : 'Save 26AS Data'}</button>
              </div>
            </>
          ) : null}
        </section>
      </Card>
      </>
      ) : null}

      {activeDockSection === 'books' ? (
      <Card title="Books Upload & Review">
        <section className="preview-section">
          <div className="quick-row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <div className="portal-badge-row">
              <Badge label={`Books files: ${booksFiles.length}`} kind="info" />
              <Badge label={`Drafts: ${booksDraftIds.length}`} kind={booksDraftIds.length ? 'ok' : 'warn'} />
              <Badge label={`Session: ${booksPreviewSessionId ? booksPreviewSessionId.slice(-12) : '-'}`} kind="info" />
              <Badge label={`Valid: ${booksValidCount}`} kind="ok" />
              <Badge label={`Invalid: ${booksInvalidCount}`} kind={booksInvalidCount ? 'risk' : 'ok'} />
            </div>
            <button className={`preview-toggle ${showBooksWorkspace ? 'expanded' : 'collapsed'}`} onClick={() => setShowBooksWorkspace((value) => !value)}>
              <span className="preview-toggle-label">{showBooksWorkspace ? 'Hide Books Workspace' : 'Show Books Workspace'}</span>
              <span className="preview-toggle-icon">{showBooksWorkspace ? '^' : 'v'}</span>
            </button>
          </div>

          {showBooksWorkspace ? (
            <>
              <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
                <button
                  className={booksWorkspaceMode === 'tds_full' ? 'btn-primary dd-btn' : 'btn-secondary dd-btn'}
                  onClick={() => setBooksWorkspaceMode('tds_full')}
                >
                  Full Workspace
                </button>
                <button
                  className={booksWorkspaceMode === 'compact' ? 'btn-primary dd-btn' : 'btn-secondary dd-btn'}
                  onClick={() => setBooksWorkspaceMode('compact')}
                >
                  Compact 26AS Workspace
                </button>
                <Badge label={booksWorkspaceMode === 'tds_full' ? 'Includes Transaction / Ledger / COA Upload' : 'Compact Books Upload'} kind="info" />
              </div>

              {booksWorkspaceMode === 'tds_full' ? (
                <div style={{ border: '1px solid #dbeafe', borderRadius: 12, padding: 10, background: '#f8fbff' }}>
                  <div className="portal-badge-row" style={{ marginBottom: 8 }}>
                    <Badge label={`26AS Isolated Company ID: ${isolatedTdsCompanyId}`} kind="info" />
                    <Badge label={`Scope: ${isolatedTdsCompanyName}`} kind="ok" />
                  </div>
                  <IsolatedTdsWorkspace companyId={isolatedTdsCompanyId} companyName={isolatedTdsCompanyName} />
                </div>
              ) : (
                <>
                  <div className="quick-row" style={{ flexWrap: 'wrap' }}>
                    <input type="file" multiple onChange={(e) => setBooksFiles(Array.from(e.target.files || []))} />
                    <button className="btn-secondary dd-btn" onClick={() => downloadBooksTemplate('csv')}>Download Template CSV</button>
                    <button className="btn-secondary dd-btn" onClick={() => downloadBooksTemplate('xlsx')}>Download Template Excel</button>
                    <button className="btn-warning dd-btn" onClick={uploadBooksAndSync} disabled={booksBusy}>{booksBusy ? 'Validating...' : 'Upload & Validate Books'}</button>
                    <button className="btn-secondary dd-btn" onClick={() => loadLatestBooksPreview({ manual: true })} disabled={loadingBooksPreview || booksBusy}>{loadingBooksPreview ? 'Loading Preview...' : 'Load From Database'}</button>
                    <button className="btn-primary dd-btn" onClick={() => void openBooksSaveSummary()} disabled={booksBusy || booksSummaryLoading || !booksPreviewRows.length}>{booksSummaryLoading ? 'Preparing...' : booksBusy ? 'Saving...' : 'Save Books Data'}</button>
                  </div>

                  <h4 className="dd-subtitle">Books Preview</h4>
                  <div className="quick-row filters" style={{ flexWrap: 'wrap' }}>
                    <input placeholder="Search any field" value={booksSearch} onChange={(e) => { setBooksSearch(e.target.value); setBooksPage(1); }} />
                    <select value={booksSortBy} onChange={(e) => setBooksSortBy(e.target.value)}>
                      <option value="invoice_no">Invoice No</option>
                      <option value="party_name">Party Name</option>
                      <option value="voucher_type">Voucher Type</option>
                      <option value="accounting_date">Accounting Date</option>
                    </select>
                    <select value={booksSortDir} onChange={(e) => setBooksSortDir(e.target.value as 'asc' | 'desc')}>
                      <option value="asc">Asc</option>
                      <option value="desc">Desc</option>
                    </select>
                    <select value={String(booksPreviewPageSize)} onChange={(e) => { setBooksPreviewPageSize(Number(e.target.value)); setBooksPage(1); }}>
                      <option value="10">10 / page</option>
                      <option value="20">20 / page</option>
                      <option value="50">50 / page</option>
                    </select>
                    <label className="portal-check" style={{ marginLeft: 0 }}>
                      <input
                        type="checkbox"
                        checked={booksShowDecimals}
                        onChange={(e) => {
                          setShowAmountDecimals(e.target.checked);
                          setBooksShowDecimals(e.target.checked);
                        }}
                      />
                      Show decimals
                    </label>
                  </div>

              <div style={{ maxHeight: 320, overflow: 'auto', border: '1px solid #e2e8f0', borderRadius: 10 }}>
                <table className="dd-summary-table">
                  <thead>
                    <tr>
                      {BOOKS_PREVIEW_COLUMNS.map((column) => (
                        <th key={`preview-col-${column.key}`}>
                          <button
                            type="button"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, border: 'none', background: 'transparent', cursor: 'pointer', color: '#0f172a' }}
                            onClick={(event) => openBooksFilterPopup(column.key, event.currentTarget)}
                          >
                            <span>{column.label}</span>
                            {booksPreviewFilters[column.key]?.length ? <span className="dd-summary-chip">{booksPreviewFilters[column.key].length}</span> : null}
                          </button>
                        </th>
                      ))}
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedBooks.map((row, index) => {
                      const rowId = String(row._local_id || `books-preview-${index + 1}`);
                      const isEditing = Boolean(booksRowEditing[rowId]) && !row._row_deleted;
                      const draft = booksRowDrafts[rowId] || {};
                      return (
                        <tr key={rowId} className={`${row._errors?.length ? 'dd-summary-row-invalid' : ''} ${row._row_deleted ? 'row-error' : ''}`}>
                          {BOOKS_PREVIEW_COLUMNS.map((column) => {
                            const rawValue = column.key === '_errors'
                              ? (Array.isArray(row._errors) ? row._errors.join(' | ') : '')
                              : (isEditing ? (draft[column.key] ?? row[column.key]) : row[column.key]);
                            if (column.key === '_row_no') return <td key={`${rowId}-${column.key}`}>{row._row_no || '-'}</td>;
                            if (column.key === '_errors') return <td key={`${rowId}-${column.key}`}>{rawValue || 'OK'}</td>;
                            if (isEditing && BOOKS_EDITABLE_FIELDS.includes(column.key)) {
                              return (
                                <td key={`${rowId}-${column.key}`}>
                                  <input
                                    value={String(rawValue ?? '')}
                                    onChange={(e) => updateBooksDraftValue(rowId, column.key, e.target.value)}
                                    style={{ width: '100%' }}
                                  />
                                </td>
                              );
                            }
                            if (BOOKS_NUMERIC_FIELDS.has(column.key)) return <td key={`${rowId}-${column.key}`}>{fmt(Number(rawValue || 0))}</td>;
                            return <td key={`${rowId}-${column.key}`}>{String(rawValue || '-')}</td>;
                          })}
                          <td>
                            <div className="quick-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                              {!row._row_deleted ? (
                                isEditing ? (
                                  <button className="btn-secondary dd-btn" onClick={() => commitBooksRowEdit(rowId)}>Done</button>
                                ) : booksRowUndoSnapshots[rowId] ? (
                                  <button className="btn-secondary dd-btn" onClick={() => undoBooksCommittedRowEdit(rowId)}>Undo</button>
                                ) : (
                                  <button className="btn-secondary dd-btn" onClick={() => startBooksRowEdit(rowId)}>Edit</button>
                                )
                              ) : (
                                <span style={{ color: '#64748b' }}>Deleted</span>
                              )}
                              {isEditing ? <button className="btn-secondary dd-btn" onClick={() => cancelBooksRowEdit(rowId)}>Cancel</button> : null}
                              <button className="btn-warning dd-btn" onClick={() => toggleBooksRowDelete(rowId)}>{row._row_deleted ? 'Undo Delete' : 'Delete'}</button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {!pagedBooks.length ? (
                      <tr>
                        <td colSpan={BOOKS_PREVIEW_COLUMNS.length + 1} className="dd-summary-empty">No preview rows match current filters.</td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>

              <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
                <Badge label={`Records: ${filteredBooks.length}`} kind="info" />
                <Badge label={`Total Amount: ${fmt(booksTotals.amount)}`} kind="ok" />
                <Badge label={`Total TDS/TCS: ${fmt(booksTotals.tax)}`} kind="warn" />
                <Badge label={`Total Deposited: ${fmt(booksTotals.deposited)}`} kind="ok" />
                <Badge label={`Deleted: ${booksDeletedCount}`} kind={booksDeletedCount ? 'warn' : 'info'} />
                <button className="btn-secondary dd-btn" onClick={() => setBooksPage((p) => Math.max(1, p - 1))} disabled={booksPreviewSafePage <= 1}>Prev</button>
                <button className="btn-secondary dd-btn" onClick={() => setBooksPage((p) => Math.min(booksPreviewTotalPages, p + 1))} disabled={booksPreviewSafePage >= booksPreviewTotalPages}>Next</button>
                <Badge label={`Page ${booksPreviewSafePage}/${booksPreviewTotalPages}`} kind="info" />
                <button className="btn-secondary dd-btn" onClick={exportBooksPreviewExcel}>Export Excel</button>
              </div>

              <h4 className="dd-subtitle">Saved Books Data</h4>
              <div className="quick-row filters" style={{ flexWrap: 'wrap' }}>
                <input type="date" value={booksFilterFromDate} onChange={(e) => setBooksFilterFromDate(e.target.value)} />
                <input type="date" value={booksFilterToDate} onChange={(e) => setBooksFilterToDate(e.target.value)} />
                <input placeholder="Party name" value={booksFilterPartyName} onChange={(e) => setBooksFilterPartyName(e.target.value)} />
                <input placeholder="PAN" value={booksFilterPan} onChange={(e) => setBooksFilterPan(e.target.value)} />
                <input placeholder="Invoice no" value={booksFilterInvoiceNo} onChange={(e) => setBooksFilterInvoiceNo(e.target.value)} />
                <input placeholder="Voucher type" value={booksFilterVoucherType} onChange={(e) => setBooksFilterVoucherType(e.target.value)} />
                <button className="btn-secondary dd-btn" onClick={() => loadSavedBooksData()}>Apply Filters</button>
                <button className="btn-secondary dd-btn" onClick={() => exportSavedBooks('csv')}>Export CSV</button>
                <button className="btn-secondary dd-btn" onClick={() => exportSavedBooks('xlsx')}>Export Excel</button>
                <label className="portal-check" style={{ marginLeft: 0 }}>
                  <input
                    type="checkbox"
                    checked={booksShowDecimals}
                    onChange={(e) => {
                      setShowAmountDecimals(e.target.checked);
                      setBooksShowDecimals(e.target.checked);
                    }}
                  />
                  Show decimals
                </label>
              </div>

              <div className="portal-badge-row">
                <Badge label={`Taxable: ${fmt(Number(booksSavedTotals.taxable_value || 0))}`} kind="ok" />
                <Badge label={`GST: ${fmt(Number(booksSavedTotals.gst_amount || 0))}`} kind="ok" />
                <Badge label={`Invoice Amount: ${fmt(Number(booksSavedTotals.total_invoice_amount || 0))}`} kind="info" />
                <Badge label={`TDS Payable: ${fmt(Number(booksSavedTotals.tds_payable_amount || 0))}`} kind="warn" />
                <Badge label={`TDS Receivable: ${fmt(Number(booksSavedTotals.tds_receivable_amount || 0))}`} kind="warn" />
              </div>

              <GridTable
                columns={['ID', 'Date', 'Voucher', 'Invoice', 'Party', 'PAN', 'Taxable', 'GST', 'Total', 'Payable', 'Receivable']}
                rows={booksSavedRows.slice(0, 200).map((row) => ({
                  ID: row.id,
                  Date: row.accounting_date,
                  Voucher: `${row.voucher_type} / ${row.voucher_no}`,
                  Invoice: row.invoice_no,
                  Party: row.party_name,
                  PAN: row.party_pan,
                  Taxable: fmt(Number(row.taxable_value || 0)),
                  GST: fmt(Number(row.gst_amount || 0)),
                  Total: fmt(Number(row.total_invoice_amount || 0)),
                  Payable: fmt(Number(row.tds_payable_amount || 0)),
                  Receivable: fmt(Number(row.tds_receivable_amount || 0))
                }))}
              />

              <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
                <select value={booksEditId} onChange={(e) => setBooksEditId(e.target.value)}>
                  <option value="">Select row ID</option>
                  {booksSavedRows.slice(0, 200).map((row) => <option key={row.id} value={row.id}>{row.id.slice(0, 8)} | {row.invoice_no}</option>)}
                </select>
                <select value={booksEditField} onChange={(e) => setBooksEditField(e.target.value)}>
                  <option value="narration">Narration</option>
                  <option value="party_name">Party Name</option>
                  <option value="party_pan">Party PAN</option>
                  <option value="voucher_type">Voucher Type</option>
                  <option value="taxable_value">Taxable Value</option>
                  <option value="gst_amount">GST Amount</option>
                  <option value="other">Other</option>
                  <option value="total_invoice_amount">Total Invoice Amount</option>
                  <option value="tds_payable_amount">TDS Payable Amount</option>
                  <option value="tds_receivable_amount">TDS Receivable Amount</option>
                </select>
                <input placeholder="New value" value={booksEditValue} onChange={(e) => setBooksEditValue(e.target.value)} />
                <button className="btn-secondary dd-btn" onClick={() => updateSavedBooksRow()}>Edit Row</button>
                <button className="btn-warning dd-btn" onClick={() => booksEditId && deleteSavedBooksRow(booksEditId)}>Delete Row</button>
              </div>
                </>
              )}
            </>
          ) : null}
        </section>
      </Card>
      ) : null}

      {booksWorkspaceMode === 'compact' && booksFilterPopup.open ? (
        <div className="dd-modal-backdrop" onClick={closeBooksFilterPopup}>
          <div
            className="dd-modal-card"
            style={{ width: 360, maxHeight: 'calc(100vh - 40px)', position: 'absolute', top: booksFilterPopup.top, left: booksFilterPopup.left }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="dd-modal-header">
              <h4>{BOOKS_PREVIEW_COLUMNS.find((column) => column.key === booksFilterPopup.column)?.label || 'Filter'}</h4>
              <p>Select values to keep in preview grid.</p>
            </div>
            <div className="dd-modal-body">
              <input
                value={booksFilterPopupSearch}
                onChange={(e) => setBooksFilterPopupSearch(e.target.value)}
                placeholder="Search values"
              />
              <div style={{ maxHeight: 240, overflow: 'auto', border: '1px solid #e2e8f0', borderRadius: 8, padding: 8, marginTop: 8 }}>
                <label className="portal-check">
                  <input
                    type="checkbox"
                    checked={booksFilterPopupOptions.length > 0 && booksFilterPopupOptions.every((value) => booksFilterPopupSelection.includes(value))}
                    onChange={(e) => {
                      if (e.target.checked) setBooksFilterPopupSelection(Array.from(new Set([...(booksFilterPopupSelection || []), ...booksFilterPopupOptions])));
                      else setBooksFilterPopupSelection((prev) => prev.filter((value) => !booksFilterPopupOptions.includes(value)));
                    }}
                  />
                  Select all
                </label>
                {booksFilterPopupOptions.map((value) => (
                  <label key={`books-filter-${booksFilterPopup.column}-${value}`} className="portal-check" style={{ display: 'flex' }}>
                    <input
                      type="checkbox"
                      checked={booksFilterPopupSelection.includes(value)}
                      onChange={(e) => setBooksFilterPopupSelection((prev) => (
                        e.target.checked
                          ? Array.from(new Set([...prev, value]))
                          : prev.filter((entry) => entry !== value)
                      ))}
                    />
                    {value || '(Blank)'}
                  </label>
                ))}
                {!booksFilterPopupOptions.length ? <p className="dd-summary-empty" style={{ padding: 6 }}>No values found.</p> : null}
              </div>
            </div>
            <div className="dd-modal-actions">
              <button className="btn-secondary" onClick={() => clearBooksFilterSelection(booksFilterPopup.column)}>Clear</button>
              <button className="btn-secondary" onClick={closeBooksFilterPopup}>Cancel</button>
              <button className="btn-primary" onClick={applyBooksFilterSelection}>Apply</button>
            </div>
          </div>
        </div>
      ) : null}

      {save26asPopupOpen ? (
        <div className="dd-modal-backdrop">
          <div className="dd-modal-card dd-modal-card-wide">
            <div className="dd-modal-header">
              <h4>26AS Save Summary</h4>
              <p>Confirm save for selected entity and FY scope.</p>
            </div>
            <div className="dd-modal-body">
              <div className="portal-badge-row">
                <Badge label={`Entity: ${selectedEntityName}`} kind="info" />
                <Badge label={`FY: ${saveFinancialYear}`} kind="ok" />
                <Badge label={`AY: ${saveAssessmentYear}`} kind="ok" />
                <Badge label={`Rows: ${save26asSummaryCounts.total}`} kind="warn" />
                <Badge label={`Batch: ${importBatchId || '-'}`} kind="warn" />
              </div>

              <div className="dd-summary-stat-grid">
                <div className="dd-summary-stat-card">
                  <p>Total Rows</p>
                  <strong>{fmtNumber(save26asSummaryCounts.total)}</strong>
                </div>
                {save26asSummaryPartOptions.map((partName) => (
                  <div key={`summary-part-${partName}`} className="dd-summary-stat-card">
                    <p>{partName}</p>
                    <strong>{fmtNumber(save26asSummaryCounts.perPart[partName] || 0)}</strong>
                  </div>
                ))}
              </div>

              <div className="dd-summary-toolbar">
                <input
                  value={save26asSummarySearch}
                  onChange={(e) => { setSave26asSummarySearch(e.target.value); setSave26asSummaryPage(1); }}
                  placeholder="Search in save summary"
                />
                <select value={save26asSummaryPartFilter} onChange={(e) => { setSave26asSummaryPartFilter(e.target.value); setSave26asSummaryPage(1); }}>
                  <option value="all">All Parts</option>
                  {save26asSummaryPartOptions.map((partName) => (
                    <option key={`summary-filter-${partName}`} value={partName}>{partName}</option>
                  ))}
                </select>
                <select value={save26asSummarySortBy} onChange={(e) => setSave26asSummarySortBy(e.target.value as Save26asSummarySortBy)}>
                  <option value="part">Sort: Part</option>
                  <option value="name">Sort: Name</option>
                  <option value="tan">Sort: TAN</option>
                  <option value="section">Sort: Section</option>
                  <option value="transaction_date">Sort: Transaction Date</option>
                  <option value="amount">Sort: Amount</option>
                  <option value="tax">Sort: Tax</option>
                  <option value="deposited">Sort: Deposited</option>
                </select>
                <select value={save26asSummarySortDir} onChange={(e) => setSave26asSummarySortDir(e.target.value as SaveSummarySortDir)}>
                  <option value="asc">Asc</option>
                  <option value="desc">Desc</option>
                </select>
                <span className="dd-summary-chip">Filtered Rows: {save26asFilteredRows.length}</span>
              </div>

              <div className="dd-summary-table-wrap">
                <table className="dd-summary-table">
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Part</th>
                      <th>Deductor/Collector</th>
                      <th>TAN</th>
                      <th>Section</th>
                      <th>Transaction Date</th>
                      <th>Booking Date</th>
                      <th>Booking Status</th>
                      <th>Amount</th>
                      <th>Tax</th>
                      <th>Deposited</th>
                      <th>Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {save26asSummaryPageRows.map((row) => (
                      <tr key={`26as-summary-${row.row_no}-${row.part}-${row.tan}`}>
                        <td>{row.row_no}</td>
                        <td>{row.part || '-'}</td>
                        <td>{row.name || '-'}</td>
                        <td>{row.tan || '-'}</td>
                        <td>{row.section_code || '-'}</td>
                        <td>{row.transaction_date || '-'}</td>
                        <td>{row.booking_date || '-'}</td>
                        <td>{row.booking_status || '-'}</td>
                        <td>{fmt(row.amount)}</td>
                        <td>{fmt(row.tax_value)}</td>
                        <td>{fmt(row.deposited)}</td>
                        <td>{row.remarks || '-'}</td>
                      </tr>
                    ))}
                    {!save26asSummaryPageRows.length ? (
                      <tr>
                        <td colSpan={12} className="dd-summary-empty">No rows match current filters.</td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>

              <div className="dd-summary-pagination">
                <div>Page {save26asSummarySafePage}/{save26asSummaryTotalPages}</div>
                <div className="dd-summary-pagination-actions">
                  <button className="btn-secondary" onClick={() => setSave26asSummaryPage((p) => Math.max(1, p - 1))}>Prev</button>
                  <button className="btn-secondary" onClick={() => setSave26asSummaryPage((p) => Math.min(save26asSummaryTotalPages, p + 1))}>Next</button>
                  <select value={save26asSummaryPageSize} onChange={(e) => { setSave26asSummaryPageSize(Number(e.target.value)); setSave26asSummaryPage(1); }}>
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                  </select>
                </div>
              </div>

              <div className="quick-row dd-summary-duplicate-row" style={{ marginTop: 12, flexWrap: 'wrap' }}>
                <label className="dd-modal-label">Duplicate Handling</label>
                <select value={duplicateAction} onChange={(e) => setDuplicateAction(e.target.value)}>
                  <option value="skip">Skip duplicates</option>
                  <option value="overwrite_all">Overwrite all existing data</option>
                  <option value="append">Append to existing data</option>
                  <option value="replace">Replace existing batch (Legacy)</option>
                  <option value="new_version">Save as new version (Legacy)</option>
                </select>
              </div>
            </div>
            <div className="dd-modal-actions">
              <button className="btn-secondary" onClick={export26asSaveSummaryExcel} disabled={!save26asFilteredRows.length}>Export Excel</button>
              <button className="btn-secondary" onClick={() => setSave26asPopupOpen(false)} disabled={busy}>Cancel</button>
              <button className="btn-primary" onClick={performSaveRecords} disabled={busy || !importBatchId}>{busy ? 'Saving...' : 'Confirm Save'}</button>
            </div>
          </div>
        </div>
      ) : null}

      {saveBooksPopupOpen ? (
        <div className="dd-modal-backdrop">
          <div className="dd-modal-card dd-modal-card-wide">
            <div className="dd-modal-header">
              <h4>Books Save Summary</h4>
              <p>Confirm save for selected entity and FY scope.</p>
            </div>
            <div className="dd-modal-body">
              <div className="portal-badge-row">
                <Badge label={`Entity: ${selectedEntityName}`} kind="info" />
                <Badge label={`FY: ${financialYear}`} kind="ok" />
                <Badge label={`AY: ${assessmentYear}`} kind="ok" />
                <Badge label={`Rows: ${saveBooksSummaryCounts.total}`} kind="warn" />
                <Badge label={`Valid: ${saveBooksSummaryCounts.valid}`} kind="ok" />
                <Badge label={`Invalid: ${saveBooksSummaryCounts.invalid}`} kind={saveBooksSummaryCounts.invalid ? 'risk' : 'ok'} />
                <Badge label={`Selected: ${saveBooksSummaryCounts.selected}`} kind="info" />
                <Badge label={`Selected Saveable: ${saveBooksSummaryCounts.selectedSaveable}`} kind="ok" />
              </div>

              <div className="dd-summary-stat-grid">
                <div className="dd-summary-stat-card">
                  <p>Total Rows</p>
                  <strong>{fmtNumber(saveBooksSummaryCounts.total)}</strong>
                </div>
                <div className="dd-summary-stat-card">
                  <p>Valid Rows</p>
                  <strong>{fmtNumber(saveBooksSummaryCounts.valid)}</strong>
                </div>
                <div className="dd-summary-stat-card">
                  <p>Invalid Rows</p>
                  <strong>{fmtNumber(saveBooksSummaryCounts.invalid)}</strong>
                </div>
                <div className="dd-summary-stat-card">
                  <p>Selected Rows</p>
                  <strong>{fmtNumber(saveBooksSummaryCounts.selected)}</strong>
                </div>
              </div>
              <div className="portal-badge-row">
                <Badge label={`New: ${saveBooksSummaryCounts.categories.new}`} kind="ok" />
                <Badge label={`Modified: ${saveBooksSummaryCounts.categories.modified}`} kind="warn" />
                <Badge label={`Deleted: ${saveBooksSummaryCounts.categories.deleted}`} kind="risk" />
                <Badge label={`Duplicate: ${saveBooksSummaryCounts.categories.duplicate}`} kind="info" />
                <Badge label={`Saveable: ${saveBooksSummaryCounts.saveable}`} kind="ok" />
              </div>

              <div className="dd-summary-toolbar">
                <button className="btn-secondary" onClick={() => applyBooksSummaryGlobalSelection(true)}>Select All Saveable</button>
                <button className="btn-secondary" onClick={() => applyBooksSummaryGlobalSelection(false)}>Clear Selection</button>
                <input
                  value={saveBooksSummarySearch}
                  onChange={(e) => { setSaveBooksSummarySearch(e.target.value); setSaveBooksSummaryPage(1); }}
                  placeholder="Search in save summary"
                />
                <select value={saveBooksSummaryCategoryFilter} onChange={(e) => { setSaveBooksSummaryCategoryFilter(e.target.value as 'all' | BooksSaveSummaryCategory); setSaveBooksSummaryPage(1); }}>
                  <option value="all">All Categories</option>
                  <option value="new">New</option>
                  <option value="modified">Modified</option>
                  <option value="deleted">Deleted</option>
                  <option value="duplicate">Duplicate</option>
                  <option value="invalid">Invalid</option>
                </select>
                <select value={saveBooksSummaryStatusFilter} onChange={(e) => { setSaveBooksSummaryStatusFilter(e.target.value as 'all' | 'valid' | 'invalid'); setSaveBooksSummaryPage(1); }}>
                  <option value="all">All Status</option>
                  <option value="valid">Valid</option>
                  <option value="invalid">Invalid</option>
                </select>
                <select value={saveBooksSummarySortBy} onChange={(e) => setSaveBooksSummarySortBy(e.target.value as SaveBooksSummarySortBy)}>
                  <option value="row">Sort: Row</option>
                  <option value="category">Sort: Category</option>
                  <option value="status">Sort: Status</option>
                  <option value="accounting_date">Sort: Accounting Date</option>
                  <option value="voucher_type">Sort: Voucher Type</option>
                  <option value="invoice_no">Sort: Invoice No</option>
                  <option value="party_name">Sort: Party Name</option>
                  <option value="pan">Sort: PAN</option>
                  <option value="invoice_total">Sort: Invoice Total</option>
                  <option value="tds_payable">Sort: TDS Payable</option>
                  <option value="tds_receivable">Sort: TDS Receivable</option>
                </select>
                <select value={saveBooksSummarySortDir} onChange={(e) => setSaveBooksSummarySortDir(e.target.value as SaveSummarySortDir)}>
                  <option value="asc">Asc</option>
                  <option value="desc">Desc</option>
                </select>
                <select value={booksSummaryDuplicateMode} onChange={(e) => setBooksSummaryDuplicateMode(e.target.value as 'overwrite' | 'append')}>
                  <option value="overwrite">Duplicates: Overwrite</option>
                  <option value="append">Duplicates: Append</option>
                </select>
                <span className="dd-summary-chip">Filtered Rows: {saveBooksFilteredRows.length}</span>
              </div>

              <div className="dd-summary-table-wrap">
                <table className="dd-summary-table">
                  <thead>
                    <tr>
                      <th>Select</th>
                      <th>Row</th>
                      <th>Category</th>
                      <th>Status</th>
                      <th>Accounting Date</th>
                      <th>Voucher Type</th>
                      <th>Voucher No</th>
                      <th>Invoice Date</th>
                      <th>Invoice No</th>
                      <th>Party Name</th>
                      <th>PAN</th>
                      <th>TAN</th>
                      <th>Invoice Total</th>
                      <th>TDS Payable</th>
                      <th>TDS Receivable</th>
                      <th>Changes / Errors</th>
                    </tr>
                  </thead>
                  <tbody>
                    {saveBooksSummaryPageRows.map((row) => (
                      <tr key={`books-summary-${row.local_id}`} className={row.status === 'Invalid' ? 'dd-summary-row-invalid' : ''}>
                        <td>
                          <input
                            type="checkbox"
                            checked={row.selected}
                            disabled={!row.saveable}
                            onChange={(e) => toggleBooksSummarySelection(row.local_id, e.target.checked)}
                          />
                        </td>
                        <td>{row.row_no}</td>
                        <td>{saveCategoryLabel(row.category)}</td>
                        <td>
                          {row.row_status || row.status}
                          <div style={{ fontSize: 11, color: '#64748b' }}>{row.status}</div>
                        </td>
                        <td>{row.accounting_date || '-'}</td>
                        <td>{row.voucher_type || '-'}</td>
                        <td>{row.voucher_no || '-'}</td>
                        <td>{row.invoice_date || '-'}</td>
                        <td>{row.invoice_no || '-'}</td>
                        <td>{row.party_name || '-'}</td>
                        <td>{row.party_pan || '-'}</td>
                        <td>{row.party_tan || '-'}</td>
                        <td>{fmt(row.total_invoice_amount)}</td>
                        <td>{fmt(row.tds_payable_amount)}</td>
                        <td>{fmt(row.tds_receivable_amount)}</td>
                        <td>
                          {row.category === 'modified' && row.changed_fields.length ? (
                            <div style={{ maxHeight: 180, overflow: 'auto', border: '1px solid #fde68a', background: '#fffbeb', borderRadius: 6 }}>
                              <table style={{ minWidth: 360, fontSize: 11 }}>
                                <thead>
                                  <tr style={{ textAlign: 'left', color: '#92400e' }}>
                                    <th style={{ padding: '4px 6px' }}>Field</th>
                                    <th style={{ padding: '4px 6px' }}>Old Value</th>
                                    <th style={{ padding: '4px 6px' }}>New Value</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {row.changed_fields.map((field) => {
                                    const oldValue = row.existing_data?.[field];
                                    const newValue = row.new_data?.[field];
                                    const oldText = BOOKS_NUMERIC_FIELDS.has(field) ? fmt(Number(oldValue || 0)) : String(oldValue || '-');
                                    const newText = BOOKS_NUMERIC_FIELDS.has(field) ? fmt(Number(newValue || 0)) : String(newValue || '-');
                                    return (
                                      <tr key={`${row.local_id}-${field}`} style={{ borderTop: '1px solid #fde68a' }}>
                                        <td style={{ padding: '4px 6px', fontWeight: 600 }}>{booksSummaryFieldLabel(field)}</td>
                                        <td style={{ padding: '4px 6px', color: '#b91c1c' }}>{oldText}</td>
                                        <td style={{ padding: '4px 6px', color: '#065f46', fontWeight: 600 }}>{newText}</td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          ) : row.category === 'deleted' ? (
                            <span style={{ color: '#b91c1c' }}>Marked for deletion from saved records.</span>
                          ) : row.category === 'duplicate' ? (
                            <span style={{ color: '#6d28d9' }}>Duplicate row with no field changes.</span>
                          ) : row.category === 'invalid' ? (
                            <span style={{ color: '#b91c1c' }}>{row.error_text || 'Validation failed.'}</span>
                          ) : (
                            <span style={{ color: '#475569' }}>Ready to save.</span>
                          )}
                          {!row.saveable ? <div style={{ marginTop: 4, fontSize: 11, color: '#64748b' }}>Not saveable</div> : null}
                        </td>
                      </tr>
                    ))}
                    {!saveBooksSummaryPageRows.length ? (
                      <tr>
                        <td colSpan={16} className="dd-summary-empty">No rows match current filters.</td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>

              <div className="dd-summary-pagination">
                <div>Page {saveBooksSummarySafePage}/{saveBooksSummaryTotalPages}</div>
                <div className="dd-summary-pagination-actions">
                  <button className="btn-secondary" onClick={() => setSaveBooksSummaryPage((p) => Math.max(1, p - 1))}>Prev</button>
                  <button className="btn-secondary" onClick={() => setSaveBooksSummaryPage((p) => Math.min(saveBooksSummaryTotalPages, p + 1))}>Next</button>
                  <select value={saveBooksSummaryPageSize} onChange={(e) => { setSaveBooksSummaryPageSize(Number(e.target.value)); setSaveBooksSummaryPage(1); }}>
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="dd-modal-actions">
              <button className="btn-secondary" onClick={exportBooksSaveSummaryExcel} disabled={!saveBooksFilteredRows.length}>Export Excel</button>
              <button className="btn-secondary" onClick={() => setSaveBooksPopupOpen(false)} disabled={booksBusy}>Cancel</button>
              <button className="btn-primary" onClick={performSaveBooksData} disabled={booksBusy || saveBooksSummaryCounts.selected === 0}>{booksBusy ? 'Saving...' : 'Confirm Save'}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}


export function ImportHistory() {
  const [data, setData] = useState<any>({ batches: [], documents: [] });
  const [stateMsg, setStateMsg] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 10;
  async function load() {
    try {
      setData(await apiGet('/data/import-history'));
      setStateMsg('');
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  useEffect(() => { load(); }, []);
  const batches = [...(data.batches || [])].reverse();
  const totalPages = Math.max(1, Math.ceil(batches.length / pageSize));
  const paged = batches.slice((page - 1) * pageSize, page * pageSize);
  return (
    <Card title="Import History">
      <div className="quick-row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <button onClick={load}>Refresh</button>
        <div className="quick-row">
          <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>Prev</button>
          <span>Page {page}/{totalPages}</span>
          <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>Next</button>
        </div>
      </div>
      {stateMsg && <p>{stateMsg}</p>}
      <GridTable columns={['Batch', 'Status', 'Errors', 'Created']} rows={paged.map((b: any) => ({ Batch: b.id.slice(0, 8), Status: b.status, Errors: b.errorCount, Created: new Date(b.createdAt).toLocaleString() }))} />
    </Card>
  );
}

export function DataPreview() {
  const [data, setData] = useState<any>({ form26as: [], books: [] });
  const [view, setView] = useState<'26AS' | 'Books'>('26AS');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 12;
  const [stateMsg, setStateMsg] = useState('');
  async function load() {
    try {
      setData(await apiGet('/data/preview'));
      setStateMsg('');
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  useEffect(() => { load(); }, []);
  const rows = (view === '26AS' ? data.form26as : data.books).filter((x: any) => {
    const needle = search.trim().toLowerCase();
    if (!needle) return true;
    return [x.pan, x.tan, x.deductorName, x.section].join(' ').toLowerCase().includes(needle);
  });
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const paged = rows.slice((page - 1) * pageSize, page * pageSize);
  return (
    <Card title="Data Preview">
      <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
        <select value={view} onChange={(e) => { setView(e.target.value as '26AS' | 'Books'); setPage(1); }}>
          <option>26AS</option>
          <option>Books</option>
        </select>
        <input placeholder="Search PAN/TAN/Deductor/Section" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <Badge label={`Rows: ${rows.length}`} kind="info" />
        <Badge label={`TDS Sum: ${fmt(rows.reduce((sum: number, x: any) => sum + Number(x.tdsDeducted || 0), 0))}`} kind="ok" />
        <button onClick={load}>Refresh</button>
      </div>
      {stateMsg && <p>{stateMsg}</p>}
      <GridTable columns={['PAN', 'TAN', 'Deductor', 'Section', 'TDS', 'Quarter']} rows={paged.map((x: any) => ({ PAN: x.pan, TAN: x.tan, Deductor: x.deductorName, Section: x.section, TDS: fmt(x.tdsDeducted), Quarter: x.quarter || '-' }))} />
      <div className="quick-row" style={{ marginTop: 8 }}>
        <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>Prev</button>
        <span>Page {page}/{totalPages}</span>
        <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>Next</button>
      </div>
    </Card>
  );
}

export function MatchEngine() {
  const { years } = useClientsYears();
  const [clientYearId, setClientYearId] = useState('');
  const [runs, setRuns] = useState<any[]>([]);
  const [selectedRunId, setSelectedRunId] = useState('');
  const [metrics, setMetrics] = useState<any>(null);
  const [results, setResults] = useState<{ run: any; matches: any[]; mismatches: any[] } | null>(null);
  const [stateMsg, setStateMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [preset, setPreset] = useState<'Strict' | 'Balanced' | 'Flexible'>('Balanced');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedMatchId, setSelectedMatchId] = useState('');
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoProfile, setDemoProfile] = useState<'showcase' | 'high_match' | 'high_variance'>('showcase');
  const yearOptions = useMemo(() => {
    const byScope = new Map<string, ClientYear>();
    years.forEach((year) => {
      const key = `${year.clientId}::${normalizeFinancialYear(year.financialYear)}`;
      const existing = byScope.get(key);
      if (!existing) {
        byScope.set(key, year);
        return;
      }
      const existingTs = String(existing.updatedAt || existing.createdAt || '');
      const yearTs = String(year.updatedAt || year.createdAt || '');
      if (yearTs > existingTs) byScope.set(key, year);
    });
    return Array.from(byScope.values())
      .sort((a, b) => Number(String(b.financialYear || '0').slice(0, 4)) - Number(String(a.financialYear || '0').slice(0, 4)));
  }, [years]);

  useEffect(() => {
    if (!yearOptions.length) {
      if (clientYearId) setClientYearId('');
      return;
    }
    if (!yearOptions.some((year) => year.id === clientYearId)) {
      const preferred = resolvePreferredClientYear(yearOptions);
      setClientYearId(preferred?.id || yearOptions[0].id);
    }
  }, [yearOptions, clientYearId]);

  const selectedYear = useMemo(() => years.find((row) => row.id === clientYearId) || null, [years, clientYearId]);

  useEffect(() => {
    if (selectedYear) rememberActiveClientYear(selectedYear);
  }, [selectedYear?.id]);

  async function loadRuns() {
    if (!clientYearId) return;
    const y = years.find((row) => row.id === clientYearId);
    if (!y) return;
    const payload = await apiGet<any[]>(`/reconciliation/runs?clientId=${encodeURIComponent(y.clientId)}&clientYearId=${encodeURIComponent(y.id)}`);
    setRuns(payload);
    if (!selectedRunId && payload[0]) setSelectedRunId(payload[0].id);
  }

  async function loadRunData(runId: string) {
    if (!runId) return;
    setLoading(true);
    try {
      const [m, r] = await Promise.all([
        apiGet<any>(`/reconciliation/metrics/${runId}`),
        apiGet<{ run: any; matches: any[]; mismatches: any[] }>(`/reconciliation/results/${runId}`)
      ]);
      setMetrics(m);
      setResults(r);
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadRuns().catch(() => undefined); }, [clientYearId, years.length]);
  useEffect(() => { if (selectedRunId) loadRunData(selectedRunId).catch(() => undefined); }, [selectedRunId]);

  async function run() {
    const y = selectedYear || years.find((row) => row.id === clientYearId);
    if (!y) {
      setStateMsg('No client year available.');
      return;
    }
    rememberActiveClientYear(y);
    setBusy(true);
    try {
      const r = await apiPost<any>('/reconciliation/run', {
        clientId: y.clientId,
        clientYearId: y.id,
        preset,
        initiatedBy: 'system'
      });
      setStateMsg(`Reconciliation completed: run ${r.id.slice(0, 8)}.`);
      await loadRuns();
      setSelectedRunId(r.id);
      await loadRunData(r.id);
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function generateDemoDataset() {
    const y = selectedYear || years.find((row) => row.id === clientYearId);
    const entity = getEntityContext();
    if (!y) {
      setStateMsg('Select a financial year before generating demo data.');
      return;
    }
    rememberActiveClientYear(y);
    setDemoBusy(true);
    try {
      const payload = await apiPost<any>('/demo/books/generate', {
        clientId: y.clientId,
        clientYearId: y.id,
        financial_year: y.financialYear,
        assessment_year: y.assessmentYear,
        entity_id: entity.id ? String(entity.id) : undefined,
        entity_name: entity.name || undefined,
        preset,
        demo_profile: demoProfile,
        overwrite: true,
        auto_run_reconciliation: true
      });
      await loadRuns();
      if (payload?.reconciliationRun?.id) {
        setSelectedRunId(payload.reconciliationRun.id);
        await loadRunData(payload.reconciliationRun.id);
      }
      const scenarioText = Object.entries(payload?.scenarioCounts || {})
        .map(([name, count]) => `${name}: ${count}`)
        .join(', ');
      setStateMsg(
        `Demo books dataset generated (${payload?.demoProfile || demoProfile}) for FY ${y.financialYear}. Created ${payload?.createdBooksRows || 0} rows from ${payload?.source26Rows || 0} 26AS rows.` +
        (scenarioText ? ` Scenario coverage -> ${scenarioText}.` : '')
      );
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setDemoBusy(false);
    }
  }

  useEffect(() => {
    function onQuickRun() {
      void run();
    }
    function onGenerateDemo() {
      void generateDemoDataset();
    }
    function onQuickExport() {
      setStateMsg('Open Report Studio to export reports for this run.');
    }
    window.addEventListener('taxlens-quick-run', onQuickRun);
    window.addEventListener('taxlens-generate-demo', onGenerateDemo);
    window.addEventListener('taxlens-quick-export', onQuickExport);
    return () => {
      window.removeEventListener('taxlens-quick-run', onQuickRun);
      window.removeEventListener('taxlens-generate-demo', onGenerateDemo);
      window.removeEventListener('taxlens-quick-export', onQuickExport);
    };
  }, [clientYearId, selectedYear?.id, preset, demoProfile, years.length]);

  async function confirmMatch(id: string) {
    await apiPatch(`/reconciliation/match/${id}/confirm`, {});
    if (selectedRunId) await loadRunData(selectedRunId);
  }
  async function rejectMatch(id: string) {
    await apiPatch(`/reconciliation/match/${id}/reject`, { reason: 'Rejected in Match Engine review' });
    if (selectedRunId) await loadRunData(selectedRunId);
  }

  const matches = (results?.matches || []).filter((row) => {
    const statusOkay = !statusFilter || row.status === statusFilter;
    const searchOkay = !search || JSON.stringify(row).toLowerCase().includes(search.toLowerCase());
    return statusOkay && searchOkay;
  });
  const selectedMatch = matches.find((row) => row.id === selectedMatchId) || null;
  const steps = ['Normalizing', 'Blocking', 'Scoring', 'Group Matching', 'Gap Classification', 'Tax Impact', 'Report Ready'];
  const currentStage = results?.run?.stage || metrics?.run?.stage || 'Normalizing';
  const stageIndex = Math.max(0, steps.indexOf(currentStage));
  const progress = Number(results?.run?.progress || metrics?.run?.progress || 0);

  return (
    <div className="panel">
      <Card title="Match Engine Controls">
        <div className="quick-row" style={{ flexWrap: 'wrap' }}>
          <select value={clientYearId} onChange={(e) => {
            setClientYearId(e.target.value);
            const chosen = yearOptions.find((year) => year.id === e.target.value) || null;
            if (chosen) rememberActiveClientYear(chosen);
          }}>
            {yearOptions.map((y) => <option key={y.id} value={y.id}>{`${y.financialYear} / ${y.assessmentYear}`}</option>)}
          </select>
          <select value={preset} onChange={(e) => setPreset(e.target.value as any)}>
            <option value="Strict">Strict</option>
            <option value="Balanced">Balanced</option>
            <option value="Flexible">Flexible</option>
          </select>
          <select value={demoProfile} onChange={(e) => setDemoProfile(e.target.value as any)}>
            <option value="showcase">Demo Profile: Showcase</option>
            <option value="high_match">Demo Profile: High Match</option>
            <option value="high_variance">Demo Profile: High Variance</option>
          </select>
          <button onClick={() => void run()} disabled={busy}>{busy ? 'Running...' : 'Run Reconciliation'}</button>
          <button onClick={() => void generateDemoDataset()} disabled={demoBusy}>{demoBusy ? 'Generating...' : 'Generate Demo Dataset + Run'}</button>
          <select value={selectedRunId} onChange={(e) => setSelectedRunId(e.target.value)}>
            <option value="">Select Run</option>
            {runs.map((run) => <option key={run.id} value={run.id}>{`${run.id.slice(0, 8)} | ${run.status} | ${new Date(run.createdAt).toLocaleString()}`}</option>)}
          </select>
          <button onClick={() => void loadRuns()}>Refresh Runs</button>
        </div>
        {stateMsg ? <p>{stateMsg}</p> : null}
      </Card>

      <Card title="Reconciliation Progress">
        <div className="progress-track"><div className="progress-fill" style={{ width: `${progress}%` }} /></div>
        <div className="quick-row" style={{ flexWrap: 'wrap' }}>
          {steps.map((step, idx) => <Badge key={step} label={step} kind={idx <= stageIndex ? 'ok' : 'info'} />)}
        </div>
      </Card>

      <div className="grid">
        <Card title="Total 26AS Rows" value={String(metrics?.total26Rows || 0)} tone="sky" />
        <Card title="Total Books Rows" value={String(metrics?.totalBooksRows || 0)} tone="sky" />
        <Card title="Matched" value={String(metrics?.matchedCount || 0)} tone="mint" />
        <Card title="Partial" value={String(metrics?.partialCount || 0)} tone="amber" />
        <Card title="Needs Review" value={String(metrics?.needsReviewCount || 0)} tone="rose" />
        <Card title="Missing Books" value={String(metrics?.missingBooksCount || 0)} tone="rose" />
        <Card title="Missing 26AS" value={String(metrics?.missing26ASCount || 0)} tone="rose" />
        <Card title="Match %" value={`${Number(metrics?.matchPercentage || 0).toFixed(2)}%`} tone="mint" />
      </div>

      <Card title="Match Results">
        <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
          <input placeholder="Search match rows" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Status</option>
            {Array.from(new Set((results?.matches || []).map((row) => row.status))).map((status) => <option key={status}>{status}</option>)}
          </select>
          <Badge label={`Rows: ${matches.length}`} kind="info" />
          <Badge label={`Grouped: ${metrics?.groupedMatchCount || 0}`} kind="warn" />
        </div>
        {loading ? <p>Loading run data...</p> :
          <GridTable
            columns={['Match', 'Type', 'Status', 'Confidence', 'Amount Delta', 'TDS Delta', 'Date Delta', 'Actions']}
            rows={matches.slice(0, 300).map((row) => ({
              Match: row.id.slice(0, 8),
              Type: row.matchType || row.matchingType || '-',
              Status: row.status,
              Confidence: `${Number(row.confidence || 0).toFixed(2)}%`,
              'Amount Delta': fmt(Number(row.amountDelta || 0)),
              'TDS Delta': fmt(Number(row.tdsDelta || 0)),
              'Date Delta': row.dateDeltaDays ?? '-',
              Actions: (
                <div className="quick-row">
                  <button onClick={() => setSelectedMatchId(row.id)}>View</button>
                  <button onClick={() => void confirmMatch(row.id)}>Confirm</button>
                  <button onClick={() => void rejectMatch(row.id)}>Reject</button>
                </div>
              )
            }))}
          />}
      </Card>

      {selectedMatch ? (
        <Card title={`Match Detail ${selectedMatch.id.slice(0, 8)}`}>
          <div className="quick-row" style={{ flexWrap: 'wrap' }}>
            <Badge label={`Status: ${selectedMatch.status}`} kind="info" />
            <Badge label={`Confidence: ${Number(selectedMatch.confidence || 0).toFixed(2)}%`} kind="ok" />
            <Badge label={`Reason Codes: ${(selectedMatch.matchReasonCodes || []).join(', ') || '-'}`} kind="warn" />
          </div>
          <p>{selectedMatch.explanation || '-'}</p>
          <GridTable
            columns={['Metric', 'Value']}
            rows={Object.entries(selectedMatch.scoreBreakdown || {}).map(([k, v]) => ({ Metric: k, Value: String(v) }))}
          />
        </Card>
      ) : null}
    </div>
  );
}

export function GapFinderList() {
  const { years } = useClientsYears();
  const [runs, setRuns] = useState<any[]>([]);
  const [runId, setRunId] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [risk, setRisk] = useState('');
  const [type, setType] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [owner, setOwner] = useState('');
  const [priority, setPriority] = useState('');
  const [groupBy, setGroupBy] = useState<'none' | 'deductor' | 'section' | 'root'>('none');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedGapId, setSelectedGapId] = useState('');
  const [assignTo, setAssignTo] = useState('reviewer-1');
  const [commentText, setCommentText] = useState('');
  const [stateMsg, setStateMsg] = useState('');
  const pageSize = 12;

  async function loadRuns() {
    const y = resolvePreferredClientYear(years);
    if (!y) return;
    rememberActiveClientYear(y);
    const payload = await apiGet<any[]>(`/reconciliation/runs?clientId=${encodeURIComponent(y.clientId)}&clientYearId=${encodeURIComponent(y.id)}`);
    setRuns(payload);
    if (!runId && payload[0]) setRunId(payload[0].id);
  }

  async function load() {
    const params = new URLSearchParams();
    if (runId) params.set('runId', runId);
    if (risk) params.set('risk', risk);
    if (type) params.set('type', type);
    if (statusFilter) params.set('status', statusFilter);
    if (owner) params.set('owner', owner);
    if (priority) params.set('priority', priority);
    const data = await apiGet<any[]>(`/gaps${params.toString() ? `?${params.toString()}` : ''}`);
    setRows(data);
    setSelectedIds([]);
  }

  useEffect(() => { loadRuns().catch(() => undefined); }, [years.length]);
  useEffect(() => { if (runId) load().catch(() => undefined); }, [runId]);

  async function review(id: string) { await apiPatch('/gaps/' + id + '/review', { comment: 'Reviewed in Gap Finder' }); await load(); }
  async function ignore(id: string) { await apiPatch('/gaps/' + id + '/ignore', { reason: 'Validated and ignored by reviewer' }); await load(); }
  async function resolve(id: string) { await apiPatch('/gaps/' + id + '/resolve', { reason: 'Resolved through reconciliation workflow' }); await load(); }
  async function assign(id: string, assignee: string) { await apiPatch('/gaps/' + id + '/assign', { assignedTo: assignee }); await load(); }
  async function addComment(id: string, comment: string) { await apiPost('/gaps/' + id + '/comment', { comment }); await load(); }
  async function bulk(action: string) {
    if (!selectedIds.length) {
      setStateMsg('Select gap rows for bulk action.');
      return;
    }
    const body: any = { ids: selectedIds, action };
    if (action === 'assign') body.assignedTo = assignTo;
    if (action === 'ignore' || action === 'resolve') body.reason = 'Bulk update from Gap Finder';
    await apiPatch('/gaps/bulk', body);
    setStateMsg(`Bulk ${action} done for ${selectedIds.length} gaps.`);
    await load();
  }
  async function exportSelected() {
    const response = await fetch(moduleApiUrl('/gaps/export'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: selectedIds })
    });
    if (!response.ok) {
      setStateMsg('Gap export failed.');
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gaps_export.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  const filtered = rows;
  const grouped: Array<{ key: string; rows: any[] }> = groupBy === 'none'
    ? [{ key: 'All', rows: filtered }]
    : (Object.entries(filtered.reduce((acc, row) => {
      const key = groupBy === 'deductor' ? (row.deductorGroup || '-') : groupBy === 'section' ? (row.sectionGroup || '-') : (row.rootCause || '-');
      if (!acc[key]) acc[key] = [];
      acc[key].push(row);
      return acc;
    }, {} as Record<string, any[]>)) as Array<[string, any[]]>).map(([key, value]) => ({ key, rows: value }));
  const flatRows: any[] = grouped.flatMap((bucket) => bucket.rows as any[]);
  const totalPages = Math.max(1, Math.ceil(flatRows.length / pageSize));
  const paged: any[] = flatRows.slice((page - 1) * pageSize, page * pageSize);
  const riskOptions = Array.from(new Set(rows.map((r) => r.riskLevel || '')));
  const typeOptions = Array.from(new Set(rows.map((r) => r.gapType || r.type || '')));
  const statusOptions = Array.from(new Set(rows.map((r) => r.workflowStatus || r.status || '')));
  const selectedGap = rows.find((row) => row.id === selectedGapId) || null;

  function toggleSelection(id: string) {
    setSelectedIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  }

  return (
    <Card title="Gap Finder List">
      <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
        <select value={runId} onChange={(e) => setRunId(e.target.value)}>
          <option value="">Select Run</option>
          {runs.map((run) => <option key={run.id} value={run.id}>{`${run.id.slice(0, 8)} | ${run.status}`}</option>)}
        </select>
        <select value={risk} onChange={(e) => { setRisk(e.target.value); setPage(1); }}>
          <option value="">All Risk</option>
          {riskOptions.map((x) => <option key={x}>{x}</option>)}
        </select>
        <select value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}>
          <option value="">All Type</option>
          {typeOptions.map((x) => <option key={x}>{x}</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
          <option value="">All Status</option>
          {statusOptions.map((x) => <option key={x}>{x}</option>)}
        </select>
        <input placeholder="Owner" value={owner} onChange={(e) => setOwner(e.target.value)} />
        <select value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="">All Priority</option>
          <option value="P0">P0</option>
          <option value="P1">P1</option>
          <option value="P2">P2</option>
          <option value="P3">P3</option>
        </select>
        <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as any)}>
          <option value="none">No Group</option>
          <option value="deductor">Group by Deductor</option>
          <option value="section">Group by Section</option>
          <option value="root">Group by Root Cause</option>
        </select>
        <button onClick={() => void load()}>Apply</button>
        <button onClick={load}>Refresh</button>
        <Badge label={`Selected: ${selectedIds.length}`} kind="warn" />
      </div>
      <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
        <input value={assignTo} onChange={(e) => setAssignTo(e.target.value)} placeholder="Assignee" />
        <button onClick={() => void bulk('assign')}>Bulk Assign</button>
        <button onClick={() => void bulk('review')}>Bulk Review</button>
        <button onClick={() => void bulk('resolve')}>Bulk Resolve</button>
        <button onClick={() => void bulk('ignore')}>Bulk Ignore</button>
        <button onClick={() => void exportSelected()}>Export Selected</button>
      </div>
      {stateMsg ? <p>{stateMsg}</p> : null}
      <GridTable columns={['Pick', 'Type', 'Root Cause', 'Risk', 'Priority', 'Status', 'Impact', 'TDS', 'Owner', 'Actions']} rows={paged.map((r) => ({
        Pick: <input type="checkbox" checked={selectedIds.includes(r.id)} onChange={() => toggleSelection(r.id)} />,
        Type: r.gapType || r.type,
        'Root Cause': r.rootCause || '-',
        Risk: r.riskLevel,
        Priority: r.priority || '-',
        Status: r.workflowStatus || r.status,
        Impact: fmt(Number(r.financialImpact || 0)),
        TDS: fmt(Number(r.tdsImpact || 0)),
        Owner: r.assignedTo || '-',
        Actions: (
          <div className="quick-row">
            <button onClick={() => setSelectedGapId(r.id)}>View</button>
            <button onClick={() => void review(r.id)}>Review</button>
            <button onClick={() => void resolve(r.id)}>Resolve</button>
            <button onClick={() => void ignore(r.id)}>Ignore</button>
            <button onClick={() => void assign(r.id, assignTo)}>Assign</button>
          </div>
        )
      }))} />
      <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
        <button onClick={() => void load()}>Reload Gaps</button>
        <Badge label={`Open: ${rows.filter((r) => (r.workflowStatus || r.status) === 'Open').length}`} kind="risk" />
        <Badge label={`In Review: ${rows.filter((r) => (r.workflowStatus || r.status) === 'In Review').length}`} kind="warn" />
        <Badge label={`Resolved: ${rows.filter((r) => (r.workflowStatus || r.status) === 'Resolved').length}`} kind="ok" />
      </div>
      <div className="quick-row" style={{ marginTop: 8 }}>
        <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>Prev</button>
        <span>Page {page}/{totalPages}</span>
        <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>Next</button>
      </div>
      {selectedGap ? (
        <Card title={`Gap Detail ${selectedGap.id.slice(0, 8)}`}>
          <div className="quick-row" style={{ flexWrap: 'wrap' }}>
            <Badge label={`Type: ${selectedGap.gapType || selectedGap.type}`} kind="warn" />
            <Badge label={`Risk: ${selectedGap.riskLevel}`} kind="risk" />
            <Badge label={`Priority: ${selectedGap.priority || '-'}`} kind="info" />
            <Badge label={`Owner: ${selectedGap.assignedTo || '-'}`} kind="info" />
          </div>
          <p><strong>Suggested Action:</strong> {selectedGap.suggestedAction || '-'}</p>
          <p><strong>Linked 26AS Rows:</strong> {(selectedGap.linked26ASRows || []).join(', ') || '-'}</p>
          <p><strong>Linked Books Rows:</strong> {(selectedGap.linkedBooksRows || []).join(', ') || '-'}</p>
          <textarea value={commentText} onChange={(e) => setCommentText(e.target.value)} placeholder="Add reviewer comment" />
          <div className="quick-row">
            <button onClick={() => selectedGapId && commentText.trim() && void addComment(selectedGapId, commentText.trim())}>Add Comment</button>
          </div>
          <GridTable
            columns={['Comments']}
            rows={(selectedGap.reviewerComments || []).map((comment: string) => ({ Comments: comment }))}
          />
        </Card>
      ) : null}
    </Card>
  );
}
export function GapFinderDetail() { return <GapFinderList />; }

export function TaxImpact() {
  const { years } = useClientsYears();
  const [runs, setRuns] = useState<any[]>([]);
  const [runId, setRunId] = useState('');
  const [summary, setSummary] = useState<any>(null);
  const [gapTypeFilter, setGapTypeFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [deductorFilter, setDeductorFilter] = useState('');
  const [simulateResolvedPct, setSimulateResolvedPct] = useState(25);
  const [stateMsg, setStateMsg] = useState('');

  async function loadRuns() {
    const y = resolvePreferredClientYear(years);
    if (!y) return;
    rememberActiveClientYear(y);
    const payload = await apiGet<any[]>(`/reconciliation/runs?clientId=${encodeURIComponent(y.clientId)}&clientYearId=${encodeURIComponent(y.id)}`);
    setRuns(payload);
    if (!runId && payload[0]) setRunId(payload[0].id);
  }

  async function loadTaxImpact(selectedRunId: string) {
    if (!selectedRunId) return;
    const existing = await apiGet<any[]>(`/tax-impact?runId=${encodeURIComponent(selectedRunId)}`);
    if (existing[0]) {
      setSummary(existing[0]);
      return;
    }
    const run = runs.find((r) => r.id === selectedRunId);
    if (!run) return;
    const created = await apiPost<any>('/tax-impact', { clientId: run.clientId, clientYearId: run.clientYearId, runId: selectedRunId });
    setSummary(created);
  }

  useEffect(() => { loadRuns().catch(() => undefined); }, [years.length]);
  useEffect(() => { if (runId) loadTaxImpact(runId).catch((e) => setStateMsg(toErrorMessage(e))); }, [runId, runs.length]);

  if (!summary) return <Card title="Tax Impact"><p>No tax impact summary found yet. Run reconciliation first.</p>{stateMsg ? <p>{stateMsg}</p> : null}</Card>;

  const gapImpacts = (summary.gapTypeImpact || []).filter((row: any) => !gapTypeFilter || row.gapType === gapTypeFilter);
  const deductorRows = (summary.deductorWiseBlockedTDS || []).filter((row: any) => !deductorFilter || String(row.deductor || '').toLowerCase().includes(deductorFilter.toLowerCase()));
  const sectionRows = (summary.sectionWiseBlockedTDS || []).filter((row: any) => !sectionFilter || String(row.section || '').toLowerCase().includes(sectionFilter.toLowerCase()));
  const traceRows = (summary.traceRows || []).filter((row: any) => !gapTypeFilter || row.gapType === gapTypeFilter);
  const gapTypeOptions: string[] = Array.from(new Set((summary.gapTypeImpact || []).map((row: any) => String(row?.gapType || "")))).filter((value): value is string => Boolean(value));
  const simulatedBlocked = Number(summary.blockedTds || 0) * Math.max(0, 1 - (simulateResolvedPct / 100));
  const simulatedRisk = Math.max(0, Number(summary.clientRiskScore || 0) * Math.max(0, 1 - (simulateResolvedPct / 130)));

  return (
    <div className="panel">
      <Card title="Tax Impact Controls">
        <div className="quick-row" style={{ flexWrap: 'wrap' }}>
          <select value={runId} onChange={(e) => setRunId(e.target.value)}>
            <option value="">Select Run</option>
            {runs.map((run) => <option key={run.id} value={run.id}>{`${run.id.slice(0, 8)} | ${run.status}`}</option>)}
          </select>
          <select value={gapTypeFilter} onChange={(e) => setGapTypeFilter(e.target.value)}>
            <option value="">All Gap Types</option>
            {gapTypeOptions.map((gapType) => <option key={gapType} value={gapType}>{gapType}</option>)}
          </select>
          <input placeholder="Deductor filter" value={deductorFilter} onChange={(e) => setDeductorFilter(e.target.value)} />
          <input placeholder="Section filter" value={sectionFilter} onChange={(e) => setSectionFilter(e.target.value)} />
          <button onClick={() => runId && void loadTaxImpact(runId)}>Refresh</button>
          <button onClick={() => window.alert('Use Report Studio to export Tax Impact sections.')}>Export</button>
        </div>
      </Card>

      <div className="grid">
        <Card title="Total 26AS TDS" value={fmt(Number(summary.total26AS || 0))} tone="mint" />
        <Card title="Total Books TDS" value={fmt(Number(summary.totalBooks || 0))} tone="mint" />
        <Card title="Claimable TDS" value={fmt(Number(summary.claimableTds || 0))} tone="sky" />
        <Card title="Blocked TDS" value={fmt(Number(summary.blockedTds || 0))} tone="amber" />
        <Card title="Mismatch Value" value={fmt(Number(summary.incomeMismatchValue || 0))} tone="rose" />
        <Card title="Risk Score" value={String(Number(summary.clientRiskScore || 0).toFixed(2))} tone="rose" />
        <Card title="Risk Level" value={summary.riskLevel || '-'} tone="rose" />
      </div>

      <Card title="Risk Drivers">
        <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
          {(summary.riskDrivers || []).map((driver: any) => (
            <div key={driver.driver} className="risk-chip">
              <strong>{driver.driver}</strong>
              <span>{driver.value}</span>
            </div>
          ))}
        </div>
        <p>{summary.riskScoreExplanation || '-'}</p>
      </Card>

      <Card title="What-If Simulation (Resolve Gaps)">
        <div className="quick-row" style={{ flexWrap: 'wrap' }}>
          <label>Resolve %</label>
          <input type="range" min={0} max={100} value={simulateResolvedPct} onChange={(e) => setSimulateResolvedPct(Number(e.target.value))} />
          <Badge label={`Resolved: ${simulateResolvedPct}%`} kind="ok" />
          <Badge label={`Simulated Blocked TDS: ${fmt(simulatedBlocked)}`} kind="warn" />
          <Badge label={`Simulated Risk Score: ${simulatedRisk.toFixed(2)}`} kind="risk" />
        </div>
      </Card>

      <Card title="Gap-Type Impact Breakdown">
        <GridTable
          columns={['Gap Type', 'Count', 'Financial Impact', 'TDS Impact']}
          rows={gapImpacts.map((row: any) => ({
            'Gap Type': row.gapType,
            Count: row.count,
            'Financial Impact': fmt(Number(row.financialImpact || 0)),
            'TDS Impact': fmt(Number(row.tdsImpact || 0))
          }))}
        />
      </Card>

      <Card title="Deductor-wise Blocked TDS">
        <GridTable
          columns={['Deductor', 'Blocked TDS']}
          rows={deductorRows.map((row: any) => ({ Deductor: row.deductor, 'Blocked TDS': fmt(Number(row.blockedTds || 0)) }))}
        />
      </Card>

      <Card title="Section-wise Blocked TDS">
        <GridTable
          columns={['Section', 'Blocked TDS']}
          rows={sectionRows.map((row: any) => ({ Section: row.section, 'Blocked TDS': fmt(Number(row.blockedTds || 0)) }))}
        />
      </Card>

      <Card title="Row-Level Traceability">
        <GridTable
          columns={['Match', 'Gap Type', 'Row26 TDS', 'RowBooks TDS', 'Claimable', 'Blocked', 'Reason']}
          rows={traceRows.slice(0, 400).map((row: any) => ({
            Match: row.matchId ? String(row.matchId).slice(0, 8) : '-',
            'Gap Type': row.gapType || '-',
            'Row26 TDS': fmt(Number(row.row26Tds || 0)),
            'RowBooks TDS': fmt(Number(row.rowBooksTds || 0)),
            Claimable: fmt(Number(row.claimableTds || 0)),
            Blocked: fmt(Number(row.blockedTds || 0)),
            Reason: row.blockedReason || '-'
          }))}
        />
      </Card>
    </div>
  );
}

export function ActionDesk() {
  const [actions, setActions] = useState<any[]>([]);
  const [mismatches, setMismatches] = useState<any[]>([]);
  const [runs, setRuns] = useState<any[]>([]);
  const [selectedRunId, setSelectedRunId] = useState('');
  const [newAction, setNewAction] = useState({ mismatchId: '', assignedTo: 'reviewer-1', priority: 'High', status: 'Pending' });
  const [stateMsg, setStateMsg] = useState('');
  const [queueFilter, setQueueFilter] = useState<'all' | 'high' | 'mine' | 'pending' | 'aging'>('all');
  async function load() {
    const [a, r] = await Promise.all([apiGet<any[]>('/actions'), apiGet<any[]>('/reconciliation/runs')]);
    setActions(a);
    setRuns(r);
    const runId = selectedRunId || r[0]?.id || '';
    if (!selectedRunId && runId) setSelectedRunId(runId);
    const q = runId ? `?runId=${encodeURIComponent(runId)}` : '';
    const g = await apiGet<any[]>(`/gaps${q}`);
    setMismatches(g);
  }
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (mismatches[0] && !newAction.mismatchId) setNewAction((s) => ({ ...s, mismatchId: mismatches[0].id }));
  }, [mismatches]);
  async function createAction() {
    if (!newAction.mismatchId || !newAction.assignedTo.trim()) {
      setStateMsg('Select mismatch and assignee to create action.');
      return;
    }
    try {
      await apiPost('/actions', { ...newAction, comments: ['Initial assignment'] });
      setStateMsg('Action created.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  async function markDone(id: string) {
    try {
      await apiPatch('/actions/' + id, { status: 'Completed' });
      setStateMsg('Action marked completed.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  async function startReview(gapId: string) {
    await apiPatch(`/gaps/${gapId}/review`, { comment: 'Started from Action Desk' });
    await load();
  }
  async function assignGap(gapId: string, assignee: string) {
    await apiPatch(`/gaps/${gapId}/assign`, { assignedTo: assignee });
    await load();
  }
  async function resolveGap(gapId: string) {
    await apiPatch(`/gaps/${gapId}/resolve`, { reason: 'Resolved from Action Desk quick action' });
    await load();
  }
  async function ignoreGap(gapId: string) {
    await apiPatch(`/gaps/${gapId}/ignore`, { reason: 'Ignored from Action Desk quick action' });
    await load();
  }
  async function generateReportForRun() {
    if (!selectedRunId) {
      setStateMsg('Select run first.');
      return;
    }
    await apiPost('/reports/generate-pack', { reconciliationRunId: selectedRunId, generatedBy: 'manager' });
    setStateMsg('Report pack generated for selected run.');
  }
  const queued = mismatches.filter((gap) => {
    if (queueFilter === 'high') return ['High', 'Critical'].includes(String(gap.riskLevel || ''));
    if (queueFilter === 'mine') return String(gap.assignedTo || '').toLowerCase() === 'reviewer-1';
    if (queueFilter === 'pending') return ['Open', 'In Review'].includes(String(gap.workflowStatus || gap.status || 'Open'));
    if (queueFilter === 'aging') return Number(gap.agingDays || 0) >= 30;
    return true;
  }).sort((a, b) => Number(b.financialImpact || 0) - Number(a.financialImpact || 0));

  return (
    <Card title="Action Desk">
      <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
        <select value={selectedRunId} onChange={(e) => setSelectedRunId(e.target.value)}>
          <option value="">Select Run</option>
          {runs.map((run) => <option key={run.id} value={run.id}>{`${run.id.slice(0, 8)} | ${run.status}`}</option>)}
        </select>
        <select value={queueFilter} onChange={(e) => setQueueFilter(e.target.value as any)}>
          <option value="all">All Queue</option>
          <option value="high">High Risk</option>
          <option value="mine">Assigned To Me</option>
          <option value="pending">Pending Review</option>
          <option value="aging">Aging 30+ Days</option>
        </select>
        <select value={newAction.mismatchId} onChange={(e) => setNewAction({ ...newAction, mismatchId: e.target.value })}>
          {mismatches.map((m) => <option key={m.id} value={m.id}>{`${m.id.slice(0, 6)} | ${m.type} | ${m.riskLevel}`}</option>)}
        </select>
        <input value={newAction.assignedTo} onChange={(e) => setNewAction({ ...newAction, assignedTo: e.target.value })} placeholder="Assignee" />
        <select value={newAction.priority} onChange={(e) => setNewAction({ ...newAction, priority: e.target.value })}><option>Low</option><option>Medium</option><option>High</option></select>
        <button onClick={createAction}>Create Action</button>
        <button onClick={() => void generateReportForRun()}>Generate Report</button>
        <button onClick={load}>Refresh</button>
      </div>
      <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
        <Badge label={`Queue: ${queued.length}`} kind="info" />
        <Badge label={`High/Critical: ${mismatches.filter((gap) => ['High', 'Critical'].includes(String(gap.riskLevel || ''))).length}`} kind="risk" />
        <Badge label={`Pending: ${mismatches.filter((gap) => ['Open', 'In Review'].includes(String(gap.workflowStatus || gap.status || 'Open'))).length}`} kind="warn" />
      </div>
      <GridTable columns={['Mismatch', 'Type', 'Risk', 'Priority', 'Aging', 'Owner', 'Status', 'Actions']} rows={queued.slice(0, 120).map((gap) => ({
        Mismatch: String(gap.id || '').slice(0, 8),
        Type: gap.gapType || gap.type || '-',
        Risk: gap.riskLevel || '-',
        Priority: gap.priority || '-',
        Aging: `${gap.agingDays || 0}d`,
        Owner: gap.assignedTo || '-',
        Status: gap.workflowStatus || gap.status || '-',
        Actions: (
          <div className="quick-row">
            <button onClick={() => void startReview(gap.id)}>Start</button>
            <button onClick={() => void assignGap(gap.id, newAction.assignedTo)}>Assign</button>
            <button onClick={() => void resolveGap(gap.id)}>Resolve</button>
            <button onClick={() => void ignoreGap(gap.id)}>Ignore</button>
          </div>
        )
      }))} />
      <GridTable columns={['Mismatch', 'Assignee', 'Priority', 'Status']} rows={actions.map((a) => ({ Mismatch: String(a.mismatchId || '').slice(0, 6), Assignee: a.assignedTo, Priority: a.priority, Status: a.status }))} />
      {stateMsg && <p>{stateMsg}</p>}
      <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
        {actions.filter((a) => a.status !== 'Completed').slice(0, 10).map((a) => <button key={a.id} onClick={() => markDone(a.id)}>Mark Done {String(a.mismatchId || '').slice(0, 4)}</button>)}
      </div>
    </Card>
  );
}

export function DeductorFollowUp() {
  const [items, setItems] = useState<any[]>([]);
  const [mismatches, setMismatches] = useState<Mismatch[]>([]);
  const [draft, setDraft] = useState({ mismatchId: '', reason: 'TDS not reflected in 26AS', draftMessage: 'Please file correction statement.' });
  const [stateMsg, setStateMsg] = useState('');
  async function load() {
    const [f, g] = await Promise.all([apiGet<any[]>('/follow-ups'), apiGet<Mismatch[]>('/gaps')]);
    setItems(f);
    setMismatches(g);
  }
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (mismatches[0] && !draft.mismatchId) setDraft((s) => ({ ...s, mismatchId: mismatches[0].id }));
  }, [mismatches]);
  async function add() {
    if (!draft.mismatchId || !draft.reason.trim() || !draft.draftMessage.trim()) {
      setStateMsg('Mismatch, reason and draft message are required.');
      return;
    }
    try {
      await apiPost('/follow-ups', { ...draft, history: [] });
      setStateMsg('Follow-up created.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  async function closeFollowup(id: string) {
    try {
      await apiPatch('/follow-ups/' + id, { status: 'Closed' });
      setStateMsg('Follow-up closed.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  return (
    <Card title="Deductor Follow-up">
      <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
        <select value={draft.mismatchId} onChange={(e) => setDraft({ ...draft, mismatchId: e.target.value })}>
          {mismatches.map((m) => <option key={m.id} value={m.id}>{`${m.id.slice(0, 6)} | ${m.type}`}</option>)}
        </select>
        <input value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} />
        <input value={draft.draftMessage} onChange={(e) => setDraft({ ...draft, draftMessage: e.target.value })} />
        <button onClick={add}>Create Follow-up</button>
      </div>
      <GridTable columns={['Mismatch', 'Reason', 'Draft', 'Status']} rows={items.map((x) => ({ Mismatch: String(x.mismatchId || '').slice(0, 6), Reason: x.reason, Draft: x.draftMessage, Status: x.status || 'Open' }))} />
      {stateMsg && <p>{stateMsg}</p>}
      <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
        {items.filter((x) => (x.status || 'Open') !== 'Closed').slice(0, 10).map((x) => <button key={x.id} onClick={() => closeFollowup(x.id)}>Close {String(x.mismatchId || '').slice(0, 4)}</button>)}
      </div>
    </Card>
  );
}

export function ReportStudio() {
  const { years } = useClientsYears();
  const [runs, setRuns] = useState<any[]>([]);
  const [reports, setReports] = useState<any[]>([]);
  const [sections, setSections] = useState<string[]>([]);
  const [selectedSections, setSelectedSections] = useState<string[]>([]);
  const [selectedRunId, setSelectedRunId] = useState('');
  const [stateMsg, setStateMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [reportType, setReportType] = useState('26AS reconciliation report');
  const [format, setFormat] = useState('XLSX');
  const [wizardStep, setWizardStep] = useState(1);

  async function loadAll() {
    const [s, r] = await Promise.all([apiGet<string[]>('/reports/sections'), apiGet<any[]>('/reports')]);
    setSections(s);
    if (!selectedSections.length) setSelectedSections(s);
    setReports(r);
    const preferredYear = resolvePreferredClientYear(years);
    if (preferredYear) {
      rememberActiveClientYear(preferredYear);
      const runList = await apiGet<any[]>(`/reconciliation/runs?clientId=${encodeURIComponent(preferredYear.clientId)}&clientYearId=${encodeURIComponent(preferredYear.id)}`);
      setRuns(runList);
      if (!selectedRunId && runList[0]) setSelectedRunId(runList[0].id);
    }
  }
  useEffect(() => { loadAll().catch(() => undefined); }, [years.length]);

  function toggleSection(section: string) {
    setSelectedSections((prev) => prev.includes(section) ? prev.filter((x) => x !== section) : [...prev, section]);
  }

  async function generateSingle() {
    if (!selectedRunId) {
      setStateMsg('Select reconciliation run.');
      return;
    }
    if (!selectedSections.length) {
      setStateMsg('Select at least one section.');
      return;
    }
    setBusy(true);
    try {
      await apiPost('/reports', {
        reportType,
        format,
        generatedBy: 'reviewer-1',
        sections: selectedSections,
        reconciliationRunId: selectedRunId
      });
      setStateMsg('Report generated successfully.');
      setWizardStep(3);
      await loadAll();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  async function generatePack() {
    if (!selectedRunId) {
      setStateMsg('Select reconciliation run.');
      return;
    }
    setBusy(true);
    try {
      await apiPost('/reports/generate-pack', { reconciliationRunId: selectedRunId, generatedBy: 'reviewer-1', sections: selectedSections });
      setStateMsg('CSV + XLSX report pack generated.');
      await loadAll();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function downloadReport(reportId: string, fallbackName = 'report') {
    const response = await fetch(moduleApiUrl(`/reports/${reportId}/download`));
    if (!response.ok) {
      setStateMsg('Download failed.');
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fallbackName;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="panel">
      <Card title="Report Builder Wizard">
        <div className="quick-row" style={{ flexWrap: 'wrap' }}>
          <Badge label={`Step ${wizardStep}/3`} kind="info" />
          <button onClick={() => setWizardStep(1)}>1. Source</button>
          <button onClick={() => setWizardStep(2)}>2. Sections</button>
          <button onClick={() => setWizardStep(3)}>3. Generate</button>
        </div>
        {wizardStep === 1 ? (
          <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
            <select value={selectedRunId} onChange={(e) => setSelectedRunId(e.target.value)}>
              <option value="">Select Run</option>
              {runs.map((run) => <option key={run.id} value={run.id}>{`${run.id.slice(0, 8)} | ${run.status} | ${new Date(run.createdAt).toLocaleString()}`}</option>)}
            </select>
            <select value={reportType} onChange={(e) => setReportType(e.target.value)}>
              <option>26AS reconciliation report</option>
              <option>TDS mismatch report</option>
              <option>Deductor-wise report</option>
              <option>Section-wise report</option>
            </select>
            <select value={format} onChange={(e) => setFormat(e.target.value)}>
              <option>CSV</option>
              <option>XLSX</option>
              <option>PDF</option>
            </select>
          </div>
        ) : null}
        {wizardStep === 2 ? (
          <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
            {sections.map((section) => (
              <label key={section} className="section-check">
                <input type="checkbox" checked={selectedSections.includes(section)} onChange={() => toggleSection(section)} />
                {section}
              </label>
            ))}
          </div>
        ) : null}
        {wizardStep === 3 ? (
          <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
            <button onClick={() => void generateSingle()} disabled={busy}>{busy ? 'Generating...' : 'Generate Selected Report'}</button>
            <button onClick={() => void generatePack()} disabled={busy}>{busy ? 'Generating...' : 'Generate Full Pack (CSV+XLSX)'}</button>
          </div>
        ) : null}
        {stateMsg ? <p>{stateMsg}</p> : null}
      </Card>

      <Card title="Report History">
        <GridTable
          columns={['Type', 'Format', 'Status', 'Sections', 'Size', 'Generated By', 'Run', 'At', 'Download']}
          rows={reports.slice(0, 200).map((r) => ({
            Type: r.reportType,
            Format: r.format,
            Status: r.status,
            Sections: (r.generatedSections || []).join(', '),
            Size: fmtNumber(Number(r.fileSize || 0)),
            'Generated By': r.generatedBy,
            Run: r.sourceReconciliationRunId ? String(r.sourceReconciliationRunId).slice(0, 8) : '-',
            At: new Date(r.createdAt).toLocaleString(),
            Download: r.fileUrl ? <button onClick={() => void downloadReport(r.id, `${r.reportType}.${String(r.format || 'csv').toLowerCase()}`)}>Download</button> : '-'
          }))}
        />
      </Card>
    </div>
  );
}

export function ReviewFlow() {
  const { years } = useClientsYears();
  const [runs, setRuns] = useState<any[]>([]);
  const [runId, setRunId] = useState('');
  const [gaps, setGaps] = useState<any[]>([]);
  const [viewMode, setViewMode] = useState<'kanban' | 'list'>('kanban');
  const [owner, setOwner] = useState('reviewer-1');
  const [reason, setReason] = useState('Reviewed and resolved');
  const [stateMsg, setStateMsg] = useState('');

  async function load() {
    const y = resolvePreferredClientYear(years);
    if (!y) return;
    rememberActiveClientYear(y);
    const runList = await apiGet<any[]>(`/reconciliation/runs?clientId=${encodeURIComponent(y.clientId)}&clientYearId=${encodeURIComponent(y.id)}`);
    setRuns(runList);
    const current = runId || runList[0]?.id || '';
    if (!runId && current) setRunId(current);
    if (current) {
      const rows = await apiGet<any[]>(`/gaps?runId=${encodeURIComponent(current)}`);
      setGaps(rows);
    }
  }
  useEffect(() => { load().catch(() => undefined); }, [years.length]);
  useEffect(() => { if (runId) void load(); }, [runId]);

  async function move(gap: any, next: 'Open' | 'In Review' | 'Resolved' | 'Ignored') {
    try {
      if (next === 'Open' || next === 'In Review') await apiPatch(`/gaps/${gap.id}/review`, { comment: 'Moved to review flow lane' });
      if (next === 'Resolved') await apiPatch(`/gaps/${gap.id}/resolve`, { reason: reason || 'Resolved in review flow' });
      if (next === 'Ignored') await apiPatch(`/gaps/${gap.id}/ignore`, { reason: reason || 'Ignored in review flow' });
      if (owner) await apiPatch(`/gaps/${gap.id}/assign`, { assignedTo: owner });
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  async function addComment(gapId: string) {
    if (!reason.trim()) return;
    await apiPost(`/gaps/${gapId}/comment`, { comment: reason.trim() });
    await load();
  }

  const columns = ['Open', 'In Review', 'Resolved', 'Ignored'];
  const grouped = Object.fromEntries(columns.map((col) => [col, gaps.filter((gap) => String(gap.workflowStatus || gap.status || 'Open') === col)]));

  return (
    <div className="panel">
      <Card title="Review Flow Controls">
        <div className="quick-row" style={{ flexWrap: 'wrap' }}>
          <select value={runId} onChange={(e) => setRunId(e.target.value)}>
            <option value="">Select Run</option>
            {runs.map((run) => <option key={run.id} value={run.id}>{`${run.id.slice(0, 8)} | ${run.status}`}</option>)}
          </select>
          <select value={viewMode} onChange={(e) => setViewMode(e.target.value as any)}>
            <option value="kanban">Kanban View</option>
            <option value="list">List View</option>
          </select>
          <input value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="Assign owner" />
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason/comment" />
          <button onClick={() => void load()}>Refresh</button>
        </div>
        {stateMsg ? <p>{stateMsg}</p> : null}
      </Card>

      {viewMode === 'kanban' ? (
        <div className="kanban-grid">
          {columns.map((column) => (
            <Card key={column} title={`${column} (${grouped[column]?.length || 0})`}>
              <div className="kanban-col">
                {(grouped[column] || []).slice(0, 80).map((gap: any) => (
                  <div key={gap.id} className="kanban-card">
                    <p><strong>{(gap.gapType || gap.type || '-')}</strong> | {(gap.riskLevel || '-')}</p>
                    <p>{gap.rootCause || gap.description || '-'}</p>
                    <div className="quick-row" style={{ flexWrap: 'wrap' }}>
                      {column !== 'Open' ? <button onClick={() => void move(gap, 'Open')}>Open</button> : null}
                      {column !== 'In Review' ? <button onClick={() => void move(gap, 'In Review')}>Review</button> : null}
                      {column !== 'Resolved' ? <button onClick={() => void move(gap, 'Resolved')}>Resolve</button> : null}
                      {column !== 'Ignored' ? <button onClick={() => void move(gap, 'Ignored')}>Ignore</button> : null}
                      <button onClick={() => void addComment(gap.id)}>Comment</button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card title="Review List">
          <GridTable
            columns={['Gap', 'Type', 'Risk', 'Status', 'Owner', 'Reason', 'Actions']}
            rows={gaps.slice(0, 300).map((gap) => ({
              Gap: gap.id.slice(0, 8),
              Type: gap.gapType || gap.type,
              Risk: gap.riskLevel,
              Status: gap.workflowStatus || gap.status,
              Owner: gap.assignedTo || '-',
              Reason: gap.resolutionReason || gap.ignoreReason || '-',
              Actions: (
                <div className="quick-row">
                  <button onClick={() => void move(gap, 'In Review')}>Review</button>
                  <button onClick={() => void move(gap, 'Resolved')}>Resolve</button>
                  <button onClick={() => void move(gap, 'Ignored')}>Ignore</button>
                </div>
              )
            }))}
          />
        </Card>
      )}
    </div>
  );
}


export function ControlPanelSettings() {
  const { years } = useClientsYears();
  const [settings, setSettings] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [roles, setRoles] = useState<any>({ roles: [], permissions: [] });
  const [audit, setAudit] = useState<any[]>([]);
  const [runHistory, setRunHistory] = useState<any[]>([]);
  const [rules, setRules] = useState<any>(null);
  const [mapping, setMapping] = useState<any>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [stateMsg, setStateMsg] = useState('');
  const [auditFilterAction, setAuditFilterAction] = useState('');
  const [auditFilterUser, setAuditFilterUser] = useState('');

  async function load() {
    const y = resolvePreferredClientYear(years);
    if (y) rememberActiveClientYear(y);
    const query = y ? `?clientId=${encodeURIComponent(y.clientId)}&clientYearId=${encodeURIComponent(y.id)}` : '';
    const [s, u, r, a, n] = await Promise.all([
      apiGet<any>('/control-panel/settings'),
      apiGet<any[]>('/users'),
      apiGet<any>('/control-panel/roles'),
      apiGet<any[]>('/control-panel/audit'),
      apiGet<any[]>('/notifications')
    ]);
    const [ruleConfig, fieldMap, history] = await Promise.all([
      apiGet<any>(`/control-panel/rules${query}`),
      apiGet<any>(`/control-panel/mapping${query}`),
      apiGet<any[]>(`/control-panel/run-history${query}`)
    ]);
    setSettings(s);
    setUsers(u);
    setRoles(r);
    setAudit(a);
    setNotifications(n);
    setRules(ruleConfig);
    setMapping(fieldMap);
    setRunHistory(history);
  }
  useEffect(() => { load(); }, [years.length]);

  async function saveSettings() {
    try {
      await apiPost('/control-panel/settings', {
        matchingToleranceAmount: 10,
        dateMatchRangeDays: 30,
        autoMatchRules: ['PAN+TAN exact', 'Amount tolerance'],
        reportBranding: 'TaxLens 26AS',
        riskThresholds: { medium: 35, high: 65, critical: 85 },
        statusLabels: {},
        reminderSettings: { cadence: 'daily' },
        portalSyncSettings: { retry: 'enabled' },
        credentialStoragePreference: 'Do Not Store'
      });
      setStateMsg('Settings saved.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }

  async function saveRules() {
    const y = resolvePreferredClientYear(years);
    if (!y || !rules) return;
    rememberActiveClientYear(y);
    try {
      await apiPost('/control-panel/rules', {
        clientId: y.clientId,
        clientYearId: y.id,
        config: rules
      });
      setStateMsg('Rule configuration saved.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }

  async function saveMapping() {
    const y = resolvePreferredClientYear(years);
    if (!y || !mapping) return;
    rememberActiveClientYear(y);
    try {
      await apiPost('/control-panel/mapping', {
        clientId: y.clientId,
        clientYearId: y.id,
        mapping
      });
      setStateMsg('Field mapping saved.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }

  async function addUser() {
    try {
      await apiPost('/users', { name: 'Reviewer One', email: `reviewer${users.length + 1}@taxlens.local`, roleId: roles.roles[2]?.id || 'reviewer' });
      setStateMsg('User added.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }

  async function runBulk() {
    try {
      await apiPost('/control-panel/bulk', { operation: 'bulk-reminders', payload: [{ userId: 'manager', title: 'Pending reviewer approval', message: 'Please close under-review cases' }] });
      setStateMsg('Bulk reminder completed.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  async function runBulkReconciliation() {
    const years = await apiGet<any[]>('/years');
    const payload = years.slice(0, 3).map((y) => ({ clientId: y.clientId, clientYearId: y.id, initiatedBy: 'manager' }));
    if (payload.length === 0) return;
    try {
      await apiPost('/control-panel/bulk', { operation: 'bulk-reconciliation-run', payload });
      setStateMsg('Bulk reconciliation initiated.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  async function runBulkReportGeneration() {
    const years = await apiGet<any[]>('/years');
    const payload = years.slice(0, 3).map((y) => ({ clientId: y.clientId, clientYearId: y.id, reportType: '26AS reconciliation report', format: 'JSON', generatedBy: 'manager' }));
    if (payload.length === 0) return;
    try {
      await apiPost('/control-panel/bulk', { operation: 'bulk-report-generation', payload });
      setStateMsg('Bulk report generation completed.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }

  const filteredAudit = audit
    .filter((row) => !auditFilterAction || String(row.action || '').toLowerCase().includes(auditFilterAction.toLowerCase()))
    .filter((row) => !auditFilterUser || String(row.userId || row.actorId || '').toLowerCase().includes(auditFilterUser.toLowerCase()));

  return (
    <div className="panel">
      <Card title="Control Panel Settings"><button onClick={saveSettings}>Save Default Settings</button><p>{settings ? 'Settings configured' : 'No settings saved'}</p></Card>
      {stateMsg && <Card title="Status"><p>{stateMsg}</p></Card>}
      <Card title="Field Mapping">
        {mapping ? (
          <div className="panel">
            {Object.keys(mapping).map((key) => (
              <div key={key} className="quick-row" style={{ flexWrap: 'wrap' }}>
                <label style={{ minWidth: 220 }}>{key}</label>
                <input value={mapping[key] || ''} onChange={(e) => setMapping((prev: any) => ({ ...prev, [key]: e.target.value }))} />
              </div>
            ))}
            <div className="quick-row" style={{ flexWrap: 'wrap' }}>
              <button onClick={saveMapping}>Save Mapping</button>
              <button onClick={() => void load()}>Restore Default</button>
            </div>
          </div>
        ) : <p>Loading mapping...</p>}
      </Card>
      <Card title="Rule Configuration">
        {rules ? (
          <div className="panel">
            <div className="quick-row" style={{ flexWrap: 'wrap' }}>
              <label>Preset</label>
              <select value={rules.preset || 'Balanced'} onChange={(e) => setRules((prev: any) => ({ ...prev, preset: e.target.value }))}>
                <option>Strict</option><option>Balanced</option><option>Flexible</option>
              </select>
              <label>Amount Tolerance</label>
              <input type="range" min={0} max={100} value={Number(rules.amountTolerance || 0)} onChange={(e) => setRules((prev: any) => ({ ...prev, amountTolerance: Number(e.target.value) }))} />
              <span>{rules.amountTolerance}</span>
              <label>TDS Tolerance</label>
              <input type="range" min={0} max={100} value={Number(rules.tdsTolerance || 0)} onChange={(e) => setRules((prev: any) => ({ ...prev, tdsTolerance: Number(e.target.value) }))} />
              <span>{rules.tdsTolerance}</span>
            </div>
            <div className="quick-row" style={{ flexWrap: 'wrap' }}>
              <label>Date Tolerance Days</label>
              <input type="number" value={Number(rules.dateToleranceDays || 0)} onChange={(e) => setRules((prev: any) => ({ ...prev, dateToleranceDays: Number(e.target.value) }))} />
              <label>Match Threshold</label>
              <input type="number" value={Number(rules.matchThreshold || 0)} onChange={(e) => setRules((prev: any) => ({ ...prev, matchThreshold: Number(e.target.value) }))} />
              <label>Partial Threshold</label>
              <input type="number" value={Number(rules.partialThreshold || 0)} onChange={(e) => setRules((prev: any) => ({ ...prev, partialThreshold: Number(e.target.value) }))} />
            </div>
            <div className="quick-row" style={{ flexWrap: 'wrap' }}>
              <label><input type="checkbox" checked={Boolean(rules.mandatoryPAN)} onChange={(e) => setRules((prev: any) => ({ ...prev, mandatoryPAN: e.target.checked }))} /> Mandatory PAN</label>
              <label><input type="checkbox" checked={Boolean(rules.mandatoryTAN)} onChange={(e) => setRules((prev: any) => ({ ...prev, mandatoryTAN: e.target.checked }))} /> Mandatory TAN</label>
              <label><input type="checkbox" checked={Boolean(rules.mandatorySection)} onChange={(e) => setRules((prev: any) => ({ ...prev, mandatorySection: e.target.checked }))} /> Mandatory Section</label>
              <label><input type="checkbox" checked={Boolean(rules.enableGroupedMatching)} onChange={(e) => setRules((prev: any) => ({ ...prev, enableGroupedMatching: e.target.checked }))} /> Grouped Matching</label>
              <label><input type="checkbox" checked={Boolean(rules.enableInvoiceVoucherHints)} onChange={(e) => setRules((prev: any) => ({ ...prev, enableInvoiceVoucherHints: e.target.checked }))} /> Invoice/Voucher Hints</label>
            </div>
            <button onClick={saveRules}>Save Rules</button>
          </div>
        ) : <p>Loading rules...</p>}
      </Card>
      <Card title="Access Roles"><GridTable columns={['Role']} rows={roles.roles.map((r: any) => ({ Role: r.name }))} /></Card>
      <Card title="Users"><button onClick={addUser}>Add User</button><GridTable columns={['Name', 'Email']} rows={users.map((u) => ({ Name: u.name, Email: u.email }))} /></Card>
      <Card title="Bulk Operations">
        <div className="quick-row" style={{ flexWrap: 'wrap' }}>
          <button onClick={runBulk}>Run Bulk Reminder</button>
          <button onClick={runBulkReconciliation}>Run Bulk Reconciliation</button>
          <button onClick={runBulkReportGeneration}>Run Bulk Report Generation</button>
        </div>
      </Card>
      <Card title="Notifications"><GridTable columns={['Title', 'Message', 'Read']} rows={notifications.map((n) => ({ Title: n.title, Message: n.message, Read: n.read ? 'Yes' : 'No' }))} /></Card>
      <Card title="Run History">
        <GridTable columns={['Run', 'Date', 'Client', 'FY Scope', 'Match %', 'Blocked TDS', 'Risk', 'Report']} rows={runHistory.map((x) => ({ Run: String(x.runId || '').slice(0, 8), Date: new Date(x.runDate).toLocaleString(), Client: x.clientId, 'FY Scope': x.clientYearId, 'Match %': Number(x.matchPercentage || 0).toFixed(2), 'Blocked TDS': fmt(Number(x.blockedTds || 0)), Risk: x.riskLevel, Report: x.reportStatus }))} />
      </Card>
      <Card title="Audit Trail">
        <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
          <input placeholder="Filter action" value={auditFilterAction} onChange={(e) => setAuditFilterAction(e.target.value)} />
          <input placeholder="Filter user" value={auditFilterUser} onChange={(e) => setAuditFilterUser(e.target.value)} />
          <button onClick={() => window.alert('Use Report Studio audit section export for file output.')}>Export Audit</button>
        </div>
        <GridTable columns={['Action', 'Entity', 'User', 'Run', 'At']} rows={filteredAudit.slice(-200).reverse().map((x) => ({ Action: x.action, Entity: x.entityName || x.entityType, User: x.userId || x.actorId || '-', Run: x.reconciliationRunId ? String(x.reconciliationRunId).slice(0, 8) : '-', At: new Date(x.createdAt || x.timestamp).toLocaleString() }))} />
      </Card>
    </div>
  );
}

export function AccessRoles() { return <ControlPanelSettings />; }
export function AuditTrail() { return <ControlPanelSettings />; }
export function BulkOperations() { return <ControlPanelSettings />; }

export const screenRegistry: Record<string, React.ComponentType> = {
  'Tax Hub Dashboard': TaxHubDashboard,
  'Client Vault List': ClientVaultList,
  'Add/Edit Client': ClientVaultList,
  'Client Detail': ClientVaultList,
  'Year Detail': ClientVaultList,
  'Data Dock Upload': DataDockUpload,
  'Import History': ImportHistory,
  'Data Preview': DataPreview,
  'Match Engine': MatchEngine,
  'Gap Finder List': GapFinderList,
  'Gap Finder Detail': GapFinderDetail,
  'Tax Impact': TaxImpact,
  'Action Desk': ActionDesk,
  'Deductor Follow-up': DeductorFollowUp,
  'Report Studio': ReportStudio,
  'Review Flow': ReviewFlow,
  'Control Panel Settings': ControlPanelSettings,
  'Access Roles': AccessRoles,
  'Audit Trail': AuditTrail,
  'Bulk Operations': BulkOperations
};

