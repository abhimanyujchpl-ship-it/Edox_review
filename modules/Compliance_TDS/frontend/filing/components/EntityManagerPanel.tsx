import { useEffect, useMemo, useState } from "react";
import { tdsFilingApi } from "../api";
import { downloadBlob, safeFileName } from "../utils";
import type { EntityRecord, ImportPreviewResponse } from "../types";

type EntityDefinition = {
  label: string;
  fields: string[];
  required: string[];
  unique: string[];
};

export default function EntityManagerPanel({
  filingId,
  entityName,
  definition,
}: {
  filingId: string;
  entityName: string;
  definition: EntityDefinition;
}) {
  const [rows, setRows] = useState<EntityRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [form, setForm] = useState<Record<string, unknown>>({});
  const [editing, setEditing] = useState<EntityRecord | null>(null);
  const [message, setMessage] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    const initial: Record<string, unknown> = {};
    definition.fields.forEach((field) => {
      initial[field] = "";
    });
    setForm(initial);
    setEditing(null);
  }, [definition.fields, entityName]);

  async function loadRows() {
    if (!filingId) {
      return;
    }
    setLoading(true);
    try {
      const res = await tdsFilingApi.listEntity(entityName, {
        filing_id: filingId,
        search,
        status,
        page: 1,
        page_size: 200,
      });
      setRows(res.rows || []);
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Failed to load records" });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadRows();
  }, [filingId, entityName]);

  const previewFields = useMemo(() => definition.fields.slice(0, 6), [definition.fields]);

  function fillForm(record?: EntityRecord | null) {
    const next: Record<string, unknown> = {};
    definition.fields.forEach((field) => {
      next[field] = record?.payload?.[field] ?? "";
    });
    setForm(next);
    setEditing(record || null);
  }

  async function saveRecord() {
    if (!filingId) {
      setMessage({ type: "error", text: "Select filing setup first" });
      return;
    }
    try {
      await tdsFilingApi.saveEntity(entityName, {
        filing_id: filingId,
        record_key: editing?.record_key,
        status: editing?.status || "active",
        payload: form,
      });
      setMessage({ type: "success", text: `${definition.label} saved successfully` });
      fillForm(null);
      loadRows();
    } catch (error: any) {
      const detail = error?.response?.data?.detail;
      const text = typeof detail === "string" ? detail : detail?.message || "Save failed";
      setMessage({ type: "error", text });
    }
  }

  async function deleteRecord(record: EntityRecord) {
    if (!confirm(`Delete ${record.record_key}?`)) {
      return;
    }
    try {
      await tdsFilingApi.deleteEntity(entityName, filingId, record.id);
      setMessage({ type: "success", text: "Record deleted" });
      if (editing?.id === record.id) {
        fillForm(null);
      }
      loadRows();
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Delete failed" });
    }
  }

  async function uploadAndPreview(file: File) {
    if (!file || !filingId) {
      return;
    }
    setUploading(true);
    setPreview(null);
    try {
      const data = await tdsFilingApi.previewImport(entityName, filingId, file);
      setPreview(data);
      setMessage({
        type: data.summary.invalid_rows > 0 ? "info" : "success",
        text: `Preview complete. Valid: ${data.summary.valid_rows}, Invalid: ${data.summary.invalid_rows}`,
      });
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Upload preview failed" });
    } finally {
      setUploading(false);
    }
  }

  async function commitPreview() {
    if (!preview) {
      return;
    }
    try {
      await tdsFilingApi.commitImport(entityName, filingId, preview.import_id, true);
      setMessage({ type: "success", text: "Valid rows imported successfully" });
      setPreview(null);
      loadRows();
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Import commit failed" });
    }
  }

  async function downloadTemplate(sample = false) {
    try {
      const blob = await tdsFilingApi.downloadTemplate(entityName, sample);
      downloadBlob(blob, safeFileName(`${entityName}-${sample ? "sample" : "blank"}-template`, "xlsx"));
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Template download failed" });
    }
  }

  async function exportData(format: "xlsx" | "csv" | "pdf") {
    try {
      const blob = await tdsFilingApi.exportEntity(entityName, filingId, format);
      downloadBlob(blob, safeFileName(`${entityName}-export`, format));
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Export failed" });
    }
  }

  return (
    <div className="tds-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="tds-panel-title">{definition.label}</p>
          <p className="tds-panel-sub">
            Save, load, update, delete, search, filter, import, export and validate row-level data.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="tds-btn soft" onClick={() => downloadTemplate(false)}>Blank Template</button>
          <button className="tds-btn soft" onClick={() => downloadTemplate(true)}>Sample Template</button>
          <button className="tds-btn soft" onClick={() => exportData("xlsx")}>Export Excel</button>
          <button className="tds-btn soft" onClick={() => exportData("pdf")}>Export PDF</button>
        </div>
      </div>

      {message ? <div className={`tds-alert mt-3 ${message.type}`}>{message.text}</div> : null}

      <div className="mt-3 tds-grid cols-2">
        <div className="space-y-2">
          <div className="tds-grid cols-2">
            <input
              className="tds-input"
              placeholder="Search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <div className="flex gap-2">
              <select className="tds-select" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">All status</option>
                <option value="active">Active</option>
                <option value="deleted">Deleted</option>
              </select>
              <button className="tds-btn soft" onClick={loadRows}>Load</button>
            </div>
          </div>

          <div className="tds-table-wrap">
            <table className="tds-table">
              <thead>
                <tr>
                  <th>Key</th>
                  {previewFields.map((field) => (
                    <th key={field}>{field}</th>
                  ))}
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={previewFields.length + 3}>Loading...</td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={previewFields.length + 3}>No records found.</td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={row.id}>
                      <td>{row.record_key}</td>
                      {previewFields.map((field) => (
                        <td key={`${row.id}-${field}`}>{String(row.payload?.[field] ?? "")}</td>
                      ))}
                      <td>
                        <span className="tds-pill">{row.status}</span>
                      </td>
                      <td>
                        <div className="flex gap-1">
                          <button className="tds-btn soft" onClick={() => fillForm(row)}>Edit</button>
                          <button className="tds-btn danger" onClick={() => deleteRecord(row)}>Delete</button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="space-y-2">
          <p className="tds-pill">{editing ? `Editing ${editing.record_key}` : "Create new record"}</p>
          <div className="tds-grid cols-2">
            {definition.fields.map((field) => (
              <div key={field}>
                <label className="text-[11px] font-semibold text-slate-600">{field}</label>
                <input
                  className="tds-input"
                  value={String(form[field] ?? "")}
                  onChange={(event) => setForm((prev) => ({ ...prev, [field]: event.target.value }))}
                />
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <button className="tds-btn primary" onClick={saveRecord}>Save</button>
            <button className="tds-btn soft" onClick={() => fillForm(null)}>Reset</button>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white/80 p-3">
            <p className="text-xs font-semibold text-slate-700">Excel Upload</p>
            <p className="text-[11px] text-slate-500">Upload, preview row-wise errors, then commit valid rows.</p>
            <input
              type="file"
              accept=".xlsx,.xls"
              className="mt-2 text-xs"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  uploadAndPreview(file);
                }
              }}
            />
            {uploading ? <p className="mt-2 text-xs text-slate-500">Uploading and validating...</p> : null}
            {preview ? (
              <div className="mt-2 space-y-2">
                <p className="text-xs text-slate-700">
                  Total {preview.summary.total_rows}, valid {preview.summary.valid_rows}, invalid {preview.summary.invalid_rows}
                </p>
                {preview.invalid_rows.length > 0 ? (
                  <div className="tds-table-wrap">
                    <table className="tds-table">
                      <thead>
                        <tr>
                          <th>Row</th>
                          <th>Error(s)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.invalid_rows.slice(0, 20).map((item) => (
                          <tr key={item.row_number}>
                            <td>{item.row_number}</td>
                            <td>{item.errors.map((e) => `${e.field}: ${e.message}`).join(" | ")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
                <button className="tds-btn primary" onClick={commitPreview}>Save Valid Rows</button>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
