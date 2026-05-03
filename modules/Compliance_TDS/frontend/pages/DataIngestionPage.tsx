import { useMemo, useState } from "react";
import { PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";

type IngestionType = "transactions" | "ledger" | "traces";
type ValidateResponse = {
  upload_id: string;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  error_count: number;
  preview_rows: Record<string, unknown>[];
  errors: Array<{ row_number: number; error_code: string; message: string }>;
  duplicates?: number[];
  ignored_rows?: Record<string, unknown>[];
};

const tabs: Array<{ key: IngestionType; label: string; hint: string }> = [
  { key: "transactions", label: "Transaction Upload", hint: "CSV/Excel with section, vendor and category checks" },
  { key: "ledger", label: "Ledger Upload", hint: "Classifies Opening, Deduction, Payment, Transfer, Others" },
  { key: "traces", label: "TRACES Upload", hint: "Accepts .tds and Excel with PAN + section validation" },
];

export default function DataIngestionPage() {
  const [active, setActive] = useState<IngestionType>("transactions");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [validation, setValidation] = useState<ValidateResponse | null>(null);
  const [previewRows, setPreviewRows] = useState<Record<string, unknown>[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string>("");
  const [ignoredCount, setIgnoredCount] = useState<number>(0);

  const columns = useMemo(() => {
    if (!previewRows.length) {
      return [];
    }
    return Object.keys(previewRows[0]).slice(0, 10);
  }, [previewRows]);

  const runValidation = async () => {
    if (!file) {
      setMessage("Choose a file first.");
      return;
    }
    setUploading(true);
    setProgress(5);
    setMessage("");
    try {
      const response = (await tdsApi.validateIngestion(active, file, {}, setProgress)) as ValidateResponse;
      setValidation(response);
      setPreviewRows(response.preview_rows || []);
      if (active === "ledger") {
        setIgnoredCount((response.ignored_rows || []).length);
      }
      setProgress(100);
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Validation failed.");
    } finally {
      setUploading(false);
    }
  };

  const updateCell = (rowIndex: number, key: string, value: string) => {
    setPreviewRows((prev) => {
      const copy = [...prev];
      copy[rowIndex] = { ...copy[rowIndex], [key]: value };
      return copy;
    });
  };

  const saveRows = async () => {
    if (!validation) {
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      const response = await tdsApi.commitIngestion(active, validation.upload_id, previewRows);
      setMessage(`Saved. Inserted ${response.inserted}, skipped ${response.skipped}.`);
      if (active === "ledger") {
        const ignored = await tdsApi.listIgnoredLedger();
        setIgnoredCount(ignored.count || 0);
      }
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Commit failed.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageCard title="Data Ingestion" subtitle="Upload, validate, preview, correct, and save TDS ingestion files">
        <div className="grid gap-2 md:grid-cols-3">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => {
                setActive(tab.key);
                setValidation(null);
                setPreviewRows([]);
                setMessage("");
                setProgress(0);
              }}
              className={`rounded-xl border p-3 text-left transition-all duration-200 ${
                active === tab.key ? "border-cyan-400 bg-cyan-50 shadow-sm" : "border-slate-200 hover:border-cyan-200 hover:bg-slate-50"
              }`}
            >
              <p className="text-sm font-semibold text-slate-800">{tab.label}</p>
              <p className="mt-1 text-xs text-slate-500">{tab.hint}</p>
            </button>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label className="cursor-pointer rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-2 text-sm text-slate-700 transition hover:border-cyan-300 hover:bg-cyan-50">
            <input type="file" className="hidden" accept=".csv,.xlsx,.xls,.tds" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            <span>{file ? file.name : "Choose file"}</span>
          </label>
          <button onClick={runValidation} disabled={uploading || !file} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
            {uploading ? "Validating..." : "Validate Upload"}
          </button>
          <button onClick={saveRows} disabled={saving || !validation} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
            {saving ? "Saving..." : "Save Valid Rows"}
          </button>
          {active === "ledger" && <StatusPill tone="amber" label={`Ignored entries: ${ignoredCount}`} />}
        </div>
        {(uploading || progress > 0) && (
          <div className="mt-3">
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="h-full bg-cyan-500 transition-all duration-500" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}
        {message && <p className="mt-3 text-sm text-slate-700">{message}</p>}
      </PageCard>

      {validation && (
        <PageCard title="Validation Summary" subtitle="Review issues and fix rows before save">
          <div className="mb-3 flex flex-wrap gap-2 text-xs">
            <StatusPill tone="slate" label={`Rows: ${validation.total_rows}`} />
            <StatusPill tone="emerald" label={`Valid: ${validation.valid_rows}`} />
            <StatusPill tone="rose" label={`Invalid: ${validation.invalid_rows}`} />
            <StatusPill tone="amber" label={`Errors: ${validation.error_count}`} />
            <StatusPill tone="amber" label={`Duplicates: ${validation.duplicates?.length || 0}`} />
          </div>
          <div className="max-h-80 overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-full text-xs">
              <thead className="sticky top-0 bg-slate-100 text-slate-700">
                <tr>{columns.map((col) => <th key={col} className="px-2 py-2 text-left font-semibold">{col}</th>)}</tr>
              </thead>
              <tbody>
                {previewRows.slice(0, 200).map((row, idx) => {
                  const status = String(row.status || "valid");
                  return (
                    <tr key={`${idx}-${String(row.record_key || "")}`} className={status === "invalid" ? "bg-rose-50" : status === "ignored" ? "bg-amber-50" : "bg-white"}>
                      {columns.map((col) => (
                        <td key={`${idx}-${col}`} className="border-t border-slate-100 px-2 py-1">
                          {col === "status" ? (
                            <span className={status === "invalid" ? "text-rose-700" : status === "ignored" ? "text-amber-700" : "text-emerald-700"}>{status}</span>
                          ) : (
                            <input
                              value={String(row[col] ?? "")}
                              onChange={(e) => updateCell(idx, col, e.target.value)}
                              className="w-full rounded border border-slate-200 bg-white px-1 py-0.5"
                            />
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mt-3 space-y-1">
            {validation.errors.slice(0, 8).map((err, idx) => (
              <p key={`${err.row_number}-${idx}`} className="flex items-start gap-2 text-xs text-rose-700">
                <span className="mt-0.5 shrink-0">!</span>
                Row {err.row_number}: {err.message} ({err.error_code})
              </p>
            ))}
            {!validation.errors.length && (
              <p className="flex items-center gap-2 text-xs text-emerald-700">
                <span>OK</span>
                No validation errors found.
              </p>
            )}
            {(uploading || saving) && <p className="text-xs text-slate-500">Processing...</p>}
          </div>
        </PageCard>
      )}
    </div>
  );
}
