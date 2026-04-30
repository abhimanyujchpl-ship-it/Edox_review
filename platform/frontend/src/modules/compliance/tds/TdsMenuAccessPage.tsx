import { useNavigate } from "react-router-dom";

import { TDS_LAUNCHER_TILES } from "./tdsNavigation";

export default function TdsMenuAccessPage() {
  const navigate = useNavigate();

  return (
    <div className="vfx-pop grid gap-4">
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Compliance TDS</p>
        <h1 className="mt-2 text-2xl font-black text-slate-900">TDS Launcher</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-600">
          This is the platform bridge for TDS. Select a section below to load the isolated Compliance TDS experience
          inside the app shell without leaving the platform.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            onClick={() => navigate("/module/compliance/tds")}
            className="h-10 rounded-full bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Open Full TDS Menu
          </button>
          <button
            onClick={() => navigate("/module/compliance/tds/traces")}
            className="h-10 rounded-full border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Open Consolidation
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {TDS_LAUNCHER_TILES.map((tile) => {
          const Icon = tile.icon;
          return (
            <div key={tile.title} className="rounded-xl border border-slate-200 bg-white">
              <button
                onClick={() => navigate(tile.route)}
                className="flex h-full w-full flex-col gap-3 rounded-xl p-5 text-left transition hover:bg-slate-50"
              >
                <div className="flex items-center gap-3">
                  <div className="grid h-11 w-11 place-items-center rounded-xl bg-slate-900 text-white">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-base font-bold text-slate-900">{tile.title}</p>
                    <p className="text-xs text-slate-500">{tile.subtitle}</p>
                  </div>
                </div>
                <p className="text-sm text-slate-600">
                  Loads the isolated Compliance TDS module for this workflow inside the platform bridge.
                </p>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
