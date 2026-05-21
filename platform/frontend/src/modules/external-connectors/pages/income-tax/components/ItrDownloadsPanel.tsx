import { useState } from "react";
import IncomeTaxEmptyState from "./IncomeTaxEmptyState";
import IncomeTaxStatusBadge from "./IncomeTaxStatusBadge";

export type ItrDocumentKind = "form" | "receipt" | "json" | "intimation";

export type ItrYearResult = {
  assessmentYear: string;
  documentKind: string;
  status: string;
  message?: string | null;
  code?: string | null;
  fileId?: string | null;
  fileName?: string | null;
};

type ItrDownloadsPanelProps = {
  years: string[];
  selectedYears: string[];
  documentKind: ItrDocumentKind;
  loadingYears?: boolean;
  loading?: boolean;
  sessionStatus?: string;
  sessionTime?: string | null;
  message?: string;
  error?: string;
  yearResults?: ItrYearResult[];
  onSelectedYearsChange: (years: string[]) => void;
  onDocumentKindChange: (kind: ItrDocumentKind) => void;
  onRun: () => void;
};

const actions: Array<{ key: ItrDocumentKind; label: string }> = [
  { key: "form", label: "ITR Form" },
  { key: "receipt", label: "Receipt" },
  { key: "json", label: "JSON" },
  { key: "intimation", label: "Intimation Order" },
];

export default function ItrDownloadsPanel({
  years,
  selectedYears,
  documentKind,
  loadingYears = false,
  loading = false,
  sessionStatus = "inactive",
  sessionTime = null,
  message = "",
  error = "",
  yearResults = [],
  onSelectedYearsChange,
  onDocumentKindChange,
  onRun,
}: ItrDownloadsPanelProps) {
  const [yearPickerValue, setYearPickerValue] = useState("");

  function toggleYearFromDropdown(year: string) {
    if (!year) return;
    if (selectedYears.includes(year)) {
      onSelectedYearsChange(selectedYears.filter((item) => item !== year));
      return;
    }
    const merged = new Set([...selectedYears, year]);
    onSelectedYearsChange(years.filter((item) => merged.has(item)));
  }

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Filed Returns</h2>
          <p className="text-sm text-slate-500 mt-1">Select one or more assessment years and choose document type.</p>
        </div>
        <IncomeTaxStatusBadge status={sessionStatus} sessionTime={sessionTime} />
      </div>

      {years.length === 0 ? (
        <IncomeTaxEmptyState
          title={loadingYears ? "Loading assessment years..." : "No years available"}
          description="Assessment year options will appear after backend response."
        />
      ) : (
        <div className="space-y-2">
          <p className="text-sm font-medium text-slate-700">Assessment Years</p>
          <select
            value={yearPickerValue}
            onChange={(event) => {
              const year = event.target.value;
              setYearPickerValue("");
              toggleYearFromDropdown(year);
            }}
            className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 bg-white"
            aria-label="Assessment Year"
          >
            <option value="">Select assessment year</option>
            {years.map((year) => {
              return (
                <option
                  key={year}
                  value={year}
                >
                  {selectedYears.includes(year) ? `Selected - ${year}` : year}
                </option>
              );
            })}
          </select>
          <p className="text-xs text-slate-500">Pick from dropdown to add or remove years.</p>
          {selectedYears.length ? (
            <div className="flex flex-wrap gap-2">
              {selectedYears.map((year) => (
                <button
                  key={year}
                  type="button"
                  onClick={() => onSelectedYearsChange(selectedYears.filter((item) => item !== year))}
                  className="h-8 px-3 rounded-full border border-blue-200 bg-blue-50 text-blue-700 text-xs"
                >
                  {year} x
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}

      <div className="space-y-2">
        <p className="text-sm font-medium text-slate-700">Document Type</p>
        <div className="flex flex-wrap gap-2">
          {actions.map((action) => {
            const selected = action.key === documentKind;
            return (
              <button
                key={action.key}
                type="button"
                onClick={() => onDocumentKindChange(action.key)}
                className={`h-10 px-4 rounded-lg border text-sm ${
                  selected
                    ? "bg-slate-900 border-slate-900 text-white"
                    : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
                }`}
              >
                {action.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-xs text-slate-500">Uses active Income Tax session from Session Manager.</p>
        <button
          type="button"
          onClick={onRun}
          disabled={loading || selectedYears.length === 0}
          className="h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
        >
          {loading ? "Submitting..." : "Fetch / Download"}
        </button>
      </div>
      {message ? <p className="text-sm text-emerald-700">{message}</p> : null}
      {error ? <p className="text-sm text-rose-700">{error}</p> : null}
      {yearResults.length > 0 ? (
        <div className="rounded-xl border border-slate-200 overflow-hidden">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Assessment Year</th>
                <th className="px-3 py-2 text-left font-medium">Document</th>
                <th className="px-3 py-2 text-left font-medium">Status</th>
                <th className="px-3 py-2 text-left font-medium">Message</th>
              </tr>
            </thead>
            <tbody>
              {yearResults.map((item, index) => (
                <tr key={`${item.assessmentYear}-${item.documentKind}-${index}`} className="border-t border-slate-100">
                  <td className="px-3 py-2 text-slate-700">{item.assessmentYear || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{item.documentKind || "-"}</td>
                  <td className="px-3 py-2 text-slate-700 uppercase">{item.status || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{item.message || item.fileName || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
