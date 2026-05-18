import { useMemo, useState } from "react";
import { Link } from "../../../../platform/frontend/node_modules/react-router-dom";
import { EmptyState, PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";
import { formatInr } from "../lib/currency";
import { useAsyncData } from "../lib/useAsyncData";

type PortalChallanRow = {
  challan_no: string;
  booking_date: string;
  bsr_code: string;
  deductee_count: number;
  deduction_total: number;
  traces_tds_total: number;
  source: string;
};

type PortalChallanViewRow = PortalChallanRow & {
  paid_date: string;
  fy_tax_year: string;
  paid_date_obj: Date | null;
};

const TRACES_IT_PORTAL_URL = "https://traces.tdscpc.gov.in/auth/login/loginScreen";

export default function ItPortalChallanPage() {
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedFyTaxYear, setSelectedFyTaxYear] = useState("");
  const [message, setMessage] = useState("");
  const [popupError, setPopupError] = useState("");

  const { loading, error, data } = useAsyncData(() => tdsApi.challanManagement(), [reloadKey]);

  const portalRows = useMemo<PortalChallanRow[]>(
    () => (Array.isArray((data as any)?.traces_conso_challans) ? (data as any).traces_conso_challans : []),
    [data],
  );

  const paidRows = useMemo<PortalChallanViewRow[]>(
    () =>
      portalRows
        .map((row) => {
          const paidDateObj = parseFlexibleDate(row.booking_date);
          return {
            ...row,
            paid_date: paidDateObj ? formatYmdDate(paidDateObj) : String(row.booking_date || "").trim(),
            fy_tax_year: paidDateObj ? fyTaxYearFromDate(paidDateObj) : "",
            paid_date_obj: paidDateObj,
          };
        })
        .sort((a, b) => {
          const left = a.paid_date_obj?.getTime() || 0;
          const right = b.paid_date_obj?.getTime() || 0;
          if (right !== left) return right - left;
          return String(a.challan_no || "").localeCompare(String(b.challan_no || ""), undefined, { numeric: true });
        }),
    [portalRows],
  );

  const fyOptions = useMemo(
    () =>
      Array.from(new Set(paidRows.map((row) => row.fy_tax_year).filter((value) => !!value))).sort((a, b) =>
        b.localeCompare(a, undefined, { numeric: true }),
      ),
    [paidRows],
  );

  const selectedFyRange = useMemo(() => fyTaxYearRange(selectedFyTaxYear), [selectedFyTaxYear]);
  const filteredRows = useMemo(() => {
    if (!selectedFyTaxYear || !selectedFyRange) return paidRows;
    return paidRows.filter((row) => {
      if (!row.paid_date_obj) return false;
      const value = row.paid_date_obj.getTime();
      return value >= selectedFyRange.start.getTime() && value <= selectedFyRange.end.getTime();
    });
  }, [paidRows, selectedFyRange, selectedFyTaxYear]);

  const totals = useMemo(
    () => ({
      challan_count: filteredRows.length,
      deduction_total: filteredRows.reduce((sum, row) => sum + Number(row.deduction_total || 0), 0),
      tax_deposited_total: filteredRows.reduce((sum, row) => sum + Number(row.traces_tds_total || 0), 0),
    }),
    [filteredRows],
  );

  function openPortal() {
    setPopupError("");
    setMessage("");
    const popup = window.open(TRACES_IT_PORTAL_URL, "_blank", "noopener,noreferrer");
    if (!popup) {
      setPopupError("Popup blocked. Please allow popups to open IT portal.");
      return;
    }
    setMessage("IT portal opened. Download challan/Conso file and import it in Data Ingestion.");
  }

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard
        title="IT Portal Challan"
        subtitle="Separate view for portal download flow and challan-paid tracking"
        actions={<StatusPill label={loading ? "Loading" : "Ready"} tone={loading ? "amber" : "emerald"} />}
      >
        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        {popupError ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{popupError}</div> : null}
        {message ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{message}</div> : null}

        <div className="grid gap-3 lg:grid-cols-3">
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 lg:col-span-1">
            <p className="text-xs font-semibold text-indigo-900">Portal Actions</p>
            <p className="mt-1 text-xs text-indigo-800">Open TRACES, download challan/Conso files, then ingest them in EDOX.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                onClick={openPortal}
                className="rounded-lg border border-indigo-500 bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Open IT Portal
              </button>
              <a
                href="/module/compliance/tds/ingestion"
                className="rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                Open Data Ingestion
              </a>
              <button
                onClick={() => setReloadKey((x) => x + 1)}
                className="rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                Refresh View
              </button>
            </div>
            <div className="mt-3 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-[11px] text-indigo-900">
              Flow: Login -&gt; Downloads -&gt; Challan/Conso file -&gt; Import in EDOX.
            </div>
            <Link
              to="../challan"
              className="mt-3 inline-flex rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Back to Challan Management
            </Link>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3 lg:col-span-2">
            <div className="mb-3 flex flex-wrap items-end gap-2">
              <label className="text-xs text-slate-600">
                FY / Tax Year
                <select
                  value={selectedFyTaxYear}
                  onChange={(e) => setSelectedFyTaxYear(e.target.value)}
                  className="ml-2 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
                >
                  <option value="">All</option>
                  {fyOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </label>
              <StatusPill tone="slate" label={`Challans: ${totals.challan_count}`} />
              <StatusPill tone="slate" label={`Deduction: ${formatInr(totals.deduction_total)}`} />
              <StatusPill tone="slate" label={`Tax Deposited: ${formatInr(totals.tax_deposited_total)}`} />
            </div>

            {!filteredRows.length ? (
              <EmptyState text={loading ? "Loading portal challan rows..." : "No portal challan rows found. Download and ingest TRACES data first."} />
            ) : (
              <div className="overflow-auto rounded-xl border border-slate-200">
                <table className="min-w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-left text-slate-500">
                      <th className="px-2 py-2">Challan</th>
                      <th className="px-2 py-2">Challan Paid Date</th>
                      <th className="px-2 py-2">FY / Tax Year</th>
                      <th className="px-2 py-2">BSR</th>
                      <th className="px-2 py-2">Deductees</th>
                      <th className="px-2 py-2">Deduction Amount</th>
                      <th className="px-2 py-2">Tax Deposited</th>
                      <th className="px-2 py-2">Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((row) => (
                      <tr key={`${row.challan_no}-${row.booking_date}`} className="border-t border-slate-100">
                        <td className="px-2 py-2 font-medium">{row.challan_no || "-"}</td>
                        <td className="px-2 py-2">{row.paid_date || "-"}</td>
                        <td className="px-2 py-2">{row.fy_tax_year || "-"}</td>
                        <td className="px-2 py-2">{row.bsr_code || "-"}</td>
                        <td className="px-2 py-2">{row.deductee_count || 0}</td>
                        <td className="px-2 py-2">{formatInr(row.deduction_total || 0)}</td>
                        <td className="px-2 py-2">{formatInr(row.traces_tds_total || 0)}</td>
                        <td className="px-2 py-2">{row.source || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </PageCard>
    </div>
  );
}

function parseFlexibleDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return toDateOnly(value);
  const raw = String(value || "").trim();
  if (!raw) return null;
  const cleaned = raw.replace("T", " ").replace("Z", "");

  const ymd = cleaned.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) return toSafeDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));

  const dmy = cleaned.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) return toSafeDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));

  const parsedMs = Date.parse(cleaned);
  if (Number.isNaN(parsedMs)) return null;
  return toDateOnly(new Date(parsedMs));
}

function toSafeDate(year: number, month: number, day: number): Date | null {
  if (!year || !month || !day) return null;
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return toDateOnly(d);
}

function toDateOnly(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

function fyTaxYearFromDate(value: Date): string {
  const startYear = value.getMonth() >= 3 ? value.getFullYear() : value.getFullYear() - 1;
  return `${startYear}-${String(startYear + 1).slice(-2)}`;
}

function fyTaxYearRange(fyTaxYear: string): { start: Date; end: Date } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(String(fyTaxYear || "").trim());
  if (!match) return null;
  const startYear = Number(match[1]);
  if (!startYear) return null;
  return {
    start: new Date(startYear, 3, 1),
    end: new Date(startYear + 1, 2, 31),
  };
}

function formatYmdDate(value: Date): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
