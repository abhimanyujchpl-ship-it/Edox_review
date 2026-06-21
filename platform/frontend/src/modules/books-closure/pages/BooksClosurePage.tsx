import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  BadgeCheck,
  Banknote,
  BarChart3,
  Check,
  ChevronRight,
  FileCheck2,
  FileSpreadsheet,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";

import api from "../../../lib/api";

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_BOOK_EVENT = "selected-book-id-change";

const TASK_STATUSES = [
  "Not Started",
  "In Progress",
  "Exception Found",
  "Adjustment Proposed",
  "Pending Review",
  "Reviewed",
  "Closed",
  "Reopened",
];

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const AREA_LABELS: Record<string, string> = {
  bank_reconciliation: "Bank Reconciliation",
  general_ledger_review: "General Ledger Review",
  journal_entry_review: "Journal Entry Review",
  month_end_accruals: "Month-End Accruals",
  provisions: "Provisions",
  prepaid_expenses: "Prepaid Expenses",
  fixed_asset_closure: "Fixed Asset Closure",
  receivables_review: "Receivables Review",
  payables_review: "Payables Review",
  expense_closure: "Expense Closure",
  statutory_compliance: "Statutory Compliance",
  exception_reports: "Exception Reports",
};

const REVIEW_ROUTE_TO_AREA: Record<string, string> = {
  "general-ledger": "general_ledger_review",
  journals: "journal_entry_review",
  accruals: "month_end_accruals",
  provisions: "provisions",
  prepaids: "prepaid_expenses",
  "fixed-assets": "fixed_asset_closure",
  receivables: "receivables_review",
  payables: "payables_review",
  expenses: "expense_closure",
  exceptions: "exception_reports",
};

type ClosurePeriod = {
  id: number;
  company_id: number;
  entity_book_id: number | null;
  period_year: number;
  period_month: number;
  period_quarter: number;
  status: string;
  notes?: string | null;
  closed_by?: string | null;
  closed_at?: string | null;
};

type ClosureTask = {
  id: number;
  closure_period_id: number;
  area_key: string;
  item_key: string;
  title: string;
  status: string;
  owner?: string | null;
  due_date?: string | null;
  is_required: boolean;
  is_waived: boolean;
  materiality_amount?: number | null;
  remarks?: string | null;
  source_module?: string | null;
  source_url?: string | null;
};

type Summary = {
  period: ClosurePeriod | null;
  tasks: ClosureTask[];
  status_counts: Record<string, number>;
  area_counts: Record<string, { total: number; closed: number; exceptions: number }>;
  metrics: {
    bank_accounts: number;
    bank_statements: number;
    unmatched_bank_lines: number;
    total_tasks: number;
    closed_tasks: number;
  };
};

type SummaryResponse = Partial<Omit<Summary, "metrics" | "area_counts">> & {
  area_counts?: Summary["area_counts"];
  metrics?: Partial<Summary["metrics"]>;
  periods?: ClosurePeriod[];
};

type MasterType = {
  key: string;
  label: string;
  hint: string;
};

type ClosureMaster = {
  id: number;
  master_type: string;
  code?: string | null;
  name: string;
  description?: string | null;
  is_active: boolean;
};

type LedgerOption = {
  id: number;
  name: string;
  parent?: string | null;
  primary_group?: string | null;
  closing_balance: number;
};

type BankAccount = {
  id: number;
  entity_book_id?: number | null;
  ledger_id?: number | null;
  ledger_name?: string | null;
  account_name: string;
  bank_name?: string | null;
  account_number?: string | null;
  ifsc?: string | null;
  branch_name?: string | null;
  account_type?: string | null;
  opening_balance?: number | null;
  is_active: boolean;
};

type BankStatement = {
  id: number;
  bank_account_id: number;
  period_year: number;
  period_month: number;
  file_name: string;
  status: string;
  total_lines: number;
  matched_lines: number;
  unmatched_lines: number;
  created_at?: string | null;
};

type BRSMatch = {
  id: number;
  status: string;
  match_type: string;
  confidence?: number | null;
  amount: number;
  extra?: {
    voucher_number?: string | null;
    voucher_date?: string | null;
    voucher_type?: string | null;
    party_name?: string | null;
    ledger_name?: string | null;
    amount?: number | null;
  };
};

type StatementLine = {
  id: number;
  transaction_date: string;
  narration?: string | null;
  reference?: string | null;
  cheque_number?: string | null;
  debit?: number | null;
  credit?: number | null;
  amount: number;
  balance?: number | null;
  match_status: string;
  matched_amount?: number | null;
  matches: BRSMatch[];
};

type ReportColumn = {
  key: string;
  label: string;
  type?: "amount" | "percent" | string;
};

type ClosureReport = {
  key: string;
  title: string;
  description: string;
  enabled: boolean;
  note?: string | null;
  summary: Record<string, unknown>;
  columns: ReportColumn[];
  rows: Record<string, unknown>[];
  page: number;
  page_size: number;
  total: number;
};

const REPORT_BY_ITEM_KEY: Record<string, string> = {
  general_ledger_review__suspense_transactions_list: "suspense_transactions",
  expense_closure__expense_variances: "expense_variances",
  expense_closure__cost_centre_missing_on_p_l_transactions: "cost_centre_missing_pnl",
  expense_closure__cost_centre_amount_mismatch_on_p_l_transactions: "cost_centre_mismatch_pnl",
  statutory_compliance__e_invoice_details_not_updated: "einvoice_missing",
  statutory_compliance__e_way_bill_details_not_updated: "ewaybill_missing",
  exception_reports__branch_balance_differences: "branch_balance_differences",
};

type Message = { type: "success" | "error" | "info"; text: string };

