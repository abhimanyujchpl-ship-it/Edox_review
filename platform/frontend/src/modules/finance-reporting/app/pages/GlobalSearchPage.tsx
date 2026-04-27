// @ts-nocheck
import { useState, useCallback, useEffect, useRef } from 'react';
import { useCompany } from '../contexts/CompanyContext';
import { useNavigate } from 'react-router-dom';
import api from '../lib/api';
import { Search, FileText, BookOpen, StickyNote, File, CreditCard, X } from 'lucide-react';

const typeIcons: Record<string, any> = {
  ledger: BookOpen,
  voucher: CreditCard,
  note: StickyNote,
  document: File,
  adjustment: FileText,
};

const typeColors: Record<string, string> = {
  ledger: 'bg-cyan-50 text-cyan-700',
  voucher: 'bg-violet-50 text-violet-700',
  note: 'bg-amber-50 text-amber-700',
  document: 'bg-slate-100 text-slate-600',
  adjustment: 'bg-pink-50 text-pink-700',
};

export default function GlobalSearchPage() {
  const { selectedCompanyId } = useCompany();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [entityTypes, setEntityTypes] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const allTypes = ['ledger', 'voucher', 'note', 'document', 'adjustment'];

  const doSearch = useCallback(async (q: string) => {
    if (!selectedCompanyId || q.length < 2) { setResults(null); return; }
    setLoading(true);
    try {
      const { data } = await api.get('/search/global', {
        params: {
          q,
          company_id: selectedCompanyId,
          entity_types: entityTypes.length > 0 ? entityTypes.join(',') : undefined,
        },
      });
      setResults(data);
    } catch (e) { console.error(e); }
    setLoading(false);
  }, [selectedCompanyId, entityTypes]);

  const fetchSuggestions = useCallback(async (q: string) => {
    if (!selectedCompanyId || q.length < 1) { setSuggestions([]); return; }
    try {
      const { data } = await api.get('/search/suggestions', { params: { q, company_id: selectedCompanyId } });
      setSuggestions(data);
    } catch { setSuggestions([]); }
  }, [selectedCompanyId]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      if (query.length >= 2) doSearch(query);
      fetchSuggestions(query);
    }, 300);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [query, doSearch, fetchSuggestions]);

  const toggleType = (t: string) => {
    setEntityTypes(prev => prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]);
  };

  const navigateToResult = (result: any) => {
    switch (result.type) {
      case 'ledger': navigate('/reports/ledgers'); break;
      case 'voucher': navigate(`/vouchers/${result.id}`); break;
      case 'note': navigate('/financials/notes-to-accounts'); break;
      case 'document': navigate('/documents'); break;
      case 'adjustment': navigate('/adjustments'); break;
    }
  };

  useEffect(() => { inputRef.current?.focus(); }, []);

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      <div>
        <h1 className="text-lg font-bold text-slate-800">Global Search</h1>
        <p className="text-xs text-slate-500">Search across ledgers, vouchers, notes, documents, and adjustments</p>
      </div>

      {/* Search */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search ledgers, vouchers, notes, documents..."
            className="w-full text-sm border border-slate-200 rounded-xl pl-10 pr-10 py-2.5 focus:border-teal-400 focus:ring-1 focus:ring-teal-200 outline-none"
          />
          {query && (
            <button onClick={() => { setQuery(''); setResults(null); }} className="absolute right-3 top-1/2 -translate-y-1/2">
              <X className="w-4 h-4 text-slate-400 hover:text-slate-600" />
            </button>
          )}
        </div>

        {/* Suggestions */}
        {suggestions.length > 0 && !results && (
          <div className="mt-2 flex flex-wrap gap-1">
            {suggestions.map((s, i) => (
              <button key={i} onClick={() => setQuery(s)} className="px-2 py-0.5 text-xs bg-slate-100 text-slate-600 rounded hover:bg-slate-200">{s}</button>
            ))}
          </div>
        )}

        {/* Type Filters */}
        <div className="flex items-center gap-2 mt-3">
          <span className="text-xs text-slate-500">Filter:</span>
          {allTypes.map(t => (
            <button key={t} onClick={() => toggleType(t)} className={`px-2 py-0.5 text-xs rounded border ${entityTypes.includes(t) ? 'bg-teal-50 border-teal-300 text-teal-700' : 'border-slate-200 text-slate-500 hover:bg-slate-50'}`}>
              {t}
            </button>
          ))}
          {entityTypes.length > 0 && (
            <button onClick={() => setEntityTypes([])} className="text-xs text-red-500 hover:text-red-600">Clear</button>
          )}
        </div>
      </div>

      {/* Results */}
      {loading ? (
        <div className="text-center py-8 text-slate-400 text-sm">Searching...</div>
      ) : results ? (
        <div className="space-y-2">
          <p className="text-xs text-slate-500">{results.total_results} results for "{results.query}"</p>
          <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
            {results.results.length === 0 ? (
              <div className="text-center py-8 text-slate-400 text-sm">No results found</div>
            ) : results.results.map((r: any, i: number) => {
              const Icon = typeIcons[r.type] || FileText;
              const color = typeColors[r.type] || 'bg-slate-100 text-slate-600';
              return (
                <div key={i} onClick={() => navigateToResult(r)} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50 cursor-pointer">
                  <div className={`p-1.5 rounded-lg ${color}`}>
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-slate-700 truncate">{r.title}</p>
                    <p className="text-xs text-slate-500 truncate">{r.subtitle}</p>
                  </div>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded ${color}`}>{r.type}</span>
                </div>
              );
            })}
          </div>
        </div>
      ) : query.length === 0 ? (
        <div className="text-center py-12 text-slate-400">
          <Search className="w-8 h-8 mx-auto mb-2 opacity-50" />
          <p className="text-sm">Type at least 2 characters to search</p>
        </div>
      ) : null}
    </div>
  );
}

