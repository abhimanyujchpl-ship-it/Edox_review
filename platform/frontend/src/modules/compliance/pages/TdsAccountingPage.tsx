import { useEffect, useState } from "react";

import api from "../../../lib/api";
import { toErrorMessage } from "../lib/tdsHelpers";

type AuditLog = {
  id: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  createdAt: string;
  userId: string | null;
};

type UploadBatch = {
  id: string;
  sourceType: string;
  status: string;
  rowsInserted: number;
  rowsTotal: number;
  createdAt: string;
};

export default function TdsAccountingPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [batches, setBatches] = useState<UploadBatch[]>([]);

  async function loadData() {
    setLoading(true);
    setError("");
    try {
      const [logsRes, batchRes] = await Promise.all([
        api.get<{ logs: AuditLog[] }>("/compliance/tds/logs", { params: { take: 40 } }),
        api.get<{ batches: UploadBatch[] }>("/compliance/tds/uploads"),
      ]);
      setLogs(logsRes.data?.logs || []);
      setBatches(batchRes.data?.batches || []);
    } catch (err: unknown) {
      setLogs([]);
      setBatches([]);
      setError(toErrorMessage(err, "Failed to load accounting feed."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">Standard Accounting</h1>
        <p className="text-sm text-slate-600 mt-1">Operational logs and upload pipeline status for accounting traceability.</p>
      </div>

      {error && <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{error}</div>}

      <div className="flex justify-end">
        <button onClick={loadData} className="h-9 px-4 rounded-lg border border-slate-200 text-sm hover:bg-slate-50">
          Refresh
        </button>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold text-slate-900">Audit Logs</div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Action</th>
                <th className="text-left px-4 py-2.5 font-semibold">Entity</th>
                <th className="text-left px-4 py-2.5 font-semibold">When</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={3} className="px-4 py-10 text-center text-slate-400">Loading logs...</td></tr>
              ) : logs.length === 0 ? (
                <tr><td colSpan={3} className="px-4 py-10 text-center text-slate-400">No logs found.</td></tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="border-t border-slate-100">
                    <td className="px-4 py-2.5 text-slate-700">{log.action}</td>
                    <td className="px-4 py-2.5 text-slate-700">{log.entityType || "-"} {log.entityId ? `(${log.entityId.slice(0, 8)}...)` : ""}</td>
                    <td className="px-4 py-2.5 text-slate-600">{new Date(log.createdAt).toLocaleString("en-IN")}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold text-slate-900">Recent Upload Batches</div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Source</th>
                <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                <th className="text-right px-4 py-2.5 font-semibold">Inserted</th>
                <th className="text-right px-4 py-2.5 font-semibold">Total</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={4} className="px-4 py-10 text-center text-slate-400">Loading uploads...</td></tr>
              ) : batches.length === 0 ? (
                <tr><td colSpan={4} className="px-4 py-10 text-center text-slate-400">No batches found.</td></tr>
              ) : (
                batches.slice(0, 30).map((batch) => (
                  <tr key={batch.id} className="border-t border-slate-100">
                    <td className="px-4 py-2.5 text-slate-700">{batch.sourceType}</td>
                    <td className="px-4 py-2.5 text-slate-700">{batch.status}</td>
                    <td className="px-4 py-2.5 text-right text-slate-700">{batch.rowsInserted || 0}</td>
                    <td className="px-4 py-2.5 text-right text-slate-700">{batch.rowsTotal || 0}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}

