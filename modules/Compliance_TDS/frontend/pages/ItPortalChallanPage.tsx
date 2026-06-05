import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState, PageCard, StatusPill } from "../components/Ui";
import { useSelectedCompanyId } from "../../../../platform/frontend/src/modules/external-connectors/components/traces/useSelectedCompanyId";
import {
  continueEpayTaxSelection,
  downloadEpayTaxChallan,
  downloadFile,
  getIncomeTaxSessionStatus,
  listEpayTaxRows,
  openEpayTaxDashboard,
  type IncomeTaxEpayTaxRow,
  type IncomeTaxEpayTaxTabKey,
} from "../../../../platform/frontend/src/modules/external-connectors/pages/income-tax/api/incomeTaxApi";
import { tdsApi } from "../lib/api";
import { formatInr } from "../lib/currency";

type PortalEpayRow = {
  id: string;
  rowKey: string;
  tabKey: IncomeTaxEpayTaxTabKey;
  crn: string;
  paymentType: string;
  taxYear: string;
  amount: number;
  amountText: string;
  mode: string;
  status: string;
  createdOn: string;
  validTill: string;
  savedOn: string;
  portalRow: Record<string, unknown> | null;
};

const INCOME_TAX_PORTAL_URL = "https://www.incometax.gov.in/iec/foportal/";
const WORKFLOW_TYPE = "deductor";
const INACTIVE_SESSION_MESSAGE = "Income Tax session is inactive. Please login using Income TAX Session Manager.";
const SESSION_BUSY_MESSAGE = "Income Tax session is currently busy. Please wait for the running process to finish.";
const WAITING_FOR_USER_MESSAGE = "Income Tax session is waiting for manual CAPTCHA/OTP completion.";

const TABS: Array<{ key: IncomeTaxEpayTaxTabKey; label: string }> = [
  { key: "saved_drafts", label: "Saved Drafts" },
  { key: "generated_challans", label: "Generated Challans" },
  { key: "payment_history", label: "Payment History" },
  { key: "challan_status_inquiry_file", label: "Challan Status Inquiry (CSI) File" },
];

