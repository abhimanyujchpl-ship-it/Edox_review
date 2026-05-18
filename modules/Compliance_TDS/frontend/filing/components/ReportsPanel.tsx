import { useEffect, useState } from "react";
import { tdsFilingApi } from "../api";
import { downloadBlob, safeFileName } from "../utils";

export default function ReportsPanel({
  filingId,
  reportTypes,
}: {
  filingId: string;
  reportTypes: string[];
}) {
  const [reportType, setReportType] = useState("deductor_summary");
  const [rows, setRows] = useState<any[]>([]);
  const [message, setMessage] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);

  useEffect(() => {
    if (reportTypes.length > 0 && !reportTypes.includes(reportType)) {
      setReportType(reportTypes[0]);
    }
  }, [reportTypes]);

  async function loadRows() {
    if (!filingId) {
      return;
    }
    try {
      const res = await tdsFilingApi.listReportSnapshots({ filing_id: filingId });
      setRows(res.rows || []);
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Unable to load report snapshots" });
    }
  }

  useEffect(() => {
    loadRows();
  }, [filingId]);

  async function generateReport() {
    try {
      const res = await tdsFilingApi.generateReport({
        filing_id: filingId,
        report_type: reportType,
        filters: {},
      });
      setMessage({ type: "success", text: `${res.detail}. Version ${res.version_no}` });
      loadRows();
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Report generation failed" });
    }
  }

  async function exportReport(snapshotId: number, format: "xlsx" | "csv" | "pdf") {
    try {
      const blob = await tdsFilingApi.exportReportSnapshot(filingId, snapshotId, format);
      downloadBlob(blob, safeFileName("tds-report", format));
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Report export failed" });
    }
  }

  return (
    <div className="tds-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="tds-panel-title">Reports Studio</p>
          <p className="tds-panel-sub">Generate, snapshot, filter and export operational and statutory report sets.</p>
        </div>
        <div className="flex gap-2">
          <select className="tds-select" value={reportType} onChange={(e) => setReportType(e.target.value)}>
            {reportTypes.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
          <button className="tds-btn primary" onClick={generateReport}>Generate Report</button>
        </div>
      </div>

      {message ? <div className={`tds-alert mt-3 ${message.type}`}>{message.text}</div> : null}

      <div className="mt-3 tds-table-wrap">
        <table className="tds-table">
          <thead>
            <tr>
              <th>Type</th>
              <th>Version</th>
              <th>Created By</th>
              <th>Created At</th>
              <th>Export</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5}>No report snapshots available.</td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.report_type}</td>
                  <td>v{row.version_no}</td>
                  <td>{row.created_by}</td>
                  <td>{row.created_at || "-"}</td>
                  <td>
                    <div className="flex gap-1">
                      <button className="tds-btn soft" onClick={() => exportReport(row.id, "xlsx")}>Excel</button>
                      <button className="tds-btn soft" onClick={() => exportReport(row.id, "pdf")}>PDF</button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
