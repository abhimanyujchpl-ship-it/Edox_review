import { useEffect, useState } from "react";
import { tdsFilingApi } from "../api";
import { downloadBlob, safeFileName } from "../utils";
import type { FilingSetup } from "../types";

export default function GenerationPanel({
  filingId,
  setup,
}: {
  filingId: string;
  setup: FilingSetup | null;
}) {
  const [returns, setReturns] = useState<any[]>([]);
  const [fvu, setFvu] = useState<{ files: any[]; errors: any[] }>({ files: [], errors: [] });
  const [message, setMessage] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadData() {
    if (!filingId) {
      return;
    }
    try {
      const [returnRes, fvuRes] = await Promise.all([
        tdsFilingApi.listReturnFiles(filingId),
        tdsFilingApi.listFvuFiles(filingId),
      ]);
      setReturns(returnRes.rows || []);
      setFvu({ files: fvuRes.files || [], errors: fvuRes.errors || [] });
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Unable to load generation history" });
    }
  }

  useEffect(() => {
    loadData();
  }, [filingId]);

  async function autoCompute() {
    setBusy(true);
    try {
      const res = await tdsFilingApi.autoCompute(filingId);
      setMessage({ type: "success", text: `${res.detail}. Tax rows ${res.tax_rows}, Transactions ${res.transaction_rows}` });
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Auto compute failed" });
    } finally {
      setBusy(false);
    }
  }

  async function generateReturn() {
    if (!setup) {
      setMessage({ type: "error", text: "Select filing setup first" });
      return;
    }
    setBusy(true);
    try {
      const res = await tdsFilingApi.generateReturn({
        filing_id: filingId,
        form_type: setup.form_type,
        return_kind: setup.return_type,
        force_generate: false,
      });
      setMessage({ type: "success", text: `${res.detail}. Version ${res.version_no}` });
      loadData();
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Return generation failed" });
    } finally {
      setBusy(false);
    }
  }

  async function generateFvu() {
    setBusy(true);
    try {
      const res = await tdsFilingApi.generateFvu({ filing_id: filingId });
      setMessage({ type: res.status === "ready" ? "success" : "info", text: `${res.detail}. Errors ${res.error_count}` });
      loadData();
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "FVU generation failed" });
    } finally {
      setBusy(false);
    }
  }

  async function downloadReturn(fileId: number) {
    const blob = await tdsFilingApi.downloadReturnFile(filingId, fileId);
    downloadBlob(blob, safeFileName("tds-return", "txt"));
  }

  async function downloadFvu(fileId: number) {
    const blob = await tdsFilingApi.downloadFvuFile(filingId, fileId);
    downloadBlob(blob, safeFileName("tds-fvu", "fvu"));
  }

  return (
    <div className="tds-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="tds-panel-title">Return & FVU Generation</p>
          <p className="tds-panel-sub">Generate filing-ready text, FVU files, capture errors, maintain versions and download packages.</p>
        </div>
        <div className="flex gap-2">
          <button className="tds-btn soft" disabled={busy} onClick={autoCompute}>Auto Compute</button>
          <button className="tds-btn primary" disabled={busy} onClick={generateReturn}>Generate Return</button>
          <button className="tds-btn primary" disabled={busy} onClick={generateFvu}>Generate FVU</button>
        </div>
      </div>

      {message ? <div className={`tds-alert mt-3 ${message.type}`}>{message.text}</div> : null}

      <div className="mt-3 tds-grid cols-2">
        <div className="rounded-xl border border-slate-200 bg-white/80 p-3">
          <p className="text-sm font-bold text-slate-800">Return File Versions</p>
          <div className="tds-table-wrap mt-2">
            <table className="tds-table">
              <thead>
                <tr>
                  <th>Version</th>
                  <th>File</th>
                  <th>Kind</th>
                  <th>At</th>
                  <th>Download</th>
                </tr>
              </thead>
              <tbody>
                {returns.length === 0 ? (
                  <tr>
                    <td colSpan={5}>No return files generated yet.</td>
                  </tr>
                ) : (
                  returns.map((row) => (
                    <tr key={row.id}>
                      <td>V{row.version_no}</td>
                      <td>{row.file_name}</td>
                      <td>{row.return_kind}</td>
                      <td>{row.generated_at || "-"}</td>
                      <td>
                        <button className="tds-btn soft" onClick={() => downloadReturn(row.id)}>Download</button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white/80 p-3">
          <p className="text-sm font-bold text-slate-800">FVU Files & Errors</p>
          <div className="tds-table-wrap mt-2">
            <table className="tds-table">
              <thead>
                <tr>
                  <th>Version</th>
                  <th>File</th>
                  <th>Status</th>
                  <th>Download</th>
                </tr>
              </thead>
              <tbody>
                {fvu.files.length === 0 ? (
                  <tr>
                    <td colSpan={4}>No FVU files generated yet.</td>
                  </tr>
                ) : (
                  fvu.files.map((row) => (
                    <tr key={row.id}>
                      <td>V{row.version_no}</td>
                      <td>{row.file_name}</td>
                      <td>{row.status}</td>
                      <td>
                        <button className="tds-btn soft" onClick={() => downloadFvu(row.id)}>Download</button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {fvu.errors.length > 0 ? (
            <div className="mt-2 rounded-xl border border-rose-200 bg-rose-50 p-2">
              <p className="text-xs font-bold text-rose-700">Latest FVU Errors</p>
              <div className="tds-table-wrap mt-1">
                <table className="tds-table">
                  <thead>
                    <tr>
                      <th>Row Key</th>
                      <th>Code</th>
                      <th>Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fvu.errors.slice(0, 20).map((error) => (
                      <tr key={error.id}>
                        <td>{error.row_key}</td>
                        <td>{error.error_code}</td>
                        <td>{error.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