export default function ItPortalChallanPage() {
  const entityId = useSelectedCompanyId();
  const [activeTab, setActiveTab] = useState<IncomeTaxEpayTaxTabKey>("generated_challans");
  const [rows, setRows] = useState<PortalEpayRow[]>([]);
  const [rowTotal, setRowTotal] = useState(0);
  const [loadingRows, setLoadingRows] = useState(false);
  const [fetchingPortal, setFetchingPortal] = useState(false);
  const [message, setMessage] = useState("");
  const [popupError, setPopupError] = useState("");
  const [taxYearOptions, setTaxYearOptions] = useState<string[]>([]);
  const [taxTypeOptions, setTaxTypeOptions] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [taxYearDraft, setTaxYearDraft] = useState("");
  const [taxTypeDraft, setTaxTypeDraft] = useState("");
  const [taxYearApplied, setTaxYearApplied] = useState("");
  const [taxTypeApplied, setTaxTypeApplied] = useState("");
  const [csiFromDraft, setCsiFromDraft] = useState("");
  const [csiToDraft, setCsiToDraft] = useState("");
  const [csiFromApplied, setCsiFromApplied] = useState("");
  const [csiToApplied, setCsiToApplied] = useState("");
  const [actionMenuRowId, setActionMenuRowId] = useState("");
  const [detailRow, setDetailRow] = useState<PortalEpayRow | null>(null);
  const [downloadingRowId, setDownloadingRowId] = useState("");

  const totalPages = useMemo(() => Math.max(1, Math.ceil(rowTotal / Math.max(1, pageSize))), [pageSize, rowTotal]);

  const totals = useMemo(
    () => ({
      count: rows.length,
      amount: rows.reduce((sum, row) => sum + Number(row.amount || 0), 0),
    }),
    [rows],
  );

  const loadRows = useCallback(async () => {
    if (!entityId) {
      setRows([]);
      setRowTotal(0);
      return;
    }
    setLoadingRows(true);
    setPopupError("");
    try {
      const filters: {
        tabKey: IncomeTaxEpayTaxTabKey;
        page: number;
        pageSize: number;
        taxYear?: string;
        typeOfPayment?: string;
        savedOnFrom?: string;
        savedOnTo?: string;
      } = {
        tabKey: activeTab,
        page,
        pageSize,
      };

      if (activeTab === "challan_status_inquiry_file") {
        filters.savedOnFrom = csiFromApplied || undefined;
        filters.savedOnTo = csiToApplied || undefined;
      } else {
        filters.taxYear = taxYearApplied || undefined;
        filters.typeOfPayment = taxTypeApplied || undefined;
      }

      const data = await listEpayTaxRows(entityId, WORKFLOW_TYPE, filters);
      const items = Array.isArray(data?.items) ? data.items : [];
      setRows(items.map(mapIncomeTaxEpayRow));
      setRowTotal(Number(data?.total || 0));
      setTaxYearOptions(Array.isArray(data?.filterOptions?.taxYears) ? data.filterOptions.taxYears : []);
      setTaxTypeOptions(Array.isArray(data?.filterOptions?.paymentTypes) ? data.filterOptions.paymentTypes : []);
    } catch (error: any) {
      setRows([]);
      setRowTotal(0);
      setPopupError(parseApiError(error, "Failed to load e-Pay Tax rows."));
    } finally {
      setLoadingRows(false);
    }
  }, [activeTab, csiFromApplied, csiToApplied, entityId, page, pageSize, taxTypeApplied, taxYearApplied]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, pageSize, taxTypeApplied, taxYearApplied, csiFromApplied, csiToApplied]);

  function openPortal() {
    setPopupError("");
    setMessage("");
    const popup = window.open(INCOME_TAX_PORTAL_URL, "_blank", "noopener,noreferrer");
    if (!popup) {
      setPopupError("Popup blocked. Please allow popups to open IT portal.");
      return;
    }
    setMessage("Income Tax portal opened.");
  }

  function openNewPayment() {
    setPopupError("");
    setMessage("");
    const popup = window.open(INCOME_TAX_PORTAL_URL, "_blank", "noopener,noreferrer");
    if (!popup) {
      setPopupError("Popup blocked. Please allow popups and open New Payment in portal.");
      return;
    }
    setMessage("Portal opened. Continue with New Payment on e-Pay Tax screen.");
  }

  async function copyText(value: string, label: string) {
    const text = String(value || "").trim();
    if (!text) {
      setPopupError(`${label} is empty for this row.`);
      return;
    }
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setMessage(`${label} copied.`);
        return;
      }
    } catch {
      // fallback below
    }
    const input = document.createElement("input");
    input.value = text;
    document.body.appendChild(input);
    input.select();
    document.execCommand("copy");
    document.body.removeChild(input);
    setMessage(`${label} copied.`);
  }

  async function savePaymentHistoryRowAsChallan(row: PortalEpayRow) {
    const info = deriveRowInfo(row);
    const challanNo = String(info.cin || "").trim();
    if (!challanNo) {
      setPopupError("CIN/CRN not found for this row.");
      return;
    }
    try {
      await tdsApi.challanManualUpload({
        challan_no: challanNo,
        deposit_date: normalizeToYmd(info.paymentDateTime || info.createdOn || info.savedOn || ""),
        amount_paid: Number(info.amount || 0),
        remarks: "Saved from e-Pay Tax Payment History action.",
      });
      setMessage(`Payment row saved as challan: ${challanNo}`);
      setActionMenuRowId("");
    } catch (error: any) {
      setPopupError(parseApiError(error, "Unable to save payment row as challan."));
    }
  }

  async function downloadPaymentHistoryChallan(row: PortalEpayRow) {
    if (!entityId) {
      setPopupError("Please select company and try again.");
      return;
    }
    const info = deriveRowInfo(row);
    setPopupError("");
    setMessage("");
    setDownloadingRowId(row.id);
    try {
      const portalRowKey = typeof row.portalRow?.rowKey === "string" ? row.portalRow.rowKey : "";
      const result = await downloadEpayTaxChallan({
        company_id: entityId,
        workflowType: WORKFLOW_TYPE,
        rowKey: row.rowKey,
        portalRowKey,
        cin: info.cin,
        crn: info.cin,
        bankReferenceNumber: info.bankReference,
        taxYear: info.taxYear,
        amount: String(info.amount || row.amountText || ""),
        paymentDateTime: info.paymentDateTime,
      });
      const file = (result as any)?.file && typeof (result as any).file === "object" ? (result as any).file : {};
      const fileId = String((file as any)?.fileId || (file as any)?.id || "").trim();
      if (!fileId) {
        throw new Error("Portal download completed without a file id.");
      }
      const blobPayload = await downloadFile(fileId, entityId, WORKFLOW_TYPE);
      triggerBlobDownload(blobPayload.blob, blobPayload.fileName || String((file as any)?.fileName || "epay-tax-challan.pdf"));
      setMessage(`Challan downloaded: ${String((file as any)?.originalFileName || (file as any)?.fileName || fileId)}`);
      setActionMenuRowId("");
    } catch (error: any) {
      setPopupError(parseApiError(error, "Unable to download challan from portal."));
    } finally {
      setDownloadingRowId("");
    }
  }

  async function fetchFromActivePortal() {
    if (!entityId) {
      setPopupError("Please select company and try again.");
      return;
    }
    setPopupError("");
    setMessage("");
    setFetchingPortal(true);
    try {
      const session = await getIncomeTaxSessionStatus(entityId, WORKFLOW_TYPE);
      const sessionStatus = normalizeSessionStatus((session as any)?.status || (session as any)?.session?.status);
      if (sessionStatus === "busy") throw new Error(SESSION_BUSY_MESSAGE);
      if (sessionStatus === "waiting_for_user") throw new Error(WAITING_FOR_USER_MESSAGE);
      if (sessionStatus !== "active") throw new Error(INACTIVE_SESSION_MESSAGE);

      const opened = await openEpayTaxDashboard({
        company_id: entityId,
        workflowType: WORKFLOW_TYPE,
      });
      const options = Array.isArray((opened as any)?.content?.options) ? (opened as any).content.options : [];
      const selectedOption = options.find((item: any) => Boolean(item?.selected)) || options[0];
      const selectedActCode = String(selectedOption?.actCode || "").trim();
      if (selectedActCode) {
        await continueEpayTaxSelection({
          company_id: entityId,
          workflowType: WORKFLOW_TYPE,
          selectedActCode,
          selectedInputId: String(selectedOption?.inputId || "").trim() || undefined,
          selectedTitle: String(selectedOption?.title || "").trim() || undefined,
        });
      }

      const syncResult = await tdsApi.challanImportIncomeTaxPortal({
        tax_year: taxYearApplied || undefined,
        type_of_payment: taxTypeApplied || undefined,
        workflow_type: WORKFLOW_TYPE,
      });
      await loadRows();
      setMessage(
        `Portal data fetched. Challan sync - Created: ${Number(syncResult?.created || 0)}, Updated: ${Number(syncResult?.updated || 0)}, Skipped: ${Number(syncResult?.skipped || 0)}.`,
      );
    } catch (error: any) {
      const code = String(error?.response?.data?.code || "").trim().toUpperCase();
      if (code === "SESSION_BUSY") {
        setPopupError(SESSION_BUSY_MESSAGE);
      } else if (code === "WAITING_FOR_USER") {
        setPopupError(WAITING_FOR_USER_MESSAGE);
      } else if (code === "SESSION_REQUIRED" || code === "SESSION_INACTIVE") {
        setPopupError(INACTIVE_SESSION_MESSAGE);
      } else {
        setPopupError(parseApiError(error, "Failed to fetch e-Pay Tax data from active portal session."));
      }
    } finally {
      setFetchingPortal(false);
    }
  }

  function applyTaxFilters() {
    setTaxYearApplied(taxYearDraft);
    setTaxTypeApplied(taxTypeDraft);
    setPage(1);
  }

  function resetTaxFilters() {
    setTaxYearDraft("");
    setTaxTypeDraft("");
    setTaxYearApplied("");
    setTaxTypeApplied("");
    setPage(1);
  }

  function applyCsiFilters() {
    setCsiFromApplied(csiFromDraft);
    setCsiToApplied(csiToDraft);
    setPage(1);
  }

  function resetCsiFilters() {
    setCsiFromDraft("");
    setCsiToDraft("");
    setCsiFromApplied("");
    setCsiToApplied("");
    setPage(1);
  }

  const rangeStart = rowTotal === 0 ? 0 : ((page - 1) * pageSize) + 1;
  const rangeEnd = rowTotal === 0 ? 0 : Math.min(rowTotal, page * pageSize);
  const showCsiFilters = activeTab === "challan_status_inquiry_file";

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard
        title="e-Pay Tax"
        subtitle="Load and mirror Income Tax portal challan tables inside EDOX"
        actions={<StatusPill label={loadingRows || fetchingPortal ? "Loading" : "Ready"} tone={loadingRows || fetchingPortal ? "amber" : "emerald"} />}
      >
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 text-sm text-slate-700">
            <p>Please click on New Payment for tax payment through Net Banking, Card, OTC, NEFT/RTGS, or Payment Gateway.</p>
            <p className="font-semibold text-sky-600">
              If amount is debited and status is not updated yet, wait for CRN reconciliation before creating another challan.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={openNewPayment}
              className="rounded-lg border border-indigo-400 bg-white px-4 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50"
            >
              + New Payment
            </button>
            <button
              type="button"
              onClick={() => void fetchFromActivePortal()}
              disabled={fetchingPortal}
              className="rounded-lg border border-emerald-500 bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
            >
              {fetchingPortal ? "Fetching..." : "Fetch from Active Portal"}
            </button>
            <button
              type="button"
              onClick={() => void loadRows()}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Refresh
            </button>
          </div>
        </div>

        {popupError ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{popupError}</div> : null}
        {message ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{message}</div> : null}

        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <nav aria-label="e-Pay Tax tabs" className="flex flex-wrap border-b border-slate-200">
            {TABS.map((tab) => {
              const active = tab.key === activeTab;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`px-6 py-3 text-sm font-semibold border-b-2 ${
                    active
                      ? "border-blue-600 text-blue-700 bg-blue-50/40"
                      : "border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          <div className="mt-4 flex items-center justify-between gap-3">
            {showCsiFilters ? (
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-xs text-slate-600">
                  From
                  <input
                    type="date"
                    value={csiFromDraft}
                    onChange={(event) => setCsiFromDraft(event.target.value)}
                    className="ml-2 rounded-lg border border-slate-300 px-2 py-1 text-xs text-slate-700"
                  />
                </label>
                <label className="text-xs text-slate-600">
                  To
                  <input
                    type="date"
                    value={csiToDraft}
                    onChange={(event) => setCsiToDraft(event.target.value)}
                    className="ml-2 rounded-lg border border-slate-300 px-2 py-1 text-xs text-slate-700"
                  />
                </label>
                <button
                  type="button"
                  onClick={applyCsiFilters}
                  className="rounded-lg border border-slate-300 bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200"
                >
                  Filter Challan
                </button>
                <button
                  type="button"
                  onClick={resetCsiFilters}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Reset
                </button>
                <button
                  type="button"
                  onClick={openPortal}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  + Download Challan File
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-xs text-slate-600">
                  Tax Year
                  <select
                    value={taxYearDraft}
                    onChange={(event) => setTaxYearDraft(event.target.value)}
                    className="ml-2 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
                  >
                    <option value="">All</option>
                    {taxYearOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-slate-600">
                  Type of Payment
                  <select
                    value={taxTypeDraft}
                    onChange={(event) => setTaxTypeDraft(event.target.value)}
                    className="ml-2 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
                  >
                    <option value="">All</option>
                    {taxTypeOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={applyTaxFilters}
                  className="rounded-lg border border-slate-300 bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200"
                >
                  Filter
                </button>
                <button
                  type="button"
                  onClick={resetTaxFilters}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Reset
                </button>
              </div>
            )}

            <div className="flex items-center gap-2">
              <StatusPill tone="slate" label={`Rows: ${totals.count}`} />
              <StatusPill tone="slate" label={`Amount: ${formatInr(totals.amount)}`} />
            </div>
          </div>

          <div className="mt-4 overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-100 text-slate-900">
                {renderTableHeader(activeTab)}
              </thead>
              <tbody>
                {loadingRows ? (
                  <tr>
                    <td colSpan={columnCountByTab(activeTab)} className="px-3 py-5 text-center text-slate-500">
                      Loading rows...
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={columnCountByTab(activeTab)} className="px-3 py-5 text-center text-slate-500">
                      No rows to show.
                    </td>
                  </tr>
                ) : (
                  rows.map((row) =>
                    renderTableRow(activeTab, row, {
                      actionMenuRowId,
                      downloadingRowId,
                      onToggleActionMenu: setActionMenuRowId,
                      onViewDetails: setDetailRow,
                      onCopyText: copyText,
                      onOpenPortal: openPortal,
                      onSaveAsChallan: savePaymentHistoryRowAsChallan,
                      onDownloadChallan: downloadPaymentHistoryChallan,
                    }),
                  )
                )}
              </tbody>
            </table>
          </div>

          {!rows.length && !loadingRows ? (
            <div className="mt-3">
              <EmptyState text="No rows to show. Use Fetch from Active Portal to pull latest portal rows." />
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="flex items-center gap-2 text-sm text-slate-700">
              <span>Rows per page</span>
              <select
                value={pageSize}
                onChange={(event) => setPageSize(Number(event.target.value) || 5)}
                className="h-8 rounded-md border border-slate-300 bg-white px-2 text-sm"
              >
                <option value={5}>05</option>
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </select>
            </div>
            <div className="text-xs text-slate-600">{rangeStart}-{rangeEnd} of {rowTotal}</div>
            <div className="text-xs text-slate-600">Page {page} of {totalPages}</div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPage(1)}
                disabled={page <= 1 || loadingRows}
                className="h-8 rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-700 disabled:opacity-50"
              >
                First
              </button>
              <button
                type="button"
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                disabled={page <= 1 || loadingRows}
                className="h-8 rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-700 disabled:opacity-50"
              >
                Prev
              </button>
              <button
                type="button"
                onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                disabled={page >= totalPages || loadingRows}
                className="h-8 rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-700 disabled:opacity-50"
              >
                Next
              </button>
              <button
                type="button"
                onClick={() => setPage(totalPages)}
                disabled={page >= totalPages || loadingRows}
                className="h-8 rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-700 disabled:opacity-50"
              >
                Last
              </button>
            </div>
          </div>
        </div>

        <div className="mt-4">
          <Link
            to="../challan"
            className="inline-flex rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Back to Challan Management
          </Link>
        </div>

        {detailRow ? (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4">
            <div className="w-full max-w-2xl rounded-xl border border-slate-300 bg-white p-4 shadow-xl">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-base font-semibold text-slate-900">Payment Row Details</h3>
                <button
                  type="button"
                  onClick={() => setDetailRow(null)}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2 text-sm text-slate-700 md:grid-cols-2">
                {renderDetailLine("CIN/CRN", deriveRowInfo(detailRow).cin)}
                {renderDetailLine("Bank Ref", deriveRowInfo(detailRow).bankReference)}
                {renderDetailLine("Tax Year", deriveRowInfo(detailRow).taxYear)}
                {renderDetailLine("Type of Payment", deriveRowInfo(detailRow).paymentType)}
                {renderDetailLine("Amount", formatInr(deriveRowInfo(detailRow).amount))}
                {renderDetailLine("Mode", deriveRowInfo(detailRow).mode)}
                {renderDetailLine("Status", deriveRowInfo(detailRow).status)}
                {renderDetailLine("Payment Date & Time", deriveRowInfo(detailRow).paymentDateTime)}
              </div>
              <div className="mt-4 max-h-72 overflow-auto rounded-lg border border-slate-200">
                <table className="min-w-full text-xs">
                  <tbody>
                    {Object.entries(getHeaderMap(detailRow)).map(([header, value]) => (
                      <tr key={header} className="border-t border-slate-100 first:border-t-0">
                        <td className="w-56 bg-slate-50 px-3 py-2 font-semibold text-slate-600">{header}</td>
                        <td className="px-3 py-2 text-slate-800">{value || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}
      </PageCard>
    </div>
  );
}

function columnCountByTab(tab: IncomeTaxEpayTaxTabKey): number {
  if (tab === "saved_drafts") return 5;
  if (tab === "generated_challans") return 8;
  if (tab === "payment_history") return 7;
  return 6;
}

function renderTableHeader(tab: IncomeTaxEpayTaxTabKey) {
  if (tab === "saved_drafts") {
    return (
      <tr className="text-left">
        <th className="px-3 py-3">
          <input type="checkbox" className="h-4 w-4" disabled />
        </th>
        <th className="px-3 py-3">Type of Payment</th>
        <th className="px-3 py-3">Tax Year</th>
        <th className="px-3 py-3">Saved On</th>
        <th className="px-3 py-3">Action(s)</th>
      </tr>
    );
  }
  if (tab === "generated_challans") {
    return (
      <tr className="text-left">
        <th className="px-3 py-3">CRN</th>
        <th className="px-3 py-3">Type of Payment</th>
        <th className="px-3 py-3">Tax Year</th>
        <th className="px-3 py-3">Amount(₹)</th>
        <th className="px-3 py-3">Mode</th>
        <th className="px-3 py-3">Status</th>
        <th className="px-3 py-3">Created On</th>
        <th className="px-3 py-3">Valid Till</th>
      </tr>
    );
  }
  if (tab === "payment_history") {
    return (
      <tr className="text-left">
        <th className="px-3 py-3">CIN</th>
        <th className="px-3 py-3">Bank Reference Number</th>
        <th className="px-3 py-3">Tax Year</th>
        <th className="px-3 py-3">Type of Payment</th>
        <th className="px-3 py-3">Amount(₹)</th>
        <th className="px-3 py-3">Payment Date &amp; Time</th>
        <th className="px-3 py-3">Actions</th>
      </tr>
    );
  }
  return (
    <tr className="text-left">
      <th className="px-3 py-3">CIN</th>
      <th className="px-3 py-3">Bank Reference Number</th>
      <th className="px-3 py-3">Tax Year</th>
      <th className="px-3 py-3">Type of Payment</th>
      <th className="px-3 py-3">Amount(₹)</th>
      <th className="px-3 py-3">Payment Date &amp; Time</th>
    </tr>
  );
}

function renderTableRow(
  tab: IncomeTaxEpayTaxTabKey,
  row: PortalEpayRow,
  actions: {
    actionMenuRowId: string;
    downloadingRowId: string;
    onToggleActionMenu: (rowId: string) => void;
    onViewDetails: (row: PortalEpayRow) => void;
    onCopyText: (value: string, label: string) => void;
    onOpenPortal: () => void;
    onSaveAsChallan: (row: PortalEpayRow) => void;
    onDownloadChallan: (row: PortalEpayRow) => void;
  },
) {
  const info = deriveRowInfo(row);

  if (tab === "saved_drafts") {
    return (
      <tr key={row.id} className="border-t border-slate-100">
        <td className="px-3 py-3">
          <input type="checkbox" className="h-4 w-4" />
        </td>
        <td className="px-3 py-3">{info.paymentType || "-"}</td>
        <td className="px-3 py-3">{info.taxYear || "-"}</td>
        <td className="px-3 py-3">{info.savedOn || "-"}</td>
        <td className="px-3 py-3">-</td>
      </tr>
    );
  }

  if (tab === "generated_challans") {
    return (
      <tr key={row.id} className="border-t border-slate-100">
        <td className="px-3 py-3 font-medium">{info.cin || "-"}</td>
        <td className="px-3 py-3">{info.paymentType || "-"}</td>
        <td className="px-3 py-3">{info.taxYear || "-"}</td>
        <td className="px-3 py-3">{formatInr(info.amount)}</td>
        <td className="px-3 py-3">{info.mode || "-"}</td>
        <td className="px-3 py-3">{info.status || "-"}</td>
        <td className="px-3 py-3">{info.createdOn || "-"}</td>
        <td className="px-3 py-3">{info.validTill || "-"}</td>
      </tr>
    );
  }

  if (tab === "payment_history") {
    const menuOpen = actions.actionMenuRowId === row.id;
    return (
      <tr key={row.id} className="border-t border-slate-100">
        <td className="px-3 py-3 font-medium">{info.cin || "-"}</td>
        <td className="px-3 py-3">{info.bankReference || "-"}</td>
        <td className="px-3 py-3">{info.taxYear || "-"}</td>
        <td className="px-3 py-3">{info.paymentType || "-"}</td>
        <td className="px-3 py-3">{formatInr(info.amount)}</td>
        <td className="px-3 py-3">{info.paymentDateTime || "-"}</td>
        <td className="relative px-3 py-3">
          <button
            type="button"
            onClick={() => actions.onToggleActionMenu(menuOpen ? "" : row.id)}
            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-slate-700 hover:bg-slate-50"
          >
            ⋮
          </button>
          {menuOpen ? (
            <div className="absolute right-3 top-11 z-20 min-w-44 rounded-lg border border-slate-200 bg-white p-1 shadow-lg">
              <button
                type="button"
                onClick={() => {
                  actions.onViewDetails(row);
                  actions.onToggleActionMenu("");
                }}
                className="block w-full rounded px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100"
              >
                View details
              </button>
              <button
                type="button"
                onClick={() => {
                  void actions.onCopyText(info.cin, "CIN");
                  actions.onToggleActionMenu("");
                }}
                className="block w-full rounded px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100"
              >
                Copy CIN
              </button>
              <button
                type="button"
                onClick={() => {
                  void actions.onCopyText(info.bankReference, "Bank reference number");
                  actions.onToggleActionMenu("");
                }}
                className="block w-full rounded px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100"
              >
                Copy bank reference
              </button>
              <button
                type="button"
                onClick={() => void actions.onSaveAsChallan(row)}
                className="block w-full rounded px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100"
              >
                Save as challan
              </button>
              <button
                type="button"
                onClick={() => void actions.onDownloadChallan(row)}
                disabled={actions.downloadingRowId === row.id}
                className="block w-full rounded px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-60"
              >
                {actions.downloadingRowId === row.id ? "Downloading..." : "Download challan"}
              </button>
              <button
                type="button"
                onClick={() => {
                  actions.onOpenPortal();
                  actions.onToggleActionMenu("");
                }}
                className="block w-full rounded px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100"
              >
                Open in portal
              </button>
            </div>
          ) : null}
        </td>
      </tr>
    );
  }

  return (
    <tr key={row.id} className="border-t border-slate-100">
      <td className="px-3 py-3 font-medium">{info.cin || "-"}</td>
      <td className="px-3 py-3">{info.bankReference || "-"}</td>
      <td className="px-3 py-3">{info.taxYear || "-"}</td>
      <td className="px-3 py-3">{info.paymentType || "-"}</td>
      <td className="px-3 py-3">{formatInr(info.amount)}</td>
      <td className="px-3 py-3">{info.paymentDateTime || "-"}</td>
    </tr>
  );
}

function renderDetailLine(label: string, value: string) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-sm text-slate-800">{value || "-"}</p>
    </div>
  );
}

function parseApiError(error: any, fallback: string): string {
  return String(error?.response?.data?.error || error?.response?.data?.detail || error?.message || fallback);
}

function normalizeSessionStatus(value: unknown): string {
  const status = String(value || "").trim().toLowerCase();
  if (status === "running" || status === "logging_in") return "busy";
  return status || "inactive";
}

function parseAmount(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const token = String(value || "").replace(/[^0-9.-]/g, "").trim();
  const parsed = Number(token);
  return Number.isFinite(parsed) ? parsed : 0;
}

function mapIncomeTaxEpayRow(row: IncomeTaxEpayTaxRow): PortalEpayRow {
  const fallbackId = [
    String(row.tabKey || "").trim(),
    String(row.rowKey || "").trim(),
    String(row.crn || "").trim(),
    String(row.createdOn || "").trim(),
  ].join("|");
  return {
    id: String(row.id || fallbackId || "epay-row"),
    rowKey: String(row.rowKey || row.id || fallbackId || "epay-row"),
    tabKey: (row.tabKey || "generated_challans") as IncomeTaxEpayTaxTabKey,
    crn: String(row.crn || "").trim(),
    paymentType: String(row.paymentType || "").trim(),
    taxYear: String(row.taxYear || "").trim(),
    amount: parseAmount(row.amount),
    amountText: String(row.amount || "").trim(),
    mode: String(row.mode || "").trim(),
    status: String(row.status || "").trim(),
    createdOn: String(row.createdOn || "").trim(),
    validTill: String(row.validTill || "").trim(),
    savedOn: String(row.savedOn || row.createdOn || "").trim(),
    portalRow: row.portalRow && typeof row.portalRow === "object" ? row.portalRow : null,
  };
}

function getHeaderMap(row: PortalEpayRow): Record<string, string> {
  const source = row.portalRow;
  if (!source || typeof source !== "object") return {};
  const maybeMap = (source as any).cellsByHeader;
  if (!maybeMap || typeof maybeMap !== "object" || Array.isArray(maybeMap)) return {};
  const mapped: Record<string, string> = {};
  for (const [key, value] of Object.entries(maybeMap as Record<string, unknown>)) {
    mapped[String(key)] = String(value || "").trim();
  }
  return mapped;
}

function getValueFromHeaders(row: PortalEpayRow, patterns: RegExp[], fallback = ""): string {
  const headers = getHeaderMap(row);
  for (const [header, value] of Object.entries(headers)) {
    const normalized = String(header || "").trim().toLowerCase();
    if (!normalized) continue;
    for (const pattern of patterns) {
      if (pattern.test(normalized) && String(value || "").trim()) {
        return String(value || "").trim();
      }
    }
  }
  return String(fallback || "").trim();
}

function deriveRowInfo(row: PortalEpayRow) {
  const cin = getValueFromHeaders(row, [/^cin$/, /^crn$/], row.crn);
  const bankReference = getValueFromHeaders(row, [/bank reference number/, /bank reference/], "");
  const taxYear = getValueFromHeaders(row, [/tax year/], row.taxYear);
  const paymentType = getValueFromHeaders(row, [/type of payment/], row.paymentType);
  const mode = getValueFromHeaders(row, [/^mode$/], row.mode);
  const status = getValueFromHeaders(row, [/^status$/], row.status);
  const createdOn = getValueFromHeaders(row, [/created on/], row.createdOn || row.savedOn);
  const validTill = getValueFromHeaders(row, [/valid till/], row.validTill);
  const paymentDateTime = getValueFromHeaders(row, [/payment date/, /date.*time/, /created on/], row.createdOn);
  const savedOn = row.savedOn || createdOn;
  const amountText = getValueFromHeaders(row, [/amount/], row.amountText);
  const amount = parseAmount(amountText || row.amount);
  return {
    cin,
    bankReference,
    taxYear,
    paymentType,
    mode,
    status,
    createdOn,
    validTill,
    paymentDateTime,
    savedOn,
    amount,
  };
}

function normalizeToYmd(value: string): string {
  const token = String(value || "").trim();
  if (!token) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const dmy = token.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) {
    const dd = String(dmy[1]).padStart(2, "0");
    const mm = String(dmy[2]).padStart(2, "0");
    const yyyy = String(dmy[3]).padStart(4, "0");
    return `${yyyy}-${mm}-${dd}`;
  }
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return "";
  const yyyy = parsed.getFullYear();
  const mm = String(parsed.getMonth() + 1).padStart(2, "0");
  const dd = String(parsed.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName || "epay-tax-challan.pdf";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
