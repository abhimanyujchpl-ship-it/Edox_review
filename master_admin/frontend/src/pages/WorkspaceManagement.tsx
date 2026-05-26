import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";

import { MaCard, MaEmpty, MaFormSection, MaInfoGrid, MaInfoItem, MaModal, MaSkeletonTable } from "../components/master-admin/MaUi";
import { useMaToast } from "../components/master-admin/MaToast";
import { api } from "../lib/api";
import { formatDateTime } from "../utils/formatters";

type WorkspaceRow = {
  id: number;
  workspace_name: string;
  owner_username: string | null;
  is_active: boolean;
  member_count: number;
  linked_license_id: number | null;
  linked_license_key: string | null;
  linked_license_status: string | null;
  collaborator_limit: number | null;
  created_at?: string | null;
  updated_at?: string | null;
};

type WorkspaceDetails = {
  id: number;
  workspace_name: string;
  owner_username: string | null;
  is_active: boolean;
  users: Array<{ user_id: number; username: string; full_name: string; email: string; is_active: boolean; role: string }>;
  licenses: Array<{ id: number; license_key: string; status: string; is_active: boolean; max_collaborators: number; expires_at?: string | null }>;
  linked_license?: { id: number; license_key: string; status: string; max_collaborators: number; expires_at?: string | null } | null;
  collaborator_limit?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
};

type UserOption = {
  id: number;
  full_name: string;
  email: string;
  username: string;
};

const formatError = (error: unknown, fallback: string) => {
  if (axios.isAxiosError(error)) {
    const message = error.response?.data?.message || error.response?.data?.detail || error.message;
    return typeof message === "string" ? message : fallback;
  }
  return fallback;
};

const normalizeList = <T,>(data: unknown): T[] => {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object") {
    const payload = data as Record<string, unknown>;
    if (Array.isArray(payload.items)) return payload.items as T[];
    if (Array.isArray(payload.data)) return payload.data as T[];
    if (Array.isArray(payload.workspaces)) return payload.workspaces as T[];
    if (Array.isArray(payload.users)) return payload.users as T[];
  }
  return [];
};

