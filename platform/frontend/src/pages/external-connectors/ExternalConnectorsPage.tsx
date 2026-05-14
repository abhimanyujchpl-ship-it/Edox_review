import { ArrowRight, Globe2, Link2 } from "lucide-react";
import { useNavigate } from "react-router-dom";

const cards = [
  {
    title: "TRACES",
    description: "Authenticate and fetch TRACES data with safe manual verification handling.",
    to: "/external-connectors/traces",
    active: true,
  },
  {
    title: "GST Portal",
    description: "Future connector placeholder.",
    to: "",
    active: false,
  },
  {
    title: "Client Intranet",
    description: "Future connector placeholder.",
    to: "",
    active: false,
  },
];

export default function ExternalConnectorsPage() {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-slate-100 px-4 py-8 md:px-8">
      <div className="mx-auto max-w-6xl">
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-5 shadow-sm">
          <p className="text-xs font-semibold tracking-[0.2em] uppercase text-blue-700">External Connectors</p>
          <h1 className="mt-2 text-2xl font-bold text-slate-900">Government and Client Portals</h1>
          <p className="mt-1 text-sm text-slate-600">
            Use isolated connectors to authenticate and fetch external data without mixing with core Edox modules.
          </p>
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {cards.map((card) => (
            <button
              key={card.title}
              disabled={!card.active}
              onClick={() => card.active && navigate(card.to)}
              className={[
                "rounded-2xl border p-5 text-left transition",
                card.active
                  ? "border-slate-200 bg-white shadow-sm hover:border-blue-200 hover:shadow"
                  : "border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed",
              ].join(" ")}
            >
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
                {card.active ? <Link2 className="h-5 w-5" /> : <Globe2 className="h-5 w-5" />}
              </div>
              <h2 className="text-base font-semibold">{card.title}</h2>
              <p className="mt-1 text-sm">{card.description}</p>
              <p className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-blue-700">
                {card.active ? (
                  <>
                    Open connector <ArrowRight className="h-3.5 w-3.5" />
                  </>
                ) : (
                  "Coming soon"
                )}
              </p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
