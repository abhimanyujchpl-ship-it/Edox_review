import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Plus, RefreshCw, ShieldCheck, Trash2, UserCog, X } from "lucide-react";

import api from "../../../lib/api";
import { useAuth } from "../../../contexts/AuthContext";
import { useToast } from "../../../contexts/ToastContext";
import { isLicenseReadOnly } from "../../../lib/permissions";
import AdminLicenseAccessLegacyPage from "./AdminLicenseAccessLegacyPage";

type CurrentLicense = {
  license_id: number;
  workspace_id: number;
  license_name: string;
  plan_name: string | null;
  status: string;
  expires_at: string | null;
  owner_included: boolean;
  max_additional_users: number;
  total_allowed_users: number;
  assigned_users_used: number;
  current_active_users: number;
  available_slots: number;
  modules: string[];
  entities: Record<string, string[]>;
};

type AssignmentRow = {
  id: number;
  admin_user_id: number;
  license_id: number;
  workspace_id: number;
  email: string;
  name: string | null;
  assigned_user_id: number | null;
  status: "pending" | "active" | "disabled" | "removed";
  role: "owner" | "admin" | "editor" | "reviewer" | "viewer";
  module_keys: string[];
  module_entities: Record<string, string[]>;
  group_ids: number[];
  entity_ids: number[];
  permissions: Record<string, boolean>;
  license_name: string | null;
  last_login_at: string | null;
  activated_at: string | null;
  created_at: string | null;
  updated_at: string | null;
};

type AssignmentsResponse = {
  current_license: CurrentLicense | null;
  assignments: AssignmentRow[];
};

type AssignableAccessResponse = {
  license_id: number | null;
  workspace_id: number | null;
  modules: string[];
  entities: Record<string, string[]>;
};

type GroupOption = {
  id: number;
  name: string;
  is_active: boolean;
};

type EntityOption = {
  id: number;
  display_name: string;
  is_active: boolean;
};

type EditorState = {
  id: number | null;
  email: string;
  name: string;
  role: "admin" | "editor" | "reviewer" | "viewer";
  module_keys: string[];
  module_entities: Record<string, string[]>;
  group_ids: number[];
  entity_ids: number[];
  permissions: Record<string, boolean>;
  status: "active" | "disabled";
};

type FormErrors = {
  email?: string;
  access?: string;
};

const ACTION_OPTIONS: Array<{ key: string; label: string }> = [
  { key: "view", label: "View" },
  { key: "create", label: "Create" },
  { key: "edit", label: "Edit" },
  { key: "delete", label: "Delete" },
  { key: "export", label: "Download/Export" },
  { key: "approve", label: "Approve" },
];

const MODULE_ORDER = [
  "admin",
  "external_connectors",
  "connectors",
  "compliance",
  "gst_portal",
  "finance_reporting",
  "books_closure",
  "payroll",
  "tracker",
  "books",
  "builder_to_portal",
];

function emptyEditor(): EditorState {
  return {
    id: null,
    email: "",
    name: "",
    role: "viewer",
    module_keys: [],
    module_entities: {},
    group_ids: [],
    entity_ids: [],
    permissions: {
      view: true,
      create: false,
      edit: false,
      delete: false,
      export: true,
      approve: false,
    },
    status: "active",
  };
}

function normalizeKey(raw: string): string {
  return (raw || "").trim().toLowerCase().replace(/-/g, "_");
}

function uniqueKeys(values: string[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const value of values) {
    const normalized = normalizeKey(value);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    output.push(normalized);
  }
  return output;
}

function normalizeModuleEntities(raw: Record<string, string[]> | null | undefined): Record<string, string[]> {
  const normalized: Record<string, string[]> = {};
  for (const [moduleKeyRaw, entityList] of Object.entries(raw || {})) {
    const moduleKey = normalizeKey(moduleKeyRaw);
    if (!moduleKey) continue;
    const normalizedEntities = uniqueKeys(Array.isArray(entityList) ? entityList : []);
    if (normalizedEntities.length) {
      normalized[moduleKey] = normalizedEntities;
    }
  }
  return normalized;
}

