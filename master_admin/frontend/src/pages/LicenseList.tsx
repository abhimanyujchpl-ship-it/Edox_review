import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";

import { ModuleEntityAccessTree } from "../components/master-admin/ModuleEntityAccessTree";
import { MaCard, MaChip, MaConfirm, MaEmpty, MaFormSection, MaInfoGrid, MaInfoItem, MaModal, MaSkeletonTable } from "../components/master-admin/MaUi";
import { useMaToast } from "../components/master-admin/MaToast";
import { useMasterAdminData } from "../context/MasterAdminDataContext";
import { AllowedAccess, EMPTY_ALLOWED_ACCESS, accessToFeatureKeys, deriveAllowedAccess, describeAccessGroups } from "../lib/access";
import { api } from "../lib/api";
import { formatDate, formatDateTime, formatStatusLabel } from "../utils/formatters";

type LicenseRow = {
  id: number;
  license_key: string;
  license_name?: string | null;
  plan_name?: string | null;
  plan_type?: string | null;
  user_id: number;
  user_email: string;
  user_name: string;
  owner_role?: string;
  workspace_id: number;
  workspace_name: string;
  status: string;
  max_collaborators: number;
  max_users: number;
  owner_included?: boolean;
  max_additional_users?: number;
  total_allowed_users?: number;
  active_user_count: number;
  current_active_users?: number;
  available_slots?: number;
  allowed_features: string[];
  allowed_access: AllowedAccess;
  issued_at?: string | null;
  start_date?: string | null;
  expires_at?: string | null;
  renewal_date?: string | null;
  permission_version?: number;
  created_by?: string;
  updated_by?: string | null;
  notes?: string | null;
  is_active: boolean;
  created_at?: string | null;
  updated_at?: string | null;
  access_mapping_status?: {
    user_linked?: boolean;
    workspace_linked?: boolean;
    workspace_active?: boolean;
    license_active?: boolean;
    expiry_valid?: boolean;
    normal_edox_access_row?: boolean;
    normal_edox_access_active?: boolean;
  };
};

type UserOption = {
  id: number;
  full_name: string;
  email: string;
  username: string;
};

type WorkspaceOption = {
  id: number;
  workspace_name: string;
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
  license_name: string;
  plan_name: string;
  plan_type: string;
  owner_role: string;
  max_additional_users: number;
  owner_included: boolean;
  start_date: string;
  expires_at: string;
  renewal_date: string;
  notes: string;
  status: string;
  send_notification_email: boolean;
  allowed_access: AllowedAccess;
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
  license_name: "",
  plan_name: "",
  plan_type: "",
  owner_role: "business_owner",
  max_additional_users: 5,
  owner_included: true,
  start_date: "",
  expires_at: "",
  renewal_date: "",
  notes: "",
  status: "active",
  send_notification_email: true,
  allowed_access: EMPTY_ALLOWED_ACCESS,
});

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
    if (Array.isArray(payload.licenses)) return payload.licenses as T[];
    if (Array.isArray(payload.users)) return payload.users as T[];
    if (Array.isArray(payload.workspaces)) return payload.workspaces as T[];
  }
  return [];
};

const parseEmailFeedback = (data: unknown) => {
  if (!data || typeof data !== "object") {
    return { sent: null as boolean | null, warning: "" };
  }
  const payload = data as Record<string, unknown>;
  const sent = typeof payload.email_sent === "boolean" ? payload.email_sent : null;
  const warning = typeof payload.email_warning === "string" ? payload.email_warning : "";
  return { sent, warning };
};

const toDatetimeLocal = (iso?: string | null) => {
  if (!iso) return "";
  const date = new Date(iso);
  const tzOffset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - tzOffset).toISOString().slice(0, 16);
};

