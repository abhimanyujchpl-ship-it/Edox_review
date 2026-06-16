import { useEffect, useState } from "react";

import { useToast } from "../../../../contexts/ToastContext";
import { fetchPayrollReport, parsePayrollOutputError, type PayrollReportData } from "../../api/payrollOutputApi";
import { usePayRollEntity } from "../../context/PayRollEntityContext";
import { PayrollTablePagination, usePayrollPagination } from "../PayrollTablePagination";
import type { PayrollRouteMeta } from "../../types";

function currentMonth(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function currentDate(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function clampFutureDate(value: string): string {
  return value && value > currentDate() ? currentDate() : value;
}

function reportKeyFromPath(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts[parts.length - 1] || "payment-advice";
}

function displayCell(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(2);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

const REPORT_BADGE_BASE_CLASSES = "inline-flex h-5 items-center whitespace-nowrap rounded-full px-2.5 text-[10px] font-semibold leading-none";

function normalizeReportToken(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function parseDurationMinutes(value: unknown): number {
  const text = displayCell(value).trim();
  if (!text || text === "-") return 0;
  const match = text.match(/^(\d{1,3}):(\d{2})$/);
  if (match) return Number(match[1]) * 60 + Number(match[2]);
  const numeric = Number(text);
  return Number.isFinite(numeric) ? (numeric > 24 ? Math.round(numeric) : Math.round(numeric * 60)) : 0;
}

function reportStatusClasses(value: unknown): string {
  const normalized = normalizeReportToken(value);
  const classes: Record<string, string> = {
    present: "bg-[#DCFCE7] text-[#15803D]",
    absent: "bg-[#FEE2E2] text-[#DC2626]",
    leave: "bg-[#FEF3C7] text-[#D97706]",
    holiday: "bg-[#EDE9FE] text-[#7C3AED]",
    week_off: "bg-[#E0E7FF] text-[#4F46E5]",
    weekly_off: "bg-[#E0E7FF] text-[#4F46E5]",
    half_day: "bg-[#FEF3C7] text-[#CA8A04]",
    lop: "bg-[#FECACA] text-[#B91C1C]",
    missed_punch: "bg-[#FCE7F3] text-[#DB2777]",
    wfh: "bg-[#CFFAFE] text-[#0891B2]",
    checked_in: "bg-[#D1FAE5] text-[#059669]",
    checked_out: "bg-[#D1FAE5] text-[#047857]",
    late_arrival: "bg-[#FEF9C3] text-[#A16207]",
    early_exit: "bg-[#FED7AA] text-[#C2410C]",
  };
  return classes[normalized] || "bg-slate-100 text-slate-700";
}

function reportMetricClasses(column: string, value: unknown): string | null {
  const normalized = normalizeReportToken(column);
  const displayValue = displayCell(value);
  if (!displayValue || displayValue === "-") return null;
  if (normalized === "work_hours") {
    return parseDurationMinutes(value) > 0 ? "bg-[#DCFCE7] text-[#15803D]" : "bg-[#FEE2E2] text-[#DC2626]";
  }
  if (normalized === "ot_hours") {
    return parseDurationMinutes(value) > 0 ? "bg-[#DBEAFE] text-[#2563EB]" : null;
  }
  if (normalized === "late_by") return parseDurationMinutes(value) > 0 ? "bg-[#FEF3C7] text-[#CA8A04]" : null;
  if (normalized === "early_exit") return parseDurationMinutes(value) > 0 ? "bg-[#FED7AA] text-[#C2410C]" : null;
  return null;
}

function isAttendanceReportKey(reportKey: string): boolean {
  return /attendance|check-in|check-out|missed-punch|present-absent|muster|biometric|deviation|leave/.test(reportKey);
}

function exportCsv(report: PayrollReportData) {
  const headers = report.columns.length ? report.columns : ["message"];
  const rows = report.rows.length ? report.rows : [{ message: "No data" }];
  const csv = [headers, ...rows.map((row) => headers.map((header) => row[header] ?? ""))]
    .map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(","))
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${report.report_key}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function exportPdf() {
  window.print();
}

export default function PayrollReportPage({ meta }: { meta: PayrollRouteMeta }) {
  const toast = useToast();
  const { selectedEntityId, selectedEntityName, loading: entityLoading } = usePayRollEntity();
  const reportKey = reportKeyFromPath(meta.path);

  const [month, setMonth] = useState(currentMonth());
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [department, setDepartment] = useState("");
  const [designation, setDesignation] = useState("");
  const [employee, setEmployee] = useState("");
  const [status, setStatus] = useState("");
  const [report, setReport] = useState<PayrollReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const reportPagination = usePayrollPagination(report?.rows || []);
  const attendanceReport = isAttendanceReportKey(reportKey);

  function renderReportCell(row: Record<string, unknown>, column: string) {
    const value = row[column];
    const displayValue = displayCell(value);
    const normalizedColumn = normalizeReportToken(column);
    const metricClasses = attendanceReport ? reportMetricClasses(column, value) : null;
    if (attendanceReport && normalizedColumn === "status" && displayValue !== "-") {
      return <span className={`${REPORT_BADGE_BASE_CLASSES} ${reportStatusClasses(value)}`}>{displayValue.toUpperCase()}</span>;
    }
    if (metricClasses) {
      return <span className={`${REPORT_BADGE_BASE_CLASSES} ${metricClasses}`}>{displayValue}</span>;
    }
    return displayValue;
  }

  async function loadReport(entityId: number) {
    setLoading(true);
    setLoadError("");
    try {
      const data = await fetchPayrollReport(reportKey, entityId, {
        month,
        date_from: dateFrom,
        date_to: dateTo,
        department,
        designation,
        employee,
        status,
      });
      setReport(data);
    } catch (error) {
      const parsed = parsePayrollOutputError(error, "Unable to load payroll report.");
      setLoadError(parsed.message);
      setReport(null);
      toast.error(parsed.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!selectedEntityId) {
      setReport(null);
      setLoadError("");
      return;
    }
    void loadReport(selectedEntityId);
  }, [selectedEntityId, reportKey]);

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">Payroll / Reports</p>
            <h1 className="payroll-hero-title">{meta.title}</h1>
            <p className="mt-1 text-sm text-slate-600">{meta.description}</p>
          </div>
          <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-700">Actual Data</span>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <span className="font-medium text-slate-900">Selected Entity:</span> {selectedEntityName || "Please select an entity"}
          </div>
          {report?.generated_at ? (
            <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
              Generated {new Date(report.generated_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
            </div>
          ) : null}
        </div>
      </section>

      {!selectedEntityId ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-900">Please select an entity to view this report.</section>
      ) : entityLoading ? (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">Loading entity...</section>
      ) : (
        <>
          <section className="payroll-form-toolbar payroll-form-toolbar--tall-hero rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="grid gap-3 lg:grid-cols-8">
              <input type="month" value={month} onChange={(event) => setMonth(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
              <input type="date" value={dateFrom} max={currentDate()} onChange={(event) => setDateFrom(clampFutureDate(event.target.value))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
              <input type="date" value={dateTo} max={currentDate()} onChange={(event) => setDateTo(clampFutureDate(event.target.value))} className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
              <input value={department} onChange={(event) => setDepartment(event.target.value)} placeholder="Department" className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
              <input value={designation} onChange={(event) => setDesignation(event.target.value)} placeholder="Designation" className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
              <input value={employee} onChange={(event) => setEmployee(event.target.value)} placeholder="Employee" className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
              <input value={status} onChange={(event) => setStatus(event.target.value)} placeholder="Status" className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
              <button type="button" disabled={loading} onClick={() => selectedEntityId && void loadReport(selectedEntityId)} className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">Apply</button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={!report} onClick={() => report && exportCsv(report)} className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Export Excel</button>
              <button type="button" disabled={!report} onClick={exportPdf} className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Export PDF</button>
            </div>
          </section>

          {loading ? (
            <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">Loading report...</section>
          ) : loadError ? (
            <section className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">{loadError}</section>
          ) : report?.rows.length ? (
            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              {report.disclaimer ? <p className="border-b border-slate-100 bg-amber-50 px-4 py-3 text-xs text-amber-700">{report.disclaimer}</p> : null}
              <div className="payroll-table-scroll overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-100 text-left">
                  <thead className="bg-slate-50">
                    <tr>
                      {report.columns.map((column) => (
                        <th key={column} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{column.replace(/_/g, " ")}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportPagination.pageRows.map((row, index) => (
                      <tr key={`${reportPagination.startRow}-${index}`}>
                        {report.columns.map((column) => (
                          <td key={column} className="px-4 py-3 text-xs text-slate-700">{renderReportCell(row, column)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PayrollTablePagination pagination={reportPagination} />
            </section>
          ) : (
            <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
              <p className="text-sm font-semibold text-slate-900">No report data found for the selected filters.</p>
              <p className="mt-2 text-xs text-slate-500">Reports use actual Payroll records only; no fake data is shown.</p>
            </section>
          )}
        </>
      )}
    </div>
  );
}
