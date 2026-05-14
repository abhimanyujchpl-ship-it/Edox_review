import { FormEvent, useEffect, useMemo, useState } from "react";
import axios from "axios";

import { MaCard, MaConfirm, MaEmpty, MaModal, MaSkeletonTable } from "../components/master-admin/MaUi";
import { useMaToast } from "../components/master-admin/MaToast";
import { api } from "../lib/api";

const featureDefaults = [
  "document_upload",
  "document_edit",
  "document_share",
  "ai_tools",
  "export",
  "team_collaboration",
  "advanced_templates",
  "storage_limit",
  "max_documents",
  "max_projects",
];

const defaultForm = {
  user_name: "",
  user_email: "",
  workspace_name: "",
  initial_password: "",
  max_collaborators: 5,
  expires_at: "",
  notes: "",
  allowed_features: featureDefaults as string[],
};

export function LicenseList() {
  const { show } = useMaToast();
  const [rows, setRows] = useState<any[]>([]);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<{ id: number; action: "revoke" | "activate" | "delete" } | null>(null);
  const [form, setForm] = useState(defaultForm);

  const load = async () => {
    setLoading(true);
    try {
      const response = await api.get("/master-admin/licenses", { params: { q, status: status || undefined } });
      setRows(response.data || []);
    } catch (error) {
      const msg = axios.isAxiosError(error) ? (error.response?.data?.message || error.response?.data?.detail || error.message) : "Failed to load licenses";
      show(typeof msg === "string" ? msg : "Failed to load licenses", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const stats = useMemo(() => {
    const total = rows.length;
    const active = rows.filter((r) => String(r.status).toLowerCase() === "active").length;
    const revoked = rows.filter((r) => String(r.status).toLowerCase() === "revoked").length;
    const expiringSoon = rows.filter((r) => {
      if (!r.expires_at) return false;
      const diff = new Date(r.expires_at).getTime() - Date.now();
      return diff > 0 && diff < 1000 * 60 * 60 * 24 * 14;
    }).length;
    return { total, active, revoked, expiringSoon };
  }, [rows]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.post("/master-admin/licenses", form);
      setCreateOpen(false);
      setForm(defaultForm);
      show("License created", "success");
      await load();
    } catch (error) {
      const msg = axios.isAxiosError(error) ? (error.response?.data?.message || error.response?.data?.detail || error.message) : "Failed to create license";
      show(typeof msg === "string" ? msg : "Failed to create license", "error");
    }
  };

  const runAction = async () => {
    if (!confirmTarget) return;
    const { id, action } = confirmTarget;
    try {
      if (action === "revoke") await api.patch(`/master-admin/licenses/${id}/revoke`);
      if (action === "activate") await api.patch(`/master-admin/licenses/${id}/activate`);
      if (action === "delete") await api.delete(`/master-admin/licenses/${id}`);
      show(`License ${action}d`, "success");
      setConfirmTarget(null);
      await load();
    } catch (error) {
      const msg = axios.isAxiosError(error) ? (error.response?.data?.message || error.response?.data?.detail || error.message) : "Failed to update license";
      show(typeof msg === "string" ? msg : "Failed to update license", "error");
    }
  };

  return (
    <section className="page">
      <h1 className="page-title">License Management</h1>
      <p className="page-subtitle">Create, activate, revoke, and monitor workspace license access.</p>

      <div className="stats-grid">
        <MaCard title="Total Licenses"><p className="stat-value">{stats.total}</p></MaCard>
        <MaCard title="Active Licenses"><p className="stat-value">{stats.active}</p></MaCard>
        <MaCard title="Revoked Licenses"><p className="stat-value">{stats.revoked}</p></MaCard>
        <MaCard title="Expiring Soon"><p className="stat-value">{stats.expiringSoon}</p></MaCard>
      </div>

      <MaCard title="Licenses" actions={<button onClick={() => setCreateOpen(true)}>Create License</button>}>
        <div className="toolbar-row">
          <input placeholder="Search by license key, email, workspace" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All status</option>
            <option value="active">Active</option>
            <option value="revoked">Revoked</option>
            <option value="inactive">Inactive</option>
          </select>
          <button onClick={load}>Apply</button>
        </div>

        {loading ? (
          <MaSkeletonTable />
        ) : rows.length === 0 ? (
          <MaEmpty title="No licenses found" description="Create your first license or adjust filters." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>License Key</th><th>User</th><th>Workspace</th><th>Status</th><th>Max Collaborators</th><th>Expiry Date</th><th>Initial Password Changed</th><th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.license_key}</td>
                    <td>{r.user_name}<br /><span className="muted-text">{r.user_email}</span></td>
                    <td>{r.workspace_name}</td>
                    <td><span className={`badge ${String(r.status).toLowerCase()}`}>{r.status}</span></td>
                    <td>{r.max_collaborators}</td>
                    <td>{r.expires_at ? new Date(r.expires_at).toLocaleDateString() : "-"}</td>
                    <td>{r.initial_password_changed ? "Yes" : "No"}</td>
                    <td className="actions-cell">
                      <button className="btn-secondary" onClick={() => setConfirmTarget({ id: r.id, action: "activate" })}>Activate</button>
                      <button className="btn-danger" onClick={() => setConfirmTarget({ id: r.id, action: "revoke" })}>Revoke</button>
                      <button className="btn-danger" onClick={() => setConfirmTarget({ id: r.id, action: "delete" })}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </MaCard>

      <MaModal open={createOpen} title="Create License" onClose={() => setCreateOpen(false)}>
        <form onSubmit={submit} className="grid-form">
          <div className="form-field"><label className="field-label">User Name</label><input value={form.user_name} onChange={(e) => setForm({ ...form, user_name: e.target.value })} required /></div>
          <div className="form-field"><label className="field-label">User Email</label><input value={form.user_email} onChange={(e) => setForm({ ...form, user_email: e.target.value })} required /></div>
          <div className="form-field"><label className="field-label">Workspace Name</label><input value={form.workspace_name} onChange={(e) => setForm({ ...form, workspace_name: e.target.value })} required /></div>
          <div className="form-field"><label className="field-label">Initial Edox Password</label><input type="password" value={form.initial_password} onChange={(e) => setForm({ ...form, initial_password: e.target.value })} required /></div>
          <div className="form-field"><label className="field-label">Max Collaborators</label><input type="number" min={1} value={form.max_collaborators} onChange={(e) => setForm({ ...form, max_collaborators: Number(e.target.value) })} required /></div>
          <div className="form-field"><label className="field-label">Expiry Date</label><input type="datetime-local" onChange={(e) => setForm({ ...form, expires_at: new Date(e.target.value).toISOString() })} required /></div>
          <div className="form-field ma-span-2"><label className="field-label">Allowed Features</label><div className="feature-grid">{featureDefaults.map((f) => <label key={f} className="feature-pill"><input type="checkbox" checked={form.allowed_features.includes(f)} onChange={(e) => setForm((prev) => ({ ...prev, allowed_features: e.target.checked ? [...prev.allowed_features, f] : prev.allowed_features.filter((x) => x !== f) }))} />{f}</label>)}</div></div>
          <div className="form-field ma-span-2"><label className="field-label">Notes</label><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
          <div className="ma-actions-row ma-span-2"><button className="btn-secondary" type="button" onClick={() => setCreateOpen(false)}>Cancel</button><button type="submit">Create License</button></div>
        </form>
      </MaModal>

      <MaConfirm
        open={!!confirmTarget}
        title="Confirm Action"
        description="This action will change license accessibility. Do you want to continue?"
        onCancel={() => setConfirmTarget(null)}
        onConfirm={runAction}
        confirmLabel="Yes, continue"
      />
    </section>
  );
}

export const CreateLicense = LicenseList;
export const EditLicense = LicenseList;
