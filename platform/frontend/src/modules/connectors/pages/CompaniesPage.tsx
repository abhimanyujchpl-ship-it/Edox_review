import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  BookOpen,
  Building2,
  CalendarRange,
  Cloud,
  Edit2,
  GitBranch,
  HelpCircle,
  KeyRound,
  Landmark,
  Layers,
  Link2,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import api from "../../../lib/api";
import { useToast } from "../../../contexts/ToastContext";
import ConfirmDialog from "../components/ConfirmDialog";

type TabKey = "groups" | "entities" | "branches" | "gstins" | "books" | "mappings";
type WorkspaceTabKey = TabKey | "financial-years";

type License = {
  id: number;
  license_name: string;
  owner_username: string | null;
  is_active: boolean;
};

type DeleteMetadata = {
  can_delete?: boolean;
  delete_blocked_reason?: string | null;
  dependent_counts?: Record<string, number>;
};

type Group = DeleteMetadata & {
  id: number;
  workspace_id: number;
  name: string;
  series_code: string;
  is_active: boolean;
};

type Entity = DeleteMetadata & {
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
  pan: string | null;
  gstin: string | null;
  branch_name: string | null;
  notes: string | null;
};

type Branch = DeleteMetadata & {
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
  is_active: boolean;
};

type BookSourceType = "tally" | "zoho_books";

type Gstin = DeleteMetadata & {
  id: number;
  entity_id: number;
  book_id: number | null;
  gstin: string;
  pan: string;
  state_code: string | null;
  state_name: string | null;
  registration_type: string | null;
  gstn_username: string | null;
  has_gstn_password: boolean;
  e_invoice_applicable: boolean;
  is_active: boolean;
};

type Book = DeleteMetadata & {
  id: number;
  entity_id: number;
  book_name: string;
  source_type: BookSourceType;
  tally_company_name: string | null;
  tally_host: string;
  tally_port: number;
  zoho_client_id: string | null;
  zoho_accounts_domain: string | null;
  zoho_api_domain: string | null;
  zoho_organization_id: string | null;
  zoho_organization_name: string | null;
  zoho_token_status: string | null;
  zoho_last_token_verified_at: string | null;
  has_zoho_client_secret: boolean;
  has_zoho_refresh_token: boolean;
  is_primary: boolean;
  is_active: boolean;
  notes: string | null;
};

type BranchGstinMap = {
  branch_id: number;
  branch_name: string;
  gstin_id: number | null;
  gstin: string | null;
  state_name: string | null;
  effective_from: string | null;
  effective_to: string | null;
  is_active: boolean;
};

