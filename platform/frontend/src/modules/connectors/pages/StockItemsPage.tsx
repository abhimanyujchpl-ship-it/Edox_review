import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import api from "../../../lib/api";
import ExportButtons from "../../../components/ExportButtons";
import { exportCsv, exportExcel, type ExportColumn } from "../../../lib/export";
import { formatCurrency, formatDate, formatNumber } from "../../../lib/utils";

type Company = {
  id: number;
  display_name: string;
  tally_company_name: string;
  is_active?: boolean;
};

type StockItem = {
  id: number;
  name: string;
  parent: string | null;
  category: string | null;
  base_unit: string | null;
  hsn_code: string | null;
  gst_rate: number | null;
  opening_balance_qty: number | null;
  opening_balance_value: number | null;
  extra?: Record<string, string | number | null> | null;
};

type StockResponse = {
  total: number;
  items: StockItem[];
};

type StockMovementRow = {
  voucher_id: number;
  voucher_number: string | null;
  voucher_date: string;
  voucher_type: string | null;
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

type StockMovementResponse = {
  meta: {
    method: string;
    item_name: string;
    godown: string;
    date_from: string;
    date_to: string;
    opening_qty: number;
    opening_value: number;
    closing_qty: number;
    closing_value: number;
    closing_rate: number;
    note?: string;
  };
  total: number;
  page: number;
  page_size: number;
  items: StockMovementRow[];
};

type MovementFilters = {
  date_from: string;
  date_to: string;
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";

function getStoredCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function fyStartIso(): string {
  const now = new Date();
  const year = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${year}-04-01`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function previousIsoDay(value: string): string {
  const dt = new Date(`${value}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return value;
  dt.setDate(dt.getDate() - 1);
  return dt.toISOString().slice(0, 10);
}

export default function StockItemsPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<StockItem[]>([]);
  const [total, setTotal] = useState(0);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyId, setCompanyId] = useState<string>(() => {
    const stored = getStoredCompanyId();
    return stored ? String(stored) : "";
  });
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(250);

  const [selectedItem, setSelectedItem] = useState<StockItem | null>(null);
  const [movementLoading, setMovementLoading] = useState(false);
  const [movementMeta, setMovementMeta] = useState<StockMovementResponse["meta"] | null>(null);
  const [movementRows, setMovementRows] = useState<StockMovementRow[]>([]);
  const [movementTotal, setMovementTotal] = useState(0);
  const [movementFilters, setMovementFilters] = useState<MovementFilters>({
    date_from: fyStartIso(),
    date_to: todayIso(),
  });

  useEffect(() => {
    const syncFromStorage = () => {
      const stored = getStoredCompanyId();
      setCompanyId(stored ? String(stored) : "");
    };
    const onSelectedCompanyChange = (event: Event) => {
      const payload = (event as CustomEvent<{ companyId?: number | null }>).detail;
      if (payload && typeof payload.companyId === "number") {
        setCompanyId(String(payload.companyId));
        return;
      }
      if (payload && payload.companyId === null) {
        setCompanyId("");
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

  async function loadCompanies() {
    const response = await api.get<Company[]>("/companies");
    const list = response.data || [];
    setCompanies(list);

    if (!companyId) {
      const stored = getStoredCompanyId();
      if (stored && list.some((company) => company.id === stored)) {
        setCompanyId(String(stored));
        return;
      }
      const active = list.find((company) => company.is_active);
      const fallback = active?.id || list[0]?.id;
      if (fallback) setCompanyId(String(fallback));
    }
  }

  useEffect(() => {
    loadCompanies().catch(() => {
      setCompanies([]);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadItems() {
    setLoading(true);
    try {
      const response = await api.get<StockResponse>("/reports/stock-items", {
        params: {
          page,
          page_size: pageSize,
          company_id: companyId ? Number(companyId) : undefined,
          search: search || undefined,
        },
      });
      setItems(response.data.items || []);
      setTotal(response.data.total || 0);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadItems();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, page, pageSize]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      if (page !== 1) {
        setPage(1);
      } else {
        loadItems();
      }
    }, 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, page]);

  useEffect(() => {
    setSelectedItem(null);
    setMovementMeta(null);
    setMovementRows([]);
    setMovementTotal(0);
  }, [companyId]);

  function resolvedCompanyId(): number | null {
    if (companyId) {
      const parsed = Number(companyId);
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    }
    return getStoredCompanyId();
  }

  async function fetchAllMovement(item: StockItem, filters: MovementFilters): Promise<{
    meta: StockMovementResponse["meta"] | null;
    rows: StockMovementRow[];
    total: number;
  } | null> {
    const effectiveCompanyId = resolvedCompanyId();
    if (!effectiveCompanyId) return null;

    const chunk = 1000;
    let nextPage = 1;
    let totalCount = 0;
    let meta: StockMovementResponse["meta"] | null = null;
    const allRows: StockMovementRow[] = [];

    while (true) {
      const response = await api.get<StockMovementResponse>("/reports/stock-reconciliation/drilldown", {
        params: {
          company_id: effectiveCompanyId,
          item_name: item.name,
          date_from: filters.date_from,
          date_to: filters.date_to,
          method: "fifo_perpetual",
          page: nextPage,
          page_size: chunk,
        },
      });
      if (!meta) meta = response.data.meta || null;
      totalCount = response.data.total || totalCount;
      const batch = response.data.items || [];
      allRows.push(...batch);
      if (batch.length === 0 || allRows.length >= totalCount || nextPage > 10000) {
        break;
      }
      nextPage += 1;
    }

    return {
      meta,
      rows: allRows,
      total: totalCount,
    };
  }

  async function loadMovement(item: StockItem, filters: MovementFilters) {
    setMovementLoading(true);
    try {
      const result = await fetchAllMovement(item, filters);
      if (!result) return;
      setMovementRows(result.rows);
      setMovementMeta(result.meta);
      setMovementTotal(result.total);
    } finally {
      setMovementLoading(false);
    }
  }

  async function openMovement(item: StockItem) {
    setSelectedItem(item);
    const defaults = { date_from: fyStartIso(), date_to: todayIso() };
    setMovementFilters(defaults);
    await loadMovement(item, defaults);
  }

  const filtered = useMemo(() => items, [items]);

  const exportColumns: ExportColumn<StockItem>[] = [
    { header: "Name", value: (row) => row.name || "" },
    { header: "Stock Group", value: (row) => row.parent || "" },
    { header: "Category", value: (row) => row.category || "" },
    { header: "Base UOM", value: (row) => row.base_unit || "" },
    { header: "Alt UOM", value: (row) => String(row.extra?.alt_unit || "") },
    { header: "UOM Conversion", value: (row) => String(row.extra?.conversion_text || row.extra?.conversion || "") },
    { header: "Opening Qty", value: (row) => row.opening_balance_qty ?? "" },
    { header: "Opening Alt Qty", value: (row) => String(row.extra?.opening_qty_alt || "") },
    { header: "Opening Alt UOM", value: (row) => String(row.extra?.opening_qty_alt_unit || "") },
    { header: "Opening Value", value: (row) => row.opening_balance_value ?? "" },
    { header: "Opening Rate", value: (row) => String(row.extra?.opening_rate_value || "") },
    { header: "Opening Rate UOM", value: (row) => String(row.extra?.opening_rate_unit || "") },
    { header: "HSN/SAC", value: (row) => row.hsn_code || "" },
    { header: "GST Applicability", value: (row) => String(row.extra?.gst_applicability || "") },
    { header: "GST Taxability", value: (row) => String(row.extra?.gst_taxability || "") },
    { header: "GST Type of Supply", value: (row) => String(row.extra?.gst_type_of_supply || "") },
    { header: "Reporting UOM", value: (row) => String(row.extra?.reporting_uom || "") },
    { header: "GST Rate", value: (row) => row.gst_rate ?? "" },
    { header: "HSN Source", value: (row) => String(row.extra?.hsn_details_source || "") },
    { header: "GST Source", value: (row) => String(row.extra?.gst_details_source || "") },
  ];

  const exportBase = `stock_items_${new Date().toISOString().slice(0, 10)}`;

  function onExportCsv() {
    exportCsv(exportBase, exportColumns, filtered);
  }

  function onExportExcel() {
    exportExcel(exportBase, exportColumns, filtered);
  }

  const movementExportColumns: ExportColumn<StockMovementRow>[] = useMemo(
    () => [
      { header: "Date", value: (row) => row.voucher_date },
      { header: "Voucher No", value: (row) => row.voucher_number || "" },
      { header: "Voucher Type", value: (row) => row.voucher_type || "" },
      { header: "Direction", value: (row) => row.direction },
      { header: "Qty", value: (row) => row.qty },
      { header: "Input Rate", value: (row) => row.input_rate },
      { header: "Input Value", value: (row) => row.input_value },
      { header: "Effective Rate", value: (row) => row.effective_rate },
      { header: "Effective Value", value: (row) => row.effective_value },
      { header: "Running Qty", value: (row) => row.running_qty },
      { header: "Running Rate", value: (row) => row.running_rate },
      { header: "Running Value", value: (row) => row.running_value },
    ],
    []
  );
  const movementExportBase = useMemo(
    () => `stock_movement_${new Date().toISOString().slice(0, 10)}`,
    []
  );

  async function ensureCompleteMovementRows(): Promise<StockMovementRow[]> {
    const item = selectedItem;
    if (!item) return [];
    if (movementRows.length > 0 && movementRows.length >= movementTotal) {
      return movementRows;
    }
    const result = await fetchAllMovement(item, movementFilters);
    if (!result) return movementRows;
    setMovementRows(result.rows);
    setMovementMeta(result.meta);
    setMovementTotal(result.total);
    return result.rows;
  }

  function onExportMovementCurrentCsv() {
    exportCsv(`${movementExportBase}_current_view`, movementExportColumns, movementRows);
  }

  function onExportMovementCurrentExcel() {
    exportExcel(`${movementExportBase}_current_view`, movementExportColumns, movementRows);
  }

  async function onExportMovementFullCsv() {
    const rowsToExport = await ensureCompleteMovementRows();
    exportCsv(`${movementExportBase}_full_period`, movementExportColumns, rowsToExport);
  }

  async function onExportMovementFullExcel() {
    const rowsToExport = await ensureCompleteMovementRows();
    exportExcel(`${movementExportBase}_full_period`, movementExportColumns, rowsToExport);
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-slate-900">Stock Items</h1>

      <div className="bg-white rounded-xl border border-slate-200 p-3">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Company</label>
            <select
              value={companyId}
              onChange={(event) => {
                setCompanyId(event.target.value);
                setPage(1);
              }}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white min-w-[220px]"
            >
              <option value="">Select Company</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.display_name || company.tally_company_name || `Company #${company.id}`}
                </option>
              ))}
            </select>
          </div>

          <div className="flex-1 min-w-[220px]">
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Search</label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search item name..."
                className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
              />
            </div>
          </div>

          <button
            onClick={loadItems}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition"
          >
            Refresh
          </button>

          <ExportButtons onExportCsv={onExportCsv} onExportExcel={onExportExcel} disabled={loading || filtered.length === 0} />
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-100">
          <span className="text-[10px] text-slate-500 font-medium">{total} item(s)</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Name</th>
                <th className="px-3 py-2.5 text-left font-semibold">Stock Group</th>
                <th className="px-3 py-2.5 text-left font-semibold">Category</th>
                <th className="px-3 py-2.5 text-left font-semibold">Base UOM</th>
                <th className="px-3 py-2.5 text-left font-semibold">Alt UOM</th>
                <th className="px-3 py-2.5 text-left font-semibold">UOM Conv.</th>
                <th className="px-3 py-2.5 text-right font-semibold">Opening Qty</th>
                <th className="px-3 py-2.5 text-right font-semibold">Opening Alt Qty</th>
                <th className="px-3 py-2.5 text-left font-semibold">Opening Alt UOM</th>
                <th className="px-3 py-2.5 text-right font-semibold">Opening Value</th>
                <th className="px-3 py-2.5 text-right font-semibold">Opening Rate</th>
                <th className="px-3 py-2.5 text-left font-semibold">Rate UOM</th>
                <th className="px-3 py-2.5 text-left font-semibold">HSN/SAC</th>
                <th className="px-3 py-2.5 text-left font-semibold">GST Applicability</th>
                <th className="px-3 py-2.5 text-left font-semibold">Taxability</th>
                <th className="px-3 py-2.5 text-left font-semibold">Type of Supply</th>
                <th className="px-3 py-2.5 text-left font-semibold">Reporting UOM</th>
                <th className="px-3 py-2.5 text-right font-semibold">GST Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={18} className="px-3 py-6 text-center text-slate-400">
                    Loading...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={18} className="px-3 py-6 text-center text-slate-400">
                    No stock items found
                  </td>
                </tr>
              ) : (
                filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-3 py-2.5 font-medium text-slate-800">
                      <button
                        type="button"
                        onClick={() => openMovement(item)}
                        className="text-primary-700 hover:text-primary-800 underline decoration-dotted underline-offset-2"
                        title="Open stock movement"
                      >
                        {item.name}
                      </button>
                    </td>
                    <td className="px-3 py-2.5">{item.parent || "-"}</td>
                    <td className="px-3 py-2.5">{item.category || "-"}</td>
                    <td className="px-3 py-2.5">{item.base_unit || "-"}</td>
                    <td className="px-3 py-2.5">{String(item.extra?.alt_unit || "-")}</td>
                    <td className="px-3 py-2.5">{String(item.extra?.conversion_text || item.extra?.conversion || "-")}</td>
                    <td className="px-3 py-2.5 text-right">{item.opening_balance_qty ?? "-"}</td>
                    <td className="px-3 py-2.5 text-right">{String(item.extra?.opening_qty_alt || "-")}</td>
                    <td className="px-3 py-2.5">{String(item.extra?.opening_qty_alt_unit || "-")}</td>
                    <td className="px-3 py-2.5 text-right">{item.opening_balance_value ?? "-"}</td>
                    <td className="px-3 py-2.5 text-right">{String(item.extra?.opening_rate_value || "-")}</td>
                    <td className="px-3 py-2.5">{String(item.extra?.opening_rate_unit || "-")}</td>
                    <td className="px-3 py-2.5 font-mono text-[10px]">{item.hsn_code || "-"}</td>
                    <td className="px-3 py-2.5">{String(item.extra?.gst_applicability || "-")}</td>
                    <td className="px-3 py-2.5">{String(item.extra?.gst_taxability || "-")}</td>
                    <td className="px-3 py-2.5">{String(item.extra?.gst_type_of_supply || "-")}</td>
                    <td className="px-3 py-2.5">{String(item.extra?.reporting_uom || "-")}</td>
                    <td className="px-3 py-2.5 text-right">{item.gst_rate != null ? `${item.gst_rate}%` : "-"}</td>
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
            <option value={250}>250</option>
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
            Page {page} / {Math.max(1, Math.ceil(total / pageSize))}
          </span>
          <button
            className="h-8 px-3 rounded border border-slate-200 bg-white disabled:opacity-40"
            disabled={page >= Math.max(1, Math.ceil(total / pageSize)) || loading}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </button>
        </div>
      </div>

      <StockMovementModal
        open={Boolean(selectedItem)}
        loading={movementLoading}
        itemName={selectedItem?.name || ""}
        totalRows={movementTotal}
        filters={movementFilters}
        onChangeFilters={setMovementFilters}
        onRun={() => {
          if (!selectedItem) return;
          loadMovement(selectedItem, movementFilters);
        }}
        meta={movementMeta}
        rows={movementRows}
        onExportCurrentCsv={onExportMovementCurrentCsv}
        onExportCurrentExcel={onExportMovementCurrentExcel}
        onExportFullCsv={onExportMovementFullCsv}
        onExportFullExcel={onExportMovementFullExcel}
        onOpenVoucher={(voucherId) => {
          const returnTo = "/module/connectors/masters/stock-items";
          navigate(
            `/module/connectors/reports/day-book?page=1&from=${encodeURIComponent(movementFilters.date_from)}&to=${encodeURIComponent(
              movementFilters.date_to
            )}&open_voucher=${voucherId}&return_to=${encodeURIComponent(returnTo)}`
          );
        }}
        onClose={() => {
          setSelectedItem(null);
          setMovementMeta(null);
          setMovementRows([]);
          setMovementTotal(0);
        }}
      />
    </div>
  );
}

function StockMovementModal({
  open,
  loading,
  itemName,
  totalRows,
  filters,
  onChangeFilters,
  onRun,
  meta,
  rows,
  onExportCurrentCsv,
  onExportCurrentExcel,
  onExportFullCsv,
  onExportFullExcel,
  onOpenVoucher,
  onClose,
}: {
  open: boolean;
  loading: boolean;
  itemName: string;
  totalRows: number;
  filters: MovementFilters;
  onChangeFilters: (value: MovementFilters) => void;
  onRun: () => void;
  meta: StockMovementResponse["meta"] | null;
  rows: StockMovementRow[];
  onExportCurrentCsv: () => void | Promise<void>;
  onExportCurrentExcel: () => void | Promise<void>;
  onExportFullCsv: () => void | Promise<void>;
  onExportFullExcel: () => void | Promise<void>;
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

  const totals = useMemo(
    () =>
      rows.reduce(
        (acc, row) => {
          if (row.direction === "in") {
            acc.inwardQty += row.qty || 0;
            acc.inwardValue += row.effective_value || 0;
          } else {
            acc.outwardQty += row.qty || 0;
            acc.outwardValue += row.effective_value || 0;
          }
          return acc;
        },
        { inwardQty: 0, inwardValue: 0, outwardQty: 0, outwardValue: 0 }
      ),
    [rows]
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[100]">
      <div className="absolute inset-0 bg-slate-900/45 backdrop-blur-[2px]" onClick={onClose} />
      <div className="absolute inset-[3%] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900 truncate">Stock Movement</h3>
            <p className="text-xs text-slate-500 truncate">
              {itemName} {totalRows ? `(${formatNumber(totalRows)} rows)` : ""}
            </p>
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] uppercase tracking-wider text-slate-500">Current View</span>
              <ExportButtons
                onExportCsv={onExportCurrentCsv}
                onExportExcel={onExportCurrentExcel}
                disabled={loading || rows.length === 0}
              />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] uppercase tracking-wider text-slate-500">Full Period</span>
              <ExportButtons
                onExportCsv={onExportFullCsv}
                onExportExcel={onExportFullExcel}
                disabled={loading || totalRows === 0}
              />
            </div>
            <button
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-sm text-slate-700 hover:bg-slate-50"
            >
              <X className="w-4 h-4" />
              Close
            </button>
          </div>
        </div>

        <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap gap-2 items-end">
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">From</label>
            <input
              type="date"
              value={filters.date_from}
              onChange={(event) => onChangeFilters({ ...filters, date_from: event.target.value })}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">To</label>
            <input
              type="date"
              value={filters.date_to}
              onChange={(event) => onChangeFilters({ ...filters, date_to: event.target.value })}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <button
            onClick={onRun}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition"
          >
            Run
          </button>
        </div>

        <div className="px-4 py-3 border-b border-slate-100 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          <Meta
            label={`Opening Qty (${meta ? formatDate(previousIsoDay(meta.date_from)) : "As On"})`}
            value={meta ? formatNumber(meta.opening_qty) : "-"}
          />
          <Meta
            label={`Opening Value (${meta ? formatDate(previousIsoDay(meta.date_from)) : "As On"})`}
            value={meta ? formatCurrency(meta.opening_value) : "-"}
          />
          <Meta
            label="Inward Qty / Value"
            value={`${formatNumber(totals.inwardQty)} / ${formatCurrency(totals.inwardValue)}`}
          />
          <Meta
            label="Outward Qty / Value"
            value={`${formatNumber(totals.outwardQty)} / ${formatCurrency(totals.outwardValue)}`}
          />
          <Meta
            label={`Closing Qty (${meta ? formatDate(meta.date_to) : "As On"})`}
            value={meta ? formatNumber(meta.closing_qty) : "-"}
          />
          <Meta
            label={`Closing Value (${meta ? formatDate(meta.date_to) : "As On"})`}
            value={meta ? formatCurrency(meta.closing_value) : "-"}
          />
        </div>

        {meta?.note ? <div className="px-4 py-2 text-[11px] text-slate-500 border-b border-slate-100">{meta.note}</div> : null}

        <div className="flex-1 overflow-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider sticky top-0">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Date</th>
                <th className="px-3 py-2.5 text-left font-semibold">Voucher</th>
                <th className="px-3 py-2.5 text-left font-semibold">Type</th>
                <th className="px-3 py-2.5 text-left font-semibold">Dir</th>
                <th className="px-3 py-2.5 text-right font-semibold">Qty</th>
                <th className="px-3 py-2.5 text-right font-semibold">Input Rate</th>
                <th className="px-3 py-2.5 text-right font-semibold">Input Value</th>
                <th className="px-3 py-2.5 text-right font-semibold">Effective Rate</th>
                <th className="px-3 py-2.5 text-right font-semibold">Effective Value</th>
                <th className="px-3 py-2.5 text-right font-semibold">Running Qty</th>
                <th className="px-3 py-2.5 text-right font-semibold">Running Rate</th>
                <th className="px-3 py-2.5 text-right font-semibold">Running Value</th>
                <th className="px-3 py-2.5 text-center font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={13} className="px-3 py-6 text-center text-slate-400">
                    Loading movement...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={13} className="px-3 py-6 text-center text-slate-400">
                    No stock movements found.
                  </td>
                </tr>
              ) : (
                rows.map((row, idx) => (
                  <tr key={`${row.voucher_id}_${idx}`} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5">{formatDate(row.voucher_date)}</td>
                    <td className="px-3 py-2.5 text-primary-700">{row.voucher_number || "-"}</td>
                    <td className="px-3 py-2.5">{row.voucher_type || "-"}</td>
                    <td className="px-3 py-2.5 uppercase">{row.direction}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.qty)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.input_rate)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.input_value)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.effective_rate)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.effective_value)}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.running_qty)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.running_rate)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.running_value)}</td>
                    <td className="px-3 py-2.5 text-center">
                      <button
                        className="h-7 px-2 rounded-md border border-slate-200 text-[11px] font-medium text-primary-700 hover:bg-primary-50"
                        onClick={() => onOpenVoucher(row.voucher_id)}
                      >
                        Open Voucher
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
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

