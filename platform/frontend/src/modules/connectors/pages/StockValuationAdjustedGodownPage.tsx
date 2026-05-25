import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { Calculator, Link2, NotebookText, RefreshCcw, Trash2, Wand2, X } from "lucide-react";
import * as XLSX from "xlsx";

import api from "../../../lib/api";
import ExportButtons from "../../../components/ExportButtons";
import { exportCsv, exportExcel, type ExportColumn } from "../../../lib/export";
import { formatCurrency, formatDate, formatNumber } from "../../../lib/utils";
import { useAuth } from "../../../contexts/AuthContext";
import VoucherDetailDrawer from "../components/VoucherDetailDrawer";

type MethodKey =
  | "fifo_perpetual"
  | "fifo"
  | "weighted_rolling_1m"
  | "weighted_rolling_2m"
  | "weighted_rolling_3m"
  | "weighted_rolling_annual";

type Bucket = {
  qty: number;
  rate: number;
  value: number;
};

type MethodSummary = {
  opening: Bucket;
  inward: Bucket;
  outward: Bucket;
  closing: Bucket;
};

type MetricKey = "rate" | "value";

type ValuationAdjItem = {
  item_name: string;
  godown: string;
  unit: string | null;
  opening_qty: number;
  opening_rate: number;
  opening_value: number;
  inward_qty: number;
  inward_rate: number;
  inward_value: number;
  adjusted_inward_rate: number;
  adjusted_inward_value: number;
  unallocated_value_only_inward: number;
  outward_qty: number;
  outward_rate: number;
  outward_value: number;
  closing_qty: number;
  methods: Record<MethodKey, MethodSummary>;
  adjusted_methods: Record<MethodKey, MethodSummary>;
};

type ValuationAdjResponse = {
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
    adjusted_inward_rate: number;
    adjusted_inward_value: number;
    unallocated_value_only_inward: number;
    outward_qty: number;
    outward_rate: number;
    outward_value: number;
    closing_qty: number;
    methods: Record<MethodKey, MethodSummary>;
    adjusted_methods: Record<MethodKey, MethodSummary>;
  };
  total: number;
  page: number;
  page_size: number;
  items: ValuationAdjItem[];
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
  adjusted?: boolean;
};

type ExplainSummary = {
  opening: Bucket;
  inward: Bucket;
  outward: Bucket;
  closing: Bucket;
};

type ExplainEventRow = {
  voucher_id?: number | null;
  voucher_number?: string | null;
  voucher_date?: string;
  voucher_type?: string | null;
  particulars?: string | null;
  direction?: string;
  qty?: number;
  input_rate_before_adj?: number;
  input_value_before_adj?: number;
  allocation_amount?: number;
  input_rate_after_adj?: number;
  input_value_after_adj?: number;
  input_rate?: number;
  input_value?: number;
  effective_rate?: number;
  effective_value?: number;
  after_qty?: number;
  after_rate?: number;
  after_value?: number;
  detail_kind?: string | null;
  window_days?: number | null;
  detail_rows?: ExplainDetailRow[];
};

