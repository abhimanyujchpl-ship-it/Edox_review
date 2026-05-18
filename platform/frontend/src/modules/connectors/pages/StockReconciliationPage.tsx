/*  */import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import api from "../../../lib/api";
import ExportButtons from "../../../components/ExportButtons";
import { exportCsv, exportExcel, type ExportColumn } from "../../../lib/export";
import { formatCurrency, formatDate, formatNumber } from "../../../lib/utils";
import { useSelectedCompanyId } from "../lib/selection";

type RecoItem = {
  item_name: string;
  godown: string;
  unit: string | null;
  opening_qty: number;
  opening_rate: number;
  opening_value: number;
  inward_qty: number;
  inward_rate: number;
  inward_value: number;
  outward_qty: number;
  outward_rate: number;
  outward_value: number;
  closing_qty: number;
  closing_rate: number;
  closing_value: number;
};

type RecoResponse = {
  meta: {
    method: string;
    date_from: string;
    date_to: string;
    opening_note?: string;
  };
  totals: {
    opening_qty: number;
    opening_value: number;
    inward_qty: number;
    inward_value: number;
    outward_qty: number;
    outward_value: number;
    closing_qty: number;
    closing_value: number;
  };
  total: number;
  page: number;
  page_size: number;
  items: RecoItem[];
};

type RecoDrilldownItem = {
  voucher_id: number;
  voucher_number: string | null;
  voucher_date: string;
  voucher_type: string | null;
  particulars: string;
  godown: string;
  direction: "in" | "out";
  qty: number;
  input_rate: number;
  input_value: number;
  effective_rate: number;
  effective_value: number;
  running_qty: number;
  running_value: number;
  running_rate: number;
};

type RecoDrilldownResponse = {
  meta: {
    method: string;
    item_name: string;
    godown: string;
    date_from: string;
    date_to: string;
    opening_qty: number;
    opening_value: number;
    note?: string;
  };
  total: number;
  page: number;
  page_size: number;
  items: RecoDrilldownItem[];
};

