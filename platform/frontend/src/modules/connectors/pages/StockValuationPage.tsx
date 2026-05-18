import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { Calculator, NotebookText, X } from "lucide-react";
import api from "../../../lib/api";
import ExportButtons from "../../../components/ExportButtons";
import { exportCsv, exportExcel, type ExportColumn } from "../../../lib/export";
import { formatCurrency, formatDate, formatNumber } from "../../../lib/utils";
import VoucherDetailDrawer from "../components/VoucherDetailDrawer";

type MethodKey =
  | "fifo_perpetual"
  | "fifo"
  | "weighted_rolling_1m"
  | "weighted_rolling_2m"
  | "weighted_rolling_3m"
  | "weighted_rolling_annual";

type SectionKey = "opening" | "inward" | "outward" | "closing";
type MetricKey = "rate" | "value";
const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";

type Bucket = {
  qty: number;
  rate: number;
  value: number;
};

type MethodSummary = Record<SectionKey, Bucket>;

type ValuationItem = {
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
  methods: Record<MethodKey, MethodSummary>;
};

type ValuationResponse = {
  meta: {
    date_from: string;
    date_to: string;
    opening_note?: string;
    methods: Array<{ key: MethodKey; label: string }>;
  };
  totals: {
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
    methods: Record<MethodKey, MethodSummary>;
  };
  total: number;
  page: number;
  page_size: number;
  items: ValuationItem[];
};

type ExplainMeta = {
  method: string;
  method_label: string;
  section: string;
  metric: string;
  item_name: string;
  godown: string;
  date_from: string;
  date_to: string;
};

type ExplainBucket = {
  qty: number;
  rate: number;
  value: number;
};

type ExplainSummary = {
  opening: ExplainBucket;
  inward: ExplainBucket;
  outward: ExplainBucket;
  closing: ExplainBucket;
};

type DetailRow = {
  source_kind?: string | null;
  source_date?: string | null;
  voucher_id?: number | null;
  voucher_number?: string | null;
  voucher_type?: string | null;
  particulars?: string | null;
  qty_taken?: number;
  layer_rate?: number;
  value_taken?: number;
  qty_considered?: number;
  rate_considered?: number;
  value_considered?: number;
};

type EventRow = {
  voucher_id?: number | null;
  voucher_number?: string | null;
  voucher_date?: string;
  voucher_type?: string | null;
  particulars?: string | null;
  direction?: string;
  qty?: number;
  input_rate?: number;
  input_value?: number;
  effective_rate?: number;
  effective_value?: number;
  after_qty?: number;
  after_rate?: number;
  after_value?: number;
  detail_kind?: string | null;
  window_days?: number | null;
  detail_rows?: DetailRow[];
};

type ClosingLayerRow = {
  source_kind?: string | null;
  source_date?: string | null;
  voucher_id?: number | null;
  voucher_number?: string | null;
  voucher_type?: string | null;
  particulars?: string | null;
  qty_balance?: number;
  rate?: number;
  value?: number;
};

type ExplainResponse = {
  meta: ExplainMeta;
  summary: ExplainSummary;
  rows: Array<EventRow | ClosingLayerRow>;
  period_events?: EventRow[];
  closing_layers: ClosingLayerRow[];
  formula_lines: string[];
  notes: string[];
};

const EMPTY_EXPLAIN_SUMMARY: ExplainSummary = {
  opening: { qty: 0, rate: 0, value: 0 },
  inward: { qty: 0, rate: 0, value: 0 },
  outward: { qty: 0, rate: 0, value: 0 },
  closing: { qty: 0, rate: 0, value: 0 }
};

const METHODS: Array<{ key: MethodKey; label: string }> = [
  { key: "fifo_perpetual", label: "FIFO Perpetual" },
  { key: "fifo", label: "FIFO Periodic" },
  { key: "weighted_rolling_1m", label: "Weighted Avg 1M" },
  { key: "weighted_rolling_2m", label: "Weighted Avg 2M" },
  { key: "weighted_rolling_3m", label: "Weighted Avg 3M" },
  { key: "weighted_rolling_annual", label: "Weighted Avg Annual" }
];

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

function readBoolParam(params: URLSearchParams, key: string, fallback = false): boolean {
  const value = (params.get(key) || "").trim().toLowerCase();
  if (!value) return fallback;
  return value === "1" || value === "true" || value === "yes" || value === "on";
}

function getStoredCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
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

