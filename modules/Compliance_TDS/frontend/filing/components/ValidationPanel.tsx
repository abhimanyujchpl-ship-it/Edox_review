import { useEffect, useMemo, useState } from "react";
import { tdsFilingApi } from "../api";
import { downloadBlob, safeFileName } from "../utils";
import type { ValidationErrorRow } from "../types";

export default function ValidationPanel({
  filingId,
}: {
  filingId: string;
}) {
  const [rows, setRows] = useState<ValidationErrorRow[]>([]);
  const [status, setStatus] = useState("");
  const [message, setMessage] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  async function loadRows() {
    if (!filingId) {
      return;
    }
    setLoading(true);
    try {
      const res = await tdsFilingApi.listValidationErrors({
        filing_id: filingId,
        status,
        page: 1,
        page_size: 1000,
      });
      setRows(res.rows || []);
      setSelectedIds([]);
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Unable to load validation errors" });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadRows();
  }, [filingId, status]);

  const openCount = useMemo(() => rows.filter((row) => !row.resolved).length, [rows]);

  async function runValidation() {
    try {
      const res = await tdsFilingApi.runValidation({
        filing_id: filingId,
        clear_previous_open: true,
      });
      setMessage({
        type: res.blocking_errors > 0 ? "info" : "success",
        text: `Validation completed. Issues: ${res.total_issues}, Blocking: ${res.blocking_errors}`,
      });
      loadRows();
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Validation run failed" });
    }
  }

  async function resolveSelected() {
    if (selectedIds.length === 0) {
      setMessage({ type: "info", text: "Select rows to resolve" });
      return;
    }
    try {
      const res = await tdsFilingApi.resolveValidationErrors(filingId, selectedIds);
      setMessage({ type: "success", text: `Resolved ${res.resolved} issues` });
      loadRows();
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Resolve action failed" });
    }
  }

  async function exportErrors(format: "xlsx" | "csv" | "pdf") {
    try {
      const blob = await tdsFilingApi.exportValidationErrors(filingId, format);
      downloadBlob(blob, safeFileName("validation-errors", format));
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Export failed" });
    }
  }

  function toggleSelection(id: number, checked: boolean) {
    setSelectedIds((prev) => {
      if (checked) {
        return [...prev, id];
      }
      return prev.filter((value) => value !== id);
    });
  }

  return (
    <div className="tds-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="tds-panel-title">Validation Module</p>
          <p className="tds-panel-sub">Run checks, persist errors, resolve and re-run with exportable row-level issues.</p>
        </div>
        <div className="flex gap-2">
          <button className="tds-btn primary" onClick={runValidation}>Run Validation</button>
          <button className="tds-btn soft" onClick={resolveSelected}>Resolve Selected</button>
          <button className="tds-btn soft" onClick={() => exportErrors("xlsx")}>Export Excel</button>
          <button className="tds-btn soft" onClick={() => exportErrors("pdf")}>Export PDF</button>
        </div>
      </div>

      {message ? <div className={`tds-alert mt-3 ${message.type}`}>{message.text}</div> : null}

      <div className="mt-3 flex items-center justify-between gap-2">
        <div className="flex gap-2">
          <select className="tds-select" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All</option>
            <option value="open">Open</option>
            <option value="resolved">Resolved</option>
          </select>
          <button className="tds-btn soft" onClick={loadRows}>Refresh</button>
        </div>
        <div className="tds-pill">Open Issues: {openCount}</div>
      </div>

      <div className="mt-3 tds-table-wrap">
        <table className="tds-table">
          <thead>
            <tr>
              <th>Select</th>
              <th>Entity</th>
              <th>Row Key</th>
              <th>Field</th>
              <th>Code</th>
              <th>Severity</th>
              <th>Message</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={8}>Loading...</td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={8}>No validation errors found.</td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(row.id)}
                      disabled={row.resolved}
                      onChange={(event) => toggleSelection(row.id, event.target.checked)}
                    />
                  </td>
                  <td>{row.entity_name}</td>
                  <td>{row.row_key}</td>
                  <td>{row.field_name}</td>
                  <td>{row.error_code}</td>
                  <td>{row.severity}</td>
                  <td>{row.message}</td>
                  <td>{row.resolved ? "Resolved" : "Open"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