export function LicenseList() {
  const { show } = useMaToast();
  const { features } = useMasterAdminData();
  const [rows, setRows] = useState<LicenseRow[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([]);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [appliedFilters, setAppliedFilters] = useState({ q: "", status: "" });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [formError, setFormError] = useState("");
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [editingLicenseId, setEditingLicenseId] = useState<number | null>(null);
  const [selectedLicense, setSelectedLicense] = useState<LicenseRow | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<{ id: number; action: "revoke" | "activate" | "delete" } | null>(null);
  const [form, setForm] = useState<LicenseFormState>(defaultForm());

  const usingExistingUser = !!form.user_id;
  const usingExistingWorkspace = !!form.workspace_id;

  const loadLicenses = useCallback(async (filters: { q: string; status: string }, silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const licenseResponse = await api.get("/master-admin/licenses", {
        params: { q: filters.q || undefined, status: filters.status || undefined },
      });
      setRows(normalizeList<LicenseRow>(licenseResponse.data));
    } catch (error) {
      show(formatError(error, "Failed to load licenses"), "error");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [show]);

  const loadReferenceData = useCallback(async () => {
    try {
      const [userResponse, workspaceResponse] = await Promise.all([
        api.get("/master-admin/users", { params: { status: "active" } }),
        api.get("/master-admin/workspaces"),
      ]);
      setUsers(normalizeList<UserOption>(userResponse.data));
      setWorkspaces(normalizeList<WorkspaceOption>(workspaceResponse.data));
    } catch (error) {
      show(formatError(error, "Failed to load user/workspace options"), "error");
    }
  }, [show]);

  useEffect(() => {
    void loadReferenceData();
  }, [loadReferenceData]);

  useEffect(() => {
    void loadLicenses(appliedFilters);
  }, [appliedFilters, loadLicenses]);

  const resetForm = () => {
    setForm(defaultForm());
    setFormError("");
    setEditingLicenseId(null);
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

  const validateCreate = () => {
    if (!usingExistingUser) {
      if (!form.user_name.trim()) return "Owner name is required.";
      if (!form.user_email.trim()) return "Owner email is required.";
      if (form.initial_password.length < 8) return "Initial password must be at least 8 characters.";
      if (form.initial_password !== form.confirm_password) return "Password and confirm password must match.";
    }
    if (!usingExistingWorkspace && !form.workspace_name.trim()) return "Workspace name is required.";
    if (!form.expires_at) return "Expiry date is required.";
    if (form.max_additional_users < 0) return "Additional users cannot be negative.";
    return "";
  };

  const buildCreatePayload = () => {
    const ownerCount = form.owner_included ? 1 : 0;
    const totalAllowedUsers = ownerCount + Number(form.max_additional_users || 0);
    return {
    license_name: form.license_name.trim() || undefined,
    plan_name: form.plan_name.trim() || undefined,
    plan_type: form.plan_type.trim() || undefined,
    owner_role: form.owner_role,
    user_id: usingExistingUser ? Number(form.user_id) : null,
    user_name: form.user_name.trim() || undefined,
    user_email: form.user_email.trim() || undefined,
    username: form.username.trim() || undefined,
    initial_password: form.initial_password || undefined,
    confirm_password: form.confirm_password || undefined,
    workspace_id: usingExistingWorkspace ? Number(form.workspace_id) : null,
    workspace_name: form.workspace_name.trim() || undefined,
    max_additional_users: Number(form.max_additional_users),
    owner_included: form.owner_included,
    total_allowed_users: totalAllowedUsers,
    max_collaborators: totalAllowedUsers,
    start_date: form.start_date ? new Date(form.start_date).toISOString() : undefined,
    expires_at: new Date(form.expires_at).toISOString(),
    renewal_date: form.renewal_date ? new Date(form.renewal_date).toISOString() : undefined,
    notes: [form.license_name.trim(), form.notes.trim()].filter(Boolean).join("\n"),
    status: form.status,
    send_notification_email: form.send_notification_email,
    allowed_features: accessToFeatureKeys(form.allowed_access),
    allowed_access: form.allowed_access,
    };
  };

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (createSubmitting) return;

    const validationError = validateCreate();
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setCreateSubmitting(true);
    setFormError("");

    try {
      const response = await api.post("/master-admin/licenses", buildCreatePayload());
      const emailFeedback = parseEmailFeedback(response.data);
      if (emailFeedback.sent === true) {
        show("License created successfully. Notification email sent.", "success");
      } else if (emailFeedback.sent === false) {
        show(`License created successfully. ${emailFeedback.warning || "Email could not be sent. Please check SMTP configuration."}`, "info");
      } else {
        show("License created successfully", "success");
      }
      setCreateOpen(false);
      resetForm();
      await loadLicenses(appliedFilters, true);
      await loadReferenceData();
    } catch (error) {
      const message = formatError(error, "Failed to create license");
      setFormError(message);
      show(message, "error");
    } finally {
      setCreateSubmitting(false);
    }
  };

  const openDetails = async (licenseId: number) => {
    setDetailsLoading(true);
    setDetailsOpen(true);
    try {
      const response = await api.get(`/master-admin/licenses/${licenseId}`);
      setSelectedLicense(response.data || null);
    } catch (error) {
      setSelectedLicense(null);
      show(formatError(error, "Failed to load license details"), "error");
    } finally {
      setDetailsLoading(false);
    }
  };

  const openEdit = async (licenseId: number) => {
    setDetailsLoading(true);
    try {
      const response = await api.get(`/master-admin/licenses/${licenseId}`);
      const license = response.data || {};
      const noteParts = String(license.notes || "").split("\n");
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
        license_name: license.license_name || noteParts[0] || "",
        plan_name: license.plan_name || "",
        plan_type: license.plan_type || "",
        owner_role: license.owner_role || "business_owner",
        max_additional_users: Number(
          license.max_additional_users
          ?? Math.max((license.total_allowed_users ?? license.max_collaborators ?? 1) - 1, 0)
        ),
        owner_included: license.owner_included !== false,
        start_date: toDatetimeLocal(license.start_date || license.issued_at),
        expires_at: toDatetimeLocal(license.expires_at),
        renewal_date: toDatetimeLocal(license.renewal_date),
        notes: noteParts.slice(1).join("\n"),
        status: license.status || "active",
        send_notification_email: false,
        allowed_access: deriveAllowedAccess(license.allowed_access, license.allowed_features, features),
      });
      setFormError("");
      setEditOpen(true);
    } catch (error) {
      show(formatError(error, "Failed to load license details"), "error");
    } finally {
      setDetailsLoading(false);
    }
  };

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editingLicenseId || editSubmitting) return;
    if (!form.expires_at) {
      setFormError("Expiry date is required.");
      return;
    }

    setEditSubmitting(true);
    setFormError("");

    try {
      const response = await api.patch(`/master-admin/licenses/${editingLicenseId}`, {
        user_id: form.user_id ? Number(form.user_id) : null,
        workspace_id: form.workspace_id ? Number(form.workspace_id) : null,
        license_name: form.license_name.trim() || null,
        plan_name: form.plan_name.trim() || null,
        plan_type: form.plan_type.trim() || null,
        owner_role: form.owner_role,
        status: form.status,
        max_additional_users: Number(form.max_additional_users),
        owner_included: form.owner_included,
        total_allowed_users: (form.owner_included ? 1 : 0) + Number(form.max_additional_users || 0),
        max_collaborators: (form.owner_included ? 1 : 0) + Number(form.max_additional_users || 0),
        allowed_features: accessToFeatureKeys(form.allowed_access),
        allowed_access: form.allowed_access,
        start_date: form.start_date ? new Date(form.start_date).toISOString() : null,
        expires_at: new Date(form.expires_at).toISOString(),
        renewal_date: form.renewal_date ? new Date(form.renewal_date).toISOString() : null,
        notes: [form.license_name.trim(), form.notes.trim()].filter(Boolean).join("\n") || null,
        send_notification_email: form.send_notification_email,
      });
      const emailFeedback = parseEmailFeedback(response.data);
      if (emailFeedback.sent === true) {
        show("License updated successfully. Notification email sent.", "success");
      } else if (emailFeedback.sent === false && form.send_notification_email) {
        show(`License updated successfully. ${emailFeedback.warning || "Email could not be sent. Please check SMTP configuration."}`, "info");
      } else {
        show("License updated successfully", "success");
      }
      setEditOpen(false);
      resetForm();
      await loadLicenses(appliedFilters, true);
      await loadReferenceData();
    } catch (error) {
      const message = formatError(error, "Failed to update license");
      setFormError(message);
      show(message, "error");
    } finally {
      setEditSubmitting(false);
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
      await loadLicenses(appliedFilters, true);
    } catch (error) {
      show(formatError(error, "Failed to update license"), "error");
    }
  };

  const syncAccess = async (licenseId: number) => {
    try {
      await api.post(`/master-admin/licenses/${licenseId}/sync-access`);
      show("Normal Edox access mapping synced", "success");
      await loadLicenses(appliedFilters, true);
    } catch (error) {
      show(formatError(error, "Failed to sync access mapping"), "error");
    }
  };

  const resendLicenseEmail = async (licenseId: number) => {
    try {
      const response = await api.post(`/master-admin/licenses/${licenseId}/send-notification`);
      const emailFeedback = parseEmailFeedback(response.data);
      if (emailFeedback.sent) {
        show("License notification email sent.", "success");
      } else {
        show(emailFeedback.warning || "Email could not be sent. Please check SMTP configuration.", "info");
      }
    } catch (error) {
      show(formatError(error, "Failed to resend license email"), "error");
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

  const statusTone = (status: string) => {
    const normalized = status.toLowerCase();
    if (normalized === "active") return "active";
    if (normalized === "revoked") return "revoked";
    if (normalized === "expired") return "expired";
    if (normalized === "disabled") return "inactive";
    return "inactive";
  };

  const renderLicenseForm = (mode: "create" | "edit") => {
    const open = mode === "create" ? createOpen : editOpen;
    const submitting = mode === "create" ? createSubmitting : editSubmitting;
    const onSubmit = mode === "create" ? submitCreate : submitEdit;
    const submitLabel = mode === "create" ? "Create License" : "Save License";
    const busyLabel = mode === "create" ? "Creating..." : "Saving...";
    const totalAllowedUsers = (form.owner_included ? 1 : 0) + Number(form.max_additional_users || 0);
    const currentEditRow =
      mode === "edit" && editingLicenseId
        ? rows.find((row) => row.id === editingLicenseId) || null
        : null;
    const currentActiveUsers =
      mode === "edit"
        ? Number(currentEditRow?.current_active_users ?? currentEditRow?.active_user_count ?? 0)
        : 0;
    const availableSlots = Math.max(totalAllowedUsers - currentActiveUsers, 0);

    return (
      <MaModal
        open={open}
        title={mode === "create" ? "Create License" : "Edit License"}
        size="xl"
        closeOnBackdrop={!submitting}
        onClose={() => {
          if (!submitting) {
            if (mode === "create") setCreateOpen(false);
            else setEditOpen(false);
          }
        }}
      >
        <form onSubmit={onSubmit} className="license-manage-form">
          <div className="license-manage-left">
          <MaFormSection title="License Details">
            <div className="form-field"><label className="field-label">License Name</label><input value={form.license_name} onChange={(e) => setForm({ ...form, license_name: e.target.value })} placeholder="Premium Workflow License" /></div>
            <div className="form-field"><label className="field-label">Plan Name</label><input value={form.plan_name} onChange={(e) => setForm({ ...form, plan_name: e.target.value })} placeholder="Business TDS Plan" /></div>
            <div className="form-field"><label className="field-label">Plan Type</label><input value={form.plan_type} onChange={(e) => setForm({ ...form, plan_type: e.target.value })} placeholder="annual / quarterly" /></div>
            <div className="form-field"><label className="field-label">Status</label><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="active">Active</option><option value="disabled">Disabled</option><option value="revoked">Revoked</option><option value="expired">Expired</option></select></div>
            <div className="form-field">
              <label className="field-label">Send notification email to business owner</label>
              <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={form.send_notification_email}
                  onChange={(e) => setForm({ ...form, send_notification_email: e.target.checked })}
                />
                Send email after save
              </label>
            </div>
            <div className="form-field"><label className="field-label">Start Date</label><input type="datetime-local" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} /></div>
            <div className="form-field"><label className="field-label">Expiry Date</label><input type="datetime-local" value={form.expires_at} onChange={(e) => setForm({ ...form, expires_at: e.target.value })} required /></div>
            <div className="form-field"><label className="field-label">Renewal Date</label><input type="datetime-local" value={form.renewal_date} onChange={(e) => setForm({ ...form, renewal_date: e.target.value })} /></div>
            <div className="form-field"><label className="field-label">Notes</label><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Optional notes" /></div>
          </MaFormSection>

          <MaFormSection title="License Owner">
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
            <div className="form-field"><label className="field-label">Owner Name</label><input value={form.user_name} onChange={(e) => setForm({ ...form, user_name: e.target.value })} required={!usingExistingUser} disabled={usingExistingUser} /></div>
            <div className="form-field"><label className="field-label">Owner Email</label><input type="email" value={form.user_email} onChange={(e) => setForm({ ...form, user_email: e.target.value })} required={!usingExistingUser} disabled={usingExistingUser} /></div>
            <div className="form-field"><label className="field-label">Owner Username</label><input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} disabled={usingExistingUser} /></div>
            <div className="form-field"><label className="field-label">Owner Role</label><select value={form.owner_role} onChange={(e) => setForm({ ...form, owner_role: e.target.value })}><option value="business_owner">Business Owner</option><option value="admin">Admin</option></select></div>
            <div className="form-field"><label className="field-label">Initial Password</label><input type="password" value={form.initial_password} onChange={(e) => setForm({ ...form, initial_password: e.target.value })} required={!usingExistingUser && mode === "create"} disabled={usingExistingUser || mode === "edit"} /></div>
            <div className="form-field"><label className="field-label">Confirm Password</label><input type="password" value={form.confirm_password} onChange={(e) => setForm({ ...form, confirm_password: e.target.value })} required={!usingExistingUser && mode === "create"} disabled={usingExistingUser || mode === "edit"} /></div>
          </MaFormSection>

          <MaFormSection title="Workspace / Company">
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
            <div className="form-field"><label className="field-label">Workspace Name</label><input value={form.workspace_name} onChange={(e) => setForm({ ...form, workspace_name: e.target.value })} required={!usingExistingWorkspace} disabled={usingExistingWorkspace} /></div>
          </MaFormSection>

          <MaFormSection title="User Limits">
            <div className="form-field"><label className="field-label">Owner Included</label><input value={form.owner_included ? "Yes" : "No"} disabled /></div>
            <div className="form-field"><label className="field-label">Additional Users Allowed</label><input type="number" min={0} value={form.max_additional_users} onChange={(e) => setForm({ ...form, max_additional_users: Number(e.target.value) })} required /></div>
            <div className="form-field"><label className="field-label">Total Allowed Active Users</label><input value={totalAllowedUsers} disabled /></div>
            <div className="form-field"><label className="field-label">Current Active Users</label><input value={currentActiveUsers} disabled /></div>
            <div className="form-field"><label className="field-label">Available Slots</label><input value={availableSlots} disabled /></div>
          </MaFormSection>
          </div>

          <div className="license-access-section ma-span-2">
            <MaFormSection title="License Access Controls">
              <div className="license-access-layout ma-span-2">
                <div className="ma-info-note license-access-note">
                  These permissions apply to the business owner and all users under this license.
                </div>
                <ModuleEntityAccessTree
                  modules={features}
                  value={form.allowed_access}
                  onChange={(next) => setForm({ ...form, allowed_access: next })}
                  title="Allowed Modules & Internal Features"
                  helperText="Select the EDOX modules and internal features available under this license."
                  showGlobalActions
                  globalSelectLabel="Select All Modules & Entities"
                  globalClearLabel="Clear All"
                  showSearch
                  className="license-access-tree"
                  layout="navigator"
                />
              </div>
            </MaFormSection>
          </div>

          {formError ? <div className="ma-error-banner ma-span-2">{formError}</div> : null}

          <div className="ma-actions-row ma-span-2">
            <button className="btn-secondary" type="button" onClick={() => (mode === "create" ? setCreateOpen(false) : setEditOpen(false))} disabled={submitting}>Cancel</button>
            <button type="submit" disabled={submitting}>{submitting ? busyLabel : submitLabel}</button>
          </div>
        </form>
      </MaModal>
    );
  };

  return (
    <section className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Licenses</h1>
          <p className="page-subtitle">Control owner mapping, workspace activation, expiry, user limits, and module/entity access in one place.</p>
        </div>
        <div className="ma-actions-row">
          <button
            className="btn-secondary"
            type="button"
            onClick={() => {
              void Promise.all([loadLicenses(appliedFilters, true), loadReferenceData()]);
            }}
            disabled={refreshing}
          >
            {refreshing ? "Refreshing..." : "Refresh"}
          </button>
          <button type="button" onClick={() => { resetForm(); setCreateOpen(true); }}>Create License</button>
        </div>
      </div>

      <div className="stats-grid">
        <MaCard title="Total Licenses"><p className="stat-value">{stats.total}</p></MaCard>
        <MaCard title="Active Licenses"><p className="stat-value">{stats.active}</p></MaCard>
        <MaCard title="Revoked Licenses"><p className="stat-value">{stats.revoked}</p></MaCard>
        <MaCard title="Expiring Soon"><p className="stat-value">{stats.expiringSoon}</p></MaCard>
      </div>

      <MaCard title="License Directory" subtitle="Each license controls both top-level modules and precise child entities.">
        <div className="toolbar-row">
          <div className="form-field">
            <label className="field-label">Search</label>
            <input placeholder="License, owner, or workspace" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="form-field">
            <label className="field-label">Status</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All Status</option>
              <option value="active">Active</option>
              <option value="disabled">Disabled</option>
              <option value="revoked">Revoked</option>
              <option value="expired">Expired</option>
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
          <MaEmpty title="No licenses found" description="Create a license or widen the current filters." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>License</th>
                  <th>Owner</th>
                  <th>Workspace</th>
                  <th>Status</th>
                  <th>User Limit</th>
                  <th>Allowed Access</th>
                  <th>Sync</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <strong>{row.license_name || row.notes?.split("\n")[0] || row.license_key}</strong>
                      <div className="muted-text">{row.license_key}</div>
                      <div className="muted-text">Issued {formatDate(row.issued_at)}</div>
                    </td>
                    <td>
                      <strong>{row.user_name}</strong>
                      <div className="muted-text">{row.user_email}</div>
                    </td>
                    <td>
                      <strong>{row.workspace_name}</strong>
                      <div className="muted-text">Expiry {formatDate(row.expires_at)}</div>
                    </td>
                    <td>
                      <div className="ma-chip-row">
                        <span className={`badge ${statusTone(row.status)}`}>{formatStatusLabel(row.status)}</span>
                        {row.is_active ? <MaChip tone="success">Enabled</MaChip> : <MaChip tone="muted">Disabled</MaChip>}
                      </div>
                    </td>
                    <td>
                      <strong>{row.current_active_users ?? row.active_user_count}/{row.total_allowed_users ?? row.max_users ?? row.max_collaborators}</strong>
                      <div className="muted-text">
                        {row.available_slots !== undefined ? `${row.available_slots} slots left` : row.active_user_count >= (row.max_users || row.max_collaborators) ? "Limit reached" : "Capacity available"}
                      </div>
                    </td>
                    <td>{renderAccessGroups(deriveAllowedAccess(row.allowed_access, row.allowed_features, features))}</td>
                    <td>
                      {row.access_mapping_status?.normal_edox_access_active ? (
                        <span className="badge active">Mapped</span>
                      ) : (
                        <span className="badge inactive">Needs Sync</span>
                      )}
                    </td>
                    <td className="actions-cell">
                      <button className="btn-secondary" type="button" onClick={() => openDetails(row.id)}>View</button>
                      <button className="btn-secondary" type="button" onClick={() => openEdit(row.id)} disabled={detailsLoading}>Edit</button>
                      <button className="btn-secondary" type="button" onClick={() => syncAccess(row.id)}>Sync Access</button>
                      <button className="btn-secondary" type="button" onClick={() => resendLicenseEmail(row.id)}>Resend Email</button>
                      {String(row.status).toLowerCase() === "active" ? (
                        <button className="btn-danger" type="button" onClick={() => setConfirmTarget({ id: row.id, action: "revoke" })}>Revoke</button>
                      ) : (
                        <button className="btn-secondary" type="button" onClick={() => setConfirmTarget({ id: row.id, action: "activate" })}>Activate</button>
                      )}
                      <button className="btn-danger" type="button" onClick={() => setConfirmTarget({ id: row.id, action: "delete" })}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </MaCard>

      {renderLicenseForm("create")}
      {renderLicenseForm("edit")}

      <MaModal open={detailsOpen} title="License Details" size="xl" onClose={() => setDetailsOpen(false)}>
        {detailsLoading || !selectedLicense ? (
          <MaSkeletonTable />
        ) : (
          <div className="ma-detail-stack">
            <MaInfoGrid>
              <MaInfoItem label="License Name" value={selectedLicense.license_name || selectedLicense.notes?.split("\n")[0] || selectedLicense.license_key} />
              <MaInfoItem label="License Key" value={selectedLicense.license_key} />
              <MaInfoItem label="Plan Name" value={selectedLicense.plan_name || "-"} />
              <MaInfoItem label="Plan Type" value={selectedLicense.plan_type || "-"} />
              <MaInfoItem label="Owner" value={selectedLicense.user_name} />
              <MaInfoItem label="Owner Email" value={selectedLicense.user_email} />
              <MaInfoItem label="Owner Role" value={selectedLicense.owner_role || "business_owner"} />
              <MaInfoItem label="Workspace" value={selectedLicense.workspace_name} />
              <MaInfoItem label="Status" value={<span className={`badge ${statusTone(selectedLicense.status)}`}>{formatStatusLabel(selectedLicense.status)}</span>} />
              <MaInfoItem label="Max Users" value={selectedLicense.max_users || selectedLicense.max_collaborators} />
              <MaInfoItem label="Active Users" value={selectedLicense.active_user_count} />
              <MaInfoItem label="Additional Users Allowed" value={selectedLicense.max_additional_users ?? Math.max((selectedLicense.total_allowed_users ?? selectedLicense.max_collaborators) - 1, 0)} />
              <MaInfoItem label="Available Slots" value={selectedLicense.available_slots ?? Math.max((selectedLicense.total_allowed_users ?? selectedLicense.max_collaborators) - (selectedLicense.current_active_users ?? selectedLicense.active_user_count), 0)} />
              <MaInfoItem label="Expiry" value={formatDateTime(selectedLicense.expires_at)} />
              <MaInfoItem label="Start Date" value={formatDateTime(selectedLicense.start_date)} />
              <MaInfoItem label="Renewal Date" value={formatDateTime(selectedLicense.renewal_date)} />
              <MaInfoItem label="Permission Version" value={selectedLicense.permission_version || 1} />
              <MaInfoItem label="Created" value={formatDateTime(selectedLicense.created_at)} />
              <MaInfoItem label="Updated" value={formatDateTime(selectedLicense.updated_at)} />
              <MaInfoItem label="Access Sync" value={selectedLicense.access_mapping_status?.normal_edox_access_active ? "Normal Edox mapped" : "Needs sync"} />
            </MaInfoGrid>
            <div className="ma-actions-row">
              <button className="btn-secondary" type="button" onClick={() => resendLicenseEmail(selectedLicense.id)}>
                Resend License Email
              </button>
            </div>

            {selectedLicense.notes?.split("\n").slice(1).join("\n").trim() ? (
              <div className="ma-detail-section">
                <h3 className="ma-detail-title">Notes</h3>
                <p className="ma-detail-text">{selectedLicense.notes?.split("\n").slice(1).join("\n")}</p>
              </div>
            ) : null}

            <div className="ma-detail-section">
              <h3 className="ma-detail-title">Allowed Access</h3>
              {renderAccessGroups(deriveAllowedAccess(selectedLicense.allowed_access, selectedLicense.allowed_features, features))}
            </div>
          </div>
        )}
      </MaModal>

      <MaConfirm
        open={!!confirmTarget}
        title="Confirm License Action"
        description="This action updates license availability and may change normal Edox workspace access for linked users."
        onCancel={() => setConfirmTarget(null)}
        onConfirm={runAction}
        confirmLabel="Yes, continue"
      />
    </section>
  );
}

export const CreateLicense = LicenseList;
export const EditLicense = LicenseList;