export default function StockValuationPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(() => getStoredCompanyId());
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<ValuationItem[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [hasRun, setHasRun] = useState(false);
  const [note, setNote] = useState("");
  const [explainOpen, setExplainOpen] = useState(false);
  const [explainLoading, setExplainLoading] = useState(false);
  const [selectedVoucherId, setSelectedVoucherId] = useState<number | null>(null);
  const [explainMeta, setExplainMeta] = useState<ExplainMeta | null>(null);
  const [explainSummary, setExplainSummary] = useState<ExplainSummary>(EMPTY_EXPLAIN_SUMMARY);
  const [explainRows, setExplainRows] = useState<Array<EventRow | ClosingLayerRow>>([]);
  const [explainPeriodEvents, setExplainPeriodEvents] = useState<EventRow[]>([]);
  const [explainClosingLayers, setExplainClosingLayers] = useState<ClosingLayerRow[]>([]);
  const [explainFormulaLines, setExplainFormulaLines] = useState<string[]>([]);
  const [explainNotes, setExplainNotes] = useState<string[]>([]);
  const [totals, setTotals] = useState<ValuationResponse["totals"]>({
    opening_qty: 0,
    opening_rate: 0,
    opening_value: 0,
    inward_qty: 0,
    inward_rate: 0,
    inward_value: 0,
    outward_qty: 0,
    outward_rate: 0,
    outward_value: 0,
    closing_qty: 0,
    methods: {
      fifo_perpetual: { opening: { qty: 0, rate: 0, value: 0 }, inward: { qty: 0, rate: 0, value: 0 }, outward: { qty: 0, rate: 0, value: 0 }, closing: { qty: 0, rate: 0, value: 0 } },
      fifo: { opening: { qty: 0, rate: 0, value: 0 }, inward: { qty: 0, rate: 0, value: 0 }, outward: { qty: 0, rate: 0, value: 0 }, closing: { qty: 0, rate: 0, value: 0 } },
      weighted_rolling_1m: { opening: { qty: 0, rate: 0, value: 0 }, inward: { qty: 0, rate: 0, value: 0 }, outward: { qty: 0, rate: 0, value: 0 }, closing: { qty: 0, rate: 0, value: 0 } },
      weighted_rolling_2m: { opening: { qty: 0, rate: 0, value: 0 }, inward: { qty: 0, rate: 0, value: 0 }, outward: { qty: 0, rate: 0, value: 0 }, closing: { qty: 0, rate: 0, value: 0 } },
      weighted_rolling_3m: { opening: { qty: 0, rate: 0, value: 0 }, inward: { qty: 0, rate: 0, value: 0 }, outward: { qty: 0, rate: 0, value: 0 }, closing: { qty: 0, rate: 0, value: 0 } },
      weighted_rolling_annual: { opening: { qty: 0, rate: 0, value: 0 }, inward: { qty: 0, rate: 0, value: 0 }, outward: { qty: 0, rate: 0, value: 0 }, closing: { qty: 0, rate: 0, value: 0 } }
    }
  });
  const [filters, setFilters] = useState({
    date_from: readParam(searchParams, "date_from", fyStartIso()),
    date_to: readParam(searchParams, "date_to", todayIso()),
    godown: readParam(searchParams, "godown", ""),
    item_search: readParam(searchParams, "item_search", ""),
    exclude_exact_match_stock_journal_pairs: readBoolParam(searchParams, "exclude_exact_match_stock_journal_pairs", false)
  });

  async function load(nextPage = page, nextPageSize = pageSize) {
    const companyId = selectedCompanyId;
    if (!companyId) {
      setItems([]);
      setTotalRows(0);
      return;
    }
    setLoading(true);
    try {
      const response = await api.get<ValuationResponse>("/reports/stock-valuation", {
        params: {
          company_id: companyId,
          date_from: filters.date_from,
          date_to: filters.date_to,
          godown: filters.godown || undefined,
          item_search: filters.item_search || undefined,
          exclude_exact_match_stock_journal_pairs: filters.exclude_exact_match_stock_journal_pairs || undefined,
          page: nextPage,
          page_size: nextPageSize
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

  useEffect(() => {
    if (!hasRun) return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, selectedCompanyId]);

  useEffect(() => {
    const syncFromStorage = () => setSelectedCompanyId(getStoredCompanyId());
    const onSelectedCompanyChange = (event: Event) => {
      const payload = (event as CustomEvent<{ companyId?: number | null }>).detail;
      if (payload && typeof payload.companyId === "number") {
        setSelectedCompanyId(payload.companyId);
        return;
      }
      if (payload && payload.companyId === null) {
        setSelectedCompanyId(null);
        return;
      }
      syncFromStorage();
    };

    window.addEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChange as EventListener);
    window.addEventListener("storage", syncFromStorage);
    window.addEventListener("focus", syncFromStorage);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChange as EventListener);
      window.removeEventListener("storage", syncFromStorage);
      window.removeEventListener("focus", syncFromStorage);
    };
  }, []);

  useEffect(() => {
    setHasRun(true);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function runReport() {
    setHasRun(true);
    setPage(1);
    const next = new URLSearchParams();
    next.set("date_from", filters.date_from);
    next.set("date_to", filters.date_to);
    if (filters.godown.trim()) next.set("godown", filters.godown.trim());
    if (filters.item_search.trim()) next.set("item_search", filters.item_search.trim());
    if (filters.exclude_exact_match_stock_journal_pairs) next.set("exclude_exact_match_stock_journal_pairs", "true");
    setSearchParams(next);
    void load(1, pageSize);
  }

  async function openExplain(row: ValuationItem, method: MethodKey, section: SectionKey, metric: MetricKey) {
    if (!selectedCompanyId) return;
    setExplainOpen(true);
    setExplainLoading(true);
    try {
      const response = await api.get<ExplainResponse>("/reports/stock-valuation/explain", {
        params: {
          company_id: selectedCompanyId,
          item_name: row.item_name,
          date_from: filters.date_from,
          date_to: filters.date_to,
          method,
          section,
          metric,
          godown: row.godown !== "All Godowns" ? row.godown : undefined,
          exclude_exact_match_stock_journal_pairs: filters.exclude_exact_match_stock_journal_pairs || undefined
        }
      });
      setExplainMeta(response.data.meta || null);
      setExplainSummary(response.data.summary || EMPTY_EXPLAIN_SUMMARY);
      setExplainRows(response.data.rows || []);
      setExplainPeriodEvents(response.data.period_events || []);
      setExplainClosingLayers(response.data.closing_layers || []);
      setExplainFormulaLines(response.data.formula_lines || []);
      setExplainNotes(response.data.notes || []);
    } finally {
      setExplainLoading(false);
    }
  }

  async function fetchAllRowsForExport(): Promise<ValuationItem[]> {
    if (!selectedCompanyId) return [];
    const chunk = 2000;
    let nextPage = 1;
    const allRows: ValuationItem[] = [];
    while (true) {
      const response = await api.get<ValuationResponse>("/reports/stock-valuation", {
        params: {
          company_id: selectedCompanyId || undefined,
          date_from: filters.date_from,
          date_to: filters.date_to,
          godown: filters.godown || undefined,
          item_search: filters.item_search || undefined,
          exclude_exact_match_stock_journal_pairs: filters.exclude_exact_match_stock_journal_pairs || undefined,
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

  const exportColumns: ExportColumn<ValuationItem>[] = useMemo(() => {
    const base: ExportColumn<ValuationItem>[] = [
      { header: "Item", value: (row) => row.item_name },
      { header: "Godown", value: (row) => row.godown },
      { header: "Unit", value: (row) => row.unit || "" },
      { header: "Opening Qty", value: (row) => row.opening_qty },
      { header: "Opening Rate", value: (row) => row.opening_rate },
      { header: "Opening Value", value: (row) => row.opening_value },
      { header: "Inward Qty", value: (row) => row.inward_qty },
      { header: "Inward Rate", value: (row) => row.inward_rate },
      { header: "Inward Value", value: (row) => row.inward_value ?? 0 },
      { header: "Outward Qty", value: (row) => row.outward_qty },
      { header: "Outward Rate", value: (row) => row.outward_rate },
      { header: "Outward Value", value: (row) => row.outward_value ?? 0 },
      { header: "Closing Qty", value: (row) => row.closing_qty }
    ];
    for (const method of METHODS) {
      base.push({
        header: `${method.label} Closing Rate`,
        value: (row) => row.methods[method.key]?.closing?.rate ?? 0
      });
      base.push({
        header: `${method.label} Closing Value`,
        value: (row) => row.methods[method.key]?.closing?.value ?? 0
      });
    }
    return base;
  }, []);

  const exportBase = useMemo(() => `stock_valuation_${new Date().toISOString().slice(0, 10)}`, []);

  return (
    <div className="h-full min-h-0 max-w-[2200px] flex flex-col gap-4 overflow-hidden">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">Stock Valuation</h1>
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

            <label className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 inline-flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={filters.exclude_exact_match_stock_journal_pairs}
                onChange={(event) =>
                  setFilters((prev) => ({ ...prev, exclude_exact_match_stock_journal_pairs: event.target.checked }))
                }
                className="h-3.5 w-3.5 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
              />
              Exclude qty-matched stock journals
            </label>

            <button
              onClick={runReport}
              className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition"
            >
              Run
            </button>

            <ExportButtons
              onExportCsv={async () => exportCsv(exportBase, exportColumns, await fetchAllRowsForExport())}
              onExportExcel={async () => exportExcel(exportBase, exportColumns, await fetchAllRowsForExport())}
              disabled={loading || items.length === 0}
            />
          </div>
          {note ? <div className="mt-2 text-[11px] text-slate-500">{note}</div> : null}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Metric
            label="Opening"
            qty={formatNumber(totals.opening_qty)}
            value={formatCurrency(totals.opening_value)}
          />
          <Metric
            label="Inward"
            qty={formatNumber(totals.inward_qty)}
            value={formatCurrency(totals.inward_value ?? 0)}
          />
          <Metric
            label="Outward"
            qty={formatNumber(totals.outward_qty)}
            value={formatCurrency(totals.outward_value ?? 0)}
          />
          <Metric
            label="Closing (FIFO Perpetual)"
            qty={formatNumber(totals.closing_qty)}
            value={formatCurrency(totals.methods?.fifo_perpetual?.closing?.value ?? 0)}
          />
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden flex-1 min-h-0">
        <div className="h-[460px] overflow-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider sticky top-0 z-30">
              <tr>
                <th rowSpan={2} className="sticky left-0 top-0 z-40 bg-slate-50 px-3 py-2.5 text-left font-semibold shadow-[1px_0_0_0_rgb(226_232_240)]">Item</th>
                <th rowSpan={2} className="sticky top-0 bg-slate-50 px-3 py-2.5 text-left font-semibold">Godown</th>
                <th rowSpan={2} className="sticky top-0 bg-slate-50 px-3 py-2.5 text-left font-semibold">Unit</th>
                <th rowSpan={2} className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Opening Qty</th>
                <th rowSpan={2} className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Opening Rate</th>
                <th rowSpan={2} className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Opening Value</th>
                <th rowSpan={2} className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Inward Qty</th>
                <th rowSpan={2} className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Inward Rate</th>
                <th rowSpan={2} className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Inward Value</th>
                <th rowSpan={2} className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Outward Qty</th>
                <th rowSpan={2} className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Outward Rate</th>
                <th rowSpan={2} className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Outward Value</th>
                <th rowSpan={2} className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Closing Qty</th>
                {METHODS.map((method) => (
                  <th key={method.key} colSpan={2} className="sticky top-0 bg-slate-50 px-3 py-2.5 text-center font-semibold border-l border-slate-200">
                    {method.label}
                  </th>
                ))}
              </tr>
              <tr>
                <FragmentHeaders />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={13 + METHODS.length * 2} className="px-3 py-6 text-center text-slate-400">Loading...</td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={13 + METHODS.length * 2} className="px-3 py-6 text-center text-slate-400">
                    {hasRun ? "No rows returned for the selected filters." : "No rows. Run the report."}
                  </td>
                </tr>
              ) : (
                items.map((row, idx) => (
                  <tr key={`${row.item_name}_${row.godown}_${idx}`} className="group hover:bg-slate-50">
                    <td className="sticky left-0 z-10 bg-white px-3 py-2.5 font-medium text-slate-900 shadow-[1px_0_0_0_rgb(241_245_249)] group-hover:bg-slate-50">
                      {row.item_name}
                    </td>
                    <td className="px-3 py-2.5">{row.godown}</td>
                    <td className="px-3 py-2.5">{row.unit || "-"}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.opening_qty)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.opening_rate)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.opening_value)}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.inward_qty)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.inward_rate ?? 0)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.inward_value ?? 0)}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.outward_qty)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.outward_rate ?? 0)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.outward_value ?? 0)}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.closing_qty)}</td>
                    {METHODS.map((method) => (
                      <MethodCells
                        key={method.key}
                        row={row}
                        method={method.key}
                        onOpen={openExplain}
                      />
                    ))}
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

      <StockValuationExplainModal
        open={explainOpen}
        loading={explainLoading}
        meta={explainMeta}
        summary={explainSummary}
        rows={explainRows}
        periodEvents={explainPeriodEvents}
        closingLayers={explainClosingLayers}
        formulaLines={explainFormulaLines}
        notes={explainNotes}
        onOpenVoucher={(voucherId) => setSelectedVoucherId(voucherId)}
        onClose={() => {
          setExplainOpen(false);
          setExplainMeta(null);
          setExplainRows([]);
          setExplainPeriodEvents([]);
          setExplainClosingLayers([]);
          setExplainFormulaLines([]);
          setExplainNotes([]);
          setExplainSummary(EMPTY_EXPLAIN_SUMMARY);
        }}
      />

      <VoucherDetailDrawer
        open={Boolean(selectedVoucherId)}
        voucherId={selectedVoucherId}
        onClose={() => setSelectedVoucherId(null)}
      />
    </div>
  );
}

