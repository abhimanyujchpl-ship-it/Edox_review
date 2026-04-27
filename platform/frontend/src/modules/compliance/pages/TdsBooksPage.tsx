import { type ReactNode, useEffect, useMemo, useState } from "react";

import { useToast } from "../../../contexts/ToastContext";
import api from "../../../lib/api";
import { financialYearOptions, fyDefaults, toErrorMessage } from "../lib/tdsHelpers";

type UploadBatch = {
  id: string;
  sourceType: string;
  filename: string;
  status: string;
  rowsTotal: number;
  rowsInserted: number;
  createdAt: string;
  errorMessage?: string | null;
};

type SourceOption = {
  key: string;
  label: string;
  endpoint: string;
};

const SOURCE_OPTIONS: SourceOption[] = [
  { key: "books", label: "Books", endpoint: "books" },
  { key: "form26as", label: "Form 26AS", endpoint: "form26as" },
  { key: "tracesConso", label: "TRACES Conso", endpoint: "tracesConso" },
  { key: "challans", label: "Challans", endpoint: "challans" },
  { key: "tdsPayable", label: "TDS Payable", endpoint: "tdsPayable" },
  { key: "applicabilityMaster", label: "Applicability Master", endpoint: "applicabilityMaster" },
  { key: "lowerDeduction", label: "Lower Deduction", endpoint: "lowerDeduction" },
];

export default function TdsBooksPage() {
  const toast = useToast();
  const defaults = useMemo(() => fyDefaults(new Date()), []);
  const fyOptions = useMemo(() => financialYearOptions(new Date(), 5), []);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [source, setSource] = useState(SOURCE_OPTIONS[0].endpoint);
  const [file, setFile] = useState<File | null>(null);
  const [batches, setBatches] = useState<UploadBatch[]>([]);
  const [health, setHealth] = useState<"unknown" | "ok" | "down">("unknown");
  const [financialYear, setFinancialYear] = useState(defaults.financialYear);
  const [quarter, setQuarter] = useState("ALL");
  const [deductionRows, setDeductionRows] = useState(0);

  async function loadBatches() {
    setLoading(true);
    setError("");
    try {
      const [batchRes, healthRes, deductionRes] = await Promise.all([
        api.get<{ batches: UploadBatch[] }>("/compliance/tds/uploads"),
        api.get("/compliance/tds/tally/health"),
        api.get<{ rowCount?: number; rows?: unknown[] }>("/compliance/tds/tds-template/deduction-details", {
          params: { financialYear, quarter },
        }),
      ]);
      setBatches(batchRes.data?.batches || []);
      setHealth(healthRes.data?.ok ? "ok" : "down");
      setDeductionRows(typeof deductionRes.data?.rowCount === "number" ? deductionRes.data.rowCount : (deductionRes.data?.rows || []).length);
    } catch (err: unknown) {
      setBatches([]);
      setHealth("down");
      setDeductionRows(0);
      setError(toErrorMessage(err, "Failed to load books data."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadBatches();
  }, [financialYear, quarter]);

  async function uploadFile() {
    if (!file || uploading) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      await api.post(`/compliance/tds/uploads/${source}`, form, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      toast.success("Upload completed.");
      setFile(null);
      await loadBatches();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err, "Upload failed."));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">Books Data</h1>
        <p className="text-sm text-slate-600 mt-1">Upload source files and monitor TDS-side ingestion batches.</p>
      </div>

      {error && <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{error}</div>}

      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="grid md:grid-cols-5 gap-3">
          <Field label="Source Type">
            <select value={source} onChange={(e) => setSource(e.target.value)} className="h-9 w-full px-3 rounded-lg border border-slate-200 text-sm">
              {SOURCE_OPTIONS.map((opt) => <option key={opt.key} value={opt.endpoint}>{opt.label}</option>)}
            </select>
          </Field>
          <Field label="Financial Year">
            <select value={financialYear} onChange={(e) => setFinancialYear(e.target.value)} className="h-9 w-full px-3 rounded-lg border border-slate-200 text-sm">
              {fyOptions.map((fy) => <option key={fy} value={fy}>{fy}</option>)}
            </select>
          </Field>
          <Field label="Quarter">
            <select value={quarter} onChange={(e) => setQuarter(e.target.value)} className="h-9 w-full px-3 rounded-lg border border-slate-200 text-sm">
              <option value="ALL">ALL</option>
              <option value="Q1">Q1</option>
              <option value="Q2">Q2</option>
              <option value="Q3">Q3</option>
              <option value="Q4">Q4</option>
            </select>
          </Field>
          <Field label="Tally Connector Health">
            <div className={`h-9 px-3 rounded-lg border flex items-center text-sm ${health === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-red-200 bg-red-50 text-red-700"}`}>
              {health === "unknown" ? "Unknown" : health === "ok" ? "Connected" : "Down"}
            </div>
          </Field>
          <Field label="Saved Deduction Rows">
            <div className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-700 flex items-center">{deductionRows}</div>
          </Field>
        </div>

        <div className="flex flex-wrap gap-2 items-center">
          <input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} className="h-9 text-sm" />
          <button onClick={uploadFile} disabled={!file || uploading} className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60">
            {uploading ? "Uploading..." : "Upload"}
          </button>
          <button onClick={loadBatches} className="h-9 px-4 rounded-lg border border-slate-200 text-sm hover:bg-slate-50">
            Refresh
          </button>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold text-slate-900">Upload Batches</div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="text-left px-4 py-2.5 font-semibold">Source</th>
              <th className="text-left px-4 py-2.5 font-semibold">File</th>
              <th className="text-left px-4 py-2.5 font-semibold">Status</th>
              <th className="text-right px-4 py-2.5 font-semibold">Inserted</th>
              <th className="text-right px-4 py-2.5 font-semibold">Total</th>
              <th className="text-left px-4 py-2.5 font-semibold">Created</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">Loading batches...</td></tr>
            ) : batches.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">No upload batches found.</td></tr>
            ) : (
              batches.map((batch) => (
                <tr key={batch.id} className="border-t border-slate-100">
                  <td className="px-4 py-2.5 text-slate-700">{batch.sourceType}</td>
                  <td className="px-4 py-2.5 text-slate-700">{batch.filename}</td>
                  <td className="px-4 py-2.5">
                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${batch.status === "COMPLETED" ? "bg-emerald-50 text-emerald-700" : batch.status === "FAILED" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700"}`}>
                      {batch.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right text-slate-700">{batch.rowsInserted || 0}</td>
                  <td className="px-4 py-2.5 text-right text-slate-700">{batch.rowsTotal || 0}</td>
                  <td className="px-4 py-2.5 text-slate-700">{new Date(batch.createdAt).toLocaleString("en-IN")}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="block text-[11px] text-slate-500 mb-1">{label}</label>
      {children}
    </div>
  );
}
