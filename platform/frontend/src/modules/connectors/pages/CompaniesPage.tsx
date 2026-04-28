import { useEffect, useMemo, useState } from "react";
import { Building2, Edit2, GitBranch, Layers, Plus, Save, Trash2, X } from "lucide-react";

import api from "../../../lib/api";
import { useToast } from "../../../contexts/ToastContext";

type TabKey = "groups" | "entities" | "branches";

type License = {
  id: number;
  license_name: string;
  owner_username: string | null;
  is_active: boolean;
};

type Group = {
  id: number;
  workspace_id: number;
  name: string;
  series_code: string;
  is_active: boolean;
};

type Entity = {
  id: number;
  workspace_id: number | null;
  workspace_name: string | null;
  group_id: number | null;
  group_name: string | null;
  group_series_code: string | null;
  entity_code: string | null;
  has_multiple_branches: boolean;
  display_name: string;
  tally_company_name: string;
  tally_host: string;
  tally_port: number;
  is_active: boolean;
  sync_frequency_minutes: number;
  sync_from_date: string | null;
  enable_einvoice: boolean;
  enable_ewaybill: boolean;
  enable_stock: boolean;
  enable_cost_centre_extraction: boolean;
  gstin: string | null;
  branch_name: string | null;
  notes: string | null;
};

type Branch = {
  id: number;
  entity_id: number;
  branch_name: string;
  branch_code: string | null;
  is_primary: boolean;
  is_active: boolean;
};

type GroupForm = {
  name: string;
  series_code: string;
};

type EntityForm = {
  group_id: number;
  entity_code: string;
  has_multiple_branches: boolean;
  display_name: string;
  tally_company_name: string;
  tally_host: string;
  tally_port: number;
  is_active: boolean;
  sync_frequency_minutes: number;
  sync_from_date: string;
  enable_einvoice: boolean;
  enable_ewaybill: boolean;
  enable_stock: boolean;
  enable_cost_centre_extraction: boolean;
  gstin: string;
  branch_name: string;
  notes: string;
};

type BranchForm = {
  branch_name: string;
  branch_code: string;
  is_primary: boolean;
  is_active: boolean;
};

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "groups", label: "Groups" },
  { key: "entities", label: "Entities" },
  { key: "branches", label: "Branches" }
];
const ENTITIES_UPDATED_EVENT = "entities-updated";

const EMPTY_GROUP_FORM: GroupForm = {
  name: "",
  series_code: ""
};

function makeEmptyEntityForm(groupId: number): EntityForm {
  return {
    group_id: groupId,
    entity_code: "",
    has_multiple_branches: false,
    display_name: "",
    tally_company_name: "",
    tally_host: "localhost",
    tally_port: 9000,
    is_active: true,
    sync_frequency_minutes: 30,
    sync_from_date: "",
    enable_einvoice: true,
    enable_ewaybill: true,
    enable_stock: true,
    enable_cost_centre_extraction: false,
    gstin: "",
    branch_name: "",
    notes: ""
  };
}

const EMPTY_BRANCH_FORM: BranchForm = {
  branch_name: "",
  branch_code: "",
  is_primary: false,
  is_active: true
};

