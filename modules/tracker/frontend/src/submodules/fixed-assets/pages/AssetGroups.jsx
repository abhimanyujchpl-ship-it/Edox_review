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

export default function AssetGroups() {
  const [groupName, setGroupName] = useState("");
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [selectedEntityId, setSelectedEntityId] = useState(() => getSelectedTrackerEntityId());
  const [editingId, setEditingId] = useState("");
  const [editName, setEditName] = useState("");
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
      const data = await fetchJson(addEntityToPath("/fixed-assets/masters/groups", selectedEntityId));
      setRows(Array.isArray(data) ? data : []);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to load asset groups.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRows();
  }, [selectedEntityId]);

  async function onSubmit(event) {
    event.preventDefault();
    if (!selectedEntityId) {
      setError(ENTITY_REQUIRED_MESSAGE);
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    try {
      await fetchJson(addEntityToPath("/fixed-assets/masters/groups", selectedEntityId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupName, entity_id: selectedEntityId })
      });
      setGroupName("");
      setMessage("Asset group added.");
      await loadRows();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to save asset group.");
    } finally {
      setSaving(false);
    }
  }

  async function saveEdit() {
    if (!selectedEntityId || !editingId) return;
    setSaving(true);
    setError("");
    try {
      await fetchJson(addEntityToPath(`/fixed-assets/masters/groups/${editingId}`, selectedEntityId), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupName: editName, entity_id: selectedEntityId })
      });
      setEditingId("");
      setEditName("");
      setMessage("Class of assets updated.");
      await loadRows();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to update class of assets.");
    } finally {
      setSaving(false);
    }
  }

  async function removeRow(id) {
    if (!selectedEntityId || !id) return;
    setError("");
    try {
      await fetchJson(addEntityToPath(`/fixed-assets/masters/groups/${id}`, selectedEntityId), { method: "DELETE" });
      setMessage("Class of assets deleted.");
      await loadRows();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to delete class of assets.");
    }
  }

  return (
    <>
      <div className="section-head">
        <h2>Class of Assets</h2>
        <p className="muted">Configure fixed asset classes.</p>
      </div>

      <form className="stack-form" onSubmit={onSubmit}>
        <div className="module-form-grid">
          <label>
            <span className="label-title">Class Name</span>
            <input value={groupName} onChange={(event) => setGroupName(event.target.value)} required />
          </label>
        </div>
        <div className="form-actions">
          <button type="submit" className="primary-btn module-submit-btn" disabled={saving || isEntityMissing}>
            <Save size={16} />
            {saving ? "Saving..." : "Add Class"}
          </button>
        </div>
      </form>

      {isEntityMissing ? <p className="status error">{ENTITY_REQUIRED_MESSAGE}</p> : null}
      {loading ? <p className="status info">Loading groups...</p> : null}
      {message ? <p className="status info">{message}</p> : null}
      {error ? <p className="status error">{error}</p> : null}

      <div className="table-wrap">
        <table className="module-table">
          <thead>
            <tr>
              <th>Class Name</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.id || `${row.groupName || "group"}-${index}`}>
                <td>
                  {editingId === row.id ? (
                    <input value={editName} onChange={(event) => setEditName(event.target.value)} />
                  ) : (row.groupName || "-")}
                </td>
                <td className="row-actions">
                  {editingId === row.id ? (
                    <button type="button" className="icon-btn" title="Save" onClick={() => void saveEdit()}>
                      <Save size={14} />
                    </button>
                  ) : (
                    <button type="button" className="icon-btn" title="Edit" onClick={() => { setEditingId(String(row.id)); setEditName(row.groupName || ""); }}>
                      <Pencil size={14} />
                    </button>
                  )}
                  <button type="button" className="icon-btn danger-btn" title="Delete" onClick={() => void removeRow(row.id)}>
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
            {!loading && !rows.length ? (
              <tr>
                <td colSpan={2} className="empty-row muted">No groups added yet.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </>
  );
}