function FragmentHeaders() {
  return (
    <>
      {METHODS.map((method) => (
        <Fragment key={method.key}>
          <th className="sticky top-0 bg-slate-50 px-3 py-2 text-right font-semibold border-l border-slate-100">Rate</th>
          <th className="sticky top-0 bg-slate-50 px-3 py-2 text-right font-semibold">Value</th>
        </Fragment>
      ))}
    </>
  );
}

function MethodCells({
  row,
  method,
  onOpen
}: {
  row: ValuationItem;
  method: MethodKey;
  onOpen: (row: ValuationItem, method: MethodKey, section: SectionKey, metric: MetricKey) => void;
}) {
  return (
    <>
      <RateValuePair
        rate={row.methods[method]?.closing?.rate ?? 0}
        value={row.methods[method]?.closing?.value ?? 0}
        onOpenRate={() => onOpen(row, method, "closing", "rate")}
        onOpenValue={() => onOpen(row, method, "closing", "value")}
      />
    </>
  );
}

function RateValuePair({
  rate,
  value,
  onOpenRate,
  onOpenValue
}: {
  rate: number;
  value: number;
  onOpenRate: () => void;
  onOpenValue: () => void;
}) {
  return (
    <>
      <td className="px-3 py-2.5 text-right border-l border-slate-100">
        <button onClick={onOpenRate} className="text-primary-700 hover:text-primary-900 underline decoration-dotted underline-offset-2">
          {formatCurrency(rate)}
        </button>
      </td>
      <td className="px-3 py-2.5 text-right">
        <button onClick={onOpenValue} className="text-primary-700 hover:text-primary-900 underline decoration-dotted underline-offset-2">
          {formatCurrency(value)}
        </button>
      </td>
    </>
  );
}