export function WorkspaceManagement() {
  const { show } = useMaToast();
  const [rows, setRows] = useState<WorkspaceRow[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [selectedDetails, setSelectedDetails] = useState<WorkspaceDetails | null>(null);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [appliedFilters, setAppliedFilters] = useState({ q: "", status: "" });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [createForm, setCreateForm] = useState({ workspace_name: "", owner_user_id: "", is_active: true });
  const [editForm, setEditForm] = useState({ id: 0, workspace_name: "", owner_user_id: "", is_active: true });
  const [addUserForm, setAddUserForm] = useState({ user_id: "", role: "member" });
  const [formError, setFormError] = useState("");

  const loadWorkspaces = useCallback(async (filters: { q: string; status: string }, silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const workspaceResponse = await api.get("/master-admin/workspaces", {
        params: {
          q: filters.q || undefined,
          status: filters.status || undefined,
        },
      });
      setRows(normalizeList<WorkspaceRow>(workspaceResponse.data));
    } catch (error) {
      show(formatError(error, "Failed to load workspace data"), "error");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [show]);

  const loadUsers = useCallback(async () => {
    try {
      const userResponse = await api.get("/master-admin/users", { params: { status: "active" } });
      setUsers(normalizeList<UserOption>(userResponse.data));
    } catch (error) {
      show(formatError(error, "Failed to load user options"), "error");
    }
  }, [show]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    void loadWorkspaces(appliedFilters);
  }, [appliedFilters, loadWorkspaces]);

  const loadDetails = async (workspaceId: number) => {
    setDetailsLoading(true);
    setDetailsOpen(true);
    try {
      const response = await api.get(`/master-admin/workspaces/${workspaceId}`);
      const payload = response.data && typeof response.data === "object" ? response.data : {};
      setSelectedDetails({
        ...(payload as WorkspaceDetails),
        users: normalizeList<WorkspaceDetails["users"][number]>((payload as WorkspaceDetails).users),
        licenses: normalizeList<WorkspaceDetails["licenses"][number]>((payload as WorkspaceDetails).licenses),
      });
      setAddUserForm({ user_id: "", role: "member" });
    } catch (error) {
      setSelectedDetails(null);
      show(formatError(error, "Failed to load workspace details"), "error");
    } finally {
      setDetailsLoading(false);
    }
  };

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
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
      await loadWorkspaces(appliedFilters, true);
      await loadUsers();
    } catch (error) {
      const message = formatError(error, "Failed to create workspace");
      setFormError(message);
      show(message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const openEdit = (row: WorkspaceRow) => {
    const owner = users.find((user) => user.username === row.owner_username || user.email === row.owner_username || user.full_name === row.owner_username);
    setEditForm({
      id: row.id,
      workspace_name: row.workspace_name,
      owner_user_id: owner?.id ? String(owner.id) : "",
      is_active: !!row.is_active,
    });
    setFormError("");
    setEditOpen(true);
  };

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault();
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
      await loadWorkspaces(appliedFilters, true);
      await loadUsers();
    } catch (error) {
      const message = formatError(error, "Failed to update workspace");
      setFormError(message);
      show(message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const toggleWorkspaceStatus = async (row: WorkspaceRow) => {
    try {
      await api.patch(`/master-admin/workspaces/${row.id}`, { is_active: !row.is_active });
      show(`Workspace ${row.is_active ? "disabled" : "enabled"} successfully`, "success");
      await loadWorkspaces(appliedFilters, true);
    } catch (error) {
      show(formatError(error, "Failed to update workspace status"), "error");
    }
  };

  const addUserToWorkspace = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedDetails?.id || !addUserForm.user_id) return;
    setSubmitting(true);
    try {
      await api.post(`/master-admin/workspaces/${selectedDetails.id}/users`, {
        user_id: Number(addUserForm.user_id),
        role: addUserForm.role,
      });
      show("User added to workspace", "success");
      await loadDetails(selectedDetails.id);
      await loadWorkspaces(appliedFilters, true);
      await loadUsers();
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
      await loadWorkspaces(appliedFilters, true);
      await loadUsers();
    } catch (error) {
      show(formatError(error, "Failed to remove user"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const stats = useMemo(() => {
    const total = rows.length;
    const active = rows.filter((row) => row.is_active).length;
    const inactive = total - active;
    const linked = rows.filter((row) => row.linked_license_id).length;
    return { total, active, inactive, linked };
  }, [rows]);

  return (
    <section className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Workspaces</h1>
          <p className="page-subtitle">Manage workspace ownership, linked license capacity, and assigned users without losing context.</p>
        </div>
        <div className="ma-actions-row">
          <button
            className="btn-secondary"
            type="button"
            onClick={() => {
              void Promise.all([loadWorkspaces(appliedFilters, true), loadUsers()]);
            }}
            disabled={refreshing}
          >
            {refreshing ? "Refreshing..." : "Refresh"}
          </button>
          <button type="button" onClick={() => setCreateOpen(true)}>Create Workspace</button>
        </div>
      </div>

      <div className="stats-grid">
        <MaCard title="Total Workspaces"><p className="stat-value">{stats.total}</p></MaCard>
        <MaCard title="Active Workspaces"><p className="stat-value">{stats.active}</p></MaCard>
        <MaCard title="Inactive Workspaces"><p className="stat-value">{stats.inactive}</p></MaCard>
        <MaCard title="Linked Licenses"><p className="stat-value">{stats.linked}</p></MaCard>
      </div>

      <MaCard title="Workspace Directory" subtitle="Keep owner, license, and member context visible while you manage assignments.">
        <div className="toolbar-row">
          <div className="form-field">
            <label className="field-label">Search</label>
            <input placeholder="Workspace or owner" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="form-field">
            <label className="field-label">Status</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All Status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
          <div className="ma-actions-row">
            <button
              className="btn-secondary"
              type="button"
              onClick={() => {
                setQ("");
                setStatusFilter("");
                setAppliedFilters({ q: "", status: "" });
              }}
            >
              Clear
            </button>
            <button type="button" onClick={() => setAppliedFilters({ q, status: statusFilter })}>Apply</button>
          </div>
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
                  <th>Capacity</th>
                  <th>Updated</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <strong>{row.workspace_name}</strong>
                      <div className="muted-text">Members {row.member_count}</div>
                    </td>
                    <td>{row.owner_username || "-"}</td>
                    <td><span className={`badge ${row.is_active ? "active" : "inactive"}`}>{row.is_active ? "Active" : "Inactive"}</span></td>
                    <td>
                      <strong>{row.linked_license_key || "-"}</strong>
                      <div className="muted-text">{row.linked_license_status || "No linked license"}</div>
                    </td>
                    <td>{row.collaborator_limit ?? "-"}</td>
                    <td>{formatDateTime(row.updated_at || row.created_at)}</td>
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

      <MaModal open={createOpen} title="Create Workspace" size="md" closeOnBackdrop={!submitting} onClose={() => { if (!submitting) setCreateOpen(false); }}>
        <form onSubmit={submitCreate} className="grid-form">
          <MaFormSection title="Basic Details">
            <div className="form-field"><label className="field-label">Workspace Name</label><input value={createForm.workspace_name} onChange={(e) => setCreateForm({ ...createForm, workspace_name: e.target.value })} required /></div>
            <div className="form-field"><label className="field-label">Status</label><select value={createForm.is_active ? "active" : "inactive"} onChange={(e) => setCreateForm({ ...createForm, is_active: e.target.value === "active" })}><option value="active">Active</option><option value="inactive">Inactive</option></select></div>
          </MaFormSection>
          <MaFormSection title="Owner / License">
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
          </MaFormSection>
          {formError ? <div className="ma-error-banner ma-span-2">{formError}</div> : null}
          <div className="ma-actions-row ma-span-2">
            <button className="btn-secondary" type="button" onClick={() => setCreateOpen(false)} disabled={submitting}>Cancel</button>
            <button type="submit" disabled={submitting}>{submitting ? "Creating..." : "Create Workspace"}</button>
          </div>
        </form>
      </MaModal>

      <MaModal open={editOpen} title="Edit Workspace" size="md" closeOnBackdrop={!submitting} onClose={() => { if (!submitting) setEditOpen(false); }}>
        <form onSubmit={submitEdit} className="grid-form">
          <MaFormSection title="Basic Details">
            <div className="form-field"><label className="field-label">Workspace Name</label><input value={editForm.workspace_name} onChange={(e) => setEditForm({ ...editForm, workspace_name: e.target.value })} required /></div>
            <div className="form-field"><label className="field-label">Status</label><select value={editForm.is_active ? "active" : "inactive"} onChange={(e) => setEditForm({ ...editForm, is_active: e.target.value === "active" })}><option value="active">Active</option><option value="inactive">Inactive</option></select></div>
          </MaFormSection>
          <MaFormSection title="Owner / License">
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
          </MaFormSection>
          {formError ? <div className="ma-error-banner ma-span-2">{formError}</div> : null}
          <div className="ma-actions-row ma-span-2">
            <button className="btn-secondary" type="button" onClick={() => setEditOpen(false)} disabled={submitting}>Cancel</button>
            <button type="submit" disabled={submitting}>{submitting ? "Saving..." : "Save Workspace"}</button>
          </div>
        </form>
      </MaModal>

      <MaModal open={detailsOpen} title="Workspace Details" size="xl" onClose={() => setDetailsOpen(false)}>
        {detailsLoading || !selectedDetails ? (
          <MaSkeletonTable />
        ) : (
          <div className="ma-detail-stack">
            <MaInfoGrid>
              <MaInfoItem label="Workspace" value={selectedDetails.workspace_name} />
              <MaInfoItem label="Owner" value={selectedDetails.owner_username || "-"} />
              <MaInfoItem label="Status" value={<span className={`badge ${selectedDetails.is_active ? "active" : "inactive"}`}>{selectedDetails.is_active ? "Active" : "Inactive"}</span>} />
              <MaInfoItem label="Linked License" value={selectedDetails.linked_license?.license_key || "-"} />
              <MaInfoItem label="User Limit" value={selectedDetails.collaborator_limit ?? "-"} />
              <MaInfoItem label="Users Count" value={selectedDetails.users?.length || 0} />
              <MaInfoItem label="Created" value={formatDateTime(selectedDetails.created_at)} />
              <MaInfoItem label="Updated" value={formatDateTime(selectedDetails.updated_at)} />
            </MaInfoGrid>

            <div className="ma-detail-section">
              <h3 className="ma-detail-title">Assign User</h3>
              <form onSubmit={addUserToWorkspace} className="grid-form">
                <div className="form-field">
                  <label className="field-label">User</label>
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
            </div>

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
                    (selectedDetails.users || []).map((user) => (
                      <tr key={user.user_id}>
                        <td>{user.full_name || user.username}</td>
                        <td>{user.email}</td>
                        <td>{user.role}</td>
                        <td><span className={`badge ${user.is_active ? "active" : "inactive"}`}>{user.is_active ? "Active" : "Inactive"}</span></td>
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
