import { History, Pencil, Save, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import "../../rent/tracker-rent.css";
import FarMethodSelector from "../components/FarMethodSelector.jsx";
import TrackerAttachmentIcon from "../../common/components/TrackerAttachmentIcon.jsx";
import { getSelectedTrackerEntityId, subscribeTrackerEntityChange } from "../../common/trackerEntity.js";
import TrackerToast from "../../common/components/TrackerToast.jsx";
import { openAttachmentFile } from "../../common/utils/attachment.js";
import { getFarMethod, subscribeFarMethodChange } from "../services/farMethodState.js";

const API_BASE = import.meta.env.VITE_TRACKER_API_BASE_URL || "http://127.0.0.1:5101/api";
const ENTITY_REQUIRED_MESSAGE = "Please select an entity to continue";
const STATUS_OPTIONS = ["Active", "In Use", "Under Repair", "Idle", "Disposed", "Sold", "Damaged"];
const CONDITION_OPTIONS = ["Excellent", "Good", "Average", "Poor", "Damaged"];

function authHeaders() {
  const token = localStorage.getItem("token") || localStorage.getItem("platform_auth_token") || "";
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function fetchJson(path, init) {
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers: { ...(init?.headers || {}), ...authHeaders() } });
  if (!response.ok) {
    const raw = await response.text();
    throw new Error(raw || `Request failed: ${response.status}`);
  }
  return response.json();
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read attachment file"));
    reader.readAsDataURL(file);
  });
}

function addEntityToPath(path, entityId) {
  const joiner = String(path).includes("?") ? "&" : "?";
  return `${path}${joiner}entity_id=${encodeURIComponent(entityId)}`;
}

function toDate(value) {
  const raw = String(value || "").trim();
  if (!raw) return "-";
  const d = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (d) return `${d[3]}-${d[2]}-${d[1]}`;
  return raw;
}

function emptyEditForm() {
  return { status: "Active", assetCondition: "Good", location: "", assignedTo: "", notes: "", attachment: null };
}

