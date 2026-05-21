type IncomeTaxDashboardCardsProps = {
  totals: {
    itrCount: number;
    form26asCount: number;
    aisCount: number;
    filesSaved: number;
  };
};

export default function IncomeTaxDashboardCards({ totals }: IncomeTaxDashboardCardsProps) {
  const cards = [
    { label: "ITR Downloads", value: String(totals.itrCount) },
    { label: "Form 26AS", value: String(totals.form26asCount) },
    { label: "AIS / TIS", value: String(totals.aisCount) },
    { label: "Saved Files", value: String(totals.filesSaved) },
  ];

  return (
    <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
      {cards.map((card) => (
        <article key={card.label} className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{card.label}</p>
          <p className="mt-2 text-xl font-semibold text-slate-900">{card.value}</p>
        </article>
      ))}
    </section>
  );
}