function StockValuationExplainModal({
  open,
  loading,
  meta,
  summary,
  rows,
  periodEvents,
  closingLayers,
  formulaLines,
  notes,
  onOpenVoucher,
  onClose
}: {
  open: boolean;
  loading: boolean;
  meta: ExplainMeta | null;
  summary: ExplainSummary;
  rows: Array<EventRow | ClosingLayerRow>;
  periodEvents: EventRow[];
  closingLayers: ClosingLayerRow[];
  formulaLines: string[];
  notes: string[];
  onOpenVoucher: (voucherId: number) => void;
  onClose: () => void;
}) {
  const isClosingDetail = meta?.section === "closing";
  const isWeightedClosingDetail =
    isClosingDetail &&
    (meta?.method || "").startsWith("weighted_rolling");

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const weightedSourceEvents = useMemo(
    () => (isWeightedClosingDetail ? periodEvents.filter((row) => row.detail_kind === "weighted_window") : []),
    [isWeightedClosingDetail, periodEvents]
  );

  const contributionRows = useMemo(() => {
    if (isClosingDetail && !isWeightedClosingDetail && closingLayers.length > 0) {
      return closingLayers.map((row) => ({
        parent_date: row.source_date || "",
        parent_number: row.voucher_number || "",
        parent_type: row.voucher_type || "",
        parent_voucher_id: row.voucher_id || null,
        parent_window_days: null,
        source_kind: row.source_kind || "",
        source_date: row.source_date || "",
        voucher_id: row.voucher_id || null,
        voucher_number: row.voucher_number || "",
        voucher_type: row.voucher_type || "",
        particulars: row.particulars || "",
        qty_taken: row.qty_balance || 0,
        layer_rate: row.rate || 0,
        value_taken: row.value || 0
      }));
    }

    const baseRows = isClosingDetail && periodEvents.length > 0 ? periodEvents : (rows as EventRow[]);
    const sourceRows = isWeightedClosingDetail ? weightedSourceEvents : baseRows;

    return sourceRows.flatMap((row) =>
      (row.detail_rows || []).map((detail) => ({
        parent_date: row.voucher_date || "",
        parent_number: row.voucher_number || "",
        parent_type: row.voucher_type || "",
        parent_voucher_id: row.voucher_id || null,
        parent_window_days: row.window_days || null,
        ...detail
      }))
    );
  }, [closingLayers, isClosingDetail, isWeightedClosingDetail, periodEvents, rows, weightedSourceEvents]);

  const contributionTitle = "Contribution Detail";

  const displayEventRows = useMemo(() => {
    const openingRow: EventRow | null = meta
      ? {
          voucher_id: null,
          voucher_number: null,
          voucher_date: meta.date_from,
          voucher_type: "Opening Balance",
          particulars: "Opening Balance",
          direction: "",
          qty: 0,
          input_rate: 0,
          input_value: 0,
          effective_rate: 0,
          effective_value: 0,
          after_qty: summary.opening.qty,
          after_rate: summary.opening.rate,
          after_value: summary.opening.value,
          detail_rows: []
        }
      : null;
    const sourceRows = isClosingDetail ? periodEvents : (rows as EventRow[]);
    const movementRows = sourceRows.map((row) => ({
      ...row,
      after_rate:
        row.after_qty && Math.abs(row.after_qty) > 0.000001
          ? (row.after_value || 0) / row.after_qty
          : 0
    }));
    return openingRow ? [openingRow, ...movementRows] : movementRows;
  }, [isClosingDetail, meta, periodEvents, rows, summary]);

  const weightedClosingComponentMap = useMemo(() => {
    if (!isWeightedClosingDetail) return new Map<string, { qty: number; rate: number; value: number }>();

    const layers: Array<{ key: string; qty: number; rate: number }> = [];
    const openingKey = "opening";
    if (summary.opening.qty > 0.000001) {
      layers.push({
        key: openingKey,
        qty: summary.opening.qty,
        rate: summary.opening.rate
      });
    }

    for (const eventRow of periodEvents) {
      const qty = eventRow.qty || 0;
      if (eventRow.direction === "in" && qty > 0.000001) {
        layers.push({
          key: eventLayerKey(eventRow),
          qty,
          rate: eventRow.input_rate || 0
        });
        continue;
      }
      if (eventRow.direction !== "out" || qty <= 0.000001) {
        continue;
      }

      let need = qty;
      const totalQty = layers.reduce((sum, layer) => sum + layer.qty, 0);
      if (totalQty <= 0.000001) continue;

      const reductions = layers.map((layer) => (need * layer.qty) / totalQty);
      let allocated = 0;
      for (let i = 0; i < layers.length; i += 1) {
        const layer = layers[i];
        const reduction = i === layers.length - 1 ? need - allocated : Math.min(layer.qty, reductions[i]);
        const safeReduction = Math.max(0, Math.min(layer.qty, reduction));
        layer.qty -= safeReduction;
        allocated += safeReduction;
      }

      for (let i = layers.length - 1; i >= 0; i -= 1) {
        if (layers[i].qty <= 0.000001) {
          layers.splice(i, 1);
        }
      }
    }

    const out = new Map<string, { qty: number; rate: number; value: number }>();
    for (const layer of layers) {
      const current = out.get(layer.key) || { qty: 0, rate: layer.rate, value: 0 };
      current.qty += layer.qty;
      current.rate = layer.rate;
      current.value += layer.qty * layer.rate;
      out.set(layer.key, current);
    }
    return out;
  }, [isWeightedClosingDetail, periodEvents, summary]);

  const closingLayerTotals = useMemo(() => {
    const qty = closingLayers.reduce((sum, row) => sum + (row.qty_balance || 0), 0);
    const value = closingLayers.reduce((sum, row) => sum + (row.value || 0), 0);
    return {
      qty,
      value,
      rate: Math.abs(qty) > 0.000001 ? value / qty : 0
    };
  }, [closingLayers]);

  const closingComponentTotals = useMemo(() => {
    if (!isClosingDetail) {
      return { qty: 0, rate: 0, value: 0 };
    }
    if (isWeightedClosingDetail) {
      let qty = 0;
      let value = 0;
      weightedClosingComponentMap.forEach((row) => {
        qty += row.qty;
        value += row.value;
      });
      return {
        qty,
        value,
        rate: Math.abs(qty) > 0.000001 ? value / qty : 0
      };
    }
    return closingLayerTotals;
  }, [closingLayerTotals, isClosingDetail, isWeightedClosingDetail, weightedClosingComponentMap]);

  function closingLayerKey(row: {
    source_kind?: string | null;
    source_date?: string | null;
    voucher_id?: number | null;
    voucher_number?: string | null;
    voucher_type?: string | null;
    particulars?: string | null;
  }) {
    const sourceKind = (row.source_kind || "").trim().toLowerCase();
    const voucherType = (row.voucher_type || "").trim().toLowerCase();
    if (sourceKind === "opening" || voucherType === "opening balance") {
      return "opening";
    }
    return [
      sourceKind || "transaction",
      row.voucher_id ?? "",
      row.source_date ?? "",
      row.voucher_number ?? "",
      row.voucher_type ?? "",
      row.particulars ?? ""
    ]
      .map((value) => String(value).trim().toLowerCase())
      .join("|");
  }

  function eventLayerKey(row: EventRow) {
    const voucherType = (row.voucher_type || "").trim().toLowerCase();
    if (!row.voucher_id && voucherType === "opening balance") {
      return "opening";
    }
    const sourceKind = row.direction === "in" ? "transaction" : row.direction === "out" ? "out" : "transaction";
    return [
      sourceKind,
      row.voucher_id ?? "",
      row.voucher_date ?? "",
      row.voucher_number ?? "",
      row.voucher_type ?? "",
      row.particulars ?? ""
    ]
      .map((value) => String(value).trim().toLowerCase())
      .join("|");
  }

  const closingLayerMap = useMemo(() => {
    const out = new Map<string, { qty: number; value: number }>();
    for (const row of closingLayers) {
      const key = closingLayerKey(row);
      const current = out.get(key) || { qty: 0, value: 0 };
      current.qty += row.qty_balance || 0;
      current.value += row.value || 0;
      out.set(key, current);
    }
    return out;
  }, [closingLayers]);

  function renderVoucherTrigger(voucherId?: number | null, voucherNumber?: string | null) {
    if (!voucherId) {
      return voucherNumber || "-";
    }
    return (
      <button
        type="button"
        onClick={() => onOpenVoucher(voucherId)}
        className="text-primary-700 hover:text-primary-800 hover:underline font-medium"
      >
        {voucherNumber || `Voucher ${voucherId}`}
      </button>
    );
  }

  function getWeightedComponent(row: EventRow) {
    if (!isClosingDetail) {
      return { qty: 0, rate: 0, value: 0 };
    }
    if (isWeightedClosingDetail) {
      return weightedClosingComponentMap.get(eventLayerKey(row)) || { qty: 0, rate: 0, value: 0 };
    }
    const fifoMatch = closingLayerMap.get(eventLayerKey(row));
    if (!fifoMatch) {
      return { qty: 0, rate: 0, value: 0 };
    }
    return {
      qty: fifoMatch.qty,
      value: fifoMatch.value,
      rate: Math.abs(fifoMatch.qty) > 0.000001 ? fifoMatch.value / fifoMatch.qty : 0
    };
  }

  if (!open) return null;
  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[110]">
      <div className="absolute inset-0 bg-slate-900/45 backdrop-blur-[2px]" onClick={onClose} />
      <div className="absolute left-2 top-2 right-2 bottom-2 bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden min-h-0">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900 truncate">
              {meta?.item_name || "Stock Valuation Detail"}
            </h3>
            <p className="text-xs text-slate-500 truncate">
              {meta ? `${meta.method_label} | ${meta.section.toUpperCase()} ${meta.metric.toUpperCase()} | ${meta.godown}` : "-"}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {formulaLines.length > 0 ? <HeaderInfoIcon icon={<Calculator className="w-4 h-4" />} title="Formula" lines={formulaLines} /> : null}
            {notes.length > 0 ? <HeaderInfoIcon icon={<NotebookText className="w-4 h-4" />} title="Notes" lines={notes} /> : null}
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
          <Meta label="Method" value={meta?.method_label || "-"} />
          <Meta label="Godown" value={meta?.godown || "-"} />
          <Meta label="Date Range" value={meta ? `${formatDate(meta.date_from)} to ${formatDate(meta.date_to)}` : "-"} />
          <Meta label="Metric" value={meta ? `${meta.section.toUpperCase()} ${meta.metric.toUpperCase()}` : "-"} />
        </div>

        <div className="px-4 py-3 border-b border-slate-100 space-y-3">
          <div className="text-sm font-semibold text-slate-900">Summary</div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs whitespace-nowrap">
              <thead className="text-slate-500 text-[10px] uppercase tracking-wider">
                <tr>
                  <th className="px-2 py-1 text-left font-semibold">Section</th>
                  <th className="px-2 py-1 text-right font-semibold">Qty</th>
                  <th className="px-2 py-1 text-right font-semibold">Rate</th>
                  <th className="px-2 py-1 text-right font-semibold">Value</th>
                </tr>
              </thead>
              <tbody>
                {(["opening", "inward", "outward", "closing"] as const).map((section) => (
                  <tr key={section}>
                    <td className="px-2 py-1.5 font-medium text-slate-800 capitalize">{section}</td>
                    <td className="px-2 py-1.5 text-right">{formatNumber(summary[section].qty)}</td>
                    <td className="px-2 py-1.5 text-right">{formatCurrency(summary[section].rate)}</td>
                    <td className="px-2 py-1.5 text-right">{formatCurrency(summary[section].value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-auto">
          <div className="p-4 space-y-4">
                <div className="space-y-3">
                  <div className="text-sm font-semibold text-slate-900">Calculation Detail</div>
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full text-xs whitespace-nowrap">
                      <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider sticky top-0">
                        <tr>
                          <th className="sticky left-0 top-0 z-30 min-w-[120px] bg-slate-50 px-3 py-2.5 text-left font-semibold shadow-[1px_0_0_0_rgb(226_232_240)]">Date</th>
                          <th className="sticky left-[120px] top-0 z-30 min-w-[160px] bg-slate-50 px-3 py-2.5 text-left font-semibold shadow-[1px_0_0_0_rgb(226_232_240)]">Voucher No</th>
                          <th className="sticky left-[280px] top-0 z-30 min-w-[180px] bg-slate-50 px-3 py-2.5 text-left font-semibold shadow-[1px_0_0_0_rgb(226_232_240)]">Voucher Type</th>
                          <th className="px-3 py-2.5 text-left font-semibold">Particulars</th>
                          <th className="px-3 py-2.5 text-left font-semibold">Dir</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Qty</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Input Rate</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Input Value</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Effective Rate</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Effective Value</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Closing Qty</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Closing Rate</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Closing Value</th>
                          {isClosingDetail ? (
                            <>
                              <th className="px-3 py-2.5 text-right font-semibold">Comp. Qty</th>
                              <th className="px-3 py-2.5 text-right font-semibold">Comp. Rate</th>
                              <th className="px-3 py-2.5 text-right font-semibold">Comp. Value</th>
                            </>
                          ) : null}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {loading ? (
                          <tr>
                            <td colSpan={isClosingDetail ? 16 : 13} className="px-3 py-6 text-center text-slate-400">Loading details...</td>
                          </tr>
                        ) : displayEventRows.length === 0 ? (
                          <tr>
                            <td colSpan={isClosingDetail ? 16 : 13} className="px-3 py-6 text-center text-slate-400">No detail rows found.</td>
                          </tr>
                        ) : (
                          <>
                            {displayEventRows.map((row, idx) => {
                              const isOpening = !row.voucher_id && row.voucher_type === "Opening Balance";
                              const comp = getWeightedComponent(row);
                              const stickyBg = isOpening ? "bg-amber-50/60" : "bg-white";
                              return (
                                <tr key={`${row.voucher_id || "event"}_${idx}`} className={isOpening ? "bg-amber-50/60 font-semibold" : "hover:bg-slate-50"}>
                                  <td className={`sticky left-0 z-20 min-w-[120px] px-3 py-2.5 shadow-[1px_0_0_0_rgb(241_245_249)] ${stickyBg}`}>{row.voucher_date ? formatDate(row.voucher_date) : "-"}</td>
                                  <td className={`sticky left-[120px] z-20 min-w-[160px] px-3 py-2.5 shadow-[1px_0_0_0_rgb(241_245_249)] ${stickyBg}`}>{renderVoucherTrigger(row.voucher_id, row.voucher_number)}</td>
                                  <td className={`sticky left-[280px] z-20 min-w-[180px] px-3 py-2.5 shadow-[1px_0_0_0_rgb(241_245_249)] ${stickyBg}`}>{row.voucher_type || "-"}</td>
                                <td className="px-3 py-2.5">{row.particulars || "-"}</td>
                                <td className="px-3 py-2.5 uppercase">{row.direction || "-"}</td>
                                <td className="px-3 py-2.5 text-right">{formatNumber(row.qty || 0)}</td>
                                <td className="px-3 py-2.5 text-right">{formatCurrency(row.input_rate || 0)}</td>
                                <td className="px-3 py-2.5 text-right">{formatCurrency(row.input_value || 0)}</td>
                                <td className="px-3 py-2.5 text-right">{formatCurrency(row.effective_rate || 0)}</td>
                                <td className="px-3 py-2.5 text-right">{formatCurrency(row.effective_value || 0)}</td>
                                <td className="px-3 py-2.5 text-right">{formatNumber(row.after_qty || 0)}</td>
                                <td className="px-3 py-2.5 text-right">{formatCurrency(row.after_rate || 0)}</td>
                                <td className="px-3 py-2.5 text-right">{formatCurrency(row.after_value || 0)}</td>
                                {isClosingDetail ? (
                                  <>
                                    <td className="px-3 py-2.5 text-right">{formatNumber(comp.qty)}</td>
                                    <td className="px-3 py-2.5 text-right">{formatCurrency(comp.rate)}</td>
                                    <td className="px-3 py-2.5 text-right">{formatCurrency(comp.value)}</td>
                                  </>
                                ) : null}
                              </tr>
                              );
                            })}
                            {isClosingDetail ? (
                              <tr className="bg-slate-50 font-semibold text-slate-900">
                                <td colSpan={10} className="px-3 py-2.5 text-right">Totals</td>
                                <td className="px-3 py-2.5 text-right">{formatNumber(summary.closing.qty)}</td>
                                <td className="px-3 py-2.5 text-right">{formatCurrency(summary.closing.rate)}</td>
                                <td className="px-3 py-2.5 text-right">{formatCurrency(summary.closing.value)}</td>
                                <td className="px-3 py-2.5 text-right">{formatNumber(closingComponentTotals.qty)}</td>
                                <td className="px-3 py-2.5 text-right">{formatCurrency(closingComponentTotals.rate)}</td>
                                <td className="px-3 py-2.5 text-right">{formatCurrency(closingComponentTotals.value)}</td>
                              </tr>
                            ) : null}
                          </>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {contributionRows.length > 0 && !isWeightedClosingDetail ? (
                  <div className="space-y-3">
                    <div className="text-sm font-semibold text-slate-900">{contributionTitle}</div>
                    <div className="overflow-x-auto rounded-xl border border-slate-200">
                      <table className="w-full text-xs whitespace-nowrap">
                        <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
                          <tr>
                            <th className="px-3 py-2.5 text-left font-semibold">Parent Date</th>
                            <th className="px-3 py-2.5 text-left font-semibold">Parent Voucher</th>
                            <th className="px-3 py-2.5 text-left font-semibold">Parent Type</th>
                            <th className="px-3 py-2.5 text-left font-semibold">Source</th>
                            <th className="px-3 py-2.5 text-left font-semibold">Source Date</th>
                            <th className="px-3 py-2.5 text-left font-semibold">Source Voucher</th>
                            <th className="px-3 py-2.5 text-left font-semibold">Particulars</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Qty</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Rate</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Value</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {contributionRows.map((row, idx) => (
                            <tr key={`${row.parent_number}_${idx}`} className="hover:bg-slate-50">
                              <td className="px-3 py-2.5">{row.parent_date ? formatDate(row.parent_date) : "-"}</td>
                              <td className="px-3 py-2.5">{renderVoucherTrigger(row.parent_voucher_id, row.parent_number)}</td>
                              <td className="px-3 py-2.5">{row.parent_type || "-"}</td>
                              <td className="px-3 py-2.5">{row.source_kind || "-"}</td>
                              <td className="px-3 py-2.5">{row.source_date ? formatDate(row.source_date) : "-"}</td>
                              <td className="px-3 py-2.5">{renderVoucherTrigger(row.voucher_id, row.voucher_number)}</td>
                              <td className="px-3 py-2.5">{row.particulars || "-"}</td>
                              <td className="px-3 py-2.5 text-right">{formatNumber(row.qty_taken || row.qty_considered || 0)}</td>
                              <td className="px-3 py-2.5 text-right">{formatCurrency(row.layer_rate || row.rate_considered || 0)}</td>
                              <td className="px-3 py-2.5 text-right">{formatCurrency(row.value_taken || row.value_considered || 0)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

function HeaderInfoIcon({ icon, title, lines }: { icon: ReactNode; title: string; lines: string[] }) {
  return (
    <div className="relative group">
      <button
        type="button"
        className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50"
      >
        {icon}
      </button>
      <div className="absolute right-0 top-11 hidden group-hover:block z-10 w-[420px] max-w-[70vw] rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
        <div className="text-xs font-semibold text-slate-900 mb-2">{title}</div>
        <div className="space-y-1.5 text-xs text-slate-700">
          {lines.map((line, idx) => (
            <div key={idx}>{line}</div>
          ))}
        </div>
      </div>
    </div>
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
