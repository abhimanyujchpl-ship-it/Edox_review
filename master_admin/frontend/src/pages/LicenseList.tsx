import { FormEvent, useEffect, useMemo, useState } from "react";
import axios from "axios";

import { MaCard, MaConfirm, MaEmpty, MaModal, MaSkeletonTable } from "../components/master-admin/MaUi";
import { useMaToast } from "../components/master-admin/MaToast";
import { api } from "../lib/api";
import { EDOX_FEATURES } from "../utils/constants";

type FeatureItem = {
  key: string;
  label: string;
  description: string;
};

type LicenseFormState = {
  user_id: string;
  user_name: string;
  user_email: string;
  username: string;
  initial_password: string;
  confirm_password: string;
  workspace_id: string;
  workspace_name: string;
  max_collaborators: number;
  expires_at: string;
  notes: string;
  status: string;
  allowed_features: string[];
};

const defaultForm = (): LicenseFormState => ({
  user_id: "",
  user_name: "",
  user_email: "",
  username: "",
  initial_password: "",
  confirm_password: "",
  workspace_id: "",
  workspace_name: "",
  max_collaborators: 5,
  expires_at: "",
  notes: "",
  status: "active",
  allowed_features: [],
});

const formatError = (error: unknown, fallback: string) => {
  if (axios.isAxiosError(error)) {
    const message = error.response?.data?.message || error.response?.data?.detail || error.message;
    return typeof message === "string" ? message : fallback;
  }
  return fallback;
};

const toDatetimeLocal = (iso: string) => {
  const date = new Date(iso);
  const tzOffset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - tzOffset).toISOString().slice(0, 16);
};

const parseFeatureKeys = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .filter(([, allowed]) => Boolean(allowed))
      .map(([key]) => key);
  }
  return [];
};

