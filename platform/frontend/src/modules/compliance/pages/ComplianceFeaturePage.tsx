type ComplianceFeaturePageProps = {
  title: string;
  summary: string;
  points?: string[];
};

export default function ComplianceFeaturePage({ title, summary, points = [] }: ComplianceFeaturePageProps) {
  return (
    <div className="space-y-4 max-w-6xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">{title}</h1>
        <p className="text-sm text-slate-600 mt-1">{summary}</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Integration Note</p>
        <p className="text-sm text-slate-700 mt-2">
          This section is scaffolded from the TDS application structure. The shared sidecar bridge is now active; module-specific
          pages are being wired incrementally.
        </p>
      </div>

      {points.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Planned Scope</p>
          <ul className="mt-2 text-sm text-slate-700 space-y-1">
            {points.map((point) => (
              <li key={point}>- {point}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
