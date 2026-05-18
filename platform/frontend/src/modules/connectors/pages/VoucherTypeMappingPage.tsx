import { useEffect, useMemo, useState } from "react";
import { Check, RefreshCw, Save, Search, Sparkles, Trash2 } from "lucide-react";
import api from "../../../lib/api";
import { useToast } from "../../../contexts/ToastContext";
import ConfirmDialog from "../components/ConfirmDialog";

type Company = {
  id: number;
  display_name: string;
  tally_company_name: string;
  is_active: boolean;
};

type MappingItem = {
  voucher_type: string;
  parent: string | null;
  mapped_category: string | null;
  suggested_category: string | null;
  effective_category: string | null;
  source: string;
};

type MappingResponse = {
  company_id: number;
  categories: string[];
  items: MappingItem[];
  updated_at: string | null;
};

const SELECTED_COMPANY_KEY = "selected_company_id";

function getStoredCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function labelizeCategory(value: string | null | undefined): string {
  if (!value) return "-";
  return value
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export default function VoucherTypeMappingPage() {
  const toast = useToast();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(getStoredCompanyId());
  const [loadingCompanies, setLoadingCompanies] = useState(true);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [payload, setPayload] = useState<MappingResponse | null>(null);
  const [editedMap, setEditedMap] = useState<Record<string, string>>({});
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  async function loadCompanies() {
    setLoadingCompanies(true);
    try {
      const response = await api.get<Company[]>("/companies");
      const list = response.data || [];
      setCompanies(list);
      if (!selectedCompanyId) {
        const active = list.find((company) => company.is_active);
        setSelectedCompanyId(active?.id || list[0]?.id || null);
      } else if (!list.some((company) => company.id === selectedCompanyId)) {
        setSelectedCompanyId(list[0]?.id || null);
      }
    } catch {
      setCompanies([]);
      setSelectedCompanyId(null);
    } finally {
      setLoadingCompanies(false);
    }
  }

  async function loadMapping(companyId: number) {
    setLoading(true);
    try {
      const response = await api.get<MappingResponse>(`/companies/${companyId}/voucher-type-mapping`);
      setPayload(response.data);
      const initial: Record<string, string> = {};
      for (const row of response.data.items || []) {
        if (row.mapped_category) {
          initial[row.voucher_type] = row.mapped_category;
        }
      }
      setEditedMap(initial);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadCompanies();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedCompanyId) {
      localStorage.setItem(SELECTED_COMPANY_KEY, String(selectedCompanyId));
      loadMapping(selectedCompanyId);
    } else {
      localStorage.removeItem(SELECTED_COMPANY_KEY);
      setPayload(null);
      setEditedMap({});
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCompanyId]);

  const rows = useMemo(() => {
    const list = payload?.items || [];
    const needle = search.trim().toLowerCase();
    if (!needle) return list;
    return list.filter((row) => {
      const source = `${row.voucher_type} ${row.parent || ""}`.toLowerCase();
      return source.includes(needle);
    });
  }, [payload, search]);

  const dirty = useMemo(() => {
    if (!payload) return false;
    const current = new Map<string, string>();
    for (const row of payload.items) {
      if (row.mapped_category) current.set(row.voucher_type, row.mapped_category);
    }
    const keys = new Set<string>([...Object.keys(editedMap), ...Array.from(current.keys())]);
    for (const key of keys) {
      if ((editedMap[key] || "") !== (current.get(key) || "")) return true;
    }
    return false;
  }, [payload, editedMap]);

  function setCategory(voucherType: string, value: string) {
    setEditedMap((prev) => {
      const next = { ...prev };
      if (!value) {
        delete next[voucherType];
      } else {
        next[voucherType] = value;
      }
      return next;
    });
  }

  function applySuggestions() {
    if (!payload) return;
    setEditedMap((prev) => {
      const next = { ...prev };
      for (const row of payload.items) {
        if (!next[row.voucher_type] && row.suggested_category) {
          next[row.voucher_type] = row.suggested_category;
        }
      }
      return next;
    });
  }

  function clearAllMappings() {
    setShowClearConfirm(true);
  }

  function confirmClearAllMappings() {
    setShowClearConfirm(false);
    setEditedMap({});
    toast.info("Manual mapping entries cleared. Save to persist changes.");
  }

  async function saveMappings() {
    if (!selectedCompanyId) return;
    setSaving(true);
    try {
      const response = await api.put<MappingResponse>(`/companies/${selectedCompanyId}/voucher-type-mapping`, {
        mapping: editedMap
      });
      setPayload(response.data);
      const latest: Record<string, string> = {};
      for (const row of response.data.items || []) {
        if (row.mapped_category) latest[row.voucher_type] = row.mapped_category;
      }
      setEditedMap(latest);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">Voucher Type Mapping</h1>
        <div className="text-xs text-slate-500">{rows.length} type(s)</div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-3">
        <div className="flex flex-wrap gap-2 items-end">
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Company</label>
            <select
              value={selectedCompanyId ?? ""}
              onChange={(event) => setSelectedCompanyId(event.target.value ? Number(event.target.value) : null)}
              disabled={loadingCompanies || companies.length === 0}
              className="h-9 min-w-[280px] px-3 rounded-lg border border-slate-200 text-xs bg-white"
            >
              {companies.length === 0 ? (
                <option value="">{loadingCompanies ? "Loading companies..." : "No companies"}</option>
              ) : (
                companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.display_name || company.tally_company_name}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="relative min-w-[280px]">
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Search Voucher Type</label>
            <Search className="w-3.5 h-3.5 absolute left-3 bottom-2.5 text-slate-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Type name or parent"
              className="h-9 w-full pl-8 pr-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>

          <button
            onClick={() => selectedCompanyId && loadMapping(selectedCompanyId)}
            disabled={!selectedCompanyId || loading}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reload
          </button>

          <button
            onClick={applySuggestions}
            disabled={!payload || loading}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Apply Suggestions
          </button>

          <button
            onClick={clearAllMappings}
            disabled={!payload || loading}
            className="h-9 px-3 rounded-lg border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50 disabled:opacity-50 flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear All
          </button>

          <button
            onClick={saveMappings}
            disabled={!selectedCompanyId || !dirty || saving}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 disabled:opacity-50 flex items-center gap-1.5"
          >
            {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Save Mapping
          </button>
        </div>

        <div className="text-[11px] text-slate-500">
          Tally gives voucher type names and parent groups. This screen auto-suggests categories from that data; override any row when your naming is custom.
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Voucher Type</th>
                <th className="px-3 py-2.5 text-left font-semibold">Tally Parent</th>
                <th className="px-3 py-2.5 text-left font-semibold">Suggested</th>
                <th className="px-3 py-2.5 text-left font-semibold">Mapped Category</th>
                <th className="px-3 py-2.5 text-left font-semibold">Effective</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-3 py-8 text-center text-slate-400">
                    Loading mappings...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-8 text-center text-slate-400">
                    No voucher types found.
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const manual = editedMap[row.voucher_type] || "";
                  const effective = manual || row.suggested_category || "";
                  return (
                    <tr key={row.voucher_type} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-medium text-slate-800">{row.voucher_type}</td>
                      <td className="px-3 py-2.5 text-slate-600">{row.parent || "-"}</td>
                      <td className="px-3 py-2.5 text-slate-600">{labelizeCategory(row.suggested_category)}</td>
                      <td className="px-3 py-2.5">
                        <select
                          value={manual}
                          onChange={(event) => setCategory(row.voucher_type, event.target.value)}
                          className="h-8 min-w-[220px] px-2 rounded border border-slate-200 bg-white"
                        >
                          <option value="">Unmapped (use suggestion)</option>
                          {(payload?.categories || []).map((category) => (
                            <option key={category} value={category}>
                              {labelizeCategory(category)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary-50 text-primary-700 px-2 py-0.5 text-[10px] font-semibold">
                          <Check className="w-3 h-3" />
                          {labelizeCategory(effective)}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      <ConfirmDialog
        open={showClearConfirm}
        title="Clear Voucher Mapping"
        message="Clear all manual mappings for this company?"
        confirmLabel="Clear All"
        destructive
        onCancel={() => setShowClearConfirm(false)}
        onConfirm={confirmClearAllMappings}
      />
    </div>
  );
}

