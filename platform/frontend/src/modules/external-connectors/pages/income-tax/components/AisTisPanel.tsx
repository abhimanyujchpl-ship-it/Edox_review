import IncomeTaxStatusBadge from "./IncomeTaxStatusBadge";

const AIS_FINANCIAL_YEAR_OPTIONS = [
  "F.Y. 2026-27",
  "F.Y. 2025-26",
  "F.Y. 2024-25",
  "F.Y. 2023-24",
  "F.Y. 2022-23",
  "F.Y. 2021-22",
  "F.Y. 2021-22",
];

const AIS_STATEMENT_TYPE_OPTIONS: Array<{ value: "TIS" | "AIS"; label: string }> = [
  { value: "TIS", label: "Taxpayer Information Summary" },
  { value: "AIS", label: "Annual Information Statement" },
];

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

      <div className="space-y-4">
        <label className="block space-y-1">
          <span className="text-sm text-slate-700">Financial Year</span>
          <select
            value={financialYear}
            onChange={(event) => onFinancialYearChange(event.target.value)}
            className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm bg-white text-slate-800"
            aria-label="Financial Year"
          >
            {AIS_FINANCIAL_YEAR_OPTIONS.map((option, index) => (
              <option key={`${option}-${index}`} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>

        <label className="block space-y-1">
          <span className="text-sm text-slate-700">Select Statement Type</span>
          <select
            value={documentType}
            onChange={(event) => onDocumentTypeChange(event.target.value as "AIS" | "TIS")}
            className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm bg-white text-slate-800"
            aria-label="Select Statement Type"
          >
            {AIS_STATEMENT_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-xs text-slate-500">This starts portal automation and saves output only for current user/company scope.</p>
        <button
          type="button"
          onClick={onExport}
          disabled={!financialYear || loading}
          className="h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
        >
          {loading ? "Downloading..." : "Download"}
        </button>
      </div>

      {step ? <p className="text-sm text-blue-700">Step: {step}</p> : null}
      {error ? <p className="text-sm text-rose-700">{error}</p> : null}
    </section>
  );
}