const METHODS = [
  { value: "fifo_perpetual", label: "FIFO Perpetual" },
  { value: "fifo", label: "FIFO (Periodic)" },
  { value: "weighted_rolling_1m", label: "Weighted Rolling 1 Month" },
  { value: "weighted_rolling_2m", label: "Weighted Rolling 2 Month" },
  { value: "weighted_rolling_3m", label: "Weighted Rolling 3 Month" },
  { value: "weighted_rolling_annual", label: "Weighted Rolling Annual" }
] as const;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function fyStartIso(): string {
  const now = new Date();
  const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${y}-04-01`;
}

function readParam(params: URLSearchParams, key: string, fallback: string): string {
  const value = (params.get(key) || "").trim();
  return value || fallback;
}

export default function StockReconciliationPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedCompanyId = useSelectedCompanyId();
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<RecoItem[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(200);
  const [hasRun, setHasRun] = useState(false);
  const [totals, setTotals] = useState<RecoResponse["totals"]>({
    opening_qty: 0,
    opening_value: 0,
    inward_qty: 0,
    inward_value: 0,
    outward_qty: 0,
    outward_value: 0,
    closing_qty: 0,
    closing_value: 0
  });
  const [note, setNote] = useState<string>("");
  const [selectedRow, setSelectedRow] = useState<RecoItem | null>(null);
  const [drilldownLoading, setDrilldownLoading] = useState(false);
  const [drilldownMeta, setDrilldownMeta] = useState<RecoDrilldownResponse["meta"] | null>(null);
  const [drilldownRows, setDrilldownRows] = useState<RecoDrilldownItem[]>([]);
  const [filters, setFilters] = useState({
    date_from: readParam(searchParams, "date_from", fyStartIso()),
    date_to: readParam(searchParams, "date_to", todayIso()),
    method: readParam(searchParams, "method", "fifo_perpetual"),
    godown: readParam(searchParams, "godown", ""),
    item_search: readParam(searchParams, "item_search", "")
  });

  async function load() {
    if (!selectedCompanyId) {
      setItems([]);
      setTotalRows(0);
      setTotals({
        opening_qty: 0,
        opening_value: 0,
        inward_qty: 0,
        inward_value: 0,
        outward_qty: 0,
        outward_value: 0,
        closing_qty: 0,
        closing_value: 0
      });
      setNote("Select a company to run stock reconciliation.");
      return;
    }
    setLoading(true);
    try {
      const response = await api.get<RecoResponse>("/reports/stock-reconciliation", {
        params: {
          company_id: selectedCompanyId,
          date_from: filters.date_from,
          date_to: filters.date_to,
          method: filters.method,
          godown: filters.godown || undefined,
          item_search: filters.item_search || undefined,
          page,
          page_size: pageSize
        }
      });
      setItems(response.data.items || []);
      setTotalRows(response.data.total || 0);
      setTotals(response.data.totals || totals);
      setNote(response.data.meta?.opening_note || "");
    } finally {
      setLoading(false);
    }
  }

  async function fetchAllRowsForExport(): Promise<RecoItem[]> {
    if (!selectedCompanyId) return [];
    const chunk = 2000;
    let nextPage = 1;
    const allRows: RecoItem[] = [];
    while (true) {
      const response = await api.get<RecoResponse>("/reports/stock-reconciliation", {
        params: {
          company_id: selectedCompanyId,
          date_from: filters.date_from,
          date_to: filters.date_to,
          method: filters.method,
          godown: filters.godown || undefined,
          item_search: filters.item_search || undefined,
          page: nextPage,
          page_size: chunk
        }
      });
      const batch = response.data.items || [];
      allRows.push(...batch);
      if (batch.length === 0 || allRows.length >= (response.data.total || 0) || nextPage > 10000) break;
      nextPage += 1;
    }
    return allRows;
  }

  const exportColumns: ExportColumn<RecoItem>[] = [
    { header: "Item", value: (row) => row.item_name },
    { header: "Godown", value: (row) => row.godown },
    { header: "Unit", value: (row) => row.unit || "" },
    { header: "Opening Qty", value: (row) => row.opening_qty },
    { header: "Opening Rate", value: (row) => row.opening_rate },
    { header: "Opening Value", value: (row) => row.opening_value },
    { header: "Inward Qty", value: (row) => row.inward_qty },
    { header: "Inward Rate", value: (row) => row.inward_rate },
    { header: "Inward Value", value: (row) => row.inward_value },
    { header: "Outward Qty", value: (row) => row.outward_qty },
    { header: "Outward Rate", value: (row) => row.outward_rate },
    { header: "Outward Value", value: (row) => row.outward_value },
    { header: "Closing Qty", value: (row) => row.closing_qty },
    { header: "Closing Rate", value: (row) => row.closing_rate },
    { header: "Closing Value", value: (row) => row.closing_value }
  ];

  const exportBase = useMemo(() => `stock_reconciliation_${new Date().toISOString().slice(0, 10)}`, []);

  function runReport() {
    if (!selectedCompanyId) {
      setNote("Select a company to run stock reconciliation.");
      return;
    }
    setHasRun(true);
    setPage(1);
    const next = new URLSearchParams();
    next.set("date_from", filters.date_from);
    next.set("date_to", filters.date_to);
    next.set("method", filters.method);
    if (filters.godown.trim()) next.set("godown", filters.godown.trim());
    if (filters.item_search.trim()) next.set("item_search", filters.item_search.trim());
    setSearchParams(next);
    window.setTimeout(() => load(), 0);
  }

  useEffect(() => {
    if (!searchParams.get("date_from") || !searchParams.get("date_to")) return;
    setHasRun(true);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!hasRun) return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, selectedCompanyId]);

  async function openDrilldown(row: RecoItem) {
    if (!selectedCompanyId) return;
    setSelectedRow(row);
    setDrilldownLoading(true);
    setDrilldownRows([]);
    setDrilldownMeta(null);
    try {
      const perPage = 2000;
      let currentPage = 1;
      let totalRowsToLoad = 0;
      let meta: RecoDrilldownResponse["meta"] | null = null;
      const allRows: RecoDrilldownItem[] = [];

      while (currentPage <= 100) {
        const response = await api.get<RecoDrilldownResponse>("/reports/stock-reconciliation/drilldown", {
          params: {
            company_id: selectedCompanyId,
            item_name: row.item_name,
            godown: row.godown === "All Godowns" ? undefined : row.godown,
            date_from: filters.date_from,
            date_to: filters.date_to,
            method: filters.method,
            page: currentPage,
            page_size: perPage
          }
        });

        if (currentPage === 1) {
          meta = response.data.meta || null;
          totalRowsToLoad = Number(response.data.total || 0);
        }

        const pageRows = response.data.items || [];
        if (pageRows.length === 0) break;
        allRows.push(...pageRows);

        if (totalRowsToLoad > 0 && allRows.length >= totalRowsToLoad) break;
        currentPage += 1;
      }

      setDrilldownRows(allRows);
      setDrilldownMeta(meta);
    } finally {
      setDrilldownLoading(false);
    }
  }

  return (
    <div className="h-full min-h-0 max-w-[1800px] flex flex-col gap-3 overflow-hidden">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">Stock Reconciliation</h1>
        <div className="text-xs text-slate-500">{formatNumber(totalRows)} row(s)</div>
      </div>

      <div className="space-y-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <div className="flex flex-wrap gap-2 items-end">
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">From</label>
              <input
                type="date"
                value={filters.date_from}
                onChange={(event) => setFilters((prev) => ({ ...prev, date_from: event.target.value }))}
                className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">To</label>
              <input
                type="date"
                value={filters.date_to}
                onChange={(event) => setFilters((prev) => ({ ...prev, date_to: event.target.value }))}
                className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
              />
            </div>

            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">Method</label>
              <select
                value={filters.method}
                onChange={(event) => setFilters((prev) => ({ ...prev, method: event.target.value }))}
                className="h-9 min-w-[220px] px-3 rounded-lg border border-slate-200 text-xs bg-white"
              >
                {METHODS.map((method) => (
                  <option key={method.value} value={method.value}>
                    {method.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">Godown (optional)</label>
              <input
                value={filters.godown}
                onChange={(event) => setFilters((prev) => ({ ...prev, godown: event.target.value }))}
                placeholder="Exact godown name"
                className="h-9 px-3 rounded-lg border border-slate-200 text-xs min-w-[180px]"
              />
            </div>

            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">Item search</label>
              <input
                value={filters.item_search}
                onChange={(event) => setFilters((prev) => ({ ...prev, item_search: event.target.value }))}
                placeholder="Item name"
                className="h-9 px-3 rounded-lg border border-slate-200 text-xs min-w-[180px]"
              />
            </div>

            <button
              onClick={runReport}
              disabled={!selectedCompanyId}
              className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition"
            >
              Run
            </button>

            <ExportButtons
              onExportCsv={async () => exportCsv(exportBase, exportColumns, await fetchAllRowsForExport())}
              onExportExcel={async () => exportExcel(exportBase, exportColumns, await fetchAllRowsForExport())}
              disabled={loading || totalRows === 0 || !selectedCompanyId}
            />
          </div>
          {note ? <div className="mt-2 text-[11px] text-slate-500">{note}</div> : null}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Metric label="Opening Qty / Value" value={`${formatNumber(totals.opening_qty)} / ${formatCurrency(totals.opening_value)}`} />
          <Metric label="Inward Qty / Value" value={`${formatNumber(totals.inward_qty)} / ${formatCurrency(totals.inward_value)}`} />
          <Metric label="Outward Qty / Value" value={`${formatNumber(totals.outward_qty)} / ${formatCurrency(totals.outward_value)}`} />
          <Metric label="Closing Qty / Value" value={`${formatNumber(totals.closing_qty)} / ${formatCurrency(totals.closing_value)}`} />
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="h-[460px] overflow-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider sticky top-0 z-20">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Item</th>
                <th className="px-3 py-2.5 text-left font-semibold">Godown</th>
                <th className="px-3 py-2.5 text-left font-semibold">Unit</th>
                <th className="px-3 py-2.5 text-right font-semibold">Opening Qty</th>
                <th className="px-3 py-2.5 text-right font-semibold">Opening Rate</th>
                <th className="px-3 py-2.5 text-right font-semibold">Opening Value</th>
                <th className="px-3 py-2.5 text-right font-semibold">Inward Qty</th>
                <th className="px-3 py-2.5 text-right font-semibold">Inward Rate</th>
                <th className="px-3 py-2.5 text-right font-semibold">Inward Value</th>
                <th className="px-3 py-2.5 text-right font-semibold">Outward Qty</th>
                <th className="px-3 py-2.5 text-right font-semibold">Outward Rate</th>
                <th className="px-3 py-2.5 text-right font-semibold">Outward Value</th>
                <th className="px-3 py-2.5 text-right font-semibold">Closing Qty</th>
                <th className="px-3 py-2.5 text-right font-semibold">Closing Rate</th>
                <th className="px-3 py-2.5 text-right font-semibold">Closing Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={15} className="px-3 py-6 text-center text-slate-400">Loading...</td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={15} className="px-3 py-6 text-center text-slate-400">No rows. Run the report.</td>
                </tr>
              ) : (
                items.map((row, idx) => (
                  <tr
                    key={`${row.item_name}_${row.godown}_${idx}`}
                    className="hover:bg-slate-50 transition-colors cursor-pointer"
                    onClick={() => openDrilldown(row)}
                    title="Click to view voucher drilldown"
                  >
                    <td className="px-3 py-2.5 font-medium text-primary-700 underline decoration-dotted underline-offset-2">
                      {row.item_name}
                    </td>
                    <td className="px-3 py-2.5">{row.godown}</td>
                    <td className="px-3 py-2.5">{row.unit || "-"}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.opening_qty)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.opening_rate)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.opening_value)}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.inward_qty)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.inward_rate)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.inward_value)}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.outward_qty)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.outward_rate)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.outward_value)}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.closing_qty)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.closing_rate)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.closing_value)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex items-center justify-between text-xs text-slate-600">
        <div className="flex items-center gap-2">
          <span>Page size</span>
          <select
            className="h-8 px-2 rounded border border-slate-200 bg-white"
            value={pageSize}
            onChange={(event) => {
              setPageSize(Number(event.target.value));
              setPage(1);
            }}
          >
            <option value={100}>100</option>
            <option value={200}>200</option>
            <option value={500}>500</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button
            className="h-8 px-3 rounded border border-slate-200 bg-white disabled:opacity-40"
            disabled={page <= 1 || loading}
            onClick={() => {
              setPage((p) => Math.max(1, p - 1));
            }}
          >
            Prev
          </button>
          <span>
            Page {page} / {Math.max(1, Math.ceil(totalRows / pageSize))}
          </span>
          <button
            className="h-8 px-3 rounded border border-slate-200 bg-white disabled:opacity-40"
            disabled={page >= Math.max(1, Math.ceil(totalRows / pageSize)) || loading}
            onClick={() => {
              setPage((p) => p + 1);
            }}
          >
            Next
          </button>
        </div>
      </div>

      <StockRecoDrilldownModal
        open={Boolean(selectedRow)}
        loading={drilldownLoading}
        title={selectedRow?.item_name || ""}
        meta={drilldownMeta}
        rows={drilldownRows}
        onOpenVoucher={(voucherId) => {
          const returnTo = `/module/connectors/reports/stock-reco?${new URLSearchParams({
            date_from: filters.date_from,
            date_to: filters.date_to,
            method: filters.method,
            godown: selectedRow?.godown && selectedRow.godown !== "All Godowns" ? selectedRow.godown : "",
            item_search: selectedRow?.item_name || filters.item_search || ""
          }).toString()}`;
          navigate(
            `/module/connectors/reports/day-book?page=1&from=${encodeURIComponent(filters.date_from)}&to=${encodeURIComponent(
              filters.date_to
            )}&open_voucher=${voucherId}&return_to=${encodeURIComponent(returnTo)}`
          );
        }}
        onClose={() => {
          setSelectedRow(null);
          setDrilldownMeta(null);
          setDrilldownRows([]);
        }}
      />
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3 text-center">
      <p className="text-[10px] text-slate-500 font-medium">{label}</p>
      <p className="text-sm font-bold text-slate-800">{value}</p>
    </div>
  );
}

function StockRecoDrilldownModal({
  open,
  loading,
  title,
  meta,
  rows,
  onOpenVoucher,
  onClose
}: {
  open: boolean;
  loading: boolean;
  title: string;
  meta: RecoDrilldownResponse["meta"] | null;
  rows: RecoDrilldownItem[];
  onOpenVoucher: (voucherId: number) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  type DrilldownDisplayRow = {
    is_opening: boolean;
    voucher_id: number | null;
    voucher_date: string;
    particulars: string;
    voucher_type: string | null;
    voucher_number: string | null;
    inward_qty: number | null;
    inward_rate: number | null;
    inward_value: number | null;
    outward_qty: number | null;
    outward_rate: number | null;
    outward_value: number | null;
    closing_qty: number;
    closing_rate: number;
    closing_value: number;
  };

  const displayRows = useMemo<DrilldownDisplayRow[]>(() => {
    const movementRows: DrilldownDisplayRow[] = rows.map((row) => ({
      is_opening: false,
      voucher_id: row.voucher_id,
      voucher_date: row.voucher_date,
      particulars: row.particulars || "-",
      voucher_type: row.voucher_type,
      voucher_number: row.voucher_number,
      inward_qty: row.direction === "in" ? row.qty : null,
      inward_rate: row.direction === "in" ? row.input_rate : null,
      inward_value: row.direction === "in" ? row.input_value : null,
      outward_qty: row.direction === "out" ? row.qty : null,
      outward_rate: row.direction === "out" ? row.input_rate : null,
      outward_value: row.direction === "out" ? row.input_value : null,
      closing_qty: row.running_qty,
      closing_rate: row.running_rate,
      closing_value: row.running_value
    }));

    if (!meta) return movementRows;
    return [
      {
        is_opening: true,
        voucher_id: null,
        voucher_date: meta.date_from,
        particulars: "Opening Balance",
        voucher_type: null,
        voucher_number: null,
        inward_qty: null,
        inward_rate: null,
        inward_value: null,
        outward_qty: null,
        outward_rate: null,
        outward_value: null,
        closing_qty: meta.opening_qty,
        closing_rate: meta.opening_qty ? meta.opening_value / meta.opening_qty : 0,
        closing_value: meta.opening_value
      },
      ...movementRows
    ];
  }, [meta, rows]);

  const exportColumns: ExportColumn<DrilldownDisplayRow>[] = [
    { header: "Date", value: (row) => row.voucher_date },
    { header: "Particulars", value: (row) => row.particulars },
    { header: "Voucher Type", value: (row) => row.voucher_type || "" },
    { header: "Voucher No", value: (row) => row.voucher_number || "" },
    { header: "Inwards Qty", value: (row) => row.inward_qty ?? "" },
    { header: "Inwards Rate", value: (row) => row.inward_rate ?? "" },
    { header: "Inwards Value", value: (row) => row.inward_value ?? "" },
    { header: "Outwards Qty", value: (row) => row.outward_qty ?? "" },
    { header: "Outwards Rate", value: (row) => row.outward_rate ?? "" },
    { header: "Outwards Value", value: (row) => row.outward_value ?? "" },
    { header: "Closing Qty", value: (row) => row.closing_qty },
    { header: "Closing Rate", value: (row) => row.closing_rate },
    { header: "Closing Value", value: (row) => row.closing_value }
  ];
  const exportBase = `stock_reco_drilldown_${new Date().toISOString().slice(0, 10)}`;

  if (!open) return null;
  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[100]">
      <div className="absolute inset-0 bg-slate-900/45 backdrop-blur-[2px]" onClick={onClose} />
      <div className="absolute left-2 top-2 right-2 bottom-2 bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden min-h-0">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900 truncate">Stock Drilldown</h3>
            <p className="text-xs text-slate-500 truncate">{title}</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <ExportButtons
              onExportCsv={() => exportCsv(exportBase, exportColumns, displayRows)}
              onExportExcel={() => exportExcel(exportBase, exportColumns, displayRows)}
              disabled={loading || displayRows.length === 0}
            />
            <button
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-sm text-slate-700 hover:bg-slate-50"
            >
              <X className="w-4 h-4" />
              Close
            </button>
          </div>
        </div>

        <div className="px-4 py-3 border-b border-slate-100 grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          <Meta label="Method" value={meta?.method || "-"} />
          <Meta label="Godown" value={meta?.godown || "-"} />
          <Meta
            label="Date Range"
            value={meta ? `${formatDate(meta.date_from)} to ${formatDate(meta.date_to)}` : "-"}
          />
          <Meta
            label="Opening Qty / Rate / Value"
            value={
              meta
                ? `${formatNumber(meta.opening_qty)} / ${formatCurrency(
                    meta.opening_qty ? meta.opening_value / meta.opening_qty : 0
                  )} / ${formatCurrency(meta.opening_value)}`
                : "-"
            }
          />
        </div>

        {meta?.note ? <div className="px-4 py-2 text-[11px] text-slate-500 border-b border-slate-100">{meta.note}</div> : null}

        <div className="flex-1 min-h-0 h-full overflow-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider sticky top-0">
              <tr>
                <th rowSpan={2} className="px-3 py-2.5 text-left font-semibold">Date</th>
                <th rowSpan={2} className="px-3 py-2.5 text-left font-semibold">Particulars</th>
                <th rowSpan={2} className="px-3 py-2.5 text-left font-semibold">Vch Type</th>
                <th rowSpan={2} className="px-3 py-2.5 text-left font-semibold">Vch No.</th>
                <th colSpan={3} className="px-3 py-2.5 text-center font-semibold">Inwards</th>
                <th colSpan={3} className="px-3 py-2.5 text-center font-semibold">Outwards</th>
                <th colSpan={3} className="px-3 py-2.5 text-center font-semibold">Closing</th>
                <th rowSpan={2} className="px-3 py-2.5 text-center font-semibold">Action</th>
              </tr>
              <tr>
                <th className="px-3 py-2 text-right font-semibold">Quantity</th>
                <th className="px-3 py-2 text-right font-semibold">Rate</th>
                <th className="px-3 py-2 text-right font-semibold">Value</th>
                <th className="px-3 py-2 text-right font-semibold">Quantity</th>
                <th className="px-3 py-2 text-right font-semibold">Rate</th>
                <th className="px-3 py-2 text-right font-semibold">Value</th>
                <th className="px-3 py-2 text-right font-semibold">Quantity</th>
                <th className="px-3 py-2 text-right font-semibold">Rate</th>
                <th className="px-3 py-2 text-right font-semibold">Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={14} className="px-3 py-6 text-center text-slate-400">Loading drilldown...</td>
                </tr>
              ) : displayRows.length === 0 ? (
                <tr>
                  <td colSpan={14} className="px-3 py-6 text-center text-slate-400">No movements found for selection.</td>
                </tr>
              ) : (
                displayRows.map((row, idx) => (
                  <tr
                    key={`${row.voucher_id ?? "opening"}_${idx}`}
                    className={row.is_opening ? "bg-amber-50/60 font-semibold" : "hover:bg-slate-50"}
                  >
                    <td className="px-3 py-2.5">{formatDate(row.voucher_date)}</td>
                    <td className="px-3 py-2.5">{row.particulars}</td>
                    <td className="px-3 py-2.5">{row.voucher_type || "-"}</td>
                    <td className="px-3 py-2.5">{row.voucher_number || "-"}</td>
                    <td className="px-3 py-2.5 text-right">{row.inward_qty == null ? "" : formatNumber(row.inward_qty)}</td>
                    <td className="px-3 py-2.5 text-right">{row.inward_rate == null ? "" : formatCurrency(row.inward_rate)}</td>
                    <td className="px-3 py-2.5 text-right">{row.inward_value == null ? "" : formatCurrency(row.inward_value)}</td>
                    <td className="px-3 py-2.5 text-right">{row.outward_qty == null ? "" : formatNumber(row.outward_qty)}</td>
                    <td className="px-3 py-2.5 text-right">{row.outward_rate == null ? "" : formatCurrency(row.outward_rate)}</td>
                    <td className="px-3 py-2.5 text-right">{row.outward_value == null ? "" : formatCurrency(row.outward_value)}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.closing_qty)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.closing_rate)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.closing_value)}</td>
                    <td className="px-3 py-2.5 text-center">
                      {row.voucher_id ? (
                        <button
                          className="h-7 px-2 rounded-md border border-slate-200 text-[11px] font-medium text-primary-700 hover:bg-primary-50"
                          onClick={() => onOpenVoucher(row.voucher_id as number)}
                        >
                          Open Voucher
                        </button>
                      ) : (
                        "-"
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>,
    document.body
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] text-slate-500 uppercase tracking-wider">{label}</p>
      <p className="text-xs text-slate-800 font-medium">{value}</p>
    </div>
  );
}

