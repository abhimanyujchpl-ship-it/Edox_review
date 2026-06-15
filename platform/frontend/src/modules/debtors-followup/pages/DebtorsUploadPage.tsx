import { useEffect, useRef, useState } from "react";
import { CheckCircle2, FileSpreadsheet, RefreshCw, UploadCloud, XCircle } from "lucide-react";

import EdoxConfirmDialog from "../../../components/EdoxConfirmDialog";
import { debtorsFollowupApi } from "../api";

type UploadBatch = {
  id: number;
  upload_date: string;
  file_name: string;
  upload_type: string;
  status: string;
  total_records: number;
  new_entries_count: number;
  closed_entries_count: number;
  value_changed_count: number;
  preview_payload?: {
    rows?: Array<Record<string, any>>;
    closed_rows?: Array<Record<string, any>>;
    errors?: Array<{ row_number?: number; message?: string }>;
  };
};

function uploadStatusKey(value?: string | null) {
  return String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function isUploadPendingReview(value?: string | null) {
  return ["pending", "pending_review", "pending_approval", "awaiting_approval"].includes(uploadStatusKey(value));
}

export default function DebtorsUploadPage() {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<Record<string, any> | null>(null);
  const [rows, setRows] = useState<UploadBatch[]>([]);
  const [selectedBatch, setSelectedBatch] = useState<UploadBatch | null>(null);
  const [confirmAction, setConfirmAction] = useState<{ type: "accept" | "reject"; batch: UploadBatch } | null>(null);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await debtorsFollowupApi.listUploads();
      const list = (response.data || []) as UploadBatch[];
      setRows(list);
      setSelectedBatch((prev) => {
        if (!prev) return list[0] || null;
        const found = list.find((item) => item.id === prev.id);
        return found || list[0] || null;
      });
    } catch (err: any) {
      setRows([]);
      setSelectedBatch(null);
      setError(err?.response?.data?.detail || "Unable to load upload batches.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const onSelectFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      const response = await debtorsFollowupApi.uploadFile(file);
      setSummary(response.data?.summary || null);
      await load();
    } catch (err: any) {
      setSummary(null);
      setError(err?.response?.data?.detail || "Upload failed.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const openBatch = async (id: number) => {
    try {
      const response = await debtorsFollowupApi.getUpload(id);
      setSelectedBatch(response.data as UploadBatch);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to fetch batch details.");
    }
  };

  const onAccept = async (id: number) => {
    try {
      await debtorsFollowupApi.acceptUpload(id);
      await load();
      await openBatch(id);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to accept batch.");
    }
  };

  const onReject = async (id: number) => {
    try {
      await debtorsFollowupApi.rejectUpload(id);
      await load();
      await openBatch(id);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to reject batch.");
    }
  };

  const runConfirmedAction = async () => {
    if (!confirmAction) return;
    if (confirmAction.type === "accept") await onAccept(confirmAction.batch.id);
    else await onReject(confirmAction.batch.id);
    setConfirmAction(null);
  };

  const previewRows = selectedBatch?.preview_payload?.rows || [];
  const closedRows = selectedBatch?.preview_payload?.closed_rows || [];
  const errorRows = selectedBatch?.preview_payload?.errors || [];

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Receivables Upload</h1>
          <p className="text-xs text-slate-500">Upload bill-wise or balance-wise receivables and review changes before accept.</p>
        </div>
        <button onClick={load} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 inline-flex items-center gap-1.5">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
      ) : null}

      <div className="bg-white border border-slate-200 rounded-2xl p-4">
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={onSelectFile} />
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="h-10 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <UploadCloud className="w-4 h-4" />
            {uploading ? "Uploading..." : "Upload Debtors File"}
          </button>
          <span className="text-[11px] text-slate-500">Supported formats: .xlsx, .xls, .csv</span>
        </div>
        {summary ? (
          <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 grid grid-cols-2 md:grid-cols-4 gap-2">
            <Summary label="Upload Type" value={summary.upload_type || "-"} />
            <Summary label="Accepted Rows" value={summary.accepted_rows ?? 0} />
            <Summary label="Errors" value={summary.error_rows ?? 0} />
            <Summary label="New Entries" value={summary.new_entries_count ?? 0} />
            <Summary label="Closed Entries" value={summary.closed_entries_count ?? 0} />
            <Summary label="Value Changed" value={summary.value_changed_count ?? 0} />
            <Summary label="Existing" value={summary.existing_count ?? 0} />
            <Summary label="Total Rows in File" value={summary.total_rows_in_file ?? 0} />
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-1 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 text-xs font-semibold text-slate-700">Upload Batches</div>
          {loading ? (
            <div className="py-6 text-center text-xs text-slate-500">Loading batches...</div>
          ) : rows.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">No batches uploaded.</div>
          ) : (
            <div className="max-h-[65vh] overflow-y-auto">
              {rows.map((row) => (
                <button
                  key={row.id}
                  onClick={() => openBatch(row.id)}
                  className={`w-full text-left px-4 py-3 border-b border-slate-50 hover:bg-slate-50/70 ${selectedBatch?.id === row.id ? "bg-slate-50" : ""}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-800 truncate">{row.file_name}</p>
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${row.status === "accepted" ? "bg-emerald-50 text-emerald-700" : row.status === "rejected" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700"}`}>
                      {row.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">{new Date(row.upload_date).toLocaleString()}</p>
                  <p className="text-[11px] text-slate-500 mt-1">{row.upload_type} | records {row.total_records}</p>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="xl:col-span-2 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-slate-500" />
              <p className="text-xs font-semibold text-slate-700">Batch Preview</p>
            </div>
            {selectedBatch && isUploadPendingReview(selectedBatch.status) ? (
              <div className="flex items-center gap-2">
                <button onClick={() => setConfirmAction({ type: "accept", batch: selectedBatch })} className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs hover:bg-emerald-700 inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Proceed / Accept
                </button>
                <button onClick={() => setConfirmAction({ type: "reject", batch: selectedBatch })} className="h-8 px-3 rounded-lg bg-rose-600 text-white text-xs hover:bg-rose-700 inline-flex items-center gap-1.5">
                  <XCircle className="w-3.5 h-3.5" />
                  Reject
                </button>
              </div>
            ) : null}
          </div>

          {!selectedBatch ? (
            <div className="py-8 text-center text-xs text-slate-400">Select a batch to view preview.</div>
          ) : (
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <Summary label="Status" value={selectedBatch.status} />
                <Summary label="Upload Type" value={selectedBatch.upload_type} />
                <Summary label="Records" value={selectedBatch.total_records} />
                <Summary label="New / Closed / Changed" value={`${selectedBatch.new_entries_count} / ${selectedBatch.closed_entries_count} / ${selectedBatch.value_changed_count}`} />
              </div>

              {!!errorRows.length ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {errorRows.slice(0, 5).map((item, index) => (
                    <p key={index}>Row {item.row_number || "-"}: {item.message || "Validation error"}</p>
                  ))}
                  {errorRows.length > 5 ? <p>+{errorRows.length - 5} more errors</p> : null}
                </div>
              ) : null}

              <PreviewTable title="Incoming Rows" rows={previewRows} />
              <PreviewTable title="Closed Rows (Missing in Current Upload)" rows={closedRows} />
            </div>
          )}
        </div>
      </div>
      <EdoxConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.type === "accept" ? "Proceed With Upload?" : "Reject Upload?"}
        message={
          confirmAction?.type === "accept"
            ? `This will accept "${confirmAction.batch.file_name}" and update debtor receivables from the previewed records.`
            : `This will reject "${confirmAction?.batch.file_name || "this upload"}" and leave debtor receivables unchanged.`
        }
        confirmLabel={confirmAction?.type === "accept" ? "Proceed" : "Reject"}
        variant={confirmAction?.type === "accept" ? "success" : "danger"}
        onConfirm={() => void runConfirmedAction()}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2">
      <p className="text-[10px] text-slate-500 uppercase tracking-wide">{label}</p>
      <p className="text-xs font-semibold text-slate-800 mt-0.5">{String(value)}</p>
    </div>
  );
}

function PreviewTable({ title, rows }: { title: string; rows: Array<Record<string, any>> }) {
  const headers = rows.length ? Object.keys(rows[0]) : [];
  const statusKey = headers.find((item) => item.toLowerCase() === "status");

  const rowClass = (row: Record<string, any>) => {
    const status = statusKey ? String(row[statusKey] || "").toLowerCase() : "";
    if (status === "new") return "bg-emerald-50/50";
    if (status === "value_changed") return "bg-amber-50/50";
    if (status === "closed") return "bg-slate-100/70";
    return "";
  };

  const cellValue = (row: Record<string, any>, header: string) => {
    if (statusKey && header === statusKey) {
      const status = String(row[header] || "").toUpperCase();
      const cls =
        status === "NEW"
          ? "bg-emerald-100 text-emerald-700"
          : status === "VALUE_CHANGED"
          ? "bg-amber-100 text-amber-700"
          : status === "CLOSED"
          ? "bg-slate-200 text-slate-700"
          : "bg-slate-100 text-slate-700";
      return <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${cls}`}>{status || "-"}</span>;
    }
    return row[header] == null ? "-" : String(row[header]);
  };

  return (
    <div className="rounded-xl border border-slate-200 overflow-hidden">
      <div className="px-3 py-2 border-b border-slate-100 text-xs font-semibold text-slate-700">{title}</div>
      {rows.length === 0 ? (
        <div className="py-4 text-center text-xs text-slate-400">No rows</div>
      ) : (
        <div className="overflow-x-auto max-h-[260px]">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500">
                {headers.map((header) => (
                  <th key={header} className="text-left px-2 py-1.5 font-semibold">{header}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index} className={`border-b border-slate-50 ${rowClass(row)}`}>
                  {headers.map((header) => (
                    <td key={`${index}-${header}`} className="px-2 py-1.5 text-slate-700">
                      {cellValue(row, header)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