export default function CompaniesPage() {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<TabKey>("groups");

  const [license, setLicense] = useState<License | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);

  const [loading, setLoading] = useState(true);
  const [globalError, setGlobalError] = useState("");

  const [showGroupModal, setShowGroupModal] = useState(false);
  const [groupForm, setGroupForm] = useState<GroupForm>(EMPTY_GROUP_FORM);
  const [groupSaving, setGroupSaving] = useState(false);
  const [groupError, setGroupError] = useState("");

  const [showEntityModal, setShowEntityModal] = useState(false);
  const [editingEntity, setEditingEntity] = useState<Entity | null>(null);
  const [entityForm, setEntityForm] = useState<EntityForm>(makeEmptyEntityForm(0));
  const [entitySaving, setEntitySaving] = useState(false);
  const [entityError, setEntityError] = useState("");

  const [showBranchModal, setShowBranchModal] = useState(false);
  const [selectedEntityId, setSelectedEntityId] = useState<number | null>(null);
  const [branchForm, setBranchForm] = useState<BranchForm>(EMPTY_BRANCH_FORM);
  const [branchSaving, setBranchSaving] = useState(false);
  const [branchError, setBranchError] = useState("");
  const [branchLoading, setBranchLoading] = useState(false);

  const selectedEntity = useMemo(
    () => entities.find((entity) => entity.id === selectedEntityId) || null,
    [entities, selectedEntityId]
  );

  const groupEntityCount = useMemo(() => {
    const counts = new Map<number, number>();
    for (const entity of entities) {
      if (!entity.group_id) continue;
      counts.set(entity.group_id, (counts.get(entity.group_id) || 0) + 1);
    }
    return counts;
  }, [entities]);

  function notifyEntitiesUpdated() {
    window.dispatchEvent(new Event(ENTITIES_UPDATED_EVENT));
  }

  async function getWithRetry<T>(url: string, attempts = 2): Promise<T> {
    let lastError: unknown = null;
    for (let i = 0; i < attempts; i += 1) {
      try {
        const response = await api.get<T>(url);
        return response.data;
      } catch (error) {
        lastError = error;
        if (i < attempts - 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 300));
        }
      }
    }
    throw lastError;
  }

  function getApiErrorDetail(error: unknown, fallback: string): string {
    const err = error as {
      response?: { status?: number; data?: { detail?: string } };
      message?: string;
    };
    const detail = err?.response?.data?.detail;
    const status = err?.response?.status;
    if (typeof detail === "string" && detail.trim()) return detail;
    if (typeof status === "number") return `${fallback} (HTTP ${status})`;
    return err?.message || fallback;
  }

  async function loadBaseData() {
    setLoading(true);
    setGlobalError("");
    const [licenseResult, groupsResult, entitiesResult] = await Promise.allSettled([
      getWithRetry<License>("/companies/license"),
      getWithRetry<Group[]>("/companies/groups"),
      getWithRetry<Entity[]>("/companies"),
    ]);

    if (licenseResult.status === "fulfilled") {
      setLicense(licenseResult.value);
    }
    if (groupsResult.status === "fulfilled") {
      const nextGroups = groupsResult.value || [];
      setGroups(nextGroups);
      if (nextGroups.length > 0 && !nextGroups.some((group) => group.id === entityForm.group_id)) {
        setEntityForm((prev) => ({ ...prev, group_id: nextGroups[0].id }));
      }
    }
    if (entitiesResult.status === "fulfilled") {
      const nextEntities = entitiesResult.value || [];
      setEntities(nextEntities);
      if (selectedEntityId && !nextEntities.some((entity) => entity.id === selectedEntityId)) {
        setSelectedEntityId(null);
        setBranches([]);
      }
    }

    const errors: string[] = [];
    if (licenseResult.status === "rejected") {
      errors.push(getApiErrorDetail(licenseResult.reason, "License request failed"));
    }
    if (groupsResult.status === "rejected") {
      errors.push(getApiErrorDetail(groupsResult.reason, "Groups request failed"));
    }
    if (entitiesResult.status === "rejected") {
      errors.push(getApiErrorDetail(entitiesResult.reason, "Entities request failed"));
    }
    if (errors.length > 0) {
      setGlobalError(errors.join(" | "));
    }
    setLoading(false);
  }

  async function loadBranches(entityId: number) {
    setBranchLoading(true);
    setBranchError("");
    try {
      const response = await api.get<Branch[]>(`/companies/${entityId}/branches`);
      setBranches(response.data || []);
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Failed to load branches.";
      setBranchError(detail);
      setBranches([]);
    } finally {
      setBranchLoading(false);
    }
  }

  useEffect(() => {
    loadBaseData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedEntityId) {
      setBranches([]);
      return;
    }
    loadBranches(selectedEntityId);
  }, [selectedEntityId]);

  function openCreateGroupModal() {
    setGroupForm(EMPTY_GROUP_FORM);
    setGroupError("");
    setShowGroupModal(true);
  }

  function closeGroupModal() {
    setShowGroupModal(false);
    setGroupSaving(false);
    setGroupError("");
    setGroupForm(EMPTY_GROUP_FORM);
  }

  async function createGroup() {
    setGroupSaving(true);
    setGroupError("");
    try {
      const payload = {
        name: groupForm.name.trim(),
        series_code: groupForm.series_code.trim().toUpperCase()
      };
      if (!payload.name || !payload.series_code) {
        setGroupError("Group name and series code are required.");
        return;
      }
      await api.post("/companies/groups", payload);
      closeGroupModal();
      await loadBaseData();
      notifyEntitiesUpdated();
      toast.success("Group created.");
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Failed to create group.";
      setGroupError(detail);
      toast.error(detail);
    } finally {
      setGroupSaving(false);
    }
  }

  async function deleteGroup(groupId: number) {
    const confirmed = window.confirm("Delete this group?");
    if (!confirmed) return;
    try {
      await api.delete(`/companies/groups/${groupId}`);
      await loadBaseData();
      notifyEntitiesUpdated();
      toast.success("Group deleted.");
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Failed to delete group.";
      toast.error(detail);
    }
  }

  function openCreateEntityModal() {
    if (groups.length === 0) {
      window.alert("Create at least one group first.");
      return;
    }
    setEditingEntity(null);
    setEntityError("");
    setEntityForm(makeEmptyEntityForm(groups[0].id));
    setShowEntityModal(true);
  }

  function openEditEntityModal(entity: Entity) {
    setEditingEntity(entity);
    setEntityError("");
    setEntityForm({
      group_id: entity.group_id || groups[0]?.id || 0,
      entity_code: entity.entity_code || "",
      has_multiple_branches: entity.has_multiple_branches,
      display_name: entity.display_name || "",
      tally_company_name: entity.tally_company_name || "",
      tally_host: entity.tally_host || "localhost",
      tally_port: entity.tally_port || 9000,
      is_active: entity.is_active ?? true,
      sync_frequency_minutes: entity.sync_frequency_minutes || 30,
      sync_from_date: entity.sync_from_date || "",
      enable_einvoice: entity.enable_einvoice ?? true,
      enable_ewaybill: entity.enable_ewaybill ?? true,
      enable_stock: entity.enable_stock ?? true,
      enable_cost_centre_extraction: entity.enable_cost_centre_extraction ?? false,
      gstin: entity.gstin || "",
      branch_name: entity.branch_name || "",
      notes: entity.notes || ""
    });
    setShowEntityModal(true);
  }

  function closeEntityModal() {
    setShowEntityModal(false);
    setEntitySaving(false);
    setEntityError("");
    setEditingEntity(null);
    setEntityForm(makeEmptyEntityForm(groups[0]?.id || 0));
  }

  async function saveEntity() {
    setEntitySaving(true);
    setEntityError("");
    try {
      if (!entityForm.group_id) {
        setEntityError("Select a group.");
        return;
      }
      const payload = {
        ...entityForm,
        entity_code: entityForm.entity_code.trim() || null,
        sync_from_date: entityForm.sync_from_date || null,
        gstin: entityForm.gstin.trim() || null,
        branch_name: entityForm.branch_name.trim() || null,
        notes: entityForm.notes.trim() || null
      };

      if (editingEntity) {
        await api.put(`/companies/${editingEntity.id}`, payload);
      } else {
        await api.post("/companies", payload);
      }

      closeEntityModal();
      await loadBaseData();
      notifyEntitiesUpdated();
      toast.success(editingEntity ? "Entity updated." : "Entity created.");
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Failed to save entity.";
      setEntityError(detail);
      toast.error(detail);
    } finally {
      setEntitySaving(false);
    }
  }

  async function deleteEntity(entityId: number) {
    const confirmed = window.confirm("Delete this entity and all synced data?");
    if (!confirmed) return;
    try {
      await api.delete(`/companies/${entityId}`);
      if (selectedEntityId === entityId) {
        setSelectedEntityId(null);
      }
      await loadBaseData();
      notifyEntitiesUpdated();
      toast.success("Entity deleted.");
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Failed to delete entity.";
      toast.error(detail);
    }
  }

  function openCreateBranchModal() {
    if (!selectedEntityId) {
      window.alert("Select an entity in Branches tab first.");
      return;
    }
    setBranchError("");
    setBranchForm(EMPTY_BRANCH_FORM);
    setShowBranchModal(true);
  }

  function closeBranchModal() {
    setShowBranchModal(false);
    setBranchSaving(false);
    setBranchError("");
    setBranchForm(EMPTY_BRANCH_FORM);
  }

  async function createBranch() {
    if (!selectedEntityId) return;
    setBranchSaving(true);
    setBranchError("");
    try {
      const payload = {
        branch_name: branchForm.branch_name.trim(),
        branch_code: branchForm.branch_code.trim() || null,
        is_primary: branchForm.is_primary,
        is_active: branchForm.is_active
      };
      if (!payload.branch_name) {
        setBranchError("Branch name is required.");
        return;
      }
      await api.post(`/companies/${selectedEntityId}/branches`, payload);
      closeBranchModal();
      await Promise.all([loadBranches(selectedEntityId), loadBaseData()]);
      notifyEntitiesUpdated();
      toast.success("Branch created.");
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Failed to create branch.";
      setBranchError(detail);
      toast.error(detail);
    } finally {
      setBranchSaving(false);
    }
  }

  async function makePrimaryBranch(branchId: number) {
    if (!selectedEntityId) return;
    try {
      await api.put(`/companies/${selectedEntityId}/branches/${branchId}`, { is_primary: true });
      await Promise.all([loadBranches(selectedEntityId), loadBaseData()]);
      notifyEntitiesUpdated();
      toast.success("Primary branch updated.");
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Failed to set primary branch.";
      toast.error(detail);
    }
  }

  async function deleteBranch(branchId: number) {
    if (!selectedEntityId) return;
    const confirmed = window.confirm("Delete this branch?");
    if (!confirmed) return;
    try {
      await api.delete(`/companies/${selectedEntityId}/branches/${branchId}`);
      await Promise.all([loadBranches(selectedEntityId), loadBaseData()]);
      notifyEntitiesUpdated();
      toast.success("Branch deleted.");
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Failed to delete branch.";
      toast.error(detail);
    }
  }

  function openEntityInBranchTab(entityId: number) {
    setSelectedEntityId(entityId);
    setActiveTab("branches");
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center gap-2">
        <Layers className="w-5 h-5 text-slate-700" />
        <h1 className="text-xl font-bold text-slate-900">License, Groups, Entities & Branches</h1>
      </div>

      {globalError && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{globalError}</div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="grid sm:grid-cols-3 gap-3 text-xs">
          <div>
            <p className="text-slate-500">License</p>
            <p className="text-sm font-semibold text-slate-800">{license?.license_name || "-"}</p>
          </div>
          <div>
            <p className="text-slate-500">Owner User</p>
            <p className="text-sm font-semibold text-slate-800">{license?.owner_username || "-"}</p>
          </div>
          <div>
            <p className="text-slate-500">Status</p>
            <p className="text-sm font-semibold text-slate-800">{license?.is_active ? "Active" : "Inactive"}</p>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200">
        <div className="border-b border-slate-100 px-3 py-2 flex flex-wrap gap-2">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`h-8 px-3 rounded-lg text-xs font-medium transition ${
                activeTab === tab.key
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="p-3">
          {activeTab === "groups" && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <button
                  onClick={openCreateGroupModal}
                  className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create Group
                </button>
              </div>
              <TableWrapper loading={loading} rowCount={groups.length} emptyText="No groups found.">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500">
                      <th className="text-left py-2 px-3 font-semibold">Name</th>
                      <th className="text-left py-2 px-3 font-semibold">Series Code</th>
                      <th className="text-left py-2 px-3 font-semibold">Status</th>
                      <th className="text-right py-2 px-3 font-semibold">Entities</th>
                      <th className="text-right py-2 px-3 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map((group) => (
                      <tr key={group.id} className="border-b border-slate-50 hover:bg-slate-50/70">
                        <td className="py-2 px-3 font-medium text-slate-800">{group.name}</td>
                        <td className="py-2 px-3 text-slate-600">{group.series_code}</td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              group.is_active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            {group.is_active ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right text-slate-600">{groupEntityCount.get(group.id) || 0}</td>
                        <td className="py-2 px-3 text-right">
                          <button
                            onClick={() => deleteGroup(group.id)}
                            className="p-1.5 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-500 transition"
                            title="Delete group"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrapper>
            </div>
          )}

          {activeTab === "entities" && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <button
                  onClick={openCreateEntityModal}
                  className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create Entity
                </button>
              </div>
              <TableWrapper loading={loading} rowCount={entities.length} emptyText="No entities found.">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500">
                      <th className="text-left py-2 px-3 font-semibold">Entity</th>
                      <th className="text-left py-2 px-3 font-semibold">Group</th>
                      <th className="text-left py-2 px-3 font-semibold">Code</th>
                      <th className="text-left py-2 px-3 font-semibold">Primary Branch</th>
                      <th className="text-left py-2 px-3 font-semibold">Mode</th>
                      <th className="text-left py-2 px-3 font-semibold">Tally Endpoint</th>
                      <th className="text-right py-2 px-3 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entities.map((entity) => (
                      <tr key={entity.id} className="border-b border-slate-50 hover:bg-slate-50/70">
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-2">
                            <Building2 className="w-3.5 h-3.5 text-slate-400" />
                            <div>
                              <p className="font-medium text-slate-800">{entity.display_name}</p>
                              <p className="text-[10px] text-slate-400">{entity.tally_company_name}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {entity.group_name || "-"} ({entity.group_series_code || "-"})
                        </td>
                        <td className="py-2 px-3 text-slate-600">{entity.entity_code || "-"}</td>
                        <td className="py-2 px-3 text-slate-600">{entity.branch_name || "-"}</td>
                        <td className="py-2 px-3 text-slate-600">
                          {entity.has_multiple_branches ? "Multi-branch" : "Single-branch"}
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {entity.tally_host}:{entity.tally_port}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              onClick={() => openEntityInBranchTab(entity.id)}
                              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-primary-600 transition"
                              title="Manage branches"
                            >
                              <GitBranch className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => openEditEntityModal(entity)}
                              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-primary-600 transition"
                              title="Edit entity"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => deleteEntity(entity.id)}
                              className="p-1.5 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-500 transition"
                              title="Delete entity"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrapper>
            </div>
          )}

          {activeTab === "branches" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <select
                  value={selectedEntityId ?? ""}
                  onChange={(event) => setSelectedEntityId(event.target.value ? Number(event.target.value) : null)}
                  className="h-9 min-w-[300px] px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                  <option value="">Select Entity</option>
                  {entities.map((entity) => (
                    <option key={entity.id} value={entity.id}>
                      {entity.display_name} ({entity.group_name || "No Group"})
                    </option>
                  ))}
                </select>
                <button
                  onClick={openCreateBranchModal}
                  className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create Branch
                </button>
              </div>

              {selectedEntity && (
                <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  Entity: <span className="font-semibold">{selectedEntity.display_name}</span> | Current Primary:{" "}
                  {selectedEntity.branch_name || "-"}
                </div>
              )}

              {branchError && (
                <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">
                  {branchError}
                </div>
              )}

              <TableWrapper
                loading={branchLoading}
                rowCount={branches.length}
                emptyText={selectedEntityId ? "No branches found for this entity." : "Select an entity to view branches."}
              >
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500">
                      <th className="text-left py-2 px-3 font-semibold">Branch Name</th>
                      <th className="text-left py-2 px-3 font-semibold">Code</th>
                      <th className="text-left py-2 px-3 font-semibold">Primary</th>
                      <th className="text-left py-2 px-3 font-semibold">Status</th>
                      <th className="text-right py-2 px-3 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {branches.map((branch) => (
                      <tr key={branch.id} className="border-b border-slate-50 hover:bg-slate-50/70">
                        <td className="py-2 px-3 font-medium text-slate-800">{branch.branch_name}</td>
                        <td className="py-2 px-3 text-slate-600">{branch.branch_code || "-"}</td>
                        <td className="py-2 px-3 text-slate-600">{branch.is_primary ? "Yes" : "No"}</td>
                        <td className="py-2 px-3 text-slate-600">{branch.is_active ? "Active" : "Inactive"}</td>
                        <td className="py-2 px-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            {!branch.is_primary && (
                              <button
                                onClick={() => makePrimaryBranch(branch.id)}
                                className="h-7 px-2 rounded border border-slate-200 text-[10px] text-slate-600 hover:bg-slate-50"
                              >
                                Make Primary
                              </button>
                            )}
                            <button
                              onClick={() => deleteBranch(branch.id)}
                              className="p-1.5 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-500 transition"
                              title="Delete branch"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrapper>
            </div>
          )}
        </div>
      </div>

      {showGroupModal && (
        <Modal title="Create Group" onClose={closeGroupModal}>
          {groupError && <ErrorStrip message={groupError} />}
          <div className="space-y-3">
            <Field label="Group Name">
              <input
                value={groupForm.name}
                onChange={(event) => setGroupForm((prev) => ({ ...prev, name: event.target.value }))}
                className={inputClass}
                placeholder="South Zone"
              />
            </Field>
            <Field label="Series Code">
              <input
                value={groupForm.series_code}
                onChange={(event) => setGroupForm((prev) => ({ ...prev, series_code: event.target.value.toUpperCase() }))}
                className={inputClass}
                placeholder="SZ01"
              />
            </Field>
          </div>
          <ModalFooter
            saving={groupSaving}
            saveLabel="Create"
            onSave={createGroup}
            onCancel={closeGroupModal}
          />
        </Modal>
      )}

      {showEntityModal && (
        <Modal title={editingEntity ? "Edit Entity" : "Create Entity"} onClose={closeEntityModal}>
          {entityError && <ErrorStrip message={entityError} />}
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Group">
              <select
                value={entityForm.group_id || ""}
                onChange={(event) => setEntityForm((prev) => ({ ...prev, group_id: Number(event.target.value || 0) }))}
                className={inputClass}
              >
                <option value="">Select Group</option>
                {groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name} ({group.series_code})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Entity Name">
              <input
                value={entityForm.display_name}
                onChange={(event) => setEntityForm((prev) => ({ ...prev, display_name: event.target.value }))}
                className={inputClass}
              />
            </Field>
            <Field label="Entity Code">
              <input
                value={entityForm.entity_code}
                onChange={(event) => setEntityForm((prev) => ({ ...prev, entity_code: event.target.value.toUpperCase() }))}
                className={inputClass}
              />
            </Field>
            <Field label="Tally Company Name">
              <input
                value={entityForm.tally_company_name}
                onChange={(event) => setEntityForm((prev) => ({ ...prev, tally_company_name: event.target.value }))}
                className={inputClass}
              />
            </Field>
            <Field label="Tally Host">
              <input
                value={entityForm.tally_host}
                onChange={(event) => setEntityForm((prev) => ({ ...prev, tally_host: event.target.value }))}
                className={inputClass}
              />
            </Field>
            <Field label="Tally Port">
              <input
                type="number"
                value={entityForm.tally_port}
                onChange={(event) => setEntityForm((prev) => ({ ...prev, tally_port: Number(event.target.value || 0) }))}
                className={inputClass}
              />
            </Field>
            <Field label="Primary Branch Name">
              <input
                value={entityForm.branch_name}
                onChange={(event) => setEntityForm((prev) => ({ ...prev, branch_name: event.target.value }))}
                className={inputClass}
              />
            </Field>
            <Field label="GSTIN">
              <input
                value={entityForm.gstin}
                onChange={(event) => setEntityForm((prev) => ({ ...prev, gstin: event.target.value.toUpperCase() }))}
                className={inputClass}
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-4 mt-3">
            {(
              [
                ["is_active", "Active"],
                ["has_multiple_branches", "Multiple Branches"],
                ["enable_einvoice", "Enable e-Invoice"],
                ["enable_ewaybill", "Enable e-Way Bill"],
                ["enable_stock", "Enable Stock"],
                ["enable_cost_centre_extraction", "Enable Cost Centre Extraction"]
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-1.5 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={Boolean(entityForm[key])}
                  onChange={(event) => setEntityForm((prev) => ({ ...prev, [key]: event.target.checked }))}
                />
                {label}
              </label>
            ))}
          </div>
          <ModalFooter
            saving={entitySaving}
            saveLabel={editingEntity ? "Update" : "Create"}
            onSave={saveEntity}
            onCancel={closeEntityModal}
          />
        </Modal>
      )}

      {showBranchModal && (
        <Modal title="Create Branch" onClose={closeBranchModal}>
          {branchError && <ErrorStrip message={branchError} />}
          <div className="space-y-3">
            <Field label="Branch Name">
              <input
                value={branchForm.branch_name}
                onChange={(event) => setBranchForm((prev) => ({ ...prev, branch_name: event.target.value }))}
                className={inputClass}
              />
            </Field>
            <Field label="Branch Code">
              <input
                value={branchForm.branch_code}
                onChange={(event) => setBranchForm((prev) => ({ ...prev, branch_code: event.target.value.toUpperCase() }))}
                className={inputClass}
              />
            </Field>
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={branchForm.is_primary}
                  onChange={(event) => setBranchForm((prev) => ({ ...prev, is_primary: event.target.checked }))}
                />
                Set as Primary
              </label>
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={branchForm.is_active}
                  onChange={(event) => setBranchForm((prev) => ({ ...prev, is_active: event.target.checked }))}
                />
                Active
              </label>
            </div>
          </div>
          <ModalFooter
            saving={branchSaving}
            saveLabel="Create"
            onSave={createBranch}
            onCancel={closeBranchModal}
          />
        </Modal>
      )}
    </div>
  );
}

function TableWrapper({
  loading,
  rowCount,
  emptyText,
  children
}: {
  loading: boolean;
  rowCount: number;
  emptyText: string;
  children: React.ReactNode;
}) {
  if (loading) {
    return (
      <div className="bg-white rounded-lg border border-slate-200 p-6 text-center text-xs text-slate-400">
        Loading...
      </div>
    );
  }

  if (rowCount === 0) {
    return (
      <div className="bg-white rounded-lg border border-slate-200 p-6 text-center text-xs text-slate-400">
        {emptyText}
      </div>
    );
  }

  return <div className="rounded-lg border border-slate-200 overflow-x-auto">{children}</div>;
}

function Modal({
  title,
  onClose,
  children
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-white rounded-xl border border-slate-200 shadow-2xl">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

function ModalFooter({
  saving,
  saveLabel,
  onSave,
  onCancel
}: {
  saving: boolean;
  saveLabel: string;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="mt-4 flex gap-2">
      <button
        onClick={onSave}
        disabled={saving}
        className="h-9 px-5 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5 disabled:opacity-50"
      >
        <Save className="w-3.5 h-3.5" />
        {saving ? "Saving..." : saveLabel}
      </button>
      <button
        onClick={onCancel}
        className="h-9 px-4 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 transition"
      >
        Cancel
      </button>
    </div>
  );
}

function ErrorStrip({ message }: { message: string }) {
  return (
    <div className="mb-3 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{message}</div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-[10px] font-medium text-slate-500 mb-1">{label}</label>
      {children}
    </div>
  );
}

const inputClass =
  "w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500";

