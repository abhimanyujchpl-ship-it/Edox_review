import IncomeTaxStatusBadge from "./IncomeTaxStatusBadge";

type AisTisPanelProps = {
  financialYear: string;
  documentType: "AIS" | "TIS";
  loading?: boolean;
  sessionStatus?: string;
  sessionTime?: string | null;
  step?: string;
  error?: string;
  onFinancialYearChange: (value: string) => void;
  onDocumentTypeChange: (value: "AIS" | "TIS") => void;
  onExport: () => void;
};

export default function AisTisPanel({
  financialYear,
  documentType,
  loading = false,
  sessionStatus = "inactive",
  sessionTime = null,
  step = "",
  error = "",
  onFinancialYearChange,
  onDocumentTypeChange,
  onExport,
}: AisTisPanelProps) {
  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">AIS / TIS Export</h2>
          <p className="text-sm text-slate-500 mt-1">Export AIS or TIS from AIS portal for the selected financial year.</p>
        </div>
        <IncomeTaxStatusBadge status={sessionStatus} sessionTime={sessionTime} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <label className="block space-y-1">
          <span className="text-sm text-slate-700">Financial Year</span>
          <input
            type="text"
            value={financialYear}
            onChange={(event) => onFinancialYearChange(event.target.value)}
            placeholder="FY 2024-25"
            className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm"
          />
        </label>

        <div className="space-y-1">
          <span className="text-sm text-slate-700">Document Type</span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => onDocumentTypeChange("AIS")}
              className={`h-11 px-4 rounded-lg border text-sm ${
                documentType === "AIS" ? "bg-slate-900 text-white border-slate-900" : "bg-white border-slate-300 text-slate-700"
              }`}
            >
              AIS
            </button>
            <button
              type="button"
              onClick={() => onDocumentTypeChange("TIS")}
              className={`h-11 px-4 rounded-lg border text-sm ${
                documentType === "TIS" ? "bg-slate-900 text-white border-slate-900" : "bg-white border-slate-300 text-slate-700"
              }`}
            >
              TIS
            </button>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-xs text-slate-500">This starts portal automation and saves output only for current user/company scope.</p>
        <button
          type="button"
          onClick={onExport}
          disabled={!financialYear || loading}
          className="h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
        >
          {loading ? "Submitting..." : "Export"}
        </button>
      </div>

      {step ? <p className="text-sm text-blue-700">Step: {step}</p> : null}
      {error ? <p className="text-sm text-rose-700">{error}</p> : null}
    </section>
  );
}
