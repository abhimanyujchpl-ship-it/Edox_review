import { FormEvent, useEffect, useState } from "react";
import axios from "axios";

import { MaCard, MaEmpty, MaModal, MaSkeletonTable } from "../components/master-admin/MaUi";
import { useMaToast } from "../components/master-admin/MaToast";
import { api } from "../lib/api";

const formatError = (error: unknown, fallback: string) => {
  if (axios.isAxiosError(error)) {
    const message = error.response?.data?.message || error.response?.data?.detail || error.message;
    return typeof message === "string" ? message : fallback;
  }
  return fallback;
};

export function WorkspaceManagement() {
  const { show } = useMaToast();
  const [rows, setRows] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [selectedDetails, setSelectedDetails] = useState<any | null>(null);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [createForm, setCreateForm] = useState({ workspace_name: "", owner_user_id: "", is_active: true });
  const [editForm, setEditForm] = useState({ id: 0, workspace_name: "", owner_user_id: "", is_active: true });
  const [addUserForm, setAddUserForm] = useState({ user_id: "", role: "member" });
  const [formError, setFormError] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const [workspaceResponse, userResponse] = await Promise.all([
        api.get("/master-admin/workspaces", {
          params: {
            q: q || undefined,
            status: statusFilter || undefined,
          },
        }),
        api.get("/master-admin/users", { params: { status: "active" } }),
      ]);
      setRows(workspaceResponse.data || []);
      setUsers(userResponse.data || []);
    } catch (error) {
      show(formatError(error, "Failed to load workspace data"), "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const loadDetails = async (workspaceId: number) => {
    setSubmitting(true);
    try {
      const response = await api.get(`/master-admin/workspaces/${workspaceId}`);
      setSelectedDetails(response.data || null);
      setAddUserForm({ user_id: "", role: "member" });
      setDetailsOpen(true);
    } catch (error) {
      show(formatError(error, "Failed to load workspace details"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const submitCreate = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFormError("");
    try {
      await api.post("/master-admin/workspaces", {
        workspace_name: createForm.workspace_name,
        owner_user_id: createForm.owner_user_id ? Number(createForm.owner_user_id) : null,
        is_active: createForm.is_active,
      });
      show("Workspace created successfully", "success");
      setCreateOpen(false);
      setCreateForm({ workspace_name: "", owner_user_id: "", is_active: true });
      await load();
    } catch (error) {
      const message = formatError(error, "Failed to create workspace");
      setFormError(message);
      show(message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const openEdit = (row: any) => {
    const owner = users.find((user) => user.username === row.owner_username);
    setEditForm({
      id: row.id,
      workspace_name: row.workspace_name,
      owner_user_id: owner?.id ? String(owner.id) : "",
      is_active: !!row.is_active,
    });
    setFormError("");
    setEditOpen(true);
  };

  const submitEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editForm.id) return;
    setSubmitting(true);
    setFormError("");
    try {
      await api.patch(`/master-admin/workspaces/${editForm.id}`, {
        workspace_name: editForm.workspace_name,
        owner_user_id: editForm.owner_user_id ? Number(editForm.owner_user_id) : null,
        is_active: editForm.is_active,
      });
      show("Workspace updated successfully", "success");
      setEditOpen(false);
      await load();
    } catch (error) {
      const message = formatError(error, "Failed to update workspace");
      setFormError(message);
      show(message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const toggleWorkspaceStatus = async (row: any) => {
    try {
      await api.patch(`/master-admin/workspaces/${row.id}`, { is_active: !row.is_active });
      show(`Workspace ${row.is_active ? "disabled" : "enabled"} successfully`, "success");
      await load();
    } catch (error) {
      show(formatError(error, "Failed to update workspace status"), "error");
    }
  };

  const addUserToWorkspace = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedDetails?.id || !addUserForm.user_id) return;
    setSubmitting(true);
    try {
      await api.post(`/master-admin/workspaces/${selectedDetails.id}/users`, {
        user_id: Number(addUserForm.user_id),
        role: addUserForm.role,
      });
      show("User added to workspace", "success");
      await loadDetails(selectedDetails.id);
      await load();
    } catch (error) {
      show(formatError(error, "Failed to add user to workspace"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const removeUserFromWorkspace = async (userId: number) => {
    if (!selectedDetails?.id) return;
    setSubmitting(true);
    try {
      await api.delete(`/master-admin/workspaces/${selectedDetails.id}/users/${userId}`);
      show("User removed from workspace", "success");
      await loadDetails(selectedDetails.id);
      await load();
    } catch (error) {
      show(formatError(error, "Failed to remove user"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="page">
      <h1 className="page-title">Workspace Management</h1>
      <p className="page-subtitle">Manage workspace ownership, linked license details, and collaborator assignments.</p>

      <MaCard title="Workspaces" actions={<button type="button" onClick={() => setCreateOpen(true)}>Create Workspace</button>}>
        <div className="toolbar-row">
          <input placeholder="Search workspace or owner" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
          <button type="button" onClick={load}>Apply</button>
        </div>

        {loading ? (
          <MaSkeletonTable />
        ) : rows.length === 0 ? (
          <MaEmpty title="No workspaces found" description="Create a workspace to begin." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Workspace</th>
                  <th>Owner</th>
                  <th>Status</th>
                  <th>Linked License</th>
                  <th>Collaborator Limit</th>
                  <th>Members</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.workspace_name}</td>
                    <td>{row.owner_username || "-"}</td>
                    <td><span className={`badge ${row.is_active ? "active" : "inactive"}`}>{row.is_active ? "Active" : "Inactive"}</span></td>
                    <td>{row.linked_license_key || "-"}</td>
                    <td>{row.collaborator_limit ?? "-"}</td>
                    <td>{row.member_count}</td>
                    <td className="actions-cell">
                      <button className="btn-secondary" type="button" onClick={() => loadDetails(row.id)}>View</button>
                      <button className="btn-secondary" type="button" onClick={() => openEdit(row)}>Edit</button>
                      <button className="btn-secondary" type="button" onClick={() => toggleWorkspaceStatus(row)}>{row.is_active ? "Disable" : "Enable"}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </MaCard>

      <MaModal open={createOpen} title="Create Workspace" onClose={() => { if (!submitting) setCreateOpen(false); }}>
        <form onSubmit={submitCreate} className="grid-form">
          <div className="form-field"><label className="field-label">Workspace Name</label><input value={createForm.workspace_name} onChange={(e) => setCreateForm({ ...createForm, workspace_name: e.target.value })} required /></div>
          <div className="form-field">
            <label className="field-label">Owner</label>
            <select value={createForm.owner_user_id} onChange={(e) => setCreateForm({ ...createForm, owner_user_id: e.target.value })}>
              <option value="">Select owner</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.full_name} ({user.email})
                </option>
              ))}
            </select>
          </div>
          <div className="form-field"><label className="field-label">Status</label><select value={createForm.is_active ? "active" : "inactive"} onChange={(e) => setCreateForm({ ...createForm, is_active: e.target.value === "active" })}><option value="active">Active</option><option value="inactive">Inactive</option></select></div>
          {formError ? <p className="error ma-span-2">{formError}</p> : null}
          <div className="ma-actions-row ma-span-2">
            <button className="btn-secondary" type="button" onClick={() => setCreateOpen(false)} disabled={submitting}>Cancel</button>
            <button type="submit" disabled={submitting}>{submitting ? "Creating..." : "Create Workspace"}</button>
          </div>
        </form>
      </MaModal>

      <MaModal open={editOpen} title="Edit Workspace" onClose={() => { if (!submitting) setEditOpen(false); }}>
        <form onSubmit={submitEdit} className="grid-form">
          <div className="form-field"><label className="field-label">Workspace Name</label><input value={editForm.workspace_name} onChange={(e) => setEditForm({ ...editForm, workspace_name: e.target.value })} required /></div>
          <div className="form-field">
            <label className="field-label">Owner</label>
            <select value={editForm.owner_user_id} onChange={(e) => setEditForm({ ...editForm, owner_user_id: e.target.value })}>
              <option value="">Select owner</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.full_name} ({user.email})
                </option>
              ))}
            </select>
          </div>
          <div className="form-field"><label className="field-label">Status</label><select value={editForm.is_active ? "active" : "inactive"} onChange={(e) => setEditForm({ ...editForm, is_active: e.target.value === "active" })}><option value="active">Active</option><option value="inactive">Inactive</option></select></div>
          {formError ? <p className="error ma-span-2">{formError}</p> : null}
          <div className="ma-actions-row ma-span-2">
            <button className="btn-secondary" type="button" onClick={() => setEditOpen(false)} disabled={submitting}>Cancel</button>
            <button type="submit" disabled={submitting}>{submitting ? "Saving..." : "Save Workspace"}</button>
          </div>
        </form>
      </MaModal>

      <MaModal open={detailsOpen} title="Workspace Details" onClose={() => setDetailsOpen(false)}>
        {!selectedDetails ? (
          <MaSkeletonTable />
        ) : (
          <div className="page">
            <div className="grid-form">
              <div className="form-field"><label className="field-label">Workspace</label><input value={selectedDetails.workspace_name || ""} disabled /></div>
              <div className="form-field"><label className="field-label">Owner</label><input value={selectedDetails.owner_username || "-"} disabled /></div>
              <div className="form-field"><label className="field-label">Linked License</label><input value={selectedDetails.linked_license?.license_key || "-"} disabled /></div>
              <div className="form-field"><label className="field-label">Collaborator Limit</label><input value={selectedDetails.collaborator_limit ?? "-"} disabled /></div>
            </div>

            <form onSubmit={addUserToWorkspace} className="grid-form">
              <div className="form-field">
                <label className="field-label">Add User</label>
                <select value={addUserForm.user_id} onChange={(e) => setAddUserForm({ ...addUserForm, user_id: e.target.value })}>
                  <option value="">Select user</option>
                  {users.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.full_name} ({user.email})
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field"><label className="field-label">Role</label><select value={addUserForm.role} onChange={(e) => setAddUserForm({ ...addUserForm, role: e.target.value })}><option value="member">member</option><option value="owner">owner</option><option value="admin">admin</option></select></div>
              <div className="ma-actions-row"><button type="submit" disabled={submitting || !addUserForm.user_id}>{submitting ? "Adding..." : "Add User"}</button></div>
            </form>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {(selectedDetails.users || []).length === 0 ? (
                    <tr><td colSpan={5}>No users assigned</td></tr>
                  ) : (
                    (selectedDetails.users || []).map((user: any) => (
                      <tr key={user.user_id}>
                        <td>{user.full_name || user.username}</td>
                        <td>{user.email}</td>
                        <td>{user.role}</td>
                        <td>{user.is_active ? "Active" : "Inactive"}</td>
                        <td className="actions-cell">
                          <button className="btn-danger" type="button" onClick={() => removeUserFromWorkspace(user.user_id)} disabled={submitting}>Remove</button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </MaModal>
    </section>
  );
}
