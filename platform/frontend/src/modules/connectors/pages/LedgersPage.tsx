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

type LedgerRow = {
  id: number;
  name: string;
  parent: string | null;
  primary_group: string | null;
  gstin: string | null;
  opening_balance: number;
  closing_balance: number;
};

type LedgerListResponse = {
  total: number;
  page: number;
  page_size: number;
  items: LedgerRow[];
};

type LedgerMovementRow = {
  line_id: number;
  voucher_id: number;
  voucher_date: string | null;
  voucher_number: string | null;
  voucher_type: string | null;
  party_name: string | null;
  reference_number: string | null;
  narration: string | null;
  debit_amount: number;
  credit_amount: number;
  signed_amount: number;
  running_balance: number;
};

type LedgerMovementResponse = {
  meta: {
    company_id: number;
    ledger_name: string;
    date_from: string;
    date_to: string;
    opening_balance_master: number;
    opening_balance: number;
    closing_balance: number;
    ledger_found_in_master: boolean;
  };
  total: number;
  page: number;
  page_size: number;
  totals: {
    debit_amount: number;
    credit_amount: number;
    net_movement: number;
  };
  items: LedgerMovementRow[];
};

type MovementFilters = {
  date_from: string;
  date_to: string;
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const LEDGER_EXPORT_PAGE_SIZE = 5000;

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

export default function LedgersPage() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<LedgerRow[]>([]);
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

  const [selectedLedger, setSelectedLedger] = useState<LedgerRow | null>(null);
  const [movementLoading, setMovementLoading] = useState(false);
  const [movementRows, setMovementRows] = useState<LedgerMovementRow[]>([]);
  const [movementTotal, setMovementTotal] = useState(0);
  const [movementMeta, setMovementMeta] = useState<LedgerMovementResponse["meta"] | null>(null);
  const [movementTotals, setMovementTotals] = useState<LedgerMovementResponse["totals"]>({
    debit_amount: 0,
    credit_amount: 0,
    net_movement: 0,
  });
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

  async function loadLedgers() {
    setLoading(true);
    try {
      const response = await api.get<LedgerListResponse>("/reports/ledgers", {
        params: {
          company_id: companyId ? Number(companyId) : undefined,
          search: search || undefined,
          page,
          page_size: pageSize,
        },
      });
      setRows(response.data.items || []);
      setTotal(response.data.total || 0);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadLedgers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, page, pageSize]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      if (page !== 1) {
        setPage(1);
      } else {
        loadLedgers();
      }
    }, 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, page]);

  useEffect(() => {
    setSelectedLedger(null);
    setMovementRows([]);
    setMovementTotal(0);
    setMovementMeta(null);
    setMovementTotals({
      debit_amount: 0,
      credit_amount: 0,
      net_movement: 0,
    });
  }, [companyId]);

  function resolvedCompanyId(): number | null {
    if (companyId) {
      const parsed = Number(companyId);
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    }
    return getStoredCompanyId();
  }

  async function fetchAllMovement(ledger: LedgerRow, filters: MovementFilters): Promise<{
    rows: LedgerMovementRow[];
    total: number;
    meta: LedgerMovementResponse["meta"] | null;
    totals: LedgerMovementResponse["totals"];
  } | null> {
    const effectiveCompanyId = resolvedCompanyId();
    if (!effectiveCompanyId) return null;

    const chunk = 1000;
    let nextPage = 1;
    let totalCount = 0;
    let meta: LedgerMovementResponse["meta"] | null = null;
    let totals: LedgerMovementResponse["totals"] = {
      debit_amount: 0,
      credit_amount: 0,
      net_movement: 0,
    };
    const allRows: LedgerMovementRow[] = [];

    while (true) {
      const response = await api.get<LedgerMovementResponse>("/reports/ledger-movement", {
        params: {
          company_id: effectiveCompanyId,
          ledger_name: ledger.name,
          date_from: filters.date_from,
          date_to: filters.date_to,
          page: nextPage,
          page_size: chunk,
        },
      });
      if (!meta) meta = response.data.meta || null;
      totals = response.data.totals || totals;
      totalCount = response.data.total || totalCount;
      const batch = response.data.items || [];
      allRows.push(...batch);
      if (batch.length === 0 || allRows.length >= totalCount || nextPage > 10000) {
        break;
      }
      nextPage += 1;
    }

    return {
      rows: allRows,
      total: totalCount,
      meta,
      totals,
    };
  }

  async function loadMovement(ledger: LedgerRow, filters: MovementFilters) {
    setMovementLoading(true);
    try {
      const result = await fetchAllMovement(ledger, filters);
      if (!result) return;
      setMovementRows(result.rows);
      setMovementTotal(result.total);
      setMovementMeta(result.meta);
      setMovementTotals(result.totals);
    } finally {
      setMovementLoading(false);
    }
  }

  async function openMovement(ledger: LedgerRow) {
    setSelectedLedger(ledger);
    const defaults = { date_from: fyStartIso(), date_to: todayIso() };
    setMovementFilters(defaults);
    await loadMovement(ledger, defaults);
  }

  const exportColumns: ExportColumn<LedgerRow>[] = useMemo(
    () => [
      { header: "Ledger Name", value: (row) => row.name },
      { header: "Parent", value: (row) => row.parent || "" },
      { header: "Primary Group", value: (row) => row.primary_group || "" },
      { header: "GSTIN", value: (row) => row.gstin || "" },
      { header: "Opening Balance", value: (row) => row.opening_balance },
      { header: "Closing Balance", value: (row) => row.closing_balance },
    ],
    []
  );

  const exportBase = `ledgers_${new Date().toISOString().slice(0, 10)}`;

  async function fetchAllLedgers(): Promise<LedgerRow[]> {
    const allRows: LedgerRow[] = [];
    let nextPage = 1;
    let totalCount = 0;

    while (true) {
      const response = await api.get<LedgerListResponse>("/reports/ledgers", {
        params: {
          company_id: companyId ? Number(companyId) : undefined,
          search: search || undefined,
          page: nextPage,
          page_size: LEDGER_EXPORT_PAGE_SIZE,
        },
      });

      const batch = response.data.items || [];
      totalCount = response.data.total || totalCount;
      allRows.push(...batch);

      if (
        batch.length === 0 ||
        batch.length < LEDGER_EXPORT_PAGE_SIZE ||
        (totalCount > 0 && allRows.length >= totalCount) ||
        nextPage > 10000
      ) {
        break;
      }
      nextPage += 1;
    }

    return allRows;
  }

  async function onExportCsv() {
    const rowsToExport = await fetchAllLedgers();
    exportCsv(exportBase, exportColumns, rowsToExport);
  }

  async function onExportExcel() {
    const rowsToExport = await fetchAllLedgers();
    exportExcel(exportBase, exportColumns, rowsToExport);
  }

  const movementExportColumns: ExportColumn<LedgerMovementRow>[] = useMemo(
    () => [
      { header: "Date", value: (row) => row.voucher_date || "" },
      { header: "Voucher No", value: (row) => row.voucher_number || "" },
      { header: "Voucher Type", value: (row) => row.voucher_type || "" },
      { header: "Party", value: (row) => row.party_name || "" },
      { header: "Reference", value: (row) => row.reference_number || "" },
      { header: "Narration", value: (row) => row.narration || "" },
      { header: "Debit", value: (row) => row.debit_amount },
      { header: "Credit", value: (row) => row.credit_amount },
      { header: "Running Balance", value: (row) => row.running_balance },
    ],
    []
  );
  const movementExportBase = useMemo(
    () => `ledger_movement_${new Date().toISOString().slice(0, 10)}`,
    []
  );

  async function ensureCompleteMovementRows(): Promise<LedgerMovementRow[]> {
    const ledger = selectedLedger;
    if (!ledger) return [];
    if (movementRows.length > 0 && movementRows.length >= movementTotal) {
      return movementRows;
    }
    const result = await fetchAllMovement(ledger, movementFilters);
    if (!result) return movementRows;
    setMovementRows(result.rows);
    setMovementTotal(result.total);
    setMovementMeta(result.meta);
    setMovementTotals(result.totals);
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
      <h1 className="text-xl font-bold text-slate-900">Ledgers</h1>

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
                placeholder="Search ledger name..."
                className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
              />
            </div>
          </div>

          <button
            onClick={loadLedgers}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition"
          >
            Refresh
          </button>

          <ExportButtons onExportCsv={onExportCsv} onExportExcel={onExportExcel} disabled={loading || total === 0} />
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-100">
          <span className="text-[10px] text-slate-500 font-medium">{total} ledger(s)</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Ledger Name</th>
                <th className="px-3 py-2.5 text-left font-semibold">Parent</th>
                <th className="px-3 py-2.5 text-left font-semibold">Primary Group</th>
                <th className="px-3 py-2.5 text-left font-semibold">GSTIN</th>
                <th className="px-3 py-2.5 text-right font-semibold">Opening Balance</th>
                <th className="px-3 py-2.5 text-right font-semibold">Closing Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                    Loading...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                    No ledgers found
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-3 py-2.5 font-medium text-slate-800">
                      <button
                        type="button"
                        onClick={() => openMovement(row)}
                        className="text-primary-700 hover:text-primary-800 underline decoration-dotted underline-offset-2"
                        title="Open ledger movement"
                      >
                        {row.name}
                      </button>
                    </td>
                    <td className="px-3 py-2.5">{row.parent || "-"}</td>
                    <td className="px-3 py-2.5">{row.primary_group || "-"}</td>
                    <td className="px-3 py-2.5 font-mono text-[11px]">{row.gstin || "-"}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.opening_balance)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.closing_balance)}</td>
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

      <LedgerMovementModal
        open={Boolean(selectedLedger)}
        loading={movementLoading}
        ledgerName={selectedLedger?.name || ""}
        totalRows={movementTotal}
        filters={movementFilters}
        onChangeFilters={setMovementFilters}
        onRun={() => {
          if (!selectedLedger) return;
          loadMovement(selectedLedger, movementFilters);
        }}
        meta={movementMeta}
        totals={movementTotals}
        rows={movementRows}
        onExportCurrentCsv={onExportMovementCurrentCsv}
        onExportCurrentExcel={onExportMovementCurrentExcel}
        onExportFullCsv={onExportMovementFullCsv}
        onExportFullExcel={onExportMovementFullExcel}
        onOpenVoucher={(voucherId) => {
          const returnTo = "/module/connectors/masters/ledgers";
          navigate(
            `/module/connectors/reports/day-book?page=1&from=${encodeURIComponent(movementFilters.date_from)}&to=${encodeURIComponent(
              movementFilters.date_to
            )}&open_voucher=${voucherId}&return_to=${encodeURIComponent(returnTo)}`
          );
        }}
        onClose={() => {
          setSelectedLedger(null);
          setMovementRows([]);
          setMovementTotal(0);
          setMovementMeta(null);
          setMovementTotals({
            debit_amount: 0,
            credit_amount: 0,
            net_movement: 0,
          });
        }}
      />
    </div>
  );
}

