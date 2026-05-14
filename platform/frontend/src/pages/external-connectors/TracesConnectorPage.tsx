import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import api from "../../lib/api";

type ConnectorClient = {
  id: number;
  display_name: string;
  tally_company_name: string;
  is_active: boolean;
};

export default function TracesConnectorPage() {
  const navigate = useNavigate();
  const [clients, setClients] = useState<ConnectorClient[]>([]);
  const [clientId, setClientId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get<ConnectorClient[]>("/external-connectors/traces/clients")
      .then((res) => setClients(res.data))
      .catch(() => setError("Could not load clients. Please try again."));
  }, []);

  return (
    <div className="min-h-screen bg-slate-100 px-4 py-8 md:px-8">
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-5 shadow-sm">
          <p className="text-xs font-semibold tracking-[0.2em] uppercase text-blue-700">TRACES Connector</p>
          <h1 className="mt-2 text-2xl font-bold text-slate-900">Select Client</h1>
          <p className="mt-1 text-sm text-slate-600">
            Select a client to begin secure TRACES authentication and controlled data fetch workflow.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <label className="mb-2 block text-sm font-medium text-slate-700">Client</label>
          <select
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-200"
          >
            <option value="">Select client</option>
            {clients.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.display_name} ({c.tally_company_name})
              </option>
            ))}
          </select>
          {error ? <p className="mt-3 text-sm text-rose-700">{error}</p> : null}
          <button
            onClick={() => (clientId ? navigate(`/external-connectors/traces/${clientId}`) : setError("Client not selected."))}
            className="mt-4 h-11 rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white transition hover:bg-blue-800"
          >
            Continue to TRACES Login
          </button>
        </div>
      </div>
    </div>
  );
}
