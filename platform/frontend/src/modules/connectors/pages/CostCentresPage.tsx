// @ts-nocheck
import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Table2 } from "lucide-react";

import api from "../../../lib/api";

type CostCentreRow = {
  name: string;
  drAmount: number;
  crAmount: number;
  netAmount: number;
  lineCount: number;
  voucherCount: number;
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";

function readSelectedCompanyId() {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function fmtNumber(value: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Number(value || 0));
}

function normalizeName(row: any): string {
  return String(row?.cost_centre_name || row?.cost_center_name || row?.costcentre_name || row?.name || "").trim();
}

function normalizeRows(items: any[]): CostCentreRow[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => {
      const name = normalizeName(item);
      if (!name) return null;
      return {
        name,
        drAmount: Number(item?.dr_amount || 0),
        crAmount: Number(item?.cr_amount || 0),
        netAmount: Number(item?.net_amount || 0),
        lineCount: Number(item?.line_count || 0),
        voucherCount: Number(item?.voucher_count || 0),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export default function CostCentresPage() {
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(readSelectedCompanyId());
  const [rows, setRows] = useState<CostCentreRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    const onSelectedCompanyEvent = (event: Event) => {
      const custom = event as CustomEvent<{ companyId?: number | null }>;
      const next = custom.detail?.companyId ?? readSelectedCompanyId();
      setSelectedCompanyId(next && next > 0 ? next : null);
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyEvent as EventListener);
    return () => window.removeEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyEvent as EventListener);
  }, []);

  const loadCostCentres = useCallback(async () => {
    if (!selectedCompanyId) {
      setRows([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      let response;
      try {
        response = await api.get("/cost-centres/summary", { params: { company_id: selectedCompanyId } });
      } catch (firstErr) {
        const periods = await api.get("/financials/periods", { params: { company_id: selectedCompanyId } });
        const firstPeriodId = periods.data?.[0]?.id;
        if (!firstPeriodId) throw firstErr;
        response = await api.get("/cost-centres/summary", {
          params: { company_id: selectedCompanyId, period_id: firstPeriodId },
        });
      }
      setRows(normalizeRows(response?.data?.items || []));
    } catch (err: any) {
      setRows([]);
      setError(String(err?.response?.data?.detail || err?.message || "Failed to load cost centres."));
    } finally {
      setLoading(false);
    }
  }, [selectedCompanyId]);

  useEffect(() => {
    void loadCostCentres();
  }, [loadCostCentres]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => row.name.toLowerCase().includes(q));
  }, [rows, search]);

  if (!selectedCompanyId) {
    return (
      <div className="h-full min-h-[420px] bg-white rounded-xl border border-slate-200 flex items-center justify-center p-6">
        <div className="text-center max-w-xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 text-white flex items-center justify-center mb-4">
            <Table2 className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Cost Centres</h1>
          <p className="text-sm text-slate-500 mt-2">Select a company to view connector cost centres.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 max-w-[1200px]">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Cost Centres</h1>
          <p className="text-xs text-slate-500 mt-1">Connector source list under Masters.</p>
        </div>
        <button
          type="button"
          onClick={() => void loadCostCentres()}
          className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}

      <div className="bg-white rounded-xl border border-slate-200">
        <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search cost centre..."
            className="h-8 w-64 max-w-full rounded-lg border border-slate-200 px-3 text-xs"
          />
          <p className="text-[11px] text-slate-500">Rows: {filteredRows.length}</p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="text-left px-3 py-2 font-semibold">Cost Centre</th>
                <th className="text-right px-3 py-2 font-semibold">Dr</th>
                <th className="text-right px-3 py-2 font-semibold">Cr</th>
                <th className="text-right px-3 py-2 font-semibold">Net</th>
                <th className="text-right px-3 py-2 font-semibold">Lines</th>
                <th className="text-right px-3 py-2 font-semibold">Vouchers</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-slate-400">
                    Loading...
                  </td>
                </tr>
              )}
              {!loading && filteredRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-slate-400">
                    No cost centres found.
                  </td>
                </tr>
              )}
              {!loading &&
                filteredRows.map((row) => (
                  <tr key={row.name} className="border-b border-slate-100">
                    <td className="px-3 py-2.5 font-medium text-slate-700">{row.name}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(row.drAmount)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(row.crAmount)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-700">{fmtNumber(row.netAmount)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(row.lineCount)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(row.voucherCount)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

