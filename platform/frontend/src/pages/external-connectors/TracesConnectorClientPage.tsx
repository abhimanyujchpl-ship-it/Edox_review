import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";

import api from "../../lib/api";

type ConnectorStatus = "NOT_CONNECTED" | "AUTHENTICATING" | "MANUAL_ACTION_REQUIRED" | "CONNECTED" | "FAILED" | "DATA_FETCHED";

type ConnectorResponse = {
  status: string;
  message: string;
  manualActionRequired: boolean;
};

type TracesDataRow = {
  id: number;
  dataType: string;
  financialYear: string | null;
  quarter: string | null;
  payload: Record<string, unknown>;
  createdAt: string | null;
};

type ConnectorLogRow = {
  id: number;
  status: string;
  message: string | null;
  createdAt: string | null;
};

export default function TracesConnectorClientPage() {
  const { clientId } = useParams<{ clientId: string }>();
  const parsedClientId = Number(clientId || 0);

  const [status, setStatus] = useState<ConnectorStatus>("NOT_CONNECTED");
  const [message, setMessage] = useState("Not connected.");
  const [pan, setPan] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [tan, setTan] = useState("");
  const [dataType, setDataType] = useState("statement_status");
  const [financialYear, setFinancialYear] = useState("");
  const [quarter, setQuarter] = useState("");
  const [loading, setLoading] = useState(false);
  const [dataRows, setDataRows] = useState<TracesDataRow[]>([]);
  const [logRows, setLogRows] = useState<ConnectorLogRow[]>([]);
  const [error, setError] = useState("");

  const statusColor = useMemo(() => {
    if (status === "CONNECTED" || status === "DATA_FETCHED") return "bg-emerald-100 text-emerald-800";
    if (status === "MANUAL_ACTION_REQUIRED") return "bg-amber-100 text-amber-800";
    if (status === "FAILED") return "bg-rose-100 text-rose-800";
    if (status === "AUTHENTICATING") return "bg-blue-100 text-blue-800";
    return "bg-slate-100 text-slate-700";
  }, [status]);

  async function refreshData() {
    if (!parsedClientId) return;
    const [dataRes, logsRes, credRes] = await Promise.all([
      api.get<TracesDataRow[]>(`/external-connectors/traces/data?clientId=${parsedClientId}`),
      api.get<ConnectorLogRow[]>(`/external-connectors/logs?clientId=${parsedClientId}`),
      api.get<ConnectorResponse>(`/external-connectors/traces/credential-status?clientId=${parsedClientId}`),
    ]);
    setDataRows(dataRes.data);
    setLogRows(logsRes.data);
    setStatus((credRes.data.status as ConnectorStatus) || "NOT_CONNECTED");
    setMessage(credRes.data.message || "Status loaded.");
  }

  useEffect(() => {
    refreshData().catch(() => setError("Could not load TRACES client context."));
  }, [parsedClientId]);

  async function authenticate() {
    if (!parsedClientId) {
      setError("Client not selected.");
      return;
    }
    if (!pan.trim() || !password.trim()) {
      setError("PAN and password are required.");
      return;
    }
    setLoading(true);
    setError("");
    setStatus("AUTHENTICATING");
    try {
      const res = await api.post<ConnectorResponse>("/external-connectors/traces/authenticate", {
        clientId: parsedClientId,
        pan,
        username: username || null,
        password,
        tan: tan || null,
      });
      setStatus((res.data.status as ConnectorStatus) || "FAILED");
      setMessage(res.data.message || "Authentication completed.");
      await refreshData();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { detail?: string } } };
      setStatus("FAILED");
      setError(e?.response?.data?.detail || "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  async function fetchData() {
    if (!parsedClientId) return;
    setLoading(true);
    setError("");
    try {
      const res = await api.post<ConnectorResponse>("/external-connectors/traces/fetch", {
        clientId: parsedClientId,
        dataType,
        financialYear: financialYear || null,
        quarter: quarter || null,
      });
      setStatus((res.data.status as ConnectorStatus) || "FAILED");
      setMessage(res.data.message || "Fetch completed.");
      await refreshData();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { detail?: string } } };
      setStatus("FAILED");
      setError(e?.response?.data?.detail || "Fetch failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 px-4 py-8 md:px-8">
      <div className="mx-auto max-w-7xl space-y-5">
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-5 shadow-sm">
          <p className="text-xs font-semibold tracking-[0.2em] uppercase text-blue-700">External Connectors / TRACES</p>
          <h1 className="mt-2 text-2xl font-bold text-slate-900">Client #{parsedClientId}</h1>
          <p className="mt-1 text-sm text-slate-600">Authenticate and fetch TRACES data using secure stored credentials.</p>
        </div>

        <div className="grid gap-5 lg:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
            <h2 className="text-base font-semibold text-slate-900">TRACES Login</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <input value={pan} onChange={(e) => setPan(e.target.value)} placeholder="PAN" className="h-11 rounded-xl border border-slate-200 px-3 text-sm" />
              <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="User ID (if required)" className="h-11 rounded-xl border border-slate-200 px-3 text-sm" />
              <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" placeholder="Password" className="h-11 rounded-xl border border-slate-200 px-3 text-sm" />
              <input value={tan} onChange={(e) => setTan(e.target.value)} placeholder="TAN (if applicable)" className="h-11 rounded-xl border border-slate-200 px-3 text-sm" />
            </div>
            <button disabled={loading} onClick={authenticate} className="mt-4 h-11 rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60">
              {loading ? "Authenticating..." : "Authenticate"}
            </button>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Status</h2>
            <span className={`mt-3 inline-flex rounded-full px-3 py-1 text-xs font-semibold ${statusColor}`}>{status}</span>
            <p className="mt-3 text-sm text-slate-600">{message}</p>
            {status === "MANUAL_ACTION_REQUIRED" ? (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                TRACES requires manual verification. Please complete the verification to continue.
              </div>
            ) : null}
            {error ? <p className="mt-3 text-sm text-rose-700">{error}</p> : null}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Fetch Data</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-4">
            <input value={dataType} onChange={(e) => setDataType(e.target.value)} placeholder="Data type" className="h-11 rounded-xl border border-slate-200 px-3 text-sm" />
            <input value={financialYear} onChange={(e) => setFinancialYear(e.target.value)} placeholder="Financial year" className="h-11 rounded-xl border border-slate-200 px-3 text-sm" />
            <input value={quarter} onChange={(e) => setQuarter(e.target.value)} placeholder="Quarter" className="h-11 rounded-xl border border-slate-200 px-3 text-sm" />
            <button disabled={loading} onClick={fetchData} className="h-11 rounded-xl bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-black disabled:opacity-60">
              {loading ? "Fetching..." : status === "MANUAL_ACTION_REQUIRED" ? "Continue Fetch" : "Fetch Data"}
            </button>
          </div>
        </div>

        <div className="grid gap-5 xl:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Fetched Data</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3">FY</th>
                    <th className="py-2 pr-3">Quarter</th>
                    <th className="py-2 pr-3">Fetched At</th>
                  </tr>
                </thead>
                <tbody>
                  {dataRows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-4 text-slate-500">
                        Empty state: no TRACES data fetched yet.
                      </td>
                    </tr>
                  ) : (
                    dataRows.map((row) => (
                      <tr key={row.id} className="border-b border-slate-100">
                        <td className="py-2 pr-3">{row.dataType}</td>
                        <td className="py-2 pr-3">{row.financialYear || "-"}</td>
                        <td className="py-2 pr-3">{row.quarter || "-"}</td>
                        <td className="py-2 pr-3">{row.createdAt ? new Date(row.createdAt).toLocaleString() : "-"}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Connector Logs</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Message</th>
                    <th className="py-2 pr-3">Time</th>
                  </tr>
                </thead>
                <tbody>
                  {logRows.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-4 text-slate-500">
                        No logs yet.
                      </td>
                    </tr>
                  ) : (
                    logRows.map((row) => (
                      <tr key={row.id} className="border-b border-slate-100">
                        <td className="py-2 pr-3">{row.status}</td>
                        <td className="py-2 pr-3">{row.message || "-"}</td>
                        <td className="py-2 pr-3">{row.createdAt ? new Date(row.createdAt).toLocaleString() : "-"}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
