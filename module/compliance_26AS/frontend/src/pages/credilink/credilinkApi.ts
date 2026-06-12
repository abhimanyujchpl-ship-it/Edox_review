import { apiDelete, apiGet, apiPost } from '../../lib/api';
import { get26asApiBase } from '../../lib/apiBase';
import type { BooksTdsTransaction, DataDock26asTransaction, MappingType, SmartMatchSuggestion } from './credilinkData';

export type TaxBridgeDashboard = {
  totalBooksTds: number;
  total26asTds: number;
  connectedAmount: number;
  pendingAmount: number;
  exceptions: number;
  progress: number;
};

export type TaxBridgeMapping = {
  id: string;
  action: string;
  status: string;
  mapping_type: MappingType | string;
  confidence: number;
  indicators?: {
    amountMatch: boolean;
    taxableAmountMatch?: boolean;
    tdsAmountMatch?: boolean;
    sectionMatch: boolean;
    tanMatch: boolean;
    dateMatch: boolean;
  };
  books_ids: string[];
  data_dock_ids: string[];
  books_amount: number;
  data_dock_amount: number;
  variance: number;
  allocations?: TaxBridgeSplitAllocation[];
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type TaxBridgeSplitAllocation = {
  data_dock_id: string;
  amount: number;
  notes?: string;
};

export type TaxBridgeWorkspaceResponse = {
  scope: {
    entityId?: string;
    clientId?: string;
    clientYearId?: string;
    financialYear?: string;
    assessmentYear?: string;
    booksSource?: string;
  };
  dashboard: TaxBridgeDashboard;
  books: {
    rows: BooksTdsTransaction[];
    page: number;
    page_size: number;
    total: number;
    total_pages: number;
    total_unfiltered: number;
  };
  dataDock: {
    rows: DataDock26asTransaction[];
    page: number;
    page_size: number;
    total: number;
    total_pages: number;
    total_unfiltered: number;
  };
  suggestions: SmartMatchSuggestion[];
  mappings: TaxBridgeMapping[];
  filters: {
    books_sections: string[];
    books_parties: string[];
    books_branches?: string[];
    books_voucher_types?: string[];
    books_ref_types?: string[];
    dock_sections: string[];
  };
};

export type TaxBridgeAuditResponse = {
  audit: Array<Record<string, unknown>>;
  mappings: TaxBridgeMapping[];
};

export type TaxBridgeReportResponse = {
  scope: TaxBridgeWorkspaceResponse['scope'];
  summary: {
    booksMapped: number;
    booksUnmapped: number;
    booksExceptions: number;
    dataDockMapped: number;
    dataDockUnmapped: number;
    dataDockExceptions: number;
    booksMappedTds: number;
    booksUnmappedTds: number;
    dataDockMappedTds: number;
    dataDockUnmappedTds: number;
  };
  books: {
    mapped: BooksTdsTransaction[];
    unmapped: BooksTdsTransaction[];
    exceptions: BooksTdsTransaction[];
  };
  dataDock: {
    mapped: DataDock26asTransaction[];
    unmapped: DataDock26asTransaction[];
    exceptions: DataDock26asTransaction[];
  };
  mappings: TaxBridgeMapping[];
};

export type TaxBridgeMappingPayload = {
  entity_id?: string;
  client_id?: string;
  client_year_id?: string;
  financial_year?: string;
  assessment_year?: string;
  books_source?: string;
  action: 'connect' | 'auto_connect' | 'split_connect' | 'review' | 'ignore' | 'bulk_connect';
  mapping_type?: string;
  books_ids: string[];
  data_dock_ids: string[];
  allocations?: TaxBridgeSplitAllocation[];
  notes?: string;
  period?: {
    from_date?: string;
    to_date?: string;
  };
};

function appendParam(params: URLSearchParams, key: string, value: unknown) {
  if (value === null || value === undefined || String(value).trim() === '') return;
  params.set(key, String(value));
}

export function buildTaxBridgeQuery(input: Record<string, unknown>) {
  const params = new URLSearchParams();
  Object.entries(input).forEach(([key, value]) => appendParam(params, key, value));
  const query = params.toString();
  return query ? `?${query}` : '';
}

export async function loadTaxBridgeWorkspace(input: Record<string, unknown>) {
  return apiGet<TaxBridgeWorkspaceResponse>(`/credilink/workspace${buildTaxBridgeQuery(input)}`);
}

export async function saveTaxBridgeMapping(payload: TaxBridgeMappingPayload) {
  return apiPost<{ saved: boolean; persisted: boolean; mapping: TaxBridgeMapping }>('/credilink/mappings', payload);
}

export async function deleteTaxBridgeMapping(id: string) {
  return apiDelete<{ deleted: boolean; persisted: boolean; mapping: TaxBridgeMapping }>(`/credilink/mappings/${encodeURIComponent(id)}`);
}

export async function loadTaxBridgeAudit(input: Record<string, unknown>) {
  return apiGet<TaxBridgeAuditResponse>(`/credilink/audit${buildTaxBridgeQuery(input)}`);
}

export async function loadTaxBridgeReport(input: Record<string, unknown>) {
  return apiGet<TaxBridgeReportResponse>(`/credilink/report${buildTaxBridgeQuery(input)}`);
}

export function buildTaxBridgeExportUrl(input: Record<string, unknown>) {
  return `${get26asApiBase()}/credilink/export${buildTaxBridgeQuery(input)}`;
}
