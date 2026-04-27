import { type ReactNode, useEffect, useMemo, useState } from "react";

import { useToast } from "../../../contexts/ToastContext";
import api from "../../../lib/api";
import { deriveAssessmentYear, financialYearOptions, fyDefaults, toErrorMessage } from "../lib/tdsHelpers";

type ParsedTraces = {
  summary?: {
    financialYear?: string | null;
    assessmentYear?: string | null;
    quarter?: string | null;
    returnType?: string | null;
    totalChallans?: number;
    totalDeductees?: number;
    totalTds?: number;
    deductorName?: string | null;
    tan?: string | null;
  };
};

type SavedRecord = {
  id: string;
  sourceFileName?: string | null;
  financialYear?: string;
  assessmentYear?: string;
  quarter?: string;
  returnType?: string;
  updatedAt?: string;
  parsedData?: ParsedTraces;
};

export default function TdsTracesPage() {
  const toast = useToast();
  const defaults = useMemo(() => fyDefaults(new Date()), []);
  const fyOptions = useMemo(() => financialYearOptions(new Date(), 5), []);
  const [financialYear, setFinancialYear] = useState(defaults.financialYear);
  const [assessmentYear, setAssessmentYear] = useState(deriveAssessmentYear(defaults.financialYear));
  const [quarter, setQuarter] = useState<"ALL" | "Q1" | "Q2" | "Q3" | "Q4">("ALL");
  const [returnType, setReturnType] = useState<"24Q" | "26Q" | "27Q" | "27EQ">("26Q");
  const [loadingSaved, setLoadingSaved] = useState(true);
  const [saving, setSaving] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState("");
  const [savedRecord, setSavedRecord] = useState<SavedRecord | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  const [parsed, setParsed] = useState<ParsedTraces | null>(null);
  const [parsedFilename, setParsedFilename] = useState("");
  const [file, setFile] = useState<File | null>(null);

  async function loadSaved() {
    setLoadingSaved(true);
    setError("");
    try {
      const response = await api.get<{ record: SavedRecord | null; records?: unknown[] }>("/compliance/tds/traces-converter/saved/latest", {
        params: {
          financialYear,
          assessmentYear,
          quarter,
          returnType,
        },
      });
      setSavedRecord(response.data?.record || null);
      setSavedCount((response.data?.records || []).length);
    } catch (err: unknown) {
      setSavedRecord(null);
      setSavedCount(0);
      setError(toErrorMessage(err, "Failed to load saved TRACES data."));
    } finally {
      setLoadingSaved(false);
    }
  }

  useEffect(() => {
    loadSaved();
  }, [financialYear, assessmentYear, quarter, returnType]);

  async function parseFile() {
    if (!file || parsing) return;
    setParsing(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await api.post<{ parsed: ParsedTraces; filename?: string }>("/compliance/tds/traces-converter/parse", form, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setParsed(response.data?.parsed || null);
      setParsedFilename(response.data?.filename || file.name);
      toast.success("TRACES file parsed.");
    } catch (err: unknown) {
      toast.error(toErrorMessage(err, "Failed to parse TRACES file."));
    } finally {
      setParsing(false);
    }
  }

  async function saveParsed() {
    if (!parsed || saving) return;
    if (quarter === "ALL") {
      toast.error("Select Q1/Q2/Q3/Q4 to save parsed data.");
      return;
    }
    setSaving(true);
    try {
      await api.post("/compliance/tds/traces-converter/saved", {
        financialYear,
        assessmentYear,
        quarter,
        returnType,
        sourceFileName: parsedFilename || file?.name || null,
        mode: "overwrite",
        parsed,
      });
      toast.success("Parsed TRACES saved.");
      await loadSaved();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err, "Failed to save parsed TRACES."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">TRACES</h1>
        <p className="text-sm text-slate-600 mt-1">Parse .tds files and store consolidated/specific quarter datasets.</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 grid lg:grid-cols-5 gap-3">
        <Field label="Financial Year">
          <select value={financialYear} onChange={(e) => { setFinancialYear(e.target.value); setAssessmentYear(deriveAssessmentYear(e.target.value)); }} className="h-9 w-full px-3 rounded-lg border border-slate-200 text-sm">
            {fyOptions.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </Field>
        <Field label="Assessment Year">
          <input value={assessmentYear} onChange={(e) => setAssessmentYear(e.target.value)} className="h-9 w-full px-3 rounded-lg border border-slate-200 text-sm" />
        </Field>
        <Field label="Quarter">
          <select value={quarter} onChange={(e) => setQuarter(e.target.value as "ALL" | "Q1" | "Q2" | "Q3" | "Q4")} className="h-9 w-full px-3 rounded-lg border border-slate-200 text-sm">
            <option value="ALL">ALL</option>
            <option value="Q1">Q1</option>
            <option value="Q2">Q2</option>
            <option value="Q3">Q3</option>
            <option value="Q4">Q4</option>
          </select>
        </Field>
        <Field label="Return Type">
          <select value={returnType} onChange={(e) => setReturnType(e.target.value as "24Q" | "26Q" | "27Q" | "27EQ")} className="h-9 w-full px-3 rounded-lg border border-slate-200 text-sm">
            <option value="24Q">24Q</option>
            <option value="26Q">26Q</option>
            <option value="27Q">27Q</option>
            <option value="27EQ">27EQ</option>
          </select>
        </Field>
        <Field label="Saved Records">
          <div className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm flex items-center text-slate-700">
            {loadingSaved ? "Loading..." : savedCount}
          </div>
        </Field>
      </div>

      {error && <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{error}</div>}

      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Upload And Parse</h2>
        <div className="flex flex-wrap gap-2 items-center">
          <input type="file" accept=".tds,.txt" onChange={(e) => setFile(e.target.files?.[0] || null)} className="h-9 text-sm" />
          <button onClick={parseFile} disabled={!file || parsing} className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60">
            {parsing ? "Parsing..." : "Parse File"}
          </button>
          <button onClick={saveParsed} disabled={!parsed || saving} className="h-9 px-4 rounded-lg border border-slate-200 text-sm hover:bg-slate-50 disabled:opacity-60">
            {saving ? "Saving..." : "Save Parsed"}
          </button>
        </div>
        {parsed && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
            <p><span className="font-medium">File:</span> {parsedFilename || "-"}</p>
            <p><span className="font-medium">Deductor:</span> {parsed.summary?.deductorName || "-"}</p>
            <p><span className="font-medium">TAN:</span> {parsed.summary?.tan || "-"}</p>
            <p><span className="font-medium">Total Challans:</span> {parsed.summary?.totalChallans ?? 0}</p>
            <p><span className="font-medium">Total Deductees:</span> {parsed.summary?.totalDeductees ?? 0}</p>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Saved Snapshot</h2>
        {loadingSaved ? (
          <p className="text-sm text-slate-400">Loading saved record...</p>
        ) : !savedRecord ? (
          <p className="text-sm text-slate-400">No saved record for selected filters.</p>
        ) : (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
            <p><span className="font-medium">Record:</span> {savedRecord.id}</p>
            <p><span className="font-medium">Source File:</span> {savedRecord.sourceFileName || "-"}</p>
            <p><span className="font-medium">Quarter:</span> {savedRecord.quarter || "-"}</p>
            <p><span className="font-medium">Return Type:</span> {savedRecord.returnType || "-"}</p>
            <p><span className="font-medium">Deductees:</span> {savedRecord.parsedData?.summary?.totalDeductees ?? 0}</p>
            <p><span className="font-medium">Updated:</span> {savedRecord.updatedAt ? new Date(savedRecord.updatedAt).toLocaleString("en-IN") : "-"}</p>
          </div>
        )}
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
