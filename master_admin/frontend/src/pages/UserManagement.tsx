import { FormEvent, useEffect, useState } from "react";
import axios from "axios";

import { MaCard, MaEmpty, MaModal, MaSkeletonTable } from "../components/master-admin/MaUi";
import { useMaToast } from "../components/master-admin/MaToast";
import { api } from "../lib/api";

export function UserManagement() {
  const { show } = useMaToast();
  const [rows, setRows] = useState<any[]>([]);
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [licenses, setLicenses] = useState<any[]>([]);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [form, setForm] = useState({
    username: "",
    full_name: "",
    email: "",
    password: "",
    role: "USER",
    status: "active",
    workspace_id: "",
    license_id: "",
    allowed_features: [] as string[],
  });
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; full_name?: string; email?: string; password?: string }>({});

  const resetForm = () => {
    setForm({ username: "", full_name: "", email: "", password: "", role: "USER", status: "active", workspace_id: "", license_id: "", allowed_features: [] });
    setFieldErrors({});
    setFormError("");
  };

  const closeModal = () => {
    if (submitting) return;
    setOpen(false);
    resetForm();
  };

  const validateForm = () => {
    const errors: { username?: string; full_name?: string; email?: string; password?: string } = {};
    if (form.username.trim() && form.username.trim().length < 2) errors.username = "Username must be at least 2 characters";
    if (!form.full_name.trim()) errors.full_name = "Full name is required";
    if (!form.email.trim()) {
      errors.email = "Email is required";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      errors.email = "Enter a valid email";
    }
    if (!form.password) {
      errors.password = "Password is required";
    } else if (form.password.length < 8) {
      errors.password = "Password must be at least 8 characters";
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const load = async () => {
    setLoading(true);
    try {
      const [usersResponse, workspaceResponse, licenseResponse] = await Promise.all([
        api.get("/master-admin/users", { params: { q } }),
        api.get("/master-admin/workspaces"),
        api.get("/master-admin/licenses"),
      ]);
      setRows(usersResponse.data || []);
      setWorkspaces(workspaceResponse.data || []);
      setLicenses(licenseResponse.data || []);
    } catch (error) {
      const message = axios.isAxiosError(error) ? (error.response?.data?.detail || error.message) : "Failed to load users";
      show(typeof message === "string" ? message : "Failed to load users", "error");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError("");
    if (!validateForm()) return;

    setSubmitting(true);
    try {
      const payload = {
        name: form.full_name.trim(),
        username: form.username.trim() || undefined,
        full_name: form.full_name.trim(),
        email: form.email.trim(),
        password: form.password,
        role: form.role,
        status: form.status,
        workspaceId: form.workspace_id ? Number(form.workspace_id) : null,
        licenseId: form.license_id ? Number(form.license_id) : null,
        allowedFeatures: form.allowed_features,
      };
      const response = await api.post("/master-admin/users", payload);
      const message = response.data?.message || "User created successfully";
      show(message, "success");
      setOpen(false);
      resetForm();
      await load();
    } catch (error) {
      const message = axios.isAxiosError(error)
        ? (error.response?.data?.message || error.response?.data?.detail || error.message)
        : "Failed to create user";
      const readable = typeof message === "string" ? message : "Failed to create user";
      setFormError(readable);
      show(readable, "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="page">
      <h1 className="page-title">User Management</h1>
      <p className="page-subtitle">Create and manage user profiles, roles, and access.</p>

      <MaCard title="Users" actions={<button type="button" onClick={() => setOpen(true)}>Create User</button>}>
        <div className="toolbar-row"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search users" /><button onClick={load}>Search</button></div>
        {loading ? <MaSkeletonTable /> : rows.length === 0 ? <MaEmpty title="No users found" description="Create users or change your search." /> : (
          <div className="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td>{r.full_name}</td><td>{r.email}</td><td>{r.role}</td><td><span className={`badge ${r.is_active ? "active" : "inactive"}`}>{r.is_active ? "Active" : "Inactive"}</span></td></tr>)}</tbody></table></div>
        )}
      </MaCard>

      <MaModal open={open} title="Create User" onClose={closeModal}>
        <form onSubmit={submit} className="grid-form">
          <div className="form-field"><label className="field-label">Username</label><input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />{fieldErrors.username ? <span className="error">{fieldErrors.username}</span> : null}</div>
          <div className="form-field"><label className="field-label">Full Name</label><input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required />{fieldErrors.full_name ? <span className="error">{fieldErrors.full_name}</span> : null}</div>
          <div className="form-field"><label className="field-label">Email</label><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />{fieldErrors.email ? <span className="error">{fieldErrors.email}</span> : null}</div>
          <div className="form-field"><label className="field-label">Password</label><input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />{fieldErrors.password ? <span className="error">{fieldErrors.password}</span> : null}</div>
          <div className="form-field"><label className="field-label">Role</label><select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}><option>USER</option><option>ADMIN</option></select></div>
          <div className="form-field"><label className="field-label">Status</label><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option></select></div>
          <div className="form-field"><label className="field-label">Workspace (Optional)</label><select value={form.workspace_id} onChange={(e) => setForm({ ...form, workspace_id: e.target.value })}><option value="">None</option>{workspaces.map((w) => <option key={w.id} value={w.id}>{w.workspace_name}</option>)}</select></div>
          <div className="form-field"><label className="field-label">License (Optional)</label><select value={form.license_id} onChange={(e) => setForm({ ...form, license_id: e.target.value })}><option value="">None</option>{licenses.map((l) => <option key={l.id} value={l.id}>{l.license_key}</option>)}</select></div>
          {formError ? <p className="error ma-span-2">{formError}</p> : null}
          <div className="ma-actions-row ma-span-2"><button className="btn-secondary" type="button" onClick={closeModal} disabled={submitting}>Cancel</button><button type="submit" disabled={submitting}>{submitting ? "Creating..." : "Create User"}</button></div>
        </form>
      </MaModal>
    </section>
  );
}
