import { useCallback, useEffect, useMemo, useState } from "react";
import {
  listEpayTaxRows,
  type IncomeTaxEpayTaxOption,
  type IncomeTaxEpayTaxRow,
  type IncomeTaxEpayTaxTabKey,
  type IncomeTaxEpayTaxTabSummary,
  type IncomeTaxWorkflowType,
} from "../api/incomeTaxApi";
import IncomeTaxStatusBadge from "./IncomeTaxStatusBadge";

type EpayTaxPanelProps = {
  entityId?: string;
  workflowType: IncomeTaxWorkflowType;
  loading?: boolean;
  sessionStatus?: string;
  sessionTime?: string | null;
  step?: string;
  error?: string;
  heading?: string;
  options?: IncomeTaxEpayTaxOption[];
  selectedActCode?: string;
  refreshToken?: number;
  onSelectedActCodeChange: (actCode: string) => void;
  onContinue: () => void;
};

type EpayFilters = {
  taxYear: string;
  typeOfPayment: string;
  savedOnFrom: string;
  savedOnTo: string;
};

const EPAY_TABS: Array<{ key: IncomeTaxEpayTaxTabKey; label: string }> = [
  { key: "saved_drafts", label: "Saved Drafts" },
  { key: "generated_challans", label: "Generated Challans" },
  { key: "payment_history", label: "Payment History" },
  { key: "challan_status_inquiry_file", label: "Challan Status Inquiry (CSI) File" },
];

function parseApiError(error: any) {
  return String(error?.response?.data?.error || error?.response?.data?.detail || error?.message || "Failed to load E-Pay Tax rows.");
}

function normalizeDate(value: string | null | undefined) {
  const token = String(value || "").trim();
  if (!token) return "-";
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) {
    const [year, month, day] = token.split("-");
    return `${day}/${month}/${year}`;
  }
  return token;
}

function normalizeAmount(value: string | null | undefined) {
  const token = String(value || "").trim();
  if (!token) return "-";
  const numeric = Number(token.replace(/[^0-9.-]/g, ""));
  if (!Number.isFinite(numeric)) return token;
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numeric);
}

