import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { useNavigate } from "react-router-dom";

import { AccessSummary } from "../components/master-admin/AccessSummary";
import { ModuleEntityAccessTree } from "../components/master-admin/ModuleEntityAccessTree";
import { MaCard, MaChip, MaConfirm, MaDrawer, MaEmpty, MaFormSection, MaInfoGrid, MaInfoItem, MaModal, MaSkeletonTable } from "../components/master-admin/MaUi";
import { useMaToast } from "../components/master-admin/MaToast";
import { useMasterAdminData } from "../context/MasterAdminDataContext";
import { AllowedAccess, EMPTY_ALLOWED_ACCESS, accessToFeatureKeys, deriveAllowedAccess } from "../lib/access";
import { api } from "../lib/api";
import { fetchAllPaged } from "../lib/pagination";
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
  license_name?: string | null;
  workspace_id?: number | null;
  workspace_name?: string | null;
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

type UserFilters = {
  q: string;
  status: string;
  role: string;
  license_id: string;
  workspace_id: string;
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

const normalizeUserRow = (raw: unknown): UserRow => {
  const payload = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};

  const licenseLinks = Array.isArray(payload.licenses)
    ? payload.licenses.filter((value) => value && typeof value === "object").map((value) => value as UserRow["licenses"][number])
    : [];

  const workspaceLinks = Array.isArray(payload.workspace_links)
    ? payload.workspace_links
      .filter((value) => value && typeof value === "object")
      .map((value) => value as UserRow["workspace_links"][number])
    : [];

  const allowedFeatures = Array.isArray(payload.allowed_features)
    ? payload.allowed_features.filter((value): value is string => typeof value === "string")
    : [];

  const effectiveFeatures = Array.isArray(payload.effective_features)
    ? payload.effective_features.filter((value): value is string => typeof value === "string")
    : [];

  return {
    id: Number(payload.id || 0),
    username: String(payload.username || ""),
    full_name: String(payload.full_name || payload.name || ""),
    email: String(payload.email || ""),
    role: String(payload.role || "USER"),
    is_active: Boolean(payload.is_active),
    status: Boolean(payload.is_active) ? "active" : "inactive",
    license_id: typeof payload.license_id === "number" ? payload.license_id : null,
    license_name: typeof payload.license_name === "string" ? payload.license_name : null,
    workspace_id: typeof payload.workspace_id === "number" ? payload.workspace_id : null,
    workspace_name: typeof payload.workspace_name === "string" ? payload.workspace_name : null,
    allowed_features: allowedFeatures,
    effective_features: effectiveFeatures,
    allowed_access: deriveAllowedAccess(payload.allowed_access, payload.allowed_features, []),
    effective_access: deriveAllowedAccess(payload.effective_access, payload.effective_features, []),
    workspace_links: workspaceLinks,
    licenses: licenseLinks,
    created_at: typeof payload.created_at === "string" ? payload.created_at : null,
    updated_at: typeof payload.updated_at === "string" ? payload.updated_at : null,
  };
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
const getUserInitials = (row: Pick<UserRow, "full_name" | "email" | "username">) => {
  const source = (row.full_name || row.email || row.username || "U").trim();
  const tokens = source.split(/\s+/).filter(Boolean);
  if (tokens.length >= 2) {
    return `${tokens[0][0] || ""}${tokens[1][0] || ""}`.toUpperCase();
  }
  return source.replace(/[^a-zA-Z0-9]/g, "").slice(0, 2).toUpperCase() || "U";
};

export function UserManagement() {
  const { show } = useMaToast();
  const navigate = useNavigate();
  const { features } = useMasterAdminData();
  const [rows, setRows] = useState<UserRow[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([]);
  const [licenses, setLicenses] = useState<LicenseOption[]>([]);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [licenseFilter, setLicenseFilter] = useState("");
  const [workspaceFilter, setWorkspaceFilter] = useState("");
  const [appliedFilters, setAppliedFilters] = useState<UserFilters>({ q: "", status: "", role: "", license_id: "", workspace_id: "" });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsFocus, setDetailsFocus] = useState<"overview" | "access">("overview");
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

  const loadUsers = useCallback(async (filters: UserFilters, silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const users = await fetchAllPaged<unknown>(
        async (page, pageSize) => {
          const response = await api.get("/master-admin/users", {
            params: {
              q: filters.q || undefined,
              status: filters.status || undefined,
              role: filters.role || undefined,
              license_id: filters.license_id ? Number(filters.license_id) : undefined,
              workspace_id: filters.workspace_id ? Number(filters.workspace_id) : undefined,
              page,
              page_size: pageSize,
            },
          });
          return response.data;
        },
        ["users"],
      );
      setRows(users.map(normalizeUserRow));
      setLoadError("");
    } catch (error) {
      const message = formatUsersLoadError(error);
      setLoadError(message);
      show(message, "error");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [show]);

  const loadReferenceData = useCallback(async () => {
    try {
      const [workspaceRows, licenseRows] = await Promise.all([
        fetchAllPaged<WorkspaceOption>(
          async (page, pageSize) => {
            const response = await api.get("/master-admin/workspaces", { params: { page, page_size: pageSize } });
            return response.data;
          },
          ["workspaces"],
        ),
        fetchAllPaged<LicenseOption>(
          async (page, pageSize) => {
            const response = await api.get("/master-admin/licenses", { params: { page, page_size: pageSize } });
            return response.data;
          },
          ["licenses"],
        ),
      ]);
      setWorkspaces(workspaceRows);
      setLicenses(licenseRows);
    } catch (error) {
      show(formatError(error, "Failed to load workspace/license options"), "error");
    }
  }, [show]);

  useEffect(() => {
    void loadReferenceData();
  }, [loadReferenceData]);

  useEffect(() => {
    void loadUsers(appliedFilters);
  }, [appliedFilters, loadUsers]);

  useEffect(() => {
    const debounceId = window.setTimeout(() => {
      setAppliedFilters((prev) => (prev.q === q ? prev : { ...prev, q }));
    }, 350);
    return () => window.clearTimeout(debounceId);
  }, [q]);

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
      await loadUsers(appliedFilters, true);
      await loadReferenceData();
    } catch (error) {
      const message = formatError(error, "Failed to create user");
      setFormError(message);
      show(message, "error");
    } finally {
      setCreateSubmitting(false);
    }
  };

  const openDetails = async (userId: number, focus: "overview" | "access" = "overview") => {
    setDetailsFocus(focus);
    setDetailsLoading(true);
    setDetailsOpen(true);
    try {
      const response = await api.get(`/master-admin/users/${userId}`);
      setSelectedUser(normalizeUserRow(response.data));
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
      const user = normalizeUserRow(response.data);
      setEditUserId(userId);
      setForm({
        username: user.username || "",
        full_name: user.full_name || "",
        email: user.email || "",
        password: "",
        confirm_password: "",
        role: user.role || "USER",
        status: user.is_active ? "active" : "inactive",
        workspace_id: user.workspace_id ? String(user.workspace_id) : user.workspace_links?.[0]?.workspace_id ? String(user.workspace_links?.[0]?.workspace_id) : "",
        license_id: user.license_id ? String(user.license_id) : user.licenses?.[0]?.id ? String(user.licenses?.[0]?.id) : "",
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
      await loadUsers(appliedFilters, true);
      await loadReferenceData();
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
      await loadUsers(appliedFilters, true);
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
      await loadUsers(appliedFilters, true);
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
    if (row.workspace_name && !workspaceNames.length) {
      workspaceNames.push(row.workspace_name);
    }
    const licenseLabel = row.licenses?.[0]?.notes || row.licenses?.[0]?.license_key || row.license_name || "Not assigned";

    return {
      workspaceNames,
      licenseLabel,
      licenseKey: row.licenses?.[0]?.license_key || null,
    };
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
          <button
            className="btn-secondary"
            type="button"
            onClick={() => {
              void Promise.all([loadUsers(appliedFilters, true), loadReferenceData()]);
            }}
            disabled={refreshing}
          >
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
          <div className="form-field">
            <label className="field-label">Workspace</label>
            <select value={workspaceFilter} onChange={(e) => setWorkspaceFilter(e.target.value)}>
              <option value="">All Workspaces</option>
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.workspace_name}
                </option>
              ))}
            </select>
          </div>
          <div className="ma-actions-row">
            <button
              className="btn-secondary"
              type="button"
              onClick={() => {
                setQ("");
                setStatusFilter("");
                setRoleFilter("");
                setLicenseFilter("");
                setWorkspaceFilter("");
                setAppliedFilters({ q: "", status: "", role: "", license_id: "", workspace_id: "" });
              }}
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setAppliedFilters({ q, status: statusFilter, role: roleFilter, license_id: licenseFilter, workspace_id: workspaceFilter })}
            >
              Apply
            </button>
          </div>
        </div>

        {loading ? (
          <MaSkeletonTable />
        ) : loadError ? (
          <MaEmpty title="Users could not be loaded." description={loadError} />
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
                  <th>Updated</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const { workspaceNames, licenseLabel, licenseKey } = describeWorkspaceAndLicense(row);
                  const linkedContextCount = Math.max(row.workspace_links.length, row.licenses?.length || 0);

                  return (
                    <tr key={row.id}>
                      <td>
                        <div className="ma-identity-cell">
                          <div className="ma-avatar">{getUserInitials(row)}</div>
                          <div className="ma-identity-meta">
                            <div className="ma-identity-title">{row.full_name}</div>
                            <div className="ma-identity-subline">{row.email}</div>
                            <div className="ma-identity-subline">@{row.username}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="ma-table-stack">
                          <div className="ma-chip-row">
                            <MaChip>{row.role}</MaChip>
                            <span className={`badge ${row.is_active ? "active" : "inactive"}`}>
                              {row.is_active ? "Active" : "Inactive"}
                            </span>
                          </div>
                          {row.role === "MASTER_ADMIN" ? <div className="ma-table-subtle">Master administration access</div> : null}
                        </div>
                      </td>
                      <td>
                        <div className="ma-table-stack">
                          <div className="ma-table-strong">{licenseLabel}</div>
                          <div className="ma-table-subtle">{workspaceNames.length ? workspaceNames.join(", ") : "No workspace assigned"}</div>
                          <div className="ma-inline-status">
                            <span className="ma-table-subtle">{licenseKey || "No active license key"}</span>
                            {linkedContextCount > 1 ? <span className="ma-context-count">{linkedContextCount} contexts</span> : null}
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="ma-table-stack">
                          <div className="ma-table-strong">{formatDateTime(row.updated_at || row.created_at)}</div>
                          <div className="ma-table-subtle">Created {formatDateTime(row.created_at)}</div>
                        </div>
                      </td>
                      <td className="actions-cell">
                        <div className="ma-table-actions">
                          <button className="btn-secondary" type="button" onClick={() => openDetails(row.id, "overview")}>View</button>
                          <button className="btn-secondary" type="button" onClick={() => openDetails(row.id, "access")}>Access</button>
                          <button className="btn-secondary" type="button" onClick={() => openEdit(row.id)} disabled={detailsLoading}>Edit</button>
                          {row.is_active ? (
                            <button className="btn-secondary" type="button" onClick={() => setUserStatus(row, "inactive")}>Disable</button>
                          ) : (
                            <button className="btn-secondary" type="button" onClick={() => setUserStatus(row, "active")}>Enable</button>
                          )}
                          <button className="btn-danger" type="button" onClick={() => setDeleteTarget(row)}>Delete</button>
                        </div>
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

      <MaDrawer open={detailsOpen} title={detailsFocus === "access" ? "User Access" : "User Details"} size="lg" onClose={() => setDetailsOpen(false)}>
        {detailsLoading || !selectedUser ? (
          <MaSkeletonTable />
        ) : (
          <div className="ma-detail-stack">
            <section className="ma-drawer-hero">
              <div className="ma-drawer-hero-top">
                <div className="ma-mini-row-main">
                  <div className="ma-avatar">{getUserInitials(selectedUser)}</div>
                  <div className="ma-drawer-hero-copy">
                    <h2>{selectedUser.full_name}</h2>
                    <p>{selectedUser.email} · @{selectedUser.username}</p>
                  </div>
                </div>
                <div className="ma-chip-row">
                  <MaChip>{selectedUser.role}</MaChip>
                  <span className={`badge ${selectedUser.is_active ? "active" : "inactive"}`}>
                    {selectedUser.is_active ? "Active" : "Inactive"}
                  </span>
                </div>
              </div>
              <div className="ma-drawer-split">
                <MaInfoItem label="Primary License" value={selectedUser.licenses?.[0]?.notes || selectedUser.licenses?.[0]?.license_key || selectedUser.license_name || "Not assigned"} />
                <MaInfoItem label="Workspace" value={selectedUser.workspace_links.map((link) => workspaceNameById.get(link.workspace_id) || `Workspace #${link.workspace_id}`).join(", ") || "Not assigned"} />
                <MaInfoItem label="Last Updated" value={formatDateTime(selectedUser.updated_at || selectedUser.created_at)} />
                <MaInfoItem label="Created" value={formatDateTime(selectedUser.created_at)} />
              </div>
            </section>

            <MaInfoGrid>
              <MaInfoItem label="License Status" value={selectedUser.licenses?.[0]?.status || "Unknown"} />
              <MaInfoItem label="License Expiry" value={formatDateTime(selectedUser.licenses?.[0]?.expires_at || null)} />
              <MaInfoItem label="Override Status" value={JSON.stringify(selectedUser.allowed_access) === JSON.stringify(selectedUser.effective_access) ? "No license restriction applied" : "Restricted by license"} />
              <MaInfoItem label="Linked Contexts" value={Math.max(selectedUser.workspace_links.length, selectedUser.licenses?.length || 0)} />
            </MaInfoGrid>

            <AccessSummary
              title="Allowed Access"
              access={deriveAllowedAccess(selectedUser.allowed_access, selectedUser.allowed_features, features)}
              modules={features}
              emptyLabel="No user override has been assigned."
            />

            <AccessSummary
              title="Effective Access"
              access={deriveAllowedAccess(selectedUser.effective_access, selectedUser.effective_features, features)}
              modules={features}
              emptyLabel="No effective access is available."
            />

            <div className="ma-drawer-footer">
              <div className="ma-actions-row">
                <button
                  className="btn-secondary"
                  type="button"
                  onClick={() => {
                    setDetailsOpen(false);
                    void openEdit(selectedUser.id);
                  }}
                >
                  Edit User
                </button>
                <button
                  className="btn-secondary"
                  type="button"
                  onClick={() => {
                    setDetailsOpen(false);
                    navigate("/master-admin/licenses");
                  }}
                >
                  View License
                </button>
                <button className="btn-secondary" type="button" onClick={() => setDetailsOpen(false)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
      </MaDrawer>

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
