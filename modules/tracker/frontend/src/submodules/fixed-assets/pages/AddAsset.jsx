import { Save, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import "../../rent/tracker-rent.css";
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
    assetNo: "",
    assetCode: "",
    categoryId: "",
    subCategoryId: "",
    description: "",
    location: "",
    person: "",
    supplier: "",
    invoiceNo: "",
    invoiceDate: "",
    cost: "",
    gst: "",
    capitalisationDate: "",
    usefulLifeId: "",
    residualValue: ""
  };
}

function toDdMmYyyy(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^\d{2}-\d{2}-\d{4}$/.test(raw)) return raw;
  const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    return `${ymd[3]}-${ymd[2]}-${ymd[1]}`;
  }
  return raw;
}

export default function AddAsset() {
  const navigate = useNavigate();
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [loadingMasters, setLoadingMasters] = useState(false);
  const [error, setError] = useState("");
  const [masterError, setMasterError] = useState("");
  const [groups, setGroups] = useState([]);
  const [items, setItems] = useState([]);
  const [usefulLives, setUsefulLives] = useState([]);
  const [selectedEntityId, setSelectedEntityId] = useState(() => getSelectedTrackerEntityId());
  const isEntityMissing = !selectedEntityId;

  useEffect(() => subscribeTrackerEntityChange((id) => setSelectedEntityId(id)), []);

  const selectedGroup = useMemo(
    () => groups.find((group) => String(group.id) === String(form.categoryId)) || null,
    [form.categoryId, groups]
  );
  const selectedItem = useMemo(
    () => items.find((item) => String(item.id) === String(form.subCategoryId)) || null,
    [form.subCategoryId, items]
  );
  const selectedUsefulLife = useMemo(
    () => usefulLives.find((life) => String(life.id) === String(form.usefulLifeId)) || null,
    [form.usefulLifeId, usefulLives]
  );

  const filteredItems = useMemo(() => {
    if (!form.categoryId) return [];
    return items.filter((item) => String(item.groupId) === String(form.categoryId));
  }, [form.categoryId, items]);

  useEffect(() => {
    let cancelled = false;
    async function loadMasters() {
      if (!selectedEntityId) {
        setGroups([]);
        setItems([]);
        setUsefulLives([]);
        setMasterError(ENTITY_REQUIRED_MESSAGE);
        return;
      }
      setLoadingMasters(true);
      setMasterError("");
      try {
        const [groupsData, itemsData, usefulLivesData] = await Promise.all([
          fetchJson(addEntityToPath("/fixed-assets/masters/groups", selectedEntityId)),
          fetchJson(addEntityToPath("/fixed-assets/masters/items", selectedEntityId)),
          fetchJson(addEntityToPath("/fixed-assets/masters/useful-life", selectedEntityId))
        ]);

        if (cancelled) return;
        setGroups(Array.isArray(groupsData) ? groupsData : []);
        setItems(Array.isArray(itemsData) ? itemsData : []);
        setUsefulLives(Array.isArray(usefulLivesData) ? usefulLivesData : []);
      } catch (requestError) {
        if (!cancelled) {
          setMasterError(requestError instanceof Error ? requestError.message : "Failed to load master dropdown data.");
        }
      } finally {
        if (!cancelled) {
          setLoadingMasters(false);
        }
      }
    }

    loadMasters();
    return () => {
      cancelled = true;
    };
  }, [selectedEntityId]);

  async function submitForm(event) {
    event.preventDefault();
    if (!selectedEntityId) {
      setError(ENTITY_REQUIRED_MESSAGE);
      return;
    }
    setSaving(true);
    setError("");

    const cost = Number(form.cost || 0);
    const gst = Number(form.gst || 0);
    const payload = {
      assetNo: form.assetNo,
      assetCode: form.assetCode,
      category: selectedGroup?.groupName || "",
      subCategory: selectedItem?.itemName || "",
      description: form.description,
      location: form.location,
      person: form.person,
      supplier: form.supplier,
      invoiceNo: form.invoiceNo,
      invoiceDate: toDdMmYyyy(form.invoiceDate),
      cost,
      gst,
      total: cost + gst,
      capitalisationDate: toDdMmYyyy(form.capitalisationDate),
      usefulLife: Number(selectedUsefulLife?.usefulLife || 0),
      depreciationRate: selectedUsefulLife?.depreciationRate || "",
      residualValue: form.residualValue === "" ? undefined : Number(form.residualValue || 0),
      status: "Active",
      categoryId: selectedGroup?.id || "",
      subCategoryId: selectedItem?.id || "",
      usefulLifeMasterId: selectedUsefulLife?.id || "",
      entity_id: selectedEntityId
    };

    try {
      await fetchJson(addEntityToPath("/fixed-assets/assets", selectedEntityId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      alert("Asset Added");
      navigate("/module/tracker/fixed-assets/register");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to save asset.");
    } finally {
      setSaving(false);
    }
  }

  function updateField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  return (
    <main className="content-area">
      <section className="panel-card">
        <div className="section-head">
          <h1>Add Asset</h1>
          <p className="muted">Create a fixed asset entry.</p>
        </div>

        {isEntityMissing ? <p className="status error">{ENTITY_REQUIRED_MESSAGE}</p> : null}
        {loadingMasters ? <p className="status info">Loading master data...</p> : null}
        {masterError ? <p className="status error">{masterError}</p> : null}

        <form className="stack-form" onSubmit={submitForm}>
          <div className="section-head">
            <h2>Basic Details</h2>
          </div>
          <div className="module-form-grid">
            <label>
              <span className="label-title">Asset No</span>
              <input value={form.assetNo} onChange={(event) => updateField("assetNo", event.target.value)} required />
            </label>
            <label>
              <span className="label-title">Asset Code</span>
              <input value={form.assetCode} onChange={(event) => updateField("assetCode", event.target.value)} required />
            </label>
            <label>
              <span className="label-title">Category</span>
              <select
                value={form.categoryId}
                onChange={(event) => {
                  updateField("categoryId", event.target.value);
                  updateField("subCategoryId", "");
                }}
                required
              >
                <option value="">Select category</option>
                {groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.groupName || "-"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="label-title">Sub Category</span>
              <select
                value={form.subCategoryId}
                onChange={(event) => updateField("subCategoryId", event.target.value)}
                disabled={!form.categoryId}
                required
              >
                <option value="">{form.categoryId ? "Select sub category" : "Select category first"}</option>
                {filteredItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.itemName || "-"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="label-title">Description</span>
              <input value={form.description} onChange={(event) => updateField("description", event.target.value)} required />
            </label>
            <label>
              <span className="label-title">Location</span>
              <input value={form.location} onChange={(event) => updateField("location", event.target.value)} required />
            </label>
            <label>
              <span className="label-title">Person In Charge</span>
              <input value={form.person} onChange={(event) => updateField("person", event.target.value)} required />
            </label>
          </div>

          <div className="section-head">
            <h2>Invoice Details</h2>
          </div>
          <div className="module-form-grid">
            <label>
              <span className="label-title">Supplier Name</span>
              <input value={form.supplier} onChange={(event) => updateField("supplier", event.target.value)} required />
            </label>
            <label>
              <span className="label-title">Invoice Number</span>
              <input value={form.invoiceNo} onChange={(event) => updateField("invoiceNo", event.target.value)} required />
            </label>
            <label>
              <span className="label-title">Invoice Date</span>
              <input
                value={form.invoiceDate}
                onChange={(event) => updateField("invoiceDate", event.target.value)}
                placeholder="dd-mm-yyyy"
                required
              />
            </label>
            <label>
              <span className="label-title">Cost</span>
              <input
                type="number"
                step="0.01"
                value={form.cost}
                onChange={(event) => updateField("cost", event.target.value)}
                required
              />
            </label>
            <label>
              <span className="label-title">GST</span>
              <input
                type="number"
                step="0.01"
                value={form.gst}
                onChange={(event) => updateField("gst", event.target.value)}
                required
              />
            </label>
          </div>

          <div className="section-head">
            <h2>Capitalisation</h2>
          </div>
          <div className="module-form-grid">
            <label>
              <span className="label-title">Capitalisation Date</span>
              <input
                value={form.capitalisationDate}
                onChange={(event) => updateField("capitalisationDate", event.target.value)}
                placeholder="dd-mm-yyyy"
                required
              />
            </label>
            <label>
              <span className="label-title">Useful Life</span>
              <select value={form.usefulLifeId} onChange={(event) => updateField("usefulLifeId", event.target.value)} required>
                <option value="">Select useful life</option>
                {usefulLives.map((life) => (
                  <option key={life.id} value={life.id}>
                    {`${life.name || "-"} (${life.usefulLife || "-"} yrs, ${life.depreciationRate || "-"})`}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="label-title">Residual Value (Optional)</span>
              <input
                type="number"
                step="0.01"
                value={form.residualValue}
                onChange={(event) => updateField("residualValue", event.target.value)}
                placeholder="Defaults to 5% of cost"
              />
            </label>
          </div>

          <div className="form-actions">
            <button type="submit" className="primary-btn module-submit-btn" disabled={saving || isEntityMissing}>
              <Save size={16} />
              {saving ? "Saving..." : "Save Asset"}
            </button>
            <button
              type="button"
              className="outline-btn"
              onClick={() => navigate("/module/tracker/fixed-assets/register")}
              disabled={saving}
            >
              <XCircle size={16} />
              Cancel
            </button>
          </div>
          {error ? <p className="status error">{error}</p> : null}
        </form>
      </section>
    </main>
  );
}
