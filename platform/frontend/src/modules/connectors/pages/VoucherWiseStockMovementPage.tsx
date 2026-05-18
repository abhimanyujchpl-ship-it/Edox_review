import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import api from "../../../lib/api";
import ExportButtons from "../../../components/ExportButtons";
import { exportCsv, exportExcel, type ExportColumn } from "../../../lib/export";
import { formatCurrency, formatDate, formatNumber } from "../../../lib/utils";
import VoucherDetailDrawer from "../components/VoucherDetailDrawer";
import { useSelectedCompanyId } from "../lib/selection";

type VoucherMovementItem = {
  voucher_id: number | null;
  is_opening?: boolean;
  item_name: string;
  item_group: string;
  godown: string;
  voucher_date: string;
  particulars: string;
  voucher_type: string;
  voucher_number: string | null;
  inward_qty: number;
  inward_rate: number;
  inward_value: number;
  inward_variance: number;
  outward_qty: number;
  outward_rate: number;
  outward_value: number;
  outward_variance: number;
  closing_qty: number;
};

type VoucherMovementResponse = {
  meta: {
    date_from: string;
    date_to: string;
    godown?: string;
    item_search?: string;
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
  items: VoucherMovementItem[];
};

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

function Metric({
  label,
  qty,
  value
}: {
  label: string;
  qty: string;
  value: string;
}) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-2.5">
      <p className="text-[10px] text-slate-500 font-medium">{label}</p>
      <p className="text-xs text-slate-500 mt-1">Qty</p>
      <p className="text-sm font-semibold text-slate-800">{qty}</p>
      <p className="text-xs text-slate-500 mt-1.5">Value</p>
      <p className="text-sm font-semibold text-slate-800">{value}</p>
    </div>
  );
}

export default function VoucherWiseStockMovementPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedCompanyId = useSelectedCompanyId();
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<VoucherMovementItem[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [hasRun, setHasRun] = useState(false);
  const [selectedVoucherId, setSelectedVoucherId] = useState<number | null>(null);
  const [totals, setTotals] = useState<VoucherMovementResponse["totals"]>({
    opening_qty: 0,
    opening_value: 0,
    inward_qty: 0,
    inward_value: 0,
    outward_qty: 0,
    outward_value: 0,
    closing_qty: 0,
    closing_value: 0
  });
  const [filters, setFilters] = useState({
    date_from: readParam(searchParams, "date_from", fyStartIso()),
    date_to: readParam(searchParams, "date_to", todayIso()),
    godown: readParam(searchParams, "godown", ""),
    item_search: readParam(searchParams, "item_search", "")
  });

  async function load(nextPage = page, nextPageSize = pageSize) {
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
      return;
    }
    setLoading(true);
    try {
      const response = await api.get<VoucherMovementResponse>("/reports/voucher-wise-stock-movement", {
        params: {
          company_id: selectedCompanyId,
          date_from: filters.date_from,
          date_to: filters.date_to,
          godown: filters.godown || undefined,
          item_search: filters.item_search || undefined,
          page: nextPage,
          page_size: nextPageSize
        }
      });
      setItems(response.data.items || []);
      setTotalRows(response.data.total || 0);
      setTotals(response.data.totals || totals);
    } finally {
      setLoading(false);
    }
  }

  async function fetchAllRowsForExport(): Promise<VoucherMovementItem[]> {
    if (!selectedCompanyId) return [];
    const chunk = 5000;
    let nextPage = 1;
    const allRows: VoucherMovementItem[] = [];
    while (true) {
      const response = await api.get<VoucherMovementResponse>("/reports/voucher-wise-stock-movement", {
        params: {
          company_id: selectedCompanyId,
          date_from: filters.date_from,
          date_to: filters.date_to,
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

  const exportColumns: ExportColumn<VoucherMovementItem>[] = [
    { header: "Item Name", value: (row) => row.item_name },
    { header: "Item Group", value: (row) => row.item_group || "" },
    { header: "Godown", value: (row) => row.godown || "" },
    { header: "Voucher Date", value: (row) => row.voucher_date || "" },
    { header: "Particulars", value: (row) => row.particulars || "" },
    { header: "Voucher Type", value: (row) => row.voucher_type || "" },
    { header: "Voucher No", value: (row) => row.voucher_number || "" },
    { header: "Inward Qty", value: (row) => row.inward_qty },
    { header: "Inward Rate", value: (row) => row.inward_rate },
    { header: "Inward Value", value: (row) => row.inward_value },
    { header: "Inward Variance", value: (row) => row.inward_variance },
    { header: "Outward Qty", value: (row) => row.outward_qty },
    { header: "Outward Rate", value: (row) => row.outward_rate },
    { header: "Outward Value", value: (row) => row.outward_value },
    { header: "Outward Variance", value: (row) => row.outward_variance },
    { header: "Closing Qty", value: (row) => row.closing_qty }
  ];

  const exportBase = useMemo(() => `voucher_wise_stock_movement_${new Date().toISOString().slice(0, 10)}`, []);

  function runReport() {
    if (!selectedCompanyId) return;
    setHasRun(true);
    setPage(1);
    const next = new URLSearchParams();
    next.set("date_from", filters.date_from);
    next.set("date_to", filters.date_to);
    if (filters.godown.trim()) next.set("godown", filters.godown.trim());
    if (filters.item_search.trim()) next.set("item_search", filters.item_search.trim());
    setSearchParams(next);
    void load(1, pageSize);
  }

  useEffect(() => {
    if (!searchParams.get("date_from") || !searchParams.get("date_to")) return;
    setHasRun(true);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!hasRun) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, selectedCompanyId]);

  return (
    <div className="h-full min-h-0 max-w-[2200px] flex flex-col gap-3 overflow-hidden">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">Voucher Wise Stock Movement</h1>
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
              disabled={loading || items.length === 0 || !selectedCompanyId}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Metric label="Opening" qty={formatNumber(totals.opening_qty)} value={formatCurrency(totals.opening_value)} />
          <Metric label="Inward" qty={formatNumber(totals.inward_qty)} value={formatCurrency(totals.inward_value)} />
          <Metric label="Outward" qty={formatNumber(totals.outward_qty)} value={formatCurrency(totals.outward_value)} />
          <Metric label="Closing" qty={formatNumber(totals.closing_qty)} value="-" />
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden flex-1 min-h-0">
        <div className="h-[460px] overflow-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider sticky top-0 z-20">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Item Name</th>
                <th className="px-3 py-2.5 text-left font-semibold">Item Group</th>
                <th className="px-3 py-2.5 text-left font-semibold">Godown</th>
                <th className="px-3 py-2.5 text-left font-semibold">Date</th>
                <th className="px-3 py-2.5 text-left font-semibold">Particulars</th>
                <th className="px-3 py-2.5 text-left font-semibold">Type</th>
                <th className="px-3 py-2.5 text-left font-semibold">No.</th>
                <th className="px-3 py-2.5 text-right font-semibold">Inward Qty</th>
                <th className="px-3 py-2.5 text-right font-semibold">Inward Rate</th>
                <th className="px-3 py-2.5 text-right font-semibold">Inward Value</th>
                <th className="px-3 py-2.5 text-right font-semibold">Inward Variance</th>
                <th className="px-3 py-2.5 text-right font-semibold">Outward Qty</th>
                <th className="px-3 py-2.5 text-right font-semibold">Outward Rate</th>
                <th className="px-3 py-2.5 text-right font-semibold">Outward Value</th>
                <th className="px-3 py-2.5 text-right font-semibold">Outward Variance</th>
                <th className="px-3 py-2.5 text-right font-semibold">Closing Qty</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={16} className="px-3 py-6 text-center text-slate-400">Loading...</td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={16} className="px-3 py-6 text-center text-slate-400">
                    {hasRun ? "No rows returned for the selected filters." : "No rows. Run the report."}
                  </td>
                </tr>
              ) : (
                items.map((row, idx) => (
                  <FragmentedRows
                    key={`${row.item_name}_${row.godown}_${row.voucher_id || "row"}_${idx}`}
                    row={row}
                    prevItemName={idx > 0 ? items[idx - 1].item_name : null}
                    onOpenVoucher={(voucherId) => setSelectedVoucherId(voucherId)}
                  />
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
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            Prev
          </button>
          <span>
            Page {page} / {Math.max(1, Math.ceil(totalRows / pageSize))}
          </span>
          <button
            className="h-8 px-3 rounded border border-slate-200 bg-white disabled:opacity-40"
            disabled={page >= Math.max(1, Math.ceil(totalRows / pageSize)) || loading}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </button>
        </div>
      </div>

      <VoucherDetailDrawer
        open={Boolean(selectedVoucherId)}
        voucherId={selectedVoucherId}
        onClose={() => setSelectedVoucherId(null)}
      />
    </div>
  );
}

function FragmentedRows({
  row,
  prevItemName,
  onOpenVoucher
}: {
  row: VoucherMovementItem;
  prevItemName: string | null;
  onOpenVoucher: (voucherId: number) => void;
}) {
  const isNewItemGroup = prevItemName !== row.item_name;
  const hasInwardQty = Number(row.inward_qty || 0) !== 0;
  const hasInwardValue = Number(row.inward_value || 0) !== 0;
  const hasOutwardQty = Number(row.outward_qty || 0) !== 0;
  const hasOutwardValue = Number(row.outward_value || 0) !== 0;
  return (
    <>
      {isNewItemGroup ? (
        <tr className="bg-slate-100/70 border-y border-slate-200">
          <td colSpan={16} className="px-3 py-2 text-[11px] font-semibold text-slate-800">
            {row.item_name}
          </td>
        </tr>
      ) : null}
      <tr className={row.is_opening ? "bg-amber-50/60 font-medium" : "hover:bg-slate-50"}>
        <td className="px-3 py-2.5">{row.item_name}</td>
        <td className="px-3 py-2.5">{row.item_group || "-"}</td>
        <td className="px-3 py-2.5">{row.godown || "-"}</td>
        <td className="px-3 py-2.5">{formatDate(row.voucher_date)}</td>
        <td className="px-3 py-2.5">{row.particulars || "-"}</td>
        <td className="px-3 py-2.5">{row.voucher_type || "-"}</td>
        <td className="px-3 py-2.5">
          {row.voucher_id ? (
            <button
              type="button"
              onClick={() => onOpenVoucher(row.voucher_id as number)}
              className="text-primary-700 hover:text-primary-900 underline decoration-dotted underline-offset-2"
            >
              {row.voucher_number || `Voucher ${row.voucher_id}`}
            </button>
          ) : (
            row.voucher_number || "-"
          )}
        </td>
        <td className="px-3 py-2.5 text-right">{hasInwardQty ? formatNumber(row.inward_qty) : ""}</td>
        <td className="px-3 py-2.5 text-right">{hasInwardQty ? formatCurrency(row.inward_rate) : ""}</td>
        <td className="px-3 py-2.5 text-right">{hasInwardQty || hasInwardValue ? formatCurrency(row.inward_value) : ""}</td>
        <td className="px-3 py-2.5 text-right">{hasInwardQty ? formatCurrency(row.inward_variance) : ""}</td>
        <td className="px-3 py-2.5 text-right">{hasOutwardQty ? formatNumber(row.outward_qty) : ""}</td>
        <td className="px-3 py-2.5 text-right">{hasOutwardQty ? formatCurrency(row.outward_rate) : ""}</td>
        <td className="px-3 py-2.5 text-right">{hasOutwardQty || hasOutwardValue ? formatCurrency(row.outward_value) : ""}</td>
        <td className="px-3 py-2.5 text-right">{hasOutwardQty ? formatCurrency(row.outward_variance) : ""}</td>
        <td className="px-3 py-2.5 text-right">{formatNumber(row.closing_qty)}</td>
      </tr>
    </>
  );
}