function readPositiveInt(key: string): number | null {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function useSelectedScope() {
  const [companyId, setCompanyId] = useState<number | null>(() => readPositiveInt(SELECTED_COMPANY_KEY));
  const [bookId, setBookId] = useState<number | null>(() => readPositiveInt(SELECTED_BOOK_KEY));

  useEffect(() => {
    const sync = () => {
      setCompanyId(readPositiveInt(SELECTED_COMPANY_KEY));
      setBookId(readPositiveInt(SELECTED_BOOK_KEY));
    };
    const onCompany = (event: Event) => {
      const detail = (event as CustomEvent<{ companyId?: number | null }>).detail;
      setCompanyId(typeof detail?.companyId === "number" ? detail.companyId : readPositiveInt(SELECTED_COMPANY_KEY));
    };
    const onBook = (event: Event) => {
      const detail = (event as CustomEvent<{ bookId?: number | null }>).detail;
      setBookId(typeof detail?.bookId === "number" ? detail.bookId : readPositiveInt(SELECTED_BOOK_KEY));
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, onCompany as EventListener);
    window.addEventListener(SELECTED_BOOK_EVENT, onBook as EventListener);
    window.addEventListener("storage", sync);
    window.addEventListener("focus", sync);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, onCompany as EventListener);
      window.removeEventListener(SELECTED_BOOK_EVENT, onBook as EventListener);
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", sync);
    };
  }, []);

  return { companyId, bookId };
}

function getErrorMessage(error: unknown, fallback: string): string {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (detail && typeof detail === "object" && "message" in detail) {
    return String((detail as { message?: unknown }).message || fallback);
  }
  return fallback;
}

function formatCurrency(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "-";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(Number(value));
}