type ExplainDetailRow = {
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

type ExplainClosingLayerRow = {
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
  rows: Array<ExplainEventRow | ExplainClosingLayerRow>;
  period_events?: ExplainEventRow[];
  closing_layers?: ExplainClosingLayerRow[];
  formula_lines?: string[];
  notes?: string[];
};

type UnallocatedValueOnlyRow = {
  voucher_id: number;
  voucher_date: string;
  voucher_type: string;
  voucher_number: string | null;
  party_name: string | null;
  narration: string | null;
  item_name: string;
  godown: string;
  value_only_amount: number;
  allocated_amount: number;
  unallocated_amount: number;
  signature_hash: string;
};

type UnallocatedValueOnlyResponse = {
  meta: {
    company_id: number;
    item_name: string;
    godown: string;
    date_from: string;
    date_to: string;
  };
  summary: {
    rows: number;
    total_value_only: number;
    total_allocated: number;
    total_unallocated: number;
  };
  rows: UnallocatedValueOnlyRow[];
};

type CandidateRow = {
  line_id: number;
  signature_hash: string;
  signature?: SignaturePayload;
  voucher_id: number;
  voucher_date: string;
  voucher_type: string;
  voucher_number: string | null;
  party_name: string | null;
  narration: string | null;
  item_name: string;
  godown: string;
  qty: number;
  amount: number;
  allocated_value: number;
  unallocated_value: number;
  allocation_mode?: string | null;
  tag_id?: number | null;
  tag_match_status?: string | null;
  adjusted_purchase_value?: number;
};

type SignaturePayload = {
  kind?: string;
  voucher_date?: string;
  voucher_type_norm?: string;
  voucher_number_norm?: string;
  item_norm?: string;
  godown_norm?: string;
  direction?: string;
  qty_abs?: string;
  amount_abs?: string;
  source_norm?: string;
  occurrence?: number;
};

type AllocationRow = {
  id: number;
  tag_id?: number | null;
  source_signature_hash: string;
  source_signature?: SignaturePayload | null;
  target_signature_hash: string;
  target_signature?: SignaturePayload | null;
  allocation_value: number;
  mode: string;
  tag_match_status?: string | null;
  last_matched_at?: string | null;
  notes?: string | null;
};

type CandidateResponse = {
  counts: {
    value_without_qty_rows: number;
    purchase_rows: number;
    active_allocations: number;
    value_rows_with_allocation: number;
    value_rows_without_allocation?: number;
    tags_unresolved?: number;
  };
  value_without_qty_rows: CandidateRow[];
  purchase_rows: CandidateRow[];
  allocations: AllocationRow[];
};

type ManualVoucherRow = {
  voucher_id: number;
  voucher_date: string;
  voucher_label: string;
  narration: string;
  godown_label: string;
  qty: number;
  value: number;
  allocated_value: number;
  unallocated_value: number;
  adjusted_value: number;
  search_blob: string;
};

type GodownDrillContext = {
  godown: string;
  unit: string | null;
  method: MethodKey;
  adjustedMode: boolean;
  metric: MetricKey;
};

const METHODS: Array<{ key: MethodKey; label: string }> = [
  { key: "fifo_perpetual", label: "FIFO Perpetual" },
  { key: "fifo", label: "FIFO Periodic" },
  { key: "weighted_rolling_1m", label: "Weighted Avg 1M" },
  { key: "weighted_rolling_2m", label: "Weighted Avg 2M" },
  { key: "weighted_rolling_3m", label: "Weighted Avg 3M" },
  { key: "weighted_rolling_annual", label: "Weighted Avg Annual" }
];

const EMPTY_EXPLAIN_SUMMARY: ExplainSummary = {
  opening: { qty: 0, rate: 0, value: 0 },
  inward: { qty: 0, rate: 0, value: 0 },
  outward: { qty: 0, rate: 0, value: 0 },
  closing: { qty: 0, rate: 0, value: 0 }
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";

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

function getStoredCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function tagStatusLabel(status?: string | null): string {
  if (!status) return "Unknown";
  if (status === "matched") return "Matched";
  if (status === "missing_after_refresh") return "Missing After Refresh";
  if (status === "missing_target") return "Missing Target";
  if (status === "ambiguous") return "Ambiguous";
  return status;
}

function tagStatusClass(status?: string | null): string {
  if (status === "matched") return "bg-emerald-50 text-emerald-700 border-emerald-200";
  if (status === "missing_after_refresh" || status === "missing_target") return "bg-rose-50 text-rose-700 border-rose-200";
  if (status === "ambiguous") return "bg-amber-50 text-amber-700 border-amber-200";
  return "bg-slate-50 text-slate-600 border-slate-200";
}

type SortDirection = "asc" | "desc";

function parseSignatureNumber(value?: string | null): number {
  const parsed = Number(value ?? "");
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeFreeText(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function normalizeHeaderKey(key: unknown): string {
  return String(key ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function Metric({ label, qty, value }: { label: string; qty: string; value: string }) {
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

export default function StockValuationAdjustedGodownPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(() => getStoredCompanyId());
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<ValuationAdjItem[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [hasRun, setHasRun] = useState(false);
  const [note, setNote] = useState("");
  const [taggingOpen, setTaggingOpen] = useState(false);
  const [selectedVoucherId, setSelectedVoucherId] = useState<number | null>(null);
  const [explainOpen, setExplainOpen] = useState(false);
  const [explainLoading, setExplainLoading] = useState(false);
  const [explainMeta, setExplainMeta] = useState<ExplainMeta | null>(null);
  const [explainSummary, setExplainSummary] = useState<ExplainSummary>(EMPTY_EXPLAIN_SUMMARY);
  const [explainRows, setExplainRows] = useState<Array<ExplainEventRow | ExplainClosingLayerRow>>([]);
  const [explainPeriodEvents, setExplainPeriodEvents] = useState<ExplainEventRow[]>([]);
  const [explainClosingLayers, setExplainClosingLayers] = useState<ExplainClosingLayerRow[]>([]);
  const [explainFormulaLines, setExplainFormulaLines] = useState<string[]>([]);
  const [explainNotes, setExplainNotes] = useState<string[]>([]);
  const [godownDrillOpen, setGodownDrillOpen] = useState(false);
  const [godownDrillLoading, setGodownDrillLoading] = useState(false);
  const [godownDrillContext, setGodownDrillContext] = useState<GodownDrillContext | null>(null);
  const [godownDrillRows, setGodownDrillRows] = useState<ValuationAdjItem[]>([]);
  const [godownDrillSearch, setGodownDrillSearch] = useState("");
  const [unallocatedModalOpen, setUnallocatedModalOpen] = useState(false);
  const [unallocatedModalLoading, setUnallocatedModalLoading] = useState(false);
  const [unallocatedMeta, setUnallocatedMeta] = useState<UnallocatedValueOnlyResponse["meta"] | null>(null);
  const [unallocatedSummary, setUnallocatedSummary] = useState<UnallocatedValueOnlyResponse["summary"]>({
    rows: 0,
    total_value_only: 0,
    total_allocated: 0,
    total_unallocated: 0
  });
  const [unallocatedRows, setUnallocatedRows] = useState<UnallocatedValueOnlyRow[]>([]);
  const [totals, setTotals] = useState<ValuationAdjResponse["totals"]>({
    opening_qty: 0,
    opening_rate: 0,
    opening_value: 0,
    inward_qty: 0,
    inward_rate: 0,
    inward_value: 0,
    adjusted_inward_rate: 0,
    adjusted_inward_value: 0,
    unallocated_value_only_inward: 0,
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
    },
    adjusted_methods: {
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
    item_search: readParam(searchParams, "item_search", "")
  });

  const exportColumns: ExportColumn<ValuationAdjItem>[] = useMemo(() => {
    const base: ExportColumn<ValuationAdjItem>[] = [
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
    base.push({ header: "Adjusted Inward Rate", value: (row) => row.adjusted_inward_rate });
    base.push({ header: "Adjusted Inward Value", value: (row) => row.adjusted_inward_value });
    base.push({ header: "Unallocated Value-only Inward", value: (row) => row.unallocated_value_only_inward });
    for (const method of METHODS) {
      base.push({
        header: `${method.label} Closing Adj Rate`,
        value: (row) => row.adjusted_methods[method.key]?.closing?.rate ?? 0
      });
      base.push({
        header: `${method.label} Closing Adj Value`,
        value: (row) => row.adjusted_methods[method.key]?.closing?.value ?? 0
      });
    }
    return base;
  }, []);

  const exportBase = useMemo(() => `stock_valuation_adjusted_godown_${new Date().toISOString().slice(0, 10)}`, []);

  async function load(nextPage = page, nextPageSize = pageSize) {
    if (!selectedCompanyId) {
      setItems([]);
      setTotalRows(0);
      return;
    }
    setLoading(true);
    try {
      const response = await api.get<ValuationAdjResponse>("/reports/stock-valuation-adjusted-godown", {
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
      setNote(response.data.meta?.opening_note || "");
    } finally {
      setLoading(false);
    }
  }

  async function fetchAllRowsForExport(): Promise<ValuationAdjItem[]> {
    if (!selectedCompanyId) return [];
    const chunk = 2000;
    let nextPage = 1;
    const allRows: ValuationAdjItem[] = [];
    while (true) {
      const response = await api.get<ValuationAdjResponse>("/reports/stock-valuation-adjusted-godown", {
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

  async function runAutoTag() {
    if (!selectedCompanyId) return;
    setLoading(true);
    try {
      await api.post("/reports/stock-valuation-adjusted/auto-tag", null, {
        params: {
          company_id: selectedCompanyId,
          date_from: filters.date_from,
          date_to: filters.date_to,
          godown: filters.godown || undefined,
          item_search: filters.item_search || undefined
        }
      });
      await load(page, pageSize);
    } finally {
      setLoading(false);
    }
  }

  async function runRebuildTagLinks() {
    if (!selectedCompanyId) return;
    setLoading(true);
    try {
      await api.post("/reports/stock-valuation-adjusted/rebuild-tag-links", null, {
        params: {
          company_id: selectedCompanyId,
          date_from: filters.date_from,
          date_to: filters.date_to
        }
      });
      await load(page, pageSize);
    } finally {
      setLoading(false);
    }
  }

  async function openExplain(
    row: ValuationAdjItem,
    method: MethodKey,
    adjustedMode: boolean,
    metric: MetricKey
  ) {
    if (!selectedCompanyId) return;
    setExplainOpen(true);
    setExplainLoading(true);
    try {
      const response = await api.get<ExplainResponse>("/reports/stock-valuation-adjusted/explain", {
        params: {
          company_id: selectedCompanyId,
          item_name: row.item_name,
          date_from: filters.date_from,
          date_to: filters.date_to,
          method,
          section: "closing",
          metric,
          godown: row.godown !== "All Godowns" ? row.godown : undefined,
          adjusted: adjustedMode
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

  async function openUnallocatedValueOnly(row: ValuationAdjItem) {
    if (!selectedCompanyId) return;
    if ((row.unallocated_value_only_inward || 0) <= 0) return;
    setUnallocatedModalOpen(true);
    setUnallocatedModalLoading(true);
    try {
      const response = await api.get<UnallocatedValueOnlyResponse>("/reports/stock-valuation-adjusted/unallocated-value-only", {
        params: {
          company_id: selectedCompanyId,
          item_name: row.item_name,
          date_from: filters.date_from,
          date_to: filters.date_to,
          godown: row.godown !== "All Godowns" ? row.godown : undefined
        }
      });
      setUnallocatedMeta(response.data.meta || null);
      setUnallocatedSummary(
        response.data.summary || {
          rows: 0,
          total_value_only: 0,
          total_allocated: 0,
          total_unallocated: 0
        }
      );
      setUnallocatedRows(response.data.rows || []);
    } finally {
      setUnallocatedModalLoading(false);
    }
  }

  async function openGodownDrill(
    row: ValuationAdjItem,
    method: MethodKey,
    adjustedMode: boolean,
    metric: MetricKey
  ) {
    if (!selectedCompanyId) return;
    setGodownDrillOpen(true);
    setGodownDrillLoading(true);
    setGodownDrillSearch("");
    setGodownDrillContext({
      godown: row.godown,
      unit: row.unit || null,
      method,
      adjustedMode,
      metric,
    });
    try {
      const chunk = 2000;
      let nextPage = 1;
      const allRows: ValuationAdjItem[] = [];
      while (true) {
        const response = await api.get<ValuationAdjResponse>("/reports/stock-valuation-adjusted", {
          params: {
            company_id: selectedCompanyId,
            date_from: filters.date_from,
            date_to: filters.date_to,
            godown: row.godown || undefined,
            item_search: filters.item_search || undefined,
            page: nextPage,
            page_size: chunk,
          }
        });
        const batch = response.data.items || [];
        const unitMatched = (row.unit || "").trim()
          ? batch.filter((entry) => (entry.unit || "").trim().toLowerCase() === (row.unit || "").trim().toLowerCase())
          : batch;
        allRows.push(...unitMatched);
        if (batch.length === 0 || allRows.length >= (response.data.total || 0) || nextPage > 10000) break;
        nextPage += 1;
      }
      setGodownDrillRows(allRows);
    } finally {
      setGodownDrillLoading(false);
    }
  }

  async function openItemExplainFromGodownDrill(itemRow: ValuationAdjItem) {
    if (!godownDrillContext) return;
    setGodownDrillOpen(false);
    await openExplain(
      itemRow,
      godownDrillContext.method,
      godownDrillContext.adjustedMode,
      godownDrillContext.metric
    );
  }

  const visibleGodownDrillRows = useMemo(() => {
    if (!godownDrillContext) return [];
    const search = godownDrillSearch.trim().toLowerCase();
    const filtered = search
      ? godownDrillRows.filter((row) =>
          `${row.item_name} ${row.godown} ${row.unit || ""}`.toLowerCase().includes(search)
        )
      : godownDrillRows;
    return [...filtered].sort((a, b) => {
      const av = godownDrillContext.adjustedMode
        ? (a.adjusted_methods?.[godownDrillContext.method]?.closing?.value ?? 0)
        : (a.methods?.[godownDrillContext.method]?.closing?.value ?? 0);
      const bv = godownDrillContext.adjustedMode
        ? (b.adjusted_methods?.[godownDrillContext.method]?.closing?.value ?? 0)
        : (b.methods?.[godownDrillContext.method]?.closing?.value ?? 0);
      return Math.abs(bv) - Math.abs(av);
    });
  }, [godownDrillContext, godownDrillRows, godownDrillSearch]);

  function runReport() {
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
    if (!hasRun) return;
    void load();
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

  return (
    <div className="h-full min-h-0 max-w-[2300px] flex flex-col gap-4 overflow-hidden">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">Stock Valuation Adj. - Godown</h1>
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
              className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition"
            >
              Run
            </button>
            <button
              onClick={() => setTaggingOpen(true)}
              className="h-9 px-3 rounded-lg border border-primary-200 text-primary-700 bg-primary-50 text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Link2 size={14} />
              Tagging
            </button>
            <button
              onClick={() => void runRebuildTagLinks()}
              className="h-9 px-3 rounded-lg border border-amber-200 text-amber-700 bg-amber-50 text-xs font-medium inline-flex items-center gap-1.5"
              disabled={loading || !selectedCompanyId}
            >
              <RefreshCcw size={14} />
              Rebuild Links
            </button>
            <ExportButtons
              onExportCsv={async () => exportCsv(exportBase, exportColumns, await fetchAllRowsForExport())}
              onExportExcel={async () => exportExcel(exportBase, exportColumns, await fetchAllRowsForExport())}
              disabled={loading || items.length === 0}
            />
          </div>
          {note ? <div className="mt-2 text-[11px] text-slate-500">{note}</div> : null}
        </div>

        <div className="overflow-x-auto">
          <div className="inline-grid grid-flow-col auto-cols-[170px] gap-2 min-w-full">
            <Metric label="Opening" qty={formatNumber(totals.opening_qty)} value={formatCurrency(totals.opening_value)} />
            <Metric label="Inward" qty={formatNumber(totals.inward_qty)} value={formatCurrency(totals.inward_value)} />
            <Metric label="Outward" qty={formatNumber(totals.outward_qty)} value={formatCurrency(totals.outward_value)} />
            <Metric label="Adj. Inward" qty={formatNumber(totals.inward_qty)} value={formatCurrency(totals.adjusted_inward_value)} />
            <Metric label="Unallocated V/O" qty="-" value={formatCurrency(totals.unallocated_value_only_inward)} />
            <Metric
              label="Closing (Base FIFO Perp.)"
              qty={formatNumber(totals.closing_qty)}
              value={formatCurrency(totals.methods?.fifo_perpetual?.closing?.value ?? 0)}
            />
            <Metric
              label="Closing (Adj FIFO Perp.)"
              qty={formatNumber(totals.closing_qty)}
              value={formatCurrency(totals.adjusted_methods?.fifo_perpetual?.closing?.value ?? 0)}
            />
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden flex-1 min-h-0">
        <div className="h-[460px] overflow-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider sticky top-0 z-30">
              <tr>
                <th className="sticky left-0 top-0 z-40 bg-slate-50 px-3 py-2.5 text-left font-semibold shadow-[1px_0_0_0_rgb(226_232_240)]">Item</th>
                <th className="sticky top-0 bg-slate-50 px-3 py-2.5 text-left font-semibold">Godown</th>
                <th className="sticky top-0 bg-slate-50 px-3 py-2.5 text-left font-semibold">Unit</th>
                <th className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Opening Qty</th>
                <th className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Opening Rate</th>
                <th className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Opening Value</th>
                <th className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Inward Qty</th>
                <th className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Inward Rate</th>
                <th className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Inward Value</th>
                <th className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Outward Qty</th>
                <th className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Outward Rate</th>
                <th className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Outward Value</th>
                <th className="sticky top-0 bg-slate-50 px-3 py-2.5 text-right font-semibold">Closing Qty</th>
                {METHODS.map((method) => (
                  <Fragment key={`${method.key}_base_hdr`}>
                    <th className="sticky top-0 bg-slate-50 px-2 py-2 text-right font-semibold border-l border-slate-200 whitespace-normal leading-tight min-w-[108px]">
                      {method.label} Closing Rate
                    </th>
                    <th className="sticky top-0 bg-slate-50 px-2 py-2 text-right font-semibold border-l border-slate-200 whitespace-normal leading-tight min-w-[108px]">
                      {method.label} Closing Value
                    </th>
                  </Fragment>
                ))}
                <th className="sticky top-0 bg-slate-50 px-2 py-2 text-right font-semibold border-l border-slate-200 whitespace-normal leading-tight min-w-[100px]">Adj. Inward Rate</th>
                <th className="sticky top-0 bg-slate-50 px-2 py-2 text-right font-semibold whitespace-normal leading-tight min-w-[100px]">Adj. Inward Value</th>
                <th className="sticky top-0 bg-slate-50 px-2 py-2 text-right font-semibold whitespace-normal leading-tight min-w-[100px]">Unallocated V/O</th>
                {METHODS.map((method) => (
                  <Fragment key={`${method.key}_adj_hdr`}>
                    <th className="sticky top-0 bg-slate-50 px-2 py-2 text-right font-semibold border-l border-slate-200 whitespace-normal leading-tight min-w-[112px]">
                      {method.label} Closing Adj Rate
                    </th>
                    <th className="sticky top-0 bg-slate-50 px-2 py-2 text-right font-semibold border-l border-slate-200 whitespace-normal leading-tight min-w-[112px]">
                      {method.label} Closing Adj Value
                    </th>
                  </Fragment>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={40} className="px-3 py-6 text-center text-slate-400">Loading...</td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={40} className="px-3 py-6 text-center text-slate-400">
                    {hasRun ? "No rows returned for the selected filters." : "No rows. Run the report."}
                  </td>
                </tr>
              ) : (
                items.map((row, idx) => (
                  <tr key={`${row.godown}_${row.unit || "na"}_${idx}`} className="group hover:bg-slate-50">
                    <td className="sticky left-0 z-10 bg-white px-3 py-2.5 font-medium text-slate-900 shadow-[1px_0_0_0_rgb(241_245_249)] group-hover:bg-slate-50">
                      {row.item_name}
                    </td>
                    <td className="px-3 py-2.5">
                      {row.godown}
                    </td>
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
                    {METHODS.map((method) => (
                      <Fragment key={`${method.key}_base_cells`}>
                        <td className="px-3 py-2.5 text-right border-l border-slate-100">
                          <button
                            type="button"
                            className="text-primary-700 hover:underline"
                            onClick={() => void openGodownDrill(row, method.key, false, "rate")}
                          >
                            {formatCurrency(row.methods[method.key]?.closing?.rate ?? 0)}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 text-right border-l border-slate-100">
                          <button
                            type="button"
                            className="text-primary-700 hover:underline"
                            onClick={() => void openGodownDrill(row, method.key, false, "value")}
                          >
                            {formatCurrency(row.methods[method.key]?.closing?.value ?? 0)}
                          </button>
                        </td>
                      </Fragment>
                    ))}
                    <td className="px-3 py-2.5 text-right border-l border-slate-100">{formatCurrency(row.adjusted_inward_rate)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.adjusted_inward_value)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.unallocated_value_only_inward)}</td>
                    {METHODS.map((method) => (
                      <Fragment key={`${method.key}_adj_cells`}>
                        <td className="px-3 py-2.5 text-right border-l border-slate-100">
                          <button
                            type="button"
                            className="text-emerald-700 hover:underline"
                            onClick={() => void openGodownDrill(row, method.key, true, "rate")}
                          >
                            {formatCurrency(row.adjusted_methods?.[method.key]?.closing?.rate ?? 0)}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 text-right border-l border-slate-100">
                          <button
                            type="button"
                            className="text-emerald-700 hover:underline"
                            onClick={() => void openGodownDrill(row, method.key, true, "value")}
                          >
                            {formatCurrency(row.adjusted_methods?.[method.key]?.closing?.value ?? 0)}
                          </button>
                        </td>
                      </Fragment>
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

      <TaggingModal
        open={taggingOpen}
        onClose={() => setTaggingOpen(false)}
        companyId={selectedCompanyId}
        dateFrom={filters.date_from}
        dateTo={filters.date_to}
        godown={filters.godown}
        itemSearch={filters.item_search}
        onAfterChange={() => void load(page, pageSize)}
      />

      <GodownDrillModal
        open={godownDrillOpen}
        loading={godownDrillLoading}
        context={godownDrillContext}
        rows={visibleGodownDrillRows}
        search={godownDrillSearch}
        onSearchChange={setGodownDrillSearch}
        onClose={() => setGodownDrillOpen(false)}
        onOpenItemDetail={(row) => void openItemExplainFromGodownDrill(row)}
      />

      <AdjustedExplainModal
        open={explainOpen}
        loading={explainLoading}
        meta={explainMeta}
        summary={explainSummary}
        rows={explainRows}
        periodEvents={explainPeriodEvents}
        closingLayers={explainClosingLayers}
        formulaLines={explainFormulaLines}
        notes={explainNotes}
        onClose={() => setExplainOpen(false)}
        onOpenVoucher={(voucherId) => setSelectedVoucherId(voucherId)}
      />

      <UnallocatedValueOnlyModal
        open={unallocatedModalOpen}
        loading={unallocatedModalLoading}
        meta={unallocatedMeta}
        summary={unallocatedSummary}
        rows={unallocatedRows}
        onClose={() => setUnallocatedModalOpen(false)}
        onOpenVoucher={(voucherId) => setSelectedVoucherId(voucherId)}
      />

      <VoucherDetailDrawer
        voucherId={selectedVoucherId}
        open={selectedVoucherId != null}
        companyId={selectedCompanyId}
        bookId={null}
        onClose={() => setSelectedVoucherId(null)}
      />
    </div>
  );
}

function GodownDrillModal({
  open,
  loading,
  context,
  rows,
  search,
  onSearchChange,
  onClose,
  onOpenItemDetail
}: {
  open: boolean;
  loading: boolean;
  context: GodownDrillContext | null;
  rows: ValuationAdjItem[];
  search: string;
  onSearchChange: (next: string) => void;
  onClose: () => void;
  onOpenItemDetail: (row: ValuationAdjItem) => void;
}) {
  if (!open) return null;
  const methodLabel = METHODS.find((entry) => entry.key === context?.method)?.label || "-";
  const modeLabel = context?.adjustedMode ? "Adjusted" : "Base";
  const metricLabel = context?.metric === "rate" ? "Rate" : "Value";
  const activeMethod: MethodKey = context?.method || "fifo_perpetual";
  const useAdjusted = Boolean(context?.adjustedMode);
  return (
    <div className="fixed inset-0 z-[95] bg-slate-900/45 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-[min(1700px,96vw)] h-[min(90vh,900px)] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <div>
            <div className="text-sm font-semibold text-slate-900">Godown Drilldown - Stock Valuation Adj.</div>
            <div className="text-[11px] text-slate-500">
              {context ? `${context.godown} | ${context.unit || "-"} | ${methodLabel} ${modeLabel} (${metricLabel})` : "-"}
            </div>
          </div>
          <button type="button" onClick={onClose} className="h-8 px-3 rounded border border-slate-200 text-xs text-slate-600">
            Close
          </button>
        </div>
        <div className="px-4 py-2 border-b border-slate-200 flex items-center gap-3">
          <input
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search item"
            className="h-8 px-3 rounded border border-slate-200 text-xs w-[260px]"
          />
          <div className="text-xs text-slate-500">{formatNumber(rows.length)} item(s)</div>
        </div>
        <div className="flex-1 min-h-0 overflow-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider sticky top-0">
              <tr>
                <th className="px-3 py-2 text-left">Item</th>
                <th className="px-3 py-2 text-left">Godown</th>
                <th className="px-3 py-2 text-left">Unit</th>
                <th className="px-3 py-2 text-right">Opening Qty</th>
                <th className="px-3 py-2 text-right">Inward Qty</th>
                <th className="px-3 py-2 text-right">Outward Qty</th>
                <th className="px-3 py-2 text-right">Closing Qty</th>
                <th className="px-3 py-2 text-right">{methodLabel} {modeLabel} Rate</th>
                <th className="px-3 py-2 text-right">{methodLabel} {modeLabel} Value</th>
                <th className="px-3 py-2 text-left">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-slate-400">Loading drilldown...</td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-slate-400">No item rows found for this godown.</td>
                </tr>
              ) : (
                rows.map((row, idx) => {
                  const methodData = useAdjusted
                    ? row.adjusted_methods?.[activeMethod]?.closing
                    : row.methods?.[activeMethod]?.closing;
                  return (
                    <tr key={`${row.item_name}_${row.godown}_${idx}`} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5">{row.item_name}</td>
                      <td className="px-3 py-2.5">{row.godown}</td>
                      <td className="px-3 py-2.5">{row.unit || "-"}</td>
                      <td className="px-3 py-2.5 text-right">{formatNumber(row.opening_qty)}</td>
                      <td className="px-3 py-2.5 text-right">{formatNumber(row.inward_qty)}</td>
                      <td className="px-3 py-2.5 text-right">{formatNumber(row.outward_qty)}</td>
                      <td className="px-3 py-2.5 text-right">{formatNumber(row.closing_qty)}</td>
                      <td className="px-3 py-2.5 text-right">{formatCurrency(methodData?.rate ?? 0)}</td>
                      <td className="px-3 py-2.5 text-right">{formatCurrency(methodData?.value ?? 0)}</td>
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          className="h-7 px-2 rounded border border-primary-200 bg-primary-50 text-primary-700 text-[11px]"
                          onClick={() => onOpenItemDetail(row)}
                        >
                          Open Detail
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function UnallocatedValueOnlyModal({
  open,
  loading,
  meta,
  summary,
  rows,
  onClose,
  onOpenVoucher
}: {
  open: boolean;
  loading: boolean;
  meta: UnallocatedValueOnlyResponse["meta"] | null;
  summary: UnallocatedValueOnlyResponse["summary"];
  rows: UnallocatedValueOnlyRow[];
  onClose: () => void;
  onOpenVoucher: (voucherId: number) => void;
}) {
  if (!open) return null;
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[150] bg-slate-900/45 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-[min(1500px,95vw)] h-[min(88vh,860px)] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <div>
            <div className="text-sm font-semibold text-slate-900">Unallocated Value-only Vouchers</div>
            <div className="text-[11px] text-slate-500">
              {meta ? `${meta.item_name} | ${meta.godown}` : "-"}
            </div>
          </div>
          <button type="button" onClick={onClose} className="h-8 px-3 rounded border border-slate-200 text-xs text-slate-600">
            Close
          </button>
        </div>

        <div className="px-4 py-2 border-b border-slate-200 text-[11px] text-slate-600 flex flex-wrap gap-3">
          <span>Rows: {formatNumber(summary.rows)}</span>
          <span>Total V/O: {formatCurrency(summary.total_value_only)}</span>
          <span>Allocated: {formatCurrency(summary.total_allocated)}</span>
          <span>Unallocated: {formatCurrency(summary.total_unallocated)}</span>
          <span>{meta ? `${formatDate(meta.date_from)} to ${formatDate(meta.date_to)}` : "-"}</span>
        </div>

        <div className="flex-1 min-h-0 overflow-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider sticky top-0">
              <tr>
                <th className="px-3 py-2 text-left">Date</th>
                <th className="px-3 py-2 text-left">Voucher</th>
                <th className="px-3 py-2 text-left">Type</th>
                <th className="px-3 py-2 text-left">Party</th>
                <th className="px-3 py-2 text-left">Narration</th>
                <th className="px-3 py-2 text-left">Godown</th>
                <th className="px-3 py-2 text-right">Value-only Amount</th>
                <th className="px-3 py-2 text-right">Allocated</th>
                <th className="px-3 py-2 text-right">Unallocated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-slate-400">Loading details...</td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-slate-400">No unallocated value-only vouchers found.</td>
                </tr>
              ) : (
                rows.map((row, idx) => (
                  <tr key={`${row.signature_hash}_${idx}`} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5">{formatDate(row.voucher_date)}</td>
                    <td className="px-3 py-2.5">
                      {row.voucher_id ? (
                        <button
                          type="button"
                          className="text-primary-700 hover:underline"
                          onClick={() => onOpenVoucher(row.voucher_id)}
                        >
                          {row.voucher_number || "-"}
                        </button>
                      ) : (
                        row.voucher_number || "-"
                      )}
                    </td>
                    <td className="px-3 py-2.5">{row.voucher_type || "-"}</td>
                    <td className="px-3 py-2.5">{row.party_name || "-"}</td>
                    <td className="px-3 py-2.5">{row.narration || "-"}</td>
                    <td className="px-3 py-2.5">{row.godown || "-"}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.value_only_amount)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.allocated_amount)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.unallocated_amount)}</td>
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

function TaggingModal({
  open,
  onClose,
  companyId,
  dateFrom,
  dateTo,
  godown,
  itemSearch,
  onAfterChange
}: {
  open: boolean;
  onClose: () => void;
  companyId: number | null;
  dateFrom: string;
  dateTo: string;
  godown: string;
  itemSearch: string;
  onAfterChange: () => void;
}) {
  const { user } = useAuth();
  const actorUserName = (user?.username || "").trim() || undefined;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [activeTab, setActiveTab] = useState<"manual" | "auto" | "tags">("manual");
  const [tagSummaryFilter, setTagSummaryFilter] = useState<"all" | "manual">("all");
  const [data, setData] = useState<CandidateResponse | null>(null);
  const [selectedSourceVoucherId, setSelectedSourceVoucherId] = useState<number | null>(null);
  const [selectedTargetVoucherId, setSelectedTargetVoucherId] = useState<number | null>(null);
  const [allocationValue, setAllocationValue] = useState("");
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [sourceSearch, setSourceSearch] = useState("");
  const [targetSearch, setTargetSearch] = useState("");
  const [sourceSortKey, setSourceSortKey] = useState<"voucher_date" | "voucher_number" | "godown" | "amount" | "allocated_value" | "unallocated_value" | "narration">("voucher_date");
  const [sourceSortDirection, setSourceSortDirection] = useState<SortDirection>("desc");
  const [targetSortKey, setTargetSortKey] = useState<"voucher_date" | "voucher_number" | "godown" | "qty" | "amount" | "allocated_value" | "adjusted_purchase_value" | "narration">("voucher_date");
  const [targetSortDirection, setTargetSortDirection] = useState<SortDirection>("desc");
  const [sourcePage, setSourcePage] = useState(1);
  const [targetPage, setTargetPage] = useState(1);
  const TABLE_PAGE_SIZE = 200;
  const importInputRef = useRef<HTMLInputElement | null>(null);

  async function loadData() {
    if (!open || !companyId) return;
    setLoading(true);
    setError("");
    try {
      const response = await api.get<CandidateResponse>("/reports/stock-valuation-adjusted/candidates", {
        params: {
          company_id: companyId,
          date_from: dateFrom,
          date_to: dateTo,
          godown: godown || undefined,
          item_search: itemSearch || undefined
        }
      });
      setData(response.data);
      setSourcePage(1);
      setTargetPage(1);
      setSelectedSourceVoucherId(null);
      setSelectedTargetVoucherId(null);
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || "Failed to load tagging data.");
    } finally {
      setLoading(false);
    }
  }

  const sourceRows = useMemo(() => {
    const grouped = new Map<number, ManualVoucherRow & { _items: Set<string>; _godowns: Set<string>; _narrations: Set<string> }>();
    (data?.value_without_qty_rows || [])
      .filter((row) => (row.allocated_value || 0) <= 0)
      .forEach((row) => {
        const existing = grouped.get(row.voucher_id);
        const valueAbs = Math.abs(row.amount || 0);
        const narration = String(row.narration || "").trim();
        if (!existing) {
          const itemSet = new Set<string>();
          if (row.item_name) itemSet.add(row.item_name);
          const godownSet = new Set<string>();
          if (row.godown) godownSet.add(row.godown);
          const narrationSet = new Set<string>();
          if (narration) narrationSet.add(narration);
          grouped.set(row.voucher_id, {
            voucher_id: row.voucher_id,
            voucher_date: row.voucher_date || "",
            voucher_label: row.voucher_number || row.voucher_type || `Voucher ${row.voucher_id}`,
            narration,
            godown_label: row.godown || "-",
            qty: Math.abs(row.qty || 0),
            value: valueAbs,
            allocated_value: row.allocated_value || 0,
            unallocated_value: row.unallocated_value || valueAbs,
            adjusted_value: valueAbs + (row.allocated_value || 0),
            search_blob: "",
            _items: itemSet,
            _godowns: godownSet,
            _narrations: narrationSet
          });
          return;
        }
        existing.qty += Math.abs(row.qty || 0);
        existing.value += valueAbs;
        existing.allocated_value += row.allocated_value || 0;
        existing.unallocated_value += row.unallocated_value || valueAbs;
        existing.adjusted_value += valueAbs + (row.allocated_value || 0);
        if (row.item_name) existing._items.add(row.item_name);
        if (row.godown) existing._godowns.add(row.godown);
        if (narration) existing._narrations.add(narration);
      });
    const rows = [...grouped.values()].map((row) => {
      const narrations = [...row._narrations];
      const narration = narrations.slice(0, 3).join(" | ");
      const itemSearchBlob = [...row._items].join(" ");
      const godownLabel = row._godowns.size > 1 ? "Multiple" : ([...row._godowns][0] || row.godown_label || "-");
      return {
        voucher_id: row.voucher_id,
        voucher_date: row.voucher_date,
        voucher_label: row.voucher_label,
        narration,
        godown_label: godownLabel,
        qty: row.qty,
        value: row.value,
        allocated_value: row.allocated_value,
        unallocated_value: row.unallocated_value,
        adjusted_value: row.adjusted_value,
        search_blob: `${row.voucher_label} ${row.voucher_date} ${godownLabel} ${narration} ${itemSearchBlob}`.toLowerCase()
      } satisfies ManualVoucherRow;
    });
    const q = sourceSearch.trim().toLowerCase();
    const filtered = q ? rows.filter((row) => row.search_blob.includes(q)) : rows;
    filtered.sort((a, b) => {
      const direction = sourceSortDirection === "asc" ? 1 : -1;
      const av = (() => {
        if (sourceSortKey === "voucher_date") return a.voucher_date || "";
        if (sourceSortKey === "voucher_number") return (a.voucher_label || "").toLowerCase();
        if (sourceSortKey === "godown") return (a.godown_label || "").toLowerCase();
        if (sourceSortKey === "amount") return a.value || 0;
        if (sourceSortKey === "allocated_value") return a.allocated_value || 0;
        if (sourceSortKey === "narration") return (a.narration || "").toLowerCase();
        return a.unallocated_value || 0;
      })();
      const bv = (() => {
        if (sourceSortKey === "voucher_date") return b.voucher_date || "";
        if (sourceSortKey === "voucher_number") return (b.voucher_label || "").toLowerCase();
        if (sourceSortKey === "godown") return (b.godown_label || "").toLowerCase();
        if (sourceSortKey === "amount") return b.value || 0;
        if (sourceSortKey === "allocated_value") return b.allocated_value || 0;
        if (sourceSortKey === "narration") return (b.narration || "").toLowerCase();
        return b.unallocated_value || 0;
      })();
      if (typeof av === "number" && typeof bv === "number") {
        if (av !== bv) return direction * (av - bv);
      } else {
        const textCompare = String(av).localeCompare(String(bv));
        if (textCompare !== 0) return direction * textCompare;
      }
      return direction * (a.voucher_date || "").localeCompare(b.voucher_date || "");
    });
    return filtered;
  }, [data?.value_without_qty_rows, sourceSearch, sourceSortDirection, sourceSortKey]);

  const targetRows = useMemo(() => {
    const grouped = new Map<number, ManualVoucherRow & { _items: Set<string>; _godowns: Set<string>; _narrations: Set<string> }>();
    (data?.purchase_rows || [])
      .filter((row) => (row.allocated_value || 0) <= 0)
      .forEach((row) => {
        const existing = grouped.get(row.voucher_id);
        const valueAbs = Math.abs(row.amount || 0);
        const narration = String(row.narration || "").trim();
        if (!existing) {
          const itemSet = new Set<string>();
          if (row.item_name) itemSet.add(row.item_name);
          const godownSet = new Set<string>();
          if (row.godown) godownSet.add(row.godown);
          const narrationSet = new Set<string>();
          if (narration) narrationSet.add(narration);
          grouped.set(row.voucher_id, {
            voucher_id: row.voucher_id,
            voucher_date: row.voucher_date || "",
            voucher_label: row.voucher_number || row.voucher_type || `Voucher ${row.voucher_id}`,
            narration,
            godown_label: row.godown || "-",
            qty: Math.abs(row.qty || 0),
            value: valueAbs,
            allocated_value: row.allocated_value || 0,
            unallocated_value: row.unallocated_value || valueAbs,
            adjusted_value: row.adjusted_purchase_value || valueAbs,
            search_blob: "",
            _items: itemSet,
            _godowns: godownSet,
            _narrations: narrationSet
          });
          return;
        }
        existing.qty += Math.abs(row.qty || 0);
        existing.value += valueAbs;
        existing.allocated_value += row.allocated_value || 0;
        existing.unallocated_value += row.unallocated_value || valueAbs;
        existing.adjusted_value += row.adjusted_purchase_value || valueAbs;
        if (row.item_name) existing._items.add(row.item_name);
        if (row.godown) existing._godowns.add(row.godown);
        if (narration) existing._narrations.add(narration);
      });
    const rows = [...grouped.values()].map((row) => {
      const narrations = [...row._narrations];
      const narration = narrations.slice(0, 3).join(" | ");
      const itemSearchBlob = [...row._items].join(" ");
      const godownLabel = row._godowns.size > 1 ? "Multiple" : ([...row._godowns][0] || row.godown_label || "-");
      return {
        voucher_id: row.voucher_id,
        voucher_date: row.voucher_date,
        voucher_label: row.voucher_label,
        narration,
        godown_label: godownLabel,
        qty: row.qty,
        value: row.value,
        allocated_value: row.allocated_value,
        unallocated_value: row.unallocated_value,
        adjusted_value: row.adjusted_value,
        search_blob: `${row.voucher_label} ${row.voucher_date} ${godownLabel} ${narration} ${itemSearchBlob}`.toLowerCase()
      } satisfies ManualVoucherRow;
    });
    const q = targetSearch.trim().toLowerCase();
    const filtered = q ? rows.filter((row) => row.search_blob.includes(q)) : rows;
    filtered.sort((a, b) => {
      const direction = targetSortDirection === "asc" ? 1 : -1;
      const av = (() => {
        if (targetSortKey === "voucher_date") return a.voucher_date || "";
        if (targetSortKey === "voucher_number") return (a.voucher_label || "").toLowerCase();
        if (targetSortKey === "godown") return (a.godown_label || "").toLowerCase();
        if (targetSortKey === "qty") return a.qty || 0;
        if (targetSortKey === "amount") return a.value || 0;
        if (targetSortKey === "allocated_value") return a.allocated_value || 0;
        if (targetSortKey === "narration") return (a.narration || "").toLowerCase();
        return a.adjusted_value || 0;
      })();
      const bv = (() => {
        if (targetSortKey === "voucher_date") return b.voucher_date || "";
        if (targetSortKey === "voucher_number") return (b.voucher_label || "").toLowerCase();
        if (targetSortKey === "godown") return (b.godown_label || "").toLowerCase();
        if (targetSortKey === "qty") return b.qty || 0;
        if (targetSortKey === "amount") return b.value || 0;
        if (targetSortKey === "allocated_value") return b.allocated_value || 0;
        if (targetSortKey === "narration") return (b.narration || "").toLowerCase();
        return b.adjusted_value || 0;
      })();
      if (typeof av === "number" && typeof bv === "number") {
        if (av !== bv) return direction * (av - bv);
      } else {
        const textCompare = String(av).localeCompare(String(bv));
        if (textCompare !== 0) return direction * textCompare;
      }
      return direction * (a.voucher_date || "").localeCompare(b.voucher_date || "");
    });
    return filtered;
  }, [data?.purchase_rows, targetSearch, targetSortDirection, targetSortKey]);

  const sourceTotalPages = Math.max(1, Math.ceil(sourceRows.length / TABLE_PAGE_SIZE));
  const targetTotalPages = Math.max(1, Math.ceil(targetRows.length / TABLE_PAGE_SIZE));
  const sourceViewRows = useMemo(
    () => sourceRows.slice((sourcePage - 1) * TABLE_PAGE_SIZE, sourcePage * TABLE_PAGE_SIZE),
    [sourceRows, sourcePage]
  );
  const targetViewRows = useMemo(
    () => targetRows.slice((targetPage - 1) * TABLE_PAGE_SIZE, targetPage * TABLE_PAGE_SIZE),
    [targetRows, targetPage]
  );

  const autoTaggedRows = useMemo(() => {
    const sourceByHash = new Map<string, CandidateRow>(
      (data?.value_without_qty_rows || []).map((row): [string, CandidateRow] => [row.signature_hash, row])
    );
    const targetByHash = new Map<string, CandidateRow>(
      (data?.purchase_rows || []).map((row): [string, CandidateRow] => [row.signature_hash, row])
    );
    return (data?.allocations || [])
      .filter((row) => row.mode === "auto")
      .map((row) => ({
        allocation: row,
        source: sourceByHash.get(row.source_signature_hash),
        target: targetByHash.get(row.target_signature_hash),
        sourceSignature: row.source_signature || {},
        targetSignature: row.target_signature || {}
      }))
      .map((row) => {
        const displayDate = row.source?.voucher_date || row.sourceSignature.voucher_date || row.target?.voucher_date || row.targetSignature.voucher_date || "";
        const displayItem =
          row.source?.item_name ||
          row.target?.item_name ||
          row.sourceSignature.item_norm ||
          row.targetSignature.item_norm ||
          "-";
        const displayGodown =
          row.source?.godown ||
          row.target?.godown ||
          row.sourceSignature.godown_norm ||
          row.targetSignature.godown_norm ||
          "-";
        const valueVoucher =
          row.source?.voucher_number ||
          row.source?.voucher_type ||
          row.sourceSignature.voucher_number_norm ||
          row.sourceSignature.voucher_type_norm ||
          "-";
        const valueAmount = row.source?.amount ?? parseSignatureNumber(row.sourceSignature.amount_abs);
        const purchaseVoucher =
          row.target?.voucher_number ||
          row.target?.voucher_type ||
          row.targetSignature.voucher_number_norm ||
          row.targetSignature.voucher_type_norm ||
          "-";
        const purchaseQty = row.target?.qty ?? parseSignatureNumber(row.targetSignature.qty_abs);
        const purchaseValue = row.target?.amount ?? parseSignatureNumber(row.targetSignature.amount_abs);
        return {
          ...row,
          displayDate,
          displayItem,
          displayGodown,
          valueVoucher,
          valueAmount,
          purchaseVoucher,
          purchaseQty,
          purchaseValue
        };
      })
      .sort((a, b) => (b.displayDate || "").localeCompare(a.displayDate || ""));
  }, [data]);

  useEffect(() => {
    if (!open) return;
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, companyId, dateFrom, dateTo, godown, itemSearch]);

  useEffect(() => {
    if (sourcePage > sourceTotalPages) setSourcePage(sourceTotalPages);
  }, [sourcePage, sourceTotalPages]);

  useEffect(() => {
    if (targetPage > targetTotalPages) setTargetPage(targetTotalPages);
  }, [targetPage, targetTotalPages]);

  useEffect(() => {
    setSourcePage(1);
  }, [sourceSearch, sourceSortKey, sourceSortDirection]);

  useEffect(() => {
    setTargetPage(1);
  }, [targetSearch, targetSortKey, targetSortDirection]);

  function toggleSourceSort(
    key: "voucher_date" | "voucher_number" | "godown" | "amount" | "allocated_value" | "unallocated_value" | "narration"
  ) {
    if (sourceSortKey === key) {
      setSourceSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
      return;
    }
    setSourceSortKey(key);
    setSourceSortDirection("asc");
  }

  function toggleTargetSort(
    key: "voucher_date" | "voucher_number" | "godown" | "qty" | "amount" | "allocated_value" | "adjusted_purchase_value" | "narration"
  ) {
    if (targetSortKey === key) {
      setTargetSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
      return;
    }
    setTargetSortKey(key);
    setTargetSortDirection("asc");
  }

  function sortLabel(isActive: boolean, direction: SortDirection): string {
    if (!isActive) return "";
    return direction === "asc" ? " ^" : " v";
  }

  const taggingSummaryRows = useMemo(() => {
    const sourceByHash = new Map<string, CandidateRow>(
      (data?.value_without_qty_rows || []).map((row): [string, CandidateRow] => [row.signature_hash, row])
    );
    const targetByHash = new Map<string, CandidateRow>(
      (data?.purchase_rows || []).map((row): [string, CandidateRow] => [row.signature_hash, row])
    );
    return (data?.allocations || [])
      .map((allocation) => {
        const source = sourceByHash.get(allocation.source_signature_hash);
        const target = targetByHash.get(allocation.target_signature_hash);
        const sourceSignature = allocation.source_signature || ({} as SignaturePayload);
        const targetSignature = allocation.target_signature || ({} as SignaturePayload);
        const itemName =
          source?.item_name ||
          target?.item_name ||
          sourceSignature.item_norm ||
          targetSignature.item_norm ||
          "-";
        const valueDate = source?.voucher_date || sourceSignature.voucher_date || "";
        const valueNo =
          source?.voucher_number ||
          source?.voucher_type ||
          sourceSignature.voucher_number_norm ||
          sourceSignature.voucher_type_norm ||
          "-";
        const valueAmount = Math.abs(source?.amount ?? parseSignatureNumber(sourceSignature.amount_abs));
        const purchaseDate = target?.voucher_date || targetSignature.voucher_date || "";
        const purchaseNo =
          target?.voucher_number ||
          target?.voucher_type ||
          targetSignature.voucher_number_norm ||
          targetSignature.voucher_type_norm ||
          "-";
        const purchaseQty = Math.abs(target?.qty ?? parseSignatureNumber(targetSignature.qty_abs));
        const purchaseValue = Math.abs(target?.amount ?? parseSignatureNumber(targetSignature.amount_abs));
        const purchaseRate = purchaseQty > 0 ? purchaseValue / purchaseQty : 0;
        const adjustedValue = purchaseValue + (allocation.allocation_value || 0);
        const adjustedRate = purchaseQty > 0 ? adjustedValue / purchaseQty : 0;
        return {
          allocation,
          itemName,
          valueDate,
          valueNo,
          valueAmount,
          purchaseDate,
          purchaseNo,
          purchaseRate,
          purchaseValue,
          adjustedRate,
          adjustedValue
        };
      })
      .sort((a, b) => {
        const dateCmp = (b.valueDate || "").localeCompare(a.valueDate || "");
        if (dateCmp !== 0) return dateCmp;
        return a.itemName.localeCompare(b.itemName);
      });
  }, [data]);

  const visibleTaggingSummaryRows = useMemo(
    () => (tagSummaryFilter === "manual" ? taggingSummaryRows.filter((row) => row.allocation.mode === "manual") : taggingSummaryRows),
    [tagSummaryFilter, taggingSummaryRows]
  );

  function downloadImportTemplate() {
    const sheet1Rows = [
      {
        "Value Signature Hash": "",
        "Purchase Signature Hash": "",
        "Value No": "",
        "Value Date": "",
        Item: "",
        Godown: "",
        "Value Allocated Amt": "",
        "Purchase No": "",
        "Purchase Date": "",
        Notes: ""
      }
    ];
    const sheet2Rows = (data?.value_without_qty_rows || []).map((row) => ({
      "Value Signature Hash": row.signature_hash,
      "Value No": row.voucher_number || row.voucher_type || "",
      "Value Date": row.voucher_date || "",
      Item: row.item_name || "",
      Godown: row.godown || "",
      "Value Amount": Math.abs(row.amount || 0),
      "Allocated Value": row.allocated_value || 0,
      "Unallocated Value": row.unallocated_value || 0,
      "Value Line ID": row.line_id
    }));
    const sheet3Rows = (data?.purchase_rows || []).map((row) => {
      const purchaseQty = Math.abs(row.qty || 0);
      const purchaseValue = Math.abs(row.amount || 0);
      const purchaseRate = purchaseQty > 0 ? purchaseValue / purchaseQty : 0;
      return {
        "Purchase Signature Hash": row.signature_hash,
        "Purchase No": row.voucher_number || row.voucher_type || "",
        "Purchase Date": row.voucher_date || "",
        Item: row.item_name || "",
        Godown: row.godown || "",
        "Purchase Qty": purchaseQty,
        "Purchase Base Value": purchaseValue,
        "Purchase Rate": purchaseRate,
        "Allocated Value": row.allocated_value || 0,
        "Adjusted Purchase Value": row.adjusted_purchase_value || 0,
        "Purchase Line ID": row.line_id
      };
    });

    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet(sheet1Rows);
    const ws2 = XLSX.utils.json_to_sheet(sheet2Rows);
    const ws3 = XLSX.utils.json_to_sheet(sheet3Rows);
    XLSX.utils.book_append_sheet(wb, ws1, "Upload Template");
    XLSX.utils.book_append_sheet(wb, ws2, "Value Table");
    XLSX.utils.book_append_sheet(wb, ws3, "Purchase Table");
    XLSX.writeFile(wb, `stock_valuation_adj_tag_import_${dateFrom}_to_${dateTo}.xlsx`);
    setImportMenuOpen(false);
  }

  function openImportUpload() {
    setImportMenuOpen(false);
    importInputRef.current?.click();
  }

  async function importTagsFromFile(event: any) {
    const file = event?.target?.files?.[0] as File | undefined;
    if (event?.target) event.target.value = "";
    if (!file || !companyId) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".xlsx") && !lower.endsWith(".xls")) {
      setError("Please upload an Excel file (.xlsx or .xls).");
      return;
    }

    setImporting(true);
    setError("");
    setNotice("");
    try {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: "array" });
      const firstSheetName = wb.SheetNames.find((name) => normalizeFreeText(name) === "upload template") || wb.SheetNames[0];
      if (!firstSheetName) throw new Error("Workbook has no sheets.");
      const ws = wb.Sheets[firstSheetName];
      const rawRows = XLSX.utils.sheet_to_json(ws, { defval: "", raw: false }) as Record<string, unknown>[];
      if (!rawRows.length) throw new Error("Upload template is empty.");

      const sourceByHash = new Map<string, CandidateRow>(
        (data?.value_without_qty_rows || []).map((row): [string, CandidateRow] => [row.signature_hash, row])
      );
      const targetByHash = new Map<string, CandidateRow>(
        (data?.purchase_rows || []).map((row): [string, CandidateRow] => [row.signature_hash, row])
      );
      const sourceByVoucher = new Map<string, CandidateRow[]>();
      const targetByVoucher = new Map<string, CandidateRow[]>();
      (data?.value_without_qty_rows || []).forEach((row) => {
        const key = normalizeFreeText(row.voucher_number || row.voucher_type || "");
        if (!sourceByVoucher.has(key)) sourceByVoucher.set(key, []);
        sourceByVoucher.get(key)!.push(row);
      });
      (data?.purchase_rows || []).forEach((row) => {
        const key = normalizeFreeText(row.voucher_number || row.voucher_type || "");
        if (!targetByVoucher.has(key)) targetByVoucher.set(key, []);
        targetByVoucher.get(key)!.push(row);
      });

      const failures: string[] = [];
      let imported = 0;
      let skipped = 0;

      for (let idx = 0; idx < rawRows.length; idx += 1) {
        const raw = rawRows[idx];
        const normalized: Record<string, unknown> = {};
        Object.entries(raw).forEach(([key, value]) => {
          normalized[normalizeHeaderKey(key)] = value;
        });
        const rowNo = idx + 2;
        const sourceHash = String(normalized.valuesignaturehash || normalized.sourcesignaturehash || "").trim();
        const targetHash = String(normalized.purchasesignaturehash || normalized.targetsignaturehash || "").trim();
        const valueNo = String(normalized.valueno || normalized.valuenumber || "").trim();
        const purchaseNo = String(normalized.purchaseno || normalized.purchasenumber || "").trim();
        const valueDate = String(normalized.valuedate || "").trim();
        const purchaseDate = String(normalized.purchasedate || "").trim();
        const itemName = String(normalized.item || "").trim();
        const godownName = String(normalized.godown || "").trim();
        const allocationInput = String(normalized.valueallocatedamt || normalized.allocationvalue || "").trim();
        const allocationValueNum = allocationInput ? Number(allocationInput) : undefined;

        if (!sourceHash && !valueNo && !targetHash && !purchaseNo) {
          skipped += 1;
          continue;
        }

        const sourceCandidates =
          sourceHash && sourceByHash.get(sourceHash)
            ? [sourceByHash.get(sourceHash)!]
            : (sourceByVoucher.get(normalizeFreeText(valueNo)) || []).filter((row) => {
                if (valueDate && row.voucher_date !== valueDate) return false;
                if (itemName && normalizeFreeText(row.item_name) !== normalizeFreeText(itemName)) return false;
                if (godownName && normalizeFreeText(row.godown) !== normalizeFreeText(godownName)) return false;
                return true;
              });

        const targetCandidates =
          targetHash && targetByHash.get(targetHash)
            ? [targetByHash.get(targetHash)!]
            : (targetByVoucher.get(normalizeFreeText(purchaseNo)) || []).filter((row) => {
                if (purchaseDate && row.voucher_date !== purchaseDate) return false;
                if (itemName && normalizeFreeText(row.item_name) !== normalizeFreeText(itemName)) return false;
                if (godownName && normalizeFreeText(row.godown) !== normalizeFreeText(godownName)) return false;
                return true;
              });

        if (sourceCandidates.length !== 1) {
          failures.push(`Row ${rowNo}: value row not uniquely matched.`);
          continue;
        }
        if (targetCandidates.length !== 1) {
          failures.push(`Row ${rowNo}: purchase row not uniquely matched.`);
          continue;
        }
        if (allocationValueNum !== undefined && (!Number.isFinite(allocationValueNum) || allocationValueNum <= 0)) {
          failures.push(`Row ${rowNo}: invalid allocation amount.`);
          continue;
        }

        try {
          await api.post("/reports/stock-valuation-adjusted/tags", {
            company_id: companyId,
            source_line_id: sourceCandidates[0].line_id,
            target_line_id: targetCandidates[0].line_id,
            allocation_value: allocationValueNum,
            date_from: dateFrom,
            date_to: dateTo,
            user_name: actorUserName
          });
          imported += 1;
        } catch (err: any) {
          failures.push(`Row ${rowNo}: ${String(err?.response?.data?.detail || err?.message || "save failed")}`);
        }
      }

      await loadData();
      onAfterChange();
      setNotice(`Import completed: tagged ${imported} row(s), skipped ${skipped} empty row(s), failed ${failures.length} row(s).`);
      if (failures.length) {
        setError(`Import failures: ${failures.slice(0, 8).join(" | ")}${failures.length > 8 ? ` | +${failures.length - 8} more` : ""}`);
      }
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to import tags from workbook."));
    } finally {
      setImporting(false);
    }
  }

  async function saveTag() {
    if (!companyId || !selectedSourceVoucherId || !selectedTargetVoucherId) return;
    setLoading(true);
    setError("");
    setNotice("");
    try {
      await api.post("/reports/stock-valuation-adjusted/tags", {
        company_id: companyId,
        source_voucher_id: selectedSourceVoucherId,
        target_voucher_id: selectedTargetVoucherId,
        allocation_value: allocationValue.trim() ? Number(allocationValue) : undefined,
        date_from: dateFrom,
        date_to: dateTo,
        user_name: actorUserName
      });
      setAllocationValue("");
      await loadData();
      onAfterChange();
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || "Failed to save tag.");
    } finally {
      setLoading(false);
    }
  }

  async function deleteTag(id: number) {
    if (!companyId) return;
    setLoading(true);
    setError("");
    setNotice("");
    try {
      await api.delete(`/reports/stock-valuation-adjusted/tags/${id}`, {
        params: {
          company_id: companyId,
          user_name: actorUserName
        }
      });
      await loadData();
      onAfterChange();
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || "Failed to remove tag.");
    } finally {
      setLoading(false);
    }
  }

  async function runAutoTagInsideWindow() {
    if (!companyId) return;
    setLoading(true);
    setError("");
    setNotice("");
    try {
      await api.post("/reports/stock-valuation-adjusted/auto-tag", null, {
        params: {
          company_id: companyId,
          date_from: dateFrom,
          date_to: dateTo,
          godown: godown || undefined,
          item_search: itemSearch || undefined
        }
      });
      await loadData();
      onAfterChange();
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || "Auto tag failed.");
    } finally {
      setLoading(false);
    }
  }

  async function rebuildLinksInsideWindow() {
    if (!companyId) return;
    setLoading(true);
    setError("");
    setNotice("");
    try {
      await api.post("/reports/stock-valuation-adjusted/rebuild-tag-links", null, {
        params: {
          company_id: companyId,
          date_from: dateFrom,
          date_to: dateTo,
          user_name: actorUserName
        }
      });
      await loadData();
      onAfterChange();
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || "Rebuild links failed.");
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/45 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-[min(1800px,95vw)] h-[min(92vh,980px)] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <div>
            <div className="text-sm font-semibold text-slate-900">Tagging Window - Stock Valuation Adj.</div>
            <div className="text-[11px] text-slate-500">Auto-tagged and manual-tagged rows for value-only inward adjustments.</div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab("manual")}
              className={`h-8 px-3 rounded border text-xs font-medium ${activeTab === "manual" ? "border-primary-200 bg-primary-50 text-primary-700" : "border-slate-200 bg-white text-slate-600"}`}
            >
              Manual Tagged
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("auto")}
              className={`h-8 px-3 rounded border text-xs font-medium ${activeTab === "auto" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-white text-slate-600"}`}
            >
              Auto Tagged
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("tags")}
              className={`h-8 px-3 rounded border text-xs font-medium ${activeTab === "tags" ? "border-indigo-200 bg-indigo-50 text-indigo-700" : "border-slate-200 bg-white text-slate-600"}`}
            >
              Tagged Summary
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs"
            >
              Close
            </button>
          </div>
        </div>

        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-end gap-2">
          <button
            type="button"
            onClick={() => void runAutoTagInsideWindow()}
            disabled={loading || !companyId}
            className="h-8 px-3 rounded border border-emerald-200 text-emerald-700 bg-emerald-50 text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40"
          >
            <Wand2 size={13} />
            Auto Tag
          </button>
          <button
            type="button"
            onClick={() => void rebuildLinksInsideWindow()}
            disabled={loading || !companyId}
            className="h-8 px-3 rounded border border-amber-200 text-amber-700 bg-amber-50 text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40"
            title="Rebuild Links re-matches saved tags against current data after re-sync. Use this when tags show missing/unresolved status."
          >
            <RefreshCcw size={13} />
            Rebuild Links
          </button>
          <div>
            <label className="block text-[10px] text-slate-500 mb-1">Allocation Value</label>
            <input
              value={allocationValue}
              onChange={(event) => setAllocationValue(event.target.value)}
              placeholder="Leave blank for max possible"
              className="h-8 px-2 rounded border border-slate-200 text-xs min-w-[210px]"
            />
          </div>
          <button
            type="button"
            onClick={() => void saveTag()}
            disabled={loading || !selectedSourceVoucherId || !selectedTargetVoucherId}
            className="h-8 px-3 rounded border border-primary-200 text-primary-700 bg-primary-50 text-xs font-medium disabled:opacity-40"
          >
            Tag
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="h-8 px-3 rounded border border-slate-200 text-slate-700 bg-white text-xs inline-flex items-center gap-1.5"
          >
            <RefreshCcw size={13} />
            Refresh
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setImportMenuOpen((prev) => !prev)}
              disabled={loading || importing || !companyId}
              className="h-8 px-3 rounded border border-slate-200 text-slate-700 bg-white text-xs inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              Import
            </button>
            {importMenuOpen ? (
              <div className="absolute right-0 mt-1 w-52 rounded-md border border-slate-200 bg-white shadow-lg z-20 overflow-hidden">
                <button
                  type="button"
                  onClick={downloadImportTemplate}
                  className="w-full text-left px-3 py-2 text-xs hover:bg-slate-50"
                >
                  Download Template
                </button>
                <button
                  type="button"
                  onClick={openImportUpload}
                  className="w-full text-left px-3 py-2 text-xs hover:bg-slate-50 border-t border-slate-100"
                >
                  Upload Filled Template
                </button>
              </div>
            ) : null}
            <input
              ref={importInputRef}
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={(event) => void importTagsFromFile(event)}
            />
          </div>
        </div>

        <div className="px-4 py-2 text-[11px] text-slate-600 border-b border-slate-200">
          {loading ? (
            "Loading..."
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <span title="Rows where quantity is zero but value exists. These are value-only entries eligible for adjustment tagging.">
                Value-only rows: {formatNumber(data?.counts?.value_without_qty_rows || 0)}
              </span>
              <span title="Purchase inward rows available as target rows for tagging value-only entries.">
                Purchases: {formatNumber(data?.counts?.purchase_rows || 0)}
              </span>
              <span title="Value-only rows in this scope that are tagged with at least one allocation.">
                Tagged rows: {formatNumber(data?.counts?.value_rows_with_allocation || 0)}
              </span>
              <span title="Value-only rows in this scope with no allocation yet.">
                Untagged rows: {formatNumber(data?.counts?.value_rows_without_allocation ?? Math.max(0, (data?.counts?.value_without_qty_rows || 0) - (data?.counts?.value_rows_with_allocation || 0)))}
              </span>
              <span title="Total active allocation records in this scope (one value row can have multiple allocations).">
                Active tags: {formatNumber(data?.counts?.active_allocations || 0)}
              </span>
              <span title="Tags that currently could not be matched after refresh/re-sync and need rebuild or manual review.">
                Unresolved: {formatNumber(data?.counts?.tags_unresolved || 0)}
              </span>
              {activeTab === "tags" ? (
                <div className="inline-flex items-center gap-1 border border-slate-200 rounded-md p-0.5">
                  <button
                    type="button"
                    onClick={() => setTagSummaryFilter("all")}
                    className={`h-6 px-2 rounded text-[11px] ${tagSummaryFilter === "all" ? "bg-primary-50 text-primary-700 border border-primary-200" : "text-slate-600"}`}
                    title="Show auto + manual tagged rows"
                  >
                    All Tagged
                  </button>
                  <button
                    type="button"
                    onClick={() => setTagSummaryFilter("manual")}
                    className={`h-6 px-2 rounded text-[11px] ${tagSummaryFilter === "manual" ? "bg-primary-50 text-primary-700 border border-primary-200" : "text-slate-600"}`}
                    title="Show only manual tagged rows"
                  >
                    Manual Tagged
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </div>
        {error ? <div className="px-4 py-2 text-[11px] text-rose-700 bg-rose-50 border-b border-rose-100">{error}</div> : null}
        {notice ? <div className="px-4 py-2 text-[11px] text-emerald-700 bg-emerald-50 border-b border-emerald-100">{notice}</div> : null}

        {activeTab === "manual" ? (
          <div className="flex-1 min-h-0 w-full flex flex-col lg:flex-row items-stretch">
            <div className="min-h-0 w-full lg:w-1/2 lg:border-r border-slate-200 border-b lg:border-b-0 flex flex-col">
              <div className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                <span>Table 1 - Value Without Qty</span>
                <div className="flex items-center gap-2">
                  <input
                    value={sourceSearch}
                    onChange={(event) => setSourceSearch(event.target.value)}
                    placeholder="Search"
                    className="h-7 px-2 rounded border border-slate-200 text-[11px]"
                  />
                </div>
              </div>
              <div className="flex-1 min-h-0 overflow-auto">
                <table className="w-full text-xs whitespace-nowrap">
                  <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider sticky top-0 z-10">
                    <tr>
                      <th className="px-2 py-2 text-left">Pick</th>
                      <th className="px-2 py-2 text-left">
                        <button type="button" onClick={() => toggleSourceSort("voucher_date")} className="font-semibold">
                          Date{sortLabel(sourceSortKey === "voucher_date", sourceSortDirection)}
                        </button>
                      </th>
                      <th className="px-2 py-2 text-left">
                        <button type="button" onClick={() => toggleSourceSort("voucher_number")} className="font-semibold">
                          Voucher{sortLabel(sourceSortKey === "voucher_number", sourceSortDirection)}
                        </button>
                      </th>
                      <th className="px-2 py-2 text-left">
                        <button type="button" onClick={() => toggleSourceSort("godown")} className="font-semibold">
                          Godown{sortLabel(sourceSortKey === "godown", sourceSortDirection)}
                        </button>
                      </th>
                      <th className="px-2 py-2 text-right">
                        <button type="button" onClick={() => toggleSourceSort("amount")} className="font-semibold">
                          Value{sortLabel(sourceSortKey === "amount", sourceSortDirection)}
                        </button>
                      </th>
                      <th className="px-2 py-2 text-right">
                        <button type="button" onClick={() => toggleSourceSort("allocated_value")} className="font-semibold">
                          Allocated{sortLabel(sourceSortKey === "allocated_value", sourceSortDirection)}
                        </button>
                      </th>
                      <th className="px-2 py-2 text-right">
                        <button type="button" onClick={() => toggleSourceSort("unallocated_value")} className="font-semibold">
                          Unallocated{sortLabel(sourceSortKey === "unallocated_value", sourceSortDirection)}
                        </button>
                      </th>
                      <th className="px-2 py-2 text-left">
                        <button type="button" onClick={() => toggleSourceSort("narration")} className="font-semibold">
                          Narration{sortLabel(sourceSortKey === "narration", sourceSortDirection)}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sourceViewRows.map((row) => (
                      <tr
                        key={`src_v_${row.voucher_id}`}
                        className={selectedSourceVoucherId === row.voucher_id ? "bg-primary-50" : "hover:bg-slate-50"}
                        onClick={() => setSelectedSourceVoucherId(row.voucher_id)}
                      >
                        <td className="px-2 py-2"><input type="radio" checked={selectedSourceVoucherId === row.voucher_id} readOnly /></td>
                        <td className="px-2 py-2">{formatDate(row.voucher_date)}</td>
                        <td className="px-2 py-2">{row.voucher_label}</td>
                        <td className="px-2 py-2">{row.godown_label}</td>
                        <td className="px-2 py-2 text-right">{formatCurrency(row.value)}</td>
                        <td className="px-2 py-2 text-right">{formatCurrency(row.allocated_value)}</td>
                        <td className="px-2 py-2 text-right">{formatCurrency(row.unallocated_value)}</td>
                        <td className="px-2 py-2" title={row.narration || "-"}>
                          {row.narration || "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="px-3 py-2 border-t border-slate-200 text-[11px] text-slate-600 flex items-center justify-between">
                <span>
                  Showing {formatNumber(sourceViewRows.length)} of {formatNumber(sourceRows.length)}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="h-7 px-2 rounded border border-slate-200 disabled:opacity-40"
                    disabled={sourcePage <= 1}
                    onClick={() => setSourcePage((p) => Math.max(1, p - 1))}
                  >
                    Prev
                  </button>
                  <span>
                    {sourcePage}/{sourceTotalPages}
                  </span>
                  <button
                    type="button"
                    className="h-7 px-2 rounded border border-slate-200 disabled:opacity-40"
                    disabled={sourcePage >= sourceTotalPages}
                    onClick={() => setSourcePage((p) => Math.min(sourceTotalPages, p + 1))}
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>

            <div className="min-h-0 w-full lg:w-1/2 flex flex-col">
              <div className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                <span>Table 2 - Purchase Rows</span>
                <div className="flex items-center gap-2">
                  <input
                    value={targetSearch}
                    onChange={(event) => setTargetSearch(event.target.value)}
                    placeholder="Search"
                    className="h-7 px-2 rounded border border-slate-200 text-[11px]"
                  />
                </div>
              </div>
              <div className="flex-1 min-h-0 overflow-auto">
                <table className="w-full text-xs whitespace-nowrap">
                  <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider sticky top-0 z-10">
                    <tr>
                      <th className="px-2 py-2 text-left">Pick</th>
                      <th className="px-2 py-2 text-left">
                        <button type="button" onClick={() => toggleTargetSort("voucher_date")} className="font-semibold">
                          Date{sortLabel(targetSortKey === "voucher_date", targetSortDirection)}
                        </button>
                      </th>
                      <th className="px-2 py-2 text-left">
                        <button type="button" onClick={() => toggleTargetSort("voucher_number")} className="font-semibold">
                          Voucher{sortLabel(targetSortKey === "voucher_number", targetSortDirection)}
                        </button>
                      </th>
                      <th className="px-2 py-2 text-left">
                        <button type="button" onClick={() => toggleTargetSort("godown")} className="font-semibold">
                          Godown{sortLabel(targetSortKey === "godown", targetSortDirection)}
                        </button>
                      </th>
                      <th className="px-2 py-2 text-right">
                        <button type="button" onClick={() => toggleTargetSort("qty")} className="font-semibold">
                          Qty{sortLabel(targetSortKey === "qty", targetSortDirection)}
                        </button>
                      </th>
                      <th className="px-2 py-2 text-right">
                        <button type="button" onClick={() => toggleTargetSort("amount")} className="font-semibold">
                          Base Value{sortLabel(targetSortKey === "amount", targetSortDirection)}
                        </button>
                      </th>
                      <th className="px-2 py-2 text-right">
                        <button type="button" onClick={() => toggleTargetSort("allocated_value")} className="font-semibold">
                          Allocated{sortLabel(targetSortKey === "allocated_value", targetSortDirection)}
                        </button>
                      </th>
                      <th className="px-2 py-2 text-right">
                        <button type="button" onClick={() => toggleTargetSort("adjusted_purchase_value")} className="font-semibold">
                          Adjusted{sortLabel(targetSortKey === "adjusted_purchase_value", targetSortDirection)}
                        </button>
                      </th>
                      <th className="px-2 py-2 text-left">
                        <button type="button" onClick={() => toggleTargetSort("narration")} className="font-semibold">
                          Narration{sortLabel(targetSortKey === "narration", targetSortDirection)}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {targetViewRows.map((row) => (
                      <tr
                        key={`tgt_v_${row.voucher_id}`}
                        className={selectedTargetVoucherId === row.voucher_id ? "bg-emerald-50" : "hover:bg-slate-50"}
                        onClick={() => setSelectedTargetVoucherId(row.voucher_id)}
                      >
                        <td className="px-2 py-2"><input type="radio" checked={selectedTargetVoucherId === row.voucher_id} readOnly /></td>
                        <td className="px-2 py-2">{formatDate(row.voucher_date)}</td>
                        <td className="px-2 py-2">{row.voucher_label}</td>
                        <td className="px-2 py-2">{row.godown_label}</td>
                        <td className="px-2 py-2 text-right">{formatNumber(row.qty)}</td>
                        <td className="px-2 py-2 text-right">{formatCurrency(row.value)}</td>
                        <td className="px-2 py-2 text-right">{formatCurrency(row.allocated_value)}</td>
                        <td className="px-2 py-2 text-right">{formatCurrency(row.adjusted_value || 0)}</td>
                        <td className="px-2 py-2" title={row.narration || "-"}>
                          {row.narration || "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="px-3 py-2 border-t border-slate-200 text-[11px] text-slate-600 flex items-center justify-between">
                <span>
                  Showing {formatNumber(targetViewRows.length)} of {formatNumber(targetRows.length)}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="h-7 px-2 rounded border border-slate-200 disabled:opacity-40"
                    disabled={targetPage <= 1}
                    onClick={() => setTargetPage((p) => Math.max(1, p - 1))}
                  >
                    Prev
                  </button>
                  <span>
                    {targetPage}/{targetTotalPages}
                  </span>
                  <button
                    type="button"
                    className="h-7 px-2 rounded border border-slate-200 disabled:opacity-40"
                    disabled={targetPage >= targetTotalPages}
                    onClick={() => setTargetPage((p) => Math.min(targetTotalPages, p + 1))}
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : activeTab === "auto" ? (
          <div className="flex-1 min-h-0 overflow-auto">
            <table className="w-full text-xs whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider sticky top-0 z-10">
                <tr>
                  <th className="px-2 py-2 text-left">Date</th>
                  <th className="px-2 py-2 text-left">Item</th>
                  <th className="px-2 py-2 text-left">Godown</th>
                  <th className="px-2 py-2 text-left">Value Voucher</th>
                  <th className="px-2 py-2 text-right">Value Amount</th>
                  <th className="px-2 py-2 text-left">Purchase Voucher</th>
                  <th className="px-2 py-2 text-right">Purchase Qty</th>
                  <th className="px-2 py-2 text-right">Purchase Base Value</th>
                  <th className="px-2 py-2 text-right">Allocated Value</th>
                  <th className="px-2 py-2 text-left">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {autoTaggedRows.map((row) => (
                  <tr key={`auto_${row.allocation.id}`} className="hover:bg-slate-50">
                    <td className="px-2 py-2">{row.displayDate ? formatDate(row.displayDate) : "-"}</td>
                    <td className="px-2 py-2">{row.displayItem}</td>
                    <td className="px-2 py-2">{row.displayGodown}</td>
                    <td className="px-2 py-2">{row.valueVoucher}</td>
                    <td className="px-2 py-2 text-right">{formatCurrency(row.valueAmount)}</td>
                    <td className="px-2 py-2">{row.purchaseVoucher}</td>
                    <td className="px-2 py-2 text-right">{formatNumber(row.purchaseQty)}</td>
                    <td className="px-2 py-2 text-right">{formatCurrency(row.purchaseValue)}</td>
                    <td className="px-2 py-2 text-right">{formatCurrency(row.allocation.allocation_value)}</td>
                    <td className="px-2 py-2">
                      <span className={`inline-flex items-center rounded px-1.5 py-0.5 border text-[10px] ${tagStatusClass(row.allocation.tag_match_status)}`}>
                        {tagStatusLabel(row.allocation.tag_match_status)}
                      </span>
                    </td>
                  </tr>
                ))}
                {autoTaggedRows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-3 py-6 text-center text-slate-400">No auto-tagged rows in current filter scope.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-auto">
            <table className="w-full text-xs whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider sticky top-0">
                <tr>
                  <th className="px-2 py-2 text-left">Item Name</th>
                  <th className="px-2 py-2 text-left">Value Date</th>
                  <th className="px-2 py-2 text-left">Value No.</th>
                  <th className="px-2 py-2 text-right">Value</th>
                  <th className="px-2 py-2 text-left">Purchase Date</th>
                  <th className="px-2 py-2 text-left">Purchase No.</th>
                  <th className="px-2 py-2 text-right">Purchase Rate</th>
                  <th className="px-2 py-2 text-right">Purchase Value</th>
                  <th className="px-2 py-2 text-right">Adjusted Rate</th>
                  <th className="px-2 py-2 text-right">Adjusted Value</th>
                  <th className="px-2 py-2 text-left">Mode</th>
                  <th className="px-2 py-2 text-left">Status</th>
                  <th className="px-2 py-2 text-left">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleTaggingSummaryRows.map((row) => (
                  <tr key={`alloc_${row.allocation.id}`}>
                    <td className="px-2 py-2">{row.itemName}</td>
                    <td className="px-2 py-2">{row.valueDate ? formatDate(row.valueDate) : "-"}</td>
                    <td className="px-2 py-2">{row.valueNo}</td>
                    <td className="px-2 py-2 text-right">{formatCurrency(row.valueAmount)}</td>
                    <td className="px-2 py-2">{row.purchaseDate ? formatDate(row.purchaseDate) : "-"}</td>
                    <td className="px-2 py-2">{row.purchaseNo}</td>
                    <td className="px-2 py-2 text-right">{formatCurrency(row.purchaseRate)}</td>
                    <td className="px-2 py-2 text-right">{formatCurrency(row.purchaseValue)}</td>
                    <td className="px-2 py-2 text-right">{formatCurrency(row.adjustedRate)}</td>
                    <td className="px-2 py-2 text-right">{formatCurrency(row.adjustedValue)}</td>
                    <td className="px-2 py-2">{row.allocation.mode}</td>
                    <td className="px-2 py-2">
                      <span className={`inline-flex items-center rounded px-1.5 py-0.5 border text-[10px] ${tagStatusClass(row.allocation.tag_match_status)}`}>
                        {tagStatusLabel(row.allocation.tag_match_status)}
                      </span>
                    </td>
                    <td className="px-2 py-2">
                      <button
                        type="button"
                        onClick={() => void deleteTag(row.allocation.id)}
                        className="h-7 px-2 rounded border border-rose-200 bg-rose-50 text-rose-700 text-[11px] inline-flex items-center gap-1"
                      >
                        <Trash2 size={12} />
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
                {visibleTaggingSummaryRows.length === 0 ? (
                  <tr>
                    <td colSpan={13} className="px-3 py-6 text-center text-slate-400">
                      {tagSummaryFilter === "manual" ? "No manual tagged rows found in current scope." : "No tagged rows found in current scope."}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function AdjustedExplainModal({
  open,
  loading,
  meta,
  summary,
  rows,
  periodEvents,
  closingLayers,
  formulaLines,
  notes,
  onClose,
  onOpenVoucher
}: {
  open: boolean;
  loading: boolean;
  meta: ExplainMeta | null;
  summary: ExplainSummary;
  rows: Array<ExplainEventRow | ExplainClosingLayerRow>;
  periodEvents: ExplainEventRow[];
  closingLayers: ExplainClosingLayerRow[];
  formulaLines: string[];
  notes: string[];
  onClose: () => void;
  onOpenVoucher: (voucherId: number) => void;
}) {
  const isClosingDetail = meta?.section === "closing";
  const isWeightedClosingDetail = isClosingDetail && (meta?.method || "").startsWith("weighted_rolling");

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

    const baseRows = isClosingDetail && periodEvents.length > 0 ? periodEvents : (rows as ExplainEventRow[]);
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
    const openingRow: ExplainEventRow | null = meta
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
    const sourceRows = isClosingDetail ? periodEvents : (rows as ExplainEventRow[]);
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

      const need = qty;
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

  function eventLayerKey(row: ExplainEventRow) {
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

  function getWeightedComponent(row: ExplainEventRow) {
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

  const showAdjustedInputColumns = Boolean(meta?.adjusted);
  const detailColumnCount = (showAdjustedInputColumns ? 16 : 13) + (isClosingDetail ? 3 : 0);
  const totalsLabelColSpan = showAdjustedInputColumns ? 13 : 10;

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
                      {showAdjustedInputColumns ? (
                        <>
                          <th className="px-3 py-2.5 text-right font-semibold">Input Rate Before Adj.</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Input Value Before Adj.</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Allocation Amt</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Input Rate After Adj.</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Input Value After Adj.</th>
                        </>
                      ) : (
                        <>
                          <th className="px-3 py-2.5 text-right font-semibold">Input Rate</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Input Value</th>
                        </>
                      )}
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
                        <td colSpan={detailColumnCount} className="px-3 py-6 text-center text-slate-400">Loading details...</td>
                      </tr>
                    ) : displayEventRows.length === 0 ? (
                      <tr>
                        <td colSpan={detailColumnCount} className="px-3 py-6 text-center text-slate-400">No detail rows found.</td>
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
                              {showAdjustedInputColumns ? (
                                <>
                                  <td className="px-3 py-2.5 text-right">{formatCurrency(row.input_rate_before_adj ?? row.input_rate ?? 0)}</td>
                                  <td className="px-3 py-2.5 text-right">{formatCurrency(row.input_value_before_adj ?? row.input_value ?? 0)}</td>
                                  <td className="px-3 py-2.5 text-right">{formatCurrency(row.allocation_amount ?? 0)}</td>
                                  <td className="px-3 py-2.5 text-right">{formatCurrency(row.input_rate_after_adj ?? row.input_rate ?? 0)}</td>
                                  <td className="px-3 py-2.5 text-right">{formatCurrency(row.input_value_after_adj ?? row.input_value ?? 0)}</td>
                                </>
                              ) : (
                                <>
                                  <td className="px-3 py-2.5 text-right">{formatCurrency(row.input_rate || 0)}</td>
                                  <td className="px-3 py-2.5 text-right">{formatCurrency(row.input_value || 0)}</td>
                                </>
                              )}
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
                            <td colSpan={totalsLabelColSpan} className="px-3 py-2.5 text-right">Totals</td>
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