export default function AssetTrackerStatus() {
  const [selectedEntityId, setSelectedEntityId] = useState(() => getSelectedTrackerEntityId());
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [toast, setToast] = useState(null);
  const [filters, setFilters] = useState({ status: "", category: "", location: "", condition: "", assignedTo: "" });
  const [editRow, setEditRow] = useState(null);
  const [editForm, setEditForm] = useState(emptyEditForm());
  const [isSaving, setIsSaving] = useState(false);
  const [historyFor, setHistoryFor] = useState(null);
  const [historyRows, setHistoryRows] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [farMethod, setFarMethod] = useState(() => getFarMethod());

  const isEntityMissing = !selectedEntityId;

  useEffect(() => subscribeTrackerEntityChange((id) => setSelectedEntityId(id)), []);
  useEffect(() => subscribeFarMethodChange((method) => setFarMethod(method)), []);

  function showToast(type, text) {
    const id = Date.now();
    setToast({ type, message: text, visible: true, id });
    window.setTimeout(() => {
      setToast((prev) => (prev && prev.id === id ? { ...prev, visible: false } : prev));
      window.setTimeout(() => setToast((prev) => (prev && prev.id === id ? null : prev)), 300);
    }, 5000);
  }

  async function loadTrackerStatus() {
    if (!selectedEntityId) {
      setRows([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams();
      if (filters.status) query.set("status", filters.status);
      if (filters.category) query.set("category", filters.category);
      if (filters.location) query.set("location", filters.location);
      if (filters.condition) query.set("condition", filters.condition);
      if (filters.assignedTo) query.set("assignedTo", filters.assignedTo);
      query.set("method", farMethod);
      const path = `/fixed-assets/tracker-status${query.toString() ? `?${query.toString()}` : ""}`;
      const response = await fetchJson(addEntityToPath(path, selectedEntityId));
      setRows(Array.isArray(response?.data) ? response.data : []);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to load tracker status.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadTrackerStatus(); }, [selectedEntityId, farMethod, filters.status, filters.category, filters.location, filters.condition, filters.assignedTo]);

  const summary = useMemo(() => ({
    total: rows.length,
    active: rows.filter((row) => String(row.status || "").toLowerCase() === "active").length,
    underRepair: rows.filter((row) => String(row.status || "").toLowerCase() === "under repair").length,
    disposed: rows.filter((row) => String(row.status || "").toLowerCase() === "disposed").length,
    damaged: rows.filter((row) => String(row.status || "").toLowerCase() === "damaged").length
  }), [rows]);

  const categoryOptions = useMemo(() => [...new Set(rows.map((row) => row.category).filter(Boolean))], [rows]);
  const locationOptions = useMemo(() => [...new Set(rows.map((row) => row.location).filter(Boolean))], [rows]);
  const assignedOptions = useMemo(() => [...new Set(rows.map((row) => row.assignedTo || row.person).filter(Boolean))], [rows]);

  function openEdit(row) {
    setEditRow(row);
    setEditForm({
      status: row.status || "Active",
      assetCondition: row.assetCondition || "Good",
      location: row.location || "",
      assignedTo: row.assignedTo || row.person || "",
      notes: "",
      attachment: null
    });
  }

  async function saveStatus(event) {
    event.preventDefault();
    if (!selectedEntityId || !editRow?.id) return;
    setIsSaving(true);
    setError("");
    try {
      await fetchJson(addEntityToPath(`/fixed-assets/tracker-status/${editRow.id}`, selectedEntityId), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...editForm, entity_id: selectedEntityId })
      });
      if (editForm.attachment) {
        const fileUrl = await fileToDataUrl(editForm.attachment);
        await fetchJson(addEntityToPath(`/fixed-assets/assets/${editRow.id}/attachments`, selectedEntityId), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: editForm.attachment.name, fileUrl, entity_id: selectedEntityId })
        });
      }
      setMessage("Asset tracker status updated.");
      showToast("success", "Asset tracker status updated.");
      setEditRow(null);
      setEditForm(emptyEditForm());
      await loadTrackerStatus();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to update status.");
      showToast("error", requestError instanceof Error ? requestError.message : "Failed to update status.");
    } finally {
      setIsSaving(false);
    }
  }

  async function openHistory(row) {
    if (!selectedEntityId || !row?.id) return;
    setHistoryFor(row);
    setHistoryLoading(true);
    try {
      const response = await fetchJson(addEntityToPath(`/fixed-assets/tracker-status/${row.id}/history`, selectedEntityId));
      setHistoryRows(Array.isArray(response?.data) ? response.data : []);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to load history.");
      showToast("error", requestError instanceof Error ? requestError.message : "Failed to load history.");
      setHistoryRows([]);
    } finally {
      setHistoryLoading(false);
    }
  }

  return (
    <main className="content-area">
      <TrackerToast toast={toast} onClose={() => setToast((prev) => (prev ? { ...prev, visible: false } : prev))} />
      <section className="panel-card records-panel">
        <div className="section-head records-head-row">
          <div><h1>Asset Tracker Status</h1><p className="muted">{rows.length} assets</p></div>
        </div>
        <div className="records-filter-row">
          <FarMethodSelector value={farMethod} onChange={setFarMethod} />
        </div>
        {isEntityMissing ? <p className="status error">{ENTITY_REQUIRED_MESSAGE}</p> : null}
        {message ? <p className="status info">{message}</p> : null}
        {error ? <p className="status error">{error}</p> : null}

        <div className="module-live-grid" style={{ gridTemplateColumns: "repeat(5, minmax(140px, 1fr))", marginBottom: "10px" }}>
          <article className="panel-card"><h2>Total Assets</h2><p className="muted">{summary.total}</p></article>
          <article className="panel-card"><h2>Active Assets</h2><p className="muted">{summary.active}</p></article>
          <article className="panel-card"><h2>Under Repair</h2><p className="muted">{summary.underRepair}</p></article>
          <article className="panel-card"><h2>Disposed Assets</h2><p className="muted">{summary.disposed}</p></article>
          <article className="panel-card"><h2>Damaged Assets</h2><p className="muted">{summary.damaged}</p></article>
        </div>

        <div className="records-filter-row">
          <label className="records-filter-label"><span className="label-title">Status</span><select className="records-filter-input" value={filters.status} onChange={(event) => setFilters((prev) => ({ ...prev, status: event.target.value }))}><option value="">All</option>{STATUS_OPTIONS.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          <label className="records-filter-label"><span className="label-title">Category</span><select className="records-filter-input" value={filters.category} onChange={(event) => setFilters((prev) => ({ ...prev, category: event.target.value }))}><option value="">All</option>{categoryOptions.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          <label className="records-filter-label"><span className="label-title">Location</span><select className="records-filter-input" value={filters.location} onChange={(event) => setFilters((prev) => ({ ...prev, location: event.target.value }))}><option value="">All</option>{locationOptions.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          <label className="records-filter-label"><span className="label-title">Condition</span><select className="records-filter-input" value={filters.condition} onChange={(event) => setFilters((prev) => ({ ...prev, condition: event.target.value }))}><option value="">All</option>{CONDITION_OPTIONS.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          <label className="records-filter-label"><span className="label-title">Assigned To</span><select className="records-filter-input" value={filters.assignedTo} onChange={(event) => setFilters((prev) => ({ ...prev, assignedTo: event.target.value }))}><option value="">All</option>{assignedOptions.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        </div>

        {loading ? <p className="status info">Loading tracker status...</p> : null}

        <div className="table-wrap">
          <table className="module-table">
            <thead>
              <tr>
                <th>Asset No</th><th>Asset Code</th><th>Description</th><th>Category</th><th>Location</th><th>Assigned To</th><th>Purchase Date</th><th>Capitalisation Date</th><th>Status</th><th>Condition</th><th>Last Updated</th><th>Attachment</th><th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.assetNo || "-"}</td>
                  <td>{row.assetCode || "-"}</td>
                  <td>{row.description || "-"}</td>
                  <td>{row.category || "-"}</td>
                  <td>{row.location || "-"}</td>
                  <td>{row.assignedTo || row.person || "-"}</td>
                  <td>{toDate(row.purchaseDate || row.invoiceDate)}</td>
                  <td>{toDate(row.capitalisationDate)}</td>
                  <td>{row.status || "Active"}</td>
                  <td>{row.assetCondition || "Good"}</td>
                  <td>{toDate(row.updatedAt)}</td>
                  <td className="attachment-cell">
                    <TrackerAttachmentIcon
                      hasAttachment={Boolean(row.attachments?.[0]?.file_url)}
                      onClick={() => openAttachmentFile(row.attachments?.[0])}
                      title={row.attachments?.[0]?.filename || "Attachment"}
                    />
                  </td>
                  <td className="row-actions">
                    <button type="button" className="outline-btn" onClick={() => openEdit(row)}><Pencil size={14} />Edit Status</button>
                    <button type="button" className="outline-btn" onClick={() => void openHistory(row)}><History size={14} />View History</button>
                  </td>
                </tr>
              ))}
              {!loading && !rows.length ? <tr><td colSpan={13} className="empty-row muted">No assets found.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </section>

      {editRow && createPortal(
        <div className="modal-overlay" onClick={() => setEditRow(null)}>
          <div className="modal-card modal-edit-card" onClick={(event) => event.stopPropagation()}>
            <div className="section-head"><h2>Edit Asset Status</h2><p className="muted">{editRow.assetCode || editRow.assetNo}</p></div>
            <form className="stack-form" onSubmit={saveStatus}>
              <div className="module-form-grid">
                <label><span className="label-title">Status</span><select value={editForm.status} onChange={(event) => setEditForm((prev) => ({ ...prev, status: event.target.value }))}>{STATUS_OPTIONS.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
                <label><span className="label-title">Condition</span><select value={editForm.assetCondition} onChange={(event) => setEditForm((prev) => ({ ...prev, assetCondition: event.target.value }))}>{CONDITION_OPTIONS.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
                <label><span className="label-title">Location</span><input value={editForm.location} onChange={(event) => setEditForm((prev) => ({ ...prev, location: event.target.value }))} /></label>
                <label><span className="label-title">Assigned To</span><input value={editForm.assignedTo} onChange={(event) => setEditForm((prev) => ({ ...prev, assignedTo: event.target.value }))} /></label>
                <label><span className="label-title">Notes</span><textarea value={editForm.notes} onChange={(event) => setEditForm((prev) => ({ ...prev, notes: event.target.value }))} /></label>
                <label><span className="label-title">Attachment</span><input type="file" onChange={(event) => setEditForm((prev) => ({ ...prev, attachment: event.target.files?.[0] || null }))} /></label>
              </div>
              <div className="form-actions">
                <button type="submit" className="primary-btn module-submit-btn" disabled={isSaving || isEntityMissing}><Save size={16} />{isSaving ? "Saving..." : "Update Status"}</button>
                <button type="button" className="outline-btn" onClick={() => setEditRow(null)}><XCircle size={16} />Cancel</button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {historyFor && createPortal(
        <div className="modal-overlay" onClick={() => setHistoryFor(null)}>
          <div className="modal-card modal-edit-card" onClick={(event) => event.stopPropagation()}>
            <div className="section-head"><h2>Status History</h2><p className="muted">{historyFor.assetCode || historyFor.assetNo}</p></div>
            {historyLoading ? <p className="status info">Loading history...</p> : null}
            <div className="table-wrap">
              <table className="module-table">
                <thead><tr><th>Old Status</th><th>New Status</th><th>Old Condition</th><th>New Condition</th><th>Notes</th><th>Updated By</th><th>Updated At</th></tr></thead>
                <tbody>
                  {historyRows.map((row) => <tr key={row.id}><td>{row.oldStatus || "-"}</td><td>{row.newStatus || "-"}</td><td>{row.oldCondition || "-"}</td><td>{row.newCondition || "-"}</td><td>{row.notes || "-"}</td><td>{row.updatedBy || "-"}</td><td>{toDate(row.updatedAt)}</td></tr>)}
                  {!historyLoading && !historyRows.length ? <tr><td colSpan={7} className="empty-row muted">No history found.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>,
        document.body
      )}
    </main>
  );
}