function restrictAccessToLicensedScope(
  moduleKeysRaw: string[],
  moduleEntitiesRaw: Record<string, string[]>,
  licensedModuleSet: Set<string>,
  licenseEntitiesByModule: Record<string, string[]>
): { module_keys: string[]; module_entities: Record<string, string[]> } {
  const normalizedModuleEntities = normalizeModuleEntities(moduleEntitiesRaw);
  const scopedEntities: Record<string, string[]> = {};

  for (const [moduleKey, entityValues] of Object.entries(normalizedModuleEntities)) {
    if (!licensedModuleSet.has(moduleKey)) continue;
    const allowedEntitySet = new Set(licenseEntitiesByModule[moduleKey] || []);
    const scopedValues = uniqueKeys(entityValues.filter((entityKey) => allowedEntitySet.has(entityKey)));
    if (scopedValues.length) {
      scopedEntities[moduleKey] = scopedValues;
    }
  }

  const scopedModules = uniqueKeys(
    [...moduleKeysRaw, ...Object.keys(normalizedModuleEntities)].map((item) => normalizeKey(item)).filter((moduleKey) => licensedModuleSet.has(moduleKey))
  );
  return {
    module_keys: uniqueKeys([...scopedModules, ...Object.keys(scopedEntities)]),
    module_entities: scopedEntities,
  };
}

