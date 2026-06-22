import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Calculator, FolderTree, Lock, Pencil, Plus, RotateCcw, Save, Trash2, Unlock, X } from "lucide-react";

import { useCompany } from "../contexts/CompanyContext";
import {
  createRetailMisStructureLibrary,
  createRetailMisStructure,
  deleteRetailMisStructureLibrary,
  deleteRetailMisStructure,
  getRetailMisStructureLibrary,
  getRetailMisMainCategoryReorderAudit,
  reorderRetailMisMainCategories,
  getRetailMisStructure,
  updateRetailMisStructureLibrary,
  updateRetailMisStructureLibraryStatus,
  updateRetailMisStructure,
} from "../lib/retailMisApi";

type StatementType = "profit_loss" | "balance_sheet";
type MisStructureTab = "category_list" | "added_identifiers";
type CategoryListTab = "main_category" | "sub_category";
type LibraryModalMode = "main_category" | "sub_category";

type StructureForm = {
  mainCategory: string;
  subCategory: string;
  subSubCategory: string;
  identifier: string;
  isCalculated: boolean;
  expression: string;
  displayOrder: string;
};

type LibraryForm = {
  mainCategory: string;
  subCategory: string;
  subSubCategory: string;
  isActive: boolean;
};

const INITIAL_FORM: StructureForm = {
  mainCategory: "",
  subCategory: "",
  subSubCategory: "",
  identifier: "",
  isCalculated: false,
  expression: "",
  displayOrder: "",
};

const INITIAL_LIBRARY_FORM: LibraryForm = {
  mainCategory: "",
  subCategory: "",
  subSubCategory: "",
  isActive: true,
};

const MIS_STRUCTURE_TABS: { key: MisStructureTab; label: string }[] = [
  { key: "category_list", label: "Category List" },
  { key: "added_identifiers", label: "Added Identifiers" },
];

const CATEGORY_LIST_TABS: { key: CategoryListTab; label: string }[] = [
  { key: "main_category", label: "Main Category" },
  { key: "sub_category", label: "Sub Category" },
];

function statementLabel(value: StatementType) {
  return value === "profit_loss" ? "P&L" : "Balance Sheet";
}

function normalizeText(value: any): string {
  return String(value || "").trim();
}

function isSameText(a: any, b: any): boolean {
  return normalizeText(a).toLowerCase() === normalizeText(b).toLowerCase();
}

function uniqueValues(values: any[]): string[] {
  const out: string[] = [];
  values.forEach((value) => {
    const clean = normalizeText(value);
    if (!clean) return;
    if (!out.some((item) => item.toLowerCase() === clean.toLowerCase())) out.push(clean);
  });
  return out;
}

function formatErrorDetailItem(item: any): string {
  if (item == null) return "";
  if (typeof item === "string") return item.trim();
  if (typeof item === "number" || typeof item === "boolean") return String(item);
  if (typeof item === "object") {
    const location = Array.isArray(item.loc)
      ? item.loc
          .filter((part: any) => String(part || "").toLowerCase() !== "body")
          .map((part: any) => String(part))
          .join(".")
      : "";
    const message = typeof item.msg === "string"
      ? item.msg
      : (typeof item.message === "string" ? item.message : "");
    if (location && message) return `${location}: ${message}`;
    if (message) return message;
    try {
      return JSON.stringify(item);
    } catch {
      return String(item);
    }
  }
  return String(item);
}

function formatErrorDetail(detail: any, maxItems = 8): string {
  if (detail == null) return "";
  if (typeof detail === "string") return detail.trim();
  if (typeof detail === "number" || typeof detail === "boolean") return String(detail);
  if (Array.isArray(detail)) {
    const messages = detail.map((item) => formatErrorDetailItem(item)).filter(Boolean);
    if (!messages.length) return "";
    const visible = messages.slice(0, maxItems);
    if (messages.length > maxItems) {
      visible.push(`...and ${messages.length - maxItems} more issue(s).`);
    }
    return visible.join(" | ");
  }
  if (typeof detail === "object") {
    if (typeof detail.message === "string" && detail.message.trim()) return detail.message.trim();
    if ("detail" in detail) {
      const nested = formatErrorDetail(detail.detail, maxItems);
      if (nested) return nested;
    }
    try {
      return JSON.stringify(detail);
    } catch {
      return String(detail);
    }
  }
  return String(detail);
}

function extractApiErrorMessage(err: any, fallback: string): string {
  const responseData = err?.response?.data;
  const message = formatErrorDetail(responseData?.detail ?? responseData) || formatErrorDetail(err?.message);
  return message || fallback;
}