function LedgerMovementModal({
  open,
  loading,
  ledgerName,
  totalRows,
  filters,
  onChangeFilters,
  onRun,
  meta,
  totals,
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
  ledgerName: string;
  totalRows: number;
  filters: MovementFilters;
  onChangeFilters: (value: MovementFilters) => void;
  onRun: () => void;
  meta: LedgerMovementResponse["meta"] | null;
  totals: LedgerMovementResponse["totals"];
  rows: LedgerMovementRow[];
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

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[100]">
      <div className="absolute inset-0 bg-slate-900/45 backdrop-blur-[2px]" onClick={onClose} />
      <div className="absolute inset-[3%] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900 truncate">Ledger Movement</h3>
            <p className="text-xs text-slate-500 truncate">
              {ledgerName} {totalRows ? `(${formatNumber(totalRows)} rows)` : ""}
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
            label={`Opening (${meta ? formatDate(previousIsoDay(meta.date_from)) : "As On"})`}
            value={meta ? formatCurrency(meta.opening_balance) : "-"}
          />
          <Meta
            label="Period Debit"
            value={formatCurrency(totals.debit_amount)}
          />
          <Meta
            label="Period Credit"
            value={formatCurrency(totals.credit_amount)}
          />
          <Meta
            label="Net Movement"
            value={formatCurrency(totals.net_movement)}
          />
          <Meta
            label={`Closing (${meta ? formatDate(meta.date_to) : "As On"})`}
            value={meta ? formatCurrency(meta.closing_balance) : "-"}
          />
          <Meta
            label="Date Range"
            value={meta ? `${formatDate(meta.date_from)} to ${formatDate(meta.date_to)}` : "-"}
          />
        </div>

        <div className="flex-1 overflow-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider sticky top-0">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Date</th>
                <th className="px-3 py-2.5 text-left font-semibold">Voucher</th>
                <th className="px-3 py-2.5 text-left font-semibold">Type</th>
                <th className="px-3 py-2.5 text-left font-semibold">Party</th>
                <th className="px-3 py-2.5 text-left font-semibold">Reference</th>
                <th className="px-3 py-2.5 text-left font-semibold">Narration</th>
                <th className="px-3 py-2.5 text-right font-semibold">Debit</th>
                <th className="px-3 py-2.5 text-right font-semibold">Credit</th>
                <th className="px-3 py-2.5 text-right font-semibold">Running Balance</th>
                <th className="px-3 py-2.5 text-center font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-slate-400">
                    Loading movement...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-slate-400">
                    No ledger movements found.
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.line_id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5">{row.voucher_date ? formatDate(row.voucher_date) : "-"}</td>
                    <td className="px-3 py-2.5 text-primary-700">{row.voucher_number || "-"}</td>
                    <td className="px-3 py-2.5">{row.voucher_type || "-"}</td>
                    <td className="px-3 py-2.5">{row.party_name || "-"}</td>
                    <td className="px-3 py-2.5">{row.reference_number || "-"}</td>
                    <td className="px-3 py-2.5 max-w-[320px] truncate">{row.narration || "-"}</td>
                    <td className="px-3 py-2.5 text-right">{row.debit_amount ? formatCurrency(row.debit_amount) : "-"}</td>
                    <td className="px-3 py-2.5 text-right">{row.credit_amount ? formatCurrency(row.credit_amount) : "-"}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.running_balance)}</td>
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