function titleCase(raw: string) {
  return normalizeKey(raw)
    .replace(/_/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((item) => item.charAt(0).toUpperCase() + item.slice(1))
    .join(" ");
}

function formatAccessSummary(moduleKeysRaw: string[], moduleEntitiesRaw: Record<string, string[]>) {
  const moduleEntities = normalizeModuleEntities(moduleEntitiesRaw);
  const modules = uniqueKeys([...moduleKeysRaw, ...Object.keys(moduleEntities)]);
  if (!modules.length) return "-";
  return modules
    .map((moduleKey) => {
      const entities = moduleEntities[moduleKey] || [];
      return entities.length
        ? `${titleCase(moduleKey)} (${entities.map((entity) => titleCase(entity)).join(", ")})`
        : titleCase(moduleKey);
    })
    .join(" | ");
}

function isEmptyAccess(access: { modules: string[]; entities: Record<string, string[]> }): boolean {
  return !access.modules.length && !Object.keys(access.entities).length;
}

export default function AdminLicenseAccessPage() {
  const [useLegacyPage, setUseLegacyPage] = useState(false);

  if (useLegacyPage) {
    return <AdminLicenseAccessLegacyPage />;
  }

  return <AdminLicenseAssignmentsPage onLegacyFallback={() => setUseLegacyPage(true)} />;
}

function AdminLicenseAssignmentsPage({ onLegacyFallback }: { onLegacyFallback: () => void }) {
  const toast = useToast();
  const { user, refreshUser } = useAuth();
  const readOnly = isLicenseReadOnly(user);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [license, setLicense] = useState<CurrentLicense | null>(null);
  const [assignableAccess, setAssignableAccess] = useState<{ modules: string[]; entities: Record<string, string[]> }>({
    modules: [],
    entities: {},
  });
  const [assignableAccessError, setAssignableAccessError] = useState("");
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [groups, setGroups] = useState<GroupOption[]>([]);
  const [entities, setEntities] = useState<EntityOption[]>([]);

  const [showEditor, setShowEditor] = useState(false);
  const [editor, setEditor] = useState<EditorState>(emptyEditor());
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({});

  const activeAssignments = useMemo(
    () => assignments.filter((item) => item.status === "active" || item.status === "pending"),
    [assignments]
  );

  const normalizedAssignableModules = useMemo(() => uniqueKeys(assignableAccess.modules || []), [assignableAccess]);
  const licenseEntitiesByModule = useMemo(() => normalizeModuleEntities(assignableAccess.entities || {}), [assignableAccess]);

  const licensedModuleSet = useMemo(() => {
    return new Set(uniqueKeys([...normalizedAssignableModules, ...Object.keys(licenseEntitiesByModule)]));
  }, [normalizedAssignableModules, licenseEntitiesByModule]);

  const visibleModuleKeys = useMemo(() => {
    const licensedKeys = uniqueKeys([...normalizedAssignableModules, ...Object.keys(licenseEntitiesByModule)]).filter((moduleKey) => licensedModuleSet.has(moduleKey));
    const licensedSet = new Set(licensedKeys);
    const ordered = uniqueKeys([...MODULE_ORDER.filter((moduleKey) => licensedSet.has(moduleKey)), ...licensedKeys]);
    return ordered.filter((moduleKey) => (licenseEntitiesByModule[moduleKey] || []).length > 0);
  }, [normalizedAssignableModules, licenseEntitiesByModule, licensedModuleSet]);

  async function loadPage() {
    setLoading(true);
    setError("");
    setAssignableAccessError("");
    try {
      const [assignmentsRes, groupsRes, entitiesRes, assignableAccessRes] = await Promise.all([
        api.get<AssignmentsResponse>("/admin/assignments"),
        api.get<GroupOption[]>("/companies/groups"),
        api.get<EntityOption[]>("/companies"),
        api.get<AssignableAccessResponse>("/admin/assignable-access"),
      ]);

      const currentLicense = assignmentsRes.data?.current_license || null;
      const assignableAccess = assignableAccessRes.data;
      const normalizedModules = uniqueKeys(assignableAccess?.modules || []);
      const normalizedEntities = normalizeModuleEntities(assignableAccess?.entities || {});
      setAssignableAccess({
        modules: normalizedModules,
        entities: normalizedEntities,
      });
      const mergedLicense = currentLicense
        ? {
            ...currentLicense,
            modules: normalizedModules,
            entities: normalizedEntities,
          }
        : null;

      setLicense(mergedLicense);
      setAssignments(assignmentsRes.data?.assignments || []);
      setGroups((groupsRes.data || []).filter((item) => item.is_active));
      setEntities((entitiesRes.data || []).filter((item) => item.is_active));
    } catch (err: any) {
      if (err?.response?.status === 404 && err?.response?.data?.detail === "Not Found") {
        onLegacyFallback();
        return;
      }
      const detail = err?.response?.data?.detail || "Failed to load assignment data.";
      setError(detail);
      setAssignableAccessError("Could not load licensed features. Please refresh.");
      setAssignableAccess({ modules: [], entities: {} });
      setLicense(null);
      setAssignments([]);
      setGroups([]);
      setEntities([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPage();
  }, []);

  async function fetchLatestAssignableSnapshot(): Promise<{ moduleSet: Set<string>; entitiesByModule: Record<string, string[]> }> {
    try {
      const response = await api.get<AssignableAccessResponse>("/admin/assignable-access");
      const modules = uniqueKeys(response.data?.modules || []);
      const entities = normalizeModuleEntities(response.data?.entities || {});
      setAssignableAccessError("");
      setAssignableAccess({
        modules,
        entities,
      });
      setLicense((prev) =>
        prev
          ? {
              ...prev,
              modules,
              entities,
            }
          : prev
      );
      return { moduleSet: new Set(uniqueKeys([...modules, ...Object.keys(entities)])), entitiesByModule: entities };
    } catch {
      setAssignableAccessError("Could not load licensed features. Please refresh.");
      return { moduleSet: new Set(uniqueKeys([...normalizedAssignableModules, ...Object.keys(licenseEntitiesByModule)])), entitiesByModule: licenseEntitiesByModule };
    }
  }

  async function openCreate() {
    await fetchLatestAssignableSnapshot();
    setFieldErrors({});
    setEditor(emptyEditor());
    setShowEditor(true);
  }

  async function openEdit(item: AssignmentRow) {
    const latestAssignable = await fetchLatestAssignableSnapshot();
    const moduleEntities = normalizeModuleEntities(item.module_entities);
    const scopedAccess = restrictAccessToLicensedScope(
      item.module_keys,
      moduleEntities,
      latestAssignable.moduleSet,
      latestAssignable.entitiesByModule
    );

    setFieldErrors({});
    setEditor({
      id: item.id,
      email: item.email,
      name: item.name || "",
      role: item.role === "owner" ? "admin" : item.role,
      module_keys: scopedAccess.module_keys,
      module_entities: scopedAccess.module_entities,
      group_ids: [...item.group_ids],
      entity_ids: [...item.entity_ids],
      permissions: {
        view: true,
        create: Boolean(item.permissions?.create),
        edit: Boolean(item.permissions?.edit),
        delete: Boolean(item.permissions?.delete),
        export: item.permissions?.export !== false,
        approve: Boolean(item.permissions?.approve),
      },
      status: item.status === "disabled" ? "disabled" : "active",
    });
    setShowEditor(true);
  }

  function toggleArrayValue(list: number[], value: number): number[] {
    return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
  }

  function toggleModule(moduleKeyRaw: string) {
    const moduleKey = normalizeKey(moduleKeyRaw);
    if (!licensedModuleSet.has(moduleKey)) return;
    setEditor((prev) => {
      const selected = prev.module_keys.includes(moduleKey);
      if (selected) {
        const nextModuleEntities = { ...prev.module_entities };
        delete nextModuleEntities[moduleKey];
        return {
          ...prev,
          module_keys: prev.module_keys.filter((item) => item !== moduleKey),
          module_entities: nextModuleEntities,
        };
      }
      return {
        ...prev,
        module_keys: uniqueKeys([...prev.module_keys, moduleKey]),
      };
    });
  }

  function toggleModuleEntity(moduleKeyRaw: string, entityKeyRaw: string) {
    const moduleKey = normalizeKey(moduleKeyRaw);
    const entityKey = normalizeKey(entityKeyRaw);
    if (!licensedModuleSet.has(moduleKey)) return;
    const allowedEntitySet = new Set(licenseEntitiesByModule[moduleKey] || []);
    if (!allowedEntitySet.has(entityKey)) return;
    setEditor((prev) => {
      const selectedEntities = prev.module_entities[moduleKey] || [];
      const nextEntities = selectedEntities.includes(entityKey)
        ? selectedEntities.filter((item) => item !== entityKey)
        : [...selectedEntities, entityKey];
      const nextModuleEntities = { ...prev.module_entities };
      if (nextEntities.length) {
        nextModuleEntities[moduleKey] = uniqueKeys(nextEntities);
      } else {
        delete nextModuleEntities[moduleKey];
      }
      return {
        ...prev,
        module_keys: uniqueKeys([...prev.module_keys, moduleKey]),
        module_entities: nextModuleEntities,
      };
    });
  }

  function selectAllModuleEntities(moduleKeyRaw: string) {
    const moduleKey = normalizeKey(moduleKeyRaw);
    if (!licensedModuleSet.has(moduleKey)) return;
    const allowedEntities = licenseEntitiesByModule[moduleKey] || [];
    setEditor((prev) => ({
      ...prev,
      module_keys: uniqueKeys([...prev.module_keys, moduleKey]),
      module_entities: {
        ...prev.module_entities,
        [moduleKey]: [...allowedEntities],
      },
    }));
  }

  function clearModuleEntities(moduleKeyRaw: string) {
    const moduleKey = normalizeKey(moduleKeyRaw);
    setEditor((prev) => {
      const nextModuleEntities = { ...prev.module_entities };
      delete nextModuleEntities[moduleKey];
      return {
        ...prev,
        module_entities: nextModuleEntities,
      };
    });
  }

  async function saveAssignment() {
    if (readOnly) {
      toast.error("License expired. Workspace is read-only. Please renew your license.");
      return;
    }
    if (!license) {
      toast.error("No active license context found.");
      return;
    }
    if (assignableAccessError) {
      toast.error(assignableAccessError);
      return;
    }

    const nextErrors: FormErrors = {};
    const normalizedEmail = editor.email.trim().toLowerCase();
    if (!normalizedEmail) {
      nextErrors.email = "Email is required.";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      nextErrors.email = "Enter a valid email address.";
    }

    const normalizedModuleEntities = normalizeModuleEntities(editor.module_entities);
    const scopedAccess = restrictAccessToLicensedScope(
      editor.module_keys,
      normalizedModuleEntities,
      licensedModuleSet,
      licenseEntitiesByModule
    );
    if (!visibleModuleKeys.length) {
      nextErrors.access = "No licensed features are available to assign. Please contact Master Admin to extend this license.";
    } else if (!scopedAccess.module_keys.length) {
      nextErrors.access = "Select at least one licensed module or entity for this user.";
    }

    if (Object.keys(nextErrors).length) {
      setFieldErrors(nextErrors);
      return;
    }

    setSaving(true);
    setFieldErrors({});
    try {
      const isCurrentUser = normalizeKey(user?.email || "") === normalizeKey(normalizedEmail);
      const payload = {
        email: normalizedEmail,
        name: editor.name.trim() || null,
        role: editor.role,
        module_keys: scopedAccess.module_keys,
        module_entities: scopedAccess.module_entities,
        group_ids: editor.group_ids,
        entity_ids: editor.entity_ids,
        permissions: editor.permissions,
      };

      if (editor.id) {
        await api.patch(`/admin/assignments/${editor.id}`, {
          ...payload,
          status: editor.status,
        });
        toast.success("Assignment updated.");
      } else {
        await api.post("/admin/assignments", {
          ...payload,
          license_id: license.workspace_id,
        });
        toast.success("User access assigned successfully. The user can now register or login with this email.");
      }

      await loadPage();
      if (isCurrentUser) {
        await refreshUser();
      }
      setShowEditor(false);
    } catch (err: any) {
      const detail = err?.response?.data?.detail || "Failed to save assignment.";
      toast.error(detail);
    } finally {
      setSaving(false);
    }
  }

  async function setAssignmentStatus(item: AssignmentRow, nextStatus: "active" | "disabled") {
    if (readOnly) {
      toast.error("License expired. Workspace is read-only. Please renew your license.");
      return;
    }
    try {
      await api.patch(`/admin/assignments/${item.id}/status`, { status: nextStatus });
      await loadPage();
      if (normalizeKey(user?.email || "") === normalizeKey(item.email)) {
        await refreshUser();
      }
      toast.success(nextStatus === "active" ? "Assignment enabled." : "Assignment disabled.");
    } catch (err: any) {
      const detail = err?.response?.data?.detail || "Failed to update assignment status.";
      toast.error(detail);
    }
  }

  async function removeAssignment(item: AssignmentRow) {
    if (readOnly) {
      toast.error("License expired. Workspace is read-only. Please renew your license.");
      return;
    }
    if (!window.confirm("Remove this assignment?")) return;
    try {
      await api.delete(`/admin/assignments/${item.id}`);
      await loadPage();
      if (normalizeKey(user?.email || "") === normalizeKey(item.email)) {
        await refreshUser();
      }
      toast.success("Assignment removed.");
    } catch (err: any) {
      const detail = err?.response?.data?.detail || "Failed to remove assignment.";
      toast.error(detail);
    }
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center gap-2">
        <UserCog className="w-5 h-5 text-slate-700" />
        <h1 className="text-xl font-bold text-slate-900">Assign User Access</h1>
      </div>

      {error ? <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div> : null}
      {assignableAccessError ? <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{assignableAccessError}</div> : null}

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-[240px]">
            <p className="text-[11px] uppercase tracking-wide text-slate-500">Active License</p>
            <p className="text-sm font-semibold text-slate-900">{license?.license_name || "-"}</p>
            <p className="mt-1 text-xs text-slate-500">Plan: {license?.plan_name || "-"}</p>
            <p className="mt-1 text-xs text-slate-500">Status: {license?.status || "-"}</p>
            <p className="mt-1 text-xs text-slate-500">
              Expiry: {license?.expires_at ? new Date(license.expires_at).toLocaleDateString() : "-"}
            </p>
          </div>
          <div className="min-w-[180px]">
            <p className="text-[11px] uppercase tracking-wide text-slate-500">License Usage</p>
            <p className="text-sm font-semibold text-slate-900">
              {license?.current_active_users ?? 0} / {license?.total_allowed_users ?? 0}
            </p>
            <p className="mt-1 text-xs text-slate-500">Available slots: {license?.available_slots ?? 0}</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={loadPage}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
            <button
              onClick={openCreate}
              disabled={!license || readOnly || Boolean(assignableAccessError)}
              className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Assignment
            </button>
          </div>
        </div>

        <div className="mt-4">
          <p className="text-[11px] uppercase tracking-wide text-slate-500">Licensed Modules</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {visibleModuleKeys.map((moduleKey) => (
              <span key={moduleKey} className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                {titleCase(moduleKey)}
              </span>
            ))}
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold text-slate-900">Assigned Users</p>
            <p className="text-xs text-slate-500">{activeAssignments.length} active/pending assignments</p>
          </div>
          <ShieldCheck className="w-4 h-4 text-slate-400" />
        </div>

        {loading ? (
          <div className="p-6 text-center text-xs text-slate-400">Loading...</div>
        ) : assignments.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">No assignments yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left px-3 py-2 font-semibold">User</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                  <th className="text-left px-3 py-2 font-semibold">Access</th>
                  <th className="text-left px-3 py-2 font-semibold">Groups</th>
                  <th className="text-left px-3 py-2 font-semibold">Entities</th>
                  <th className="text-left px-3 py-2 font-semibold">Last Login</th>
                  <th className="text-left px-3 py-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {assignments.map((item) => (
                  <tr key={item.id} className="border-b border-slate-50 hover:bg-slate-50/60">
                    <td className="px-3 py-2">
                      <p className="font-medium text-slate-800">{item.name || item.email}</p>
                      <p className="text-[11px] text-slate-500">{item.email}</p>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={[
                          "inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold",
                          item.status === "active" || item.status === "pending"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-amber-50 text-amber-700",
                        ].join(" ")}
                      >
                        {item.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {(() => {
                        const scoped = restrictAccessToLicensedScope(
                          item.module_keys,
                          item.module_entities,
                          licensedModuleSet,
                          licenseEntitiesByModule
                        );
                        return formatAccessSummary(scoped.module_keys, scoped.module_entities);
                      })()}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{item.group_ids.length ? item.group_ids.join(", ") : "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{item.entity_ids.length ? item.entity_ids.join(", ") : "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{item.last_login_at ? new Date(item.last_login_at).toLocaleString() : "-"}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-1.5">
                        <button onClick={() => openEdit(item)} className="h-7 px-2 rounded-md border border-slate-200 text-[11px] text-slate-700 hover:bg-slate-100">
                          Edit
                        </button>
                        {item.status === "disabled" ? (
                          <button
                            onClick={() => setAssignmentStatus(item, "active")}
                            className="h-7 px-2 rounded-md border border-emerald-200 text-[11px] text-emerald-700 hover:bg-emerald-50"
                          >
                            Enable
                          </button>
                        ) : (
                          <button
                            onClick={() => setAssignmentStatus(item, "disabled")}
                            className="h-7 px-2 rounded-md border border-amber-200 text-[11px] text-amber-700 hover:bg-amber-50"
                          >
                            Disable
                          </button>
                        )}
                        <button
                          onClick={() => removeAssignment(item)}
                          className="h-7 px-2 rounded-md border border-rose-200 text-[11px] text-rose-700 hover:bg-rose-50 inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showEditor && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="w-full max-w-4xl bg-white rounded-2xl border border-slate-200 shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold text-slate-900">{editor.id ? "Edit Assignment" : "Assign User Access"}</p>
                <p className="text-xs text-slate-500">Final access cannot exceed license permissions.</p>
              </div>
              <button onClick={() => setShowEditor(false)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Email Address" required>
                  <input
                    type="email"
                    value={editor.email}
                    disabled={Boolean(editor.id)}
                    onChange={(event) => {
                      const value = event.target.value;
                      setEditor((prev) => ({ ...prev, email: value }));
                      setFieldErrors((prev) => ({ ...prev, email: undefined }));
                    }}
                    placeholder="user@example.com"
                    className={inputClass}
                  />
                  {fieldErrors.email ? <p className="mt-1 text-[11px] text-rose-600">{fieldErrors.email}</p> : null}
                </Field>
                <Field label="Full Name (Optional)">
                  <input
                    type="text"
                    value={editor.name}
                    onChange={(event) => setEditor((prev) => ({ ...prev, name: event.target.value }))}
                    placeholder="User name"
                    className={inputClass}
                  />
                </Field>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Role">
                  <select
                    value={editor.role}
                    onChange={(event) => setEditor((prev) => ({ ...prev, role: event.target.value as EditorState["role"] }))}
                    className={inputClass}
                  >
                    <option value="admin">Admin</option>
                    <option value="editor">Editor</option>
                    <option value="reviewer">Reviewer</option>
                    <option value="viewer">Viewer</option>
                  </select>
                </Field>
                <Field label="Status">
                  <select
                    value={editor.status}
                    onChange={(event) => setEditor((prev) => ({ ...prev, status: event.target.value as EditorState["status"] }))}
                    className={inputClass}
                  >
                    <option value="active">Active</option>
                    <option value="disabled">Disabled</option>
                  </select>
                </Field>
              </div>

              <Field label="Allowed Modules & Internal Features">
                <div className="rounded-xl border border-slate-200 p-3 max-h-[320px] overflow-y-auto space-y-3">
                  {!visibleModuleKeys.length ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                      No licensed features are available to assign. Please contact Master Admin to extend this license.
                    </div>
                  ) : null}
                  {visibleModuleKeys.map((moduleKey) => {
                    const moduleSelected = editor.module_keys.includes(moduleKey);
                    const licensedEntities = licenseEntitiesByModule[moduleKey] || [];
                    const allEntities = uniqueKeys([...licensedEntities]);
                    const selectedEntities = editor.module_entities[moduleKey] || [];
                    const selectedEntitySet = new Set(selectedEntities);
                    return (
                      <div key={moduleKey} className="rounded-xl border border-slate-200 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-3">
                          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
                            <input
                              type="checkbox"
                              checked={moduleSelected}
                              onChange={() => toggleModule(moduleKey)}
                            />
                            {titleCase(moduleKey)}
                          </label>
                          <div className="text-[10px] text-slate-500">
                            {allEntities.length ? `${selectedEntities.length} of ${allEntities.length} selected` : "No internal entities"}
                          </div>
                        </div>

                        {allEntities.length ? (
                          <>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={!moduleSelected || !licensedEntities.length}
                                onClick={() => selectAllModuleEntities(moduleKey)}
                                className="h-7 px-2 rounded-md border border-slate-200 text-[10px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                Select all
                              </button>
                              <button
                                type="button"
                                disabled={!moduleSelected}
                                onClick={() => clearModuleEntities(moduleKey)}
                                className="h-7 px-2 rounded-md border border-slate-200 text-[10px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                Clear
                              </button>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {allEntities.map((entityKey) => {
                                return (
                                  <label
                                    key={`${moduleKey}-${entityKey}`}
                                    className="h-8 px-2 rounded-md border border-slate-200 text-[11px] text-slate-700 flex items-center gap-2"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={selectedEntitySet.has(entityKey)}
                                      onChange={() => toggleModuleEntity(moduleKey, entityKey)}
                                    />
                                    <span>{titleCase(entityKey)}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
                {fieldErrors.access ? <p className="mt-1 text-[11px] text-rose-600">{fieldErrors.access}</p> : null}
              </Field>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Groups">
                  <div className="rounded-xl border border-slate-200 p-3 max-h-40 overflow-y-auto space-y-1.5">
                    {groups.length === 0 ? (
                      <p className="text-[11px] text-slate-400">No groups</p>
                    ) : (
                      groups.map((group) => {
                        const selected = editor.group_ids.includes(group.id);
                        return (
                          <label key={group.id} className="flex items-center gap-2 text-xs text-slate-700">
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() =>
                                setEditor((prev) => ({
                                  ...prev,
                                  group_ids: toggleArrayValue(prev.group_ids, group.id),
                                }))
                              }
                            />
                            {group.name}
                          </label>
                        );
                      })
                    )}
                  </div>
                </Field>

                <Field label="Business Entities">
                  <div className="rounded-xl border border-slate-200 p-3 max-h-40 overflow-y-auto space-y-1.5">
                    {entities.length === 0 ? (
                      <p className="text-[11px] text-slate-400">No entities</p>
                    ) : (
                      entities.map((entity) => {
                        const selected = editor.entity_ids.includes(entity.id);
                        return (
                          <label key={entity.id} className="flex items-center gap-2 text-xs text-slate-700">
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() =>
                                setEditor((prev) => ({
                                  ...prev,
                                  entity_ids: toggleArrayValue(prev.entity_ids, entity.id),
                                }))
                              }
                            />
                            {entity.display_name}
                          </label>
                        );
                      })
                    )}
                  </div>
                </Field>
              </div>

              <Field label="Permissions">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {ACTION_OPTIONS.map((option) => (
                    <label key={option.key} className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(editor.permissions[option.key])}
                        onChange={(event) =>
                          setEditor((prev) => ({
                            ...prev,
                            permissions: { ...prev.permissions, [option.key]: event.target.checked },
                          }))
                        }
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
              </Field>
            </div>

            <div className="px-5 py-4 border-t border-slate-100 flex items-center justify-end gap-2 sticky bottom-0 bg-white">
              <button
                onClick={() => setShowEditor(false)}
                className="h-10 px-4 rounded-xl border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={saveAssignment}
                disabled={saving || !visibleModuleKeys.length || Boolean(assignableAccessError) || isEmptyAccess(assignableAccess)}
                className="h-10 px-4 rounded-xl bg-primary-600 text-white text-xs font-semibold hover:bg-primary-700 disabled:opacity-50"
              >
                {saving ? "Saving..." : editor.id ? "Save Access" : "Save User Access"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return (
    <div>
      <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">
        {label}
        {required ? <span className="text-rose-600"> *</span> : null}
      </label>
      {children}
    </div>
  );
}

const inputClass =
  "w-full h-10 px-3 rounded-xl border border-slate-200 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500/40";
