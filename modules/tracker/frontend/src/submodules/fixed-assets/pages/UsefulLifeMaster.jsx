import { Pencil, Save, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  getSelectedTrackerEntityId,
  subscribeTrackerEntityChange
} from "../../common/trackerEntity.js";

const API_BASE = import.meta.env.VITE_TRACKER_API_BASE_URL || "http://127.0.0.1:5101/api";
const ENTITY_REQUIRED_MESSAGE = "Please select an entity to continue";

function authHeaders() {
  const token = localStorage.getItem("token") || localStorage.getItem("platform_auth_token") || "";
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function fetchJson(path, init) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.headers || {}),
      ...authHeaders()
    }
  });
  if (!response.ok) {
    const raw = await response.text();
    throw new Error(raw || `Request failed: ${response.status}`);
  }
  return response.json();
}

function addEntityToPath(path, entityId) {
  const joiner = String(path).includes("?") ? "&" : "?";
  return `${path}${joiner}entity_id=${encodeURIComponent(entityId)}`;
}

function emptyForm() {
  return {
    name: "",
    usefulLife: "",
    depreciationRate: ""
  };
}

export default function UsefulLifeMaster() {
  const [form, setForm] = useState(emptyForm);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [selectedEntityId, setSelectedEntityId] = useState(() => getSelectedTrackerEntityId());
  const [editingId, setEditingId] = useState("");
  const isEntityMissing = !selectedEntityId;

  useEffect(() => subscribeTrackerEntityChange((id) => setSelectedEntityId(id)), []);

  async function loadRows() {
    if (!selectedEntityId) {
      setRows([]);
      setError(ENTITY_REQUIRED_MESSAGE);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await fetchJson(addEntityToPath("/fixed-assets/masters/useful-life", selectedEntityId));
      setRows(Array.isArray(data) ? data.filter((row) => row && String(row.name || "").trim()) : []);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to load useful life master.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRows();
  }, [selectedEntityId]);

  async function onSubmit(event) {
    event.preventDefault();
    if (editingId) {
      await saveEdit();
      return;
    }
    if (!selectedEntityId) {
      setError(ENTITY_REQUIRED_MESSAGE);
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    try {
      await fetchJson(addEntityToPath("/fixed-assets/masters/useful-life", selectedEntityId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entity_id: selectedEntityId,
          name: form.name,
          usefulLife: Number(form.usefulLife || 0),
          depreciationRate: form.depreciationRate
        })
      });
      setForm(emptyForm());
      setMessage("Useful life master added.");
      await loadRows();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to save useful life master.");
    } finally {
      setSaving(false);
    }
  }

  async function saveEdit() {
    if (!selectedEntityId || !editingId) return;
    setSaving(true);
    setError("");
    try {
      await fetchJson(addEntityToPath(`/fixed-assets/masters/useful-life/${editingId}`, selectedEntityId), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entity_id: selectedEntityId,
          name: form.name,
          usefulLife: Number(form.usefulLife || 0),
          depreciationRate: form.depreciationRate
        })
      });
      setEditingId("");
      setForm(emptyForm());
      setMessage("Useful life updated.");
      await loadRows();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to update useful life.");
    } finally {
      setSaving(false);
    }
  }

  async function removeRow(id) {
    if (!selectedEntityId || !id) return;
    setError("");
    try {
      await fetchJson(addEntityToPath(`/fixed-assets/masters/useful-life/${id}`, selectedEntityId), { method: "DELETE" });
      setMessage("Useful life deleted.");
      await loadRows();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to delete useful life.");
    }
  }

  return (
    <>
      <div className="section-head">
        <h2>Useful Life Master</h2>
        <p className="muted">Configure category-wise useful life and depreciation rate.</p>
      </div>

      <form className="stack-form" onSubmit={onSubmit}>
        <div className="module-form-grid">
          <label>
            <span className="label-title">Name</span>
            <input value={form.name} onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))} required />
          </label>
          <label>
            <span className="label-title">Useful Life (years)</span>
            <input
              type="number"
              value={form.usefulLife}
              onChange={(event) => setForm((prev) => ({ ...prev, usefulLife: event.target.value }))}
              required
            />
          </label>
          <label>
            <span className="label-title">Depreciation Rate (%)</span>
            <input
              value={form.depreciationRate}
              onChange={(event) => setForm((prev) => ({ ...prev, depreciationRate: event.target.value }))}
              placeholder="e.g., 33.33%"
              required
            />
          </label>
        </div>
        <div className="form-actions">
          <button type="submit" className="primary-btn module-submit-btn" disabled={saving || isEntityMissing}>
            <Save size={16} />
            {saving ? "Saving..." : editingId ? "Update Useful Life" : "Add Useful Life"}
          </button>
        </div>
      </form>

      {isEntityMissing ? <p className="status error">{ENTITY_REQUIRED_MESSAGE}</p> : null}
      {loading ? <p className="status info">Loading useful life master...</p> : null}
      {message ? <p className="status info">{message}</p> : null}
      {error ? <p className="status error">{error}</p> : null}

      <div className="table-wrap">
        <table className="module-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Useful Life</th>
              <th>Rate</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.id || `${row.name || "name"}-${index}`}>
                <td>{row.name || "-"}</td>
                <td>{row.usefulLife || "-"}</td>
                <td>{row.depreciationRate || "-"}</td>
                <td className="row-actions">
                  <button type="button" className="icon-btn" title="Edit" onClick={() => {
                    setEditingId(String(row.id));
                    setForm({
                      name: row.name || "",
                      usefulLife: String(row.usefulLife || ""),
                      depreciationRate: String(row.depreciationRate || "")
                    });
                  }}>
                    <Pencil size={14} />
                  </button>
                  <button type="button" className="icon-btn danger-btn" title="Delete" onClick={() => void removeRow(row.id)}>
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
            {!loading && !rows.length ? (
              <tr>
                <td colSpan={4} className="empty-row muted">No useful life masters added yet.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {editingId ? (
        <div className="form-actions" style={{ marginTop: 8 }}>
          <button type="button" className="primary-btn module-submit-btn" onClick={() => void saveEdit()} disabled={saving || isEntityMissing}>
            <Save size={16} />
            {saving ? "Saving..." : "Save Changes"}
          </button>
        </div>
      ) : null}
    </>
  );
}
