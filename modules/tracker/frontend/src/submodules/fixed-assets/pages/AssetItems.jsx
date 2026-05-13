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

export default function AssetItems() {
  const [itemName, setItemName] = useState("");
  const [groupId, setGroupId] = useState("");
  const [rows, setRows] = useState([]);
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [selectedEntityId, setSelectedEntityId] = useState(() => getSelectedTrackerEntityId());
  const [editingId, setEditingId] = useState("");
  const [editStatus, setEditStatus] = useState("Active");
  const isEntityMissing = !selectedEntityId;

  useEffect(() => subscribeTrackerEntityChange((id) => setSelectedEntityId(id)), []);

  async function loadData() {
    if (!selectedEntityId) {
      setRows([]);
      setGroups([]);
      setError(ENTITY_REQUIRED_MESSAGE);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [itemsData, groupsData] = await Promise.all([
        fetchJson(addEntityToPath("/fixed-assets/masters/items", selectedEntityId)),
        fetchJson(addEntityToPath("/fixed-assets/masters/groups", selectedEntityId))
      ]);
      setRows(Array.isArray(itemsData) ? itemsData : []);
      setGroups(Array.isArray(groupsData) ? groupsData : []);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to load asset items.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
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
      const selectedGroup = groups.find((group) => String(group.id) === String(groupId));
      await fetchJson(addEntityToPath("/fixed-assets/masters/items", selectedEntityId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entity_id: selectedEntityId,
          itemName,
          groupId: selectedGroup?.id || "",
          groupName: selectedGroup?.groupName || "",
          status: "Active"
        })
      });
      setItemName("");
      setGroupId("");
      setMessage("Asset item added.");
      await loadData();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to save asset item.");
    } finally {
      setSaving(false);
    }
  }

  async function saveStatus(id) {
    if (!selectedEntityId || !id) return;
    setSaving(true);
    setError("");
    try {
      await fetchJson(addEntityToPath(`/fixed-assets/masters/items/${id}`, selectedEntityId), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: editStatus, entity_id: selectedEntityId })
      });
      setEditingId("");
      setMessage("Group of assets status updated.");
      await loadData();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to update status.");
    } finally {
      setSaving(false);
    }
  }

  async function removeItem(id) {
    if (!selectedEntityId || !id) return;
    setSaving(true);
    setError("");
    try {
      await fetchJson(addEntityToPath(`/fixed-assets/masters/items/${id}`, selectedEntityId), { method: "DELETE" });
      setMessage("Group of assets deleted.");
      await loadData();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to delete group of assets.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="section-head">
        <h2>Group of Assets</h2>
        <p className="muted">Configure fixed asset groups under class of assets.</p>
      </div>

      <form className="stack-form" onSubmit={onSubmit}>
        <div className="module-form-grid">
          <label>
            <span className="label-title">Group Name</span>
            <input value={itemName} onChange={(event) => setItemName(event.target.value)} required />
          </label>
          <label>
            <span className="label-title">Class of Assets</span>
            <select value={groupId} onChange={(event) => setGroupId(event.target.value)} required>
              <option value="">Select group</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.groupName || "-"}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="form-actions">
          <button type="submit" className="primary-btn module-submit-btn" disabled={saving || isEntityMissing}>
            <Save size={16} />
            {saving ? "Saving..." : "Add Group"}
          </button>
        </div>
      </form>

      {isEntityMissing ? <p className="status error">{ENTITY_REQUIRED_MESSAGE}</p> : null}
      {loading ? <p className="status info">Loading items...</p> : null}
      {message ? <p className="status info">{message}</p> : null}
      {error ? <p className="status error">{error}</p> : null}

      <div className="table-wrap">
        <table className="module-table">
          <thead>
            <tr>
              <th>Item Name</th>
              <th>Class of Assets</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.id || `${row.itemName || "item"}-${index}`}>
                <td>{row.itemName || "-"}</td>
                <td>{row.groupName || "-"}</td>
                <td>{row.status || "Active"}</td>
                <td className="row-actions">
                  {editingId === row.id ? (
                    <>
                      <select value={editStatus} onChange={(event) => setEditStatus(event.target.value)}>
                        <option value="Active">Active</option>
                        <option value="Inactive">Inactive</option>
                      </select>
                      <button type="button" className="icon-btn" title="Save Status" onClick={() => void saveStatus(row.id)}>
                        <Save size={14} />
                      </button>
                    </>
                  ) : (
                    <button type="button" className="icon-btn" title="Edit Status" onClick={() => { setEditingId(String(row.id)); setEditStatus(row.status || "Active"); }}>
                      <Pencil size={14} />
                    </button>
                  )}
                  <button type="button" className="icon-btn danger-btn" title="Delete" onClick={() => void removeItem(row.id)}>
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
            {!loading && !rows.length ? (
              <tr>
                <td colSpan={4} className="empty-row muted">No items added yet.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </>
  );
}
