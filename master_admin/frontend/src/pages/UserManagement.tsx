import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";

import { ModuleEntityAccessTree } from "../components/master-admin/ModuleEntityAccessTree";
import { MaCard, MaChip, MaConfirm, MaEmpty, MaFormSection, MaInfoGrid, MaInfoItem, MaModal, MaSkeletonTable } from "../components/master-admin/MaUi";
import { useMaToast } from "../components/master-admin/MaToast";
import { useMasterAdminData } from "../context/MasterAdminDataContext";
import { AllowedAccess, EMPTY_ALLOWED_ACCESS, accessToFeatureKeys, deriveAllowedAccess, describeAccessGroups } from "../lib/access";
import { api } from "../lib/api";
import { formatDateTime } from "../utils/formatters";

type UserRow = {
  id: number;
  username: string;
  full_name: string;
  email: string;
  role: string;
  is_active: boolean;
  status: "active" | "inactive";
  license_id?: number | null;
  workspace_id?: number | null;
  allowed_features: string[];
  effective_features: string[];
  allowed_access: AllowedAccess;
  effective_access: AllowedAccess;
  workspace_links: Array<{ workspace_id: number; role: string; normal_edox_access_active: boolean }>;
  licenses: Array<{ id: number; license_key: string; notes?: string | null; status: string; is_active: boolean; expires_at?: string | null }>;
  created_at?: string | null;
  updated_at?: string | null;
};

type WorkspaceOption = {
  id: number;
  workspace_name: string;
  is_active: boolean;
};

type LicenseOption = {
  id: number;
  license_key: string;
  notes?: string | null;
  status: string;
  is_active: boolean;
  workspace_id: number;
  workspace_name: string;
  allowed_features: string[];
  allowed_access: AllowedAccess;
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
  allowed_access: AllowedAccess;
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
  allowed_access: EMPTY_ALLOWED_ACCESS,
});

const formatError = (error: unknown, fallback: string) => {
  if (axios.isAxiosError(error)) {
    const message = error.response?.data?.message || error.response?.data?.detail || error.message;
    return typeof message === "string" ? message : fallback;
  }
  return fallback;
};

const normalizeList = <T,>(data: unknown, fallbackKey: "users" | "workspaces" | "licenses"): T[] => {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object") {
    const payload = data as Record<string, unknown>;
    if (Array.isArray(payload.items)) return payload.items as T[];
    if (Array.isArray(payload[fallbackKey])) return payload[fallbackKey] as T[];
  }
  return [];
};

const formatUsersLoadError = (error: unknown) => {
  if (!axios.isAxiosError(error)) return "Users could not be loaded.";
  const status = error.response?.status;
  if (!error.response) return error.message || "Cannot connect to Master Admin backend on port 8017.";
  if (status === 401) return "Session expired. Please login again.";
  if (status === 403) return "Access denied.";
  if (status === 404) return "Users API route not found.";
  if (status && status >= 500) return "Users could not be loaded. Please check backend logs.";
  return formatError(error, "Users could not be loaded.");
};

const isEmptyAccess = (access: AllowedAccess) => access.modules.length === 0 && Object.keys(access.entities || {}).length === 0;