type BranchBookMap = {
  branch_id: number;
  branch_name: string;
  book_id: number | null;
  book_name: string | null;
  tally_company_name: string | null;
  effective_from: string | null;
  effective_to: string | null;
  is_active: boolean;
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
  pan: string;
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

type GstinForm = {
  gstin: string;
  book_id: string;
  state_name: string;
  registration_type: string;
  gstn_username: string;
  gstn_password: string;
  clear_gstn_password: boolean;
  e_invoice_applicable: boolean;
  is_active: boolean;
};

type BookForm = {
  book_name: string;
  source_type: BookSourceType;
  tally_company_name: string;
  tally_host: string;
  tally_port: number;
  zoho_client_id: string;
  zoho_client_secret: string;
  zoho_generated_code: string;
  zoho_accounts_domain: string;
  zoho_api_domain: string;
  zoho_organization_id: string;
  zoho_organization_name: string;
  is_primary: boolean;
  is_active: boolean;
};

const TABS: Array<{ key: WorkspaceTabKey; label: string; icon: LucideIcon }> = [
  { key: "groups", label: "Groups", icon: Users },
  { key: "entities", label: "Entities", icon: Building2 },
  { key: "branches", label: "Branches", icon: GitBranch },
  { key: "gstins", label: "GSTINs", icon: Landmark },
  { key: "books", label: "Books", icon: BookOpen },
  { key: "mappings", label: "Mappings", icon: Link2 },
  { key: "financial-years", label: "Financial Years", icon: CalendarRange },
];
const ENTITIES_UPDATED_EVENT = "entities-updated";

const EMPTY_GROUP_FORM: GroupForm = {
  name: "",
  series_code: "",
  is_active: true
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
    pan: "",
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

const EMPTY_GSTIN_FORM: GstinForm = {
  gstin: "",
  book_id: "",
  state_name: "",
  registration_type: "",
  gstn_username: "",
  gstn_password: "",
  clear_gstn_password: false,
  e_invoice_applicable: true,
  is_active: true
};

const EMPTY_BOOK_FORM: BookForm = {
  book_name: "",
  source_type: "tally",
  tally_company_name: "",
  tally_host: "localhost",
  tally_port: 9000,
  zoho_client_id: "",
  zoho_client_secret: "",
  zoho_generated_code: "",
  zoho_accounts_domain: "https://accounts.zoho.in",
  zoho_api_domain: "",
  zoho_organization_id: "",
  zoho_organization_name: "",
  is_primary: false,
  is_active: true
};

function deleteBlockedReason(row: DeleteMetadata, fallback = "Cannot delete because dependent records exist.") {
  if (row.can_delete === false) {
    return row.delete_blocked_reason || fallback;
  }
  return "";
}

function deleteButtonClass(disabled: boolean) {
  return `p-1.5 rounded-lg transition ${
    disabled
      ? "text-slate-300 cursor-not-allowed"
      : "hover:bg-red-50 text-slate-400 hover:text-red-500"
  }`;
}

export default function CompaniesPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [activeTab, setActiveTab] = useState<TabKey>("groups");

  const [license, setLicense] = useState<License | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [gstins, setGstins] = useState<Gstin[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [branchGstinMaps, setBranchGstinMaps] = useState<BranchGstinMap[]>([]);
  const [branchBookMaps, setBranchBookMaps] = useState<BranchBookMap[]>([]);
  const [mappingEffectiveFrom, setMappingEffectiveFrom] = useState<string>(
    new Date().toISOString().slice(0, 10)
  );

  const [loading, setLoading] = useState(true);
  const [globalError, setGlobalError] = useState("");

  const [showGroupModal, setShowGroupModal] = useState(false);
  const [editingGroup, setEditingGroup] = useState<Group | null>(null);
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
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [branchForm, setBranchForm] = useState<BranchForm>(EMPTY_BRANCH_FORM);
  const [branchSaving, setBranchSaving] = useState(false);
  const [branchError, setBranchError] = useState("");
  const [branchLoading, setBranchLoading] = useState(false);

  const [showGstinModal, setShowGstinModal] = useState(false);
  const [editingGstin, setEditingGstin] = useState<Gstin | null>(null);
  const [gstinForm, setGstinForm] = useState<GstinForm>(EMPTY_GSTIN_FORM);
  const [gstinSaving, setGstinSaving] = useState(false);
  const [gstinError, setGstinError] = useState("");
  const [gstinLoading, setGstinLoading] = useState(false);
  const [showGstinPassword, setShowGstinPassword] = useState(false);

  const [showBookModal, setShowBookModal] = useState(false);
  const [editingBook, setEditingBook] = useState<Book | null>(null);
  const [bookForm, setBookForm] = useState<BookForm>(EMPTY_BOOK_FORM);
  const [bookSaving, setBookSaving] = useState(false);
  const [bookTokenSaving, setBookTokenSaving] = useState(false);
  const [showZohoBookHelp, setShowZohoBookHelp] = useState(false);
  const [bookError, setBookError] = useState("");
  const [bookLoading, setBookLoading] = useState(false);

  const [mappingLoading, setMappingLoading] = useState(false);
  const [mappingSavingBranchId, setMappingSavingBranchId] = useState<number | null>(null);
  const [mappingDraftGstin, setMappingDraftGstin] = useState<Record<number, string>>({});
  const [mappingDraftBook, setMappingDraftBook] = useState<Record<number, string>>({});
  const [confirmMessage, setConfirmMessage] = useState<string | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const confirmActionRef = useRef<(() => Promise<void> | void) | null>(null);

  const selectedEntity = useMemo(
    () => entities.find((entity) => entity.id === selectedEntityId) || null,
    [entities, selectedEntityId]
  );
  const activeBooks = useMemo(
    () => books.filter((book) => book.is_active),
    [books]
  );
  const defaultGstinBookId = activeBooks.length === 1 ? String(activeBooks[0].id) : "";
  const bookNameById = useMemo(() => {
    const out = new Map<number, string>();
    for (const book of books) {
      out.set(book.id, book.tally_company_name ? `${book.book_name} (${book.tally_company_name})` : book.book_name);
    }
    return out;
  }, [books]);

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

  function openConfirm(message: string, action: () => Promise<void> | void) {
    confirmActionRef.current = action;
    setConfirmMessage(message);
  }

  function closeConfirm() {
    setConfirmMessage(null);
    confirmActionRef.current = null;
  }

  async function handleConfirm() {
    const action = confirmActionRef.current;
    if (!action) {
      closeConfirm();
      return;
    }
    setConfirmBusy(true);
    try {
      await action();
      closeConfirm();
    } finally {
      setConfirmBusy(false);
    }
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
        setGstins([]);
        setBooks([]);
        setBranchGstinMaps([]);
        setBranchBookMaps([]);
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

  async function loadGstins(entityId: number) {
    setGstinLoading(true);
    setGstinError("");
    try {
      const response = await api.get<Gstin[]>(`/companies/${entityId}/gstins`);
      setGstins(response.data || []);
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Failed to load GSTINs.";
      setGstinError(detail);
      setGstins([]);
    } finally {
      setGstinLoading(false);
    }
  }

  async function loadBooks(entityId: number) {
    setBookLoading(true);
    setBookError("");
    try {
      const response = await api.get<Book[]>(`/companies/${entityId}/books`);
      setBooks(response.data || []);
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Failed to load books.";
      setBookError(detail);
      setBooks([]);
    } finally {
      setBookLoading(false);
    }
  }

  async function loadMappings(entityId: number) {
    setMappingLoading(true);
    try {
      const [gstinResp, bookResp] = await Promise.all([
        api.get<BranchGstinMap[]>(`/companies/${entityId}/branch-gstin-maps`),
        api.get<BranchBookMap[]>(`/companies/${entityId}/branch-book-maps`)
      ]);
      const gstinMaps = gstinResp.data || [];
      const bookMaps = bookResp.data || [];
      setBranchGstinMaps(gstinMaps);
      setBranchBookMaps(bookMaps);

      const gstinDraft: Record<number, string> = {};
      for (const row of gstinMaps) {
        gstinDraft[row.branch_id] = row.gstin_id ? String(row.gstin_id) : "";
      }
      const bookDraft: Record<number, string> = {};
      for (const row of bookMaps) {
        bookDraft[row.branch_id] = row.book_id ? String(row.book_id) : "";
      }
      setMappingDraftGstin(gstinDraft);
      setMappingDraftBook(bookDraft);
    } catch {
      setBranchGstinMaps([]);
      setBranchBookMaps([]);
      setMappingDraftGstin({});
      setMappingDraftBook({});
    } finally {
      setMappingLoading(false);
    }
  }

  async function refreshSelectedEntityData(entityId: number) {
    await Promise.all([loadBranches(entityId), loadGstins(entityId), loadBooks(entityId), loadMappings(entityId)]);
  }

  useEffect(() => {
    loadBaseData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedEntityId) {
      setBranches([]);
      setGstins([]);
      setBooks([]);
      setBranchGstinMaps([]);
      setBranchBookMaps([]);
      return;
    }
    refreshSelectedEntityData(selectedEntityId);
  }, [selectedEntityId]);

  function openCreateGroupModal() {
    setEditingGroup(null);
    setGroupForm(EMPTY_GROUP_FORM);
    setGroupError("");
    setShowGroupModal(true);
  }

  function openEditGroupModal(group: Group) {
    setEditingGroup(group);
    setGroupForm({
      name: group.name || "",
      series_code: group.series_code || "",
      is_active: Boolean(group.is_active)
    });
    setGroupError("");
    setShowGroupModal(true);
  }

  function closeGroupModal() {
    setShowGroupModal(false);
    setEditingGroup(null);
    setGroupSaving(false);
    setGroupError("");
    setGroupForm(EMPTY_GROUP_FORM);
  }

  async function saveGroup() {
    setGroupSaving(true);
    setGroupError("");
    try {
      const payload = {
        name: groupForm.name.trim(),
        series_code: groupForm.series_code.trim().toUpperCase(),
        is_active: groupForm.is_active
      };
      if (!payload.name || !payload.series_code) {
        setGroupError("Group name and series code are required.");
        return;
      }
      if (editingGroup) {
        await api.put(`/companies/groups/${editingGroup.id}`, payload);
      } else {
        await api.post("/companies/groups", payload);
      }
      closeGroupModal();
      await loadBaseData();
      notifyEntitiesUpdated();
      toast.success(editingGroup ? "Group updated." : "Group created.");
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Failed to save group.";
      setGroupError(detail);
      toast.error(detail);
    } finally {
      setGroupSaving(false);
    }
  }

  async function deleteGroup(groupId: number) {
    openConfirm("Delete this group?", async () => {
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
    });
  }

  function openCreateEntityModal() {
    if (groups.length === 0) {
      toast.warning("Create at least one group first.");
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
      pan: entity.pan || "",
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
        pan: entityForm.pan.trim().toUpperCase() || null,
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
    openConfirm("Delete this entity?", async () => {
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
    });
  }

  function openCreateBranchModal() {
    if (!selectedEntityId) {
      toast.warning("Select an entity in Branches tab first.");
      return;
    }
    setEditingBranch(null);
    setBranchError("");
    setBranchForm(EMPTY_BRANCH_FORM);
    setShowBranchModal(true);
  }

  function openEditBranchModal(branch: Branch) {
    if (!selectedEntityId) {
      toast.warning("Select an entity in Branches tab first.");
      return;
    }
    setEditingBranch(branch);
    setBranchError("");
    setBranchForm({
      branch_name: branch.branch_name || "",
      branch_code: branch.branch_code || "",
      is_primary: Boolean(branch.is_primary),
      is_active: Boolean(branch.is_active)
    });
    setShowBranchModal(true);
  }

  function closeBranchModal() {
    setShowBranchModal(false);
    setEditingBranch(null);
    setBranchSaving(false);
    setBranchError("");
    setBranchForm(EMPTY_BRANCH_FORM);
  }

  async function saveBranch() {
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
      if (editingBranch) {
        await api.put(`/companies/${selectedEntityId}/branches/${editingBranch.id}`, payload);
      } else {
        await api.post(`/companies/${selectedEntityId}/branches`, payload);
      }
      closeBranchModal();
      await Promise.all([refreshSelectedEntityData(selectedEntityId), loadBaseData()]);
      notifyEntitiesUpdated();
      toast.success(editingBranch ? "Branch updated." : "Branch created.");
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        (editingBranch ? "Failed to update branch." : "Failed to create branch.");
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
      await Promise.all([refreshSelectedEntityData(selectedEntityId), loadBaseData()]);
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
    openConfirm("Delete this branch?", async () => {
      try {
        await api.delete(`/companies/${selectedEntityId}/branches/${branchId}`);
        await Promise.all([refreshSelectedEntityData(selectedEntityId), loadBaseData()]);
        notifyEntitiesUpdated();
        toast.success("Branch deleted.");
      } catch (err: unknown) {
        const detail =
          (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
          "Failed to delete branch.";
        toast.error(detail);
      }
    });
  }

  function openEntityInBranchTab(entityId: number) {
    setSelectedEntityId(entityId);
    setActiveTab("branches");
  }

  async function refreshAllData() {
    await loadBaseData();
    if (selectedEntityId) {
      await refreshSelectedEntityData(selectedEntityId);
    }
  }

  function openCreateGstinModal() {
    if (!selectedEntityId) {
      toast.warning("Select an entity first.");
      return;
    }
    setEditingGstin(null);
    setShowGstinPassword(false);
    setGstinError("");
    setGstinForm({ ...EMPTY_GSTIN_FORM, book_id: defaultGstinBookId });
    setShowGstinModal(true);
  }

  function openEditGstinModal(gstin: Gstin) {
    if (!selectedEntityId) {
      toast.warning("Select an entity first.");
      return;
    }
    setEditingGstin(gstin);
    setShowGstinPassword(false);
    setGstinError("");
    setGstinForm({
      gstin: gstin.gstin || "",
      book_id: gstin.book_id ? String(gstin.book_id) : defaultGstinBookId,
      state_name: gstin.state_name || "",
      registration_type: gstin.registration_type || "",
      gstn_username: gstin.gstn_username || "",
      gstn_password: "",
      clear_gstn_password: false,
      e_invoice_applicable: gstin.e_invoice_applicable !== false,
      is_active: Boolean(gstin.is_active)
    });
    setShowGstinModal(true);
  }

  function closeGstinModal() {
    setShowGstinModal(false);
    setEditingGstin(null);
    setGstinSaving(false);
    setShowGstinPassword(false);
    setGstinError("");
    setGstinForm(EMPTY_GSTIN_FORM);
  }

  async function saveGstin() {
    if (!selectedEntityId) return;
    setGstinError("");
    const gstinValue = gstinForm.gstin.trim().toUpperCase();
    if (!gstinValue) {
      setGstinError("GSTIN is required.");
      return;
    }
    if (activeBooks.length > 1 && !gstinForm.book_id) {
      setGstinError("Select a Book for this GSTIN.");
      return;
    }
    setGstinSaving(true);
    try {
      const gstnPasswordTrimmed = gstinForm.gstn_password.trim();
      const payload = {
        gstin: gstinValue,
        book_id: gstinForm.book_id ? Number(gstinForm.book_id) : null,
        state_name: gstinForm.state_name.trim() || null,
        registration_type: gstinForm.registration_type.trim() || null,
        gstn_username: gstinForm.gstn_username.trim() || null,
        e_invoice_applicable: gstinForm.e_invoice_applicable,
        is_active: gstinForm.is_active,
        ...(gstnPasswordTrimmed ? { gstn_password: gstnPasswordTrimmed } : {}),
        ...(editingGstin ? { clear_gstn_password: gstinForm.clear_gstn_password } : {}),
      };
      const existingGstin = gstins.find((item) => item.gstin.trim().toUpperCase() === payload.gstin);
      if (editingGstin || existingGstin) {
        await api.put(`/companies/${selectedEntityId}/gstins/${(editingGstin || existingGstin)?.id}`, {
          ...payload,
          clear_gstn_password: editingGstin ? gstinForm.clear_gstn_password : false,
        });
      } else {
        await api.post(`/companies/${selectedEntityId}/gstins`, payload);
      }
      closeGstinModal();
      await Promise.all([loadGstins(selectedEntityId), loadMappings(selectedEntityId), loadBaseData()]);
      toast.success(editingGstin || existingGstin ? "GSTIN updated." : "GSTIN created.");
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        (editingGstin ? "Failed to update GSTIN." : "Failed to create GSTIN.");
      setGstinError(detail);
      toast.error(detail);
    } finally {
      setGstinSaving(false);
    }
  }

  async function deleteGstin(gstinId: number) {
    if (!selectedEntityId) return;
    openConfirm("Delete this GSTIN?", async () => {
      try {
        await api.delete(`/companies/${selectedEntityId}/gstins/${gstinId}`);
        await Promise.all([loadGstins(selectedEntityId), loadMappings(selectedEntityId)]);
        toast.success("GSTIN deleted.");
      } catch (err: unknown) {
        const detail =
          (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
          "Failed to delete GSTIN.";
        toast.error(detail);
      }
    });
  }

  function openCreateBookModal() {
    if (!selectedEntityId) {
      toast.warning("Select an entity first.");
      return;
    }
    setEditingBook(null);
    setBookError("");
    setShowZohoBookHelp(false);
    setBookForm(EMPTY_BOOK_FORM);
    setShowBookModal(true);
  }

  function openEditBookModal(book: Book) {
    if (!selectedEntityId) {
      toast.warning("Select an entity first.");
      return;
    }
    setEditingBook(book);
    setBookError("");
    setShowZohoBookHelp(false);
    setBookForm({
      book_name: book.book_name || "",
      source_type: book.source_type || "tally",
      tally_company_name: book.tally_company_name || "",
      tally_host: book.tally_host || "localhost",
      tally_port: Number(book.tally_port || 9000),
      zoho_client_id: book.zoho_client_id || "",
      zoho_client_secret: "",
      zoho_generated_code: "",
      zoho_accounts_domain: book.zoho_accounts_domain || "https://accounts.zoho.in",
      zoho_api_domain: book.zoho_api_domain || "",
      zoho_organization_id: book.zoho_organization_id || "",
      zoho_organization_name: book.zoho_organization_name || "",
      is_primary: Boolean(book.is_primary),
      is_active: Boolean(book.is_active)
    });
    setShowBookModal(true);
  }

  function closeBookModal() {
    setShowBookModal(false);
    setEditingBook(null);
    setBookSaving(false);
    setBookTokenSaving(false);
    setShowZohoBookHelp(false);
    setBookError("");
    setBookForm(EMPTY_BOOK_FORM);
  }

  async function storeZohoBookToken(bookId: number, silent = false): Promise<Book | null> {
    if (!selectedEntityId) return null;
    const clientId = bookForm.zoho_client_id.trim();
    const clientSecret = bookForm.zoho_client_secret.trim();
    const generatedCode = bookForm.zoho_generated_code.trim();
    if (!clientId || !clientSecret || !generatedCode) {
      setBookError("Client ID, client secret, and generated code are required to generate the Zoho refresh token.");
      return null;
    }
    setBookTokenSaving(true);
    setBookError("");
    try {
      const response = await api.post<Book>(`/companies/${selectedEntityId}/books/${bookId}/zoho-token`, {
        client_id: clientId,
        client_secret: clientSecret,
        generated_code: generatedCode,
        accounts_domain: bookForm.zoho_accounts_domain.trim() || "https://accounts.zoho.in"
      });
      const nextBook = response.data;
      setBookForm((prev) => ({
        ...prev,
        source_type: "zoho_books",
        zoho_client_id: nextBook.zoho_client_id || prev.zoho_client_id,
        zoho_client_secret: "",
        zoho_generated_code: "",
        zoho_accounts_domain: nextBook.zoho_accounts_domain || prev.zoho_accounts_domain,
        zoho_api_domain: nextBook.zoho_api_domain || "",
        zoho_organization_id: nextBook.zoho_organization_id || "",
        zoho_organization_name: nextBook.zoho_organization_name || ""
      }));
      setEditingBook(nextBook);
      if (!silent) {
        toast.success("Zoho token stored for this book.");
      }
      return nextBook;
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Failed to generate Zoho token.";
      setBookError(detail);
      toast.error(detail);
      return null;
    } finally {
      setBookTokenSaving(false);
    }
  }

  async function saveBook() {
    if (!selectedEntityId) return;
    setBookSaving(true);
    setBookError("");
    try {
      const payload = {
        book_name: bookForm.book_name.trim(),
        source_type: bookForm.source_type,
        tally_company_name: bookForm.source_type === "tally" ? bookForm.tally_company_name.trim() || null : null,
        tally_host: bookForm.source_type === "tally" ? bookForm.tally_host.trim() || "localhost" : "localhost",
        tally_port: bookForm.source_type === "tally" ? bookForm.tally_port || 9000 : 9000,
        zoho_client_id: bookForm.source_type === "zoho_books" ? bookForm.zoho_client_id.trim() || null : null,
        zoho_accounts_domain:
          bookForm.source_type === "zoho_books"
            ? bookForm.zoho_accounts_domain.trim() || "https://accounts.zoho.in"
            : null,
        zoho_api_domain: bookForm.source_type === "zoho_books" ? bookForm.zoho_api_domain.trim() || null : null,
        zoho_organization_id: bookForm.source_type === "zoho_books" ? bookForm.zoho_organization_id.trim() || null : null,
        zoho_organization_name:
          bookForm.source_type === "zoho_books" ? bookForm.zoho_organization_name.trim() || null : null,
        is_primary: bookForm.is_primary,
        is_active: bookForm.is_active
      };
      if (!payload.book_name) {
        setBookError("Book name is required.");
        return;
      }
      if (payload.source_type === "zoho_books" && !payload.zoho_client_id) {
        setBookError("Zoho Client ID is required.");
        return;
      }
      const wantsTokenGeneration = Boolean(bookForm.zoho_client_secret.trim() || bookForm.zoho_generated_code.trim());
      if (
        payload.source_type === "zoho_books" &&
        wantsTokenGeneration &&
        (!bookForm.zoho_client_secret.trim() || !bookForm.zoho_generated_code.trim())
      ) {
        setBookError("Enter both Zoho client secret and generated code to generate the refresh token.");
        return;
      }

      let savedBook: Book | null = null;
      if (editingBook) {
        const response = await api.put<Book>(`/companies/${selectedEntityId}/books/${editingBook.id}`, payload);
        savedBook = response.data;
      } else {
        const response = await api.post<Book>(`/companies/${selectedEntityId}/books`, payload);
        savedBook = response.data;
      }
      if (payload.source_type === "zoho_books" && wantsTokenGeneration && savedBook?.id) {
        const tokenBook = await storeZohoBookToken(savedBook.id, true);
        if (!tokenBook) {
          setBookSaving(false);
          return;
        }
      }
      closeBookModal();
      await Promise.all([loadBooks(selectedEntityId), loadMappings(selectedEntityId)]);
      toast.success(editingBook ? "Book updated." : "Book created.");
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        (editingBook ? "Failed to update book." : "Failed to create book.");
      setBookError(detail);
      toast.error(detail);
    } finally {
      setBookSaving(false);
    }
  }

  async function deleteBook(bookId: number) {
    if (!selectedEntityId) return;
    openConfirm("Delete this book?", async () => {
      try {
        await api.delete(`/companies/${selectedEntityId}/books/${bookId}`);
        await Promise.all([loadBooks(selectedEntityId), loadMappings(selectedEntityId)]);
        toast.success("Book deleted.");
      } catch (err: unknown) {
        const detail =
          (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
          "Failed to delete book.";
        toast.error(detail);
      }
    });
  }

  async function assignBranchMappings(branchId: number) {
    if (!selectedEntityId) return;
    const gstinValue = mappingDraftGstin[branchId];
    const bookValue = mappingDraftBook[branchId];
    if (!gstinValue || !bookValue) {
      toast.error("Select both GSTIN and Book before saving mapping.");
      return;
    }
    setMappingSavingBranchId(branchId);
    try {
      await api.post(`/companies/${selectedEntityId}/branch-maps/assign`, {
        branch_id: branchId,
        gstin_id: Number(gstinValue),
        book_id: Number(bookValue),
        effective_from: mappingEffectiveFrom || null
      });
      await loadMappings(selectedEntityId);
      toast.success("Branch mappings updated.");
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Failed to save mappings.";
      toast.error(detail);
    } finally {
      setMappingSavingBranchId(null);
    }
  }

  function openWorkspaceTab(tabKey: WorkspaceTabKey) {
    if (tabKey === "financial-years") {
      const targetPath = location.pathname.startsWith("/module/gst-portal")
        ? "/module/gst-portal/workspace/financial-years"
        : "/module/admin/masters/financial-years";
      navigate(targetPath);
      return;
    }
    setActiveTab(tabKey);
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="w-5 h-5 text-slate-700" />
          <h1 className="text-xl font-bold text-slate-900">License, Groups, Entities, Branches, GSTINs & Books</h1>
        </div>
        <button
          onClick={refreshAllData}
          className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 transition flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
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
          {TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.key}
                onClick={() => openWorkspaceTab(tab.key)}
                className={`h-8 px-3 rounded-lg text-xs font-medium transition inline-flex items-center gap-1.5 ${
                  activeTab === tab.key
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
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
                    {groups.map((group) => {
                      const deleteReason = deleteBlockedReason(group);
                      const deleteDisabled = Boolean(deleteReason);
                      return (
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
                              onClick={() => openEditGroupModal(group)}
                              className="p-1.5 rounded-lg hover:bg-primary-50 text-slate-400 hover:text-primary-600 transition"
                              title="Edit group"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => deleteGroup(group.id)}
                              disabled={deleteDisabled}
                              className={deleteButtonClass(deleteDisabled)}
                              title={deleteReason || "Delete group"}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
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
                      <th className="text-left py-2 px-3 font-semibold">PAN</th>
                      <th className="text-left py-2 px-3 font-semibold">Code</th>
                      <th className="text-left py-2 px-3 font-semibold">Primary Branch</th>
                      <th className="text-left py-2 px-3 font-semibold">Mode</th>
                      <th className="text-left py-2 px-3 font-semibold">Tally Endpoint</th>
                      <th className="text-right py-2 px-3 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entities.map((entity) => {
                      const deleteReason = deleteBlockedReason(entity);
                      const deleteDisabled = Boolean(deleteReason);
                      return (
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
                          <td className="py-2 px-3 text-slate-600">{entity.pan || "-"}</td>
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
                                disabled={deleteDisabled}
                                className={deleteButtonClass(deleteDisabled)}
                                title={deleteReason || "Delete entity"}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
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
                    {branches.map((branch) => {
                      const deleteReason = deleteBlockedReason(branch);
                      const deleteDisabled = Boolean(deleteReason);
                      return (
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
                                onClick={() => openEditBranchModal(branch)}
                                className="p-1.5 rounded-lg hover:bg-primary-50 text-slate-400 hover:text-primary-600 transition"
                                title="Edit branch"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => deleteBranch(branch.id)}
                                disabled={deleteDisabled}
                                className={deleteButtonClass(deleteDisabled)}
                                title={deleteReason || "Delete branch"}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableWrapper>
            </div>
          )}

          {activeTab === "gstins" && (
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
                  onClick={openCreateGstinModal}
                  className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add GSTIN
                </button>
              </div>

              {gstinError && <ErrorStrip message={gstinError} />}

              <TableWrapper
                loading={gstinLoading}
                rowCount={gstins.length}
                emptyText={selectedEntityId ? "No GSTINs found for this entity." : "Select an entity to view GSTINs."}
              >
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500">
                      <th className="text-left py-2 px-3 font-semibold">GSTIN</th>
                      <th className="text-left py-2 px-3 font-semibold">PAN</th>
                      <th className="text-left py-2 px-3 font-semibold">State</th>
                      <th className="text-left py-2 px-3 font-semibold">Registration Type</th>
                      <th className="text-left py-2 px-3 font-semibold">Linked Book</th>
                      <th className="text-left py-2 px-3 font-semibold">GSTN Username</th>
                      <th className="text-left py-2 px-3 font-semibold">GSTN Password</th>
                      <th className="text-left py-2 px-3 font-semibold">E-Invoice</th>
                      <th className="text-left py-2 px-3 font-semibold">Status</th>
                      <th className="text-right py-2 px-3 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gstins.map((row) => {
                      const deleteReason = deleteBlockedReason(row);
                      const deleteDisabled = Boolean(deleteReason);
                      return (
                        <tr key={row.id} className="border-b border-slate-50 hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-medium text-slate-800">{row.gstin}</td>
                          <td className="py-2 px-3 text-slate-600">{row.pan}</td>
                          <td className="py-2 px-3 text-slate-600">{row.state_name || row.state_code || "-"}</td>
                          <td className="py-2 px-3 text-slate-600">{row.registration_type || "-"}</td>
                          <td className="py-2 px-3 text-slate-600">{row.book_id ? bookNameById.get(row.book_id) || `Book #${row.book_id}` : "-"}</td>
                          <td className="py-2 px-3 text-slate-600">{row.gstn_username || "-"}</td>
                          <td className="py-2 px-3 text-slate-600">{row.has_gstn_password ? "Saved" : "Not Set"}</td>
                          <td className="py-2 px-3 text-slate-600">{row.e_invoice_applicable !== false ? "Applicable" : "Not Applicable"}</td>
                          <td className="py-2 px-3 text-slate-600">{row.is_active ? "Active" : "Inactive"}</td>
                          <td className="py-2 px-3 text-right">
                            <button
                              onClick={() => openEditGstinModal(row)}
                              className="p-1.5 rounded-lg hover:bg-primary-50 text-slate-400 hover:text-primary-600 transition"
                              title="Edit GSTIN"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => deleteGstin(row.id)}
                              disabled={deleteDisabled}
                              className={deleteButtonClass(deleteDisabled)}
                              title={deleteReason || "Delete GSTIN"}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableWrapper>
            </div>
          )}

          {activeTab === "books" && (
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
                  onClick={openCreateBookModal}
                  className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Book
                </button>
              </div>

              {bookError && <ErrorStrip message={bookError} />}

              <TableWrapper
                loading={bookLoading}
                rowCount={books.length}
                emptyText={selectedEntityId ? "No books found for this entity." : "Select an entity to view books."}
              >
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500">
                      <th className="text-left py-2 px-3 font-semibold">Book Name</th>
                      <th className="text-left py-2 px-3 font-semibold">Source</th>
                      <th className="text-left py-2 px-3 font-semibold">Details</th>
                      <th className="text-left py-2 px-3 font-semibold">Primary</th>
                      <th className="text-left py-2 px-3 font-semibold">Status</th>
                      <th className="text-right py-2 px-3 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {books.map((row) => {
                      const deleteReason = deleteBlockedReason(row);
                      const deleteDisabled = Boolean(deleteReason);
                      return (
                        <tr key={row.id} className="border-b border-slate-50 hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-medium text-slate-800">{row.book_name}</td>
                          <td className="py-2 px-3 text-slate-600">
                            <span
                              className={`inline-flex rounded border px-2 py-0.5 text-[10px] font-medium ${
                                row.source_type === "zoho_books"
                                  ? "border-sky-200 bg-sky-50 text-sky-700"
                                  : "border-slate-200 bg-slate-50 text-slate-600"
                              }`}
                            >
                              {row.source_type === "zoho_books" ? "Zoho Books" : "Tally"}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-slate-600">
                            {row.source_type === "zoho_books" ? (
                              <div>
                                <div>{row.zoho_organization_name || row.zoho_organization_id || "-"}</div>
                                <div className="text-[10px] text-slate-400">
                                  {row.has_zoho_refresh_token ? "Token stored" : "Token missing"}
                                </div>
                              </div>
                            ) : (
                              <div>
                                <div>{row.tally_company_name || "-"}</div>
                                <div className="text-[10px] text-slate-400">
                                  {row.tally_host}:{row.tally_port}
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 text-slate-600">{row.is_primary ? "Yes" : "No"}</td>
                          <td className="py-2 px-3 text-slate-600">{row.is_active ? "Active" : "Inactive"}</td>
                          <td className="py-2 px-3 text-right">
                            <button
                              onClick={() => openEditBookModal(row)}
                              className="p-1.5 rounded-lg hover:bg-primary-50 text-slate-400 hover:text-primary-600 transition"
                              title="Edit Book"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => deleteBook(row.id)}
                              disabled={deleteDisabled}
                              className={deleteButtonClass(deleteDisabled)}
                              title={deleteReason || "Delete Book"}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableWrapper>
            </div>
          )}

          {activeTab === "mappings" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="block text-[10px] font-medium text-slate-500 mb-1">Entity</label>
                    <select
                      value={selectedEntityId ?? ""}
                      onChange={(event) => setSelectedEntityId(event.target.value ? Number(event.target.value) : null)}
                      className="h-9 min-w-[320px] px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
                    >
                      <option value="">Select Entity</option>
                      {entities.map((entity) => (
                        <option key={entity.id} value={entity.id}>
                          {entity.display_name} ({entity.group_name || "No Group"})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-500 mb-1">Effective From</label>
                    <input
                      type="date"
                      value={mappingEffectiveFrom}
                      onChange={(event) => setMappingEffectiveFrom(event.target.value)}
                      className="h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  Rule: only one active GSTIN mapping and one active Books mapping per branch.
                </p>
              </div>

              <TableWrapper
                loading={mappingLoading}
                rowCount={branches.length}
                emptyText={selectedEntityId ? "No branches found for mapping." : "Select an entity to configure mappings."}
              >
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500">
                      <th className="text-left py-2 px-3 font-semibold">Branch</th>
                      <th className="text-left py-2 px-3 font-semibold">GSTIN</th>
                      <th className="text-left py-2 px-3 font-semibold">Book</th>
                      <th className="text-left py-2 px-3 font-semibold">Current Effective From</th>
                      <th className="text-right py-2 px-3 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {branches.map((branch) => {
                      const gstinMap = branchGstinMaps.find((row) => row.branch_id === branch.id);
                      const bookMap = branchBookMaps.find((row) => row.branch_id === branch.id);
                      return (
                        <tr key={branch.id} className="border-b border-slate-50 hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-medium text-slate-800">{branch.branch_name}</td>
                          <td className="py-2 px-3">
                            <select
                              value={mappingDraftGstin[branch.id] ?? ""}
                              onChange={(event) =>
                                setMappingDraftGstin((prev) => ({ ...prev, [branch.id]: event.target.value }))
                              }
                              className="h-8 min-w-[250px] px-2 rounded border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
                            >
                              <option value="">Select GSTIN</option>
                              {gstins.filter((row) => row.is_active).map((row) => (
                                <option key={row.id} value={row.id}>
                                  {row.gstin} {row.state_name ? `(${row.state_name})` : ""}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 px-3">
                            <select
                              value={mappingDraftBook[branch.id] ?? ""}
                              onChange={(event) =>
                                setMappingDraftBook((prev) => ({ ...prev, [branch.id]: event.target.value }))
                              }
                              className="h-8 min-w-[240px] px-2 rounded border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
                            >
                              <option value="">Select Book</option>
                              {books.filter((row) => row.is_active).map((row) => (
                                <option key={row.id} value={row.id}>
                                  {row.book_name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 px-3 text-slate-600">
                            {gstinMap?.effective_from || bookMap?.effective_from || "-"}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <button
                              onClick={() => assignBranchMappings(branch.id)}
                              disabled={mappingSavingBranchId === branch.id}
                              className="h-8 px-3 rounded border border-slate-200 text-[11px] text-slate-700 hover:bg-slate-50"
                            >
                              {mappingSavingBranchId === branch.id ? "Saving..." : "Save Mapping"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableWrapper>
            </div>
          )}
        </div>
      </div>

      {showGroupModal && (
        <Modal title={editingGroup ? "Edit Group" : "Create Group"} onClose={closeGroupModal}>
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
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={groupForm.is_active}
                onChange={(event) => setGroupForm((prev) => ({ ...prev, is_active: event.target.checked }))}
              />
              Active
            </label>
          </div>
          <ModalFooter
            saving={groupSaving}
            saveLabel={editingGroup ? "Update" : "Create"}
            onSave={saveGroup}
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
            <Field label="PAN">
              <input
                value={entityForm.pan}
                onChange={(event) => setEntityForm((prev) => ({ ...prev, pan: event.target.value.toUpperCase() }))}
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
        <Modal title={editingBranch ? "Edit Branch" : "Create Branch"} onClose={closeBranchModal}>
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
                  disabled={Boolean(editingBranch?.is_primary)}
                  onChange={(event) => setBranchForm((prev) => ({ ...prev, is_primary: event.target.checked }))}
                />
                {editingBranch ? "Primary Branch" : "Set as Primary"}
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
            saveLabel={editingBranch ? "Update" : "Create"}
            onSave={saveBranch}
            onCancel={closeBranchModal}
          />
        </Modal>
      )}

      {showGstinModal && (
        <Modal title={editingGstin ? "Edit GSTIN" : "Add GSTIN"} onClose={closeGstinModal}>
          {gstinError && <ErrorStrip message={gstinError} />}
          <div className="space-y-3">
            <Field label="GSTIN">
              <input
                value={gstinForm.gstin}
                onChange={(event) => setGstinForm((prev) => ({ ...prev, gstin: event.target.value.toUpperCase() }))}
                className={inputClass}
              />
            </Field>
            <Field label="Linked Book">
              <select
                value={gstinForm.book_id}
                onChange={(event) => setGstinForm((prev) => ({ ...prev, book_id: event.target.value }))}
                required={activeBooks.length > 1}
                className={inputClass}
              >
                <option value="">{activeBooks.length > 1 ? "Select Book" : "No Book selected"}</option>
                {activeBooks.map((book) => (
                  <option key={book.id} value={book.id}>
                    {book.book_name}
                    {book.tally_company_name ? ` (${book.tally_company_name})` : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="State Name">
              <input
                value={gstinForm.state_name}
                onChange={(event) => setGstinForm((prev) => ({ ...prev, state_name: event.target.value }))}
                className={inputClass}
              />
            </Field>
            <Field label="Registration Type">
              <input
                value={gstinForm.registration_type}
                onChange={(event) => setGstinForm((prev) => ({ ...prev, registration_type: event.target.value }))}
                className={inputClass}
                placeholder="Regular / Composition"
              />
            </Field>
            <Field label="GSTN Username">
              <input
                value={gstinForm.gstn_username}
                onChange={(event) => setGstinForm((prev) => ({ ...prev, gstn_username: event.target.value }))}
                className={inputClass}
                placeholder="GST portal username"
              />
            </Field>
            <Field label={editingGstin ? "GSTN Password (leave blank to keep existing)" : "GSTN Password"}>
              <div className="flex items-center gap-2">
                <input
                  type={showGstinPassword ? "text" : "password"}
                  value={gstinForm.gstn_password}
                  onChange={(event) => setGstinForm((prev) => ({ ...prev, gstn_password: event.target.value }))}
                  className={inputClass}
                  placeholder={editingGstin ? "Enter only if updating password" : "GST portal password"}
                />
                <button
                  type="button"
                  onClick={() => setShowGstinPassword((prev) => !prev)}
                  className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
                >
                  {showGstinPassword ? "Hide" : "Show"}
                </button>
              </div>
            </Field>
            {editingGstin?.has_gstn_password ? (
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={gstinForm.clear_gstn_password}
                  onChange={(event) =>
                    setGstinForm((prev) => ({ ...prev, clear_gstn_password: event.target.checked }))
                  }
                />
                Clear saved GSTN password
              </label>
            ) : null}
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={gstinForm.is_active}
                onChange={(event) => setGstinForm((prev) => ({ ...prev, is_active: event.target.checked }))}
              />
              Active
            </label>
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={gstinForm.e_invoice_applicable}
                onChange={(event) =>
                  setGstinForm((prev) => ({ ...prev, e_invoice_applicable: event.target.checked }))
                }
              />
              E-Invoice applicable
            </label>
          </div>
          <ModalFooter
            saving={gstinSaving}
            saveLabel={editingGstin ? "Update" : "Create"}
            onSave={saveGstin}
            onCancel={closeGstinModal}
          />
        </Modal>
      )}

      {showBookModal && (
        <Modal title={editingBook ? "Edit Book" : "Add Book"} onClose={closeBookModal}>
          {bookError && <ErrorStrip message={bookError} />}
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Book Name">
                <input
                  value={bookForm.book_name}
                  onChange={(event) => setBookForm((prev) => ({ ...prev, book_name: event.target.value }))}
                  className={inputClass}
                />
              </Field>
              <Field label="Source">
                <div className="inline-flex h-9 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                  <button
                    type="button"
                    onClick={() => setBookForm((prev) => ({ ...prev, source_type: "tally" }))}
                    className={`px-3 rounded-md text-xs font-medium transition ${
                      bookForm.source_type === "tally" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                    }`}
                  >
                    Tally
                  </button>
                  <button
                    type="button"
                    onClick={() => setBookForm((prev) => ({ ...prev, source_type: "zoho_books" }))}
                    className={`px-3 rounded-md text-xs font-medium transition flex items-center gap-1.5 ${
                      bookForm.source_type === "zoho_books" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                    }`}
                  >
                    <Cloud className="w-3 h-3" />
                    Zoho Books
                  </button>
                </div>
              </Field>
            </div>

            {bookForm.source_type === "tally" && (
              <div className="grid sm:grid-cols-3 gap-3">
                <Field label="Tally Company Name">
                  <input
                    value={bookForm.tally_company_name}
                    onChange={(event) => setBookForm((prev) => ({ ...prev, tally_company_name: event.target.value }))}
                    className={inputClass}
                  />
                </Field>
                <Field label="Tally Host">
                  <input
                    value={bookForm.tally_host}
                    onChange={(event) => setBookForm((prev) => ({ ...prev, tally_host: event.target.value }))}
                    className={inputClass}
                  />
                </Field>
                <Field label="Tally Port">
                  <input
                    type="number"
                    value={bookForm.tally_port}
                    onChange={(event) => setBookForm((prev) => ({ ...prev, tally_port: Number(event.target.value || 0) }))}
                    className={inputClass}
                  />
                </Field>
              </div>
            )}

            {bookForm.source_type === "zoho_books" && (
              <div className="space-y-3 rounded-lg border border-sky-100 bg-sky-50/60 p-3">
                <div className="grid sm:grid-cols-2 gap-3">
                  <Field label="Client ID">
                    <input
                      value={bookForm.zoho_client_id}
                      onChange={(event) => setBookForm((prev) => ({ ...prev, zoho_client_id: event.target.value }))}
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Accounts Domain">
                    <input
                      value={bookForm.zoho_accounts_domain}
                      onChange={(event) => setBookForm((prev) => ({ ...prev, zoho_accounts_domain: event.target.value }))}
                      className={inputClass}
                    />
                  </Field>
                  <Field label={editingBook?.has_zoho_client_secret ? "Client Secret (leave blank to keep existing)" : "Client Secret"}>
                    <input
                      type="password"
                      value={bookForm.zoho_client_secret}
                      onChange={(event) => setBookForm((prev) => ({ ...prev, zoho_client_secret: event.target.value }))}
                      className={inputClass}
                    />
                  </Field>
                  <Field
                    label={
                      <span className="inline-flex items-center gap-1.5">
                        Generated Code
                        <button
                          type="button"
                          onClick={() => setShowZohoBookHelp((current) => !current)}
                          className="text-sky-600 hover:text-sky-800"
                          title="How to generate Zoho Self Client code"
                        >
                          <HelpCircle className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    }
                  >
                    <input
                      value={bookForm.zoho_generated_code}
                      onChange={(event) => setBookForm((prev) => ({ ...prev, zoho_generated_code: event.target.value }))}
                      className={inputClass}
                      placeholder="1000.xxxxx.xxxxx"
                    />
                  </Field>
                </div>

                {showZohoBookHelp && (
                  <div className="rounded border border-sky-200 bg-white p-2 text-[11px] text-slate-600 space-y-1">
                    <div>Zoho API Console: api-console.zoho.in → Self Client → Generate Code.</div>
                    <div>Enter this scope exactly:</div>
                    <div className="rounded bg-slate-50 border border-slate-200 p-2 font-mono text-[10px] break-all">
                      ZohoBooks.settings.READ,ZohoBooks.contacts.READ,ZohoBooks.invoices.READ,ZohoBooks.creditnotes.READ,ZohoBooks.customerpayments.READ,ZohoBooks.projects.READ,ZohoBooks.expenses.READ,ZohoBooks.salesorders.READ,ZohoBooks.purchaseorders.READ,ZohoBooks.bills.READ,ZohoBooks.vendorpayments.READ,ZohoBooks.accountants.READ
                    </div>
                  </div>
                )}

                <div className="grid sm:grid-cols-3 gap-3">
                  <Field label="API Domain">
                    <input value={bookForm.zoho_api_domain} readOnly className={`${inputClass} bg-slate-50`} />
                  </Field>
                  <Field label="Organization ID">
                    <input value={bookForm.zoho_organization_id} readOnly className={`${inputClass} bg-slate-50`} />
                  </Field>
                  <Field label="Organization Name">
                    <input value={bookForm.zoho_organization_name} readOnly className={`${inputClass} bg-slate-50`} />
                  </Field>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                  <button
                    type="button"
                    onClick={() => editingBook && storeZohoBookToken(editingBook.id)}
                    disabled={!editingBook || bookTokenSaving}
                    className="h-8 px-3 rounded border border-sky-300 bg-white text-xs font-medium hover:bg-sky-100 transition disabled:opacity-50 flex items-center gap-1.5"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    {bookTokenSaving ? "Generating..." : "Generate & Store Token"}
                  </button>
                  {editingBook ? (
                    <span>{editingBook.has_zoho_refresh_token ? "Refresh token stored." : "Refresh token not generated yet."}</span>
                  ) : (
                    <span>For a new book, token will be generated after Create when secret and code are filled.</span>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={bookForm.is_primary}
                  onChange={(event) => setBookForm((prev) => ({ ...prev, is_primary: event.target.checked }))}
                />
                Set as Primary Book
              </label>
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={bookForm.is_active}
                  onChange={(event) => setBookForm((prev) => ({ ...prev, is_active: event.target.checked }))}
                />
                Active
              </label>
            </div>
          </div>
          <ModalFooter
            saving={bookSaving || bookTokenSaving}
            saveLabel={editingBook ? "Update" : "Create"}
            onSave={saveBook}
            onCancel={closeBookModal}
          />
        </Modal>
      )}
      <ConfirmDialog
        open={Boolean(confirmMessage)}
        title="Confirm Action"
        message={confirmMessage || ""}
        confirmLabel="Confirm"
        destructive
        busy={confirmBusy}
        onCancel={closeConfirm}
        onConfirm={handleConfirm}
      />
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
      <div className="w-full max-w-3xl bg-white rounded-xl border border-slate-200 shadow-2xl">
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

function Field({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <div className="block text-[10px] font-medium text-slate-500 mb-1">{label}</div>
      {children}
    </div>
  );
}

const inputClass =
  "w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500";

