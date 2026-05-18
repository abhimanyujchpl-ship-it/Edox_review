// @ts-nocheck
import { useCallback, useEffect, useMemo, useState } from "react";
import { Database, Download, RefreshCw } from "lucide-react";

import { useCompany } from "../contexts/CompanyContext";
import {
  copyMetalcoTransactionsFromConnectors,
  getMetalcoConnectorTransactions,
  getMetalcoTransactions,
} from "../lib/metalcoMisApi";

function fmtNumber(value: any) {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return "0.00";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(n);
}

export default function MetalcoMisTransactionsPage() {
  const { selectedCompanyId, selectedCompany } = useCompany();
  const [loading, setLoading] = useState(false);
  const [copying, setCopying] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [maxRows, setMaxRows] = useState(10000);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [preview, setPreview] = useState<any>(null);

  const pageSize = 200;

  const loadRows = useCallback(async () => {
    if (!selectedCompanyId) {
      setRows([]);
      setTotal(0);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await getMetalcoTransactions(selectedCompanyId, {
        search,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        page,
        pageSize,
      });
      setRows(Array.isArray(data?.items) ? data.items : []);
      setTotal(Number(data?.total || 0));
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to load transactions."));
      setRows([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [selectedCompanyId, search, fromDate, toDate, page]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  const totalPages = useMemo(() => Math.max(1, Math.ceil(total / pageSize)), [total]);

  async function previewConnectorData() {
    if (!selectedCompanyId) return;
    setPreviewLoading(true);
    setError("");
    setMessage("");
    try {
      const data = await getMetalcoConnectorTransactions(selectedCompanyId, {
        search,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        maxRows: Math.min(Math.max(maxRows, 100), 50000),
      });
      setPreview(data || null);
      const rowsReturned = Number(data?.rows_returned || 0);
      const sourceRows = Number(data?.total_source_rows || 0);
      const truncated = Boolean(data?.truncated);
      setMessage(
        truncated
          ? `Connector preview ready: ${rowsReturned} row(s) shown (source rows: at least ${sourceRows}, truncated by max rows limit).`
          : `Connector preview ready: ${rowsReturned} row(s) shown out of ${sourceRows} source row(s).`
      );
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to preview connector transactions."));
      setPreview(null);
    } finally {
      setPreviewLoading(false);
    }
  }

  async function copyFromConnectors() {
    if (!selectedCompanyId) return;
    setCopying(true);
    setError("");
    setMessage("");
    try {
      const data = await copyMetalcoTransactionsFromConnectors(selectedCompanyId, {
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        maxRows: Math.min(Math.max(maxRows, 100), 50000),
      });
      const copiedRows = Number(data?.copied_rows || 0);
      const sourceRows = Number(data?.total_source_rows || 0);
      const truncated = Boolean(data?.truncated);
      setMessage(
        truncated
          ? `Copied ${copiedRows} row(s) into Metalco MIS transactions (source rows: at least ${sourceRows}, truncated by max rows limit).`
          : `Copied ${copiedRows} row(s) into Metalco MIS transactions (source rows: ${sourceRows}).`
      );
      setPage(1);
      await loadRows();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to copy transactions from connectors."));
    } finally {
      setCopying(false);
    }
  }

  if (!selectedCompanyId) {
    return (
      <div className="h-full min-h-[420px] bg-white rounded-xl border border-slate-200 flex items-center justify-center p-6">
        <div className="text-center max-w-xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 text-white flex items-center justify-center mb-4">
            <Database className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Metalco MIS Transactions</h1>
          <p className="text-sm text-slate-500 mt-2">Select a company to fetch and review copied transaction data.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Metalco MIS - Transactions Data</h1>
          <p className="text-xs text-slate-500 mt-1">
            Voucher line level transaction data copied from connectors into Metalco MIS.
          </p>
          <p className="text-[11px] text-slate-400 mt-1">Company: {selectedCompany?.display_name || selectedCompanyId}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadRows()}
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void previewConnectorData()}
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            <Database className={`w-3.5 h-3.5 ${previewLoading ? "animate-spin" : ""}`} />
            Preview Connector Data
          </button>
          <button
            type="button"
            onClick={() => void copyFromConnectors()}
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700"
          >
            <Download className={`w-3.5 h-3.5 ${copying ? "animate-spin" : ""}`} />
            Fetch And Copy
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-3 grid grid-cols-1 md:grid-cols-5 gap-3">
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">From Date</label>
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 w-full rounded-lg border border-slate-200 px-3 text-xs" />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">To Date</label>
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-9 w-full rounded-lg border border-slate-200 px-3 text-xs" />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Search</label>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ledger, voucher type, party..." className="h-9 w-full rounded-lg border border-slate-200 px-3 text-xs" />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Max Copy Rows</label>
          <input
            type="number"
            min={100}
            max={50000}
            value={maxRows}
            onChange={(e) => setMaxRows(Number(e.target.value || 10000))}
            className="h-9 w-full rounded-lg border border-slate-200 px-3 text-xs"
          />
        </div>
        <div className="flex items-end">
          <button
            type="button"
            onClick={() => {
              setPage(1);
              void loadRows();
            }}
            className="h-9 w-full inline-flex items-center justify-center gap-1.5 text-xs rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            Apply Filters
          </button>
        </div>
      </div>

      {message && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{message}</div>}
      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}

      {preview && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <p>
            Connector source rows:{" "}
            {preview?.truncated
              ? `at least ${Number(preview?.total_source_rows || 0)}`
              : Number(preview?.total_source_rows || 0)}
          </p>
          <p>Preview rows returned: {Number(preview?.rows_returned || 0)}</p>
          <p>Truncated: {preview?.truncated ? "Yes" : "No"}</p>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-800">Copied Transactions</h2>
          <p className="text-xs text-slate-500">Total rows: {total}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="text-left px-3 py-2 font-semibold">Date</th>
                <th className="text-left px-3 py-2 font-semibold">Voucher Ref</th>
                <th className="text-left px-3 py-2 font-semibold">Voucher Type</th>
                <th className="text-left px-3 py-2 font-semibold">Ledger</th>
                <th className="text-left px-3 py-2 font-semibold">Ledger Group</th>
                <th className="text-right px-3 py-2 font-semibold">Dr</th>
                <th className="text-right px-3 py-2 font-semibold">Cr</th>
                <th className="text-left px-3 py-2 font-semibold">Party</th>
                <th className="text-left px-3 py-2 font-semibold">Cost Centre</th>
                <th className="text-left px-3 py-2 font-semibold">Branch</th>
                <th className="text-left px-3 py-2 font-semibold">Narration</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={11} className="px-3 py-8 text-center text-slate-400">Loading...</td>
                </tr>
              )}
              {!loading && rows.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-3 py-8 text-center text-slate-400">No rows found.</td>
                </tr>
              )}
              {!loading && rows.map((row) => (
                <tr key={row.id} className="border-b border-slate-100 align-top">
                  <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{row.voucher_date || "-"}</td>
                  <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{row.voucher_ref || "-"}</td>
                  <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{row.voucher_type || "-"}</td>
                  <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{row.ledger_name || "-"}</td>
                  <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{row.ledger_group || "-"}</td>
                  <td className="px-3 py-2.5 text-right text-slate-600 whitespace-nowrap">{fmtNumber(row.dr_amount)}</td>
                  <td className="px-3 py-2.5 text-right text-slate-600 whitespace-nowrap">{fmtNumber(row.cr_amount)}</td>
                  <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{row.party_name || "-"}</td>
                  <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{row.cost_centre || "-"}</td>
                  <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{row.branch_name || "-"}</td>
                  <td className="px-3 py-2.5 text-slate-600 min-w-[280px]">{row.narration || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
          <p>Page {page} of {totalPages}</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((prev) => Math.max(1, prev - 1))}
              className="px-2 py-1 rounded border border-slate-200 disabled:opacity-50"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
              className="px-2 py-1 rounded border border-slate-200 disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
