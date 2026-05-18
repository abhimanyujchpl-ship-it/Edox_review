import { useEffect, useState } from "react";
import { tdsFilingApi } from "../api";

export default function CorrectionPanel({
  filingId,
}: {
  filingId: string;
}) {
  const [history, setHistory] = useState<any[]>([]);
  const [message, setMessage] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);
  const [correctionType, setCorrectionType] = useState("Deductee Correction");
  const [originalToken, setOriginalToken] = useState("");
  const [previousToken, setPreviousToken] = useState("");
  const [activeCorrectionId, setActiveCorrectionId] = useState("");
  const [diffEntity, setDiffEntity] = useState("deductee_transactions");
  const [diffData, setDiffData] = useState<any | null>(null);

  async function loadHistory() {
    if (!filingId) {
      return;
    }
    try {
      const res = await tdsFilingApi.correctionHistory(filingId);
      setHistory(res.timeline || []);
      if (!activeCorrectionId && res.timeline?.length > 0) {
        setActiveCorrectionId(res.timeline[0].correction_id);
      }
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Unable to load correction history" });
    }
  }

  useEffect(() => {
    loadHistory();
  }, [filingId]);

  async function createCorrectionSetup() {
    try {
      const res = await tdsFilingApi.correctionSetup({
        filing_id: filingId,
        correction_type: correctionType,
        original_token_number: originalToken,
        previous_token_number: previousToken,
        notes: "Created from filing corrections panel",
      });
      setMessage({ type: "success", text: `${res.detail}: ${res.correction_id}` });
      setActiveCorrectionId(res.correction_id);
      loadHistory();
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Correction setup failed" });
    }
  }

  async function importConsolidated(file: File) {
    if (!activeCorrectionId) {
      setMessage({ type: "info", text: "Create or select correction first" });
      return;
    }
    try {
      const res = await tdsFilingApi.correctionImportConsolidated(filingId, activeCorrectionId, file);
      setMessage({ type: "success", text: `${res.detail}. Rows ${res.rows}` });
      loadHistory();
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Consolidated import failed" });
    }
  }

  async function importJustification(file: File) {
    if (!activeCorrectionId) {
      setMessage({ type: "info", text: "Create or select correction first" });
      return;
    }
    try {
      const res = await tdsFilingApi.correctionImportJustification(filingId, activeCorrectionId, file);
      setMessage({ type: "success", text: `${res.detail}. Rows ${res.rows}` });
      loadHistory();
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Justification import failed" });
    }
  }

  async function fetchDiff() {
    if (!activeCorrectionId) {
      setMessage({ type: "info", text: "Select correction first" });
      return;
    }
    try {
      const res = await tdsFilingApi.correctionDiff({
        filing_id: filingId,
        correction_id: activeCorrectionId,
        entity_name: diffEntity,
      });
      setDiffData(res);
      setMessage({ type: "success", text: `Diff loaded. Total changes ${res.summary.total_changes}` });
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Diff comparison failed" });
    }
  }

  async function generateCorrection() {
    if (!activeCorrectionId) {
      setMessage({ type: "info", text: "Select correction first" });
      return;
    }
    try {
      const res = await tdsFilingApi.correctionGenerate({
        filing_id: filingId,
        correction_id: activeCorrectionId,
        correction_type: correctionType,
      });
      setMessage({ type: "success", text: `${res.detail}. Version ${res.version_no}` });
      loadHistory();
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Correction generation failed" });
    }
  }

  return (
    <div className="tds-panel">
      <div>
        <p className="tds-panel-title">Advanced Correction / Revised Return</p>
        <p className="tds-panel-sub">Setup token-linked corrections, import consolidated/justification, compare differences, validate and generate correction package.</p>
      </div>
      {message ? <div className={`tds-alert mt-3 ${message.type}`}>{message.text}</div> : null}

      <div className="mt-3 tds-grid cols-2">
        <div className="rounded-xl border border-slate-200 bg-white/85 p-3 space-y-2">
          <p className="text-xs font-bold text-slate-700">Correction Setup</p>
          <input className="tds-input" value={correctionType} onChange={(e) => setCorrectionType(e.target.value)} placeholder="Correction type" />
          <input className="tds-input" value={originalToken} onChange={(e) => setOriginalToken(e.target.value)} placeholder="Original token number" />
          <input className="tds-input" value={previousToken} onChange={(e) => setPreviousToken(e.target.value)} placeholder="Previous token number" />
          <button className="tds-btn primary" onClick={createCorrectionSetup}>Save Correction Setup</button>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
            <p className="text-[11px] font-semibold text-slate-600">Import Consolidated File</p>
            <input type="file" accept=".xlsx,.xls" className="mt-1 text-xs" onChange={(e) => e.target.files?.[0] && importConsolidated(e.target.files[0])} />
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
            <p className="text-[11px] font-semibold text-slate-600">Import Justification Report</p>
            <input type="file" accept=".xlsx,.xls" className="mt-1 text-xs" onChange={(e) => e.target.files?.[0] && importJustification(e.target.files[0])} />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white/85 p-3 space-y-2">
          <p className="text-xs font-bold text-slate-700">Difference Engine & Generation</p>
          <select className="tds-select" value={activeCorrectionId} onChange={(e) => setActiveCorrectionId(e.target.value)}>
            <option value="">Select correction ID</option>
            {history.map((item) => (
              <option key={item.correction_id} value={item.correction_id}>{item.correction_id}</option>
            ))}
          </select>
          <select className="tds-select" value={diffEntity} onChange={(e) => setDiffEntity(e.target.value)}>
            <option value="deductee_transactions">Deductee Transactions</option>
            <option value="challans">Challans</option>
            <option value="challan_allocations">Challan Allocations</option>
            <option value="employees">Employees</option>
            <option value="salary_details">Salary Details</option>
          </select>
          <div className="flex gap-2">
            <button className="tds-btn soft" onClick={fetchDiff}>Compare</button>
            <button className="tds-btn primary" onClick={generateCorrection}>Generate Correction Package</button>
          </div>
          {diffData ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs text-slate-700">
              <p>Total: {diffData.summary?.total_changes || 0}</p>
              <p>Added: {diffData.summary?.added || 0}, Deleted: {diffData.summary?.deleted || 0}, Modified: {diffData.summary?.modified || 0}</p>
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-3 rounded-xl border border-slate-200 bg-white/85 p-3">
        <p className="text-xs font-bold text-slate-700">Correction Timeline</p>
        <div className="tds-table-wrap mt-2">
          <table className="tds-table">
            <thead>
              <tr>
                <th>Correction ID</th>
                <th>Type</th>
                <th>Status</th>
                <th>Sequence</th>
                <th>Original Token</th>
                <th>Previous Token</th>
                <th>Versions</th>
              </tr>
            </thead>
            <tbody>
              {history.length === 0 ? (
                <tr>
                  <td colSpan={7}>No corrections yet.</td>
                </tr>
              ) : (
                history.map((item) => (
                  <tr key={item.id}>
                    <td>{item.correction_id}</td>
                    <td>{item.correction_type}</td>
                    <td>{item.status}</td>
                    <td>{item.correction_sequence}</td>
                    <td>{item.original_token_number}</td>
                    <td>{item.previous_token_number}</td>
                    <td>{(item.versions || []).map((v: any) => `v${v.version_no}:${v.status}`).join(", ")}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
