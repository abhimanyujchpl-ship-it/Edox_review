import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import api from "../../../lib/api";
import CompaniesPage from "../../connectors/pages/CompaniesPage";

type Primitive = string | number | boolean | null;
type TableRow = Record<string, Primitive>;
type JsonRecord = Record<string, unknown>;

type GstFinancialYear = {
  id: number;
  name: string;
  is_active?: boolean;
  year_start?: string;
  year_end?: string;
};

type GstContext = {
  workspaceId: number | null;
  clientId: number | null;
  workspaceName: string;
  clientName: string;
  activeFinancialYearId: number | null;
  financialYears: GstFinancialYear[];
};

type GstFilters = {
  financialYearId: string;
  setFinancialYearId: (value: string) => void;
  returnPeriod: string;
  setReturnPeriod: (value: string) => void;
  startDate: string;
  setStartDate: (value: string) => void;
  endDate: string;
  setEndDate: (value: string) => void;
};

type Metric = {
  label: string;
  value: string;
};

type ListState = {
  loading: boolean;
  error: string;
};

type SummaryByModule = {
  gstr1: JsonRecord | null;
  einvoice: JsonRecord | null;
  gstr2b: JsonRecord | null;
};

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toErrorMessage(error: unknown, fallback: string): string {
  const detail = (error as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
  return detail?.detail || detail?.message || fallback;
}

function extractData(payload: unknown): unknown {
  if (!isRecord(payload)) return payload;
  if ("data" in payload) return payload.data;
  return payload;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toInteger(value: unknown): number | null {
  const parsed = toNumber(value);
  if (parsed === null) return null;
  return Number.isInteger(parsed) ? parsed : null;
}

function toText(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

function normalizeCell(value: unknown): Primitive {
  if (value === null) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function toTableRows(value: unknown): TableRow[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is JsonRecord => isRecord(item))
    .map((item) =>
      Object.fromEntries(Object.entries(item).map(([key, raw]) => [key, normalizeCell(raw)]))
    );
}

function getAtPath(root: unknown, path: string[]): unknown {
  let current: unknown = root;
  for (const part of path) {
    if (!isRecord(current) || !(part in current)) return undefined;
    current = current[part];
  }
  return current;
}

function monthPeriod(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const year = String(now.getFullYear());
  return `${month}${year}`;
}

function humanize(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatMetricNumber(value: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value);
}

function formatCell(value: Primitive): string {
  if (value === null || value === "") return "-";
  if (typeof value === "number") return formatMetricNumber(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return value;
}

function inferMetrics(source: unknown, max = 10): Metric[] {
  const metrics: Metric[] = [];

  function walk(value: unknown, prefix = "") {
    if (metrics.length >= max) return;
    if (!isRecord(value)) return;
    for (const [key, raw] of Object.entries(value)) {
      if (metrics.length >= max) return;
      const label = prefix ? `${prefix} ${humanize(key)}` : humanize(key);
      const numeric = toNumber(raw);
      if (numeric !== null) {
        metrics.push({ label, value: formatMetricNumber(numeric) });
        continue;
      }
      if (typeof raw === "boolean") {
        metrics.push({ label, value: raw ? "Yes" : "No" });
        continue;
      }
      if (isRecord(raw)) {
        walk(raw, label);
      }
    }
  }

  walk(source);
  return metrics;
}

function parseContext(raw: unknown): GstContext {
  const payload = extractData(raw);
  const record = isRecord(payload) ? payload : {};

  const workspace = isRecord(record.workspace) ? record.workspace : {};
  const client = isRecord(record.client) ? record.client : {};

  const yearsRaw = Array.isArray(record.financialYears) ? record.financialYears : [];
  const financialYears: GstFinancialYear[] = yearsRaw
    .filter((item): item is JsonRecord => isRecord(item))
    .map((item) => ({
      id: toInteger(item.id) ?? 0,
      name: toText(item.name, ""),
      is_active: Boolean(item.is_active),
      year_start: toText(item.year_start, ""),
      year_end: toText(item.year_end, ""),
    }))
    .filter((item) => item.id > 0);

  const activeId = toInteger(record.activeFinancialYearId);

  return {
    workspaceId: toInteger(record.workspaceId),
    clientId: toInteger(record.clientId),
    workspaceName: toText(workspace.name, ""),
    clientName: toText(client.name, ""),
    activeFinancialYearId: activeId,
    financialYears,
  };
}

function useGstContext() {
  const [context, setContext] = useState<GstContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await api.get("/compliance/gst/platform/context");
      setContext(parseContext(response.data));
    } catch (error: unknown) {
      setContext(null);
      setError(toErrorMessage(error, "Failed to load GST platform context."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { context, loading, error, refresh };
}

function useGstFilters(context: GstContext | null): GstFilters {
  const [financialYearId, setFinancialYearId] = useState("");
  const [returnPeriod, setReturnPeriod] = useState(monthPeriod(new Date()));
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  useEffect(() => {
    if (!context) return;
    const availableIds = new Set(context.financialYears.map((year) => String(year.id)));
    const preferred = context.activeFinancialYearId
      ? String(context.activeFinancialYearId)
      : context.financialYears[0]
        ? String(context.financialYears[0].id)
        : "";

    if (!financialYearId && preferred) {
      setFinancialYearId(preferred);
      return;
    }
    if (financialYearId && !availableIds.has(financialYearId) && preferred) {
      setFinancialYearId(preferred);
    }
  }, [context, financialYearId]);

  return {
    financialYearId,
    setFinancialYearId,
    returnPeriod,
    setReturnPeriod,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
  };
}

function useGstScope() {
  const contextState = useGstContext();
  const filters = useGstFilters(contextState.context);
  return { ...contextState, filters };
}

function buildParams(filters: GstFilters, options?: { withPeriod?: boolean; withRange?: boolean }) {
  const withPeriod = options?.withPeriod ?? true;
  const withRange = options?.withRange ?? true;
  const params: Record<string, string> = {};
  if (filters.financialYearId) params.financialYearId = filters.financialYearId;
  if (withPeriod && filters.returnPeriod) params.returnPeriod = filters.returnPeriod;
  if (withRange) {
    if (filters.startDate) params.start_date = filters.startDate;
    if (filters.endDate) params.end_date = filters.endDate;
  }
  return params;
}

function Section({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-100 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          {subtitle ? <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p> : null}
        </div>
        {actions ? <div className="shrink-0">{actions}</div> : null}
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

function Header({
  title,
  subtitle,
  context,
  contextLoading,
  contextError,
  onRefreshContext,
  children,
}: {
  title: string;
  subtitle: string;
  context: GstContext | null;
  contextLoading: boolean;
  contextError: string;
  onRefreshContext: () => Promise<void>;
  children?: ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{title}</h1>
          <p className="text-sm text-slate-600 mt-1">{subtitle}</p>
        </div>
        <button
          onClick={() => void onRefreshContext()}
          disabled={contextLoading}
          className="h-9 px-3 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {contextLoading ? "Refreshing..." : "Refresh Context"}
        </button>
      </div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
        <ContextTag label="Workspace" value={context?.workspaceName || "-"} />
        <ContextTag label="Client" value={context?.clientName || "-"} />
        <ContextTag label="Workspace ID" value={context?.workspaceId ? String(context.workspaceId) : "-"} />
        <ContextTag label="Client ID" value={context?.clientId ? String(context.clientId) : "-"} />
      </div>
      {contextError ? <ErrorMessage message={contextError} /> : null}
      {children}
    </div>
  );
}

function ContextTag({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 px-3 py-2">
      <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-sm font-medium text-slate-800 mt-0.5">{value}</p>
    </div>
  );
}

function ErrorMessage({ message }: { message: string }) {
  if (!message) return null;
  return <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{message}</div>;
}

function FilterPanel({
  filters,
  financialYears,
  showRange = true,
  showPeriod = true,
  onRefresh,
  refreshing,
}: {
  filters: GstFilters;
  financialYears: GstFinancialYear[];
  showRange?: boolean;
  showPeriod?: boolean;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div>
        <label className="block text-[11px] font-medium text-slate-500 mb-1">Financial Year</label>
        <select
          value={filters.financialYearId}
          onChange={(event) => filters.setFinancialYearId(event.target.value)}
          className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[160px]"
        >
          <option value="">Select FY</option>
          {financialYears.map((year) => (
            <option key={year.id} value={year.id}>
              {year.name}
              {year.is_active ? " (Active)" : ""}
            </option>
          ))}
        </select>
      </div>
      {showPeriod ? (
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Return Period (MMYYYY)</label>
          <input
            type="text"
            value={filters.returnPeriod}
            onChange={(event) => filters.setReturnPeriod(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))}
            placeholder="042026"
            className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-32"
          />
        </div>
      ) : null}
      {showRange ? (
        <>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Start Date</label>
            <input
              type="date"
              value={filters.startDate}
              onChange={(event) => filters.setStartDate(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">End Date</label>
            <input
              type="date"
              value={filters.endDate}
              onChange={(event) => filters.setEndDate(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm"
            />
          </div>
        </>
      ) : null}
      <button
        onClick={onRefresh}
        disabled={refreshing}
        className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 transition disabled:opacity-60 disabled:cursor-not-allowed"
      >
        {refreshing ? "Refreshing..." : "Refresh Data"}
      </button>
    </div>
  );
}

function MetricGrid({ metrics }: { metrics: Metric[] }) {
  if (metrics.length === 0) return <p className="text-sm text-slate-500">No summary metrics available.</p>;
  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
      {metrics.map((metric) => (
        <div key={metric.label} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <p className="text-[11px] uppercase tracking-wide text-slate-500">{metric.label}</p>
          <p className="text-sm font-semibold text-slate-900 mt-1">{metric.value}</p>
        </div>
      ))}
    </div>
  );
}

function DataTable({
  rows,
  emptyMessage,
  maxColumns = 14,
}: {
  rows: TableRow[];
  emptyMessage: string;
  maxColumns?: number;
}) {
  const columns = useMemo(() => {
    const set = new Set<string>();
    rows.slice(0, 25).forEach((row) => {
      Object.keys(row).forEach((key) => {
        if (set.size < maxColumns) set.add(key);
      });
    });
    return Array.from(set);
  }, [rows, maxColumns]);

  if (!rows.length) {
    return <p className="text-sm text-slate-500">{emptyMessage}</p>;
  }
  if (!columns.length) {
    return <p className="text-sm text-slate-500">Records were returned but no displayable columns were found.</p>;
  }

  return (
    <div className="overflow-auto border border-slate-200 rounded-lg">
      <table className="min-w-full text-xs">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            {columns.map((column) => (
              <th key={column} className="text-left px-3 py-2 font-semibold whitespace-nowrap">
                {humanize(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${index}-${columns[0] || "row"}`} className="border-t border-slate-100">
              {columns.map((column) => {
                const raw = row[column] ?? null;
                const text = formatCell(raw);
                return (
                  <td key={column} className="px-3 py-2 text-slate-700 align-top max-w-[280px]">
                    <span className="inline-block break-words" title={text}>
                      {text.length > 160 ? `${text.slice(0, 160)}...` : text}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function useListState() {
  const [state, setState] = useState<ListState>({ loading: false, error: "" });
  return {
    state,
    start: () => setState({ loading: true, error: "" }),
    fail: (error: string) => setState({ loading: false, error }),
    done: () => setState({ loading: false, error: "" }),
  };
}

function DatasetPage({
  title,
  subtitle,
  endpoint,
  onDeletePeriod,
}: {
  title: string;
  subtitle: string;
  endpoint: string;
  onDeletePeriod?: (clientId: number, returnPeriod: string, filters: GstFilters) => Promise<void>;
}) {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const list = useListState();
  const [rows, setRows] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [actionMessage, setActionMessage] = useState("");

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    list.start();
    setActionMessage("");
    try {
      const response = await api.get(`/compliance/gst/${endpoint}/client/${context.clientId}`, {
        params: buildParams(filters, { withPeriod: true, withRange: true }),
      });
      const payload = extractData(response.data);
      const recordsRaw = getAtPath(payload, ["records"]);
      const summaryRaw = getAtPath(payload, ["summary"]);
      const totalRaw = getAtPath(payload, ["total"]);
      setRows(toTableRows(recordsRaw));
      setSummary(summaryRaw ?? null);
      setTotal(toInteger(totalRaw));
      list.done();
    } catch (error: unknown) {
      setRows([]);
      setSummary(null);
      setTotal(null);
      list.fail(toErrorMessage(error, `Failed to load ${title} data.`));
    }
  }, [context?.clientId, endpoint, filters, list, title]);

  useEffect(() => {
    void load();
  }, [load]);

  const metrics = useMemo(() => inferMetrics(summary), [summary]);

  const handleDelete = async () => {
    if (!context?.clientId || !filters.returnPeriod || !onDeletePeriod) return;
    if (!window.confirm(`Delete period ${filters.returnPeriod} data from ${title}?`)) return;
    try {
      await onDeletePeriod(context.clientId, filters.returnPeriod, filters);
      setActionMessage(`Deleted data for period ${filters.returnPeriod}.`);
      await load();
    } catch (error: unknown) {
      setActionMessage(toErrorMessage(error, "Delete failed."));
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title={title}
        subtitle={subtitle}
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          onRefresh={() => void load()}
          refreshing={list.state.loading}
        />
      </Header>

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}
      {actionMessage ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-700">
          {actionMessage}
        </div>
      ) : null}

      <Section
        title={`${title} Summary`}
        subtitle={total !== null ? `Total records: ${formatMetricNumber(total)}` : "Summary from sidecar API"}
        actions={
          onDeletePeriod ? (
            <button
              onClick={() => void handleDelete()}
              disabled={!filters.returnPeriod || list.state.loading}
              className="h-8 px-3 rounded-lg border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50 disabled:opacity-50"
            >
              Delete Selected Period
            </button>
          ) : null
        }
      >
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title={`${title} Records`} subtitle="Live rows returned by sidecar API">
        <DataTable
          rows={rows}
          emptyMessage={list.state.loading ? "Loading records..." : "No records found for selected filters."}
        />
      </Section>
    </div>
  );
}

export function GstDashboardPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const list = useListState();
  const [dashboard, setDashboard] = useState<JsonRecord | null>(null);
  const [overallClients, setOverallClients] = useState<TableRow[]>([]);

  const load = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    list.start();
    try {
      const dashboardReq = api.get(`/compliance/gst/reports/dashboard/${context.clientId}`, {
        params: { financialYearId: filters.financialYearId },
      });
      const overallReq = context.workspaceId
        ? api.get(`/compliance/gst/reports/dashboard-overall/${context.workspaceId}`)
        : Promise.resolve({ data: null });

      const [dashboardRes, overallRes] = await Promise.all([dashboardReq, overallReq]);
      const dashboardData = extractData(dashboardRes.data);
      const overallData = extractData(overallRes.data);
      setDashboard(isRecord(dashboardData) ? dashboardData : null);
      setOverallClients(toTableRows(getAtPath(overallData, ["clients"])));
      list.done();
    } catch (error: unknown) {
      setDashboard(null);
      setOverallClients([]);
      list.fail(toErrorMessage(error, "Failed to load GST dashboard."));
    }
  }, [context?.clientId, context?.workspaceId, filters.financialYearId, list]);

  useEffect(() => {
    void load();
  }, [load]);

  const metrics = useMemo(() => inferMetrics(dashboard), [dashboard]);

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Dashboard"
        subtitle="Compliance and reconciliation snapshot for selected entity."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          showPeriod={false}
          showRange={false}
          onRefresh={() => void load()}
          refreshing={list.state.loading}
        />
      </Header>

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}

      <Section title="Entity Dashboard Metrics" subtitle="Pulled from `/reports/dashboard/:clientId`">
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title="Workspace Client Coverage" subtitle="Pulled from `/reports/dashboard-overall/:workspaceId`">
        <DataTable
          rows={overallClients}
          emptyMessage={list.state.loading ? "Loading workspace dashboard..." : "No workspace-level data available."}
        />
      </Section>
    </div>
  );
}

export function GstClientsPage() {
  return <CompaniesPage />;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[11px] font-medium text-slate-500 mb-1">{label}</span>
      {children}
    </label>
  );
}

type ImportKind = "gstr1" | "gstr2b" | "gstr3b" | "einvoice" | "books_sales" | "books_purchases";

type Gstr2bDocType = {
  key: string;
  label: string;
  rejected?: boolean;
  docType?: string;
};

type BooksCategoryKey = "matched" | "conflict" | "missing_in_upload" | "new";

type BooksBatchSummary = {
  matched_count?: number;
  conflict_count?: number;
  missing_count?: number;
  new_count?: number;
  total_rows?: number;
  batch_code?: string;
  module?: "sales" | "purchases";
  status?: string;
};

type BooksDryRunPreview = {
  willInsert?: number;
  willUpdate?: number;
  willIgnore?: number;
  willFlag?: number;
  totals?: {
    insert?: number;
    update?: number;
    ignore?: number;
  };
};

type BooksApplyResult = {
  inserted?: number;
  updated?: number;
  ignored?: number;
  flagged?: number;
};

const GSTN_LOGIN_URL = "https://services.gst.gov.in/services/login";

const GSTR2B_DOC_TYPES: Gstr2bDocType[] = [
  { key: "B2B", label: "B2B" },
  { key: "B2BA", label: "B2BA" },
  { key: "CDNR", label: "CDNR" },
  { key: "CDNRA", label: "CDNRA" },
  { key: "ECO", label: "ECO" },
  { key: "ECOA", label: "ECOA" },
  { key: "ISD", label: "ISD" },
  { key: "ISDA", label: "ISDA" },
  { key: "IMPG", label: "IMPG" },
  { key: "IMPGA", label: "IMPGA" },
  { key: "IMPGSEZ", label: "IMPGSEZ" },
  { key: "IMPGSEZA", label: "IMPGSEZA" },
  { key: "B2B-ITCR", label: "B2B-ITCR" },
  { key: "B2BA-ITCR", label: "B2BA-ITCR" },
  { key: "DNR", label: "DNR" },
  { key: "DNRA", label: "DNRA" },
  { key: "B2B_REJ", label: "B2B (Rejected)", rejected: true, docType: "B2B" },
  { key: "B2BA_REJ", label: "B2BA (Rejected)", rejected: true, docType: "B2BA" },
  { key: "CDNR_REJ", label: "CDNR (Rejected)", rejected: true, docType: "CDNR" },
  { key: "CDNRA_REJ", label: "CDNRA (Rejected)", rejected: true, docType: "CDNRA" },
  { key: "ECO_REJ", label: "ECO (Rejected)", rejected: true, docType: "ECO" },
  { key: "ECOA_REJ", label: "ECOA (Rejected)", rejected: true, docType: "ECOA" },
  { key: "ISD_REJ", label: "ISD (Rejected)", rejected: true, docType: "ISD" },
  { key: "ISDA_REJ", label: "ISDA (Rejected)", rejected: true, docType: "ISDA" },
];

const BOOKS_CATEGORIES: Array<{ key: BooksCategoryKey; label: string }> = [
  { key: "matched", label: "Matched" },
  { key: "conflict", label: "Conflict" },
  { key: "missing_in_upload", label: "Missing in Upload" },
  { key: "new", label: "New" },
];

const BOOKS_DECISION_OPTIONS: Record<BooksCategoryKey, Array<{ value: string; label: string }>> = {
  matched: [{ value: "pending", label: "No Action Needed" }],
  conflict: [
    { value: "pending", label: "Pending Review" },
    { value: "accept_uploaded", label: "Accept Uploaded" },
    { value: "keep_existing", label: "Keep Existing" },
    { value: "mark_duplicate", label: "Mark Duplicate" },
    { value: "hold", label: "Hold" },
  ],
  missing_in_upload: [
    { value: "pending", label: "Pending" },
    { value: "keep", label: "Keep As-Is" },
    { value: "mark_cancelled", label: "Mark Cancelled" },
    { value: "pending_verification", label: "Pending Verification" },
    { value: "flag_audit", label: "Flag Audit" },
  ],
  new: [
    { value: "import", label: "Import" },
    { value: "skip", label: "Skip" },
    { value: "hold", label: "Hold" },
  ],
};

function getFilenameFromDisposition(disposition?: string | null, fallback = "download.bin") {
  if (!disposition) return fallback;
  const utfMatch = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utfMatch?.[1]) return decodeURIComponent(utfMatch[1].trim());
  const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
  if (plainMatch?.[1]) return plainMatch[1].trim();
  return fallback;
}

function downloadBlob(content: BlobPart, filename: string, contentType?: string) {
  const blob = new Blob([content], { type: contentType || "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function parseImportMessage(responseData: unknown, fallback: string) {
  const root = isRecord(responseData) ? responseData : {};
  const nested = extractData(responseData);
  const nestedRecord = isRecord(nested) ? nested : {};
  return toText(root.message, "") || toText(nestedRecord.message, "") || fallback;
}

function fileExtension(name: string) {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(idx).toLowerCase() : "";
}

function isJsonFile(file: File) {
  return fileExtension(file.name) === ".json";
}

function statusBadgeClass(status: string) {
  const normalized = status.toLowerCase();
  if (normalized.includes("error") || normalized.includes("reject") || normalized.includes("fail")) {
    return "bg-red-100 text-red-700 border-red-200";
  }
  if (normalized.includes("pending") || normalized.includes("process")) {
    return "bg-amber-100 text-amber-700 border-amber-200";
  }
  if (normalized.includes("success") || normalized.includes("complete") || normalized.includes("import")) {
    return "bg-emerald-100 text-emerald-700 border-emerald-200";
  }
  return "bg-slate-100 text-slate-700 border-slate-200";
}

function getGstr1TabRows(rows: TableRow[]) {
  const normalizeType = (value: Primitive) => toText(value, "").toUpperCase().replace(/\s+/g, " ").trim();
  const normalizeGstin = (value: Primitive) => toText(value, "").toUpperCase().trim();
  const noteType = (value: Primitive) => normalizeType(value);
  const isNote = (row: TableRow) => {
    const t = normalizeType(row.invoice_type ?? null);
    return (
      t.includes("CDNR") ||
      t.includes("CDNUR") ||
      noteType(row.note_type ?? null).includes("CREDIT") ||
      noteType(row.note_type ?? null).includes("DEBIT")
    );
  };

  const hasGstin = (row: TableRow) =>
    Boolean(normalizeGstin(row.receiver_gstin ?? row.party_gstin ?? null));

  const b2b = rows.filter((row) => normalizeType(row.invoice_type ?? null).startsWith("B2B") && !isNote(row));
  const b2c = rows.filter((row) => {
    const t = normalizeType(row.invoice_type ?? null);
    return (t === "B2C" || t === "B2CS" || t === "B2CL") && !isNote(row);
  });
  const cdnr = rows.filter((row) => isNote(row) && hasGstin(row));
  const cdnur = rows.filter((row) => isNote(row) && !hasGstin(row));
  const exp = rows.filter((row) => {
    const t = normalizeType(row.invoice_type ?? null);
    return t === "EXP" || t.includes("EXPORT");
  });
  const atAdj = rows.filter((row) => {
    const t = normalizeType(row.invoice_type ?? null);
    return t === "AT" || t === "ATADJ";
  });
  const hsn = rows.filter((row) => normalizeType(row.invoice_type ?? null) === "HSN");

  return [
    { key: "all", label: "All", rows },
    { key: "b2b", label: "B2B", rows: b2b },
    { key: "b2c", label: "B2C", rows: b2c },
    { key: "cdnr", label: "CDNR", rows: cdnr },
    { key: "cdnur", label: "CDNUR", rows: cdnur },
    { key: "exp", label: "EXP", rows: exp },
    { key: "atadj", label: "AT/ATADJ", rows: atAdj },
    { key: "hsn", label: "HSN", rows: hsn },
  ];
}

function getEinvoiceTabRows(rows: TableRow[]) {
  const normalizeType = (value: Primitive) => toText(value, "").toUpperCase().trim();
  const b2b = rows.filter((row) => {
    const type = normalizeType(row.document_type ?? row.invoice_type ?? null);
    return !["CDNR", "CDNUR", "EXP"].includes(type);
  });
  const cdnr = rows.filter((row) => normalizeType(row.document_type ?? row.invoice_type ?? null) === "CDNR");
  const cdnur = rows.filter((row) => normalizeType(row.document_type ?? row.invoice_type ?? null) === "CDNUR");
  const exp = rows.filter((row) => normalizeType(row.document_type ?? row.invoice_type ?? null) === "EXP");

  return [
    { key: "all", label: "All", rows },
    { key: "b2b", label: "B2B/SEZ/DE", rows: b2b },
    { key: "cdnr", label: "CDNR", rows: cdnr },
    { key: "cdnur", label: "CDNUR", rows: cdnur },
    { key: "exp", label: "EXP", rows: exp },
  ];
}

function filterGstr2bByDocType(rows: TableRow[], config: Gstr2bDocType) {
  const docType = toText(config.docType ?? config.key, "").toUpperCase();
  return rows.filter((row) => {
    const rowDocType = toText(row.document_type ?? null, "").toUpperCase();
    const rejected = Boolean(row.is_rejected);
    if (config.rejected) {
      return rowDocType === docType && rejected;
    }
    return rowDocType === docType && !rejected;
  });
}

function openExternal(url: string) {
  try {
    window.open(url, "_blank", "noopener,noreferrer");
    return true;
  } catch {
    return false;
  }
}

async function copyText(text: string) {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function toCsvCell(value: Primitive) {
  const text = value === null ? "" : String(value);
  if (text.includes(",") || text.includes("\"") || text.includes("\n")) {
    return `"${text.replace(/"/g, "\"\"")}"`;
  }
  return text;
}

function downloadRowsAsCsv(filename: string, rows: TableRow[]) {
  if (!rows.length) return;
  const columns = Array.from(
    rows.reduce((set, row) => {
      Object.keys(row).forEach((key) => set.add(key));
      return set;
    }, new Set<string>())
  );
  const header = columns.join(",");
  const body = rows
    .map((row) => columns.map((column) => toCsvCell(row[column] ?? null)).join(","))
    .join("\n");
  const csv = `${header}\n${body}`;
  downloadBlob(csv, filename, "text/csv;charset=utf-8;");
}

type DatasetView = {
  key: string;
  label: string;
  rows: TableRow[];
};

function collectReportDatasets(value: unknown, path: string[] = [], depth = 0): DatasetView[] {
  if (depth > 4 || value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    const include = value.length === 0 || isRecord(value[0]);
    if (!include || path.length === 0) return [];
    return [
      {
        key: path.join("."),
        label: humanize(path[path.length - 1]),
        rows: toTableRows(value),
      },
    ];
  }
  if (!isRecord(value)) return [];
  const datasets: DatasetView[] = [];
  Object.entries(value).forEach(([key, child]) => {
    datasets.push(...collectReportDatasets(child, [...path, key], depth + 1));
  });
  return datasets;
}

function ledgerDefaultPayload(type: "credit" | "cash" | "liability", row: TableRow | null): JsonRecord {
  if (!row) return {};
  if (type === "credit") {
    return {
      date: row.date ?? null,
      reference_no: row.reference_no ?? null,
      tax_period: row.tax_period ?? null,
      description: row.description ?? null,
      transaction_type: row.transaction_type ?? null,
      credit_igst: row.credit_igst ?? 0,
      credit_cgst: row.credit_cgst ?? 0,
      credit_sgst: row.credit_sgst ?? 0,
      credit_cess: row.credit_cess ?? 0,
      debit_igst: row.debit_igst ?? 0,
      debit_cgst: row.debit_cgst ?? 0,
      debit_sgst: row.debit_sgst ?? 0,
      debit_cess: row.debit_cess ?? 0,
    };
  }
  if (type === "cash") {
    return {
      date_of_deposit: row.date_of_deposit ?? row.date ?? null,
      reference_no: row.reference_no ?? null,
      tax_period: row.tax_period ?? null,
      description: row.description ?? null,
      transaction_type: row.transaction_type ?? null,
      igst_total_deposit: row.igst_total_deposit ?? 0,
      cgst_total_deposit: row.cgst_total_deposit ?? 0,
      sgst_total_deposit: row.sgst_total_deposit ?? 0,
      cess_total_deposit: row.cess_total_deposit ?? 0,
      igst_total_debit: row.igst_total_debit ?? 0,
      cgst_total_debit: row.cgst_total_debit ?? 0,
      sgst_total_debit: row.sgst_total_debit ?? 0,
      cess_total_debit: row.cess_total_debit ?? 0,
    };
  }
  return {
    tax_period: row.tax_period ?? null,
    gstr3b_igst: row.gstr3b_igst ?? 0,
    gstr3b_cgst: row.gstr3b_cgst ?? 0,
    gstr3b_sgst: row.gstr3b_sgst ?? 0,
    gstr2b_igst: row.gstr2b_igst ?? 0,
    gstr2b_cgst: row.gstr2b_cgst ?? 0,
    gstr2b_sgst: row.gstr2b_sgst ?? 0,
  };
}

function MessageBanner({ message, type = "info" }: { message: string; type?: "success" | "error" | "info" }) {
  if (!message) return null;
  const cls =
    type === "error"
      ? "bg-red-50 border-red-200 text-red-700"
      : type === "success"
        ? "bg-emerald-50 border-emerald-200 text-emerald-700"
        : "bg-sky-50 border-sky-200 text-sky-700";
  return <div className={`rounded-lg border px-3 py-2 text-xs ${cls}`}>{message}</div>;
}

function TabStrip({
  tabs,
  activeKey,
  onChange,
}: {
  tabs: Array<{ key: string; label: string; count: number }>;
  activeKey: string;
  onChange: (key: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          onClick={() => onChange(tab.key)}
          className={`h-8 px-3 rounded-lg border text-xs font-medium ${
            activeKey === tab.key
              ? "bg-primary-600 border-primary-600 text-white"
              : "border-slate-200 text-slate-700 hover:bg-slate-50"
          }`}
        >
          {tab.label} ({formatMetricNumber(tab.count)})
        </button>
      ))}
    </div>
  );
}

function PeriodDeleteButton({
  disabled,
  onDelete,
}: {
  disabled: boolean;
  onDelete: () => void;
}) {
  return (
    <button
      onClick={onDelete}
      disabled={disabled}
      className="h-8 px-3 rounded-lg border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50 disabled:opacity-50"
    >
      Delete Selected Period
    </button>
  );
}

export function GstGstr1Page() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState("all");
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/gstr1/client/${context.clientId}`, {
        params: buildParams(filters, { withPeriod: true, withRange: true }),
      });
      const payload = extractData(response.data);
      setRows(toTableRows(getAtPath(payload, ["records"])));
      setSummary(getAtPath(payload, ["summary"]) ?? null);
      setTotal(toInteger(getAtPath(payload, ["total"])));
    } catch (error: unknown) {
      setRows([]);
      setSummary(null);
      setTotal(null);
      setErrorMessage(toErrorMessage(error, "Failed to load GSTR-1 data."));
    } finally {
      setLoading(false);
    }
  }, [context?.clientId, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const tabs = useMemo(() => getGstr1TabRows(rows), [rows]);
  const currentRows = useMemo(
    () => tabs.find((tab) => tab.key === activeTab)?.rows ?? rows,
    [activeTab, rows, tabs]
  );
  const metrics = useMemo(() => inferMetrics(summary, 12), [summary]);

  const triggerUpload = () => {
    fileInputRef.current?.click();
  };

  const onFileSelected = async (file: File | null) => {
    if (!file || !context?.clientId) return;
    if (!filters.financialYearId) {
      setErrorMessage("Select a financial year before importing.");
      return;
    }
    const json = isJsonFile(file);
    if (!json && !filters.returnPeriod) {
      setErrorMessage("Return period is required for Excel uploads.");
      return;
    }

    const body = new FormData();
    body.append("file", file);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    if (filters.returnPeriod) body.append("returnPeriod", filters.returnPeriod);

    setUploading(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post("/compliance/gst/gstr1/import", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const detectedPeriod = toText(getAtPath(payload, ["returnPeriod"]), "");
      if (detectedPeriod && json) {
        filters.setReturnPeriod(detectedPeriod);
      }
      setMessage(parseImportMessage(response.data, "GSTR-1 file imported successfully."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to import GSTR-1 file."));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const deletePeriod = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    if (!window.confirm(`Delete GSTR-1 data for period ${filters.returnPeriod}?`)) return;
    setMessage("");
    setErrorMessage("");
    try {
      await api.delete(`/compliance/gst/gstr1/client/${context.clientId}/period/${filters.returnPeriod}`, {
        params: filters.financialYearId ? { financialYearId: filters.financialYearId } : {},
      });
      setMessage(`Deleted GSTR-1 period ${filters.returnPeriod}.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Delete failed."));
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GSTR-1"
        subtitle="JSON/Excel import, period cleanup, and section-wise views."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            onRefresh={() => void load()}
            refreshing={loading}
          />
          <button
            onClick={triggerUpload}
            disabled={uploading || !context?.clientId}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {uploading ? "Importing..." : "Import JSON / Excel"}
          </button>
          <button
            onClick={() => downloadRowsAsCsv(`gstr1_${filters.returnPeriod || "all"}.csv`, currentRows)}
            disabled={!currentRows.length}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export CSV
          </button>
          <PeriodDeleteButton disabled={!filters.returnPeriod || loading} onDelete={() => void deletePeriod()} />
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.xlsx,.xls,.csv"
            className="hidden"
            onChange={(event) => void onFileSelected(event.target.files?.[0] || null)}
          />
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section
        title="Summary"
        subtitle={total !== null ? `Total records: ${formatMetricNumber(total)}` : "Aggregated GST values"}
      >
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title="Sections" subtitle="View data by return section">
        <div className="space-y-3">
          <TabStrip
            tabs={tabs.map((tab) => ({ key: tab.key, label: tab.label, count: tab.rows.length }))}
            activeKey={activeTab}
            onChange={setActiveTab}
          />
          <DataTable rows={currentRows} emptyMessage={loading ? "Loading records..." : "No records found."} />
        </div>
      </Section>
    </div>
  );
}

export function GstGstr2bPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<TableRow[]>([]);
  const [supplierSummary, setSupplierSummary] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState("B2B");
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const params = buildParams(filters, { withPeriod: true, withRange: true });
      const [dataRes, supplierRes] = await Promise.all([
        api.get(`/compliance/gst/gstr2b/client/${context.clientId}`, { params }),
        api.get(`/compliance/gst/gstr2b/client/${context.clientId}/supplier-summary`, { params }),
      ]);
      const payload = extractData(dataRes.data);
      const supplierPayload = extractData(supplierRes.data);
      setRows(toTableRows(getAtPath(payload, ["records"])));
      setSummary(getAtPath(payload, ["summary"]) ?? null);
      setTotal(toInteger(getAtPath(payload, ["total"])));
      setSupplierSummary(toTableRows(getAtPath(supplierPayload, ["suppliers"])));
    } catch (error: unknown) {
      setRows([]);
      setSupplierSummary([]);
      setSummary(null);
      setTotal(null);
      setErrorMessage(toErrorMessage(error, "Failed to load GSTR-2B data."));
    } finally {
      setLoading(false);
    }
  }, [context?.clientId, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeConfig = useMemo(
    () => GSTR2B_DOC_TYPES.find((item) => item.key === activeTab) || GSTR2B_DOC_TYPES[0],
    [activeTab]
  );
  const currentRows = useMemo(() => filterGstr2bByDocType(rows, activeConfig), [activeConfig, rows]);
  const metrics = useMemo(() => inferMetrics(summary, 12), [summary]);

  const onFileSelected = async (file: File | null) => {
    if (!file || !context?.clientId) return;
    if (!filters.financialYearId) {
      setErrorMessage("Select a financial year before importing.");
      return;
    }
    const json = isJsonFile(file);
    if (!json && !filters.returnPeriod) {
      setErrorMessage("Return period is required for Excel uploads.");
      return;
    }
    const body = new FormData();
    body.append("file", file);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    if (filters.returnPeriod) body.append("returnPeriod", filters.returnPeriod);

    setUploading(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post("/compliance/gst/gstr2b/import", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const detectedPeriod = toText(getAtPath(payload, ["returnPeriod"]), "");
      if (detectedPeriod && json) {
        filters.setReturnPeriod(detectedPeriod);
      }
      setMessage(parseImportMessage(response.data, "GSTR-2B file imported successfully."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to import GSTR-2B file."));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const deletePeriod = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    if (!window.confirm(`Delete GSTR-2B data for period ${filters.returnPeriod}?`)) return;
    setMessage("");
    setErrorMessage("");
    try {
      await api.delete(`/compliance/gst/gstr2b/client/${context.clientId}/period/${filters.returnPeriod}`, {
        params: filters.financialYearId ? { financialYearId: filters.financialYearId } : {},
      });
      setMessage(`Deleted GSTR-2B period ${filters.returnPeriod}.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Delete failed."));
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GSTR-2B"
        subtitle="Document-type tabs, supplier summary, and JSON/Excel imports."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            onRefresh={() => void load()}
            refreshing={loading}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading || !context?.clientId}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {uploading ? "Importing..." : "Import JSON / Excel"}
          </button>
          <button
            onClick={() => downloadRowsAsCsv(`gstr2b_${activeConfig.key}.csv`, currentRows)}
            disabled={!currentRows.length}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export CSV
          </button>
          <PeriodDeleteButton disabled={!filters.returnPeriod || loading} onDelete={() => void deletePeriod()} />
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.xlsx,.xls,.csv"
            className="hidden"
            onChange={(event) => void onFileSelected(event.target.files?.[0] || null)}
          />
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section
        title="Summary"
        subtitle={total !== null ? `Total records: ${formatMetricNumber(total)}` : "Aggregated document totals"}
      >
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title="Document Types" subtitle="All 24 standard + rejected views">
        <div className="space-y-3">
          <TabStrip
            tabs={GSTR2B_DOC_TYPES.map((item) => ({
              key: item.key,
              label: item.label,
              count: filterGstr2bByDocType(rows, item).length,
            }))}
            activeKey={activeConfig.key}
            onChange={setActiveTab}
          />
          <DataTable rows={currentRows} emptyMessage={loading ? "Loading records..." : "No records for this document type."} />
        </div>
      </Section>

      <Section title="Supplier Summary" subtitle="Top suppliers by taxable value and ITC">
        <DataTable rows={supplierSummary} emptyMessage={loading ? "Loading suppliers..." : "No supplier summary found."} />
      </Section>
    </div>
  );
}

export function GstGstr3bPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<TableRow[]>([]);
  const [monthlyRows, setMonthlyRows] = useState<TableRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [actioning, setActioning] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const selectedRecord = useMemo(
    () => rows.find((row) => toText(row.return_period ?? null, "") === filters.returnPeriod) || rows[0] || null,
    [filters.returnPeriod, rows]
  );

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const params = buildParams(filters, { withPeriod: true, withRange: true });
      const [recordsRes, monthlyRes] = await Promise.all([
        api.get(`/compliance/gst/gstr3b/client/${context.clientId}`, { params }),
        filters.financialYearId
          ? api.get(`/compliance/gst/gstr3b/monthly-consolidated/${context.clientId}`, {
              params: { financialYearId: filters.financialYearId },
            })
          : Promise.resolve({ data: null }),
      ]);
      const recordsPayload = extractData(recordsRes.data);
      const monthlyPayload = extractData(monthlyRes.data);
      setRows(toTableRows(getAtPath(recordsPayload, ["records"])));
      const months = toTableRows(getAtPath(monthlyPayload, ["months"]));
      setMonthlyRows(months);
    } catch (error: unknown) {
      setRows([]);
      setMonthlyRows([]);
      setErrorMessage(toErrorMessage(error, "Failed to load GSTR-3B data."));
    } finally {
      setLoading(false);
    }
  }, [context?.clientId, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const uploadPdf = async (file: File | null) => {
    if (!file || !context?.clientId || !filters.financialYearId) {
      setErrorMessage("Select financial year and entity before import.");
      return;
    }
    const body = new FormData();
    body.append("file", file);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    if (filters.returnPeriod) body.append("returnPeriod", filters.returnPeriod);

    setUploading(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post("/compliance/gst/gstr3b/import", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const detectedPeriod = toText(getAtPath(payload, ["detected", "period"]), "");
      if (detectedPeriod) {
        filters.setReturnPeriod(detectedPeriod);
      }
      setMessage(parseImportMessage(response.data, "GSTR-3B imported successfully."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to import GSTR-3B PDF."));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const toggleFreeze = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    setActioning(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post(`/compliance/gst/gstr3b/toggle-freeze/${context.clientId}/${filters.returnPeriod}`);
      setMessage(parseImportMessage(response.data, "Freeze status updated."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to update freeze status."));
    } finally {
      setActioning(false);
    }
  };

  const exportSingleMonth = async () => {
    if (!context?.clientId || !filters.financialYearId || !filters.returnPeriod) return;
    setActioning(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/gstr3b/export/single/${context.clientId}`, {
        params: { financialYearId: filters.financialYearId, returnPeriod: filters.returnPeriod },
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `GSTR3B_${filters.returnPeriod}.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to export single month."));
    } finally {
      setActioning(false);
    }
  };

  const exportMonthly = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    setActioning(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/gstr3b/export/monthly/${context.clientId}`, {
        params: { financialYearId: filters.financialYearId },
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `GSTR3B_Monthly_${filters.financialYearId}.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to export monthly workbook."));
    } finally {
      setActioning(false);
    }
  };

  const deletePeriod = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    if (!window.confirm(`Delete GSTR-3B for period ${filters.returnPeriod}?`)) return;
    setActioning(true);
    setMessage("");
    setErrorMessage("");
    try {
      await api.delete(`/compliance/gst/gstr3b/${context.clientId}/${filters.returnPeriod}`);
      setMessage(`Deleted GSTR-3B period ${filters.returnPeriod}.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Delete failed."));
    } finally {
      setActioning(false);
    }
  };

  const selectedMetrics = useMemo(() => inferMetrics(selectedRecord, 16), [selectedRecord]);

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GSTR-3B"
        subtitle="PDF import, freeze/unfreeze, and single/monthly exports."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            showRange
            onRefresh={() => void load()}
            refreshing={loading}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading || !context?.clientId}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {uploading ? "Importing..." : "Import 3B PDF"}
          </button>
          <button
            onClick={() => void toggleFreeze()}
            disabled={!filters.returnPeriod || actioning}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {actioning ? "Working..." : "Toggle Freeze"}
          </button>
          <button
            onClick={() => void exportSingleMonth()}
            disabled={!filters.returnPeriod || actioning}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export Single
          </button>
          <button
            onClick={() => void exportMonthly()}
            disabled={!filters.financialYearId || actioning}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export Monthly
          </button>
          <PeriodDeleteButton disabled={!filters.returnPeriod || actioning} onDelete={() => void deletePeriod()} />
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf"
            className="hidden"
            onChange={(event) => void uploadPdf(event.target.files?.[0] || null)}
          />
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section title="Selected Period Snapshot" subtitle="Key fields from the selected GSTR-3B return">
        <MetricGrid metrics={selectedMetrics} />
      </Section>

      <Section title="Saved Returns" subtitle="All returns for selected filters">
        <DataTable rows={rows} emptyMessage={loading ? "Loading returns..." : "No GSTR-3B records found."} />
      </Section>

      <Section title="Month-on-Month Coverage" subtitle="Financial year periods available for consolidation">
        <DataTable rows={monthlyRows} emptyMessage={loading ? "Loading months..." : "No monthly coverage available."} />
      </Section>
    </div>
  );
}

export function GstEinvoicePage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState("all");
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/einvoice/client/${context.clientId}`, {
        params: buildParams(filters, { withPeriod: true, withRange: true }),
      });
      const payload = extractData(response.data);
      const records = toTableRows(getAtPath(payload, ["records"]));
      setRows(records);
      setSummary(
        records.reduce(
          (acc, row) => ({
            totalInvoices: Number(acc.totalInvoices || 0) + 1,
            taxable: Number(acc.taxable || 0) + (toNumber(row.taxable_value ?? null) || 0),
            igst: Number(acc.igst || 0) + (toNumber(row.igst ?? null) || 0),
            cgst: Number(acc.cgst || 0) + (toNumber(row.cgst ?? null) || 0),
            sgst: Number(acc.sgst || 0) + (toNumber(row.sgst ?? null) || 0),
          }),
          {} as JsonRecord
        )
      );
      setTotal(toInteger(getAtPath(payload, ["total"])) ?? records.length);
    } catch (error: unknown) {
      setRows([]);
      setSummary(null);
      setTotal(null);
      setErrorMessage(toErrorMessage(error, "Failed to load e-Invoice data."));
    } finally {
      setLoading(false);
    }
  }, [context?.clientId, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const tabs = useMemo(() => getEinvoiceTabRows(rows), [rows]);
  const currentRows = useMemo(
    () => tabs.find((tab) => tab.key === activeTab)?.rows ?? rows,
    [activeTab, rows, tabs]
  );
  const metrics = useMemo(() => inferMetrics(summary, 10), [summary]);

  const onFileSelected = async (file: File | null) => {
    if (!file || !context?.clientId || !filters.financialYearId) {
      setErrorMessage("Select financial year and entity before importing.");
      return;
    }
    const body = new FormData();
    body.append("file", file);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    if (filters.returnPeriod) body.append("returnPeriod", filters.returnPeriod);
    setUploading(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post("/compliance/gst/einvoice/import", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const detectedPeriod = toText(getAtPath(payload, ["returnPeriod"]), "");
      if (detectedPeriod && !filters.returnPeriod) {
        filters.setReturnPeriod(detectedPeriod);
      }
      setMessage(parseImportMessage(response.data, "E-Invoice file imported successfully."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to import e-Invoice file."));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const deletePeriod = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    if (!window.confirm(`Delete e-Invoice data for period ${filters.returnPeriod}?`)) return;
    setMessage("");
    setErrorMessage("");
    try {
      await api.delete(`/compliance/gst/einvoice/client/${context.clientId}/period/${filters.returnPeriod}`, {
        params: filters.financialYearId ? { financialYearId: filters.financialYearId } : {},
      });
      setMessage(`Deleted e-Invoice period ${filters.returnPeriod}.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Delete failed."));
    }
  };

  const openGstPortal = async () => {
    if (!context?.clientId) return;
    const opened = openExternal(GSTN_LOGIN_URL);
    if (!opened) {
      setErrorMessage("Popup blocked. Please allow popups to open GST portal.");
      return;
    }
    setMessage("GST portal opened.");
    try {
      const response = await api.get(`/compliance/gst/clients/${context.clientId}/gstins`);
      const payload = extractData(response.data);
      const gstins = Array.isArray(getAtPath(payload, ["gstins"])) ? (getAtPath(payload, ["gstins"]) as unknown[]) : [];
      const primary = gstins.find((item) => isRecord(item) && Boolean(item.is_primary)) || gstins[0];
      const username = isRecord(primary) ? toText(primary.gstn_username, "") : "";
      if (username) {
        const copied = await copyText(username);
        setMessage(copied ? `GST portal opened. Username copied: ${username}` : `GSTN username: ${username}`);
      }
    } catch {
      // ignore helper failure
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="E-Invoice"
        subtitle="Import e-Invoice workbook, open GST portal helper, and manage period data."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            onRefresh={() => void load()}
            refreshing={loading}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading || !context?.clientId}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {uploading ? "Importing..." : "Import Excel"}
          </button>
          <button
            onClick={() => void openGstPortal()}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
          >
            Open GST Portal
          </button>
          <button
            onClick={() => downloadRowsAsCsv(`einvoice_${activeTab}.csv`, currentRows)}
            disabled={!currentRows.length}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export CSV
          </button>
          <PeriodDeleteButton disabled={!filters.returnPeriod || loading} onDelete={() => void deletePeriod()} />
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(event) => void onFileSelected(event.target.files?.[0] || null)}
          />
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section title="Summary" subtitle={total !== null ? `Total records: ${formatMetricNumber(total)}` : "IRN summary"}>
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title="Sections" subtitle="B2B/SEZ/DE, CDNR, CDNUR, EXP">
        <div className="space-y-3">
          <TabStrip
            tabs={tabs.map((tab) => ({ key: tab.key, label: tab.label, count: tab.rows.length }))}
            activeKey={activeTab}
            onChange={setActiveTab}
          />
          <DataTable rows={currentRows} emptyMessage={loading ? "Loading records..." : "No records found."} />
        </div>
      </Section>
    </div>
  );
}

function BooksImportWizardModal({
  open,
  module,
  context,
  filters,
  onClose,
  onApplied,
}: {
  open: boolean;
  module: "sales" | "purchases";
  context: GstContext | null;
  filters: GstFilters;
  onClose: () => void;
  onApplied: () => Promise<void>;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [activeStep, setActiveStep] = useState(0);
  const [importMode, setImportMode] = useState("strict");
  const [periodType, setPeriodType] = useState<"month" | "range">("month");
  const [returnPeriod, setReturnPeriod] = useState(filters.returnPeriod);
  const [startDate, setStartDate] = useState(filters.startDate);
  const [endDate, setEndDate] = useState(filters.endDate);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [batchId, setBatchId] = useState<number | null>(null);
  const [batchSummary, setBatchSummary] = useState<BooksBatchSummary | null>(null);
  const [activeCategory, setActiveCategory] = useState<BooksCategoryKey>("matched");
  const [records, setRecords] = useState<TableRow[]>([]);
  const [totalRecords, setTotalRecords] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState("");
  const [showOnlyIssues, setShowOnlyIssues] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [decision, setDecision] = useState("pending");
  const [decisionReason, setDecisionReason] = useState("");
  const [dryRun, setDryRun] = useState<BooksDryRunPreview | null>(null);
  const [applyResult, setApplyResult] = useState<BooksApplyResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    if (!open) {
      setActiveStep(0);
      setImportMode("strict");
      setPeriodType("month");
      setReturnPeriod(filters.returnPeriod);
      setStartDate(filters.startDate);
      setEndDate(filters.endDate);
      setSelectedFile(null);
      setBatchId(null);
      setBatchSummary(null);
      setActiveCategory("matched");
      setRecords([]);
      setTotalRecords(0);
      setPage(1);
      setPageSize(25);
      setSearch("");
      setShowOnlyIssues(false);
      setSelectedIds(new Set());
      setDecision("pending");
      setDecisionReason("");
      setDryRun(null);
      setApplyResult(null);
      setLoading(false);
      setMessage("");
      setErrorMessage("");
    }
  }, [filters.endDate, filters.returnPeriod, filters.startDate, open]);

  useEffect(() => {
    const options = BOOKS_DECISION_OPTIONS[activeCategory] || [];
    const first = options[0]?.value || "pending";
    setDecision(first);
    setSelectedIds(new Set());
  }, [activeCategory]);

  const loadBatchSummary = useCallback(async () => {
    if (!batchId) return;
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}`);
      const payload = extractData(response.data);
      setBatchSummary((isRecord(payload) ? payload : {}) as BooksBatchSummary);
    } catch {
      // ignore summary refresh failures
    }
  }, [batchId]);

  const loadReviewRecords = useCallback(async () => {
    if (!batchId || activeStep < 2) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const missingMode = activeCategory === "missing_in_upload";
      const endpoint = missingMode
        ? `/compliance/gst/books-import/batch/${batchId}/missing`
        : `/compliance/gst/books-import/batch/${batchId}/staged`;
      const params: Record<string, unknown> = {
        page,
        limit: pageSize,
      };
      if (!missingMode) {
        params.category = activeCategory;
        if (showOnlyIssues) params.showOnlyIssues = true;
      }
      if (search) params.search = search;
      const response = await api.get(endpoint, { params });
      const payload = extractData(response.data);
      setRecords(toTableRows(getAtPath(payload, ["records"])));
      setTotalRecords(toInteger(getAtPath(payload, ["total"])) ?? 0);
    } catch (error: unknown) {
      setRecords([]);
      setTotalRecords(0);
      setErrorMessage(toErrorMessage(error, "Failed to load review records."));
    } finally {
      setLoading(false);
    }
  }, [activeCategory, activeStep, batchId, page, pageSize, search, showOnlyIssues]);

  useEffect(() => {
    void loadReviewRecords();
  }, [loadReviewRecords]);

  const stageUpload = async () => {
    if (!selectedFile || !context?.clientId || !filters.financialYearId) {
      setErrorMessage("File, entity, and financial year are required.");
      return;
    }
    const body = new FormData();
    body.append("file", selectedFile);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    body.append("module", module);
    body.append("importMode", importMode);
    body.append("periodType", periodType);
    if (periodType === "month" && returnPeriod) body.append("returnPeriod", returnPeriod);
    if (periodType === "range" && startDate) body.append("startDate", startDate);
    if (periodType === "range" && endDate) body.append("endDate", endDate);

    setLoading(true);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.post("/compliance/gst/books-import/upload", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const batch = isRecord(payload) ? payload : {};
      const id = toInteger(batch.batchId);
      if (!id) {
        throw new Error("Batch ID missing in response.");
      }
      setBatchId(id);
      setBatchSummary({
        matched_count: toInteger(batch.matched) || 0,
        conflict_count: toInteger(batch.conflicts) || 0,
        missing_count: toInteger(batch.missingInUpload) || 0,
        new_count: toInteger(batch.newRecords) || 0,
        total_rows: toInteger(batch.totalRows) || 0,
        module,
      });
      setMessage(parseImportMessage(response.data, "File staged successfully."));
      setActiveStep(2);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to stage upload."));
    } finally {
      setLoading(false);
    }
  };

  const applyDecision = async () => {
    if (!batchId || selectedIds.size === 0) {
      setErrorMessage("Select at least one row.");
      return;
    }
    setLoading(true);
    setErrorMessage("");
    try {
      await api.put(`/compliance/gst/books-import/batch/${batchId}/decision`, {
        recordIds: Array.from(selectedIds),
        decision,
        reason: decisionReason || undefined,
        isMissing: activeCategory === "missing_in_upload",
      });
      setMessage(`Updated ${selectedIds.size} row(s) to '${decision}'.`);
      setSelectedIds(new Set());
      await loadReviewRecords();
      await loadBatchSummary();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to update decision."));
    } finally {
      setLoading(false);
    }
  };

  const previewApply = async () => {
    if (!batchId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}/dry-run`);
      const payload = extractData(response.data);
      const preview = getAtPath(payload, ["preview"]);
      setDryRun((isRecord(preview) ? preview : {}) as BooksDryRunPreview);
      setActiveStep(3);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to generate preview."));
    } finally {
      setLoading(false);
    }
  };

  const applyImport = async () => {
    if (!batchId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.post(`/compliance/gst/books-import/batch/${batchId}/apply`);
      const payload = extractData(response.data);
      setApplyResult((isRecord(payload) ? payload : {}) as BooksApplyResult);
      setMessage(parseImportMessage(response.data, "Import applied successfully."));
      await loadBatchSummary();
      await onApplied();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to apply import."));
    } finally {
      setLoading(false);
    }
  };

  const downloadConflicts = async () => {
    if (!batchId) return;
    setLoading(true);
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}/export-conflicts`, {
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `conflicts_batch_${batchId}.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to export conflicts."));
    } finally {
      setLoading(false);
    }
  };

  const categoryCount = (category: BooksCategoryKey) => {
    if (!batchSummary) return 0;
    if (category === "matched") return batchSummary.matched_count || 0;
    if (category === "conflict") return batchSummary.conflict_count || 0;
    if (category === "missing_in_upload") return batchSummary.missing_count || 0;
    return batchSummary.new_count || 0;
  };

  const toggleRowSelection = (id: number) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="w-full max-w-6xl max-h-[90vh] overflow-hidden bg-white rounded-xl border border-slate-200 shadow-2xl flex flex-col">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Books Import Wizard ({module})</h3>
            <p className="text-xs text-slate-500">
              Step {activeStep + 1} of 4 {batchSummary?.batch_code ? `• ${batchSummary.batch_code}` : ""}
            </p>
          </div>
          <button
            onClick={onClose}
            className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-auto">
          <div className="flex items-center gap-2">
            {["Setup", "Upload", "Review", "Apply"].map((step, index) => (
              <div
                key={step}
                className={`h-8 px-3 rounded-full text-xs font-medium border ${
                  activeStep === index
                    ? "bg-primary-600 text-white border-primary-600"
                    : index < activeStep
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-slate-50 text-slate-500 border-slate-200"
                }`}
              >
                {step}
              </div>
            ))}
          </div>

          <MessageBanner message={errorMessage} type="error" />
          <MessageBanner message={message} type="success" />

          {activeStep === 0 ? (
            <Section title="Import Setup" subtitle="Choose period scope and import behavior">
              <div className="grid md:grid-cols-3 gap-3">
                <Field label="Import Mode">
                  <select
                    value={importMode}
                    onChange={(event) => setImportMode(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                  >
                    <option value="strict">Strict</option>
                    <option value="relaxed">Relaxed</option>
                  </select>
                </Field>
                <Field label="Period Type">
                  <select
                    value={periodType}
                    onChange={(event) => setPeriodType(event.target.value as "month" | "range")}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                  >
                    <option value="month">Month</option>
                    <option value="range">Range</option>
                  </select>
                </Field>
                {periodType === "month" ? (
                  <Field label="Return Period (MMYYYY)">
                    <input
                      type="text"
                      value={returnPeriod}
                      onChange={(event) => setReturnPeriod(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                    />
                  </Field>
                ) : (
                  <>
                    <Field label="Start Date">
                      <input
                        type="date"
                        value={startDate}
                        onChange={(event) => setStartDate(event.target.value)}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                      />
                    </Field>
                    <Field label="End Date">
                      <input
                        type="date"
                        value={endDate}
                        onChange={(event) => setEndDate(event.target.value)}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                      />
                    </Field>
                  </>
                )}
              </div>
              <div className="pt-2">
                <button
                  onClick={() => setActiveStep(1)}
                  className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700"
                >
                  Continue
                </button>
              </div>
            </Section>
          ) : null}

          {activeStep === 1 ? (
            <Section title="Upload File" subtitle="Upload Excel/CSV and stage records for validation">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    {selectedFile ? `Selected: ${selectedFile.name}` : "Select File"}
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="hidden"
                    accept=".xlsx,.xls,.csv"
                    onChange={(event) => setSelectedFile(event.target.files?.[0] || null)}
                  />
                  <button
                    onClick={() => void stageUpload()}
                    disabled={!selectedFile || loading}
                    className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-50"
                  >
                    {loading ? "Staging..." : "Stage Upload"}
                  </button>
                  <button
                    onClick={() => setActiveStep(0)}
                    className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    Back
                  </button>
                </div>
              </div>
            </Section>
          ) : null}

          {activeStep === 2 ? (
            <div className="space-y-3">
              <Section title="Batch Summary" subtitle="Matched, conflict, missing, and new counts">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                  {BOOKS_CATEGORIES.map((item) => (
                    <button
                      key={item.key}
                      onClick={() => setActiveCategory(item.key)}
                      className={`rounded-lg border px-3 py-2 text-left ${
                        activeCategory === item.key
                          ? "border-primary-600 bg-primary-50"
                          : "border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <p className="text-[11px] uppercase tracking-wide text-slate-500">{item.label}</p>
                      <p className="text-sm font-semibold text-slate-900 mt-1">{formatMetricNumber(categoryCount(item.key))}</p>
                    </button>
                  ))}
                </div>
              </Section>

              <Section
                title="Review Records"
                subtitle={`${activeCategory.replace(/_/g, " ")} • Page ${page}`}
                actions={
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => void downloadConflicts()}
                      disabled={!batchId || loading}
                      className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Export Conflicts
                    </button>
                    <button
                      onClick={() => void previewApply()}
                      disabled={!batchId || loading}
                      className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 disabled:opacity-50"
                    >
                      Dry Run Preview
                    </button>
                  </div>
                }
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Search">
                      <input
                        type="text"
                        value={search}
                        onChange={(event) => {
                          setSearch(event.target.value);
                          setPage(1);
                        }}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                      />
                    </Field>
                    <Field label="Decision">
                      <select
                        value={decision}
                        onChange={(event) => setDecision(event.target.value)}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                      >
                        {(BOOKS_DECISION_OPTIONS[activeCategory] || []).map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Reason (Optional)">
                      <input
                        type="text"
                        value={decisionReason}
                        onChange={(event) => setDecisionReason(event.target.value)}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                      />
                    </Field>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-600 pb-2">
                      <input
                        type="checkbox"
                        checked={showOnlyIssues}
                        onChange={(event) => setShowOnlyIssues(event.target.checked)}
                        disabled={activeCategory === "missing_in_upload"}
                      />
                      Show only issues
                    </label>
                    <button
                      onClick={() => void applyDecision()}
                      disabled={selectedIds.size === 0 || loading}
                      className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-50"
                    >
                      Apply to {selectedIds.size || 0} Row(s)
                    </button>
                  </div>

                  <div className="overflow-auto border border-slate-200 rounded-lg">
                    <table className="min-w-full text-xs">
                      <thead className="bg-slate-50">
                        <tr>
                          <th className="px-2 py-2 text-left">
                            <input
                              type="checkbox"
                              checked={records.length > 0 && records.every((row) => selectedIds.has(toInteger(row.id) || -1))}
                              onChange={(event) => {
                                if (event.target.checked) {
                                  const ids = records
                                    .map((row) => toInteger(row.id))
                                    .filter((id): id is number => id !== null);
                                  setSelectedIds(new Set(ids));
                                } else {
                                  setSelectedIds(new Set());
                                }
                              }}
                            />
                          </th>
                          {Array.from(
                            records.slice(0, 20).reduce((set, row) => {
                              Object.keys(row).forEach((key) => {
                                if (set.size < 9 && key !== "validation_errors" && key !== "validation_warnings") {
                                  set.add(key);
                                }
                              });
                              return set;
                            }, new Set<string>())
                          ).map((column) => (
                            <th key={column} className="px-2 py-2 text-left font-semibold text-slate-600 whitespace-nowrap">
                              {humanize(column)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {records.map((row, index) => {
                          const rowId = toInteger(row.id);
                          const checked = rowId ? selectedIds.has(rowId) : false;
                          const columns = Array.from(
                            records.slice(0, 20).reduce((set, item) => {
                              Object.keys(item).forEach((key) => {
                                if (set.size < 9 && key !== "validation_errors" && key !== "validation_warnings") {
                                  set.add(key);
                                }
                              });
                              return set;
                            }, new Set<string>())
                          );
                          return (
                            <tr key={`${index}-${rowId || "x"}`} className="border-t border-slate-100">
                              <td className="px-2 py-2">
                                <input
                                  type="checkbox"
                                  disabled={!rowId}
                                  checked={checked}
                                  onChange={() => rowId && toggleRowSelection(rowId)}
                                />
                              </td>
                              {columns.map((column) => (
                                <td key={column} className="px-2 py-2 max-w-[220px] align-top">
                                  <span className="inline-block break-words">{formatCell(row[column] ?? null)}</span>
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <div>
                      Showing {records.length} of {formatMetricNumber(totalRecords)}
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1">
                        Page size
                        <select
                          value={pageSize}
                          onChange={(event) => {
                            setPageSize(Number(event.target.value));
                            setPage(1);
                          }}
                          className="h-8 rounded-lg border border-slate-200 px-2"
                        >
                          <option value={25}>25</option>
                          <option value={50}>50</option>
                          <option value={100}>100</option>
                        </select>
                      </label>
                      <button
                        onClick={() => setPage((current) => Math.max(1, current - 1))}
                        disabled={page <= 1}
                        className="h-8 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Previous
                      </button>
                      <button
                        onClick={() => setPage((current) => (current * pageSize >= totalRecords ? current : current + 1))}
                        disabled={page * pageSize >= totalRecords}
                        className="h-8 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </div>
              </Section>
            </div>
          ) : null}

          {activeStep === 3 ? (
            <Section title="Apply Import" subtitle="Review preview and commit decisions">
              <div className="space-y-3">
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  <ContextTag label="Insert" value={formatMetricNumber(dryRun?.willInsert || 0)} />
                  <ContextTag label="Update" value={formatMetricNumber(dryRun?.willUpdate || 0)} />
                  <ContextTag label="Ignore" value={formatMetricNumber(dryRun?.willIgnore || 0)} />
                  <ContextTag label="Flag" value={formatMetricNumber(dryRun?.willFlag || 0)} />
                </div>
                {applyResult ? (
                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    <ContextTag label="Inserted" value={formatMetricNumber(applyResult.inserted || 0)} />
                    <ContextTag label="Updated" value={formatMetricNumber(applyResult.updated || 0)} />
                    <ContextTag label="Ignored" value={formatMetricNumber(applyResult.ignored || 0)} />
                    <ContextTag label="Flagged" value={formatMetricNumber(applyResult.flagged || 0)} />
                  </div>
                ) : null}
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setActiveStep(2)}
                    className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    Back to Review
                  </button>
                  <button
                    onClick={() => void applyImport()}
                    disabled={loading || Boolean(applyResult)}
                    className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-50"
                  >
                    {loading ? "Applying..." : applyResult ? "Applied" : "Apply Import"}
                  </button>
                </div>
              </div>
            </Section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function BooksPage({
  title,
  endpoint,
  deleteEndpoint,
}: {
  title: string;
  endpoint: "sales" | "purchases";
  deleteEndpoint: "sales" | "purchases";
}) {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const [rows, setRows] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [wizardOpen, setWizardOpen] = useState(false);
  const [batches, setBatches] = useState<TableRow[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(false);
  const [selectedBatch, setSelectedBatch] = useState<TableRow | null>(null);

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/books/${endpoint}/client/${context.clientId}`, {
        params: buildParams(filters, { withPeriod: true, withRange: true }),
      });
      const data = extractData(response.data);
      setRows(toTableRows(getAtPath(data, ["records"])));
      setSummary(getAtPath(data, ["summary"]) ?? null);
    } catch (error: unknown) {
      setRows([]);
      setSummary(null);
      setErrorMessage(toErrorMessage(error, `Failed to load ${title}.`));
    } finally {
      setLoading(false);
    }
  }, [context?.clientId, endpoint, filters, title]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadBatches = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    setBatchesLoading(true);
    try {
      const response = await api.get("/compliance/gst/books-import/batches", {
        params: {
          clientId: context.clientId,
          financialYearId: filters.financialYearId,
          module: endpoint,
          limit: 30,
        },
      });
      setBatches(toTableRows(extractData(response.data)));
    } catch (error: unknown) {
      setBatches([]);
      setErrorMessage(toErrorMessage(error, "Failed to load import batch history."));
    } finally {
      setBatchesLoading(false);
    }
  }, [context?.clientId, endpoint, filters.financialYearId]);

  useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  const metrics = useMemo(() => inferMetrics(summary, 12), [summary]);

  const deletePeriod = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    if (!window.confirm(`Delete ${title} period ${filters.returnPeriod}?`)) return;
    try {
      await api.delete(`/compliance/gst/books/${deleteEndpoint}/client/${context.clientId}/period/${filters.returnPeriod}`, {
        params: filters.financialYearId ? { financialYearId: filters.financialYearId } : {},
      });
      setMessage(`Deleted period ${filters.returnPeriod}.`);
      setErrorMessage("");
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Delete failed."));
    }
  };

  const downloadTemplate = async () => {
    try {
      const response = await api.get(`/compliance/gst/books-import/template/${endpoint}`, { responseType: "blob" });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `books_${endpoint}_template.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to download template."));
    }
  };

  const openBatch = async (batchId: number) => {
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}`);
      const detail = extractData(response.data);
      setSelectedBatch(isRecord(detail) ? (Object.fromEntries(Object.entries(detail).map(([k, v]) => [k, normalizeCell(v)])) as TableRow) : null);
    } catch (error: unknown) {
      setSelectedBatch(null);
      setErrorMessage(toErrorMessage(error, "Failed to load batch details."));
    }
  };

  const rollbackBatch = async (batchId: number) => {
    if (!window.confirm("Rollback this completed batch?")) return;
    try {
      await api.post(`/compliance/gst/books-import/batch/${batchId}/rollback`);
      setMessage("Batch rolled back.");
      await load();
      await loadBatches();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to rollback batch."));
    }
  };

  const deleteBatch = async (batchId: number) => {
    if (!window.confirm("Delete this batch?")) return;
    try {
      await api.delete(`/compliance/gst/books-import/batch/${batchId}`);
      setMessage("Batch deleted.");
      if (toInteger(selectedBatch?.id ?? null) === batchId) {
        setSelectedBatch(null);
      }
      await loadBatches();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to delete batch."));
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title={title}
        subtitle={`${title} with staged import validation and categorization workflow.`}
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            onRefresh={() => void load()}
            refreshing={loading}
          />
          <button
            onClick={() => setWizardOpen(true)}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700"
          >
            Import with Validation
          </button>
          <button
            onClick={() => void downloadTemplate()}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
          >
            Download Template
          </button>
          <button
            onClick={() => downloadRowsAsCsv(`books_${endpoint}_${filters.returnPeriod || "all"}.csv`, rows)}
            disabled={!rows.length}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export CSV
          </button>
          <PeriodDeleteButton disabled={!filters.returnPeriod || loading} onDelete={() => void deletePeriod()} />
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section title={`${title} Summary`} subtitle="Aggregated from current filter selection">
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title={`${title} Records`} subtitle="Live rows from sidecar">
        <DataTable rows={rows} emptyMessage={loading ? "Loading records..." : "No records found."} />
      </Section>

      <Section
        title="Import Batch History"
        subtitle="Batch list, rollback, delete, and details"
        actions={
          <button
            onClick={() => void loadBatches()}
            disabled={batchesLoading}
            className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {batchesLoading ? "Refreshing..." : "Refresh Batches"}
          </button>
        }
      >
        {batches.length ? (
          <div className="overflow-auto border border-slate-200 rounded-lg">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2 py-2 text-left font-semibold">Batch</th>
                  <th className="px-2 py-2 text-left font-semibold">Status</th>
                  <th className="px-2 py-2 text-left font-semibold">Rows</th>
                  <th className="px-2 py-2 text-left font-semibold">Inserted</th>
                  <th className="px-2 py-2 text-left font-semibold">Updated</th>
                  <th className="px-2 py-2 text-left font-semibold">Created</th>
                  <th className="px-2 py-2 text-left font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((batch, index) => {
                  const batchId = toInteger(batch.id);
                  const status = toText(batch.status ?? null, "unknown");
                  return (
                    <tr key={`${batchId || index}`} className="border-t border-slate-100">
                      <td className="px-2 py-2">{formatCell(batch.batch_code ?? batch.id ?? null)}</td>
                      <td className="px-2 py-2">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded border ${statusBadgeClass(status)}`}>
                          {status}
                        </span>
                      </td>
                      <td className="px-2 py-2">{formatCell(batch.total_rows ?? null)}</td>
                      <td className="px-2 py-2">{formatCell(batch.inserted_count ?? null)}</td>
                      <td className="px-2 py-2">{formatCell(batch.updated_count ?? null)}</td>
                      <td className="px-2 py-2">{formatCell(batch.created_at ?? null)}</td>
                      <td className="px-2 py-2">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => batchId && void openBatch(batchId)}
                            className="h-7 px-2 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                          >
                            Details
                          </button>
                          <button
                            onClick={() => batchId && void rollbackBatch(batchId)}
                            disabled={status !== "completed"}
                            className="h-7 px-2 rounded border border-amber-200 text-amber-700 hover:bg-amber-50 disabled:opacity-40"
                          >
                            Rollback
                          </button>
                          <button
                            onClick={() => batchId && void deleteBatch(batchId)}
                            className="h-7 px-2 rounded border border-red-200 text-red-700 hover:bg-red-50"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-slate-500">{batchesLoading ? "Loading batch history..." : "No batches found."}</p>
        )}
      </Section>

      {selectedBatch ? (
        <Section title="Selected Batch Details" subtitle="Latest opened batch">
          <DataTable rows={[selectedBatch]} emptyMessage="No batch selected." />
        </Section>
      ) : null}

      <BooksImportWizardModal
        open={wizardOpen}
        module={endpoint}
        context={context}
        filters={filters}
        onClose={() => setWizardOpen(false)}
        onApplied={async () => {
          await load();
          await loadBatches();
        }}
      />
    </div>
  );
}

export function GstBooksSalesPage() {
  return <BooksPage title="Books Sales" endpoint="sales" deleteEndpoint="sales" />;
}

export function GstBooksPurchasesPage() {
  return <BooksPage title="Books Purchases" endpoint="purchases" deleteEndpoint="purchases" />;
}

export function GstReconciliationPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const list = useListState();
  const [mode, setMode] = useState<"sales" | "purchases" | "einvoice" | "gstr3b">("sales");
  const [summary, setSummary] = useState<unknown>(null);
  const [sections, setSections] = useState<Array<{ key: string; rows: TableRow[] }>>([]);
  const [selectedSection, setSelectedSection] = useState("");

  const load = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    list.start();
    try {
      const endpoint = `/compliance/gst/reconciliation/${mode}/${context.clientId}`;
      const response = await api.get(endpoint, {
        params: buildParams(filters, { withPeriod: true, withRange: true }),
      });
      const data = extractData(response.data);

      const builtSections: Array<{ key: string; rows: TableRow[] }> = [];
      if (mode === "sales") {
        builtSections.push({ key: "matched", rows: toTableRows(getAtPath(data, ["matched"])) });
        builtSections.push({ key: "mismatched", rows: toTableRows(getAtPath(data, ["mismatched"])) });
        builtSections.push({ key: "missingInGstr1", rows: toTableRows(getAtPath(data, ["missingInGstr1"])) });
        builtSections.push({ key: "missingInBooks", rows: toTableRows(getAtPath(data, ["missingInBooks"])) });
        setSummary(getAtPath(data, ["summary"]) ?? null);
      } else if (mode === "purchases") {
        builtSections.push({ key: "matched", rows: toTableRows(getAtPath(data, ["matched"])) });
        builtSections.push({ key: "mismatched", rows: toTableRows(getAtPath(data, ["mismatched"])) });
        builtSections.push({ key: "missingIn2B", rows: toTableRows(getAtPath(data, ["missingIn2B"])) });
        builtSections.push({ key: "missingInBooks", rows: toTableRows(getAtPath(data, ["missingInBooks"])) });
        builtSections.push({ key: "itcMismatches", rows: toTableRows(getAtPath(data, ["itcMismatches"])) });
        setSummary(getAtPath(data, ["summary"]) ?? null);
      } else if (mode === "einvoice") {
        builtSections.push({ key: "matched", rows: toTableRows(getAtPath(data, ["matched"])) });
        builtSections.push({ key: "mismatched", rows: toTableRows(getAtPath(data, ["mismatched"])) });
        builtSections.push({ key: "missingInEinvoice", rows: toTableRows(getAtPath(data, ["missingInEinvoice"])) });
        builtSections.push({ key: "missingInBooks", rows: toTableRows(getAtPath(data, ["missingInBooks"])) });
        setSummary(getAtPath(data, ["summary"]) ?? null);
      } else {
        builtSections.push({ key: "gstr1Summary", rows: toTableRows(getAtPath(data, ["gstr1Summary"])) });
        builtSections.push({ key: "gstr2bSummary", rows: toTableRows(getAtPath(data, ["gstr2bSummary"])) });
        builtSections.push({
          key: "outwardComparisons",
          rows: toTableRows(getAtPath(data, ["reconciliation", "outwardSupplies", "comparisons"])),
        });
        builtSections.push({
          key: "itcComparisons",
          rows: toTableRows(getAtPath(data, ["reconciliation", "itcComparison", "comparisons"])),
        });
        builtSections.push({
          key: "taxLiabilityComparisons",
          rows: toTableRows(getAtPath(data, ["reconciliation", "taxLiability", "comparisons"])),
        });
        setSummary(getAtPath(data, ["reconciliation"]) ?? null);
      }

      const nonEmpty = builtSections.filter((section) => section.rows.length > 0);
      setSections(nonEmpty.length ? nonEmpty : builtSections.slice(0, 1));
      setSelectedSection((current) => {
        if (nonEmpty.some((item) => item.key === current)) return current;
        const fallback = nonEmpty[0]?.key || builtSections[0]?.key || "";
        return fallback;
      });
      list.done();
    } catch (error: unknown) {
      setSummary(null);
      setSections([]);
      setSelectedSection("");
      list.fail(toErrorMessage(error, "Failed to load reconciliation data."));
    }
  }, [context?.clientId, filters, list, mode]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedRows = useMemo(() => {
    return sections.find((section) => section.key === selectedSection)?.rows || [];
  }, [sections, selectedSection]);

  const metrics = useMemo(() => inferMetrics(summary), [summary]);

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Reconciliation"
        subtitle="Compare returns and books with live sidecar APIs."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Reconciliation Type">
            <select
              value={mode}
              onChange={(event) => setMode(event.target.value as typeof mode)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[190px]"
            >
              <option value="sales">Sales (GSTR-1 vs Books)</option>
              <option value="purchases">Purchases (GSTR-2B vs Books)</option>
              <option value="einvoice">E-Invoice vs Books</option>
              <option value="gstr3b">GSTR-3B Control</option>
            </select>
          </Field>
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            onRefresh={() => void load()}
            refreshing={list.state.loading}
          />
        </div>
      </Header>

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}

      <Section title="Summary" subtitle="Computed reconciliation status">
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title="Reconciliation Details" subtitle="Matched/mismatched and exception buckets">
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {sections.map((section) => (
              <button
                key={section.key}
                onClick={() => setSelectedSection(section.key)}
                className={`h-8 px-3 rounded-lg border text-xs font-medium transition ${
                  selectedSection === section.key
                    ? "bg-primary-600 border-primary-600 text-white"
                    : "border-slate-200 text-slate-700 hover:bg-slate-50"
                }`}
              >
                {humanize(section.key)} ({section.rows.length})
              </button>
            ))}
          </div>
          <DataTable
            rows={selectedRows}
            emptyMessage={list.state.loading ? "Loading..." : "No reconciliation rows found for selected filters."}
          />
        </div>
      </Section>
    </div>
  );
}

export function GstReportsPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const overview = useListState();
  const explorer = useListState();
  const [totals, setTotals] = useState<unknown>(null);
  const [complianceSummary, setComplianceSummary] = useState<unknown>(null);
  const [periods, setPeriods] = useState<TableRow[]>([]);
  const [pendingActions, setPendingActions] = useState<TableRow[]>([]);
  const [view, setView] = useState<"overview" | "advanced" | "core" | "operational" | "filing">("overview");

  const [advancedGroup, setAdvancedGroup] = useState("outward");
  const [coreGroup, setCoreGroup] = useState("gstr1-books");
  const [operationalGroup, setOperationalGroup] = useState("action-lists");
  const [selectedReportKey, setSelectedReportKey] = useState("customer-variance");
  const [reportPayload, setReportPayload] = useState<unknown>(null);
  const [reportDatasets, setReportDatasets] = useState<DatasetView[]>([]);
  const [activeReportDataset, setActiveReportDataset] = useState("");
  const [reportMessage, setReportMessage] = useState("");

  const [filingType, setFilingType] = useState<"gstr1" | "gstr3b">("gstr1");
  const [filingPayload, setFilingPayload] = useState<unknown>(null);
  const [filingDatasets, setFilingDatasets] = useState<DatasetView[]>([]);
  const [activeFilingDataset, setActiveFilingDataset] = useState("");
  const [filingDrillRows, setFilingDrillRows] = useState<TableRow[]>([]);
  const [filingBusy, setFilingBusy] = useState(false);
  const [filingMessage, setFilingMessage] = useState("");
  const [filingError, setFilingError] = useState("");
  const [drillSchedule, setDrillSchedule] = useState("b2b");
  const [drillTable, setDrillTable] = useState("3.1");
  const [drillSection, setDrillSection] = useState("");
  const [drillGstin, setDrillGstin] = useState("");
  const [drillHsn, setDrillHsn] = useState("");
  const [drillRate, setDrillRate] = useState("");

  const advancedGroups = useMemo(
    () => ({
      outward: [
        { key: "customer-variance", label: "Customer Variance", endpoint: "/compliance/gst/advanced-reports/outward/customer-variance" },
        { key: "invoice-gaps", label: "Invoice Gaps", endpoint: "/compliance/gst/advanced-reports/outward/invoice-gaps" },
        { key: "rate-summary", label: "Rate Summary", endpoint: "/compliance/gst/advanced-reports/outward/rate-summary" },
        { key: "tax-head-variance", label: "Tax Head Variance", endpoint: "/compliance/gst/advanced-reports/outward/tax-head-variance" },
        { key: "hsn-mismatch", label: "HSN Mismatch", endpoint: "/compliance/gst/advanced-reports/outward/hsn-mismatch" },
        { key: "credit-notes", label: "Credit Notes", endpoint: "/compliance/gst/advanced-reports/outward/credit-notes" },
        { key: "rounding-diffs", label: "Rounding Diffs", endpoint: "/compliance/gst/advanced-reports/outward/rounding-diffs" },
        { key: "pos-mismatch", label: "POS Mismatch", endpoint: "/compliance/gst/advanced-reports/outward/pos-mismatch" },
      ],
      gstr3b: [
        { key: "liability-variance", label: "Liability Variance", endpoint: "/compliance/gst/advanced-reports/gstr3b/liability-variance" },
        { key: "tax-utilisation", label: "Tax Utilisation", endpoint: "/compliance/gst/advanced-reports/gstr3b/tax-utilisation" },
        { key: "trend", label: "Trend", endpoint: "/compliance/gst/advanced-reports/gstr3b/trend" },
      ],
      inward: [
        { key: "vendor-scorecard", label: "Vendor Scorecard", endpoint: "/compliance/gst/advanced-reports/inward/vendor-scorecard" },
        { key: "itc-at-risk", label: "ITC At Risk", endpoint: "/compliance/gst/advanced-reports/inward/itc-at-risk" },
        { key: "duplicate-itc", label: "Duplicate ITC", endpoint: "/compliance/gst/advanced-reports/inward/duplicate-itc" },
        { key: "vendor-gstin-mismatch", label: "Vendor GSTIN Mismatch", endpoint: "/compliance/gst/advanced-reports/inward/vendor-gstin-mismatch" },
      ],
      "itc-control": [
        {
          key: "available-vs-claimed",
          label: "Available vs Claimed",
          endpoint: "/compliance/gst/advanced-reports/itc-control/available-vs-claimed",
        },
        { key: "heatmap", label: "Heatmap", endpoint: "/compliance/gst/advanced-reports/itc-control/heatmap" },
      ],
      audit: [
        { key: "three-way-outward", label: "Three-way Outward", endpoint: "/compliance/gst/advanced-reports/audit/three-way-outward" },
        { key: "three-way-inward", label: "Three-way Inward", endpoint: "/compliance/gst/advanced-reports/audit/three-way-inward" },
        { key: "duplicate-outward", label: "Duplicate Outward", endpoint: "/compliance/gst/advanced-reports/audit/duplicate-outward" },
        { key: "unusual-patterns", label: "Unusual Patterns", endpoint: "/compliance/gst/advanced-reports/audit/unusual-patterns" },
        { key: "gstin-validity", label: "GSTIN Validity", endpoint: "/compliance/gst/advanced-reports/audit/gstin-validity" },
      ],
    }),
    []
  );

  const coreGroups = useMemo(
    () => ({
      "gstr1-books": [
        { key: "missing-in-gstr1", label: "Missing in GSTR-1", endpoint: "/compliance/gst/core-reports/gstr1-books/missing-in-gstr1" },
        { key: "missing-in-books", label: "Missing in Books", endpoint: "/compliance/gst/core-reports/gstr1-books/missing-in-books" },
        { key: "value-mismatch", label: "Value Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/value-mismatch" },
        { key: "pos-mismatch", label: "POS Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/pos-mismatch" },
        { key: "tax-type-mismatch", label: "Tax Type Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/tax-type-mismatch" },
        { key: "rate-mismatch", label: "Rate Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/rate-mismatch" },
        { key: "date-mismatch", label: "Date Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/date-mismatch" },
        { key: "cdn-mismatch", label: "CDN Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/cdn-mismatch" },
        { key: "b2b-b2c-mismatch", label: "B2B/B2C Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/b2b-b2c-mismatch" },
        { key: "hsn-summary", label: "HSN Summary", endpoint: "/compliance/gst/core-reports/gstr1-books/hsn-summary" },
      ],
      "gstr3b-gstr1": [
        { key: "liability-variance", label: "Liability Variance", endpoint: "/compliance/gst/core-reports/gstr3b-gstr1/liability-variance" },
        { key: "rate-wise", label: "Rate-wise", endpoint: "/compliance/gst/core-reports/gstr3b-gstr1/rate-wise" },
        { key: "section-wise", label: "Section-wise", endpoint: "/compliance/gst/core-reports/gstr3b-gstr1/section-wise" },
        { key: "top-variance", label: "Top Variance", endpoint: "/compliance/gst/core-reports/gstr3b-gstr1/top-variance" },
      ],
      "gstr2b-books": [
        { key: "missing-in-2b", label: "Missing in 2B", endpoint: "/compliance/gst/core-reports/gstr2b-books/missing-in-2b" },
        { key: "missing-in-books", label: "Missing in Books", endpoint: "/compliance/gst/core-reports/gstr2b-books/missing-in-books" },
        { key: "amount-mismatch", label: "Amount Mismatch", endpoint: "/compliance/gst/core-reports/gstr2b-books/amount-mismatch" },
        { key: "supplier-missing", label: "Supplier Missing", endpoint: "/compliance/gst/core-reports/gstr2b-books/supplier-missing" },
        { key: "itc-ageing", label: "ITC Ageing", endpoint: "/compliance/gst/core-reports/gstr2b-books/itc-ageing" },
      ],
      "gstr3b-gstr2b": [
        { key: "itc-comparison", label: "ITC Comparison", endpoint: "/compliance/gst/core-reports/gstr3b-gstr2b/itc-comparison" },
        { key: "vendor-variance", label: "Vendor Variance", endpoint: "/compliance/gst/core-reports/gstr3b-gstr2b/vendor-variance" },
      ],
      "books-gstr3b": [
        { key: "output-comparison", label: "Output Comparison", endpoint: "/compliance/gst/core-reports/books-gstr3b/output-comparison" },
        { key: "net-payable", label: "Net Payable", endpoint: "/compliance/gst/core-reports/books-gstr3b/net-payable" },
      ],
    }),
    []
  );

  const operationalGroups = useMemo(
    () => ({
      "action-lists": [
        { key: "vendor-followup", label: "Vendor Follow-up", endpoint: "/compliance/gst/operational-reports/vendor-followup" },
        { key: "customer-followup", label: "Customer Follow-up", endpoint: "/compliance/gst/operational-reports/customer-followup" },
        { key: "invoice-errors", label: "Invoice Errors", endpoint: "/compliance/gst/operational-reports/invoice-errors" },
        { key: "audit-trail", label: "Audit Trail", endpoint: "/compliance/gst/operational-reports/audit-trail" },
      ],
      dashboard: [
        { key: "health-score", label: "Health Score", endpoint: "/compliance/gst/operational-reports/dashboard/health-score" },
        { key: "monthly-trend", label: "Monthly Trend", endpoint: "/compliance/gst/operational-reports/dashboard/monthly-trend" },
        { key: "top-vendors-gaps", label: "Top Vendor Gaps", endpoint: "/compliance/gst/operational-reports/dashboard/top-vendors-gaps" },
        { key: "top-customers-gaps", label: "Top Customer Gaps", endpoint: "/compliance/gst/operational-reports/dashboard/top-customers-gaps" },
      ],
    }),
    []
  );

  const load = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    overview.start();
    try {
      const [recoRes, complianceRes] = await Promise.all([
        api.get(`/compliance/gst/reports/reconciliation-summary/${context.clientId}`, {
          params: buildParams(filters, { withPeriod: false, withRange: true }),
        }),
        api.get(`/compliance/gst/reports/compliance/${context.clientId}`, {
          params: { financialYearId: filters.financialYearId },
        }),
      ]);

      const recoData = extractData(recoRes.data);
      const complianceData = extractData(complianceRes.data);

      setTotals(getAtPath(recoData, ["totals"]) ?? null);
      setComplianceSummary(getAtPath(complianceData, ["summary"]) ?? null);
      setPeriods(toTableRows(getAtPath(recoData, ["periods"])));
      setPendingActions(toTableRows(getAtPath(complianceData, ["pendingActions"])));
      overview.done();
    } catch (error: unknown) {
      setTotals(null);
      setComplianceSummary(null);
      setPeriods([]);
      setPendingActions([]);
      overview.fail(toErrorMessage(error, "Failed to load reports data."));
    }
  }, [context?.clientId, filters, overview]);

  useEffect(() => {
    void load();
  }, [load]);

  const currentAdvancedReports = advancedGroups[advancedGroup as keyof typeof advancedGroups] || [];
  const currentCoreReports = coreGroups[coreGroup as keyof typeof coreGroups] || [];
  const currentOperationalReports = operationalGroups[operationalGroup as keyof typeof operationalGroups] || [];

  useEffect(() => {
    if (view === "advanced") {
      const first = currentAdvancedReports[0];
      if (first && !currentAdvancedReports.some((item) => item.key === selectedReportKey)) {
        setSelectedReportKey(first.key);
      }
    } else if (view === "core") {
      const first = currentCoreReports[0];
      if (first && !currentCoreReports.some((item) => item.key === selectedReportKey)) {
        setSelectedReportKey(first.key);
      }
    } else if (view === "operational") {
      const first = currentOperationalReports[0];
      if (first && !currentOperationalReports.some((item) => item.key === selectedReportKey)) {
        setSelectedReportKey(first.key);
      }
    }
  }, [currentAdvancedReports, currentCoreReports, currentOperationalReports, selectedReportKey, view]);

  const selectedReport = useMemo(() => {
    if (view === "advanced") return currentAdvancedReports.find((item) => item.key === selectedReportKey) || null;
    if (view === "core") return currentCoreReports.find((item) => item.key === selectedReportKey) || null;
    if (view === "operational") return currentOperationalReports.find((item) => item.key === selectedReportKey) || null;
    return null;
  }, [currentAdvancedReports, currentCoreReports, currentOperationalReports, selectedReportKey, view]);

  const runSelectedReport = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId || !selectedReport) return;
    explorer.start();
    setReportMessage("");
    try {
      const response = await api.get(`${selectedReport.endpoint}/${context.clientId}`, {
        params: buildParams(filters, { withPeriod: false, withRange: true }),
      });
      const payload = extractData(response.data);
      const datasets = collectReportDatasets(payload);
      setReportPayload(payload);
      setReportDatasets(datasets);
      setActiveReportDataset((current) => {
        if (datasets.some((item) => item.key === current)) return current;
        return datasets[0]?.key || "";
      });
      explorer.done();
      setReportMessage(`Loaded ${selectedReport.label}.`);
    } catch (error: unknown) {
      setReportPayload(null);
      setReportDatasets([]);
      setActiveReportDataset("");
      explorer.fail(toErrorMessage(error, `Failed to load ${selectedReport.label}.`));
    }
  }, [context?.clientId, explorer, filters, selectedReport]);

  const loadFiling = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    setFilingBusy(true);
    setFilingError("");
    setFilingMessage("");
    try {
      const endpoint =
        filingType === "gstr1"
          ? `/compliance/gst/reports/gstr1-filing/${context.clientId}`
          : `/compliance/gst/reports/gstr3b-filing/${context.clientId}`;
      const params: Record<string, string> = { financialYearId: filters.financialYearId };
      if (filters.returnPeriod) params.returnPeriod = filters.returnPeriod;
      else if (filters.startDate && filters.endDate) {
        params.start_date = filters.startDate;
        params.end_date = filters.endDate;
      }
      const response = await api.get(endpoint, { params });
      const payload = extractData(response.data);
      const datasets = collectReportDatasets(payload).filter((item) => !item.key.startsWith("_raw"));
      setFilingPayload(payload);
      setFilingDatasets(datasets);
      setActiveFilingDataset((current) => {
        if (datasets.some((item) => item.key === current)) return current;
        return datasets[0]?.key || "";
      });
      setFilingDrillRows([]);
      setFilingMessage(`Loaded ${filingType.toUpperCase()} filing view.`);
    } catch (error: unknown) {
      setFilingPayload(null);
      setFilingDatasets([]);
      setActiveFilingDataset("");
      setFilingDrillRows([]);
      setFilingError(toErrorMessage(error, "Failed to load filing report."));
    } finally {
      setFilingBusy(false);
    }
  }, [context?.clientId, filingType, filters.endDate, filters.financialYearId, filters.returnPeriod, filters.startDate]);

  const loadFilingDrilldown = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    if (!filters.returnPeriod) {
      setFilingError("Return period is required for drilldown.");
      return;
    }
    setFilingBusy(true);
    setFilingError("");
    try {
      if (filingType === "gstr1") {
        const response = await api.get(`/compliance/gst/reports/gstr1-filing/${context.clientId}/drilldown`, {
          params: {
            financialYearId: filters.financialYearId,
            returnPeriod: filters.returnPeriod,
            schedule: drillSchedule,
            gstin: drillGstin || undefined,
            hsn: drillHsn || undefined,
            rate: drillRate || undefined,
          },
        });
        setFilingDrillRows(toTableRows(getAtPath(extractData(response.data), ["records"])));
      } else {
        const response = await api.get(`/compliance/gst/reports/gstr3b-filing/${context.clientId}/drilldown`, {
          params: {
            financialYearId: filters.financialYearId,
            returnPeriod: filters.returnPeriod,
            table: drillTable,
            section: drillSection || undefined,
          },
        });
        setFilingDrillRows(toTableRows(getAtPath(extractData(response.data), ["records"])));
      }
      setFilingMessage("Drilldown loaded.");
    } catch (error: unknown) {
      setFilingDrillRows([]);
      setFilingError(toErrorMessage(error, "Failed to load drilldown."));
    } finally {
      setFilingBusy(false);
    }
  };

  const metrics = useMemo(() => [...inferMetrics(totals, 6), ...inferMetrics(complianceSummary, 6)], [totals, complianceSummary]);
  const selectedReportRows = useMemo(
    () => reportDatasets.find((item) => item.key === activeReportDataset)?.rows ?? [],
    [activeReportDataset, reportDatasets]
  );
  const selectedFilingRows = useMemo(
    () => filingDatasets.find((item) => item.key === activeFilingDataset)?.rows ?? [],
    [activeFilingDataset, filingDatasets]
  );
  const reportMetrics = useMemo(() => inferMetrics(reportPayload, 16), [reportPayload]);
  const filingMetrics = useMemo(() => inferMetrics(filingPayload, 16), [filingPayload]);

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Reports"
        subtitle="Overview, advanced/core/operational reports, and filing drilldowns."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          showPeriod={false}
          showRange
          onRefresh={() => void load()}
          refreshing={overview.state.loading}
        />
      </Header>

      <Section title="Report Suites" subtitle="Choose report family">
        <TabStrip
          tabs={[
            { key: "overview", label: "Overview", count: periods.length },
            { key: "advanced", label: "Advanced", count: reportDatasets.length },
            { key: "core", label: "Core", count: reportDatasets.length },
            { key: "operational", label: "Operational", count: reportDatasets.length },
            { key: "filing", label: "Filing", count: filingDatasets.length },
          ]}
          activeKey={view}
          onChange={(key) => setView(key as "overview" | "advanced" | "core" | "operational" | "filing")}
        />
      </Section>

      {view === "overview" ? (
        <div className="space-y-4">
          {overview.state.error ? <ErrorMessage message={overview.state.error} /> : null}
          <Section title="Report Metrics" subtitle="Combined totals from reconciliation and compliance reports">
            <MetricGrid metrics={metrics} />
          </Section>
          <Section title="Period Totals" subtitle="From `/reports/reconciliation-summary/:clientId`">
            <DataTable
              rows={periods}
              emptyMessage={overview.state.loading ? "Loading period totals..." : "No period totals found."}
            />
          </Section>
          <Section title="Pending Actions" subtitle="From `/reports/compliance/:clientId`">
            <DataTable
              rows={pendingActions}
              emptyMessage={overview.state.loading ? "Loading pending actions..." : "No pending actions."}
            />
          </Section>
        </div>
      ) : null}

      {view === "advanced" || view === "core" || view === "operational" ? (
        <div className="space-y-4">
          {explorer.state.error ? <ErrorMessage message={explorer.state.error} /> : null}
          <MessageBanner message={reportMessage} type="success" />
          <Section title="Explorer" subtitle="Select group and report endpoint">
            <div className="flex flex-wrap items-end gap-2">
              {view === "advanced" ? (
                <Field label="Group">
                  <select
                    value={advancedGroup}
                    onChange={(event) => setAdvancedGroup(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                  >
                    <option value="outward">Outward</option>
                    <option value="gstr3b">GSTR-3B Control</option>
                    <option value="inward">Inward</option>
                    <option value="itc-control">ITC Control</option>
                    <option value="audit">Audit</option>
                  </select>
                </Field>
              ) : null}
              {view === "core" ? (
                <Field label="Group">
                  <select
                    value={coreGroup}
                    onChange={(event) => setCoreGroup(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                  >
                    <option value="gstr1-books">GSTR1 vs Books</option>
                    <option value="gstr3b-gstr1">GSTR3B vs GSTR1</option>
                    <option value="gstr2b-books">GSTR2B vs Books</option>
                    <option value="gstr3b-gstr2b">GSTR3B vs GSTR2B</option>
                    <option value="books-gstr3b">Books vs GSTR3B</option>
                  </select>
                </Field>
              ) : null}
              {view === "operational" ? (
                <Field label="Group">
                  <select
                    value={operationalGroup}
                    onChange={(event) => setOperationalGroup(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                  >
                    <option value="action-lists">Action Lists</option>
                    <option value="dashboard">Dashboard</option>
                  </select>
                </Field>
              ) : null}
              <Field label="Report">
                <select
                  value={selectedReportKey}
                  onChange={(event) => setSelectedReportKey(event.target.value)}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[280px]"
                >
                  {(view === "advanced" ? currentAdvancedReports : view === "core" ? currentCoreReports : currentOperationalReports).map(
                    (item) => (
                      <option key={item.key} value={item.key}>
                        {item.label}
                      </option>
                    )
                  )}
                </select>
              </Field>
              <button
                onClick={() => void runSelectedReport()}
                disabled={explorer.state.loading}
                className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
              >
                {explorer.state.loading ? "Loading..." : "Load Report"}
              </button>
            </div>
          </Section>
          <Section title="Metrics" subtitle="Inferred metrics from response payload">
            <MetricGrid metrics={reportMetrics} />
          </Section>
          <Section title="Datasets" subtitle="Rows extracted from endpoint response">
            {reportDatasets.length ? (
              <div className="space-y-3">
                <TabStrip
                  tabs={reportDatasets.map((dataset) => ({
                    key: dataset.key,
                    label: dataset.label,
                    count: dataset.rows.length,
                  }))}
                  activeKey={activeReportDataset}
                  onChange={setActiveReportDataset}
                />
                <DataTable
                  rows={selectedReportRows}
                  emptyMessage={explorer.state.loading ? "Loading dataset..." : "No rows available for selected dataset."}
                />
              </div>
            ) : (
              <p className="text-sm text-slate-500">Load a report to view datasets.</p>
            )}
          </Section>
        </div>
      ) : null}

      {view === "filing" ? (
        <div className="space-y-4">
          <MessageBanner message={filingError} type="error" />
          <MessageBanner message={filingMessage} type="success" />
          <Section title="Filing Views" subtitle="GSTR-1 filing and GSTR-3B filing screens">
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Filing Type">
                <select
                  value={filingType}
                  onChange={(event) => setFilingType(event.target.value as "gstr1" | "gstr3b")}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                >
                  <option value="gstr1">GSTR-1 Filing</option>
                  <option value="gstr3b">GSTR-3B Filing</option>
                </select>
              </Field>
              <button
                onClick={() => void loadFiling()}
                disabled={filingBusy}
                className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
              >
                {filingBusy ? "Loading..." : "Load Filing"}
              </button>
            </div>
          </Section>
          <Section title="Filing Metrics" subtitle="Inferred from filing payload">
            <MetricGrid metrics={filingMetrics} />
          </Section>
          <Section title="Filing Datasets" subtitle="Schedules/tables extracted from response">
            {filingDatasets.length ? (
              <div className="space-y-3">
                <TabStrip
                  tabs={filingDatasets.map((dataset) => ({
                    key: dataset.key,
                    label: dataset.label,
                    count: dataset.rows.length,
                  }))}
                  activeKey={activeFilingDataset}
                  onChange={setActiveFilingDataset}
                />
                <DataTable
                  rows={selectedFilingRows}
                  emptyMessage={filingBusy ? "Loading..." : "No filing rows available for selected dataset."}
                />
              </div>
            ) : (
              <p className="text-sm text-slate-500">Load filing data to inspect schedules/tables.</p>
            )}
          </Section>
          <Section title="Drilldown" subtitle="Filing drilldown endpoints">
            <div className="space-y-3">
              {filingType === "gstr1" ? (
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Schedule">
                    <select
                      value={drillSchedule}
                      onChange={(event) => setDrillSchedule(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                    >
                      <option value="b2b">B2B</option>
                      <option value="b2cLarge">B2C Large</option>
                      <option value="b2cSmall">B2C Small</option>
                      <option value="cdnr">CDNR</option>
                      <option value="cdnur">CDNUR</option>
                      <option value="exports">Exports</option>
                      <option value="nilRated">Nil Rated</option>
                      <option value="hsn">HSN</option>
                    </select>
                  </Field>
                  <Field label="GSTIN (optional)">
                    <input
                      type="text"
                      value={drillGstin}
                      onChange={(event) => setDrillGstin(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                    />
                  </Field>
                  <Field label="HSN (optional)">
                    <input
                      type="text"
                      value={drillHsn}
                      onChange={(event) => setDrillHsn(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[140px]"
                    />
                  </Field>
                  <Field label="Rate (optional)">
                    <input
                      type="text"
                      value={drillRate}
                      onChange={(event) => setDrillRate(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[120px]"
                    />
                  </Field>
                </div>
              ) : (
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Table">
                    <select
                      value={drillTable}
                      onChange={(event) => setDrillTable(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[160px]"
                    >
                      <option value="3.1">Table 3.1</option>
                      <option value="3.2">Table 3.2</option>
                      <option value="4">Table 4</option>
                    </select>
                  </Field>
                  <Field label="Section (optional)">
                    <input
                      type="text"
                      value={drillSection}
                      onChange={(event) => setDrillSection(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                    />
                  </Field>
                </div>
              )}
              <button
                onClick={() => void loadFilingDrilldown()}
                disabled={filingBusy}
                className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                {filingBusy ? "Loading Drilldown..." : "Load Drilldown"}
              </button>
              <DataTable rows={filingDrillRows} emptyMessage={filingBusy ? "Loading drilldown..." : "No drilldown rows loaded."} />
            </div>
          </Section>
        </div>
      ) : null}
    </div>
  );
}

export function GstTaggingPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const [activeView, setActiveView] = useState<
    "gstr1" | "gstr2b" | "einvoice" | "b2c" | "all-gstr1" | "all-gstr2b" | "tagged-gstr1" | "tagged-gstr2b"
  >("gstr1");
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [message, setMessage] = useState("");
  const [summaries, setSummaries] = useState<SummaryByModule>({
    gstr1: null,
    einvoice: null,
    gstr2b: null,
  });
  const [pendingByModule, setPendingByModule] = useState<Record<"gstr1" | "gstr2b" | "einvoice", TableRow[]>>({
    gstr1: [],
    gstr2b: [],
    einvoice: [],
  });
  const [untaggedByModule, setUntaggedByModule] = useState<
    Record<"gstr1" | "gstr2b" | "einvoice", { source: TableRow[]; books: TableRow[] }>
  >({
    gstr1: { source: [], books: [] },
    gstr2b: { source: [], books: [] },
    einvoice: { source: [], books: [] },
  });
  const [allRowsByModule, setAllRowsByModule] = useState<Record<"gstr1" | "gstr2b", TableRow[]>>({
    gstr1: [],
    gstr2b: [],
  });
  const [taggedByModule, setTaggedByModule] = useState<Record<"gstr1" | "gstr2b", TableRow[]>>({
    gstr1: [],
    gstr2b: [],
  });
  const [manualSelect, setManualSelect] = useState<
    Record<"gstr1" | "gstr2b" | "einvoice", { sourceId: string; booksId: string }>
  >({
    gstr1: { sourceId: "", booksId: "" },
    gstr2b: { sourceId: "", booksId: "" },
    einvoice: { sourceId: "", booksId: "" },
  });
  const [allStatusFilter, setAllStatusFilter] = useState<"all" | "matched" | "pending" | "missing_gst" | "missing_books" | "untagged">("all");
  const [allSearch, setAllSearch] = useState("");
  const [taggedMatchType, setTaggedMatchType] = useState<"all" | "exact" | "partial" | "manual">("all");
  const [b2cSummary, setB2cSummary] = useState<JsonRecord | null>(null);
  const [b2cDetails, setB2cDetails] = useState<TableRow[]>([]);

  const load = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const params = buildParams(filters, { withPeriod: true, withRange: false });
      const fy = Number(filters.financialYearId);
      const clientId = context.clientId;

      const [g1Summary, g2Summary, eSummary] = await Promise.all([
        api.get(`/compliance/gst/tagging/gstr1-books/summary/${clientId}`, { params }),
        api.get(`/compliance/gst/tagging/gstr2b-purchases/summary/${clientId}`, { params }),
        api.get(`/compliance/gst/tagging/einvoice-books/summary/${clientId}`, { params }),
      ]);

      const [g1Pending, g2Pending, ePending] = await Promise.all([
        api.get(`/compliance/gst/tagging/gstr1-books/pending/${clientId}`, { params: { financialYearId: fy } }),
        api.get(`/compliance/gst/tagging/gstr2b-purchases/pending/${clientId}`, { params: { financialYearId: fy } }),
        api.get(`/compliance/gst/tagging/einvoice-books/pending/${clientId}`, { params: { financialYearId: fy } }),
      ]);

      const [g1UntaggedSource, g1UntaggedBooks, g2UntaggedSource, g2UntaggedBooks, eUntaggedSource, eUntaggedBooks] =
        await Promise.all([
          api.get(`/compliance/gst/tagging/gstr1-books/untagged/${clientId}`, {
            params: { financialYearId: fy, source: "gstr1", returnPeriod: filters.returnPeriod || undefined },
          }),
          api.get(`/compliance/gst/tagging/gstr1-books/untagged/${clientId}`, {
            params: { financialYearId: fy, source: "books", returnPeriod: filters.returnPeriod || undefined },
          }),
          api.get(`/compliance/gst/tagging/gstr2b-purchases/untagged/${clientId}`, {
            params: { financialYearId: fy, source: "gstr2b", returnPeriod: filters.returnPeriod || undefined },
          }),
          api.get(`/compliance/gst/tagging/gstr2b-purchases/untagged/${clientId}`, {
            params: { financialYearId: fy, source: "books", returnPeriod: filters.returnPeriod || undefined },
          }),
          api.get(`/compliance/gst/tagging/einvoice-books/untagged/${clientId}`, {
            params: { financialYearId: fy, source: "einvoice", returnPeriod: filters.returnPeriod || undefined },
          }),
          api.get(`/compliance/gst/tagging/einvoice-books/untagged/${clientId}`, {
            params: { financialYearId: fy, source: "books", returnPeriod: filters.returnPeriod || undefined },
          }),
        ]);

      const [allG1Res, allG2Res, taggedG1Res, taggedG2Res, b2cSummaryRes, b2cDetailRes] = await Promise.all([
        api.get(`/compliance/gst/tagging/gstr1-books/all/${clientId}`, {
          params: { financialYearId: fy, returnPeriod: filters.returnPeriod || undefined },
        }),
        api.get(`/compliance/gst/tagging/gstr2b-purchases/all/${clientId}`, {
          params: { financialYearId: fy, returnPeriod: filters.returnPeriod || undefined },
        }),
        api.get(`/compliance/gst/tagging/gstr1-books/tagged/${clientId}`, {
          params: { financialYearId: fy, returnPeriod: filters.returnPeriod || undefined },
        }),
        api.get(`/compliance/gst/tagging/gstr2b-purchases/tagged/${clientId}`, {
          params: { financialYearId: fy, returnPeriod: filters.returnPeriod || undefined },
        }),
        api.get(`/compliance/gst/tagging/b2c/summary/${clientId}`, { params: { financialYearId: fy, returnPeriod: filters.returnPeriod || undefined } }),
        api.get(`/compliance/gst/tagging/b2c/detailed/${clientId}`, { params: { financialYearId: fy, returnPeriod: filters.returnPeriod || undefined } }),
      ]);

      setSummaries({
        gstr1: isRecord(extractData(g1Summary.data)) ? (extractData(g1Summary.data) as JsonRecord) : null,
        gstr2b: isRecord(extractData(g2Summary.data)) ? (extractData(g2Summary.data) as JsonRecord) : null,
        einvoice: isRecord(extractData(eSummary.data)) ? (extractData(eSummary.data) as JsonRecord) : null,
      });
      setPendingByModule({
        gstr1: toTableRows(getAtPath(extractData(g1Pending.data), ["pendingTags"])),
        gstr2b: toTableRows(getAtPath(extractData(g2Pending.data), ["pendingTags"])),
        einvoice: toTableRows(getAtPath(extractData(ePending.data), ["pendingTags"])),
      });
      setUntaggedByModule({
        gstr1: {
          source: toTableRows(getAtPath(extractData(g1UntaggedSource.data), ["records"])),
          books: toTableRows(getAtPath(extractData(g1UntaggedBooks.data), ["records"])),
        },
        gstr2b: {
          source: toTableRows(getAtPath(extractData(g2UntaggedSource.data), ["records"])),
          books: toTableRows(getAtPath(extractData(g2UntaggedBooks.data), ["records"])),
        },
        einvoice: {
          source: toTableRows(getAtPath(extractData(eUntaggedSource.data), ["records"])),
          books: toTableRows(getAtPath(extractData(eUntaggedBooks.data), ["records"])),
        },
      });
      setAllRowsByModule({
        gstr1: toTableRows(getAtPath(extractData(allG1Res.data), ["records"])),
        gstr2b: toTableRows(getAtPath(extractData(allG2Res.data), ["records"])),
      });
      setTaggedByModule({
        gstr1: toTableRows(getAtPath(extractData(taggedG1Res.data), ["records"])),
        gstr2b: toTableRows(getAtPath(extractData(taggedG2Res.data), ["records"])),
      });
      setB2cSummary(isRecord(extractData(b2cSummaryRes.data)) ? (extractData(b2cSummaryRes.data) as JsonRecord) : null);
      setB2cDetails(toTableRows(getAtPath(extractData(b2cDetailRes.data), ["records"])));
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to load tagging data."));
    } finally {
      setLoading(false);
    }
  }, [context?.clientId, filters.financialYearId, filters.returnPeriod]);

  useEffect(() => {
    void load();
  }, [load]);

  const runAutoTag = async (module: "gstr1" | "gstr2b" | "einvoice") => {
    if (!context?.clientId || !filters.financialYearId) return;
    const endpoint =
      module === "gstr1"
        ? `/compliance/gst/tagging/gstr1-books/auto-tag/${context.clientId}`
        : module === "gstr2b"
          ? `/compliance/gst/tagging/gstr2b-purchases/auto-tag/${context.clientId}`
          : `/compliance/gst/tagging/einvoice-books/auto-tag/${context.clientId}`;
    try {
      setErrorMessage("");
      setMessage("");
      await api.post(endpoint, {
        financialYearId: Number(filters.financialYearId),
        returnPeriod: filters.returnPeriod || undefined,
      });
      setMessage(`Auto-tag completed for ${module.toUpperCase()}.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Auto-tag failed."));
    }
  };

  const confirmPending = async (module: "gstr1" | "gstr2b" | "einvoice", tagId: number, confirm: boolean) => {
    if (!tagId) return;
    const endpoint =
      module === "gstr1"
        ? `/compliance/gst/tagging/gstr1-books/${tagId}/confirm`
        : module === "gstr2b"
          ? `/compliance/gst/tagging/gstr2b-purchases/${tagId}/confirm`
          : `/compliance/gst/tagging/einvoice-books/${tagId}/confirm`;
    try {
      setErrorMessage("");
      await api.patch(endpoint, { confirm });
      setMessage(confirm ? "Tag confirmed." : "Tag rejected.");
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to update tag."));
    }
  };

  const manualTag = async (module: "gstr1" | "gstr2b" | "einvoice") => {
    if (!context?.clientId || !filters.financialYearId) return;
    const selected = manualSelect[module];
    const sourceId = Number(selected.sourceId);
    const booksId = Number(selected.booksId);
    if (!sourceId || !booksId) {
      setErrorMessage("Select both source and books rows for manual tag.");
      return;
    }
    const endpoint =
      module === "gstr1"
        ? "/compliance/gst/tagging/gstr1-books/manual"
        : module === "gstr2b"
          ? "/compliance/gst/tagging/gstr2b-purchases/manual"
          : "/compliance/gst/tagging/einvoice-books/manual";

    const payload: Record<string, unknown> = {
      clientId: context.clientId,
      financialYearId: Number(filters.financialYearId),
    };
    if (module === "gstr1") {
      payload.gstr1Id = sourceId;
      payload.booksSalesId = booksId;
    } else if (module === "gstr2b") {
      payload.gstr2bId = sourceId;
      payload.booksPurchasesId = booksId;
    } else {
      payload.einvoiceId = sourceId;
      payload.booksSalesId = booksId;
    }

    try {
      setErrorMessage("");
      await api.post(endpoint, payload);
      setMessage("Manual tag created.");
      setManualSelect((current) => ({ ...current, [module]: { sourceId: "", booksId: "" } }));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Manual tag failed."));
    }
  };

  const restoreTags = async (module: "gstr1" | "gstr2b") => {
    if (!context?.clientId || !filters.financialYearId) return;
    const endpoint =
      module === "gstr1"
        ? `/compliance/gst/tagging/gstr1-books/restore-tags/${context.clientId}`
        : `/compliance/gst/tagging/gstr2b-purchases/restore-tags/${context.clientId}`;
    try {
      setErrorMessage("");
      setMessage("");
      const response = await api.post(endpoint, { financialYearId: Number(filters.financialYearId) });
      const restored = toInteger(getAtPath(extractData(response.data), ["restoredTags"])) ?? 0;
      setMessage(`Restored ${restored} ${module.toUpperCase()} tags.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Restore tags failed."));
    }
  };

  const untag = async (module: "gstr1" | "gstr2b", tagId: number) => {
    if (!tagId) return;
    if (!window.confirm("Remove this tag?")) return;
    const endpoint =
      module === "gstr1"
        ? `/compliance/gst/tagging/gstr1-books/${tagId}`
        : `/compliance/gst/tagging/gstr2b-purchases/${tagId}`;
    try {
      setErrorMessage("");
      await api.delete(endpoint);
      setMessage("Tag removed.");
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to remove tag."));
    }
  };

  const moduleMetrics = {
    gstr1: useMemo(() => inferMetrics(summaries.gstr1, 12), [summaries.gstr1]),
    gstr2b: useMemo(() => inferMetrics(summaries.gstr2b, 12), [summaries.gstr2b]),
    einvoice: useMemo(() => inferMetrics(summaries.einvoice, 12), [summaries.einvoice]),
  };

  const allRowsActive = activeView === "all-gstr2b" ? allRowsByModule.gstr2b : allRowsByModule.gstr1;
  const filteredAllRows = useMemo(() => {
    return allRowsActive.filter((row) => {
      const statusLabel = toText(row.status ?? null, "").toLowerCase();
      const matchType = toText(row.match_type ?? null, "").toLowerCase();
      const source = toText(row.source ?? null, "").toLowerCase();
      if (allStatusFilter === "matched" && !(statusLabel.includes("tagged") || matchType === "manual")) return false;
      if (allStatusFilter === "pending" && !(statusLabel.includes("pending") || matchType === "partial")) return false;
      if (allStatusFilter === "missing_gst" && source !== "books") return false;
      if (allStatusFilter === "missing_books" && source === "books") return false;
      if (allStatusFilter === "untagged" && !statusLabel.includes("untagged")) return false;
      if (allSearch) {
        const query = allSearch.toLowerCase();
        const joined = Object.values(row).map((value) => toText(value, "")).join(" ").toLowerCase();
        if (!joined.includes(query)) return false;
      }
      return true;
    });
  }, [allRowsActive, allSearch, allStatusFilter]);

  const taggedRowsActive = activeView === "tagged-gstr2b" ? taggedByModule.gstr2b : taggedByModule.gstr1;
  const filteredTaggedRows = useMemo(() => {
    if (taggedMatchType === "all") return taggedRowsActive;
    return taggedRowsActive.filter((row) => toText(row.match_type ?? null, "").toLowerCase() === taggedMatchType);
  }, [taggedMatchType, taggedRowsActive]);

  const renderModulePanel = (module: "gstr1" | "gstr2b" | "einvoice", title: string, sourceLabel: string, booksLabel: string) => {
    const pendingRows = pendingByModule[module];
    const untagged = untaggedByModule[module];
    const currentManual = manualSelect[module];
    const sourceOptions = untagged.source.slice(0, 200);
    const booksOptions = untagged.books.slice(0, 200);
    return (
      <div className="space-y-4">
        <Section
          title={title}
          subtitle="Summary, pending confirmations, and manual tagging."
          actions={
            <div className="flex items-center gap-2">
              <button
                onClick={() => void runAutoTag(module)}
                className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700"
              >
                Auto Tag
              </button>
              {module !== "einvoice" ? (
                <button
                  onClick={() => void restoreTags(module)}
                  className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
                >
                  Restore Tags
                </button>
              ) : null}
            </div>
          }
        >
          <MetricGrid metrics={moduleMetrics[module]} />
        </Section>

        <Section title="Pending Confirmations" subtitle="Partial matches needing review">
          {pendingRows.length ? (
            <div className="overflow-auto border border-slate-200 rounded-lg">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-2 py-2 text-left font-semibold text-slate-600">Source Invoice</th>
                    <th className="px-2 py-2 text-left font-semibold text-slate-600">Books Invoice</th>
                    <th className="px-2 py-2 text-left font-semibold text-slate-600">Match Score</th>
                    <th className="px-2 py-2 text-left font-semibold text-slate-600">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingRows.map((row, index) => {
                    const tagId = toInteger(row.id);
                    const sourceInvoice =
                      toText((row as TableRow)[`${module}_invoice`], "") ||
                      toText((row as TableRow)[`${module === "einvoice" ? "einvoice" : module}_invoice`], "");
                    const booksInvoice = toText((row as TableRow).books_invoice, "");
                    return (
                      <tr key={`${tagId || index}`} className="border-t border-slate-100">
                        <td className="px-2 py-2">{sourceInvoice || "-"}</td>
                        <td className="px-2 py-2">{booksInvoice || "-"}</td>
                        <td className="px-2 py-2">{formatCell((row as TableRow).match_score ?? null)}</td>
                        <td className="px-2 py-2">
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => tagId && void confirmPending(module, tagId, true)}
                              className="h-7 px-2 rounded border border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                            >
                              Confirm
                            </button>
                            <button
                              onClick={() => tagId && void confirmPending(module, tagId, false)}
                              className="h-7 px-2 rounded border border-red-200 text-red-700 hover:bg-red-50"
                            >
                              Reject
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-slate-500">No pending confirmations.</p>
          )}
        </Section>

        <Section title="Manual Tagging" subtitle="Pick one source record and one books record to tag">
          <div className="grid lg:grid-cols-2 gap-3">
            <Field label={`${sourceLabel} Untagged`}>
              <select
                value={currentManual.sourceId}
                onChange={(event) =>
                  setManualSelect((current) => ({
                    ...current,
                    [module]: { ...current[module], sourceId: event.target.value },
                  }))
                }
                className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
              >
                <option value="">Select source</option>
                {sourceOptions.map((row, index) => {
                  const rowId = toInteger(row.id);
                  const label =
                    toText((row as TableRow).invoice_number, "") ||
                    toText((row as TableRow).note_number, "") ||
                    `Row ${index + 1}`;
                  return (
                    <option key={`${rowId || index}`} value={rowId || ""}>
                      {label}
                    </option>
                  );
                })}
              </select>
            </Field>
            <Field label={`${booksLabel} Untagged`}>
              <select
                value={currentManual.booksId}
                onChange={(event) =>
                  setManualSelect((current) => ({
                    ...current,
                    [module]: { ...current[module], booksId: event.target.value },
                  }))
                }
                className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
              >
                <option value="">Select books record</option>
                {booksOptions.map((row, index) => {
                  const rowId = toInteger(row.id);
                  const label = toText((row as TableRow).invoice_number, "") || `Row ${index + 1}`;
                  return (
                    <option key={`${rowId || index}`} value={rowId || ""}>
                      {label}
                    </option>
                  );
                })}
              </select>
            </Field>
          </div>
          <div className="pt-2">
            <button
              onClick={() => void manualTag(module)}
              className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700"
            >
              Create Manual Tag
            </button>
          </div>
        </Section>

        <Section title={`${sourceLabel} Untagged Records`} subtitle="Unmatched source-side rows">
          <DataTable rows={untagged.source} emptyMessage={loading ? "Loading..." : "No untagged source records."} />
        </Section>
        <Section title={`${booksLabel} Untagged Records`} subtitle="Unmatched books-side rows">
          <DataTable rows={untagged.books} emptyMessage={loading ? "Loading..." : "No untagged books records."} />
        </Section>
      </div>
    );
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Tagging"
        subtitle="Deep tagging workflow with pending reviews, manual mapping, all-transactions view, and B2C reconciliation."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          showRange={false}
          onRefresh={() => void load()}
          refreshing={loading}
        />
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section title="Views" subtitle="Switch between module-level tagging and consolidated views">
        <TabStrip
          tabs={[
            { key: "gstr1", label: "GSTR-1", count: pendingByModule.gstr1.length },
            { key: "gstr2b", label: "GSTR-2B", count: pendingByModule.gstr2b.length },
            { key: "einvoice", label: "E-Invoice", count: pendingByModule.einvoice.length },
            { key: "tagged-gstr1", label: "Tagged GSTR-1", count: taggedByModule.gstr1.length },
            { key: "tagged-gstr2b", label: "Tagged GSTR-2B", count: taggedByModule.gstr2b.length },
            { key: "b2c", label: "B2C", count: b2cDetails.length },
            { key: "all-gstr1", label: "All GSTR-1", count: allRowsByModule.gstr1.length },
            { key: "all-gstr2b", label: "All GSTR-2B", count: allRowsByModule.gstr2b.length },
          ]}
          activeKey={activeView}
          onChange={(key) =>
            setActiveView(
              key as "gstr1" | "gstr2b" | "einvoice" | "b2c" | "all-gstr1" | "all-gstr2b" | "tagged-gstr1" | "tagged-gstr2b"
            )
          }
        />
      </Section>

      {activeView === "gstr1" ? renderModulePanel("gstr1", "GSTR-1 vs Books Sales", "GSTR-1", "Books Sales") : null}
      {activeView === "gstr2b"
        ? renderModulePanel("gstr2b", "GSTR-2B vs Books Purchases", "GSTR-2B", "Books Purchases")
        : null}
      {activeView === "einvoice"
        ? renderModulePanel("einvoice", "E-Invoice vs Books Sales", "E-Invoice", "Books Sales")
        : null}

      {activeView === "b2c" ? (
        <div className="space-y-4">
          <Section title="B2C Summary" subtitle="GSTR-1 B2CS/B2CL versus Books B2C">
            <MetricGrid metrics={inferMetrics(b2cSummary, 16)} />
          </Section>
          <Section title="B2C Detailed Comparison" subtitle="By place of supply">
            <DataTable rows={b2cDetails} emptyMessage={loading ? "Loading..." : "No B2C comparison rows."} />
          </Section>
        </div>
      ) : null}

      {activeView === "all-gstr1" || activeView === "all-gstr2b" ? (
        <div className="space-y-4">
          <Section title="All Transactions Filter" subtitle="Status and text filters">
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Status">
                <select
                  value={allStatusFilter}
                  onChange={(event) =>
                    setAllStatusFilter(
                      event.target.value as "all" | "matched" | "pending" | "missing_gst" | "missing_books" | "untagged"
                    )
                  }
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                >
                  <option value="all">All</option>
                  <option value="matched">Matched</option>
                  <option value="pending">Pending</option>
                  <option value="missing_gst">Missing in GST</option>
                  <option value="missing_books">Missing in Books</option>
                  <option value="untagged">Untagged</option>
                </select>
              </Field>
              <Field label="Search">
                <input
                  type="text"
                  value={allSearch}
                  onChange={(event) => setAllSearch(event.target.value)}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                />
              </Field>
            </div>
          </Section>

          <Section title="All Transactions" subtitle="Tag status across source and books rows">
            <DataTable rows={filteredAllRows} emptyMessage={loading ? "Loading..." : "No rows for selected filters."} />
          </Section>
        </div>
      ) : null}

      {activeView === "tagged-gstr1" || activeView === "tagged-gstr2b" ? (
        <div className="space-y-4">
          <Section title="Tagged Filters" subtitle="Filter by match type">
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Match Type">
                <select
                  value={taggedMatchType}
                  onChange={(event) => setTaggedMatchType(event.target.value as "all" | "exact" | "partial" | "manual")}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                >
                  <option value="all">All</option>
                  <option value="exact">Exact</option>
                  <option value="partial">Partial</option>
                  <option value="manual">Manual</option>
                </select>
              </Field>
            </div>
          </Section>

          <Section title="Tagged Transactions" subtitle="Confirmed tags with remove-tag action">
            {filteredTaggedRows.length ? (
              <div className="overflow-auto border border-slate-200 rounded-lg">
                <table className="min-w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-2 py-2 text-left font-semibold">Tag ID</th>
                      <th className="px-2 py-2 text-left font-semibold">Match Type</th>
                      <th className="px-2 py-2 text-left font-semibold">Source Invoice</th>
                      <th className="px-2 py-2 text-left font-semibold">Books Invoice</th>
                      <th className="px-2 py-2 text-left font-semibold">Match Score</th>
                      <th className="px-2 py-2 text-left font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTaggedRows.map((row, index) => {
                      const tagId = toInteger(row.id);
                      const isGstr2b = activeView === "tagged-gstr2b";
                      const sourceInvoice = toText(
                        isGstr2b ? row.gstr2b_invoice ?? null : row.gstr1_invoice ?? null,
                        ""
                      );
                      return (
                        <tr key={`${tagId || index}`} className="border-t border-slate-100">
                          <td className="px-2 py-2">{formatCell(tagId)}</td>
                          <td className="px-2 py-2">{formatCell(row.match_type ?? null)}</td>
                          <td className="px-2 py-2">{formatCell(sourceInvoice)}</td>
                          <td className="px-2 py-2">{formatCell(row.books_invoice ?? null)}</td>
                          <td className="px-2 py-2">{formatCell(row.match_score ?? null)}</td>
                          <td className="px-2 py-2">
                            <button
                              onClick={() => tagId && void untag(isGstr2b ? "gstr2b" : "gstr1", tagId)}
                              className="h-7 px-2 rounded border border-red-200 text-red-700 hover:bg-red-50"
                            >
                              Remove Tag
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-slate-500">{loading ? "Loading..." : "No tagged rows for selected filters."}</p>
            )}
          </Section>
        </div>
      ) : null}
    </div>
  );
}

export function GstUploadsPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const list = useListState();
  const [page, setPage] = useState(1);
  const [uploads, setUploads] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [totalPages, setTotalPages] = useState(1);
  const [selectedUploadId, setSelectedUploadId] = useState<number | null>(null);
  const [selectedUpload, setSelectedUpload] = useState<TableRow | null>(null);
  const [validations, setValidations] = useState<TableRow[]>([]);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    list.start();
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/uploads/client/${context.clientId}`, {
        params: {
          ...buildParams(filters, { withPeriod: true, withRange: false }),
          page,
          pageSize: 50,
        },
      });
      const data = extractData(response.data);
      setUploads(toTableRows(getAtPath(data, ["uploads"])));
      setSummary(getAtPath(data, ["summary"]) ?? null);
      const pages = toInteger(getAtPath(data, ["pagination", "totalPages"])) ?? 1;
      setTotalPages(Math.max(pages, 1));
      list.done();
    } catch (error: unknown) {
      setUploads([]);
      setSummary(null);
      setTotalPages(1);
      list.fail(toErrorMessage(error, "Failed to load uploads."));
    }
  }, [context?.clientId, filters, list, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadUploadDetails = useCallback(async (uploadId: number) => {
    try {
      const response = await api.get(`/compliance/gst/uploads/${uploadId}`);
      const data = extractData(response.data);
      const uploadRaw = getAtPath(data, ["upload"]);
      const uploadRecord = isRecord(uploadRaw)
        ? (Object.fromEntries(Object.entries(uploadRaw).map(([key, value]) => [key, normalizeCell(value)])) as TableRow)
        : null;
      setSelectedUpload(uploadRecord);
      setValidations(toTableRows(getAtPath(data, ["validations"])));
      setSelectedUploadId(uploadId);
    } catch (error: unknown) {
      setSelectedUpload(null);
      setValidations([]);
      setSelectedUploadId(null);
      setErrorMessage(toErrorMessage(error, "Failed to load upload details."));
    }
  }, []);

  const downloadUpload = async (uploadId: number) => {
    try {
      const response = await api.get(`/compliance/gst/uploads/${uploadId}/download`, { responseType: "blob" });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `upload_${uploadId}`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to download uploaded file."));
    }
  };

  const reprocessUpload = async (uploadId: number) => {
    try {
      await api.patch(`/compliance/gst/uploads/${uploadId}/status`, { status: "processing" });
      setMessage("Upload marked for reprocess.");
      await load();
      await loadUploadDetails(uploadId);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to mark upload for reprocess."));
    }
  };

  const deleteUpload = async (uploadId: number) => {
    if (!window.confirm("Delete this upload record?")) return;
    try {
      await api.delete(`/compliance/gst/uploads/${uploadId}`);
      setMessage("Upload deleted.");
      if (selectedUploadId === uploadId) {
        setSelectedUpload(null);
        setValidations([]);
        setSelectedUploadId(null);
      }
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to delete upload."));
    }
  };

  const metrics = useMemo(() => inferMetrics(summary, 8), [summary]);

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Uploads"
        subtitle="Upload audit trail and processing status."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          showRange={false}
          onRefresh={() => void load()}
          refreshing={list.state.loading}
        />
      </Header>

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}
      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section title="Upload Summary" subtitle="Processed/error/pending counts">
        <MetricGrid metrics={metrics} />
      </Section>

      <Section
        title="Uploads"
        subtitle={`Page ${page} of ${totalPages}`}
        actions={
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={page <= 1}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Previous
            </button>
            <button
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              disabled={page >= totalPages}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Next
            </button>
          </div>
        }
      >
        {uploads.length ? (
          <div className="overflow-auto border border-slate-200 rounded-lg">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2 py-2 text-left font-semibold">ID</th>
                  <th className="px-2 py-2 text-left font-semibold">File</th>
                  <th className="px-2 py-2 text-left font-semibold">Type</th>
                  <th className="px-2 py-2 text-left font-semibold">Status</th>
                  <th className="px-2 py-2 text-left font-semibold">Created</th>
                  <th className="px-2 py-2 text-left font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {uploads.map((row, index) => {
                  const uploadId = toInteger(row.id);
                  const status = toText(row.status ?? null, "unknown");
                  return (
                    <tr key={`${uploadId || index}`} className="border-t border-slate-100">
                      <td className="px-2 py-2">{formatCell(uploadId)}</td>
                      <td className="px-2 py-2">{formatCell(row.original_filename ?? row.file_name ?? null)}</td>
                      <td className="px-2 py-2">{formatCell(row.upload_type ?? null)}</td>
                      <td className="px-2 py-2">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded border ${statusBadgeClass(status)}`}>
                          {status}
                        </span>
                      </td>
                      <td className="px-2 py-2">{formatCell(row.created_at ?? null)}</td>
                      <td className="px-2 py-2">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => uploadId && void loadUploadDetails(uploadId)}
                            className="h-7 px-2 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                          >
                            Details
                          </button>
                          <button
                            onClick={() => uploadId && void downloadUpload(uploadId)}
                            className="h-7 px-2 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                          >
                            Download
                          </button>
                          <button
                            onClick={() => uploadId && void reprocessUpload(uploadId)}
                            className="h-7 px-2 rounded border border-amber-200 text-amber-700 hover:bg-amber-50"
                          >
                            Reprocess
                          </button>
                          <button
                            onClick={() => uploadId && void deleteUpload(uploadId)}
                            className="h-7 px-2 rounded border border-red-200 text-red-700 hover:bg-red-50"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-slate-500">{list.state.loading ? "Loading uploads..." : "No uploads found for selected filters."}</p>
        )}
      </Section>

      {selectedUpload ? (
        <>
          <Section title={`Upload #${selectedUploadId || ""} Details`} subtitle="Metadata and processing details">
            <DataTable rows={[selectedUpload]} emptyMessage="No upload selected." />
          </Section>
          <Section title="Validation Errors" subtitle="Row-level validations from upload pipeline">
            <DataTable
              rows={validations}
              emptyMessage={list.state.loading ? "Loading validations..." : "No validation errors recorded."}
            />
          </Section>
        </>
      ) : null}
    </div>
  );
}

export function GstLedgersPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const list = useListState();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [ledgerType, setLedgerType] = useState<"credit" | "cash" | "liability">("credit");
  const [ledgerRows, setLedgerRows] = useState<Record<"credit" | "cash" | "liability", TableRow[]>>({
    credit: [],
    cash: [],
    liability: [],
  });
  const [ledgerSummary, setLedgerSummary] = useState<Record<"credit" | "cash" | "liability", unknown>>({
    credit: null,
    cash: null,
    liability: null,
  });
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [maintenanceBusy, setMaintenanceBusy] = useState(false);
  const [ledgerGstin, setLedgerGstin] = useState("");
  const [editRowId, setEditRowId] = useState("");
  const [editPayload, setEditPayload] = useState("{}");

  const load = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    list.start();
    setErrorMessage("");
    try {
      const [creditRes, cashRes, liabilityRes] = await Promise.all([
        api.get(`/compliance/gst/ledgers/credit/${context.clientId}/${filters.financialYearId}`),
        api.get(`/compliance/gst/ledgers/cash/${context.clientId}/${filters.financialYearId}`),
        api.get(`/compliance/gst/ledgers/liability/${context.clientId}/${filters.financialYearId}`),
      ]);

      const creditData = isRecord(creditRes.data) ? creditRes.data : {};
      const cashData = isRecord(cashRes.data) ? cashRes.data : {};
      const liabilityData = isRecord(liabilityRes.data) ? liabilityRes.data : {};

      setLedgerRows({
        credit: toTableRows(getAtPath(creditData, ["data"])),
        cash: toTableRows(getAtPath(cashData, ["data"])),
        liability: toTableRows(getAtPath(liabilityData, ["data"])),
      });
      setLedgerSummary({
        credit: getAtPath(creditData, ["summary"]) ?? null,
        cash: getAtPath(cashData, ["summary"]) ?? null,
        liability: getAtPath(liabilityData, ["summary"]) ?? null,
      });
      list.done();
    } catch (error: unknown) {
      setLedgerRows({ credit: [], cash: [], liability: [] });
      setLedgerSummary({ credit: null, cash: null, liability: null });
      list.fail(toErrorMessage(error, "Failed to load ledgers."));
    }
  }, [context?.clientId, filters.financialYearId, list]);

  useEffect(() => {
    void load();
  }, [load]);

  const currentMetrics = useMemo(() => inferMetrics(ledgerSummary[ledgerType], 10), [ledgerSummary, ledgerType]);
  const currentRows = ledgerRows[ledgerType];

  const importAccept = ledgerType === "liability" ? ".xlsx,.xls" : ".csv,.txt";

  useEffect(() => {
    const selected = currentRows.find((row) => String(toInteger(row.id) ?? "") === editRowId) || null;
    setEditPayload(JSON.stringify(ledgerDefaultPayload(ledgerType, selected), null, 2));
  }, [currentRows, editRowId, ledgerType]);

  const triggerImport = () => {
    fileInputRef.current?.click();
  };

  const handleImport = async (file: File | null) => {
    if (!file || !context?.clientId || !filters.financialYearId) return;
    setMaintenanceBusy(true);
    setErrorMessage("");
    setMessage("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("clientId", String(context.clientId));
      form.append("financialYearId", filters.financialYearId);
      if (ledgerGstin.trim()) form.append("gstin", ledgerGstin.trim());
      const response = await api.post(`/compliance/gst/ledgers/${ledgerType}/import`, form, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setMessage(parseImportMessage(response.data, `${humanize(ledgerType)} ledger import completed.`));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, `Failed to import ${ledgerType} ledger.`));
    } finally {
      setMaintenanceBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const freezeLedger = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    if (!window.confirm(`Freeze all ${ledgerType} ledger rows for this financial year?`)) return;
    setMaintenanceBusy(true);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.put(
        `/compliance/gst/ledgers/${ledgerType}/freeze/${context.clientId}/${filters.financialYearId}`
      );
      setMessage(parseImportMessage(response.data, `${humanize(ledgerType)} ledger frozen.`));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, `Failed to freeze ${ledgerType} ledger.`));
    } finally {
      setMaintenanceBusy(false);
    }
  };

  const deleteLedgerRows = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    if (!window.confirm(`Delete all non-frozen ${ledgerType} ledger rows for this financial year?`)) return;
    setMaintenanceBusy(true);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.delete(`/compliance/gst/ledgers/${ledgerType}/${context.clientId}/${filters.financialYearId}`);
      setMessage(parseImportMessage(response.data, `${humanize(ledgerType)} ledger rows deleted.`));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, `Failed to delete ${ledgerType} ledger rows.`));
    } finally {
      setMaintenanceBusy(false);
    }
  };

  const updateLedgerRow = async () => {
    const id = Number(editRowId);
    if (!id) {
      setErrorMessage("Select a row to update.");
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(editPayload);
    } catch {
      setErrorMessage("Update JSON is invalid.");
      return;
    }
    setMaintenanceBusy(true);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.put(`/compliance/gst/ledgers/${ledgerType}/update/${id}`, parsed);
      setMessage(parseImportMessage(response.data, "Ledger row updated."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to update ledger row."));
    } finally {
      setMaintenanceBusy(false);
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Ledgers"
        subtitle="Credit, cash, and liability ledgers for selected FY."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          showPeriod={false}
          showRange={false}
          onRefresh={() => void load()}
          refreshing={list.state.loading}
        />
      </Header>

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}
      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section title="Ledger Type" subtitle="Switch between ledgers">
        <div className="flex flex-wrap gap-2">
          {(["credit", "cash", "liability"] as const).map((item) => (
            <button
              key={item}
              onClick={() => setLedgerType(item)}
              className={`h-8 px-3 rounded-lg border text-xs font-medium transition ${
                ledgerType === item
                  ? "bg-primary-600 border-primary-600 text-white"
                  : "border-slate-200 text-slate-700 hover:bg-slate-50"
              }`}
            >
              {humanize(item)} Ledger
            </button>
          ))}
        </div>
      </Section>

      <Section title="Ledger Maintenance" subtitle="Import, freeze, and delete workflows">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="GSTIN (optional)">
            <input
              type="text"
              value={ledgerGstin}
              onChange={(event) => setLedgerGstin(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
            />
          </Field>
          <button
            onClick={triggerImport}
            disabled={maintenanceBusy}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {maintenanceBusy ? "Processing..." : `Import ${humanize(ledgerType)} File`}
          </button>
          <button
            onClick={() => void freezeLedger()}
            disabled={maintenanceBusy}
            className="h-9 px-4 rounded-lg border border-amber-200 text-amber-700 text-sm hover:bg-amber-50 disabled:opacity-60"
          >
            Freeze All
          </button>
          <button
            onClick={() => void deleteLedgerRows()}
            disabled={maintenanceBusy}
            className="h-9 px-4 rounded-lg border border-red-200 text-red-700 text-sm hover:bg-red-50 disabled:opacity-60"
          >
            Delete Non-Frozen
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept={importAccept}
            className="hidden"
            onChange={(event) => void handleImport(event.target.files?.[0] || null)}
          />
        </div>
      </Section>

      <Section title={`${humanize(ledgerType)} Ledger Summary`} subtitle="Summary from sidecar response">
        <MetricGrid metrics={currentMetrics} />
      </Section>

      <Section title={`${humanize(ledgerType)} Ledger Records`} subtitle="Live ledger rows">
        <DataTable
          rows={currentRows}
          emptyMessage={list.state.loading ? "Loading ledger rows..." : "No ledger rows available."}
        />
      </Section>

      <Section title="Update Ledger Row" subtitle="Select a row and submit update payload">
        <div className="space-y-3">
          <Field label="Row ID">
            <select
              value={editRowId}
              onChange={(event) => setEditRowId(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
            >
              <option value="">Select row</option>
              {currentRows.slice(0, 400).map((row, index) => {
                const id = toInteger(row.id);
                return (
                  <option key={`${id || index}`} value={id || ""}>
                    #{id || index + 1} - {toText(row.tax_period ?? row.reference_no ?? row.date ?? null, "")}
                  </option>
                );
              })}
            </select>
          </Field>
          <textarea
            value={editPayload}
            onChange={(event) => setEditPayload(event.target.value)}
            className="w-full min-h-[220px] rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono text-slate-800"
          />
          <button
            onClick={() => void updateLedgerRow()}
            disabled={maintenanceBusy || !editRowId}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            {maintenanceBusy ? "Updating..." : "Update Row"}
          </button>
        </div>
      </Section>
    </div>
  );
}

export function GstSettingsPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext } = useGstScope();
  const list = useListState();
  const [settingsText, setSettingsText] = useState("{\n  \"matchingTolerance\": 1,\n  \"autoTagEnabled\": true\n}");
  const [message, setMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    list.start();
    setMessage("");
    setSaveError("");
    try {
      const response = await api.get(`/compliance/gst/reports/compliance-settings/${context.clientId}`);
      const settings = extractData(response.data);
      if (settings && isRecord(settings)) {
        setSettingsText(JSON.stringify(settings, null, 2));
      } else {
        setSettingsText("{\n  \"matchingTolerance\": 1,\n  \"autoTagEnabled\": true\n}");
      }
      list.done();
    } catch (error: unknown) {
      list.fail(toErrorMessage(error, "Failed to load compliance settings."));
    }
  }, [context?.clientId, list]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveSettings = async () => {
    if (!context?.clientId) return;
    setSaveError("");
    setMessage("");
    let parsed: unknown;
    try {
      parsed = JSON.parse(settingsText);
    } catch {
      setSaveError("Settings JSON is invalid.");
      return;
    }
    setSaving(true);
    try {
      await api.put(`/compliance/gst/reports/compliance-settings/${context.clientId}`, parsed);
      setMessage("Compliance settings saved.");
      await load();
    } catch (error: unknown) {
      setSaveError(toErrorMessage(error, "Failed to save settings."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Settings"
        subtitle="Client-level compliance settings payload."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      />

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}
      {saveError ? <ErrorMessage message={saveError} /> : null}
      {message ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-700">
          {message}
        </div>
      ) : null}

      <Section
        title="Compliance Settings JSON"
        subtitle="Loaded from `/reports/compliance-settings/:clientId`"
        actions={
          <div className="flex items-center gap-2">
            <button
              onClick={() => void load()}
              disabled={list.state.loading}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {list.state.loading ? "Refreshing..." : "Reload"}
            </button>
            <button
              onClick={() => void saveSettings()}
              disabled={saving}
              className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 disabled:opacity-60"
            >
              {saving ? "Saving..." : "Save Settings"}
            </button>
          </div>
        }
      >
        <textarea
          value={settingsText}
          onChange={(event) => setSettingsText(event.target.value)}
          className="w-full min-h-[360px] rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono text-slate-800"
        />
      </Section>
    </div>
  );
}

export function GstTab26asPage() {
  return (
    <DatasetPage
      title="26AS"
      subtitle="Annual Information Statement — TDS/TCS credits and tax deducted at source."
      endpoint="26as"
    />
  );
}