export default function EpayTaxPanel({
  entityId = "",
  workflowType,
  loading = false,
  sessionStatus = "inactive",
  sessionTime = null,
  step = "",
  error = "",
  heading = "Select Applicable Income Tax Act",
  options = [],
  selectedActCode = "",
  refreshToken = 0,
  onSelectedActCodeChange,
  onContinue,
}: EpayTaxPanelProps) {
  const isSessionActive = String(sessionStatus || "").trim().toLowerCase() === "active";
  const normalizedSelectedActCode = String(selectedActCode || "").trim();

  const [activeDataTab, setActiveDataTab] = useState<IncomeTaxEpayTaxTabKey>("generated_challans");
  const [rows, setRows] = useState<IncomeTaxEpayTaxRow[]>([]);
  const [tabSummaries, setTabSummaries] = useState<IncomeTaxEpayTaxTabSummary[]>([]);
  const [taxYearOptions, setTaxYearOptions] = useState<string[]>([]);
  const [paymentTypeOptions, setPaymentTypeOptions] = useState<string[]>([]);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [rowsError, setRowsError] = useState("");
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [draftFilters, setDraftFilters] = useState<EpayFilters>({
    taxYear: "",
    typeOfPayment: "",
    savedOnFrom: "",
    savedOnTo: "",
  });
  const [appliedFilters, setAppliedFilters] = useState<EpayFilters>({
    taxYear: "",
    typeOfPayment: "",
    savedOnFrom: "",
    savedOnTo: "",
  });

  const totalPages = useMemo(() => Math.max(1, Math.ceil(total / Math.max(1, pageSize))), [total, pageSize]);
  const tabCountByKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const tab of tabSummaries) {
      map.set(String(tab?.tabKey || ""), Number(tab?.rowCount || 0));
    }
    return map;
  }, [tabSummaries]);

  const loadRows = useCallback(async () => {
    if (!entityId) {
      setRows([]);
      setTotal(0);
      setRowsError("Please select company and try again.");
      return;
    }

    setRowsLoading(true);
    setRowsError("");
    try {
      const data = await listEpayTaxRows(entityId, workflowType, {
        tabKey: activeDataTab,
        taxYear: appliedFilters.taxYear || undefined,
        typeOfPayment: appliedFilters.typeOfPayment || undefined,
        savedOnFrom: appliedFilters.savedOnFrom || undefined,
        savedOnTo: appliedFilters.savedOnTo || undefined,
        page,
        pageSize,
      });
      setRows(Array.isArray(data?.items) ? data.items : []);
      setTotal(Number(data?.total || 0));
      setTabSummaries(Array.isArray(data?.tabs) ? data.tabs : []);
      setTaxYearOptions(Array.isArray(data?.filterOptions?.taxYears) ? data.filterOptions.taxYears : []);
      setPaymentTypeOptions(Array.isArray(data?.filterOptions?.paymentTypes) ? data.filterOptions.paymentTypes : []);
    } catch (loadError: any) {
      setRows([]);
      setTotal(0);
      setRowsError(parseApiError(loadError));
    } finally {
      setRowsLoading(false);
    }
  }, [entityId, workflowType, activeDataTab, appliedFilters, page, pageSize]);

  useEffect(() => {
    void loadRows();
  }, [loadRows, refreshToken]);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  function handleApplyFilters() {
    setAppliedFilters({ ...draftFilters });
    setPage(1);
  }

  function handleResetFilters() {
    const resetState = {
      taxYear: "",
      typeOfPayment: "",
      savedOnFrom: "",
      savedOnTo: "",
    };
    setDraftFilters(resetState);
    setAppliedFilters(resetState);
    setPage(1);
  }

  const rangeStart = total === 0 ? 0 : ((page - 1) * pageSize) + 1;
  const rangeEnd = total === 0 ? 0 : Math.min(total, page * pageSize);

  return (
    <div className="space-y-4">
      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">E-Pay Tax</h2>
            <p className="text-sm text-slate-500 mt-1">Use active Income Tax portal session and continue to next e-Pay Tax flow.</p>
          </div>
          <IncomeTaxStatusBadge status={sessionStatus} sessionTime={sessionTime} />
        </div>

        {step ? <p className="text-sm text-blue-700">Step: {step}</p> : null}
        {error ? <p className="text-sm text-rose-700">{error}</p> : null}

        {isSessionActive ? (
          <div className="col-md-9 w-full">
            <div className="matCard-ctr p-4 rounded-xl border border-slate-200 bg-slate-50/50">
              <div className="row" style={{ marginBottom: "20px" }}>
                <div className="col-md-12">
                  <div>
                    <p className="body-2-text color-code-087 text-sm font-medium text-slate-800">
                      {heading}
                    </p>
                  </div>
                </div>
              </div>

              <fieldset>
                <div role="radiogroup" className="space-y-3">
                  {options.length > 0 ? options.map((option, index) => {
                    const optionActCode = String(option.actCode || "").trim() || `act_option_${index + 1}`;
                    const optionSelected = normalizedSelectedActCode
                      ? normalizedSelectedActCode === optionActCode
                      : Boolean(option.selected);
                    const optionKey = `${optionActCode}-${option.inputId || index}`;
                    return (
                      <div key={optionKey} className="radio-block">
                        <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 cursor-pointer">
                          <input
                            type="radio"
                            className="mt-1 h-4 w-4 accent-slate-900"
                            checked={optionSelected}
                            onChange={() => onSelectedActCodeChange(optionActCode)}
                          />
                          <div className="act-label text-sm text-slate-700">
                            <div className="font-medium text-slate-900">{option.title || "-"}</div>
                            {Array.isArray(option.descriptionLines) ? option.descriptionLines.map((line, lineIndex) => (
                              <div key={`${optionKey}-line-${lineIndex}`}>{line}</div>
                            )) : null}
                          </div>
                        </label>
                      </div>
                    );
                  }) : (
                    <p className="text-sm text-slate-600">No selectable act options found on portal page.</p>
                  )}
                </div>
              </fieldset>

              <div className="mt-4 flex items-center justify-end">
                <button
                  type="button"
                  onClick={onContinue}
                  disabled={loading || !options.length || !normalizedSelectedActCode}
                  className="h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
                >
                  {loading ? "Submitting..." : "Continue"}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h3 className="text-base font-semibold text-slate-900">E-Pay Tax Table</h3>
            <p className="text-sm text-slate-500 mt-1">Rows are loaded from database and stay visible even when Income Tax session is inactive or expired.</p>
          </div>
          <div className="text-xs text-slate-500">
            {rangeStart}-{rangeEnd} of {total}
          </div>
        </div>

        {rowsError ? <p className="text-sm text-rose-700">{rowsError}</p> : null}

        <nav aria-label="E-Pay Tax sections" className="mb-1 flex flex-wrap gap-3">
          {EPAY_TABS.map((tab) => {
            const active = tab.key === activeDataTab;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setActiveDataTab(tab.key);
                  setPage(1);
                }}
                className={`rounded-full border px-5 py-2 text-sm font-medium transition-colors ${
                  active
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                {tab.label} ({tabCountByKey.get(tab.key) || 0})
              </button>
            );
          })}
        </nav>

        <div className="rounded-xl border border-slate-200 p-3 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="text-xs text-slate-600 space-y-1">
              <span>Tax Year</span>
              <select
                value={draftFilters.taxYear}
                onChange={(event) => setDraftFilters((current) => ({ ...current, taxYear: event.target.value }))}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm text-slate-700 bg-white"
              >
                <option value="">All</option>
                {taxYearOptions.map((item) => (
                  <option key={item} value={item}>{item}</option>
                ))}
              </select>
            </label>

            <label className="text-xs text-slate-600 space-y-1">
              <span>Type of Payment</span>
              <select
                value={draftFilters.typeOfPayment}
                onChange={(event) => setDraftFilters((current) => ({ ...current, typeOfPayment: event.target.value }))}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm text-slate-700 bg-white"
              >
                <option value="">All</option>
                {paymentTypeOptions.map((item) => (
                  <option key={item} value={item}>{item}</option>
                ))}
              </select>
            </label>

            <label className="text-xs text-slate-600 space-y-1">
              <span>Saved On From</span>
              <input
                type="date"
                value={draftFilters.savedOnFrom}
                onChange={(event) => setDraftFilters((current) => ({ ...current, savedOnFrom: event.target.value }))}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm text-slate-700 bg-white"
              />
            </label>

            <label className="text-xs text-slate-600 space-y-1">
              <span>Saved On To</span>
              <input
                type="date"
                value={draftFilters.savedOnTo}
                onChange={(event) => setDraftFilters((current) => ({ ...current, savedOnTo: event.target.value }))}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm text-slate-700 bg-white"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleResetFilters}
              className="h-9 px-4 rounded-lg border border-slate-300 bg-white text-sm text-slate-700 hover:bg-slate-100"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={handleApplyFilters}
              className="h-9 px-4 rounded-lg bg-slate-900 text-white text-sm hover:bg-slate-800"
            >
              Filter
            </button>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left font-medium">CRN</th>
                <th className="px-3 py-2 text-left font-medium">Type of Payment</th>
                <th className="px-3 py-2 text-left font-medium">Tax Year</th>
                <th className="px-3 py-2 text-right font-medium">Amount(₹)</th>
                <th className="px-3 py-2 text-left font-medium">Mode</th>
                <th className="px-3 py-2 text-left font-medium">Status</th>
                <th className="px-3 py-2 text-left font-medium">Created On</th>
                <th className="px-3 py-2 text-left font-medium">Valid Till</th>
              </tr>
            </thead>
            <tbody>
              {rowsLoading ? (
                <tr>
                  <td colSpan={8} className="px-3 py-4 text-center text-slate-500">Loading rows...</td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-4 text-center text-slate-500">No rows to show.</td>
                </tr>
              ) : rows.map((row) => (
                <tr key={`${row.tabKey}-${row.rowKey}-${row.id}`} className="border-t border-slate-100">
                  <td className="px-3 py-2 text-slate-700">{row.crn || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.paymentType || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.taxYear || "-"}</td>
                  <td className="px-3 py-2 text-right text-slate-700">{normalizeAmount(row.amount)}</td>
                  <td className="px-3 py-2 text-slate-700">{row.mode || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.status || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{normalizeDate(row.createdOn || row.savedOn)}</td>
                  <td className="px-3 py-2 text-slate-700">{normalizeDate(row.validTill)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
          <div className="flex items-center gap-2 text-sm text-slate-700">
            <span>Rows per page</span>
            <select
              value={pageSize}
              onChange={(event) => {
                setPageSize(Number(event.target.value) || 10);
                setPage(1);
              }}
              className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm"
            >
              <option value={5}>05</option>
              <option value={10}>10</option>
              <option value={20}>20</option>
              <option value={50}>50</option>
            </select>
          </div>

          <div className="text-xs text-slate-600">Page {page} of {totalPages}</div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage(1)}
              disabled={page <= 1 || rowsLoading}
              className="h-8 px-3 rounded-md border border-slate-300 bg-white text-xs text-slate-700 disabled:opacity-50"
            >
              First
            </button>
            <button
              type="button"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={page <= 1 || rowsLoading}
              className="h-8 px-3 rounded-md border border-slate-300 bg-white text-xs text-slate-700 disabled:opacity-50"
            >
              Prev
            </button>
            <button
              type="button"
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              disabled={page >= totalPages || rowsLoading}
              className="h-8 px-3 rounded-md border border-slate-300 bg-white text-xs text-slate-700 disabled:opacity-50"
            >
              Next
            </button>
            <button
              type="button"
              onClick={() => setPage(totalPages)}
              disabled={page >= totalPages || rowsLoading}
              className="h-8 px-3 rounded-md border border-slate-300 bg-white text-xs text-slate-700 disabled:opacity-50"
            >
              Last
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
