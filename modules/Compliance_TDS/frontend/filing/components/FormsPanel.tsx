import { useState } from "react";
import { tdsFilingApi } from "../api";

export default function FormsPanel({
  filingId,
}: {
  filingId: string;
}) {
  const [mode, setMode] = useState<"form16" | "form16a">("form16");
  const [rows, setRows] = useState<any[]>([]);
  const [message, setMessage] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);

  async function generate() {
    try {
      const res = await tdsFilingApi.generateForms({
        filing_id: filingId,
        form: mode,
        bulk: true,
      });
      setMessage({ type: "success", text: `${res.detail}. Records ${res.records}` });
      loadRows(mode);
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Generation failed" });
    }
  }

  async function loadRows(nextMode = mode) {
    try {
      const res = await tdsFilingApi.listFormRecords(filingId, nextMode);
      setRows(res.rows || []);
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Load failed" });
    }
  }

  return (
    <div className="tds-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="tds-panel-title">Form 16 & Form 16A</p>
          <p className="tds-panel-sub">Generate employee-wise/vendor-wise certificates in bulk with persistent records.</p>
        </div>
        <div className="flex gap-2">
          <select
            className="tds-select"
            value={mode}
            onChange={(event) => {
              const next = event.target.value as "form16" | "form16a";
              setMode(next);
              loadRows(next);
            }}
          >
            <option value="form16">Form 16</option>
            <option value="form16a">Form 16A</option>
          </select>
          <button className="tds-btn primary" onClick={generate}>Bulk Generate</button>
          <button className="tds-btn soft" onClick={() => loadRows(mode)}>Load</button>
        </div>
      </div>

      {message ? <div className={`tds-alert mt-3 ${message.type}`}>{message.text}</div> : null}

      <div className="mt-3 tds-table-wrap">
        <table className="tds-table">
          <thead>
            <tr>
              <th>Record Key</th>
              <th>Name</th>
              <th>PAN</th>
              <th>Status</th>
              <th>Generated On</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5}>No records generated yet.</td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.record_key}</td>
                  <td>{String(row.payload?.name || "")}</td>
                  <td>{String(row.payload?.pan || "")}</td>
                  <td>{String(row.payload?.status || row.status || "")}</td>
                  <td>{String(row.payload?.generated_on || "")}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