function numberOrZero(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function buildAreaCounts(tasks: ClosureTask[], incoming?: Summary["area_counts"]): Summary["area_counts"] {
  const counts: Summary["area_counts"] = { ...(incoming || {}) };
  for (const areaKey of Object.keys(AREA_LABELS)) {
    counts[areaKey] = counts[areaKey] || { total: 0, closed: 0, exceptions: 0 };
  }

  for (const task of tasks) {
    const areaKey = task.area_key || "uncategorized";
    const current = counts[areaKey] || { total: 0, closed: 0, exceptions: 0 };
    counts[areaKey] = {
      total: current.total + 1,
      closed: current.closed + (["Closed", "Reviewed"].includes(task.status) ? 1 : 0),
      exceptions: current.exceptions + (task.status === "Exception Found" ? 1 : 0),
    };
  }

  return counts;
}

function normalizeSummary(payload: SummaryResponse | null | undefined): Summary {
  const tasks = Array.isArray(payload?.tasks) ? payload.tasks : [];
  const statusCounts = payload?.status_counts && typeof payload.status_counts === "object" ? payload.status_counts : {};
  const period = payload?.period || (Array.isArray(payload?.periods) ? payload.periods[0] || null : null);
  const metrics = payload?.metrics || {};

  return {
    period,
    tasks,
    status_counts: statusCounts,
    area_counts: buildAreaCounts(tasks, payload?.area_counts),
    metrics: {
      bank_accounts: numberOrZero(metrics.bank_accounts),
      bank_statements: numberOrZero(metrics.bank_statements),
      unmatched_bank_lines: numberOrZero(metrics.unmatched_bank_lines),
      total_tasks: numberOrZero(metrics.total_tasks) || tasks.length,
      closed_tasks: numberOrZero(metrics.closed_tasks) || tasks.filter((task) => ["Closed", "Reviewed"].includes(task.status)).length,
    },
  };
}

function reportKeyForTask(task: ClosureTask): string | null {
  return REPORT_BY_ITEM_KEY[task.item_key] || null;
}

function formatReportLabel(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .replace(/\bPct\b/g, "%")
    .replace(/\bTxns\b/g, "Txns");
}

function formatReportValue(value: unknown, type?: string): string {
  if (value === null || value === undefined || value === "") return "-";
  if (type === "amount") return formatCurrency(Number(value));
  if (type === "percent") return Number.isFinite(Number(value)) ? `${Number(value).toFixed(2)}%` : "-";
  if (typeof value === "number") return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function statusClass(status: string): string {
  if (status === "Closed" || status === "Reviewed" || status === "Matched" || status === "Confirmed") {
    return "bg-emerald-50 text-emerald-700 border-emerald-200";
  }
  if (status === "Exception Found" || status === "Rejected") {
    return "bg-red-50 text-red-700 border-red-200";
  }
  if (status === "Pending Review" || status === "Adjustment Proposed" || status === "Suggested") {
    return "bg-amber-50 text-amber-700 border-amber-200";
  }
  if (status === "In Progress" || status === "Partially Matched") {
    return "bg-blue-50 text-blue-700 border-blue-200";
  }
  return "bg-slate-50 text-slate-600 border-slate-200";
}

function messageClass(type: Message["type"]) {
  if (type === "success") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (type === "error") return "border-red-200 bg-red-50 text-red-700";
  return "border-blue-200 bg-blue-50 text-blue-700";
}

function currentSection(pathname: string): string {
  if (pathname.includes("/masters")) return "masters";
  if (pathname.includes("/bank-reconciliation")) return "bank-reconciliation";
  if (pathname.includes("/compliance")) return "compliance";
  if (pathname.includes("/closure")) return "closure";
  const reviewMatch = pathname.match(/\/reviews\/([^/]+)/);
  if (reviewMatch) return reviewMatch[1];
  return "dashboard";
}

function areaFromSection(section: string): string | null {
  if (section === "bank-reconciliation") return "bank_reconciliation";
  if (section === "compliance") return "statutory_compliance";
  return REVIEW_ROUTE_TO_AREA[section] || null;
}

export default function BooksClosurePage() {
  const location = useLocation();
  const section = currentSection(location.pathname);
  const selectedArea = areaFromSection(section);
  const { companyId, bookId } = useSelectedScope();
  const today = new Date();
  const [periodYear, setPeriodYear] = useState(today.getFullYear());
  const [periodMonth, setPeriodMonth] = useState(today.getMonth() + 1);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  const period = summary?.period || null;
  const tasks = summary?.tasks || [];
  const visibleTasks = selectedArea ? tasks.filter((task) => task.area_key === selectedArea) : tasks;
  const completion = summary?.metrics?.total_tasks
    ? Math.round((summary.metrics.closed_tasks / summary.metrics.total_tasks) * 100)
    : 0;

  const apiParams = useMemo(
    () => ({
      company_id: companyId,
      entity_book_id: bookId || undefined,
      period_year: periodYear,
      period_month: periodMonth,
    }),
    [bookId, companyId, periodMonth, periodYear],
  );

  const loadSummary = useCallback(async () => {
    if (!companyId) {
      setSummary(null);
      return;
    }
    setLoading(true);
    try {
      const response = await api.get<SummaryResponse>("/books-closure/summary", { params: apiParams });
      setSummary(normalizeSummary(response.data));
    } catch (error) {
      setMessage({ type: "error", text: getErrorMessage(error, "Failed to load Books Closure summary.") });
    } finally {
      setLoading(false);
    }
  }, [apiParams, companyId]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  async function ensurePeriod() {
    if (!companyId) return;
    setMessage(null);
    try {
      await api.post("/books-closure/periods/ensure", {
        company_id: companyId,
        entity_book_id: bookId,
        period_year: periodYear,
        period_month: periodMonth,
      });
      setMessage({ type: "success", text: "Closure month created with default tasks." });
      await loadSummary();
    } catch (error) {
      setMessage({ type: "error", text: getErrorMessage(error, "Failed to create closure month.") });
    }
  }

  async function updateTask(task: ClosureTask, patch: Partial<ClosureTask>) {
    try {
      const response = await api.patch<ClosureTask>(`/books-closure/tasks/${task.id}`, patch);
      setSummary((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tasks: prev.tasks.map((item) => (item.id === task.id ? response.data : item)),
        };
      });
      await loadSummary();
    } catch (error) {
      setMessage({ type: "error", text: getErrorMessage(error, "Failed to update closure task.") });
    }
  }

  async function closeMonth() {
    if (!period) return;
    try {
      await api.post(`/books-closure/periods/${period.id}/close`);
      setMessage({ type: "success", text: "Month closed." });
      await loadSummary();
    } catch (error) {
      setMessage({ type: "error", text: getErrorMessage(error, "Month cannot be closed yet.") });
    }
  }

  async function closeQuarter() {
    if (!companyId) return;
    try {
      await api.post("/books-closure/quarters/close", null, {
        params: {
          company_id: companyId,
          entity_book_id: bookId || undefined,
          period_year: periodYear,
          period_quarter: Math.floor((periodMonth - 1) / 3) + 1,
        },
      });
      setMessage({ type: "success", text: "Quarter is ready as closed." });
    } catch (error) {
      setMessage({ type: "error", text: getErrorMessage(error, "Quarter cannot close until all three months are closed.") });
    }
  }

  if (!companyId) {
    return (
      <div className="max-w-5xl">
        <div className="border border-amber-200 bg-amber-50 text-amber-800 rounded-lg px-4 py-3 text-sm">
          Select an entity from the top bar to start Books Closure.
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Books Closure</h1>
          <p className="text-xs text-slate-500">Entity-level monthly close with quarterly roll-up after month closure.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={periodMonth}
            onChange={(event) => setPeriodMonth(Number(event.target.value))}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700"
          >
            {MONTHS.map((month, index) => (
              <option key={month} value={index + 1}>
                {month}
              </option>
            ))}
          </select>
          <input
            type="number"
            value={periodYear}
            onChange={(event) => setPeriodYear(Number(event.target.value) || today.getFullYear())}
            className="h-9 w-24 rounded-lg border border-slate-200 px-3 text-xs text-slate-700"
          />
          <button
            onClick={loadSummary}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          {!period && (
            <button
              onClick={ensurePeriod}
              className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              Create Month
            </button>
          )}
        </div>
      </div>

      {message && <div className={`rounded-lg border px-3 py-2 text-xs ${messageClass(message.type)}`}>{message.text}</div>}

      {loading && (
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-500 inline-flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          Loading closure data
        </div>
      )}

      {section === "masters" ? (
        <MastersPanel companyId={companyId} bookId={bookId} setMessage={setMessage} />
      ) : section === "bank-reconciliation" ? (
        <BankReconciliationPanel
          companyId={companyId}
          bookId={bookId}
          periodYear={periodYear}
          periodMonth={periodMonth}
          setMessage={setMessage}
          reloadSummary={loadSummary}
        />
      ) : section === "closure" ? (
        <ClosurePanel
          period={period}
          summary={summary}
          completion={completion}
          ensurePeriod={ensurePeriod}
          closeMonth={closeMonth}
          closeQuarter={closeQuarter}
        />
      ) : section === "dashboard" ? (
        <DashboardPanel summary={summary} completion={completion} tasks={tasks} />
      ) : (
        <TaskReviewPanel
          areaKey={selectedArea}
          tasks={visibleTasks}
          updateTask={updateTask}
          periodExists={Boolean(period)}
          ensurePeriod={ensurePeriod}
          companyId={companyId}
          bookId={bookId}
          periodYear={periodYear}
          periodMonth={periodMonth}
          setMessage={setMessage}
        />
      )}
    </div>
  );
}

function DashboardPanel({
  summary,
  completion,
  tasks,
}: {
  summary: Summary | null;
  completion: number;
  tasks: ClosureTask[];
}) {
  const metrics = summary?.metrics;
  const openExceptions = tasks.filter((task) => task.status === "Exception Found").length;
  const actionLinks = [
    { to: "/module/finance-reporting/books-review", label: "Books Review" },
    { to: "/module/finance-reporting/general-mis-fin/adjustments", label: "Adjustments" },
    { to: "/module/finance-reporting/general-mis-fin/schedules", label: "Schedules" },
    { to: "/module/compliance/gst/dashboard", label: "GST" },
    { to: "/module/compliance/tds/landing", label: "TDS" },
    { to: "/module/tracker/masters/dashboard", label: "Tracker" },
  ];

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-4">
        <MetricCard label="Completion" value={`${completion}%`} hint={`${metrics?.closed_tasks || 0}/${metrics?.total_tasks || 0} tasks closed`} />
        <MetricCard label="Open Exceptions" value={openExceptions} hint="Tasks marked exception" />
        <MetricCard label="Bank Statements" value={metrics?.bank_statements || 0} hint={`${metrics?.unmatched_bank_lines || 0} unmatched lines`} />
        <MetricCard label="Bank Accounts" value={metrics?.bank_accounts || 0} hint="Active bank masters" />
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Area Progress</h2>
            <p className="text-xs text-slate-500">Closure status by work area.</p>
          </div>
          <span className={`rounded-full border px-2.5 py-1 text-xs ${statusClass(summary?.period?.status || "Not Started")}`}>
            {summary?.period?.status || "Not Started"}
          </span>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {Object.entries(AREA_LABELS).map(([key, label]) => {
            const counts = summary?.area_counts?.[key] || { total: 0, closed: 0, exceptions: 0 };
            const pct = counts.total ? Math.round((counts.closed / counts.total) * 100) : 0;
            return (
              <Link
                key={key}
                to={key === "bank_reconciliation" ? "/module/books-closure/bank-reconciliation" : key === "statutory_compliance" ? "/module/books-closure/compliance" : `/module/books-closure/reviews/${routeForArea(key)}`}
                className="rounded-lg border border-slate-200 px-3 py-3 hover:border-slate-300 hover:bg-slate-50"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-800">{label}</p>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>
                <div className="mt-2 h-1.5 rounded-full bg-slate-100">
                  <div className="h-1.5 rounded-full bg-slate-900" style={{ width: `${pct}%` }} />
                </div>
                <p className="mt-2 text-[11px] text-slate-500">
                  {counts.closed}/{counts.total} closed{counts.exceptions ? `, ${counts.exceptions} exception` : ""}
                </p>
              </Link>
            );
          })}
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">Connected Workflows</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {actionLinks.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <Link2 className="w-3.5 h-3.5" />
              {item.label}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

function routeForArea(areaKey: string) {
  const found = Object.entries(REVIEW_ROUTE_TO_AREA).find(([, area]) => area === areaKey);
  return found?.[0] || "general-ledger";
}

function MetricCard({ label, value, hint }: { label: string; value: string | number; hint: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-900">{value}</p>
      <p className="mt-1 text-[11px] text-slate-500">{hint}</p>
    </div>
  );
}

function ClosureReportPanel({
  report,
  loading,
  onClose,
}: {
  report: ClosureReport | null;
  loading: boolean;
  onClose: () => void;
}) {
  const summaryEntries = Object.entries(report?.summary || {}).slice(0, 6);
  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <div className="border-b border-slate-100 px-4 py-3 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{report?.title || "Closure Report"}</h3>
          <p className="text-xs text-slate-500">{report?.description || "Loading report data."}</p>
          {report?.note && <p className="mt-1 text-[11px] text-amber-700">{report.note}</p>}
        </div>
        <button onClick={onClose} className="h-7 w-7 rounded border border-slate-200 text-slate-500 hover:bg-slate-50 inline-flex items-center justify-center">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      {loading ? (
        <div className="px-4 py-8 text-xs text-slate-500 inline-flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          Loading report
        </div>
      ) : report ? (
        <>
          <div className="grid gap-2 px-4 py-3 sm:grid-cols-2 lg:grid-cols-3">
            {summaryEntries.map(([key, value]) => (
              <div key={key} className="rounded-lg border border-slate-100 px-3 py-2">
                <p className="text-[11px] text-slate-500">{formatReportLabel(key)}</p>
                <p className="mt-0.5 text-sm font-semibold text-slate-900">{formatReportValue(value)}</p>
              </div>
            ))}
            {summaryEntries.length === 0 && <p className="text-xs text-slate-500">No summary metrics available.</p>}
          </div>
          <div className="overflow-x-auto border-t border-slate-100">
            <table className="min-w-full divide-y divide-slate-100 text-xs">
              <thead className="bg-slate-50 text-left text-slate-500">
                <tr>
                  {report.columns.map((column) => (
                    <th key={column.key} className="px-3 py-2 font-medium whitespace-nowrap">
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.rows.map((row, index) => (
                  <tr key={index} className="align-top">
                    {report.columns.map((column) => (
                      <td
                        key={column.key}
                        className={`px-3 py-2 ${column.type === "amount" || column.type === "percent" ? "text-right tabular-nums" : "text-slate-700"}`}
                      >
                        <span className={column.key === "narration" ? "block min-w-72 max-w-lg" : "whitespace-nowrap"}>
                          {formatReportValue(row[column.key], column.type)}
                        </span>
                      </td>
                    ))}
                  </tr>
                ))}
                {report.rows.length === 0 && (
                  <tr>
                    <td className="px-3 py-6 text-center text-slate-500" colSpan={Math.max(report.columns.length, 1)}>
                      No exceptions found for this report.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
            Showing {report.rows.length} of {report.total} rows.
          </div>
        </>
      ) : null}
    </div>
  );
}

function TaskReviewPanel({
  areaKey,
  tasks,
  updateTask,
  periodExists,
  ensurePeriod,
  companyId,
  bookId,
  periodYear,
  periodMonth,
  setMessage,
}: {
  areaKey: string | null;
  tasks: ClosureTask[];
  updateTask: (task: ClosureTask, patch: Partial<ClosureTask>) => Promise<void>;
  periodExists: boolean;
  ensurePeriod: () => Promise<void>;
  companyId?: number | null;
  bookId?: number | null;
  periodYear?: number;
  periodMonth?: number;
  setMessage?: (message: Message | null) => void;
}) {
  const title = areaKey ? AREA_LABELS[areaKey] || "Closure Review" : "Closure Review";
  const [activeReportKey, setActiveReportKey] = useState<string | null>(null);
  const [report, setReport] = useState<ClosureReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);

  useEffect(() => {
    setActiveReportKey(null);
    setReport(null);
  }, [areaKey, bookId, companyId, periodMonth, periodYear]);

  async function loadTaskReport(task: ClosureTask) {
    const reportKey = reportKeyForTask(task);
    if (!reportKey || !companyId || !periodYear || !periodMonth) return;
    if (activeReportKey === reportKey && report) {
      setActiveReportKey(null);
      setReport(null);
      return;
    }
    setReportLoading(true);
    setActiveReportKey(reportKey);
    try {
      const response = await api.get<ClosureReport>(`/books-closure/reports/${reportKey}`, {
        params: {
          company_id: companyId,
          entity_book_id: bookId || undefined,
          period_year: periodYear,
          period_month: periodMonth,
          page_size: 200,
        },
      });
      setReport(response.data);
    } catch (error) {
      setReport(null);
      setMessage?.({ type: "error", text: getErrorMessage(error, "Failed to load closure report.") });
    } finally {
      setReportLoading(false);
    }
  }

  if (!periodExists) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        <p className="mt-1 text-xs text-slate-500">Create the closure month before updating task statuses.</p>
        <button
          onClick={ensurePeriod}
          className="mt-4 h-9 px-3 rounded-lg bg-slate-900 text-white text-xs font-medium inline-flex items-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" />
          Create Month
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {(report || reportLoading) && (
        <ClosureReportPanel
          report={report}
          loading={reportLoading}
          onClose={() => {
            setActiveReportKey(null);
            setReport(null);
          }}
        />
      )}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500">Update status, owner, waiver, and notes for each closure item.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-100 text-xs">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">Item</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Owner</th>
                <th className="px-3 py-2 font-medium">Source</th>
                <th className="px-3 py-2 font-medium">Report</th>
                <th className="px-3 py-2 font-medium">Waive</th>
                <th className="px-3 py-2 font-medium">Remarks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tasks.map((task) => {
                const reportKey = reportKeyForTask(task);
                return (
                  <tr key={task.id} className="align-top">
                    <td className="px-3 py-2">
                      <p className="font-medium text-slate-800">{task.title}</p>
                      <p className="text-[11px] text-slate-400">{AREA_LABELS[task.area_key] || task.area_key}</p>
                    </td>
                    <td className="px-3 py-2">
                      <select
                        value={task.status}
                        onChange={(event) => updateTask(task, { status: event.target.value })}
                        className={`h-8 rounded-lg border px-2 text-xs ${statusClass(task.status)}`}
                      >
                        {TASK_STATUSES.map((status) => (
                          <option key={status} value={status}>
                            {status}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2">
                      <input
                        value={task.owner || ""}
                        onChange={(event) => updateTask(task, { owner: event.target.value })}
                        className="h-8 w-36 rounded-lg border border-slate-200 px-2 text-xs"
                        placeholder="Owner"
                      />
                    </td>
                    <td className="px-3 py-2 text-slate-500">{task.source_module || "-"}</td>
                    <td className="px-3 py-2">
                      {reportKey ? (
                        <button
                          onClick={() => loadTaskReport(task)}
                          disabled={reportLoading && activeReportKey === reportKey}
                          className={`h-7 px-2 rounded border text-[11px] inline-flex items-center gap-1 disabled:opacity-60 ${
                            activeReportKey === reportKey
                              ? "border-slate-900 bg-slate-900 text-white"
                              : "border-slate-200 text-slate-600 hover:bg-slate-50"
                          }`}
                        >
                          {reportLoading && activeReportKey === reportKey ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <BarChart3 className="w-3 h-3" />
                          )}
                          View
                        </button>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        checked={task.is_waived}
                        onChange={(event) => updateTask(task, { is_waived: event.target.checked })}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        value={task.remarks || ""}
                        onChange={(event) => updateTask(task, { remarks: event.target.value })}
                        className="h-8 w-56 rounded-lg border border-slate-200 px-2 text-xs"
                        placeholder="Notes"
                      />
                    </td>
                  </tr>
                );
              })}
              {tasks.length === 0 && (
                <tr>
                  <td className="px-3 py-6 text-center text-slate-500" colSpan={7}>
                    No closure tasks found for this area.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function MastersPanel({
  companyId,
  bookId,
  setMessage,
}: {
  companyId: number;
  bookId: number | null;
  setMessage: (message: Message | null) => void;
}) {
  const [masterTypes, setMasterTypes] = useState<MasterType[]>([]);
  const [masters, setMasters] = useState<ClosureMaster[]>([]);
  const [ledgerOptions, setLedgerOptions] = useState<LedgerOption[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [masterForm, setMasterForm] = useState({ master_type: "checklist_template", code: "", name: "", description: "" });
  const [bankForm, setBankForm] = useState({
    ledger_id: "",
    ledger_name: "",
    account_name: "",
    bank_name: "",
    account_number: "",
    ifsc: "",
    branch_name: "",
    account_type: "",
  });

  const loadMasters = useCallback(async () => {
    const [typesRes, mastersRes, ledgersRes, banksRes] = await Promise.all([
      api.get<MasterType[]>("/books-closure/master-types"),
      api.get<ClosureMaster[]>("/books-closure/masters", { params: { company_id: companyId, entity_book_id: bookId || undefined } }),
      api.get<LedgerOption[]>("/books-closure/ledger-options", { params: { company_id: companyId, bank_only: true } }),
      api.get<BankAccount[]>("/books-closure/bank-accounts", { params: { company_id: companyId, entity_book_id: bookId || undefined } }),
    ]);
    setMasterTypes(typesRes.data || []);
    setMasters(mastersRes.data || []);
    setLedgerOptions(ledgersRes.data || []);
    setBankAccounts(banksRes.data || []);
  }, [bookId, companyId]);

  useEffect(() => {
    loadMasters().catch((error) => setMessage({ type: "error", text: getErrorMessage(error, "Failed to load closure masters.") }));
  }, [loadMasters, setMessage]);

  async function saveMaster() {
    if (!masterForm.name.trim()) {
      setMessage({ type: "error", text: "Master name is required." });
      return;
    }
    try {
      await api.post("/books-closure/masters", {
        company_id: companyId,
        entity_book_id: bookId,
        ...masterForm,
        config: {},
        is_active: true,
      });
      setMasterForm((prev) => ({ ...prev, code: "", name: "", description: "" }));
      setMessage({ type: "success", text: "Closure master created." });
      await loadMasters();
    } catch (error) {
      setMessage({ type: "error", text: getErrorMessage(error, "Failed to save closure master.") });
    }
  }

  async function saveBankAccount() {
    if (!bankForm.account_name.trim()) {
      setMessage({ type: "error", text: "Account name is required." });
      return;
    }
    const selectedLedger = ledgerOptions.find((item) => String(item.id) === bankForm.ledger_id);
    try {
      await api.post("/books-closure/bank-accounts", {
        company_id: companyId,
        entity_book_id: bookId,
        ledger_id: bankForm.ledger_id ? Number(bankForm.ledger_id) : null,
        ledger_name: selectedLedger?.name || bankForm.ledger_name || null,
        account_name: bankForm.account_name,
        bank_name: bankForm.bank_name || null,
        account_number: bankForm.account_number || null,
        ifsc: bankForm.ifsc || null,
        branch_name: bankForm.branch_name || null,
        account_type: bankForm.account_type || null,
        is_active: true,
      });
      setBankForm({ ledger_id: "", ledger_name: "", account_name: "", bank_name: "", account_number: "", ifsc: "", branch_name: "", account_type: "" });
      setMessage({ type: "success", text: "Bank account master saved." });
      await loadMasters();
    } catch (error) {
      setMessage({ type: "error", text: getErrorMessage(error, "Failed to save bank account.") });
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Shared Masters</h2>
            <p className="text-xs text-slate-500">Groups, entities, branches, GSTINs, and books remain editable in the canonical master screen.</p>
          </div>
          <Link to="/module/connectors/companies" className="h-8 px-3 rounded-lg bg-slate-900 text-white text-xs inline-flex items-center gap-1.5">
            <Link2 className="w-3.5 h-3.5" />
            Open Canonical Masters
          </Link>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-slate-900">Closure-Specific Masters</h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <select
              value={masterForm.master_type}
              onChange={(event) => setMasterForm((prev) => ({ ...prev, master_type: event.target.value }))}
              className="h-9 rounded-lg border border-slate-200 px-2 text-xs"
            >
              {masterTypes.map((type) => (
                <option key={type.key} value={type.key}>
                  {type.label}
                </option>
              ))}
            </select>
            <input
              value={masterForm.code}
              onChange={(event) => setMasterForm((prev) => ({ ...prev, code: event.target.value }))}
              className="h-9 rounded-lg border border-slate-200 px-2 text-xs"
              placeholder="Code"
            />
            <input
              value={masterForm.name}
              onChange={(event) => setMasterForm((prev) => ({ ...prev, name: event.target.value }))}
              className="h-9 rounded-lg border border-slate-200 px-2 text-xs sm:col-span-2"
              placeholder="Name"
            />
            <input
              value={masterForm.description}
              onChange={(event) => setMasterForm((prev) => ({ ...prev, description: event.target.value }))}
              className="h-9 rounded-lg border border-slate-200 px-2 text-xs sm:col-span-2"
              placeholder="Description"
            />
          </div>
          <button onClick={saveMaster} className="mt-3 h-9 px-3 rounded-lg bg-slate-900 text-white text-xs inline-flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            Add Master
          </button>
          <div className="mt-4 space-y-2">
            {masters.slice(0, 10).map((item) => (
              <div key={item.id} className="rounded-lg border border-slate-100 px-3 py-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium text-slate-800">{item.name}</p>
                  <span className="text-[11px] text-slate-500">{item.master_type.replace(/_/g, " ")}</span>
                </div>
                <p className="text-[11px] text-slate-500">{item.description || item.code || "-"}</p>
              </div>
            ))}
            {masters.length === 0 && <p className="text-xs text-slate-500">No closure-specific masters yet.</p>}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-slate-900">Bank Account Master</h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <select
              value={bankForm.ledger_id}
              onChange={(event) => {
                const ledger = ledgerOptions.find((item) => String(item.id) === event.target.value);
                setBankForm((prev) => ({
                  ...prev,
                  ledger_id: event.target.value,
                  ledger_name: ledger?.name || "",
                  account_name: prev.account_name || ledger?.name || "",
                }));
              }}
              className="h-9 rounded-lg border border-slate-200 px-2 text-xs sm:col-span-2"
            >
              <option value="">Select linked bank ledger</option>
              {ledgerOptions.map((ledger) => (
                <option key={ledger.id} value={ledger.id}>
                  {ledger.name}
                </option>
              ))}
            </select>
            <input value={bankForm.account_name} onChange={(event) => setBankForm((prev) => ({ ...prev, account_name: event.target.value }))} className="h-9 rounded-lg border border-slate-200 px-2 text-xs" placeholder="Account name" />
            <input value={bankForm.bank_name} onChange={(event) => setBankForm((prev) => ({ ...prev, bank_name: event.target.value }))} className="h-9 rounded-lg border border-slate-200 px-2 text-xs" placeholder="Bank name" />
            <input value={bankForm.account_number} onChange={(event) => setBankForm((prev) => ({ ...prev, account_number: event.target.value }))} className="h-9 rounded-lg border border-slate-200 px-2 text-xs" placeholder="Account number" />
            <input value={bankForm.ifsc} onChange={(event) => setBankForm((prev) => ({ ...prev, ifsc: event.target.value.toUpperCase() }))} className="h-9 rounded-lg border border-slate-200 px-2 text-xs" placeholder="IFSC" />
            <input value={bankForm.branch_name} onChange={(event) => setBankForm((prev) => ({ ...prev, branch_name: event.target.value }))} className="h-9 rounded-lg border border-slate-200 px-2 text-xs" placeholder="Branch" />
            <input value={bankForm.account_type} onChange={(event) => setBankForm((prev) => ({ ...prev, account_type: event.target.value }))} className="h-9 rounded-lg border border-slate-200 px-2 text-xs" placeholder="Account type" />
          </div>
          <button onClick={saveBankAccount} className="mt-3 h-9 px-3 rounded-lg bg-slate-900 text-white text-xs inline-flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            Add Bank
          </button>
          <div className="mt-4 space-y-2">
            {bankAccounts.map((account) => (
              <div key={account.id} className="rounded-lg border border-slate-100 px-3 py-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium text-slate-800">{account.account_name}</p>
                  <span className="text-[11px] text-slate-500">{account.ledger_name || "No linked ledger"}</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  {[account.bank_name, account.account_number, account.ifsc].filter(Boolean).join(" | ") || "-"}
                </p>
              </div>
            ))}
            {bankAccounts.length === 0 && <p className="text-xs text-slate-500">No bank accounts configured.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

function BankReconciliationPanel({
  companyId,
  bookId,
  periodYear,
  periodMonth,
  setMessage,
  reloadSummary,
}: {
  companyId: number;
  bookId: number | null;
  periodYear: number;
  periodMonth: number;
  setMessage: (message: Message | null) => void;
  reloadSummary: () => Promise<void>;
}) {
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [statements, setStatements] = useState<BankStatement[]>([]);
  const [selectedBankId, setSelectedBankId] = useState("");
  const [selectedStatementId, setSelectedStatementId] = useState<number | null>(null);
  const [statementLines, setStatementLines] = useState<StatementLine[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [dateToleranceDays, setDateToleranceDays] = useState(3);
  const [uploading, setUploading] = useState(false);

  const loadBRS = useCallback(async () => {
    const [accountsRes, statementsRes] = await Promise.all([
      api.get<BankAccount[]>("/books-closure/bank-accounts", { params: { company_id: companyId, entity_book_id: bookId || undefined } }),
      api.get<BankStatement[]>("/books-closure/bank-statements", {
        params: { company_id: companyId, entity_book_id: bookId || undefined, period_year: periodYear, period_month: periodMonth },
      }),
    ]);
    setBankAccounts(accountsRes.data || []);
    setStatements(statementsRes.data || []);
    if (!selectedBankId && accountsRes.data?.[0]) setSelectedBankId(String(accountsRes.data[0].id));
  }, [bookId, companyId, periodMonth, periodYear, selectedBankId]);

  useEffect(() => {
    loadBRS().catch((error) => setMessage({ type: "error", text: getErrorMessage(error, "Failed to load BRS data.") }));
  }, [loadBRS, setMessage]);

  async function loadLines(statementId: number) {
    setSelectedStatementId(statementId);
    const response = await api.get<StatementLine[]>(`/books-closure/bank-statements/${statementId}/lines`);
    setStatementLines(response.data || []);
  }

  async function uploadStatement() {
    if (!selectedBankId || !file) {
      setMessage({ type: "error", text: "Select bank account and statement file." });
      return;
    }
    const form = new FormData();
    form.append("company_id", String(companyId));
    form.append("bank_account_id", selectedBankId);
    if (bookId) form.append("entity_book_id", String(bookId));
    form.append("period_year", String(periodYear));
    form.append("period_month", String(periodMonth));
    form.append("date_tolerance_days", String(dateToleranceDays));
    form.append("file", file);
    setUploading(true);
    try {
      const response = await api.post<{ statement: BankStatement; suggestions_created: number }>("/books-closure/bank-statements/upload", form);
      setMessage({ type: "success", text: `Statement uploaded. ${response.data.suggestions_created} match suggestions created.` });
      setFile(null);
      await loadBRS();
      await reloadSummary();
      await loadLines(response.data.statement.id);
    } catch (error) {
      setMessage({ type: "error", text: getErrorMessage(error, "Failed to upload bank statement.") });
    } finally {
      setUploading(false);
    }
  }

  async function setMatchStatus(matchId: number, status: "Confirmed" | "Rejected") {
    try {
      await api.patch(`/books-closure/brs-matches/${matchId}`, null, { params: { status } });
      if (selectedStatementId) await loadLines(selectedStatementId);
      await loadBRS();
      await reloadSummary();
    } catch (error) {
      setMessage({ type: "error", text: getErrorMessage(error, "Failed to update BRS match.") });
    }
  }

  async function rerunAutoMatch(statementId: number) {
    try {
      await api.post(`/books-closure/bank-statements/${statementId}/auto-match`, null, {
        params: { date_tolerance_days: dateToleranceDays },
      });
      await loadLines(statementId);
      await loadBRS();
      setMessage({ type: "success", text: "Auto-match completed." });
    } catch (error) {
      setMessage({ type: "error", text: getErrorMessage(error, "Auto-match failed.") });
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Bank Statement Upload</h2>
            <p className="text-xs text-slate-500">CSV and XLSX are supported. Date tolerance is user controlled.</p>
          </div>
          <Link to="/module/books-closure/masters" className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50">
            Bank Master
          </Link>
        </div>
        <div className="mt-3 grid gap-2 md:grid-cols-5">
          <select value={selectedBankId} onChange={(event) => setSelectedBankId(event.target.value)} className="h-9 rounded-lg border border-slate-200 px-2 text-xs md:col-span-2">
            <option value="">Select bank account</option>
            {bankAccounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.account_name}
              </option>
            ))}
          </select>
          <input type="number" min={0} max={30} value={dateToleranceDays} onChange={(event) => setDateToleranceDays(Number(event.target.value) || 0)} className="h-9 rounded-lg border border-slate-200 px-2 text-xs" />
          <input type="file" accept=".csv,.xlsx" onChange={(event) => setFile(event.target.files?.[0] || null)} className="h-9 rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
          <button onClick={uploadStatement} disabled={uploading} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-60">
            {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            Upload
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Statements</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-100 text-xs">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">File</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Lines</th>
                <th className="px-3 py-2 font-medium">Unmatched</th>
                <th className="px-3 py-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {statements.map((statement) => (
                <tr key={statement.id}>
                  <td className="px-3 py-2 font-medium text-slate-800">{statement.file_name}</td>
                  <td className="px-3 py-2">
                    <span className={`rounded-full border px-2 py-1 ${statusClass(statement.status)}`}>{statement.status}</span>
                  </td>
                  <td className="px-3 py-2">{statement.matched_lines}/{statement.total_lines}</td>
                  <td className="px-3 py-2">{statement.unmatched_lines}</td>
                  <td className="px-3 py-2">
                    <div className="flex gap-2">
                      <button onClick={() => loadLines(statement.id)} className="h-7 px-2 rounded border border-slate-200 text-slate-600 hover:bg-slate-50">View</button>
                      <button onClick={() => rerunAutoMatch(statement.id)} className="h-7 px-2 rounded border border-slate-200 text-slate-600 hover:bg-slate-50">Auto-match</button>
                    </div>
                  </td>
                </tr>
              ))}
              {statements.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-slate-500">No statements uploaded for this month.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedStatementId && (
        <div className="rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-100 px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-900">Statement Lines</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-xs">
              <thead className="bg-slate-50 text-left text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="px-3 py-2 font-medium">Narration</th>
                  <th className="px-3 py-2 font-medium">Amount</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Matches</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {statementLines.map((line) => (
                  <tr key={line.id} className="align-top">
                    <td className="px-3 py-2 text-slate-600">{line.transaction_date}</td>
                    <td className="px-3 py-2">
                      <p className="max-w-md font-medium text-slate-800">{line.narration || "-"}</p>
                      <p className="text-[11px] text-slate-400">{[line.reference, line.cheque_number].filter(Boolean).join(" | ")}</p>
                    </td>
                    <td className="px-3 py-2 text-right font-medium text-slate-800">{formatCurrency(line.amount)}</td>
                    <td className="px-3 py-2">
                      <span className={`rounded-full border px-2 py-1 ${statusClass(line.match_status)}`}>{line.match_status}</span>
                    </td>
                    <td className="px-3 py-2">
                      <div className="space-y-1">
                        {line.matches.map((match) => (
                          <div key={match.id} className="rounded border border-slate-100 px-2 py-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-700">
                                {match.extra?.voucher_number || "Voucher"} - {match.extra?.ledger_name || "-"}
                              </span>
                              <span className="text-[11px] text-slate-400">{match.confidence ? `${match.confidence}%` : match.match_type}</span>
                            </div>
                            <div className="mt-1 flex gap-1">
                              {match.status !== "Confirmed" && (
                                <button onClick={() => setMatchStatus(match.id, "Confirmed")} className="h-6 px-2 rounded bg-emerald-50 text-emerald-700 inline-flex items-center gap-1">
                                  <Check className="w-3 h-3" />
                                  Accept
                                </button>
                              )}
                              {match.status !== "Rejected" && (
                                <button onClick={() => setMatchStatus(match.id, "Rejected")} className="h-6 px-2 rounded bg-red-50 text-red-700 inline-flex items-center gap-1">
                                  <X className="w-3 h-3" />
                                  Reject
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                        {line.matches.length === 0 && <span className="text-slate-400">No match suggestion</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function ClosurePanel({
  period,
  summary,
  completion,
  ensurePeriod,
  closeMonth,
  closeQuarter,
}: {
  period: ClosurePeriod | null;
  summary: Summary | null;
  completion: number;
  ensurePeriod: () => Promise<void>;
  closeMonth: () => Promise<void>;
  closeQuarter: () => Promise<void>;
}) {
  const openRequired = (summary?.tasks || []).filter(
    (task) => task.is_required && !task.is_waived && !["Closed", "Reviewed"].includes(task.status),
  );
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Month Close Control</h2>
            <p className="text-xs text-slate-500">Month close is allowed only after required tasks are closed or waived.</p>
          </div>
          <span className={`rounded-full border px-2.5 py-1 text-xs ${statusClass(period?.status || "Not Started")}`}>
            {period?.status || "Not Started"}
          </span>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <MetricCard label="Completion" value={`${completion}%`} hint="Task closure progress" />
          <MetricCard label="Open Required" value={openRequired.length} hint="Must close or waive before month close" />
          <MetricCard label="Unmatched Bank Lines" value={summary?.metrics?.unmatched_bank_lines || 0} hint="From uploaded statements" />
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {!period ? (
            <button onClick={ensurePeriod} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs inline-flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5" />
              Create Month
            </button>
          ) : (
            <button onClick={closeMonth} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs inline-flex items-center gap-1.5">
              <BadgeCheck className="w-3.5 h-3.5" />
              Close Month
            </button>
          )}
          <button onClick={closeQuarter} className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1.5">
            <FileCheck2 className="w-3.5 h-3.5" />
            Close Quarter
          </button>
        </div>
      </div>

      <TaskReviewPanel
        areaKey={null}
        tasks={openRequired}
        updateTask={async () => undefined}
        periodExists={Boolean(period)}
        ensurePeriod={ensurePeriod}
      />
    </div>
  );
}
