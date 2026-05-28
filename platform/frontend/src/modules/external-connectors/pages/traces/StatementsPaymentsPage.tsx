import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { fetchTraceStatements } from "../../services/tracesApi";
import { useTracesSessionStatus } from "../../components/traces/useTracesSessionStatus";
import { getTracesEntityStore, patchTracesEntityStore } from "../../services/tracesStore";
import { useSelectedCompanyId } from "../../components/traces/useSelectedCompanyId";
import { useTracesToast } from "../../components/traces/useTracesToast";
import { useTracesModuleContext } from "../../components/traces/TracesModuleContext";

type StatementRow = {
  id: number | string;
  token_number: string | null;
  statement_type: string | null;
  financial_year: string | null;
  quarter: string | null;
  form_type: string | null;
  filing_date: string | null;
  traces_status: string | null;
  status_as_on_date: string | null;
  remarks: string | null;
};

type StatementMode = "statementStatus" | "last3Months" | "viewAll";

const PAGE_SIZE = 10;

const FINANCIAL_YEARS = Array.from({ length: 20 }, (_, index) => {
  const startYear = 2007 + index;
  const endYear = String((startYear + 1) % 100).padStart(2, "0");
  return { value: String(startYear), label: `${startYear}-${endYear}` };
});

const QUARTERS = [
  { value: "3", label: "Q1" },
  { value: "4", label: "Q2" },
  { value: "5", label: "Q3" },
  { value: "6", label: "Q4" },
];

const FORM_TYPES = ["24Q", "26Q", "27Q", "27EQ"];

const STATEMENT_STATUSES = [
  { value: "TBPR", label: "Pending for Processing" },
  { value: "PR26", label: "Processed for Form 26AS" },
  { value: "PRWD", label: "Processed With Defaults" },
  { value: "PRND", label: "Processed Without Defaults" },
  { value: "RJCT", label: "Rejected" },
  { value: "CNCEL", label: "Cancelled" },
];

function normalizeStatusLabel(status: string | null | undefined) {
  const raw = String(status || "").trim();
  if (!raw || raw === "-") return "-";
  const normalized = raw.toUpperCase();
  const codeMap: Record<string, string> = {
    TBPR: "Pending for Processing",
    PR26: "Processed for Form 26AS",
    PRWD: "Processed With Defaults",
    PRND: "Processed Without Defaults",
    RJCT: "Rejected",
    CNCEL: "Cancelled",
  };
  return codeMap[normalized] || raw;
}

function statusClass(status: string | null | undefined) {
  const label = normalizeStatusLabel(status).toLowerCase();
  if (label === "-") return "bg-slate-100 text-slate-600 border border-slate-200";
  if (label.includes("pending for processing")) return "bg-yellow-100 text-yellow-700 border border-yellow-200";
  if (label.includes("processed for form 26as")) return "bg-emerald-100 text-emerald-700 border border-emerald-200";
  if (label.includes("processed with defaults")) return "bg-red-100 text-red-700 border border-red-200";
  if (label.includes("processed without defaults")) return "bg-emerald-100 text-emerald-700 border border-emerald-200";
  if (label.includes("rejected")) return "bg-red-100 text-red-700 border border-red-200";
  if (label.includes("cancelled")) return "bg-orange-100 text-orange-700 border border-orange-200";
  return "bg-slate-100 text-slate-600 border border-slate-200";
}

function normalizeStatementFetchError(rawMessage: string) {
  const text = String(rawMessage || "").toLowerCase();
  if (
    text.includes("statement status grid did not load")
    || (text.includes("bestscore=") && text.includes("stmtstatus.xhtml"))
  ) {
    return "Data Not found";
  }
  return rawMessage || "Failed to fetch statements.";
}

function hasStatementValue(value: unknown) {
  const text = String(value ?? "").trim();
  return text !== "" && text !== "-";
}

function buildStatementRowKey(row: StatementRow) {
  const token = String(row.token_number || "").trim();
  if (token) {
    return `token:${token.toUpperCase()}`;
  }
  const fallback = [
    row.statement_type,
    row.financial_year,
    row.quarter,
    row.form_type,
    row.filing_date,
    row.status_as_on_date,
    row.remarks,
  ].map((value) => String(value || "").trim().toUpperCase());
  return `row:${fallback.join("|")}`;
}

function mergeStatementRows(...groups: StatementRow[][]) {
  const merged = new Map<string, StatementRow>();
  for (const group of groups) {
    for (const row of group || []) {
      const key = buildStatementRowKey(row);
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, { ...row });
        continue;
      }
      const next: StatementRow = { ...existing };
      for (const field of Object.keys(row) as (keyof StatementRow)[]) {
        if (field === "id") continue;
        const existingValue = next[field];
        const incomingValue = row[field];
        if (!hasStatementValue(existingValue) && hasStatementValue(incomingValue)) {
          next[field] = incomingValue;
        }
      }
      merged.set(key, next);
    }
  }
  return Array.from(merged.values());
}