export function UserManagement() {
  const { show } = useMaToast();
  const { features } = useMasterAdminData();
  const [rows, setRows] = useState<UserRow[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([]);
  const [licenses, setLicenses] = useState<LicenseOption[]>([]);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [licenseFilter, setLicenseFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<UserRow | null>(null);
  const [selectedUser, setSelectedUser] = useState<UserRow | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [editUserId, setEditUserId] = useState<number | null>(null);
  const [form, setForm] = useState<UserFormState>(defaultForm());

  const activeLicenseOptions = useMemo(
    () => licenses.filter((row) => row.is_active && String(row.status).toLowerCase() === "active"),
    [licenses],
  );

  const load = useCallback(async (silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const [usersResponse, workspaceResponse, licenseResponse] = await Promise.all([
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
      ]);

      setRows(normalizeList<UserRow>(usersResponse.data, "users"));
      setWorkspaces(normalizeList<WorkspaceOption>(workspaceResponse.data, "workspaces"));
      setLicenses(normalizeList<LicenseOption>(licenseResponse.data, "licenses"));
    } catch (error) {
      show(formatUsersLoadError(error), "error");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [licenseFilter, q, roleFilter, show, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const resetForm = () => {
    setForm(defaultForm());
    setFormError("");
    setEditUserId(null);
  };

  const selectedLicense = useMemo(
    () => licenses.find((row) => String(row.id) === form.license_id) || null,
    [licenses, form.license_id],
  );

  const selectedLicenseAccess = useMemo(
    () => (selectedLicense ? deriveAllowedAccess(selectedLicense.allowed_access, selectedLicense.allowed_features, features) : null),
    [features, selectedLicense],
  );

  useEffect(() => {
    if (!selectedLicense?.workspace_id) return;
    setForm((prev) => {
      const nextWorkspaceId = String(selectedLicense.workspace_id);
      if (prev.workspace_id === nextWorkspaceId) return prev;
      return { ...prev, workspace_id: nextWorkspaceId };
    });
  }, [selectedLicense?.workspace_id]);

  useEffect(() => {
    if (!selectedLicenseAccess) return;
    setForm((prev) => {
      if (isEmptyAccess(prev.allowed_access)) {
        return { ...prev, allowed_access: selectedLicenseAccess };
      }
      const modules = prev.allowed_access.modules.filter((moduleKey) => selectedLicenseAccess.modules.includes(moduleKey));
      const entities: Record<string, string[]> = {};

      for (const moduleKey of modules) {
        const allowedEntities = new Set(selectedLicenseAccess.entities[moduleKey] || []);
        entities[moduleKey] = (prev.allowed_access.entities[moduleKey] || []).filter((entityKey) => allowedEntities.has(entityKey));
      }

      const unchanged =
        JSON.stringify(modules) === JSON.stringify(prev.allowed_access.modules) &&
        JSON.stringify(entities) === JSON.stringify(prev.allowed_access.entities);

      if (unchanged) return prev;
      return { ...prev, allowed_access: { modules, entities } };
    });
  }, [selectedLicenseAccess]);

  const validateForm = (isEdit: boolean) => {
    if (!form.full_name.trim()) return "Name is required.";
    if (!form.email.trim()) return "Email is required.";
    if (!form.username.trim()) return "Username is required.";
    if (!isEdit || form.password) {
      if (form.password.length < 8) return "Password must be at least 8 characters.";
      if (form.password !== form.confirm_password) return "Password and confirm password must match.";
    }
    return "";
  };

  const buildPayload = (isEdit: boolean) => {
    const resolvedAllowedAccess = selectedLicenseAccess && isEmptyAccess(form.allowed_access) ? selectedLicenseAccess : form.allowed_access;
    const payload: Record<string, unknown> = {
      username: form.username.trim(),
      full_name: form.full_name.trim(),
      email: form.email.trim(),
      role: form.role,
      status: form.status,
      workspace_id: form.workspace_id ? Number(form.workspace_id) : null,
      license_id: form.license_id ? Number(form.license_id) : null,
      allowed_features: accessToFeatureKeys(resolvedAllowedAccess),
      allowed_access: resolvedAllowedAccess,
    };

    if (!isEdit || form.password) {
      payload.password = form.password;
      payload.confirm_password = form.confirm_password;
    }

    return payload;
  };

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (createSubmitting) return;

    const validationError = validateForm(false);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setCreateSubmitting(true);
    setFormError("");

    try {
      await api.post("/master-admin/users", buildPayload(false));
      show("User created successfully", "success");
      setCreateOpen(false);
      resetForm();
      await load(true);
    } catch (error) {
      const message = formatError(error, "Failed to create user");
      setFormError(message);
      show(message, "error");
    } finally {
      setCreateSubmitting(false);
    }
  };

  const openDetails = async (userId: number) => {
    setDetailsLoading(true);
    setDetailsOpen(true);
    try {
      const response = await api.get(`/master-admin/users/${userId}`);
      setSelectedUser(response.data || null);
    } catch (error) {
      setSelectedUser(null);
      show(formatError(error, "Failed to load user details"), "error");
    } finally {
      setDetailsLoading(false);
    }
  };

  const openEdit = async (userId: number) => {
    setEditOpen(true);
    setEditLoading(true);
    setFormError("");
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
        workspace_id: user.workspace_id ? String(user.workspace_id) : user.workspace_links?.[0]?.workspace_id ? String(user.workspace_links[0].workspace_id) : "",
        license_id: user.license_id ? String(user.license_id) : user.licenses?.[0]?.id ? String(user.licenses[0].id) : "",
        allowed_access: deriveAllowedAccess(user.allowed_access, user.allowed_features, features),
      });
    } catch (error) {
      setEditOpen(false);
      show(formatError(error, "Failed to load user details"), "error");
    } finally {
      setEditLoading(false);
    }
  };

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editUserId || editSubmitting) return;

    const validationError = validateForm(true);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setEditSubmitting(true);
    setFormError("");

    try {
      await api.patch(`/master-admin/users/${editUserId}`, buildPayload(true));
      show("User updated successfully", "success");
      setEditOpen(false);
      resetForm();
      await load(true);
    } catch (error) {
      const message = formatError(error, "Failed to update user");
      setFormError(message);
      show(message, "error");
    } finally {
      setEditSubmitting(false);
    }
  };

  const setUserStatus = async (user: UserRow, status: "active" | "inactive") => {
    try {
      await api.patch(`/master-admin/users/${user.id}`, { status });
      show(`User ${status === "active" ? "enabled" : "disabled"} successfully`, "success");
      await load(true);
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
      await load(true);
    } catch (error) {
      show(formatError(error, "Failed to deactivate user"), "error");
    }
  };

  const workspaceNameById = useMemo(
    () => new Map(workspaces.map((workspace) => [workspace.id, workspace.workspace_name])),
    [workspaces],
  );

  const stats = useMemo(() => {
    const total = rows.length;
    const active = rows.filter((row) => row.is_active).length;
    const inactive = total - active;
    const restricted = rows.filter((row) => {
      const allowed = deriveAllowedAccess(row.allowed_access, row.allowed_features, features);
      const effective = deriveAllowedAccess(row.effective_access, row.effective_features, features);
      return JSON.stringify(allowed.entities) !== JSON.stringify(effective.entities);
    }).length;

    return { total, active, inactive, restricted };
  }, [features, rows]);

  const describeWorkspaceAndLicense = (row: UserRow) => {
    const workspaceNames = row.workspace_links.map((link) => workspaceNameById.get(link.workspace_id) || `Workspace #${link.workspace_id}`);
    const licenseLabel = row.licenses[0]?.notes || row.licenses[0]?.license_key || "Not assigned";

    return {
      workspaceNames,
      licenseLabel,
      licenseKey: row.licenses[0]?.license_key || null,
    };
  };

  const renderAccessGroups = (access: AllowedAccess) => {
    const groups = describeAccessGroups(access, features);
    if (!groups.length) {
      return <span className="muted-text">No modules assigned</span>;
    }

    return (
      <div className="ma-detail-stack">
        {groups.map((group) => (
          <div key={group.moduleKey} className="ma-detail-section">
            <div className="ma-chip-row">
              <MaChip tone="brand">{group.moduleLabel}</MaChip>
              <MaChip tone="muted">{group.entities.length} entities</MaChip>
            </div>
            <div className="ma-chip-row">
              {group.entities.length ? (
                group.entities.map((entity) => (
                  <MaChip key={`${group.moduleKey}:${entity.key}`}>{entity.label}</MaChip>
                ))
              ) : (
                <MaChip tone="muted">No child entities selected</MaChip>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  };

  const isModuleBlockedByLicense = (moduleKey: string) => {
    if (!selectedLicenseAccess) return false;
    return !selectedLicenseAccess.modules.includes(moduleKey);
  };

  const isEntityBlockedByLicense = (moduleKey: string, entityKey: string) => {
    if (!selectedLicenseAccess) return false;
    if (!selectedLicenseAccess.modules.includes(moduleKey)) return true;
    return !(selectedLicenseAccess.entities[moduleKey] || []).includes(entityKey);
  };

  const renderUserForm = (mode: "create" | "edit") => {
    const submitting = mode === "create" ? createSubmitting : editSubmitting;
    const title = mode === "create" ? "Create User" : "Edit User";
    const submitLabel = mode === "create" ? "Create User" : "Save User";
    const busyLabel = mode === "create" ? "Creating..." : "Saving...";
    const onSubmit = mode === "create" ? submitCreate : submitEdit;
    const hasModuleOnlyAccess =
      mode === "edit" &&
      form.allowed_access.modules.length > 0 &&
      Object.values(form.allowed_access.entities || {}).every((entities) => !entities?.length);
    const showEditLoading = mode === "edit" && editLoading;

    return (
      <MaModal
        open={mode === "create" ? createOpen : editOpen}
        title={title}
        size="xl"
        closeOnBackdrop={!submitting}
        onClose={() => {
          if (!submitting) {
            if (mode === "create") setCreateOpen(false);
            else setEditOpen(false);
          }
        }}
      >
        {showEditLoading ? (
          <div className="ma-detail-stack">
            <MaSkeletonTable />
          </div>
        ) : (
          <form onSubmit={onSubmit} className="user-manage-form">
            <div className="user-manage-main">
              <MaFormSection title="Basic Details">
                <div className="form-field"><label className="field-label">Name</label><input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required /></div>
                <div className="form-field"><label className="field-label">Email</label><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></div>
                <div className="form-field"><label className="field-label">Username / Login Identifier</label><input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required /></div>
                <div className="form-field"><label className="field-label">Role</label><select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}><option value="USER">USER</option><option value="ADMIN">ADMIN</option><option value="MASTER_ADMIN">MASTER_ADMIN</option></select></div>
                <div className="form-field"><label className="field-label">Status</label><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as "active" | "inactive" })}><option value="active">Active</option><option value="inactive">Inactive</option></select></div>
              </MaFormSection>

              <MaFormSection title="License & Workspace">
                <div className="form-field">
                  <label className="field-label">License</label>
                  <select value={form.license_id} onChange={(e) => setForm({ ...form, license_id: e.target.value })}>
                    <option value="">None</option>
                    {activeLicenseOptions.map((license) => (
                      <option key={license.id} value={license.id}>
                        {license.notes || license.license_key}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label className="field-label">Workspace / Company</label>
                  <select
                    value={form.workspace_id}
                    onChange={(e) => setForm({ ...form, workspace_id: e.target.value })}
                    disabled={Boolean(selectedLicense?.workspace_id)}
                  >
                    <option value="">None</option>
                    {workspaces.map((workspace) => (
                      <option key={workspace.id} value={workspace.id}>
                        {workspace.workspace_name}
                      </option>
                    ))}
                  </select>
                  {selectedLicense?.workspace_id ? (
                    <span className="muted-text">Workspace is controlled by the selected license.</span>
                  ) : null}
                </div>
              </MaFormSection>

              <MaFormSection title={mode === "create" ? "Security" : "Security (Optional)"}>
                <div className="form-field"><label className="field-label">{mode === "create" ? "Initial Password" : "New Password"}</label><input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required={mode === "create"} /></div>
                <div className="form-field"><label className="field-label">Confirm Password</label><input type="password" value={form.confirm_password} onChange={(e) => setForm({ ...form, confirm_password: e.target.value })} required={mode === "create"} /></div>
              </MaFormSection>
            </div>

            <div className="user-access-column">
              {hasModuleOnlyAccess ? (
                <div className="ma-info-note">This user has module-only access. Select child entities here to refine access.</div>
              ) : null}
              <ModuleEntityAccessTree
                modules={features}
                value={form.allowed_access}
                onChange={(next) => setForm({ ...form, allowed_access: next })}
                title="Optional User Override (License Access Is Primary)"
                isModuleDisabled={isModuleBlockedByLicense}
                isEntityDisabled={isEntityBlockedByLicense}
                disabledHint="Not allowed by selected license."
                className="user-access-tree"
              />
            </div>

            {formError ? <div className="ma-error-banner ma-span-2">{formError}</div> : null}

            <div className="ma-actions-row ma-span-2 user-form-actions">
              <button className="btn-secondary" type="button" onClick={() => (mode === "create" ? setCreateOpen(false) : setEditOpen(false))} disabled={submitting}>
                Cancel
              </button>
              <button type="submit" disabled={submitting}>{submitting ? busyLabel : submitLabel}</button>
            </div>
          </form>
        )}
      </MaModal>
    );
  };

  return (
    <section className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Users</h1>
          <p className="page-subtitle">Create, assign, and govern user access without losing track of license and workspace limits.</p>
        </div>
        <div className="ma-actions-row">
          <button className="btn-secondary" type="button" onClick={() => load(true)} disabled={refreshing}>
            {refreshing ? "Refreshing..." : "Refresh"}
          </button>
          <button type="button" onClick={() => { resetForm(); setCreateOpen(true); }}>Create User</button>
        </div>
      </div>

      <div className="stats-grid">
        <MaCard title="Total Users"><p className="stat-value">{stats.total}</p></MaCard>
        <MaCard title="Active Users"><p className="stat-value">{stats.active}</p></MaCard>
        <MaCard title="Inactive Users"><p className="stat-value">{stats.inactive}</p></MaCard>
        <MaCard title="Restricted By License"><p className="stat-value">{stats.restricted}</p></MaCard>
      </div>

      <MaCard title="Directory" subtitle="Search by user identity, role, status, or linked license.">
        <div className="toolbar-row">
          <div className="form-field">
            <label className="field-label">Search</label>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email, or username" />
          </div>
          <div className="form-field">
            <label className="field-label">Status</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All Status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
          <div className="form-field">
            <label className="field-label">Role</label>
            <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
              <option value="">All Roles</option>
              <option value="USER">USER</option>
              <option value="ADMIN">ADMIN</option>
              <option value="MASTER_ADMIN">MASTER_ADMIN</option>
            </select>
          </div>
          <div className="form-field">
            <label className="field-label">License</label>
            <select value={licenseFilter} onChange={(e) => setLicenseFilter(e.target.value)}>
              <option value="">All Licenses</option>
              {activeLicenseOptions.map((license) => (
                <option key={license.id} value={license.id}>
                  {license.notes || license.license_key}
                </option>
              ))}
            </select>
          </div>
          <div className="ma-actions-row">
            <button className="btn-secondary" type="button" onClick={() => { setQ(""); setStatusFilter(""); setRoleFilter(""); setLicenseFilter(""); }}>
              Clear
            </button>
            <button type="button" onClick={() => load()}>Apply</button>
          </div>
        </div>

        {loading ? (
          <MaSkeletonTable />
        ) : rows.length === 0 ? (
          <MaEmpty title="No users found" description="Create your first user or widen the current filters." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role & Status</th>
                  <th>License & Workspace</th>
                  <th>Allowed Access</th>
                  <th>Effective Access</th>
                  <th>Updated</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const allowedAccess = deriveAllowedAccess(row.allowed_access, row.allowed_features, features);
                  const effectiveAccess = deriveAllowedAccess(row.effective_access, row.effective_features, features);
                  const { workspaceNames, licenseLabel, licenseKey } = describeWorkspaceAndLicense(row);

                  return (
                    <tr key={row.id}>
                      <td>
                        <strong>{row.full_name}</strong>
                        <div className="muted-text">{row.email}</div>
                        <div className="muted-text">@{row.username}</div>
                      </td>
                      <td>
                        <div className="ma-chip-row">
                          <MaChip>{row.role}</MaChip>
                          <span className={`badge ${row.is_active ? "active" : "inactive"}`}>
                            {row.is_active ? "Active" : "Inactive"}
                          </span>
                        </div>
                      </td>
                      <td>
                        <strong>{licenseLabel}</strong>
                        <div className="muted-text">{licenseKey || "No license"}</div>
                        <div className="muted-text">{workspaceNames.length ? workspaceNames.join(", ") : "No workspace"}</div>
                      </td>
                      <td>{renderAccessGroups(allowedAccess)}</td>
                      <td>{renderAccessGroups(effectiveAccess)}</td>
                      <td>{formatDateTime(row.updated_at || row.created_at)}</td>
                      <td className="actions-cell">
                        <button className="btn-secondary" type="button" onClick={() => openDetails(row.id)}>View</button>
                        <button className="btn-secondary" type="button" onClick={() => openEdit(row.id)} disabled={detailsLoading}>Edit</button>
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

      {renderUserForm("create")}
      {renderUserForm("edit")}

      <MaModal open={detailsOpen} title="User Details" size="xl" onClose={() => setDetailsOpen(false)}>
        {detailsLoading || !selectedUser ? (
          <MaSkeletonTable />
        ) : (
          <div className="ma-detail-stack">
            <MaInfoGrid>
              <MaInfoItem label="Name" value={selectedUser.full_name} />
              <MaInfoItem label="Email" value={selectedUser.email} />
              <MaInfoItem label="Username" value={selectedUser.username} />
              <MaInfoItem label="Role" value={selectedUser.role} />
              <MaInfoItem label="Status" value={<span className={`badge ${selectedUser.is_active ? "active" : "inactive"}`}>{selectedUser.is_active ? "Active" : "Inactive"}</span>} />
              <MaInfoItem label="Created" value={formatDateTime(selectedUser.created_at)} />
              <MaInfoItem label="Updated" value={formatDateTime(selectedUser.updated_at)} />
              <MaInfoItem label="License" value={selectedUser.licenses[0]?.notes || selectedUser.licenses[0]?.license_key || "Not assigned"} />
              <MaInfoItem label="Workspace" value={selectedUser.workspace_links.map((link) => workspaceNameById.get(link.workspace_id) || `Workspace #${link.workspace_id}`).join(", ") || "Not assigned"} />
            </MaInfoGrid>

            <div className="ma-detail-section">
              <h3 className="ma-detail-title">Allowed Access</h3>
              {renderAccessGroups(deriveAllowedAccess(selectedUser.allowed_access, selectedUser.allowed_features, features))}
            </div>

            <div className="ma-detail-section">
              <h3 className="ma-detail-title">Effective Access</h3>
              {renderAccessGroups(deriveAllowedAccess(selectedUser.effective_access, selectedUser.effective_features, features))}
            </div>
          </div>
        )}
      </MaModal>

      <MaConfirm
        open={!!deleteTarget}
        title="Deactivate User"
        description="This will disable the selected user and remove active workspace access until you enable the user again."
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        confirmLabel="Yes, deactivate"
      />
    </section>
  );
}
