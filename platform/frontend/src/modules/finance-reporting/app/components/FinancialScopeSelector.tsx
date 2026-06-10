// @ts-nocheck
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Filter, RefreshCw } from 'lucide-react';

import api from '../lib/api';
import SearchableSelect from '../../../../components/SearchableSelect';
import { useCompany } from '../contexts/CompanyContext';
import {
  readFinancialScope,
  saveFinancialScope,
  type FinancialScopeFilters,
} from '../hooks/useFinancials';

type Branch = {
  id: number;
  branch_name: string;
  is_active?: boolean;
};

type Gstin = {
  id: number;
  gstin: string;
  state_name?: string | null;
  is_active?: boolean;
};

type Book = {
  id: number;
  book_name: string;
  tally_company_name?: string | null;
  is_active?: boolean;
};

interface Props {
  variant?: 'card' | 'compact';
  className?: string;
  onScopeChange?: (scope: FinancialScopeFilters) => void;
}

function scopesEqual(a: FinancialScopeFilters, b: FinancialScopeFilters): boolean {
  return (
    (a.branch_id ?? null) === (b.branch_id ?? null) &&
    (a.entity_gstin_id ?? null) === (b.entity_gstin_id ?? null) &&
    (a.entity_book_id ?? null) === (b.entity_book_id ?? null)
  );
}

function normalizeScope(
  scope: FinancialScopeFilters,
  branches: Branch[],
  gstins: Gstin[],
  books: Book[],
): FinancialScopeFilters {
  const branchIds = new Set(branches.map((item) => item.id));
  const gstinIds = new Set(gstins.map((item) => item.id));
  const bookIds = new Set(books.map((item) => item.id));
  return {
    branch_id: scope.branch_id && branchIds.has(scope.branch_id) ? scope.branch_id : null,
    entity_gstin_id: scope.entity_gstin_id && gstinIds.has(scope.entity_gstin_id) ? scope.entity_gstin_id : null,
    entity_book_id: scope.entity_book_id && bookIds.has(scope.entity_book_id) ? scope.entity_book_id : null,
  };
}

