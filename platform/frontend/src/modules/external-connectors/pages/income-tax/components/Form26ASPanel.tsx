import IncomeTaxStatusBadge from "./IncomeTaxStatusBadge";

type Form26ASPanelProps = {
  years: string[];
  assessmentYear: string;
  viewAs: "HTML" | "TEXT" | "PDF";
  loading?: boolean;
  sessionStatus?: string;
  sessionTime?: string | null;
  step?: string;
  error?: string;
  onAssessmentYearChange: (year: string) => void;
  onViewAsChange: (value: "HTML" | "TEXT" | "PDF") => void;
  onExport: () => void;
};

export default function Form26ASPanel({
  years,
  assessmentYear,
  viewAs,
  loading = false,
  sessionStatus = "inactive",
  sessionTime = null,
  step = "",
  error = "",
  onAssessmentYearChange,
  onViewAsChange,
  onExport,
}: Form26ASPanelProps) {
  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Form 26AS Export</h2>
          <p className="text-sm text-slate-500 mt-1">Start async export and track every portal step from open to saved PDF.</p>
        </div>
        <IncomeTaxStatusBadge status={sessionStatus} sessionTime={sessionTime} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <label className="block space-y-1">
          <span className="text-sm text-slate-700">Assessment Year</span>
          <select
            value={assessmentYear}
            onChange={(event) => onAssessmentYearChange(event.target.value)}
            className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm"
          >
            <option value="">Select year</option>
            {years.map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </select>
        </label>

        <label className="block space-y-1">
          <span className="text-sm text-slate-700">View Type</span>
          <select
            value={viewAs}
            onChange={(event) => onViewAsChange(event.target.value as "HTML" | "TEXT" | "PDF")}
            className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm"
          >
            <option value="HTML">HTML</option>
            <option value="TEXT">Text</option>
            <option value="PDF">PDF</option>
          </select>
        </label>
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-xs text-slate-500">If the portal asks CAPTCHA/OTP, the job enters waiting mode for manual completion.</p>
        <button
          type="button"
          onClick={onExport}
          disabled={!assessmentYear || loading}
          className="h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
        >
          {loading ? "Submitting..." : "Export 26AS PDF"}
        </button>
      </div>

      {step ? <p className="text-sm text-blue-700">Step: {step}</p> : null}
      {error ? <p className="text-sm text-rose-700">{error}</p> : null}
    </section>
  );
}
