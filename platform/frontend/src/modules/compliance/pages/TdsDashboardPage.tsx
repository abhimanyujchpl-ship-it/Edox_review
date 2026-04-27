export default function TdsDashboardPage() {
  return (
    <div className="space-y-4 max-w-6xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">TDS Dashboard</h1>
        <p className="text-sm text-slate-600 mt-1">Landing view for reconciliation, rules, challan, traces and computation modules.</p>
      </div>

      <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-3">
        {[
          { title: "Reco", text: "Run TDS reconciliation and identify variances." },
          { title: "Rules", text: "Manage applicability, rates and AI/manual rule sets." },
          { title: "Challan", text: "Track challan balances, utilization and mapping." },
          { title: "TRACES", text: "Import and analyze TRACES files for matching." },
        ].map((card) => (
          <div key={card.title} className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-sm font-semibold text-slate-900">{card.title}</p>
            <p className="text-xs text-slate-600 mt-1">{card.text}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

