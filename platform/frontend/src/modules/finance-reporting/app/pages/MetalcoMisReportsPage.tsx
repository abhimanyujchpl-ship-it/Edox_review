// @ts-nocheck
import { useEffect, useState } from "react";
import { BarChart3, RefreshCw } from "lucide-react";

import { useCompany } from "../contexts/CompanyContext";
import { runMetalcoMisReport } from "../lib/metalcoMisApi";

const BLOCK_A_ROWS = [
  { key: "sales", label: "Sales", isDays: false },
  { key: "purchases", label: "Purchases", isDays: false },
  { key: "gross_profit", label: "Gross Profit", isDays: false },
  { key: "collections", label: "Collections", isDays: false },
  { key: "payments", label: "Payments", isDays: false },
  { key: "interest_cost", label: "Interest Cost", isDays: false },
  { key: "closing_stock", label: "Closing Stock", isDays: false },
  { key: "inventory_days", label: "Inventory Days", isDays: true },
  { key: "debtor_days", label: "Debtor Days", isDays: true },
];

const BLOCK_B_EQUITY_LIAB_ROWS = [
  { key: "profit_loss", label: "Profit & Loss", isDays: false },
  { key: "branch_balance", label: "Branch Balance", isDays: false },
  { key: "payables", label: "Payables", isDays: false },
  { key: "others", label: "Others", isDays: false },
];

const BLOCK_B_ASSET_ROWS = [
  { key: "stock", label: "Stock", isDays: false },
  { key: "debtors", label: "Debtors", isDays: false },
  { key: "others", label: "Others", isDays: false },
];

function fmt(value: any, isDays = false) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return "0.00";
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: isDays ? 2 : 2,
    minimumFractionDigits: isDays ? 2 : 2,
  }).format(num);
}

export default function MetalcoMisReportsPage() {
  const { selectedCompanyId, selectedCompany } = useCompany();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<any>(null);

  async function loadReportStatus() {
    if (!selectedCompanyId) {
      setResult(null);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await runMetalcoMisReport(selectedCompanyId);
      setResult(data || null);
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to load report status."));
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadReportStatus();
  }, [selectedCompanyId]);

  if (!selectedCompanyId) {
    return (
      <div className="h-full min-h-[420px] bg-white rounded-xl border border-slate-200 flex items-center justify-center p-6">
        <div className="text-center max-w-xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 text-white flex items-center justify-center mb-4">
            <BarChart3 className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Metalco MIS Reports</h1>
          <p className="text-sm text-slate-500 mt-2">Select a company to open Metalco MIS reports.</p>
        </div>
      </div>
    );
  }

  const months = Array.isArray(result?.months) ? result.months : [];
  const monthKeys = months.map((row: any) => String(row?.key || ""));
  const monthLabelByKey = new Map(months.map((row: any) => [String(row?.key || ""), String(row?.label || row?.key || "")]));
  const branches = Array.isArray(result?.branches) ? result.branches : [];
  const notes = Array.isArray(result?.notes) ? result.notes : [];

  return (
    <div className="space-y-5 max-w-[1500px] mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Metalco MIS - Reports</h1>
          <p className="text-xs text-slate-500 mt-1">
            Branch-wise and month-wise operational MIS, using voucher type to branch mappings and voucher date.
          </p>
          <p className="text-[11px] text-slate-400 mt-1">Company: {selectedCompany?.display_name || selectedCompanyId}</p>
        </div>
        <button
          type="button"
          onClick={() => void loadReportStatus()}
          className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Status</p>
          <p className="text-lg font-bold text-slate-800">{result?.status || "-"}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Transaction Rows</p>
          <p className="text-lg font-bold text-slate-800">{Number(result?.totals?.transaction_rows || 0)}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Branches</p>
          <p className="text-lg font-bold text-slate-800">{Number(result?.totals?.branch_count || 0)}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Months</p>
          <p className="text-lg font-bold text-slate-800">{Number(result?.totals?.month_count || 0)}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Unmapped Voucher Rows</p>
          <p className="text-lg font-bold text-amber-700">{Number(result?.totals?.unmapped_voucher_rows || 0)}</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <p className="text-xs text-slate-600">{result?.message || "No report data available."}</p>
        {notes.length > 0 && (
          <div className="mt-2 space-y-1">
            {notes.map((note: string) => (
              <p key={note} className="text-[11px] text-slate-500">- {note}</p>
            ))}
          </div>
        )}
      </div>

      {branches.length === 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 text-xs text-slate-500">
          No branch-wise report rows found.
        </div>
      )}

      {branches.map((branch: any, branchIdx: number) => (
        <div key={`${branch?.branch_name || "branch"}-${branchIdx}`} className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-800">{branch?.branch_name || "Unknown Branch"}</h2>
          </div>

          <div className="p-4 space-y-4">
            <div>
              <h3 className="text-xs font-semibold text-slate-700 mb-2">BLOCK A</h3>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <th className="text-left px-3 py-2 font-semibold min-w-[220px]">Particular</th>
                      {monthKeys.map((monthKey: string) => (
                        <th key={monthKey} className="text-right px-3 py-2 font-semibold min-w-[140px]">
                          {monthLabelByKey.get(monthKey) || monthKey}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {BLOCK_A_ROWS.map((row) => (
                      <tr key={`a-${row.key}`} className="border-b border-slate-100">
                        <td className="px-3 py-2.5 text-slate-700">{row.label}</td>
                        {monthKeys.map((monthKey: string) => (
                          <td key={`${row.key}-${monthKey}`} className="px-3 py-2.5 text-right text-slate-700">
                            {fmt(branch?.block_a?.[row.key]?.[monthKey], row.isDays)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-slate-700 mb-2">BLOCK B</h3>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <th className="text-left px-3 py-2 font-semibold min-w-[220px]">Particular</th>
                      {monthKeys.map((monthKey: string) => (
                        <th key={`b-${monthKey}`} className="text-right px-3 py-2 font-semibold min-w-[140px]">
                          {monthLabelByKey.get(monthKey) || monthKey}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <td colSpan={monthKeys.length + 1} className="px-3 py-2 font-semibold text-slate-700">Equity & Liabilities</td>
                    </tr>
                    {BLOCK_B_EQUITY_LIAB_ROWS.map((row) => (
                      <tr key={`beq-${row.key}`} className="border-b border-slate-100">
                        <td className="px-3 py-2.5 text-slate-700">{row.label}</td>
                        {monthKeys.map((monthKey: string) => (
                          <td key={`${row.key}-${monthKey}`} className="px-3 py-2.5 text-right text-slate-700">
                            {fmt(branch?.block_b?.equity_liabilities?.[row.key]?.[monthKey], row.isDays)}
                          </td>
                        ))}
                      </tr>
                    ))}
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <td colSpan={monthKeys.length + 1} className="px-3 py-2 font-semibold text-slate-700">Assets</td>
                    </tr>
                    {BLOCK_B_ASSET_ROWS.map((row) => (
                      <tr key={`bas-${row.key}`} className="border-b border-slate-100">
                        <td className="px-3 py-2.5 text-slate-700">{row.label}</td>
                        {monthKeys.map((monthKey: string) => (
                          <td key={`${row.key}-asset-${monthKey}`} className="px-3 py-2.5 text-right text-slate-700">
                            {fmt(branch?.block_b?.assets?.[row.key]?.[monthKey], row.isDays)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
