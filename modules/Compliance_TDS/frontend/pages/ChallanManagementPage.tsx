import { useEffect, useMemo, useState } from "react";
import { EmptyState, PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";
import { formatInr } from "../lib/currency";

type ChallanRow = {
  challan: string;
  challan_number: string;
  bsr_code: string;
  deposit_date: string;
  amount_paid: number;
  amount_utilized: number;
  balance_amount: number;
  source: string;
  status: string;
  is_duplicate: boolean;
  zero_utilization: boolean;
  excess_utilization: boolean;
};

type MappingRow = {
  transaction_key: string;
  amount: number;
  vendor: string;
  section: string;
  source: string;
};

type TracesConsoChallanRow = {
  challan_no: string;
  booking_date: string;
  bsr_code: string;
  deductee_count: number;
  deduction_total: number;
  traces_tds_total: number;
  source: string;
};

type BooksNotInNsdlRow = {
  record_key: string;
  voucher_no: string;
  voucher_date: string;
  branch: string;
  ledger_name: string;
  amount: number;
  reference: string;
  challan_no: string;
  inferred_challan: string;
  status: string;
};

type NsdlNotInBooksRow = {
  challan_no: string;
  booking_date: string;
  bsr_code: string;
  deductee_count: number;
  deduction_total: number;
  traces_tds_total: number;
  source: string;
  status: string;
};

type RecoRow = {
  record_key: string;
  voucher_no: string;
  voucher_date: string;
  branch: string;
  ledger_name: string;
  narration: string;
  reference: string;
  amount: number;
  classification: string;
};

type RecoBucket = {
  count: number;
  amount: number;
  rows: RecoRow[];
};

type OpeningClosingReco = {
  ledger_entry_count: number;
  tds_payable_ledger_mappings: Array<{ ledger_name: string; branches: string[] }>;
  opening: {
    combined_opening_entries: RecoBucket;
    adjustments: RecoBucket;
    balance_carried_forward: number;
    books_opening_balance: number;
    difference_vs_books: number;
  };
  closing: {
    tds_deducted_for_period: RecoBucket;
    tds_paid: RecoBucket;
    transfers: RecoBucket;
    adjustments: RecoBucket;
    final_ledger_balance: number;
    books_closing_balance: number;
    difference_vs_books: number;
  };
  balance_validation: {
    rows: Array<{
      branch: string;
      ledger_name: string;
      opening_date: string;
      opening_balance: number;
      closing_date: string;
      closing_balance: number;
    }>;
    books_opening_balance: number;
    books_closing_balance: number;
  };
};

type ManualDraft = {
  challan_no: string;
  bsr_code: string;
  deposit_date: string;
  amount_paid: string;
  remarks: string;
};

type TracesPaidDetailRow = TracesConsoChallanRow & {
  paid_date: string;
  fy_tax_year: string;
  paid_date_obj: Date | null;
};

const emptyManualDraft: ManualDraft = {
  challan_no: "",
  bsr_code: "",
  deposit_date: "",
  amount_paid: "",
  remarks: "",
};
const TRACES_CHALLAN_PORTAL_URL = "https://traces.tdscpc.gov.in/auth/login/loginScreen";

export default function ChallanManagementPage() {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const [rows, setRows] = useState<ChallanRow[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [selectedChallan, setSelectedChallan] = useState("");
  const [mappingRows, setMappingRows] = useState<MappingRow[]>([]);
  const [selectedTx, setSelectedTx] = useState<Record<string, boolean>>({});
  const [targetChallan, setTargetChallan] = useState("");

  const [utilized, setUtilized] = useState(false);
  const [partiallyUtilized, setPartiallyUtilized] = useState(false);
  const [unutilized, setUnutilized] = useState(false);
  const [duplicate, setDuplicate] = useState(false);
  const [tracesCreated, setTracesCreated] = useState(false);
  const [manualCreated, setManualCreated] = useState(false);

  const [tracesConsoRows, setTracesConsoRows] = useState<TracesConsoChallanRow[]>([]);
  const [booksNotInNsdlRows, setBooksNotInNsdlRows] = useState<BooksNotInNsdlRow[]>([]);
  const [nsdlNotInBooksRows, setNsdlNotInBooksRows] = useState<NsdlNotInBooksRow[]>([]);
  const [tdsPayableMappingCount, setTdsPayableMappingCount] = useState(0);
  const [openingClosingReco, setOpeningClosingReco] = useState<OpeningClosingReco | null>(null);

  const [manualChallan, setManualChallan] = useState<ManualDraft>(emptyManualDraft);
  const [rowManualDrafts, setRowManualDrafts] = useState<Record<string, ManualDraft>>({});
  const [actionBusyByRow, setActionBusyByRow] = useState<Record<string, boolean>>({});
  const [selectedFyTaxYear, setSelectedFyTaxYear] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const res = await tdsApi.challanManagement({
        utilized: utilized || undefined,
        partially_utilized: partiallyUtilized || undefined,
        unutilized: unutilized || undefined,
        duplicate: duplicate || undefined,
        traces_created: tracesCreated || undefined,
        manual_created: manualCreated || undefined,
      });
      const nextRows = Array.isArray(res.rows) ? res.rows : [];
      const nextTracesConso = Array.isArray(res.traces_conso_challans) ? res.traces_conso_challans : [];
      const nextBooksNotInNsdl = Array.isArray(res.books_not_in_nsdl) ? res.books_not_in_nsdl : [];
      const nextNsdlNotInBooks = Array.isArray(res.nsdl_not_in_books) ? res.nsdl_not_in_books : [];

      setRows(nextRows);
      setSummary(res.summary || null);
      setTracesConsoRows(nextTracesConso);
      setBooksNotInNsdlRows(nextBooksNotInNsdl);
      setNsdlNotInBooksRows(nextNsdlNotInBooks);
      setTdsPayableMappingCount(Number(res.tds_payable_mapping_count || 0));
      setOpeningClosingReco((res.opening_closing_reconciliation || null) as OpeningClosingReco | null);

      setRowManualDrafts((prev) => {
        const next: Record<string, ManualDraft> = { ...prev };
        nextBooksNotInNsdl.forEach((row: BooksNotInNsdlRow) => {
          if (!next[row.record_key]) {
            next[row.record_key] = {
              challan_no: String(row.inferred_challan || row.challan_no || "").trim(),
              bsr_code: "",
              deposit_date: String(row.voucher_date || "").trim(),
              amount_paid: String(Number(row.amount || 0) || ""),
              remarks: "",
            };
          }
        });
        Object.keys(next).forEach((key) => {
          if (!nextBooksNotInNsdl.find((row: BooksNotInNsdlRow) => row.record_key === key)) {
            delete next[key];
          }
        });
        return next;
      });

      if (!selectedChallan && nextRows.length) {
        setSelectedChallan(nextRows[0].challan);
      }
      if (selectedChallan && !nextRows.find((x: ChallanRow) => x.challan === selectedChallan)) {
        setSelectedChallan(nextRows.length ? nextRows[0].challan : "");
      }
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to load challans");
    } finally {
      setLoading(false);
    }
  }

  async function loadMappings(challanKey: string) {
    if (!challanKey) return;
    try {
      const res = await tdsApi.challanMappings(challanKey);
      setMappingRows(Array.isArray(res.rows) ? res.rows : []);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to load deduction mappings");
      setMappingRows([]);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedChallan) {
      loadMappings(selectedChallan);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChallan]);

  const duplicateCandidates = useMemo(() => rows.filter((x) => x.is_duplicate && x.challan !== selectedChallan), [rows, selectedChallan]);

  function pickedTransactions() {
    return Object.entries(selectedTx)
      .filter(([, value]) => value)
      .map(([key]) => key);
  }

  async function runAutoTag() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.challanAutoTag();
      setMessage(`${res.detail}. Tagged ${res.tagged || 0} deduction(s).`);
      await load();
      if (selectedChallan) {
        await loadMappings(selectedChallan);
      }
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Auto tagging failed");
    } finally {
      setBusy(false);
    }
  }

  async function mapManual() {
    const txKeys = pickedTransactions();
    if (!selectedChallan) {
      setError("Select a challan for mapping");
      return;
    }
    if (!txKeys.length) {
      setError("Select at least one deduction record");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.challanMap(selectedChallan, txKeys, true);
      setMessage(`${res.detail}. Updated ${res.updated || 0} mapping(s).`);
      setSelectedTx({});
      await load();
      await loadMappings(selectedChallan);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Manual mapping failed");
    } finally {
      setBusy(false);
    }
  }

  async function remapSelected() {
    const txKeys = pickedTransactions();
    if (!targetChallan.trim()) {
      setError("Select target challan for remap");
      return;
    }
    if (!txKeys.length) {
      setError("Select at least one deduction record for remap");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.challanMap(targetChallan.trim(), txKeys, true);
      setMessage(`${res.detail}. Remapped ${res.updated || 0} deduction(s).`);
      setSelectedTx({});
      setTargetChallan("");
      await load();
      await loadMappings(selectedChallan);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Remap failed");
    } finally {
      setBusy(false);
    }
  }

  async function mergeIntoCurrent(duplicateChallan: string) {
    if (!selectedChallan) {
      setError("Select primary challan first");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.challanMerge(selectedChallan, duplicateChallan);
      setMessage(`${res.detail}. Moved mappings: ${res.moved_mappings || 0}`);
      await load();
      await loadMappings(selectedChallan);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Merge failed");
    } finally {
      setBusy(false);
    }
  }

  async function addManualChallan() {
    const challanNo = manualChallan.challan_no.trim();
    if (!challanNo) {
      setError("Enter challan number for manual upload");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.challanManualUpload({
        challan_no: challanNo,
        bsr_code: manualChallan.bsr_code.trim(),
        deposit_date: manualChallan.deposit_date.trim(),
        amount_paid: Number(manualChallan.amount_paid || 0),
        remarks: manualChallan.remarks.trim(),
      });
      setMessage(res?.detail || "Manual challan saved");
      setManualChallan(emptyManualDraft);
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Manual challan upload failed");
    } finally {
      setBusy(false);
    }
  }

  function updateRowDraft(recordKey: string, patch: Partial<ManualDraft>) {
    setRowManualDrafts((prev) => ({
      ...prev,
      [recordKey]: {
        ...(prev[recordKey] || emptyManualDraft),
        ...patch,
      },
    }));
  }

  async function saveBooksRowAsManualChallan(row: BooksNotInNsdlRow) {
    const draft = rowManualDrafts[row.record_key] || emptyManualDraft;
    const challanNo = String(draft.challan_no || "").trim();
    if (!challanNo) {
      setError("Enter challan number before saving manual challan");
      return;
    }
    setActionBusyByRow((prev) => ({ ...prev, [row.record_key]: true }));
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.challanBooksPaymentAction(row.record_key, {
        action: "manual_challan",
        challan_no: challanNo,
        bsr_code: String(draft.bsr_code || "").trim(),
        deposit_date: String(draft.deposit_date || "").trim(),
        amount_paid: Number(draft.amount_paid || row.amount || 0),
        remarks: String(draft.remarks || "").trim(),
      });
      setMessage(res?.detail || "Manual challan action applied");
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Unable to save manual challan for books payment");
    } finally {
      setActionBusyByRow((prev) => ({ ...prev, [row.record_key]: false }));
    }
  }

  async function markBooksRowMisclassified(row: BooksNotInNsdlRow) {
    const draft = rowManualDrafts[row.record_key] || emptyManualDraft;
    setActionBusyByRow((prev) => ({ ...prev, [row.record_key]: true }));
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.challanBooksPaymentAction(row.record_key, {
        action: "mark_misclassified",
        remarks: String(draft.remarks || "").trim(),
      });
      setMessage(res?.detail || "Row marked as misclassified");
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Unable to mark row as misclassified");
    } finally {
      setActionBusyByRow((prev) => ({ ...prev, [row.record_key]: false }));
    }
  }

  function openChallanPortal() {
    setError("");
    const popup = window.open(TRACES_CHALLAN_PORTAL_URL, "_blank", "noopener,noreferrer");
    if (!popup) {
      setError("Popup blocked. Please allow popups to open TRACES portal.");
      return;
    }
    setMessage("TRACES portal opened. Download challan files from the portal, then upload them from Data Ingestion -> TRACES.");
  }

  const openingRows = openingClosingReco?.opening?.combined_opening_entries?.rows || [];
  const openingAdjustmentRows = openingClosingReco?.opening?.adjustments?.rows || [];
  const deductionRows = openingClosingReco?.closing?.tds_deducted_for_period?.rows || [];
  const paymentRows = openingClosingReco?.closing?.tds_paid?.rows || [];
  const transferRows = openingClosingReco?.closing?.transfers?.rows || [];
  const adjustmentRows = openingClosingReco?.closing?.adjustments?.rows || [];
  const balanceRows = openingClosingReco?.balance_validation?.rows || [];
  const tracesPaidDetailRows = useMemo<TracesPaidDetailRow[]>(
    () =>
      tracesConsoRows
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
    [tracesConsoRows],
  );
  const fyTaxYearOptions = useMemo(
    () =>
      Array.from(new Set(tracesPaidDetailRows.map((row) => row.fy_tax_year).filter((x) => !!x))).sort((a, b) =>
        b.localeCompare(a, undefined, { numeric: true }),
      ),
    [tracesPaidDetailRows],
  );
  const selectedFyRange = useMemo(() => fyTaxYearRange(selectedFyTaxYear), [selectedFyTaxYear]);
  const filteredTracesPaidRows = useMemo(() => {
    if (!selectedFyTaxYear) return tracesPaidDetailRows;
    if (!selectedFyRange) return tracesPaidDetailRows;
    return tracesPaidDetailRows.filter((row) => {
      if (!row.paid_date_obj) return false;
      const time = row.paid_date_obj.getTime();
      return time >= selectedFyRange.start.getTime() && time <= selectedFyRange.end.getTime();
    });
  }, [selectedFyTaxYear, selectedFyRange, tracesPaidDetailRows]);
  const filteredTracesPaidSummary = useMemo(
    () => ({
      challan_count: filteredTracesPaidRows.length,
      deduction_total: filteredTracesPaidRows.reduce((sum, row) => sum + Number(row.deduction_total || 0), 0),
      tax_deposited_total: filteredTracesPaidRows.reduce((sum, row) => sum + Number(row.traces_tds_total || 0), 0),
    }),
    [filteredTracesPaidRows],
  );

  useEffect(() => {
    if (selectedFyTaxYear && !fyTaxYearOptions.includes(selectedFyTaxYear)) {
      setSelectedFyTaxYear("");
    }
  }, [selectedFyTaxYear, fyTaxYearOptions]);

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard
        title="Challan Management"
        subtitle="Master, mapping, and balance tracking for TDS challans"
        actions={<StatusPill label={loading || busy ? "Processing" : "Ready"} tone={loading || busy ? "amber" : "emerald"} />}
      >
        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        {message ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{typeof message === "string" ? message : JSON.stringify(message)}</div> : null}

        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-xl border border-cyan-200 bg-cyan-50 p-3"><p className="text-xs text-cyan-700">Total Challan Amount</p><p className="text-lg font-semibold text-cyan-900">{formatInr(summary?.total_challan_amount || 0)}</p></div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3"><p className="text-xs text-emerald-700">Utilized Amount</p><p className="text-lg font-semibold text-emerald-900">{formatInr(summary?.utilized_amount || 0)}</p></div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3"><p className="text-xs text-amber-700">Balance Amount</p><p className="text-lg font-semibold text-amber-900">{formatInr(summary?.balance_amount || 0)}</p></div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-700">Unutilized Challans</p><p className="text-lg font-semibold text-slate-900">{summary?.unutilized_challans || 0}</p></div>
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3"><p className="text-xs text-rose-700">Duplicate Challans</p><p className="text-lg font-semibold text-rose-900">{summary?.duplicate_challans || 0}</p></div>
        </div>

        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"><input type="checkbox" checked={utilized} onChange={(e) => setUtilized(e.target.checked)} />Utilized</label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"><input type="checkbox" checked={partiallyUtilized} onChange={(e) => setPartiallyUtilized(e.target.checked)} />Partially utilized</label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"><input type="checkbox" checked={unutilized} onChange={(e) => setUnutilized(e.target.checked)} />Unutilized</label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"><input type="checkbox" checked={duplicate} onChange={(e) => setDuplicate(e.target.checked)} />Duplicate</label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"><input type="checkbox" checked={tracesCreated} onChange={(e) => setTracesCreated(e.target.checked)} />TRACES Conso created</label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"><input type="checkbox" checked={manualCreated} onChange={(e) => setManualCreated(e.target.checked)} />Manually created</label>
        </div>

        <div className="mb-3 flex flex-wrap gap-2">
          <button onClick={load} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs hover:bg-slate-50">Apply Filters</button>
          <button disabled={busy} onClick={runAutoTag} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white hover:bg-slate-800 disabled:opacity-60">Auto Tag Deductions</button>
        </div>

        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
          <p className="text-xs font-semibold text-emerald-900">Manual Challan Upload (for challans not reflected in Conso yet)</p>
          <div className="mt-2 grid gap-2 md:grid-cols-5">
            <input value={manualChallan.challan_no} onChange={(e) => setManualChallan((s) => ({ ...s, challan_no: e.target.value }))} placeholder="Challan number" className="rounded-lg border border-emerald-300 bg-white px-2 py-1 text-xs" />
            <input value={manualChallan.bsr_code} onChange={(e) => setManualChallan((s) => ({ ...s, bsr_code: e.target.value }))} placeholder="BSR code" className="rounded-lg border border-emerald-300 bg-white px-2 py-1 text-xs" />
            <input type="date" value={manualChallan.deposit_date} onChange={(e) => setManualChallan((s) => ({ ...s, deposit_date: e.target.value }))} className="rounded-lg border border-emerald-300 bg-white px-2 py-1 text-xs" />
            <input type="number" step="0.01" value={manualChallan.amount_paid} onChange={(e) => setManualChallan((s) => ({ ...s, amount_paid: e.target.value }))} placeholder="Amount paid" className="rounded-lg border border-emerald-300 bg-white px-2 py-1 text-xs" />
            <input value={manualChallan.remarks} onChange={(e) => setManualChallan((s) => ({ ...s, remarks: e.target.value }))} placeholder="Remarks" className="rounded-lg border border-emerald-300 bg-white px-2 py-1 text-xs" />
          </div>
          <div className="mt-2">
            <button disabled={busy} onClick={addManualChallan} className="rounded-lg border border-emerald-600 bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60">Save Manual Challan</button>
          </div>
        </div>

        {!rows.length ? <EmptyState text={loading ? "Loading challans..." : "No challans available for selected filters."} /> : (
          <div className="overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-left text-slate-500">
                  <th className="px-2 py-2">Pick</th><th className="px-2 py-2">Challan Number</th><th className="px-2 py-2">BSR</th><th className="px-2 py-2">Deposit Date</th>
                  <th className="px-2 py-2">Amount Paid</th><th className="px-2 py-2">Utilized</th><th className="px-2 py-2">Balance</th><th className="px-2 py-2">Source</th><th className="px-2 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.challan} className={`border-t border-slate-100 transition-all duration-200 hover:bg-slate-50 ${row.excess_utilization ? "bg-rose-50" : row.zero_utilization ? "bg-amber-50" : ""}`}>
                    <td className="px-2 py-2"><input type="radio" checked={selectedChallan === row.challan} onChange={() => setSelectedChallan(row.challan)} /></td>
                    <td className="px-2 py-2 font-medium">{row.challan_number}</td>
                    <td className="px-2 py-2">{row.bsr_code || "-"}</td>
                    <td className="px-2 py-2">{row.deposit_date || "-"}</td>
                    <td className="px-2 py-2">{formatInr(row.amount_paid)}</td>
                    <td className="px-2 py-2">{formatInr(row.amount_utilized)}</td>
                    <td className="px-2 py-2">{formatInr(row.balance_amount)}</td>
                    <td className="px-2 py-2">{row.source}</td>
                    <td className="px-2 py-2"><StatusPill label={String(row.status || "pending").replace(/_/g, " ")} tone={row.is_duplicate || row.excess_utilization ? "rose" : row.zero_utilization ? "amber" : "emerald"} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PageCard>

      <PageCard title="IT Portal Challan Card" subtitle="Portal view for quick TRACES access and latest challan paid preview">
        <div className="grid gap-3 lg:grid-cols-3">
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 lg:col-span-1">
            <p className="text-xs font-semibold text-indigo-900">Portal Actions</p>
            <p className="mt-1 text-xs text-indigo-800">
              Use TRACES login, download Conso/challan files, then import the files in TDS Data Ingestion.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                onClick={openChallanPortal}
                className="rounded-lg border border-indigo-500 bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Open TRACES Portal
              </button>
              <a
                href="/module/compliance/tds/ingestion"
                className="rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                Open Data Ingestion
              </a>
              <a
                href="/module/compliance/tds/challan/it-portal"
                className="rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                Open Separate View
              </a>
            </div>
            <div className="mt-3 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-[11px] text-indigo-900">
              Portal view flow: Login -&gt; Downloads -&gt; Challan/Conso file -&gt; Import in EDOX.
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3 lg:col-span-2">
            <p className="mb-2 text-xs font-semibold text-slate-700">Portal View - Latest Challan Paid Details</p>
            {!filteredTracesPaidRows.length ? (
              <EmptyState text="No challan paid rows available yet. Download from portal and ingest TRACES data to populate this view." />
            ) : (
              <div className="overflow-auto rounded-xl border border-slate-200">
                <table className="min-w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-left text-slate-500">
                      <th className="px-2 py-2">Challan</th>
                      <th className="px-2 py-2">Challan Paid Date</th>
                      <th className="px-2 py-2">FY / Tax Year</th>
                      <th className="px-2 py-2">BSR</th>
                      <th className="px-2 py-2">Tax Deposited</th>
                      <th className="px-2 py-2">Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTracesPaidRows.slice(0, 8).map((row) => (
                      <tr key={`portal-preview-${row.challan_no}-${row.booking_date}`} className="border-t border-slate-100">
                        <td className="px-2 py-2 font-medium">{row.challan_no || "-"}</td>
                        <td className="px-2 py-2">{row.paid_date || "-"}</td>
                        <td className="px-2 py-2">{row.fy_tax_year || "-"}</td>
                        <td className="px-2 py-2">{row.bsr_code || "-"}</td>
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

      <PageCard title="Deduction Mapping View" subtitle="View, tag, map, and remap deductions against selected challan">
        {!selectedChallan ? <EmptyState text="Select a challan from the table to view mapping details." /> : (
          <>
            {!!duplicateCandidates.length && (
              <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                Duplicate warning: {duplicateCandidates.length} potential duplicate challan(s) found.
                <div className="mt-2 flex flex-wrap gap-2">
                  {duplicateCandidates.map((x) => (
                    <button key={x.challan} onClick={() => mergeIntoCurrent(x.challan)} className="rounded-lg border border-rose-300 bg-white px-2 py-1 text-xs text-rose-700 hover:bg-rose-100">
                      Merge {x.challan} into {selectedChallan}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mb-3 flex flex-wrap gap-2">
              <button disabled={busy} onClick={mapManual} className="rounded-lg bg-cyan-700 px-3 py-2 text-xs text-white hover:bg-cyan-600 disabled:opacity-60">Manual Map Selected</button>
              <select value={targetChallan} onChange={(e) => setTargetChallan(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
                <option value="">Select challan for remap</option>
                {rows.map((x) => <option key={x.challan} value={x.challan}>{x.challan}</option>)}
              </select>
              <button disabled={busy} onClick={remapSelected} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs hover:bg-slate-50 disabled:opacity-60">Remap Selected</button>
            </div>

            <div className="overflow-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-left text-slate-500">
                    <th className="px-2 py-2">Select</th><th className="px-2 py-2">Transaction</th><th className="px-2 py-2">Amount</th><th className="px-2 py-2">Vendor</th><th className="px-2 py-2">Section</th><th className="px-2 py-2">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {mappingRows.map((row) => (
                    <tr key={row.transaction_key} className="border-t border-slate-100">
                      <td className="px-2 py-2"><input type="checkbox" checked={!!selectedTx[row.transaction_key]} onChange={(e) => setSelectedTx((prev) => ({ ...prev, [row.transaction_key]: e.target.checked }))} /></td>
                      <td className="px-2 py-2">{row.transaction_key}</td><td className="px-2 py-2">{formatInr(row.amount)}</td><td className="px-2 py-2">{row.vendor || "-"}</td><td className="px-2 py-2">{row.section || "-"}</td><td className="px-2 py-2">{row.source || "-"}</td>
                    </tr>
                  ))}
                  {!mappingRows.length ? <tr><td colSpan={6} className="px-2 py-5 text-center text-slate-500">No deduction mappings found for this challan.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </>
        )}
      </PageCard>

      <PageCard title="Challan As Per TRACES" subtitle="Derived from Data Ingestion -> TRACES upload records">
        <div className="mb-3 flex flex-wrap gap-2 text-xs">
          <StatusPill tone="slate" label={`Conso challans: ${tracesConsoRows.length}`} />
          <StatusPill tone="slate" label={`Filtered challans: ${filteredTracesPaidSummary.challan_count}`} />
          <StatusPill tone="slate" label={`Deduction amount: ${formatInr(filteredTracesPaidSummary.deduction_total)}`} />
          <StatusPill tone="slate" label={`Tax deposited: ${formatInr(filteredTracesPaidSummary.tax_deposited_total)}`} />
          <StatusPill tone="slate" label={`Books payments not in NSDL: ${booksNotInNsdlRows.length}`} />
          <StatusPill tone="slate" label={`NSDL challans not in books: ${nsdlNotInBooksRows.length}`} />
          <StatusPill tone="slate" label={`TDS payable mappings: ${tdsPayableMappingCount}`} />
        </div>
        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs text-slate-600">
            FY / Tax Year
            <select
              value={selectedFyTaxYear}
              onChange={(e) => setSelectedFyTaxYear(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700"
            >
              <option value="">FY / Tax Year (All)</option>
              {fyTaxYearOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 sm:col-span-1 lg:col-span-3">
            {selectedFyRange
              ? `Financial year window: ${formatYmdDate(selectedFyRange.start)} to ${formatYmdDate(selectedFyRange.end)}. Only challan paid dates in this range are shown.`
              : "Select an FY / Tax Year to filter challans where challan paid date falls between 1 April and 31 March."}
          </div>
        </div>

        <p className="mb-2 text-xs font-semibold text-slate-700">Challan Paid Details</p>
        {!tracesConsoRows.length ? (
          <EmptyState text="No TRACES Conso challans found from ingestion yet." />
        ) : !filteredTracesPaidRows.length ? (
          <EmptyState
            text={
              selectedFyTaxYear
                ? `No challan paid details found for FY / Tax Year ${selectedFyTaxYear}.`
                : "No challan paid details found."
            }
          />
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
                {filteredTracesPaidRows.map((row) => (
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
      </PageCard>

      <PageCard title="Books vs NSDL Comparison" subtitle="Detect challan/payment gaps and resolve with manual challan or misclassification action">
        <p className="mb-2 text-xs font-semibold text-slate-700">Available in Books but not in NSDL</p>
        {!booksNotInNsdlRows.length ? (
          <EmptyState text="No pending books payments outside NSDL challans." />
        ) : (
          <div className="overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-[1900px] text-xs">
              <thead>
                <tr className="bg-slate-50 text-left text-slate-500">
                  <th className="px-2 py-2">Voucher</th>
                  <th className="px-2 py-2">Date</th>
                  <th className="px-2 py-2">Branch</th>
                  <th className="px-2 py-2">Ledger</th>
                  <th className="px-2 py-2">Amount</th>
                  <th className="px-2 py-2">Reference</th>
                  <th className="px-2 py-2">Inferred Challan</th>
                  <th className="px-2 py-2">Manual Challan No</th>
                  <th className="px-2 py-2">BSR</th>
                  <th className="px-2 py-2">Deposit Date</th>
                  <th className="px-2 py-2">Amount Paid</th>
                  <th className="px-2 py-2">Remarks</th>
                  <th className="px-2 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {booksNotInNsdlRows.map((row) => {
                  const draft = rowManualDrafts[row.record_key] || emptyManualDraft;
                  const rowBusy = !!actionBusyByRow[row.record_key];
                  return (
                    <tr key={row.record_key} className="border-t border-slate-100">
                      <td className="px-2 py-2 font-medium">{row.voucher_no || "-"}</td>
                      <td className="px-2 py-2">{row.voucher_date || "-"}</td>
                      <td className="px-2 py-2">{row.branch || "-"}</td>
                      <td className="px-2 py-2">{row.ledger_name || "-"}</td>
                      <td className="px-2 py-2">{formatInr(row.amount || 0)}</td>
                      <td className="px-2 py-2">{row.reference || "-"}</td>
                      <td className="px-2 py-2">{row.inferred_challan || row.challan_no || "-"}</td>
                      <td className="px-2 py-2">
                        <input
                          value={draft.challan_no}
                          onChange={(e) => updateRowDraft(row.record_key, { challan_no: e.target.value })}
                          className="w-[140px] rounded border border-slate-300 px-2 py-1"
                          placeholder="Challan no"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={draft.bsr_code}
                          onChange={(e) => updateRowDraft(row.record_key, { bsr_code: e.target.value })}
                          className="w-[100px] rounded border border-slate-300 px-2 py-1"
                          placeholder="BSR"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="date"
                          value={draft.deposit_date}
                          onChange={(e) => updateRowDraft(row.record_key, { deposit_date: e.target.value })}
                          className="w-[140px] rounded border border-slate-300 px-2 py-1"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="number"
                          step="0.01"
                          value={draft.amount_paid}
                          onChange={(e) => updateRowDraft(row.record_key, { amount_paid: e.target.value })}
                          className="w-[120px] rounded border border-slate-300 px-2 py-1"
                          placeholder="Amount"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={draft.remarks}
                          onChange={(e) => updateRowDraft(row.record_key, { remarks: e.target.value })}
                          className="w-[180px] rounded border border-slate-300 px-2 py-1"
                          placeholder="Remarks"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex flex-col gap-1">
                          <button
                            disabled={rowBusy}
                            onClick={() => saveBooksRowAsManualChallan(row)}
                            className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 disabled:opacity-60"
                          >
                            Save Manual Challan
                          </button>
                          <button
                            disabled={rowBusy}
                            onClick={() => markBooksRowMisclassified(row)}
                            className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700 disabled:opacity-60"
                          >
                            Mark Misclassified
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <p className="mb-2 mt-4 text-xs font-semibold text-slate-700">Available in NSDL but not in Books</p>
        {!nsdlNotInBooksRows.length ? (
          <EmptyState text="No NSDL challans pending in books." />
        ) : (
          <div className="overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-left text-slate-500">
                  <th className="px-2 py-2">Challan</th>
                  <th className="px-2 py-2">Booking Date</th>
                  <th className="px-2 py-2">BSR</th>
                  <th className="px-2 py-2">Deductees</th>
                  <th className="px-2 py-2">Deduction Amount</th>
                  <th className="px-2 py-2">TRACES TDS</th>
                  <th className="px-2 py-2">Source</th>
                  <th className="px-2 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {nsdlNotInBooksRows.map((row) => (
                  <tr key={`${row.challan_no}-${row.booking_date}`} className="border-t border-slate-100">
                    <td className="px-2 py-2 font-medium">{row.challan_no || "-"}</td>
                    <td className="px-2 py-2">{row.booking_date || "-"}</td>
                    <td className="px-2 py-2">{row.bsr_code || "-"}</td>
                    <td className="px-2 py-2">{row.deductee_count || 0}</td>
                    <td className="px-2 py-2">{formatInr(row.deduction_total || 0)}</td>
                    <td className="px-2 py-2">{formatInr(row.traces_tds_total || 0)}</td>
                    <td className="px-2 py-2">{row.source || "-"}</td>
                    <td className="px-2 py-2"><StatusPill label={row.status?.replace(/_/g, " ") || "pending"} tone="amber" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PageCard>

      <PageCard title="Opening & Closing Balance Reconciliation" subtitle="TDS Payable ledger reconciliation using ledger upload and mapping list">
        <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          Opening balance reconciliation logic can be reconfirmed with Sai Sir and Abhishek; current view shows transparent breakup for review.
        </div>

        {!openingClosingReco ? (
          <EmptyState text="No opening/closing reconciliation data available yet." />
        ) : (
          <>
            <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <Metric label="Opening entries" value={openingClosingReco.opening.combined_opening_entries.amount} />
              <Metric label="Opening adjustments" value={openingClosingReco.opening.adjustments.amount} />
              <Metric label="Balance carried forward" value={openingClosingReco.opening.balance_carried_forward} />
              <Metric label="Books opening balance" value={openingClosingReco.opening.books_opening_balance} tone="slate" />
              <Metric label="Opening difference" value={openingClosingReco.opening.difference_vs_books} tone={Math.abs(openingClosingReco.opening.difference_vs_books) > 1 ? "rose" : "emerald"} />
              <Metric label="TDS deducted" value={openingClosingReco.closing.tds_deducted_for_period.amount} />
              <Metric label="TDS paid" value={openingClosingReco.closing.tds_paid.amount} />
              <Metric label="Transfers" value={openingClosingReco.closing.transfers.amount} />
              <Metric label="Adjustments" value={openingClosingReco.closing.adjustments.amount} />
              <Metric label="Final ledger balance" value={openingClosingReco.closing.final_ledger_balance} />
              <Metric label="Books closing balance" value={openingClosingReco.closing.books_closing_balance} tone="slate" />
              <Metric label="Closing difference" value={openingClosingReco.closing.difference_vs_books} tone={Math.abs(openingClosingReco.closing.difference_vs_books) > 1 ? "rose" : "emerald"} />
            </div>

            <div className="mb-3 flex flex-wrap gap-2 text-xs">
              <StatusPill tone="slate" label={`Mapped ledger rows considered: ${openingClosingReco.ledger_entry_count || 0}`} />
              <StatusPill tone="slate" label={`TDS payable mapped ledgers: ${openingClosingReco.tds_payable_ledger_mappings?.length || 0}`} />
            </div>

            <RecoTable title="Combined Opening Entries" rows={openingRows} />
            <RecoTable title="Opening Adjustments" rows={openingAdjustmentRows} />
            <RecoTable title="TDS Deducted for Period" rows={deductionRows} />
            <RecoTable title="TDS Paid" rows={paymentRows} />
            <RecoTable title="Transfers" rows={transferRows} />
            <RecoTable title="Adjustments" rows={adjustmentRows} />

            <div className="mt-4">
              <p className="mb-2 text-xs font-semibold text-slate-700">Ledger Upload Balance Reconfirmation</p>
              {!balanceRows.length ? (
                <EmptyState text="No balance rows available from mapped ledger entries." />
              ) : (
                <div className="overflow-auto rounded-xl border border-slate-200">
                  <table className="min-w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-slate-500">
                        <th className="px-2 py-2">Branch</th>
                        <th className="px-2 py-2">Ledger</th>
                        <th className="px-2 py-2">Opening Date</th>
                        <th className="px-2 py-2">Opening Balance</th>
                        <th className="px-2 py-2">Closing Date</th>
                        <th className="px-2 py-2">Closing Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {balanceRows.map((row, idx) => (
                        <tr key={`${row.ledger_name}-${idx}`} className="border-t border-slate-100">
                          <td className="px-2 py-2">{row.branch || "-"}</td>
                          <td className="px-2 py-2">{row.ledger_name || "-"}</td>
                          <td className="px-2 py-2">{row.opening_date || "-"}</td>
                          <td className="px-2 py-2">{formatInr(row.opening_balance || 0)}</td>
                          <td className="px-2 py-2">{row.closing_date || "-"}</td>
                          <td className="px-2 py-2">{formatInr(row.closing_balance || 0)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </PageCard>
    </div>
  );
}

function RecoTable({ title, rows }: { title: string; rows: RecoRow[] }) {
  return (
    <div className="mt-4">
      <p className="mb-2 text-xs font-semibold text-slate-700">{title}</p>
      {!rows.length ? (
        <EmptyState text="No rows available." />
      ) : (
        <div className="overflow-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-xs">
            <thead>
              <tr className="bg-slate-50 text-left text-slate-500">
                <th className="px-2 py-2">Voucher</th>
                <th className="px-2 py-2">Date</th>
                <th className="px-2 py-2">Branch</th>
                <th className="px-2 py-2">Ledger</th>
                <th className="px-2 py-2">Reference</th>
                <th className="px-2 py-2">Classification</th>
                <th className="px-2 py-2">Amount</th>
                <th className="px-2 py-2">Narration</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.record_key} className="border-t border-slate-100">
                  <td className="px-2 py-2 font-medium">{row.voucher_no || "-"}</td>
                  <td className="px-2 py-2">{row.voucher_date || "-"}</td>
                  <td className="px-2 py-2">{row.branch || "-"}</td>
                  <td className="px-2 py-2">{row.ledger_name || "-"}</td>
                  <td className="px-2 py-2">{row.reference || "-"}</td>
                  <td className="px-2 py-2">{row.classification || "-"}</td>
                  <td className="px-2 py-2">{formatInr(row.amount || 0)}</td>
                  <td className="px-2 py-2 max-w-[320px] truncate">{row.narration || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Metric({
  label,
  value,
  tone = "emerald",
}: {
  label: string;
  value: number;
  tone?: "emerald" | "rose" | "slate";
}) {
  const style =
    tone === "rose"
      ? "border-rose-200 bg-rose-50 text-rose-900"
      : tone === "slate"
        ? "border-slate-200 bg-slate-50 text-slate-900"
        : "border-emerald-200 bg-emerald-50 text-emerald-900";
  return (
    <div className={`rounded-xl border p-3 ${style}`}>
      <p className="text-[11px] uppercase tracking-wide opacity-80">{label}</p>
      <p className="mt-1 text-base font-semibold">{formatInr(value || 0)}</p>
    </div>
  );
}

function parseFlexibleDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return toDateOnly(value);
  const raw = String(value || "").trim();
  if (!raw) return null;
  const cleaned = raw.replace("T", " ").replace("Z", "");

  const ymd = cleaned.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) {
    return toSafeDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
  }
  const dmy = cleaned.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    return toSafeDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
  }
  const compact = cleaned.match(/^(\d{2})(\d{2})(\d{4})$/);
  if (compact) {
    return toSafeDate(Number(compact[3]), Number(compact[2]), Number(compact[1]));
  }
  const mon = cleaned.match(/^(\d{1,2})[-/ ]([A-Za-z]{3})[-/ ](\d{2,4})$/);
  if (mon) {
    const monthMap: Record<string, number> = {
      jan: 1,
      feb: 2,
      mar: 3,
      apr: 4,
      may: 5,
      jun: 6,
      jul: 7,
      aug: 8,
      sep: 9,
      oct: 10,
      nov: 11,
      dec: 12,
    };
    const month = monthMap[String(mon[2] || "").toLowerCase()];
    const yearPart = Number(mon[3]);
    const year = mon[3].length === 2 ? (yearPart >= 70 ? 1900 + yearPart : 2000 + yearPart) : yearPart;
    if (month) return toSafeDate(year, month, Number(mon[1]));
  }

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

function toDateOnly(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function fyTaxYearFromDate(d: Date): string {
  const startYear = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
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