export function LicenseList() {
  const { show } = useMaToast();
  const [rows, setRows] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [features, setFeatures] = useState<FeatureItem[]>([...EDOX_FEATURES]);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [editingLicenseId, setEditingLicenseId] = useState<number | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<{ id: number; action: "revoke" | "activate" | "delete" } | null>(null);
  const [form, setForm] = useState<LicenseFormState>(defaultForm());

  const usingExistingUser = !!form.user_id;
  const usingExistingWorkspace = !!form.workspace_id;

  const load = async () => {
    setLoading(true);
    try {
      const [licenseResponse, userResponse, workspaceResponse, featureResponse] = await Promise.all([
        api.get("/master-admin/licenses", { params: { q: q || undefined, status: statusFilter || undefined } }),
        api.get("/master-admin/users", { params: { status: "active" } }),
        api.get("/master-admin/workspaces"),
        api.get("/master-admin/features"),
      ]);
      setRows(licenseResponse.data || []);
      setUsers(userResponse.data || []);
      setWorkspaces(workspaceResponse.data || []);
      if (Array.isArray(featureResponse.data) && featureResponse.data.length > 0) {
        setFeatures(featureResponse.data);
      } else {
        setFeatures([...EDOX_FEATURES]);
      }
    } catch (error) {
      show(formatError(error, "Failed to load licenses"), "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const resetForm = () => {
    setForm(defaultForm());
    setFormError("");
  };

  const setSelectedUser = (userId: string) => {
    const selected = users.find((user) => String(user.id) === userId);
    setForm((prev) => ({
      ...prev,
      user_id: userId,
      user_name: selected?.full_name || "",
      user_email: selected?.email || "",
      username: selected?.username || "",
      initial_password: "",
      confirm_password: "",
    }));
  };

  const setSelectedWorkspace = (workspaceId: string) => {
    const selected = workspaces.find((workspace) => String(workspace.id) === workspaceId);
    setForm((prev) => ({
      ...prev,
      workspace_id: workspaceId,
      workspace_name: selected?.workspace_name || "",
    }));
  };

  const toggleFeature = (key: string, checked: boolean) => {
    setForm((prev) => ({
      ...prev,
      allowed_features: checked
        ? [...prev.allowed_features, key]
        : prev.allowed_features.filter((featureKey) => featureKey !== key),
    }));
  };

  const validateCreate = () => {
    if (!usingExistingUser) {
      if (!form.user_name.trim()) return "User name is required";
      if (!form.user_email.trim()) return "User email is required";
      if (form.initial_password.length < 8) return "Initial password must be at least 8 characters";
      if (form.initial_password !== form.confirm_password) return "Password and confirm password must match";
    }
    if (!usingExistingWorkspace && !form.workspace_name.trim()) return "Workspace name is required";
    if (!form.expires_at) return "Expiry date is required";
    if (form.max_collaborators < 1) return "Max collaborators must be at least 1";
    return "";
  };

  const buildCreatePayload = () => ({
    user_id: usingExistingUser ? Number(form.user_id) : null,
    user_name: form.user_name.trim() || undefined,
    user_email: form.user_email.trim() || undefined,
    username: form.username.trim() || undefined,
    initial_password: form.initial_password || undefined,
    confirm_password: form.confirm_password || undefined,
    workspace_id: usingExistingWorkspace ? Number(form.workspace_id) : null,
    workspace_name: form.workspace_name.trim() || undefined,
    max_collaborators: Number(form.max_collaborators),
    expires_at: new Date(form.expires_at).toISOString(),
    notes: form.notes.trim() || undefined,
    status: form.status,
    allowed_features: form.allowed_features,
  });

  const submitCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const validationError = validateCreate();
    if (validationError) {
      setFormError(validationError);
      return;
    }
    setSubmitting(true);
    setFormError("");
    try {
      await api.post("/master-admin/licenses", buildCreatePayload());
      show("License created successfully", "success");
      setCreateOpen(false);
      resetForm();
      await load();
    } catch (error) {
      setFormError(formatError(error, "Failed to create license"));
      show(formatError(error, "Failed to create license"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const openEdit = async (licenseId: number) => {
    setSubmitting(true);
    try {
      const response = await api.get(`/master-admin/licenses/${licenseId}`);
      const license = response.data || {};
      setEditingLicenseId(licenseId);
      setForm({
        user_id: license.user_id ? String(license.user_id) : "",
        user_name: license.user_name || "",
        user_email: license.user_email || "",
        username: "",
        initial_password: "",
        confirm_password: "",
        workspace_id: license.workspace_id ? String(license.workspace_id) : "",
        workspace_name: license.workspace_name || "",
        max_collaborators: Number(license.max_collaborators || 1),
        expires_at: license.expires_at ? toDatetimeLocal(license.expires_at) : "",
        notes: license.notes || "",
        status: license.status || "active",
        allowed_features: parseFeatureKeys(license.allowed_features),
      });
      setFormError("");
      setEditOpen(true);
    } catch (error) {
      show(formatError(error, "Failed to load license details"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const submitEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingLicenseId || submitting) return;
    if (!form.expires_at) {
      setFormError("Expiry date is required");
      return;
    }
    setSubmitting(true);
    setFormError("");
    try {
      await api.patch(`/master-admin/licenses/${editingLicenseId}`, {
        user_id: form.user_id ? Number(form.user_id) : null,
        workspace_id: form.workspace_id ? Number(form.workspace_id) : null,
        status: form.status,
        max_collaborators: Number(form.max_collaborators),
        allowed_features: form.allowed_features,
        expires_at: new Date(form.expires_at).toISOString(),
        notes: form.notes.trim() || null,
      });
      show("License updated successfully", "success");
      setEditOpen(false);
      setEditingLicenseId(null);
      resetForm();
      await load();
    } catch (error) {
      setFormError(formatError(error, "Failed to update license"));
      show(formatError(error, "Failed to update license"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const runAction = async () => {
    if (!confirmTarget) return;
    const { id, action } = confirmTarget;
    try {
      if (action === "revoke") await api.patch(`/master-admin/licenses/${id}/revoke`);
      if (action === "activate") await api.patch(`/master-admin/licenses/${id}/activate`);
      if (action === "delete") await api.delete(`/master-admin/licenses/${id}`);
      show(`License ${action}d successfully`, "success");
      setConfirmTarget(null);
      await load();
    } catch (error) {
      show(formatError(error, "Failed to update license"), "error");
    }
  };

  const stats = useMemo(() => {
    const total = rows.length;
    const active = rows.filter((row) => String(row.status).toLowerCase() === "active").length;
    const revoked = rows.filter((row) => String(row.status).toLowerCase() === "revoked").length;
    const expiringSoon = rows.filter((row) => {
      if (!row.expires_at) return false;
      const diff = new Date(row.expires_at).getTime() - Date.now();
      return diff > 0 && diff <= 1000 * 60 * 60 * 24 * 14;
    }).length;
    return { total, active, revoked, expiringSoon };
  }, [rows]);

  return (
    <section className="page">
      <h1 className="page-title">License Management</h1>
      <p className="page-subtitle">Manage license status, workspace limits, expiry, and exact module access.</p>

      <div className="stats-grid">
        <MaCard title="Total Licenses"><p className="stat-value">{stats.total}</p></MaCard>
        <MaCard title="Active Licenses"><p className="stat-value">{stats.active}</p></MaCard>
        <MaCard title="Revoked Licenses"><p className="stat-value">{stats.revoked}</p></MaCard>
        <MaCard title="Expiring Soon"><p className="stat-value">{stats.expiringSoon}</p></MaCard>
      </div>

      <MaCard title="Licenses" actions={<button type="button" onClick={() => { resetForm(); setCreateOpen(true); }}>Create License</button>}>
        <div className="toolbar-row">
          <input placeholder="Search license, user, workspace" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="revoked">Revoked</option>
            <option value="expired">Expired</option>
          </select>
          <button type="button" onClick={load}>Apply</button>
        </div>

        {loading ? (
          <MaSkeletonTable />
        ) : rows.length === 0 ? (
          <MaEmpty title="No licenses found" description="Create a license or adjust filters." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>License Key</th>
                  <th>User</th>
                  <th>Workspace</th>
                  <th>Status</th>
                  <th>Collaborators</th>
                  <th>Expiry</th>
                  <th>Allowed Features</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.license_key}</td>
                    <td>{row.user_name}<br /><span className="muted-text">{row.user_email}</span></td>
                    <td>{row.workspace_name}</td>
                    <td><span className={`badge ${String(row.status).toLowerCase()}`}>{row.status}</span></td>
                    <td>{row.max_collaborators}</td>
                    <td>{row.expires_at ? new Date(row.expires_at).toLocaleDateString() : "-"}</td>
                    <td>{parseFeatureKeys(row.allowed_features).join(", ") || "None"}</td>
                    <td className="actions-cell">
                      <button className="btn-secondary" type="button" onClick={() => openEdit(row.id)}>Edit</button>
                      <button className="btn-secondary" type="button" onClick={() => setConfirmTarget({ id: row.id, action: "activate" })}>Activate</button>
                      <button className="btn-danger" type="button" onClick={() => setConfirmTarget({ id: row.id, action: "revoke" })}>Revoke</button>
                      <button className="btn-danger" type="button" onClick={() => setConfirmTarget({ id: row.id, action: "delete" })}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </MaCard>

      <MaModal open={createOpen} title="Create License" onClose={() => { if (!submitting) setCreateOpen(false); }}>
        <form onSubmit={submitCreate} className="grid-form">
          <div className="form-field">
            <label className="field-label">Select Existing User (Optional)</label>
            <select value={form.user_id} onChange={(e) => setSelectedUser(e.target.value)}>
              <option value="">Create New User</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.full_name} ({user.email})
                </option>
              ))}
            </select>
          </div>
          <div className="form-field"><label className="field-label">User Name</label><input value={form.user_name} onChange={(e) => setForm({ ...form, user_name: e.target.value })} required={!usingExistingUser} /></div>
          <div className="form-field"><label className="field-label">User Email</label><input type="email" value={form.user_email} onChange={(e) => setForm({ ...form, user_email: e.target.value })} required={!usingExistingUser} /></div>
          <div className="form-field"><label className="field-label">Username / Login Identifier</label><input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></div>
          <div className="form-field"><label className="field-label">Initial Password</label><input type="password" value={form.initial_password} onChange={(e) => setForm({ ...form, initial_password: e.target.value })} required={!usingExistingUser} /></div>
          <div className="form-field"><label className="field-label">Confirm Password</label><input type="password" value={form.confirm_password} onChange={(e) => setForm({ ...form, confirm_password: e.target.value })} required={!usingExistingUser} /></div>

          <div className="form-field">
            <label className="field-label">Select Existing Workspace (Optional)</label>
            <select value={form.workspace_id} onChange={(e) => setSelectedWorkspace(e.target.value)}>
              <option value="">Create New Workspace</option>
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.workspace_name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field"><label className="field-label">Workspace Name</label><input value={form.workspace_name} onChange={(e) => setForm({ ...form, workspace_name: e.target.value })} required={!usingExistingWorkspace} /></div>
          <div className="form-field"><label className="field-label">Max Collaborators</label><input type="number" min={1} value={form.max_collaborators} onChange={(e) => setForm({ ...form, max_collaborators: Number(e.target.value) })} required /></div>
          <div className="form-field"><label className="field-label">Expiry Date</label><input type="datetime-local" value={form.expires_at} onChange={(e) => setForm({ ...form, expires_at: e.target.value })} required /></div>
          <div className="form-field"><label className="field-label">Status</label><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option><option value="revoked">Revoked</option></select></div>
          <div className="form-field ma-span-2"><label className="field-label">Notes</label><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
          <div className="form-field ma-span-2">
            <h3 className="section-title">Allowed Edox Features</h3>
            <div className="feature-grid">
              {features.map((feature) => (
                <label key={feature.key} className="feature-pill" title={feature.description}>
                  <input
                    type="checkbox"
                    checked={form.allowed_features.includes(feature.key)}
                    onChange={(e) => toggleFeature(feature.key, e.target.checked)}
                  />
                  {feature.label}
                </label>
              ))}
            </div>
          </div>
          {formError ? <p className="error ma-span-2">{formError}</p> : null}
          <div className="ma-actions-row ma-span-2">
            <button className="btn-secondary" type="button" onClick={() => setCreateOpen(false)} disabled={submitting}>Cancel</button>
            <button type="submit" disabled={submitting}>{submitting ? "Creating..." : "Create License"}</button>
          </div>
        </form>
      </MaModal>

      <MaModal open={editOpen} title="Edit License" onClose={() => { if (!submitting) setEditOpen(false); }}>
        <form onSubmit={submitEdit} className="grid-form">
          <div className="form-field">
            <label className="field-label">User</label>
            <select value={form.user_id} onChange={(e) => setSelectedUser(e.target.value)} required>
              <option value="">Select user</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.full_name} ({user.email})
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label className="field-label">Workspace</label>
            <select value={form.workspace_id} onChange={(e) => setSelectedWorkspace(e.target.value)} required>
              <option value="">Select workspace</option>
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.workspace_name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field"><label className="field-label">Max Collaborators</label><input type="number" min={1} value={form.max_collaborators} onChange={(e) => setForm({ ...form, max_collaborators: Number(e.target.value) })} required /></div>
          <div className="form-field"><label className="field-label">Expiry Date</label><input type="datetime-local" value={form.expires_at} onChange={(e) => setForm({ ...form, expires_at: e.target.value })} required /></div>
          <div className="form-field"><label className="field-label">Status</label><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option><option value="revoked">Revoked</option><option value="expired">Expired</option></select></div>
          <div className="form-field ma-span-2"><label className="field-label">Notes</label><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
          <div className="form-field ma-span-2">
            <h3 className="section-title">Allowed Edox Features</h3>
            <div className="feature-grid">
              {features.map((feature) => (
                <label key={feature.key} className="feature-pill" title={feature.description}>
                  <input
                    type="checkbox"
                    checked={form.allowed_features.includes(feature.key)}
                    onChange={(e) => toggleFeature(feature.key, e.target.checked)}
                  />
                  {feature.label}
                </label>
              ))}
            </div>
          </div>
          {formError ? <p className="error ma-span-2">{formError}</p> : null}
          <div className="ma-actions-row ma-span-2">
            <button className="btn-secondary" type="button" onClick={() => setEditOpen(false)} disabled={submitting}>Cancel</button>
            <button type="submit" disabled={submitting}>{submitting ? "Saving..." : "Save License"}</button>
          </div>
        </form>
      </MaModal>

      <MaConfirm
        open={!!confirmTarget}
        title="Confirm License Action"
        description="This action will update license availability. Do you want to continue?"
        onCancel={() => setConfirmTarget(null)}
        onConfirm={runAction}
        confirmLabel="Yes, continue"
      />
    </section>
  );
}

export const CreateLicense = LicenseList;
export const EditLicense = LicenseList;
