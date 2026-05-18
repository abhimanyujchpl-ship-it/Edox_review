import { useEffect, useMemo, useState } from "react";
import { Pencil, Plus, Save, Trash2, XCircle } from "lucide-react";

import "../../rent/tracker-rent.css";
import {
  createEntity,
  deactivateEntity,
  getEntities,
  updateEntity
} from "../services/entityApi.js";
import {
  getSelectedTrackerEntityId,
  setSelectedTrackerEntityId
} from "../../common/trackerEntity.js";

function emptyForm() {
  return {
    entity_name: "",
    entity_code: "",
    financial_year: "",
    status: "active"
  };
}

export default function EntityMaster() {
  const [entities, setEntities] = useState([]);
  const [canManageEntities, setCanManageEntities] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [form, setForm] = useState(emptyForm());
  const [editingId, setEditingId] = useState("");

  const selectedEntityId = useMemo(() => getSelectedTrackerEntityId(), []);

  async function loadEntities() {
    setLoading(true);
    setError("");
    try {
      const data = await getEntities("all");
      setEntities(Array.isArray(data?.entities) ? data.entities : []);
      setCanManageEntities(Boolean(data?.canManageEntities));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to load entities");
      setCanManageEntities(false);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadEntities();
  }, []);

  function resetForm() {
    setForm(emptyForm());
    setEditingId("");
  }

  async function submit(event) {
    event.preventDefault();
    if (!canManageEntities) return;
    setMessage("");
    setError("");
    try {
      if (editingId) {
        await updateEntity(editingId, form);
        setMessage("Entity updated successfully.");
      } else {
        await createEntity(form);
        setMessage("Entity created successfully.");
      }
      window.dispatchEvent(new Event("tracker-entities-updated"));
      resetForm();
      await loadEntities();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to save entity");
    }
  }

  function startEdit(entity) {
    if (!canManageEntities) return;
    setEditingId(String(entity.id || ""));
    setForm({
      entity_name: String(entity.entity_name || ""),
      entity_code: String(entity.entity_code || ""),
      financial_year: String(entity.financial_year || ""),
      status: String(entity.status || "active")
    });
  }

  async function handleDeactivate(id) {
    if (!canManageEntities) return;
    setMessage("");
    setError("");
    try {
      await deactivateEntity(id);
      if (selectedEntityId && selectedEntityId === String(id)) {
        setSelectedTrackerEntityId("");
      }
      window.dispatchEvent(new Event("tracker-entities-updated"));
      setMessage("Entity deactivated.");
      await loadEntities();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to deactivate entity");
    }
  }

  return (
    <main className="content-area">
      <section className="panel-card">
        <div className="section-head">
          <h1>Entity Master</h1>
          <p className="muted">Create and manage tracker entities.</p>
        </div>

        {canManageEntities ? (
          <form className="stack-form" onSubmit={submit}>
            <div className="module-form-grid">
              <label>
                <span className="label-title">Entity Name</span>
                <input
                  value={form.entity_name}
                  onChange={(event) => setForm((prev) => ({ ...prev, entity_name: event.target.value }))}
                  required
                />
              </label>
              <label>
                <span className="label-title">Entity Code</span>
                <input
                  value={form.entity_code}
                  onChange={(event) => setForm((prev) => ({ ...prev, entity_code: event.target.value }))}
                />
              </label>
              <label>
                <span className="label-title">Financial Year</span>
                <input
                  value={form.financial_year}
                  onChange={(event) => setForm((prev) => ({ ...prev, financial_year: event.target.value }))}
                  placeholder="2025-27"
                />
              </label>
              <label>
                <span className="label-title">Status</span>
                <select
                  value={form.status}
                  onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value }))}
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
            </div>

            <div className="form-actions">
              <button type="submit" className="primary-btn">
                {editingId ? <Save size={16} /> : <Plus size={16} />}
                {editingId ? "Update Entity" : "Add Entity"}
              </button>
              {editingId && (
                <button type="button" className="outline-btn" onClick={resetForm}>
                  <XCircle size={16} />
                  Cancel
                </button>
              )}
            </div>
          </form>
        ) : (
          <p className="muted">You can view and select entities assigned to your license.</p>
        )}

        {message && <p className="status info">{message}</p>}
        {error && <p className="status error">{error}</p>}
      </section>

      <section className="panel-card records-panel">
        <div className="section-head records-head-row">
          <div>
            <h2>Entities</h2>
            <p className="muted">{loading ? "Loading..." : `${entities.length} entities`}</p>
          </div>
        </div>

        <div className="table-wrap">
          <table className="module-table">
            <thead>
              <tr>
                <th>Sl No.</th>
                <th>Entity Name</th>
                <th>Entity Code</th>
                <th>Financial Year</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {entities.map((entity, index) => (
                <tr key={String(entity.id)}>
                  <td>{index + 1}</td>
                  <td>{entity.entity_name || "-"}</td>
                  <td>{entity.entity_code || "-"}</td>
                  <td>{entity.financial_year || "-"}</td>
                  <td>{entity.status || "-"}</td>
                  <td className="row-actions">
                    {canManageEntities ? (
                      <>
                        <button type="button" className="outline-btn" onClick={() => startEdit(entity)}>
                          <Pencil size={14} />
                          Edit
                        </button>
                        <button
                          type="button"
                          className="outline-btn danger-btn"
                          onClick={() => void handleDeactivate(entity.id)}
                          disabled={String(entity.status || "").toLowerCase() === "inactive"}
                        >
                          <Trash2 size={14} />
                          Deactivate
                        </button>
                      </>
                    ) : (
                      <span className="muted">-</span>
                    )}
                  </td>
                </tr>
              ))}
              {!entities.length && !loading && (
                <tr>
                  <td colSpan={6} className="empty-row muted">No entities found.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