export default function TracesStatementsPaymentsPage() {
  const currentEntityId = useSelectedCompanyId();
  const { isTraceActive: sessionActive } = useTracesSessionStatus(currentEntityId);
  const tracesModule = useTracesModuleContext();
  const [mode, setMode] = useState<StatementMode>("statementStatus");
  const [financialYear, setFinancialYear] = useState("");
  const [quarter, setQuarter] = useState("");
  const [formType, setFormType] = useState("");
  const [statementStatus, setStatementStatus] = useState("");
  const [rows, setRows] = useState<StatementRow[]>([]);
  const [rowsByMode, setRowsByMode] = useState<Record<StatementMode, StatementRow[]>>({
    statementStatus: [],
    last3Months: [],
    viewAll: [],
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [page, setPage] = useState(1);
  const { showSuccess, showError } = useTracesToast();
  useEffect(() => {
    const contextRows = tracesModule?.getStatementRows(currentEntityId) as StatementRow[] | undefined;
    const cachedState = getTracesEntityStore(currentEntityId);
    const cachedByMode = cachedState.statementRowsByMode || {};
    const nextRowsByMode = {
      statementStatus: (Array.isArray(cachedByMode.statementStatus) ? cachedByMode.statementStatus : []) as StatementRow[],
      last3Months: (Array.isArray(cachedByMode.last3Months) ? cachedByMode.last3Months : []) as StatementRow[],
      viewAll: (Array.isArray(cachedByMode.viewAll) ? cachedByMode.viewAll : []) as StatementRow[],
    };
    const existingViewAllRows = nextRowsByMode.viewAll.length
      ? nextRowsByMode.viewAll
      : (
        Array.isArray(contextRows) && contextRows.length
          ? contextRows
          : (Array.isArray(cachedState.statementRows) ? cachedState.statementRows as StatementRow[] : [])
      );
    nextRowsByMode.viewAll = mergeStatementRows(
      nextRowsByMode.statementStatus,
      nextRowsByMode.last3Months,
      existingViewAllRows,
    );
    setRowsByMode(nextRowsByMode);
    setRows(nextRowsByMode[mode] || []);
    setPage(1);
  }, [currentEntityId]);

  useEffect(() => {
    setRows(rowsByMode[mode] || []);
    setPage(1);
  }, [mode, rowsByMode]);

  const pagedRows = useMemo(() => rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [rows, page]);
  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const showStatusColumn = mode !== "statementStatus";
  const tableColumns = useMemo(() => (
    showStatusColumn
      ? ['Sl.No','Token Number','Statement Type','Financial Year','Quarter','Form Type','Date of Filing','Status','Status As On Date','Remarks']
      : ['Sl.No','Token Number','Statement Type','Financial Year','Quarter','Form Type','Date of Filing','Status As On Date','Remarks']
  ), [showStatusColumn]);

  async function handleFetch() {
    setLoading(true);
    setError("");
    setMessage("");
    try {
      if (mode === "statementStatus" && (!financialYear || !quarter || !formType || !statementStatus)) {
        const validationMessage = "Please fill all required fields.";
        setError(validationMessage);
        showError(validationMessage);
        return;
      }
      const entityId = currentEntityId;
      const payload = {
        mode,
        financial_year: mode === "statementStatus" ? financialYear : undefined,
        quarter: mode === "statementStatus" ? quarter : undefined,
        form_type: mode === "statementStatus" ? formType : undefined,
        status: mode === "statementStatus" ? statementStatus : undefined,
        userId: entityId,
      };
      console.log("[traces][statements] request payload", {
        ...payload,
        entityId,
        requestUrl: "/api/traces/statement-status (via /external-connectors/traces/statements/fetch)",
      });
      const data = await (tracesModule?.runOperation(() => fetchTraceStatements(payload)) || fetchTraceStatements(payload));
      console.log("[traces][statements] raw response", data);
      const resolved = data?.rows ? data : (data?.data || {});
      const nextRows = Array.isArray(resolved?.rows) ? resolved.rows : [];
      console.log("[traces][statements] rows length", nextRows.length);
      const byMode = { ...rowsByMode, [mode]: nextRows };
      const mergedViewAll = mergeStatementRows(
        byMode.statementStatus,
        byMode.last3Months,
        mode === "viewAll" ? nextRows : byMode.viewAll,
      );
      const nextRowsByMode = { ...byMode, viewAll: mergedViewAll };
      const rowsForSelectedMode = mode === "viewAll" ? mergedViewAll : nextRows;
      setRows(rowsForSelectedMode);
      setRowsByMode(nextRowsByMode);
      tracesModule?.setStatementRows(currentEntityId, mergedViewAll);
      patchTracesEntityStore(currentEntityId, { statementRows: mergedViewAll, statementRowsByMode: nextRowsByMode });
      setPage(1);
      setMessage(
        mode === "viewAll"
          ? `Showing ${rowsForSelectedMode.length} combined statement rows.`
          : `Fetched ${nextRows.length} statement rows.`,
      );
      if (rowsForSelectedMode.length) {
        showSuccess("Statement rows fetched successfully.");
      } else {
        showError("No statement rows found for selected filters.");
      }
    } catch (e: any) {
      const rawMessage = e?.response?.data?.detail || e?.response?.data?.message || e?.message || "";
      const message = normalizeStatementFetchError(rawMessage);
      setError(message);
      if (message === "Data Not found") {
        showError("Data Not found");
      } else {
        showError("Failed to fetch rows. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="bg-white border border-slate-200 rounded-2xl p-5">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-lg font-semibold text-slate-900">Statement Status</h1>
          <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${sessionActive ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}`}>
            {sessionActive ? "Active" : "Inactive"}
          </span>
        </div>
        <p className="text-sm text-slate-500 mt-1">Apply filter and fetch statement status rows from TRACES.</p>

        <div className="mt-4 flex flex-wrap gap-4 text-sm">
          <label className="inline-flex items-center gap-2"><input type="radio" checked={mode === "statementStatus"} onChange={() => setMode("statementStatus")} />Statement Status</label>
          <label className="inline-flex items-center gap-2"><input type="radio" checked={mode === "last3Months"} onChange={() => setMode("last3Months")} />During Last 3 Months</label>
          <label className="inline-flex items-center gap-2"><input type="radio" checked={mode === "viewAll"} onChange={() => setMode("viewAll")} />View All</label>
        </div>

        {mode === "statementStatus" ? (
          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs font-medium text-slate-600" htmlFor="finYear">
              <span>Financial Year of Filing</span>
              <select id="finYear" name="finYear" size={1} value={financialYear} onChange={(e) => setFinancialYear(e.target.value)} className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm">
                <option value="">--Select--</option>
                {FINANCIAL_YEARS.map((year) => <option key={year.value} value={year.value}>{year.label}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-600" htmlFor="qrtr">
              <span>Quarter of Filing</span>
              <select id="qrtr" name="qrtr" size={1} value={quarter} onChange={(e) => setQuarter(e.target.value)} className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm">
                <option value="">--Select--</option>
                {QUARTERS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-600" htmlFor="frmType">
              <span>Form Type</span>
              <select id="frmType" name="frmType" size={1} value={formType} onChange={(e) => setFormType(e.target.value)} className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm">
                <option value="">--Select--</option>
                {FORM_TYPES.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-600" htmlFor="status">
              <span>Statement Status</span>
              <select id="status" name="status" size={1} value={statementStatus} onChange={(e) => setStatementStatus(e.target.value)} className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm">
                <option value="">--Select--</option>
                {STATEMENT_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </label>
          </div>
        ) : null}

        <button
          id="statusClick"
          onClick={handleFetch}
          disabled={loading}
          className="mt-4 h-10 px-4 rounded-lg border border-blue-500 bg-white text-sm hover:bg-blue-600 hover:text-white transition disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          {loading ? "Fetching statement status..." : "View Statement Status"}
        </button>
        {message ? <p className="mt-2 text-sm text-emerald-700">{message}</p> : null}
        {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                {tableColumns.map((h) => (
                  <th key={h} className="text-left px-3 py-2 font-medium whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? Array.from({ length: 5 }).map((_, i) => (
                <tr key={i} className="border-t border-slate-100 animate-pulse"><td className="px-3 py-3" colSpan={tableColumns.length}><div className="h-4 bg-slate-100 rounded" /></td></tr>
              )) : null}
              {!loading && pagedRows.length === 0 ? (
                <tr><td className="px-3 py-8 text-center text-slate-500" colSpan={tableColumns.length}>No statement rows found.</td></tr>
              ) : null}
              {!loading && pagedRows.map((row, idx) => (
                <tr key={row.id} className="border-t border-slate-100">
                  <td className="px-3 py-2">{(page - 1) * PAGE_SIZE + idx + 1}</td>
                  <td className="px-3 py-2">{row.token_number || "-"}</td>
                  <td className="px-3 py-2">{row.statement_type || "-"}</td>
                  <td className="px-3 py-2">{row.financial_year || "-"}</td>
                  <td className="px-3 py-2">{row.quarter || "-"}</td>
                  <td className="px-3 py-2">{row.form_type || "-"}</td>
                  <td className="px-3 py-2">{row.filing_date || "-"}</td>
                  {showStatusColumn ? (
                    <td className="px-3 py-2">
                      <span className={`px-2 py-0.5 rounded-full text-xs ${statusClass(row.traces_status)}`}>
                        {normalizeStatusLabel(row.traces_status)}
                      </span>
                    </td>
                  ) : null}
                  <td className="px-3 py-2">{row.status_as_on_date || "-"}</td>
                  <td className="px-3 py-2">{row.remarks || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between px-3 py-2 border-t border-slate-100 text-xs text-slate-600">
          <span>Page {page} of {totalPages}</span>
          <div className="flex gap-2">
            <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="h-8 px-2 rounded border border-slate-300 disabled:opacity-40">Previous</button>
            <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="h-8 px-2 rounded border border-slate-300 disabled:opacity-40">Next</button>
          </div>
        </div>
      </section>
    </div>
  );
}