export default function RetailMisStructurePage() {
  const { selectedCompanyId, selectedCompany } = useCompany();

  const [statementType, setStatementType] = useState<StatementType>("profit_loss");
  const [activeTab, setActiveTab] = useState<MisStructureTab>("category_list");
  const [categoryListTab, setCategoryListTab] = useState<CategoryListTab>("main_category");
  const [rows, setRows] = useState<any[]>([]);
  const [libraryRows, setLibraryRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<StructureForm>(INITIAL_FORM);

  const [isLibraryModalOpen, setIsLibraryModalOpen] = useState(false);
  const [libraryEditingId, setLibraryEditingId] = useState<number | null>(null);
  const [libraryModalMode, setLibraryModalMode] = useState<LibraryModalMode>("main_category");
  const [libraryForm, setLibraryForm] = useState<LibraryForm>(INITIAL_LIBRARY_FORM);
  const [showInactiveLibrary, setShowInactiveLibrary] = useState(true);

  const [search, setSearch] = useState("");
  const [identifierTypeFilter, setIdentifierTypeFilter] = useState<"all" | "base" | "calculated">("all");
  const [libraryCurrentPage, setLibraryCurrentPage] = useState(1);
  const [libraryPageSize, setLibraryPageSize] = useState(25);
  const [identifierCurrentPage, setIdentifierCurrentPage] = useState(1);
  const [identifierPageSize, setIdentifierPageSize] = useState(25);
  const [reorderingMainCategories, setReorderingMainCategories] = useState(false);
  const [draggingMainCategoryId, setDraggingMainCategoryId] = useState<number | null>(null);
  const [mainCategoryOrderLocked, setMainCategoryOrderLocked] = useState(false);
  const [draftMainCategoryOrderIds, setDraftMainCategoryOrderIds] = useState<number[] | null>(null);
  const [mainCategoryOrderDirty, setMainCategoryOrderDirty] = useState(false);
  const [mainCategoryOrderDraftAction, setMainCategoryOrderDraftAction] = useState("manual_reorder");
  const [mainCategoryOrderDraftNote, setMainCategoryOrderDraftNote] = useState("");
  const [selectedLibraryRowIds, setSelectedLibraryRowIds] = useState<number[]>([]);
  const [bulkLibraryActionRunning, setBulkLibraryActionRunning] = useState(false);
  const [reorderAuditRows, setReorderAuditRows] = useState<any[]>([]);

  const isAnyModalOpen = isModalOpen || isLibraryModalOpen;

  const loadRows = useCallback(async () => {
    if (!selectedCompanyId) {
      setRows([]);
      setLibraryRows([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [structureData, libraryData, auditData] = await Promise.all([
        getRetailMisStructure(selectedCompanyId, statementType),
        getRetailMisStructureLibrary(selectedCompanyId, statementType, true),
        getRetailMisMainCategoryReorderAudit(selectedCompanyId, statementType, 1, 10),
      ]);
      setRows(Array.isArray(structureData) ? structureData : []);
      setLibraryRows(Array.isArray(libraryData) ? libraryData : []);
      setReorderAuditRows(Array.isArray(auditData?.items) ? auditData.items : []);
      setSelectedLibraryRowIds([]);
      setDraftMainCategoryOrderIds(null);
      setMainCategoryOrderDirty(false);
      setMainCategoryOrderDraftAction("manual_reorder");
      setMainCategoryOrderDraftNote("");
    } catch (err: any) {
      setRows([]);
      setLibraryRows([]);
      setReorderAuditRows([]);
      setSelectedLibraryRowIds([]);
      setError(extractApiErrorMessage(err, "Failed to load MIS structure."));
    } finally {
      setLoading(false);
    }
  }, [selectedCompanyId, statementType]);

  function handleStatementTypeChange(nextType: StatementType) {
    if (nextType === statementType) return;
    if (
      mainCategoryOrderDirty &&
      typeof window !== "undefined" &&
      !window.confirm("Unsaved order changes will be lost. Switch statement without saving?")
    ) {
      return;
    }
    setStatementType(nextType);
    setSearch("");
    setIdentifierTypeFilter("all");
    setLibraryCurrentPage(1);
    setIdentifierCurrentPage(1);
    setSelectedLibraryRowIds([]);
    setMessage("");
    setError("");
  }

  useEffect(() => {
    setIsModalOpen(false);
    setEditingId(null);
    setForm(INITIAL_FORM);
    setIsLibraryModalOpen(false);
    setLibraryEditingId(null);
    setLibraryForm(INITIAL_LIBRARY_FORM);
    void loadRows();
  }, [loadRows]);

  useEffect(() => {
    if (typeof document === "undefined" || !isAnyModalOpen) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isAnyModalOpen]);

  useEffect(() => {
    if (typeof window === "undefined" || !mainCategoryOrderDirty) return undefined;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [mainCategoryOrderDirty]);

  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined" || !mainCategoryOrderDirty) return undefined;
    const handler = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const hrefValue = anchor.getAttribute("href") || "";
      if (!hrefValue || hrefValue.startsWith("#")) return;

      const currentUrl = new URL(window.location.href);
      const nextUrl = new URL(anchor.href, currentUrl.href);
      if (
        nextUrl.pathname === currentUrl.pathname &&
        nextUrl.search === currentUrl.search &&
        nextUrl.hash === currentUrl.hash
      ) {
        return;
      }

      const allowLeave = window.confirm("Unsaved order changes will be lost. Leave this page without saving?");
      if (allowLeave) return;
      event.preventDefault();
      event.stopPropagation();
    };

    document.addEventListener("click", handler, true);
    return () => document.removeEventListener("click", handler, true);
  }, [mainCategoryOrderDirty]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = rows;
    if (identifierTypeFilter === "base") {
      list = list.filter((row) => !Boolean(row?.is_calculated));
    } else if (identifierTypeFilter === "calculated") {
      list = list.filter((row) => Boolean(row?.is_calculated));
    }
    if (!q) return list;
    return list.filter((row) =>
      [
        row.identifier,
        row.main_category,
        row.sub_category,
        row.sub_sub_category,
        row.expression,
      ].some((field) => String(field || "").toLowerCase().includes(q))
    );
  }, [rows, search, identifierTypeFilter]);

  const activeLibraryRows = useMemo(
    () => libraryRows.filter((row) => Boolean(row?.is_active)),
    [libraryRows]
  );

  const getSubOptions = useCallback((mainCategory: string) => {
    if (!normalizeText(mainCategory)) return [];
    return uniqueValues(
      activeLibraryRows
        .filter((row) => isSameText(row.main_category, mainCategory))
        .map((row) => row.sub_category)
        .filter(Boolean)
    );
  }, [activeLibraryRows]);

  const getSubSubOptions = useCallback((mainCategory: string, subCategory: string) => {
    if (!normalizeText(mainCategory) || !normalizeText(subCategory)) return [];
    return uniqueValues(
      activeLibraryRows
        .filter((row) => isSameText(row.main_category, mainCategory) && isSameText(row.sub_category, subCategory))
        .map((row) => row.sub_sub_category)
        .filter(Boolean)
    );
  }, [activeLibraryRows]);

  const mainOptionsFromLibrary = useMemo(
    () => uniqueValues(activeLibraryRows.map((row) => row.main_category)),
    [activeLibraryRows]
  );

  const mainCategorySuggestions = useMemo(
    () => uniqueValues([form.mainCategory, ...mainOptionsFromLibrary]),
    [form.mainCategory, mainOptionsFromLibrary]
  );

  const subSubCategorySuggestions = useMemo(
    () => uniqueValues([form.subSubCategory, ...getSubSubOptions(form.mainCategory, form.subCategory)]),
    [form.subSubCategory, form.mainCategory, form.subCategory, getSubSubOptions]
  );

  const visibleLibraryRows = useMemo(() => {
    if (showInactiveLibrary) return libraryRows;
    return libraryRows.filter((row) => Boolean(row?.is_active));
  }, [libraryRows, showInactiveLibrary]);

  const mainCategoryRows = useMemo(
    () =>
      visibleLibraryRows
        .filter(
          (row) => !normalizeText(row?.sub_category) && !normalizeText(row?.sub_sub_category)
        )
        .sort((a, b) => {
          const orderDiff = Number(a?.display_order || 0) - Number(b?.display_order || 0);
          if (orderDiff !== 0) return orderDiff;
          return String(a?.main_category || "").localeCompare(String(b?.main_category || ""), undefined, {
            sensitivity: "base",
          });
        }),
    [visibleLibraryRows]
  );

  const baseMainCategoryOrderIds = useMemo(
    () =>
      mainCategoryRows
        .map((row) => Number(row?.id))
        .filter((id) => Number.isFinite(id) && id > 0),
    [mainCategoryRows]
  );

  const effectiveMainCategoryOrderIds = useMemo(() => {
    if (!mainCategoryOrderDirty || !Array.isArray(draftMainCategoryOrderIds) || draftMainCategoryOrderIds.length === 0) {
      return baseMainCategoryOrderIds;
    }
    const validIds = new Set(baseMainCategoryOrderIds);
    const seen = new Set<number>();
    const ordered: number[] = [];

    draftMainCategoryOrderIds.forEach((rawId) => {
      const id = Number(rawId);
      if (!Number.isFinite(id) || id <= 0 || !validIds.has(id) || seen.has(id)) return;
      seen.add(id);
      ordered.push(id);
    });

    baseMainCategoryOrderIds.forEach((id) => {
      if (seen.has(id)) return;
      seen.add(id);
      ordered.push(id);
    });

    return ordered;
  }, [mainCategoryOrderDirty, draftMainCategoryOrderIds, baseMainCategoryOrderIds]);

  const orderedMainCategoryRows = useMemo(() => {
    const byId = new Map<number, any>();
    mainCategoryRows.forEach((row) => {
      const id = Number(row?.id);
      if (!Number.isFinite(id) || id <= 0) return;
      byId.set(id, row);
    });
    return effectiveMainCategoryOrderIds.map((id) => byId.get(id)).filter(Boolean);
  }, [mainCategoryRows, effectiveMainCategoryOrderIds]);

  const mainCategoryOrderByKey = useMemo(() => {
    const map = new Map<string, number>();
    orderedMainCategoryRows.forEach((row, index) => {
      const key = normalizeText(row?.main_category).toLowerCase();
      if (!key || map.has(key)) return;
      map.set(key, index + 1);
    });
    return map;
  }, [orderedMainCategoryRows]);

  const subCategoryRows = useMemo(
    () =>
      visibleLibraryRows
        .filter(
          (row) => normalizeText(row?.sub_category) && !normalizeText(row?.sub_sub_category)
        )
        .sort((a, b) => {
          const rankA = mainCategoryOrderByKey.get(normalizeText(a?.main_category).toLowerCase()) || Number.MAX_SAFE_INTEGER;
          const rankB = mainCategoryOrderByKey.get(normalizeText(b?.main_category).toLowerCase()) || Number.MAX_SAFE_INTEGER;
          if (rankA !== rankB) return rankA - rankB;
          const subDiff = String(a?.sub_category || "").localeCompare(String(b?.sub_category || ""), undefined, {
            sensitivity: "base",
          });
          if (subDiff !== 0) return subDiff;
          return Number(a?.id || 0) - Number(b?.id || 0);
        }),
    [visibleLibraryRows, mainCategoryOrderByKey]
  );

  const categoryListRows = categoryListTab === "main_category" ? orderedMainCategoryRows : subCategoryRows;

  const subCategoryCountByMain = useMemo(() => {
    const map = new Map<string, number>();
    subCategoryRows.forEach((row) => {
      const key = String(row?.main_category || "");
      if (!key) return;
      map.set(key, (map.get(key) || 0) + 1);
    });
    return map;
  }, [subCategoryRows]);

  const subCategoryOptions = useMemo(() => {
    const map = new Map<string, { key: string; mainCategory: string; subCategory: string; label: string }>();
    activeLibraryRows.forEach((row) => {
      const mainCategory = normalizeText(row?.main_category);
      const subCategory = normalizeText(row?.sub_category);
      if (!mainCategory || !subCategory) return;
      const key = `${mainCategory.toLowerCase()}::${subCategory.toLowerCase()}`;
      if (map.has(key)) return;
      map.set(key, {
        key,
        mainCategory,
        subCategory,
        label: `${subCategory} (${mainCategory})`,
      });
    });
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
  }, [activeLibraryRows]);

  const selectedSubCategoryKey = useMemo(() => {
    const match = subCategoryOptions.find(
      (option) =>
        isSameText(option.mainCategory, form.mainCategory) &&
        isSameText(option.subCategory, form.subCategory)
    );
    return match?.key || "";
  }, [subCategoryOptions, form.mainCategory, form.subCategory]);

  useEffect(() => {
    setLibraryCurrentPage(1);
  }, [showInactiveLibrary, categoryListTab, libraryPageSize, selectedCompanyId, statementType]);

  useEffect(() => {
    setSelectedLibraryRowIds([]);
  }, [categoryListTab, selectedCompanyId, showInactiveLibrary, statementType]);

  useEffect(() => {
    setIdentifierCurrentPage(1);
  }, [search, identifierTypeFilter, identifierPageSize, selectedCompanyId, statementType]);

  const categoryListStats = useMemo(() => {
    const baseRows = categoryListTab === "main_category" ? orderedMainCategoryRows : subCategoryRows;
    const activeCount = baseRows.filter((row) => Boolean(row?.is_active)).length;
    const inactiveCount = Math.max(0, baseRows.length - activeCount);
    return {
      total: baseRows.length,
      active: activeCount,
      inactive: inactiveCount,
    };
  }, [categoryListTab, orderedMainCategoryRows, subCategoryRows]);

  const libraryTotalRows = categoryListRows.length;
  const libraryTotalPages = Math.max(1, Math.ceil(libraryTotalRows / libraryPageSize));
  const normalizedLibraryPage = Math.min(libraryCurrentPage, libraryTotalPages);
  const paginatedLibraryRows = useMemo(() => {
    const startIndex = (normalizedLibraryPage - 1) * libraryPageSize;
    return categoryListRows.slice(startIndex, startIndex + libraryPageSize);
  }, [categoryListRows, normalizedLibraryPage, libraryPageSize]);
  const libraryPageStart = libraryTotalRows === 0 ? 0 : (normalizedLibraryPage - 1) * libraryPageSize + 1;
  const libraryPageEnd = libraryTotalRows === 0 ? 0 : Math.min(libraryTotalRows, normalizedLibraryPage * libraryPageSize);

  const categoryListIdSet = useMemo(() => {
    const out = new Set<number>();
    categoryListRows.forEach((row) => {
      const id = Number(row?.id);
      if (!Number.isFinite(id) || id <= 0) return;
      out.add(id);
    });
    return out;
  }, [categoryListRows]);

  const selectedCategoryRowIds = useMemo(
    () => selectedLibraryRowIds.filter((id) => categoryListIdSet.has(id)),
    [selectedLibraryRowIds, categoryListIdSet]
  );

  const selectedCategoryRowIdSet = useMemo(() => new Set<number>(selectedCategoryRowIds), [selectedCategoryRowIds]);

  const selectedCategoryRows = useMemo(
    () => categoryListRows.filter((row) => selectedCategoryRowIdSet.has(Number(row?.id))),
    [categoryListRows, selectedCategoryRowIdSet]
  );

  const paginatedLibraryRowIds = useMemo(
    () =>
      paginatedLibraryRows
        .map((row) => Number(row?.id))
        .filter((id) => Number.isFinite(id) && id > 0),
    [paginatedLibraryRows]
  );

  const allRowsOnPageSelected = useMemo(
    () => paginatedLibraryRowIds.length > 0 && paginatedLibraryRowIds.every((id) => selectedCategoryRowIdSet.has(id)),
    [paginatedLibraryRowIds, selectedCategoryRowIdSet]
  );

  const allCategoryRowsSelected = useMemo(
    () => categoryListRows.length > 0 && selectedCategoryRowIds.length === categoryListRows.length,
    [categoryListRows.length, selectedCategoryRowIds.length]
  );

  const identifierTotalRows = filteredRows.length;
  const identifierTotalPages = Math.max(1, Math.ceil(identifierTotalRows / identifierPageSize));
  const normalizedIdentifierPage = Math.min(identifierCurrentPage, identifierTotalPages);
  const paginatedIdentifierRows = useMemo(() => {
    const startIndex = (normalizedIdentifierPage - 1) * identifierPageSize;
    return filteredRows.slice(startIndex, startIndex + identifierPageSize);
  }, [filteredRows, normalizedIdentifierPage, identifierPageSize]);
  const identifierPageStart = identifierTotalRows === 0 ? 0 : (normalizedIdentifierPage - 1) * identifierPageSize + 1;
  const identifierPageEnd = identifierTotalRows === 0 ? 0 : Math.min(identifierTotalRows, normalizedIdentifierPage * identifierPageSize);

  const expressionIdentifierTokens = useMemo(() => {
    const out: string[] = [];
    rows.forEach((row) => {
      if (row?.is_calculated) return;
      const token = normalizeText(row?.identifier);
      if (!token) return;
      if (!out.some((item) => item.toLowerCase() === token.toLowerCase())) out.push(token);
    });
    return out.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  }, [rows]);

  useEffect(() => {
    if (libraryCurrentPage > libraryTotalPages) setLibraryCurrentPage(libraryTotalPages);
  }, [libraryCurrentPage, libraryTotalPages]);

  useEffect(() => {
    if (identifierCurrentPage > identifierTotalPages) setIdentifierCurrentPage(identifierTotalPages);
  }, [identifierCurrentPage, identifierTotalPages]);

  function getDefaultMainCategory() {
    return normalizeText(orderedMainCategoryRows[0]?.main_category) || mainOptionsFromLibrary[0] || "";
  }

  function getDefaultSubCategory(mainCategory: string) {
    return getSubOptions(mainCategory)[0] || "";
  }

  function getDefaultSubSubCategory(mainCategory: string, subCategory: string) {
    return getSubSubOptions(mainCategory, subCategory)[0] || "";
  }

  function getDefaultSubCategoryOption() {
    return subCategoryOptions[0] || null;
  }

  function openAddModal() {
    const defaultSubOption = getDefaultSubCategoryOption();
    const defaultMainCategory = defaultSubOption?.mainCategory || getDefaultMainCategory();
    const defaultSubCategory = defaultSubOption?.subCategory || getDefaultSubCategory(defaultMainCategory);
    const defaultSubSubCategory = getDefaultSubSubCategory(defaultMainCategory, defaultSubCategory);
    setIsLibraryModalOpen(false);
    setLibraryEditingId(null);
    setEditingId(null);
    setForm({
      ...INITIAL_FORM,
      mainCategory: defaultMainCategory,
      subCategory: defaultSubCategory,
      subSubCategory: defaultSubSubCategory,
    });
    setError("");
    setIsModalOpen(true);
  }

  function closeModal() {
    setIsModalOpen(false);
    setEditingId(null);
    setForm(INITIAL_FORM);
  }

  function editRow(row: any) {
    setIsLibraryModalOpen(false);
    setLibraryEditingId(null);
    setEditingId(Number(row.id));
    setForm({
      mainCategory: row.main_category || "",
      subCategory: row.sub_category || "",
      subSubCategory: row.sub_sub_category || "",
      identifier: row.identifier || "",
      isCalculated: Boolean(row.is_calculated),
      expression: row.expression || "",
      displayOrder: row.display_order == null ? "" : String(row.display_order),
    });
    setError("");
    setIsModalOpen(true);
  }

  async function removeRow(row: any) {
    const ok = window.confirm(`Delete identifier "${row.identifier}"?`);
    if (!ok) return;
    try {
      await deleteRetailMisStructure(Number(row.id));
      setMessage("Structure row deleted.");
      await loadRows();
    } catch (err: any) {
      setError(extractApiErrorMessage(err, "Failed to delete structure row."));
    }
  }

  function insertExpressionToken(token: string) {
    const cleanToken = String(token || "").trim();
    if (!cleanToken) return;
    setForm((prev) => {
      const base = String(prev.expression || "").trim();
      return {
        ...prev,
        expression: base ? `${base} ${cleanToken}` : cleanToken,
      };
    });
  }

  async function submit() {
    if (!selectedCompanyId) return;
    const payload = {
      statement_type: statementType,
      main_category: form.mainCategory.trim(),
      sub_category: form.subCategory.trim() || null,
      sub_sub_category: form.subSubCategory.trim() || null,
      identifier: form.identifier.trim() || null,
      is_calculated: form.isCalculated,
      expression: form.isCalculated ? (form.expression.trim() || null) : null,
      display_order: form.displayOrder ? Number(form.displayOrder) : 0,
    };

    if (!payload.main_category) {
      setError("Main category is required.");
      return;
    }
    if (!payload.sub_category) {
      setError("Sub category is required. Select a sub category to auto-fill main category.");
      return;
    }
    if (payload.is_calculated && !payload.expression) {
      setError("Expression is required for calculated rows.");
      return;
    }

    try {
      setError("");
      if (editingId) {
        await updateRetailMisStructure(editingId, payload);
        setMessage("Structure row updated.");
      } else {
        await createRetailMisStructure(selectedCompanyId, payload);
        setMessage("Structure row added.");
      }
      closeModal();
      await loadRows();
    } catch (err: any) {
      setError(extractApiErrorMessage(err, "Failed to save structure row."));
    }
  }

  function openAddLibraryModal(mode: LibraryModalMode = categoryListTab) {
    const defaultMainCategory = getDefaultMainCategory();
    const defaultSubCategory = getDefaultSubCategory(defaultMainCategory);
    setIsModalOpen(false);
    setEditingId(null);
    setLibraryEditingId(null);
    setLibraryModalMode(mode);
    setLibraryForm({
      mainCategory: defaultMainCategory,
      subCategory: mode === "sub_category" ? defaultSubCategory : "",
      subSubCategory: "",
      isActive: true,
    });
    setError("");
    setIsLibraryModalOpen(true);
  }

  function closeLibraryModal() {
    setIsLibraryModalOpen(false);
    setLibraryEditingId(null);
    setLibraryModalMode("main_category");
    setLibraryForm(INITIAL_LIBRARY_FORM);
  }

  function editLibraryRow(row: any) {
    setIsModalOpen(false);
    setEditingId(null);
    setLibraryEditingId(Number(row.id));
    setLibraryModalMode(normalizeText(row?.sub_category) ? "sub_category" : "main_category");
    setLibraryForm({
      mainCategory: row.main_category || "",
      subCategory: row.sub_category || "",
      subSubCategory: row.sub_sub_category || "",
      isActive: Boolean(row.is_active),
    });
    setError("");
    setIsLibraryModalOpen(true);
  }

  async function submitLibrary() {
    if (!selectedCompanyId) return;
    const normalizedMain = normalizeText(libraryForm.mainCategory);
    const normalizedSub = normalizeText(libraryForm.subCategory);
    const payload = {
      main_category: normalizedMain,
      sub_category: libraryModalMode === "sub_category" ? (normalizedSub || null) : null,
      sub_sub_category: null,
      is_active: Boolean(libraryForm.isActive),
    };

    if (!payload.main_category) {
      setError("Main category is required.");
      return;
    }
    if (libraryModalMode === "sub_category" && !payload.sub_category) {
      setError("Sub category is required.");
      return;
    }

    try {
      setError("");
      if (libraryEditingId) {
        await updateRetailMisStructureLibrary(libraryEditingId, payload);
        setMessage("Category library entry updated.");
      } else {
        await createRetailMisStructureLibrary(selectedCompanyId, {
          statement_type: statementType,
          ...payload,
        });
        setMessage("Category library entry added.");
      }
      closeLibraryModal();
      await loadRows();
    } catch (err: any) {
      setError(extractApiErrorMessage(err, "Failed to save category library entry."));
    }
  }

  async function toggleLibraryStatus(row: any) {
    try {
      await updateRetailMisStructureLibraryStatus(Number(row.id), !Boolean(row.is_active));
      setMessage(`Library entry marked as ${row.is_active ? "inactive" : "active"}.`);
      await loadRows();
    } catch (err: any) {
      setError(extractApiErrorMessage(err, "Failed to update library entry status."));
    }
  }

  async function removeLibraryRow(row: any) {
    const description = [row.main_category, row.sub_category, row.sub_sub_category].filter(Boolean).join(" > ");
    const ok = window.confirm(`Delete library entry "${description}"?`);
    if (!ok) return;
    try {
      await deleteRetailMisStructureLibrary(Number(row.id));
      setMessage("Category library entry deleted.");
      await loadRows();
    } catch (err: any) {
      setError(extractApiErrorMessage(err, "Failed to delete category library entry."));
    }
  }

  function toggleLibraryRowSelection(rowId: number, checked: boolean) {
    if (!Number.isFinite(rowId) || rowId <= 0) return;
    setSelectedLibraryRowIds((prev) => {
      const set = new Set<number>(prev);
      if (checked) set.add(rowId);
      else set.delete(rowId);
      return Array.from(set);
    });
  }

  function toggleSelectPageRows(checked: boolean) {
    if (!paginatedLibraryRowIds.length) return;
    setSelectedLibraryRowIds((prev) => {
      const set = new Set<number>(prev);
      paginatedLibraryRowIds.forEach((id) => {
        if (checked) set.add(id);
        else set.delete(id);
      });
      return Array.from(set);
    });
  }

  function selectAllCategoryRows() {
    const ids = categoryListRows
      .map((row) => Number(row?.id))
      .filter((id) => Number.isFinite(id) && id > 0);
    setSelectedLibraryRowIds(ids);
  }

  function clearSelectedCategoryRows() {
    setSelectedLibraryRowIds([]);
  }

  async function bulkSetLibraryStatus(nextActive: boolean) {
    if (!selectedCategoryRows.length) {
      setError("Select at least one row for bulk action.");
      return;
    }
    const rowsToUpdate = selectedCategoryRows.filter((row) => Boolean(row?.is_active) !== nextActive);
    if (!rowsToUpdate.length) {
      setMessage(`All selected rows are already ${nextActive ? "active" : "inactive"}.`);
      return;
    }
    try {
      setBulkLibraryActionRunning(true);
      setError("");
      await Promise.all(
        rowsToUpdate.map((row) =>
          updateRetailMisStructureLibraryStatus(Number(row.id), nextActive)
        )
      );
      setMessage(
        `${rowsToUpdate.length} selected ${rowsToUpdate.length === 1 ? "row" : "rows"} marked as ${
          nextActive ? "active" : "inactive"
        }.`
      );
      setSelectedLibraryRowIds([]);
      await loadRows();
    } catch (err: any) {
      setError(extractApiErrorMessage(err, "Failed to update selected rows."));
    } finally {
      setBulkLibraryActionRunning(false);
    }
  }

  async function bulkDeleteLibraryRows() {
    if (!selectedCategoryRows.length) {
      setError("Select at least one row for bulk delete.");
      return;
    }
    const ok = window.confirm(
      `Delete ${selectedCategoryRows.length} selected ${
        selectedCategoryRows.length === 1 ? "row" : "rows"
      }?`
    );
    if (!ok) return;
    try {
      setBulkLibraryActionRunning(true);
      setError("");
      await Promise.all(
        selectedCategoryRows.map((row) => deleteRetailMisStructureLibrary(Number(row.id)))
      );
      setMessage(
        `${selectedCategoryRows.length} selected ${
          selectedCategoryRows.length === 1 ? "row" : "rows"
        } deleted.`
      );
      setSelectedLibraryRowIds([]);
      await loadRows();
    } catch (err: any) {
      setError(extractApiErrorMessage(err, "Failed to delete selected rows."));
    } finally {
      setBulkLibraryActionRunning(false);
    }
  }

  function applyMainCategoryOrderDraft(nextIds: number[], action = "manual_reorder", note = "") {
    if (!Array.isArray(nextIds) || nextIds.length === 0) return;
    setDraftMainCategoryOrderIds(nextIds);
    setMainCategoryOrderDirty(true);
    setMainCategoryOrderDraftAction(action || "manual_reorder");
    setMainCategoryOrderDraftNote(note || "");
    setError("");
    setMessage("Main category order changed in draft. Click Save Order to apply.");
  }

  function reorderMainIdList(sourceId: number, targetId: number) {
    const ids = [...effectiveMainCategoryOrderIds];
    const fromIndex = ids.indexOf(sourceId);
    const toIndex = ids.indexOf(targetId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return ids;
    const next = [...ids];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    return next;
  }

  async function saveMainCategoryOrderDraft() {
    if (!selectedCompanyId) return;
    const nextIds = [...effectiveMainCategoryOrderIds];
    if (!Array.isArray(nextIds) || nextIds.length === 0 || !mainCategoryOrderDirty) return;
    setReorderingMainCategories(true);
    setError("");
    try {
      await reorderRetailMisMainCategories(
        selectedCompanyId,
        statementType,
        nextIds,
        true,
        mainCategoryOrderDraftAction || "manual_reorder",
        mainCategoryOrderDraftNote || "draft_save"
      );
      setMessage("Main category order saved.");
      setMainCategoryOrderDirty(false);
      setDraftMainCategoryOrderIds(null);
      setMainCategoryOrderDraftAction("manual_reorder");
      setMainCategoryOrderDraftNote("");
      await loadRows();
    } catch (err: any) {
      setError(extractApiErrorMessage(err, "Failed to save main category order."));
    } finally {
      setReorderingMainCategories(false);
      setDraggingMainCategoryId(null);
    }
  }

  function discardMainCategoryOrderDraft() {
    setDraftMainCategoryOrderIds(null);
    setMainCategoryOrderDirty(false);
    setMainCategoryOrderDraftAction("manual_reorder");
    setMainCategoryOrderDraftNote("");
    setError("");
    setMessage("Unsaved main category order changes discarded.");
  }

  function moveMainCategory(rowId: number, direction: "top" | "up" | "down" | "bottom") {
    const ids = [...effectiveMainCategoryOrderIds];
    const currentIndex = ids.indexOf(rowId);
    if (currentIndex < 0 || ids.length <= 1) return;
    let targetIndex = currentIndex;
    if (direction === "top") targetIndex = 0;
    else if (direction === "up") targetIndex = Math.max(0, currentIndex - 1);
    else if (direction === "down") targetIndex = Math.min(ids.length - 1, currentIndex + 1);
    else if (direction === "bottom") targetIndex = ids.length - 1;
    if (targetIndex === currentIndex) return;
    const next = [...ids];
    const [moved] = next.splice(currentIndex, 1);
    next.splice(targetIndex, 0, moved);
    applyMainCategoryOrderDraft(next, "button_reorder", `move_${direction}`);
  }

  function handleMainCategoryDrop(targetId: number) {
    if (!draggingMainCategoryId || draggingMainCategoryId === targetId) {
      setDraggingMainCategoryId(null);
      return;
    }
    const next = reorderMainIdList(draggingMainCategoryId, targetId);
    applyMainCategoryOrderDraft(next, "drag_reorder", "drag_drop");
    setDraggingMainCategoryId(null);
  }

  function resetMainCategoryOrderAlphabetical() {
    const nextIds = [...orderedMainCategoryRows]
      .sort((a, b) =>
        String(a?.main_category || "").localeCompare(String(b?.main_category || ""), undefined, {
          sensitivity: "base",
        })
      )
      .map((row) => Number(row?.id))
      .filter((id) => Number.isFinite(id) && id > 0);
    if (!nextIds.length) return;
    applyMainCategoryOrderDraft(nextIds, "reset_alphabetical", "alphabetical_sort");
  }

  if (!selectedCompanyId) {
    return (
      <div className="h-full min-h-[420px] bg-white rounded-xl border border-slate-200 flex items-center justify-center p-6">
        <div className="text-center max-w-xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 text-white flex items-center justify-center mb-4">
            <FolderTree className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Retail MIS Structure</h1>
          <p className="text-sm text-slate-500 mt-2">Select a company to define MIS structure and identifiers.</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-5 max-w-[1300px] mx-auto">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-800">Retail MIS - MIS Structure</h1>
            <p className="text-xs text-slate-500 mt-1">
              Define Main/Sub/Sub-Sub categories for {statementLabel(statementType)}. System creates identifier per row.
            </p>
            <p className="text-[11px] text-slate-400 mt-1">Company: {selectedCompany?.display_name || selectedCompanyId}</p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <select
              value={statementType}
              onChange={(event) => handleStatementTypeChange(event.target.value as StatementType)}
              className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700"
              aria-label="Statement type"
            >
              <option value="profit_loss">P&amp;L</option>
              <option value="balance_sheet">Balance Sheet</option>
            </select>
            <button
              type="button"
              onClick={() => openAddLibraryModal(categoryListTab)}
              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
            >
              <Plus className="w-3.5 h-3.5" />
              {activeTab === "category_list"
                ? (categoryListTab === "main_category" ? "Add Main Category" : "Add Sub Category")
                : "Add Category List Item"}
            </button>
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-40 disabled:cursor-not-allowed"
              disabled={subCategoryOptions.length === 0}
              title={subCategoryOptions.length === 0 ? "Add sub categories first in Category List > Sub Category" : undefined}
            >
              <Plus className="w-3.5 h-3.5" />
              Add Structure Row
            </button>
          </div>
        </div>

        {message && <div className="text-xs px-2.5 py-2 rounded-lg bg-slate-50 text-slate-600 border border-slate-200">{message}</div>}
        {error && <div className="text-xs px-2.5 py-2 rounded-lg bg-rose-50 text-rose-700 border border-rose-200">{error}</div>}
        {activeTab === "added_identifiers" && subCategoryOptions.length === 0 && (
          <div className="text-xs px-2.5 py-2 rounded-lg bg-amber-50 text-amber-700 border border-amber-200">
            No active sub categories found. Create sub categories in <span className="font-semibold">Category List &gt; Sub Category</span> first.
          </div>
        )}

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
          <p className="font-semibold mb-1">Calculation Example</p>
          <p>- Main: Revenue, Sub: Sale of Goods, Sub-sub: Retail Sales</p>
          <p>- Main: Other Income, Sub: Operational Income, Sub-sub: Interest Income</p>
          <p>- Calculated row: Total Income, Expression: `revenue_sale_of_goods_retail_sales + other_income_operational_income_interest_income`</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200">
          <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-700">{statementLabel(statementType)}</span>
                <span className="h-4 w-px bg-slate-200" />
                {MIS_STRUCTURE_TABS.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveTab(tab.key)}
                    className={`h-8 px-3 rounded-lg text-xs border ${activeTab === tab.key ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"}`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {activeTab === "category_list" && (
                <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 w-fit">
                  {CATEGORY_LIST_TABS.map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setCategoryListTab(tab.key)}
                      className={`h-7 px-2.5 rounded-md text-[11px] border ${categoryListTab === tab.key ? "bg-white text-slate-800 border-slate-300" : "bg-transparent text-slate-600 border-transparent hover:bg-white/70"}`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {activeTab === "category_list" ? (
              <div className="flex items-center gap-4 text-[11px] text-slate-500">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showInactiveLibrary}
                    onChange={(event) => setShowInactiveLibrary(event.target.checked)}
                  />
                  Show inactive
                </label>
                <span>Total: {categoryListStats.total}</span>
                <span>Active: {categoryListStats.active}</span>
                <span>Inactive: {categoryListStats.inactive}</span>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search identifier/category"
                  className="h-8 w-64 max-w-full rounded-lg border border-slate-200 px-3 text-xs"
                />
                <select
                  value={identifierTypeFilter}
                  onChange={(event) => setIdentifierTypeFilter(event.target.value as any)}
                  className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs bg-white text-slate-700"
                >
                  <option value="all">All Types</option>
                  <option value="base">Base Only</option>
                  <option value="calculated">Calculated Only</option>
                </select>
                <p className="text-[11px] text-slate-500">Rows: {filteredRows.length}</p>
              </div>
            )}
          </div>

          {activeTab === "category_list" ? (
            <>
              <div className="px-4 py-2 border-b border-slate-100 bg-slate-50 text-[11px] text-slate-700">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="font-medium">
                      Selected rows: {selectedCategoryRowIds.length}
                    </div>
                    <button
                      type="button"
                      onClick={() => selectAllCategoryRows()}
                      disabled={bulkLibraryActionRunning || !categoryListRows.length || allCategoryRowsSelected}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Select All (All Pages)
                    </button>
                    <button
                      type="button"
                      onClick={() => clearSelectedCategoryRows()}
                      disabled={bulkLibraryActionRunning || !selectedCategoryRowIds.length}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Clear Selection
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void bulkSetLibraryStatus(true)}
                      disabled={bulkLibraryActionRunning || !selectedCategoryRowIds.length}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] text-emerald-700 hover:bg-emerald-100 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Mark Active
                    </button>
                    <button
                      type="button"
                      onClick={() => void bulkSetLibraryStatus(false)}
                      disabled={bulkLibraryActionRunning || !selectedCategoryRowIds.length}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-700 hover:bg-amber-100 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Mark Inactive
                    </button>
                    <button
                      type="button"
                      onClick={() => void bulkDeleteLibraryRows()}
                      disabled={bulkLibraryActionRunning || !selectedCategoryRowIds.length}
                      className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-red-50 px-2 py-1 text-[11px] text-red-700 hover:bg-red-100 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Delete Selected
                    </button>
                  </div>
                </div>
              </div>
              {categoryListTab === "main_category" && (
                <div className="px-4 py-2 border-b border-slate-100 bg-sky-50 text-[11px] text-sky-800 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      Main category order is report order. Drag rows or use Top/Up/Down/Bottom.
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setMainCategoryOrderLocked((prev) => !prev)}
                        disabled={bulkLibraryActionRunning}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] ${
                          mainCategoryOrderLocked
                            ? "border-slate-300 text-slate-700 bg-white hover:bg-slate-50"
                            : "border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100"
                        } disabled:opacity-40 disabled:cursor-not-allowed`}
                      >
                        {mainCategoryOrderLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                        {mainCategoryOrderLocked ? "Order Locked" : "Order Unlocked"}
                      </button>
                      <button
                        type="button"
                        onClick={() => resetMainCategoryOrderAlphabetical()}
                        disabled={reorderingMainCategories || bulkLibraryActionRunning || mainCategoryOrderLocked || orderedMainCategoryRows.length <= 1}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                        title={mainCategoryOrderLocked ? "Unlock order first" : "Reset order to alphabetical"}
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset A-Z
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveMainCategoryOrderDraft()}
                        disabled={reorderingMainCategories || bulkLibraryActionRunning || !mainCategoryOrderDirty}
                        className="inline-flex items-center gap-1 rounded-md border border-teal-600 bg-teal-600 px-2 py-1 text-[11px] text-white hover:bg-teal-700 disabled:opacity-40 disabled:cursor-not-allowed"
                        title={mainCategoryOrderDirty ? "Save draft order changes" : "No unsaved order changes"}
                      >
                        <Save className="w-3 h-3" />
                        Save Order
                      </button>
                      <button
                        type="button"
                        onClick={() => discardMainCategoryOrderDraft()}
                        disabled={reorderingMainCategories || bulkLibraryActionRunning || !mainCategoryOrderDirty}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                        title={mainCategoryOrderDirty ? "Discard unsaved order changes" : "No unsaved order changes"}
                      >
                        Discard
                      </button>
                    </div>
                  </div>
                  {mainCategoryOrderDirty && (
                    <div className="text-[10px] text-amber-700">
                      Unsaved order changes. Click <span className="font-semibold">Save Order</span> before leaving this window.
                    </div>
                  )}
                  {reorderAuditRows.length > 0 && (
                    <div className="text-[10px] text-slate-600">
                      Last change: {String(reorderAuditRows[0]?.action || "manual_reorder").replace(/_/g, " ")} by{" "}
                      <span className="font-semibold">{reorderAuditRows[0]?.triggered_by_username || "system"}</span>{" "}
                      at {reorderAuditRows[0]?.created_at ? new Date(reorderAuditRows[0].created_at).toLocaleString() : "-"}
                    </div>
                  )}
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    {categoryListTab === "main_category" ? (
                      <tr className="bg-slate-50 border-b border-slate-200">
                        <th className="text-left px-3 py-2 font-semibold w-[56px]">
                          <input
                            type="checkbox"
                            checked={allRowsOnPageSelected}
                            onChange={(event) => toggleSelectPageRows(event.target.checked)}
                            disabled={!paginatedLibraryRowIds.length || bulkLibraryActionRunning}
                          />
                        </th>
                        <th className="text-left px-3 py-2 font-semibold w-[120px]">Order</th>
                        <th className="text-left px-3 py-2 font-semibold">Main Category</th>
                        <th className="text-right px-3 py-2 font-semibold">Sub Categories</th>
                        <th className="text-left px-3 py-2 font-semibold">Status</th>
                        <th className="text-right px-3 py-2 font-semibold">Actions</th>
                      </tr>
                    ) : (
                      <tr className="bg-slate-50 border-b border-slate-200">
                        <th className="text-left px-3 py-2 font-semibold w-[56px]">
                          <input
                            type="checkbox"
                            checked={allRowsOnPageSelected}
                            onChange={(event) => toggleSelectPageRows(event.target.checked)}
                            disabled={!paginatedLibraryRowIds.length || bulkLibraryActionRunning}
                          />
                        </th>
                        <th className="text-left px-3 py-2 font-semibold">Main Category</th>
                        <th className="text-left px-3 py-2 font-semibold">Sub Category</th>
                        <th className="text-left px-3 py-2 font-semibold">Status</th>
                        <th className="text-right px-3 py-2 font-semibold">Actions</th>
                      </tr>
                    )}
                  </thead>
                  <tbody>
                    {loading && (
                      <tr>
                        <td colSpan={categoryListTab === "main_category" ? 6 : 5} className="px-3 py-8 text-center text-slate-400">Loading...</td>
                      </tr>
                    )}
                    {!loading && categoryListRows.length === 0 && (
                      <tr>
                        <td colSpan={categoryListTab === "main_category" ? 6 : 5} className="px-3 py-8 text-center text-slate-400">
                          {categoryListTab === "main_category" ? "No main categories found." : "No sub categories found."}
                        </td>
                      </tr>
                    )}
                    {!loading && paginatedLibraryRows.map((row) => (
                      <tr
                        key={row.id}
                        className={`border-b border-slate-100 align-top ${draggingMainCategoryId === Number(row.id) ? "bg-sky-50/60" : ""}`}
                        draggable={categoryListTab === "main_category" && !reorderingMainCategories && !bulkLibraryActionRunning && !mainCategoryOrderLocked}
                        onDragStart={() => {
                          if (categoryListTab !== "main_category" || mainCategoryOrderLocked) return;
                          setDraggingMainCategoryId(Number(row.id));
                        }}
                        onDragOver={(event) => {
                          if (categoryListTab !== "main_category") return;
                          event.preventDefault();
                        }}
                        onDrop={(event) => {
                          if (categoryListTab !== "main_category") return;
                          event.preventDefault();
                          handleMainCategoryDrop(Number(row.id));
                        }}
                        onDragEnd={() => setDraggingMainCategoryId(null)}
                      >
                        <td className="px-3 py-2.5 text-slate-600">
                          <input
                            type="checkbox"
                            checked={selectedCategoryRowIdSet.has(Number(row.id))}
                            onChange={(event) => toggleLibraryRowSelection(Number(row.id), event.target.checked)}
                            disabled={bulkLibraryActionRunning}
                          />
                        </td>
                        {categoryListTab === "main_category" && (
                          <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className="inline-flex h-6 items-center rounded border border-slate-200 px-2 text-[11px] bg-white">
                                {Number(row?.display_order || 0)}
                              </span>
                              <span
                                className={`text-slate-400 select-none ${mainCategoryOrderLocked ? "cursor-not-allowed" : "cursor-grab"}`}
                                title={mainCategoryOrderLocked ? "Unlock order to drag" : "Drag to reorder"}
                              >
                                ⋮⋮
                              </span>
                            </div>
                          </td>
                        )}
                        <td className="px-3 py-2.5 text-slate-700 font-medium">{row.main_category || "-"}</td>
                        {categoryListTab === "main_category" ? (
                          <td className="px-3 py-2.5 text-right text-slate-600">{subCategoryCountByMain.get(String(row.main_category || "")) || 0}</td>
                        ) : (
                          <td className="px-3 py-2.5 text-slate-600">{row.sub_category || "-"}</td>
                        )}
                        <td className="px-3 py-2.5">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] border ${row.is_active ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-100 text-slate-500 border-slate-200"}`}>
                            {row.is_active ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center justify-end gap-1.5">
                            {categoryListTab === "main_category" && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => moveMainCategory(Number(row.id), "top")}
                                  disabled={reorderingMainCategories || mainCategoryOrderLocked || bulkLibraryActionRunning}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                                  title="Move to top"
                                >
                                  Top
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveMainCategory(Number(row.id), "up")}
                                  disabled={reorderingMainCategories || mainCategoryOrderLocked || bulkLibraryActionRunning}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                                  title="Move up"
                                >
                                  Up
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveMainCategory(Number(row.id), "down")}
                                  disabled={reorderingMainCategories || mainCategoryOrderLocked || bulkLibraryActionRunning}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                                  title="Move down"
                                >
                                  Down
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveMainCategory(Number(row.id), "bottom")}
                                  disabled={reorderingMainCategories || mainCategoryOrderLocked || bulkLibraryActionRunning}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                                  title="Move to bottom"
                                >
                                  Bottom
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => editLibraryRow(row)}
                              disabled={bulkLibraryActionRunning}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void toggleLibraryStatus(row)}
                              disabled={bulkLibraryActionRunning}
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] disabled:opacity-40 disabled:cursor-not-allowed ${row.is_active ? "border-amber-200 text-amber-700 hover:bg-amber-50" : "border-emerald-200 text-emerald-700 hover:bg-emerald-50"}`}
                            >
                              {row.is_active ? "Mark Inactive" : "Mark Active"}
                            </button>
                            <button
                              type="button"
                              onClick={() => void removeLibraryRow(row)}
                              disabled={bulkLibraryActionRunning}
                              className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2 py-1 text-[11px] text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Trash2 className="w-3 h-3" />
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="px-4 py-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-500">
                  Showing {libraryPageStart}-{libraryPageEnd} of {libraryTotalRows}
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-500 flex items-center gap-1">
                    Rows
                    <select
                      value={libraryPageSize}
                      onChange={(event) => setLibraryPageSize(Number(event.target.value) || 25)}
                      className="h-8 rounded-md border border-slate-200 px-2 bg-white text-xs text-slate-700"
                    >
                      <option value={10}>10</option>
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => setLibraryCurrentPage((page) => Math.max(1, page - 1))}
                    disabled={normalizedLibraryPage <= 1}
                    className="h-8 px-2.5 rounded-md border border-slate-200 text-xs text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50"
                  >
                    Prev
                  </button>
                  <span className="text-xs text-slate-600">
                    Page {normalizedLibraryPage} / {libraryTotalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLibraryCurrentPage((page) => Math.min(libraryTotalPages, page + 1))}
                    disabled={normalizedLibraryPage >= libraryTotalPages}
                    className="h-8 px-2.5 rounded-md border border-slate-200 text-xs text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50"
                  >
                    Next
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <th className="text-left px-3 py-2 font-semibold">Identifier</th>
                      <th className="text-left px-3 py-2 font-semibold">Main Category</th>
                      <th className="text-left px-3 py-2 font-semibold">Sub Category</th>
                      <th className="text-left px-3 py-2 font-semibold">Sub Sub Category</th>
                      <th className="text-left px-3 py-2 font-semibold">Type</th>
                      <th className="text-left px-3 py-2 font-semibold">Expression</th>
                      <th className="text-right px-3 py-2 font-semibold">Order</th>
                      <th className="text-right px-3 py-2 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading && (
                      <tr>
                        <td colSpan={8} className="px-3 py-8 text-center text-slate-400">Loading...</td>
                      </tr>
                    )}
                    {!loading && filteredRows.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-3 py-8 text-center text-slate-400">No MIS structure rows found.</td>
                      </tr>
                    )}
                    {!loading && paginatedIdentifierRows.map((row) => (
                      <tr key={row.id} className="border-b border-slate-100 align-top">
                        <td className="px-3 py-2.5 text-slate-700 font-medium">{row.identifier}</td>
                        <td className="px-3 py-2.5 text-slate-700">{row.main_category || "-"}</td>
                        <td className="px-3 py-2.5 text-slate-600">{row.sub_category || "-"}</td>
                        <td className="px-3 py-2.5 text-slate-600">{row.sub_sub_category || "-"}</td>
                        <td className="px-3 py-2.5">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] border ${
                            row.is_calculated
                              ? "bg-violet-50 text-violet-700 border-violet-200"
                              : "bg-slate-100 text-slate-700 border-slate-200"
                          }`}>
                            {row.is_calculated ? "Calculated" : "Base"}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 min-w-[320px]">
                          {row.is_calculated ? (row.expression || "-") : <span className="text-slate-400">Not required</span>}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 text-right">{row.display_order ?? 0}</td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => editRow(row)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void removeRow(row)}
                              className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2 py-1 text-[11px] text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="w-3 h-3" />
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="px-4 py-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-500">
                  Showing {identifierPageStart}-{identifierPageEnd} of {identifierTotalRows}
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-500 flex items-center gap-1">
                    Rows
                    <select
                      value={identifierPageSize}
                      onChange={(event) => setIdentifierPageSize(Number(event.target.value) || 25)}
                      className="h-8 rounded-md border border-slate-200 px-2 bg-white text-xs text-slate-700"
                    >
                      <option value={10}>10</option>
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => setIdentifierCurrentPage((page) => Math.max(1, page - 1))}
                    disabled={normalizedIdentifierPage <= 1}
                    className="h-8 px-2.5 rounded-md border border-slate-200 text-xs text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50"
                  >
                    Prev
                  </button>
                  <span className="text-xs text-slate-600">
                    Page {normalizedIdentifierPage} / {identifierTotalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setIdentifierCurrentPage((page) => Math.min(identifierTotalPages, page + 1))}
                    disabled={normalizedIdentifierPage >= identifierTotalPages}
                    className="h-8 px-2.5 rounded-md border border-slate-200 text-xs text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50"
                  >
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {isModalOpen && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[2200] isolate flex items-center justify-center p-4">
          <button type="button" className="absolute inset-0 bg-slate-900/45" onClick={closeModal} aria-label="Close" />
          <div className="relative w-[min(96vw,1200px)] max-h-[90dvh] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-800">{editingId ? "Edit Structure Row" : "Add Structure Row"}</h2>
              <button
                type="button"
                onClick={closeModal}
                className="w-8 h-8 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3 overflow-y-auto">
              <label className="text-xs space-y-1">
                <span className="text-slate-600">Sub Category *</span>
                <select
                  value={selectedSubCategoryKey}
                  onChange={(event) => {
                    const selected = subCategoryOptions.find((option) => option.key === event.target.value) || null;
                    if (!selected) {
                      setForm((prev) => ({
                        ...prev,
                        mainCategory: "",
                        subCategory: "",
                        subSubCategory: "",
                      }));
                      return;
                    }
                    const suggestedSubSub = getSubSubOptions(selected.mainCategory, selected.subCategory);
                    setForm((prev) => {
                      const keepSubSub = suggestedSubSub.some((item) => isSameText(item, prev.subSubCategory));
                      return {
                        ...prev,
                        mainCategory: selected.mainCategory,
                        subCategory: selected.subCategory,
                        subSubCategory: keepSubSub ? prev.subSubCategory : (suggestedSubSub[0] || ""),
                      };
                    });
                  }}
                  className="w-full h-9 rounded-lg border border-slate-200 px-3 bg-white"
                >
                  <option value="">Select sub category</option>
                  {subCategoryOptions.map((option) => (
                    <option key={option.key} value={option.key}>{option.label}</option>
                  ))}
                </select>
              </label>

              <label className="text-xs space-y-1">
                <span className="text-slate-600">Main Category (Auto)</span>
                <input
                  value={form.mainCategory}
                  readOnly
                  className="w-full h-9 rounded-lg border border-slate-200 px-3 bg-slate-50 text-slate-600"
                  placeholder="Auto-filled from sub category"
                />
              </label>

              <label className="text-xs space-y-1">
                <span className="text-slate-600">Sub Sub Category (optional)</span>
                <input
                  value={form.subSubCategory}
                  onChange={(event) => setForm((prev) => ({ ...prev, subSubCategory: event.target.value }))}
                  className="w-full h-9 rounded-lg border border-slate-200 px-3 bg-white"
                  list="retail-mis-sub-sub-options"
                  placeholder="Type or pick sub sub category"
                  disabled={!form.mainCategory || !form.subCategory}
                />
                <datalist id="retail-mis-sub-sub-options">
                  {subSubCategorySuggestions.map((option) => (
                    <option key={option} value={option} />
                  ))}
                </datalist>
              </label>

              <label className="text-xs space-y-1">
                <span className="text-slate-600">Identifier (optional, auto if blank)</span>
                <input
                  value={form.identifier}
                  onChange={(event) => setForm((prev) => ({ ...prev, identifier: event.target.value }))}
                  className="w-full h-9 rounded-lg border border-slate-200 px-3"
                  placeholder="revenue_sale_of_goods_retail_sales"
                />
              </label>

              <label className="text-xs space-y-1">
                <span className="text-slate-600">Display Order</span>
                <input
                  type="number"
                  value={form.displayOrder}
                  onChange={(event) => setForm((prev) => ({ ...prev, displayOrder: event.target.value }))}
                  className="w-full h-9 rounded-lg border border-slate-200 px-3"
                  placeholder="10"
                />
              </label>

              <label className="text-xs space-y-1 flex items-center gap-2 pt-6">
                <input
                  type="checkbox"
                  checked={form.isCalculated}
                  onChange={(event) => setForm((prev) => ({ ...prev, isCalculated: event.target.checked }))}
                />
                <span className="text-slate-600 inline-flex items-center gap-1">
                  <Calculator className="w-3.5 h-3.5" />
                  Calculated Row
                </span>
              </label>

              <label className="text-xs space-y-1 md:col-span-2">
                <span className="text-slate-600">Calculation Expression {form.isCalculated ? "*" : ""}</span>
                <textarea
                  value={form.expression}
                  onChange={(event) => setForm((prev) => ({ ...prev, expression: event.target.value }))}
                  className="w-full min-h-[84px] rounded-lg border border-slate-200 px-3 py-2"
                  placeholder="identifier_1 + identifier_2 - identifier_3"
                  disabled={!form.isCalculated}
                />
                {form.isCalculated && (
                  <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] text-slate-500 mr-1">Quick operators:</span>
                      {["+", "-", "*", "/", "(", ")"].map((token) => (
                        <button
                          key={token}
                          type="button"
                          onClick={() => insertExpressionToken(token)}
                          className="h-7 px-2 rounded-md border border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-100"
                        >
                          {token}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setForm((prev) => ({ ...prev, expression: "" }))}
                        className="h-7 px-2 rounded-md border border-rose-200 bg-rose-50 text-[11px] text-rose-700 hover:bg-rose-100"
                      >
                        Clear
                      </button>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500 mb-1">Insert identifier:</p>
                      <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
                        {expressionIdentifierTokens
                          .filter((token) => (editingId ? token.toLowerCase() !== String(form.identifier || "").toLowerCase() : true))
                          .map((token) => (
                            <button
                              key={token}
                              type="button"
                              onClick={() => insertExpressionToken(token)}
                              className="px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-100"
                            >
                              {token}
                            </button>
                          ))}
                      </div>
                    </div>
                  </div>
                )}
              </label>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeModal}
                className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void submit()}
                className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700"
              >
                {editingId ? <Save className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                {editingId ? "Update" : "Add"}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {isLibraryModalOpen && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[2200] isolate flex items-center justify-center p-4">
          <button type="button" className="absolute inset-0 bg-slate-900/45" onClick={closeLibraryModal} aria-label="Close" />
          <div className="relative w-[min(96vw,920px)] max-h-[90dvh] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-800">
                {libraryEditingId
                  ? (libraryModalMode === "main_category" ? "Edit Main Category" : "Edit Sub Category")
                  : (libraryModalMode === "main_category" ? "Add Main Category" : "Add Sub Category")}
              </h2>
              <button
                type="button"
                onClick={closeLibraryModal}
                className="w-8 h-8 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3 overflow-y-auto">
              <label className="text-xs space-y-1">
                <span className="text-slate-600">Main Category *</span>
                {libraryModalMode === "main_category" ? (
                  <input
                    value={libraryForm.mainCategory}
                    onChange={(event) => setLibraryForm((prev) => ({ ...prev, mainCategory: event.target.value }))}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3"
                    placeholder="Revenue"
                  />
                ) : (
                  <select
                    value={libraryForm.mainCategory}
                    onChange={(event) => setLibraryForm((prev) => ({ ...prev, mainCategory: event.target.value }))}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3 bg-white"
                  >
                    <option value="">Select main category</option>
                    {mainCategorySuggestions.map((option) => (
                      <option key={option} value={option}>{option}</option>
                    ))}
                  </select>
                )}
              </label>

              {libraryModalMode === "sub_category" && (
                <label className="text-xs space-y-1">
                  <span className="text-slate-600">Sub Category *</span>
                  <input
                    value={libraryForm.subCategory}
                    onChange={(event) => setLibraryForm((prev) => ({ ...prev, subCategory: event.target.value }))}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3"
                    placeholder="Sale of Goods"
                  />
                </label>
              )}

              <label className="text-xs space-y-1 flex items-center gap-2 md:col-span-2">
                <input
                  type="checkbox"
                  checked={libraryForm.isActive}
                  onChange={(event) => setLibraryForm((prev) => ({ ...prev, isActive: event.target.checked }))}
                />
                <span className="text-slate-600">Active</span>
              </label>

              <div className="md:col-span-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                {libraryModalMode === "main_category"
                  ? "Add main categories here. They will be available while creating sub categories."
                  : "Select a main category and add sub category. Added Identifiers will use sub category selection and auto-fill main category."}
              </div>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeLibraryModal}
                className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void submitLibrary()}
                className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700"
              >
                {libraryEditingId ? <Save className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                {libraryEditingId ? "Update" : "Add"}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
