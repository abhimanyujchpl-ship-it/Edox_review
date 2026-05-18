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

type UserFormState = {
  username: string;
  full_name: string;
  email: string;
  password: string;
  confirm_password: string;
  role: string;
  status: "active" | "inactive";
  workspace_id: string;
  license_id: string;
  allowed_features: string[];
};

const defaultForm = (): UserFormState => ({
  username: "",
  full_name: "",
  email: "",
  password: "",
  confirm_password: "",
  role: "USER",
  status: "active",
  workspace_id: "",
  license_id: "",
  allowed_features: [],
});

const formatError = (error: unknown, fallback: string) => {
  if (axios.isAxiosError(error)) {
    const message = error.response?.data?.message || error.response?.data?.detail || error.message;
    return typeof message === "string" ? message : fallback;
  }
  return fallback;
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

export function UserManagement() {
  const { show } = useMaToast();
  const [rows, setRows] = useState<any[]>([]);
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [licenses, setLicenses] = useState<any[]>([]);
  const [features, setFeatures] = useState<FeatureItem[]>([...EDOX_FEATURES]);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [licenseFilter, setLicenseFilter] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [editUserId, setEditUserId] = useState<number | null>(null);
  const [form, setForm] = useState<UserFormState>(defaultForm());

  const activeLicenseOptions = useMemo(() => licenses.filter((row) => row.is_active !== false), [licenses]);

  const load = async () => {
    setLoading(true);
    try {
      const [usersResponse, workspaceResponse, licenseResponse, featureResponse] = await Promise.all([
        api.get("/master-admin/users", {
          params: {
            q: q || undefined,
            status: statusFilter || undefined,
            role: roleFilter || undefined,
            license_id: licenseFilter ? Number(licenseFilter) : undefined,
          },
        }),
        api.get("/master-admin/workspaces"),
        api.get("/master-admin/licenses"),
        api.get("/master-admin/features"),
      ]);
      setRows(usersResponse.data || []);
      setWorkspaces(workspaceResponse.data || []);
      setLicenses(licenseResponse.data || []);
      if (Array.isArray(featureResponse.data) && featureResponse.data.length > 0) {
        setFeatures(featureResponse.data);
      } else {
        setFeatures([...EDOX_FEATURES]);
      }
    } catch (error) {
      show(formatError(error, "Failed to load user data"), "error");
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

  const toggleFeature = (key: string, checked: boolean) => {
    setForm((prev) => ({
      ...prev,
      allowed_features: checked
        ? [...prev.allowed_features, key]
        : prev.allowed_features.filter((featureKey) => featureKey !== key),
    }));
  };

  const validateForm = (isEdit: boolean) => {
    if (!form.full_name.trim()) return "Name is required";
    if (!form.email.trim()) return "Email is required";
    if (!isEdit || form.password) {
      if (form.password.length < 8) return "Password must be at least 8 characters";
      if (form.password !== form.confirm_password) return "Password and confirm password must match";
    }
    return "";
  };

  const buildPayload = (isEdit: boolean) => {
    const payload: Record<string, unknown> = {
      username: form.username.trim() || undefined,
      full_name: form.full_name.trim(),
      email: form.email.trim(),
      role: form.role,
      status: form.status,
      workspace_id: form.workspace_id ? Number(form.workspace_id) : null,
      license_id: form.license_id ? Number(form.license_id) : null,
      allowed_features: form.allowed_features,
    };
    if (!isEdit || form.password) {
      payload.password = form.password;
      payload.confirm_password = form.confirm_password;
    }
    return payload;
  };

  const submitCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const validationError = validateForm(false);
    if (validationError) {
      setFormError(validationError);
      return;
    }
    setSubmitting(true);
    setFormError("");
    try {
      await api.post("/master-admin/users", buildPayload(false));
      show("User created successfully", "success");
      setCreateOpen(false);
      resetForm();
      await load();
    } catch (error) {
      setFormError(formatError(error, "Failed to create user"));
      show(formatError(error, "Failed to create user"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const openEdit = async (userId: number) => {
    setSubmitting(true);
    try {
      const response = await api.get(`/master-admin/users/${userId}`);
      const user = response.data || {};
      setEditUserId(userId);
      setForm({
        username: user.username || "",
        full_name: user.full_name || "",
        email: user.email || "",
        password: "",
        confirm_password: "",
        role: user.role || "USER",
        status: user.is_active ? "active" : "inactive",
        workspace_id: user.workspace_links?.[0]?.workspace_id ? String(user.workspace_links[0].workspace_id) : "",
        license_id: user.licenses?.[0]?.id ? String(user.licenses[0].id) : "",
        allowed_features: parseFeatureKeys(user.allowed_features),
      });
      setFormError("");
      setEditOpen(true);
    } catch (error) {
      show(formatError(error, "Failed to load user details"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const submitEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || !editUserId) return;
    const validationError = validateForm(true);
    if (validationError) {
      setFormError(validationError);
      return;
    }
    setSubmitting(true);
    setFormError("");
    try {
      await api.patch(`/master-admin/users/${editUserId}`, buildPayload(true));
      show("User updated successfully", "success");
      setEditOpen(false);
      setEditUserId(null);
      resetForm();
      await load();
    } catch (error) {
      setFormError(formatError(error, "Failed to update user"));
      show(formatError(error, "Failed to update user"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const setUserStatus = async (user: any, status: "active" | "inactive") => {
    try {
      await api.patch(`/master-admin/users/${user.id}`, { status });
      show(`User ${status === "active" ? "enabled" : "disabled"} successfully`, "success");
      await load();
    } catch (error) {
      show(formatError(error, "Failed to update user status"), "error");
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.delete(`/master-admin/users/${deleteTarget.id}`);
      show("User deactivated successfully", "success");
      setDeleteTarget(null);
      await load();
    } catch (error) {
      show(formatError(error, "Failed to deactivate user"), "error");
    }
  };

  return (
    <section className="page">
      <h1 className="page-title">User Management</h1>
      <p className="page-subtitle">Create, edit, deactivate, and control exact Edox feature access per user.</p>

      <MaCard title="Users" actions={<button type="button" onClick={() => { resetForm(); setCreateOpen(true); }}>Create User</button>}>
        <div className="toolbar-row">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, username" />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
          <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
            <option value="">All Roles</option>
            <option value="USER">USER</option>
            <option value="ADMIN">ADMIN</option>
            <option value="MASTER_ADMIN">MASTER_ADMIN</option>
          </select>
          <select value={licenseFilter} onChange={(e) => setLicenseFilter(e.target.value)}>
            <option value="">All Licenses</option>
            {activeLicenseOptions.map((license) => (
              <option key={license.id} value={license.id}>
                {license.license_key}
              </option>
            ))}
          </select>
          <button type="button" onClick={load}>Apply</button>
        </div>

        {loading ? (
          <MaSkeletonTable />
        ) : rows.length === 0 ? (
          <MaEmpty title="No users found" description="Create users or adjust filters." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Username</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Allowed Features</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const rowFeatures = parseFeatureKeys(row.allowed_features);
                  return (
                    <tr key={row.id}>
                      <td>{row.full_name}</td>
                      <td>{row.username}</td>
                      <td>{row.email}</td>
                      <td>{row.role}</td>
                      <td>
                        <span className={`badge ${row.is_active ? "active" : "inactive"}`}>
                          {row.is_active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td>{rowFeatures.length ? rowFeatures.join(", ") : "None"}</td>
                      <td className="actions-cell">
                        <button className="btn-secondary" type="button" onClick={() => openEdit(row.id)}>Edit</button>
                        {row.is_active ? (
                          <button className="btn-secondary" type="button" onClick={() => setUserStatus(row, "inactive")}>Disable</button>
                        ) : (
                          <button className="btn-secondary" type="button" onClick={() => setUserStatus(row, "active")}>Enable</button>
                        )}
                        <button className="btn-danger" type="button" onClick={() => setDeleteTarget(row)}>Delete</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </MaCard>

      <MaModal open={createOpen} title="Create User" onClose={() => { if (!submitting) setCreateOpen(false); }}>
        <form onSubmit={submitCreate} className="grid-form">
          <div className="form-field"><label className="field-label">Name</label><input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required /></div>
          <div className="form-field"><label className="field-label">Email</label><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></div>
          <div className="form-field"><label className="field-label">Username / Login Identifier</label><input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></div>
          <div className="form-field"><label className="field-label">Initial Password</label><input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required /></div>
          <div className="form-field"><label className="field-label">Confirm Password</label><input type="password" value={form.confirm_password} onChange={(e) => setForm({ ...form, confirm_password: e.target.value })} required /></div>
          <div className="form-field"><label className="field-label">Role</label><select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}><option value="USER">USER</option><option value="ADMIN">ADMIN</option><option value="MASTER_ADMIN">MASTER_ADMIN</option></select></div>
          <div className="form-field"><label className="field-label">Status</label><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as "active" | "inactive" })}><option value="active">Active</option><option value="inactive">Inactive</option></select></div>
          <div className="form-field"><label className="field-label">Workspace</label><select value={form.workspace_id} onChange={(e) => setForm({ ...form, workspace_id: e.target.value })}><option value="">None</option>{workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.workspace_name}</option>)}</select></div>
          <div className="form-field"><label className="field-label">License</label><select value={form.license_id} onChange={(e) => setForm({ ...form, license_id: e.target.value })}><option value="">None</option>{licenses.map((license) => <option key={license.id} value={license.id}>{license.license_key}</option>)}</select></div>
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
            <button type="submit" disabled={submitting}>{submitting ? "Creating..." : "Create User"}</button>
          </div>
        </form>
      </MaModal>

      <MaModal open={editOpen} title="Edit User" onClose={() => { if (!submitting) setEditOpen(false); }}>
        <form onSubmit={submitEdit} className="grid-form">
          <div className="form-field"><label className="field-label">Name</label><input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required /></div>
          <div className="form-field"><label className="field-label">Email</label><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></div>
          <div className="form-field"><label className="field-label">Username / Login Identifier</label><input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></div>
          <div className="form-field"><label className="field-label">New Password (Optional)</label><input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
          <div className="form-field"><label className="field-label">Confirm Password</label><input type="password" value={form.confirm_password} onChange={(e) => setForm({ ...form, confirm_password: e.target.value })} /></div>
          <div className="form-field"><label className="field-label">Role</label><select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}><option value="USER">USER</option><option value="ADMIN">ADMIN</option><option value="MASTER_ADMIN">MASTER_ADMIN</option></select></div>
          <div className="form-field"><label className="field-label">Status</label><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as "active" | "inactive" })}><option value="active">Active</option><option value="inactive">Inactive</option></select></div>
          <div className="form-field"><label className="field-label">Workspace</label><select value={form.workspace_id} onChange={(e) => setForm({ ...form, workspace_id: e.target.value })}><option value="">None</option>{workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.workspace_name}</option>)}</select></div>
          <div className="form-field"><label className="field-label">License</label><select value={form.license_id} onChange={(e) => setForm({ ...form, license_id: e.target.value })}><option value="">None</option>{licenses.map((license) => <option key={license.id} value={license.id}>{license.license_key}</option>)}</select></div>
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
            <button type="submit" disabled={submitting}>{submitting ? "Saving..." : "Save User"}</button>
          </div>
        </form>
      </MaModal>

      <MaConfirm
        open={!!deleteTarget}
        title="Confirm User Deactivation"
        description="This will deactivate the selected user. Do you want to continue?"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        confirmLabel="Yes, deactivate"
      />
    </section>
  );
}