export default function FinancialScopeSelector({
  variant = 'card',
  className,
  onScopeChange,
}: Props) {
  const { selectedCompanyId } = useCompany();
  const [scope, setScope] = useState<FinancialScopeFilters>({});
  const [branches, setBranches] = useState<Branch[]>([]);
  const [gstins, setGstins] = useState<Gstin[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');

  const loadScopeData = useCallback(async (showLoader = true) => {
    if (!selectedCompanyId) {
      setBranches([]);
      setGstins([]);
      setBooks([]);
      setScope({});
      setError('');
      return;
    }

    if (showLoader) setLoading(true);
    else setRefreshing(true);
    setError('');

    try {
      const [branchesResponse, gstinsResponse, booksResponse] = await Promise.all([
        api.get<Branch[]>(`/companies/${selectedCompanyId}/branches`),
        api.get<Gstin[]>(`/companies/${selectedCompanyId}/gstins`),
        api.get<Book[]>(`/companies/${selectedCompanyId}/books`),
      ]);

      const nextBranches = (branchesResponse.data || []).slice().sort((a, b) =>
        String(a.branch_name || '').localeCompare(String(b.branch_name || ''), undefined, { sensitivity: 'base' })
      );
      const nextGstins = (gstinsResponse.data || []).slice().sort((a, b) =>
        String(a.gstin || '').localeCompare(String(b.gstin || ''), undefined, { sensitivity: 'base' })
      );
      const nextBooks = (booksResponse.data || []).slice().sort((a, b) =>
        String(a.book_name || '').localeCompare(String(b.book_name || ''), undefined, { sensitivity: 'base' })
      );

      setBranches(nextBranches);
      setGstins(nextGstins);
      setBooks(nextBooks);

      const stored = readFinancialScope(selectedCompanyId);
      const normalized = normalizeScope(stored, nextBranches, nextGstins, nextBooks);
      setScope(normalized);
      if (!scopesEqual(stored, normalized)) {
        saveFinancialScope(selectedCompanyId, normalized);
      }
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || 'Failed to load scope options.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedCompanyId]);

  useEffect(() => {
    loadScopeData(true);
  }, [loadScopeData]);

  const applyScope = useCallback((next: FinancialScopeFilters) => {
    setScope(next);
    saveFinancialScope(selectedCompanyId, next);
    onScopeChange?.(next);
  }, [onScopeChange, selectedCompanyId]);

  const summary = useMemo(() => {
    const parts: string[] = [];
    const branchLabel = scope.branch_id ? branches.find((item) => item.id === scope.branch_id)?.branch_name : '';
    const gstinLabel = scope.entity_gstin_id ? gstins.find((item) => item.id === scope.entity_gstin_id)?.gstin : '';
    const bookLabel = scope.entity_book_id ? books.find((item) => item.id === scope.entity_book_id)?.book_name : '';
    if (branchLabel) parts.push(branchLabel);
    if (gstinLabel) parts.push(gstinLabel);
    if (bookLabel) parts.push(bookLabel);
    if (parts.length === 0) return 'All data';
    if (parts.length === 1) return parts[0];
    return `${parts[0]} +${parts.length - 1}`;
  }, [branches, gstins, books, scope.branch_id, scope.entity_gstin_id, scope.entity_book_id]);

  const activeFilterCount =
    (scope.branch_id ? 1 : 0) + (scope.entity_gstin_id ? 1 : 0) + (scope.entity_book_id ? 1 : 0);

  const handleBranchChange = (value: string) => {
    const nextValue = value ? Number(value) : null;
    applyScope({ ...scope, branch_id: nextValue });
  };
  const handleGstinChange = (value: string) => {
    const nextValue = value ? Number(value) : null;
    applyScope({ ...scope, entity_gstin_id: nextValue });
  };
  const handleBookChange = (value: string) => {
    const nextValue = value ? Number(value) : null;
    applyScope({ ...scope, entity_book_id: nextValue });
  };

  const scopeForm = (
    <>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        <div>
          <label className="block text-[10px] font-semibold text-slate-500 mb-1">Branch</label>
          <SearchableSelect
            options={branches}
            value={scope.branch_id ?? null}
            onChange={(value) => handleBranchChange(value ? String(value) : '')}
            getValue={(branch) => branch.id}
            getLabel={(branch) => branch.branch_name || `Branch ${branch.id}`}
            getSubLabel={(branch) => branch.is_active === false ? 'Inactive' : ''}
            getSearchText={(branch) => [branch.branch_name, branch.id].filter(Boolean).join(' ')}
            showAllOption
            allOptionLabel="All branches"
            searchPlaceholder="Search branches..."
            loading={loading}
            error={error}
            triggerClassName="h-8 bg-white focus:ring-teal-500/40"
          />
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-slate-500 mb-1">GSTIN</label>
          <SearchableSelect
            options={gstins}
            value={scope.entity_gstin_id ?? null}
            onChange={(value) => handleGstinChange(value ? String(value) : '')}
            getValue={(gstin) => gstin.id}
            getLabel={(gstin) => gstin.gstin || `GSTIN ${gstin.id}`}
            getSubLabel={(gstin) => [gstin.state_name, gstin.is_active === false ? 'Inactive' : ''].filter(Boolean).join(' - ')}
            getSearchText={(gstin) => [gstin.gstin, gstin.state_name, gstin.id].filter(Boolean).join(' ')}
            showAllOption
            allOptionLabel="All GSTINs"
            searchPlaceholder="Search GSTINs..."
            loading={loading}
            error={error}
            triggerClassName="h-8 bg-white focus:ring-teal-500/40"
          />
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-slate-500 mb-1">Books / Tally</label>
          <SearchableSelect
            options={books}
            value={scope.entity_book_id ?? null}
            onChange={(value) => handleBookChange(value ? String(value) : '')}
            getValue={(book) => book.id}
            getLabel={(book) => book.book_name || `Book ${book.id}`}
            getSubLabel={(book) => [book.tally_company_name, book.is_active === false ? 'Inactive' : ''].filter(Boolean).join(' - ')}
            getSearchText={(book) => [book.book_name, book.tally_company_name, book.id].filter(Boolean).join(' ')}
            showAllOption
            allOptionLabel="All books"
            searchPlaceholder="Search books..."
            loading={loading}
            error={error}
            triggerClassName="h-8 bg-white focus:ring-teal-500/40"
          />
        </div>
      </div>

      {error && <p className="mt-2 text-[10px] text-rose-600">{error}</p>}
      {!error && !loading && branches.length === 0 && gstins.length === 0 && books.length === 0 && (
        <p className="mt-2 text-[10px] text-slate-400">No branch, GSTIN, or books configured for this entity yet.</p>
      )}
    </>
  );

  if (variant === 'compact') {
    return (
      <div className={`relative ${className ?? ''}`.trim()}>
        <button
          onClick={() => setOpen((prev) => !prev)}
          className="h-8 inline-flex items-center gap-1.5 px-2.5 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50 transition"
          title="Filter by branch, GSTIN, and books"
        >
          <Filter className="w-3.5 h-3.5 text-teal-600" />
          Scope
          <span className="text-slate-400">{summary}</span>
          {activeFilterCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-700 text-[9px] font-semibold">
              {activeFilterCount}
            </span>
          )}
        </button>

        {open && (
          <div className="absolute right-0 mt-2 z-30 w-[420px] rounded-xl border border-slate-200 bg-white shadow-lg p-3">
            <div className="flex items-center justify-between mb-2">
              <p className="text-[11px] font-semibold text-slate-700">Data Scope</p>
              <button
                onClick={() => loadScopeData(false)}
                disabled={refreshing || loading}
                className="h-7 px-2 rounded-md border border-slate-200 text-[10px] text-slate-600 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1"
                title="Refresh scope options"
              >
                <RefreshCw className={`w-3 h-3 ${refreshing || loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
            {scopeForm}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`px-5 py-3 border-b border-slate-100 bg-slate-50/50 ${className ?? ''}`.trim()}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <div>
          <p className="text-xs font-semibold text-slate-700">Data Scope</p>
          <p className="text-[10px] text-slate-500">Use branch, GSTIN, and books filters for compute, preview, and monthly view.</p>
        </div>
        <button
          onClick={() => loadScopeData(false)}
          disabled={refreshing || loading}
          className="h-8 px-2.5 rounded-lg border border-slate-200 text-[11px] text-slate-600 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1.5"
          title="Refresh scope options"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>
      {scopeForm}
    </div>
  );
}
