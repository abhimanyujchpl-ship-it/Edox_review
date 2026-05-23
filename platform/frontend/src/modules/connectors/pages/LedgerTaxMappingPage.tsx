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
  ledger_name: string;
  tax_types: string[];
  voucher_count: number;
  parent: string | null;
  primary_group: string | null;
  mapped_tag: string | null;
  suggested_tag: string | null;
  effective_tag: string | null;
  source: string;
};

type MappingResponse = {
  company_id: number;
  tags: string[];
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

function labelizeTag(value: string | null | undefined): string {
  if (!value) return "-";
  if (value === "normal") return "GST (Normal)";
  if (value === "outward_gst") return "GST Outward";
  if (value === "inward_gst") return "GST Inward / ITC";
  if (value === "rcm") return "RCM";
  if (value === "import") return "Import";
  if (value === "cash_ledger") return "GST Cash Ledger";
  if (value === "credit_ledger") return "GST Credit Ledger";
  if (value === "duties_taxes") return "Duties & Taxes";
  if (value === "adjustments") return "GST Adjustments";
  if (value === "tds_payable") return "TDS Payable";
  if (value === "tds_receivable") return "TDS Receivable";
  if (value === "expense_base") return "Expense / Purchase Base";
  if (value === "asset_base") return "Fixed Asset Base";
  if (value === "party_ledgers") return "Party Ledgers";
  if (value === "ignore") return "Ignore";
  return value.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export default function LedgerTaxMappingPage() {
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
      const response = await api.get<MappingResponse>(`/companies/${companyId}/ledger-tax-mapping`);
      setPayload(response.data);
      const initial: Record<string, string> = {};
      for (const row of response.data.items || []) {
        if (row.mapped_tag) {
          initial[row.ledger_name] = row.mapped_tag;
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
      const source = `${row.ledger_name} ${row.parent || ""} ${row.primary_group || ""} ${(row.tax_types || []).join(" ")} ${row.effective_tag || ""}`.toLowerCase();
      return source.includes(needle);
    });
  }, [payload, search]);

  const dirty = useMemo(() => {
    if (!payload) return false;
    const current = new Map<string, string>();
    for (const row of payload.items) {
      if (row.mapped_tag) current.set(row.ledger_name, row.mapped_tag);
    }
    const keys = new Set<string>([...Object.keys(editedMap), ...Array.from(current.keys())]);
    for (const key of keys) {
      if ((editedMap[key] || "") !== (current.get(key) || "")) return true;
    }
    return false;
  }, [payload, editedMap]);

  function setTag(ledgerName: string, value: string) {
    setEditedMap((prev) => {
      const next = { ...prev };
      if (!value) {
        delete next[ledgerName];
      } else {
        next[ledgerName] = value;
      }
      return next;
    });
  }

  function applySuggestions() {
    if (!payload) return;
    setEditedMap((prev) => {
      const next = { ...prev };
      for (const row of payload.items) {
        if (!next[row.ledger_name] && row.suggested_tag) {
          next[row.ledger_name] = row.suggested_tag;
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
    toast.info("Ledger tag entries cleared. Save to persist changes.");
  }

  async function saveMappings() {
    if (!selectedCompanyId) return;
    setSaving(true);
    try {
      const response = await api.put<MappingResponse>(`/companies/${selectedCompanyId}/ledger-tax-mapping`, {
        mapping: editedMap
      });
      setPayload(response.data);
      const latest: Record<string, string> = {};
      for (const row of response.data.items || []) {
        if (row.mapped_tag) latest[row.ledger_name] = row.mapped_tag;
      }
      setEditedMap(latest);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">Ledger Tax Tag Mapping</h1>
        <div className="text-xs text-slate-500">{rows.length} ledger(s)</div>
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

          <div className="relative min-w-[320px]">
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Search Ledger</label>
            <Search className="w-3.5 h-3.5 absolute left-3 bottom-2.5 text-slate-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Ledger name, tax type or tag"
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
          Map GST and TDS ledgers into report categories. Reports use this mapping first, then fallback to auto-detection.
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Ledger Name</th>
                <th className="px-3 py-2.5 text-left font-semibold">Group</th>
                <th className="px-3 py-2.5 text-left font-semibold">Tax Type(s)</th>
                <th className="px-3 py-2.5 text-left font-semibold">Rows</th>
                <th className="px-3 py-2.5 text-left font-semibold">Suggested</th>
                <th className="px-3 py-2.5 text-left font-semibold">Mapped Tag</th>
                <th className="px-3 py-2.5 text-left font-semibold">Effective</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-slate-400">
                    Loading mappings...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-slate-400">
                    No GST/TDS ledger candidates found.
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const manual = editedMap[row.ledger_name] || "";
                  const effective = manual || row.suggested_tag || "";
                  return (
                    <tr key={row.ledger_name} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-medium text-slate-800">{row.ledger_name}</td>
                      <td className="px-3 py-2.5 text-slate-600">{row.primary_group || row.parent || "-"}</td>
                      <td className="px-3 py-2.5 text-slate-600">{(row.tax_types || []).join(", ") || "-"}</td>
                      <td className="px-3 py-2.5 text-slate-600">{row.voucher_count.toLocaleString()}</td>
                      <td className="px-3 py-2.5 text-slate-600">{labelizeTag(row.suggested_tag)}</td>
                      <td className="px-3 py-2.5">
                        <select
                          value={manual}
                          onChange={(event) => setTag(row.ledger_name, event.target.value)}
                          className="h-8 min-w-[220px] px-2 rounded border border-slate-200 bg-white"
                        >
                          <option value="">Unmapped (use suggestion)</option>
                          {(payload?.tags || []).map((tag) => (
                            <option key={tag} value={tag}>
                              {labelizeTag(tag)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary-50 text-primary-700 px-2 py-0.5 text-[10px] font-semibold">
                          <Check className="w-3 h-3" />
                          {labelizeTag(effective)}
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
        title="Clear Ledger Tags"
        message="Clear all ledger tax tags for this company?"
        confirmLabel="Clear All"
        destructive
        onCancel={() => setShowClearConfirm(false)}
        onConfirm={confirmClearAllMappings}
      />
    </div>
  );
}

