import { apiGet, apiPost } from '../../lib/api';
import type {
  ReconHubDashboard,
  ReconHubBooksSource,
  ReconHubEntityContext,
  ReconHubImportHistoryResponse,
  ReconHubPreviewResponse,
  ReconHubReconcilePayload,
  ReconHubReconciliationDashboard,
  ReconHubRun,
  ReconHubSavedTableLoadResponse,
  ReconHubSavedTableSaveResponse,
  ReconHubSnapshot,
} from './reconHubTypes';

const SELECTED_COMPANY_KEY = 'selected_company_id';
const SELECTED_COMPANY_NAME_KEY = 'selected_company_name';
const SELECTED_COMPANY_PAN_KEY = 'selected_company_pan';
const ACTIVE_CLIENT_YEAR_KEY = 'taxlens_26as_active_client_year_id';
const ACTIVE_FINANCIAL_YEAR_KEY = 'taxlens_26as_active_financial_year';

async function withFallback<T>(request: Promise<T>, fallback: T): Promise<T> {
  try {
    return await request;
  } catch {
    return fallback;
  }
}

export function getReconHubEntityContext(): ReconHubEntityContext {
  const globalEntity = (globalThis as any).__TAXLENS_26AS_ENTITY__ || {};
  const storage = typeof localStorage === 'undefined' ? null : localStorage;
  const storedId = storage?.getItem(SELECTED_COMPANY_KEY) || '';

  return {
    id: globalEntity.id ?? (storedId || null),
    name: globalEntity.name ?? storage?.getItem(SELECTED_COMPANY_NAME_KEY) ?? null,
    pan: globalEntity.pan ?? storage?.getItem(SELECTED_COMPANY_PAN_KEY) ?? null,
    activeClientYearId: storage?.getItem(ACTIVE_CLIENT_YEAR_KEY) || '',
    financialYear: storage?.getItem(ACTIVE_FINANCIAL_YEAR_KEY) || currentFinancialYear(),
  };
}

export function currentFinancialYear() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function assessmentYearFromFinancialYear(financialYear: string) {
  const start = Number(String(financialYear || '').split('-')[0]);
  if (!Number.isFinite(start)) return '';
  const ayStart = start + 1;
  return `${ayStart}-${String((ayStart + 1) % 100).padStart(2, '0')}`;
}

export function buildReconHubFinancialYears(count = 10) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const currentStart = month >= 4 ? year : year - 1;
  return Array.from({ length: count }, (_, index) => {
    const start = currentStart - index;
    return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
  });
}

function buildQuery(scope: { clientId?: string; clientYearId?: string; entityId?: string; financialYear?: string; booksSource?: ReconHubBooksSource }) {
  const params = new URLSearchParams();
  if (scope.clientId) params.set('client_id', scope.clientId);
  if (scope.clientYearId) params.set('client_year_id', scope.clientYearId);
  if (scope.entityId) params.set('entity_id', scope.entityId);
  if (scope.financialYear) params.set('financial_year', scope.financialYear);
  if (scope.booksSource) params.set('books_source', scope.booksSource);
  const query = params.toString();
  return query ? `?${query}` : '';
}

export async function loadReconHubSnapshot(scope: { clientId?: string; clientYearId?: string; entityId?: string; financialYear?: string; booksSource?: ReconHubBooksSource } = {}): Promise<ReconHubSnapshot> {
  const query = buildQuery(scope);
  const preview = await apiGet<ReconHubPreviewResponse>(`/data/preview${query}`);
  const [dashboard, imports, runs, reconciliation] = await Promise.all([
    withFallback(apiGet<ReconHubDashboard>('/dashboard'), {}),
    withFallback(apiGet<ReconHubImportHistoryResponse>('/data/import-history'), { batches: [], documents: [] }),
    withFallback(apiGet<ReconHubRun[]>('/reconciliation/runs'), []),
    withFallback(apiGet<ReconHubReconciliationDashboard>('/reconciliation/dashboard'), {}),
  ]);

  return {
    dashboard,
    preview,
    imports,
    runs: Array.isArray(runs) ? runs : [],
    reconciliation,
  };
}

export async function startReconHubReconciliation(payload: ReconHubReconcilePayload): Promise<ReconHubRun> {
  return apiPost<ReconHubRun>('/reconciliation/run', {
    clientId: payload.clientId,
    clientYearId: payload.clientYearId,
    financialYear: payload.financialYear,
    assessmentYear: payload.assessmentYear,
    config: {
      booksSource: payload.booksSource,
      financialYear: payload.financialYear,
      assessmentYear: payload.assessmentYear,
      period: payload.period,
      booksRows: payload.booksRows || [],
      excludeDefault26ASRows: true,
    },
    initiatedBy: 'recon-hub',
  });
}

export async function loadReconHubSavedTable(scope: {
  entityId?: string;
  clientId?: string;
  clientYearId?: string;
  financialYear?: string;
}): Promise<ReconHubSavedTableLoadResponse> {
  const query = buildQuery({
    entityId: scope.entityId || scope.clientId,
    clientId: scope.clientId || scope.entityId,
    clientYearId: scope.clientYearId,
    financialYear: scope.financialYear,
  });
  return apiGet<ReconHubSavedTableLoadResponse>(`/recon-hub/saved-table${query}`);
}

export async function saveReconHubSavedTable(payload: Record<string, unknown>): Promise<ReconHubSavedTableSaveResponse> {
  return apiPost<ReconHubSavedTableSaveResponse>('/recon-hub/saved-table', payload);
}
