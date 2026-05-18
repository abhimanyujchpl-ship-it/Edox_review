// @ts-nocheck
import { useCallback, useEffect, useMemo, useState } from "react";
import { FolderTree } from "lucide-react";

import { useCompany } from "../contexts/CompanyContext";
import {
  createMetalcoCategory,
  createMetalcoStructure,
  deleteMetalcoCategory,
  deleteMetalcoStructure,
  getMetalcoCategories,
  getMetalcoStructure,
  updateMetalcoCategory,
  updateMetalcoStructure,
} from "../lib/metalcoMisApi";

type SectionTab = "categories" | "structure";
type StatementType = "profit_loss" | "balance_sheet";

function statementLabel(value: StatementType) {
  return value === "profit_loss" ? "P&L" : "Balance Sheet";
}

export default function MetalcoMisStructurePage() {
  const { selectedCompanyId, selectedCompany } = useCompany();
  const [activeTab, setActiveTab] = useState<SectionTab>("categories");
  const [statementType, setStatementType] = useState<StatementType>("profit_loss");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [categories, setCategories] = useState<any[]>([]);
  const [structureRows, setStructureRows] = useState<any[]>([]);

  const [categoryEditingId, setCategoryEditingId] = useState<number | null>(null);
  const [categoryForm, setCategoryForm] = useState({
    main_category: "",
    sub_category: "",
    is_active: true,
  });

  const [structureEditingId, setStructureEditingId] = useState<number | null>(null);
  const [structureForm, setStructureForm] = useState({
    categoryKey: "",
    identifier: "",
    display_order: "0",
  });

  const loadData = useCallback(async () => {
    if (!selectedCompanyId) {
      setCategories([]);
      setStructureRows([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [categoryData, structureData] = await Promise.all([
        getMetalcoCategories(selectedCompanyId, { statementType, includeInactive: true }),
        getMetalcoStructure(selectedCompanyId, { statementType, includeInactive: true }),
      ]);
      setCategories(Array.isArray(categoryData) ? categoryData : []);
      setStructureRows(Array.isArray(structureData) ? structureData : []);
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to load Metalco MIS structure."));
      setCategories([]);
      setStructureRows([]);
    } finally {
      setLoading(false);
    }
  }, [selectedCompanyId, statementType]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter((row) =>
      [row.main_category, row.sub_category].some((value) => String(value || "").toLowerCase().includes(q))
    );
  }, [categories, search]);

  const filteredStructureRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return structureRows;
    return structureRows.filter((row) =>
      [row.main_category, row.sub_category, row.identifier].some((value) => String(value || "").toLowerCase().includes(q))
    );
  }, [structureRows, search]);

  const activeCategoryOptions = useMemo(() => {
    return categories
      .filter((row) => row.is_active)
      .map((row) => ({
        key: `${row.main_category}|||${row.sub_category}`,
        label: `${row.main_category} > ${row.sub_category}`,
        main_category: row.main_category,
        sub_category: row.sub_category,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
  }, [categories]);

  async function saveCategory() {
    if (!selectedCompanyId) return;
    const payload = {
      statement_type: statementType,
      main_category: categoryForm.main_category.trim(),
      sub_category: categoryForm.sub_category.trim(),
      is_active: Boolean(categoryForm.is_active),
    };
    if (!payload.main_category || !payload.sub_category) {
      setError("Main category and sub category are required.");
      return;
    }

    setError("");
    setMessage("");
    try {
      if (categoryEditingId) {
        await updateMetalcoCategory(categoryEditingId, payload);
        setMessage("Category updated.");
      } else {
        await createMetalcoCategory(selectedCompanyId, payload);
        setMessage("Category added.");
      }
      setCategoryEditingId(null);
      setCategoryForm({ main_category: "", sub_category: "", is_active: true });
      await loadData();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to save category."));
    }
  }

  function editCategory(row: any) {
    setCategoryEditingId(Number(row.id));
    setCategoryForm({
      main_category: row.main_category || "",
      sub_category: row.sub_category || "",
      is_active: Boolean(row.is_active),
    });
    setActiveTab("categories");
  }

  async function removeCategory(row: any) {
    setError("");
    setMessage("");
    try {
      await deleteMetalcoCategory(Number(row.id));
      setMessage("Category marked inactive.");
      if (categoryEditingId === Number(row.id)) {
        setCategoryEditingId(null);
        setCategoryForm({ main_category: "", sub_category: "", is_active: true });
      }
      await loadData();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to delete category."));
    }
  }

  async function saveStructure() {
    if (!selectedCompanyId) return;
    const [main_category = "", sub_category = ""] = String(structureForm.categoryKey || "").split("|||");
    if (!main_category || !sub_category) {
      setError("Select a category.");
      return;
    }
    const payload = {
      statement_type: statementType,
      main_category,
      sub_category,
      identifier: structureForm.identifier.trim() || null,
      display_order: Number(structureForm.display_order || 0),
    };
    setError("");
    setMessage("");
    try {
      if (structureEditingId) {
        await updateMetalcoStructure(structureEditingId, payload);
        setMessage("Structure row updated.");
      } else {
        await createMetalcoStructure(selectedCompanyId, payload);
        setMessage("Structure row added.");
      }
      setStructureEditingId(null);
      setStructureForm({ categoryKey: "", identifier: "", display_order: "0" });
      await loadData();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to save structure row."));
    }
  }

  function editStructure(row: any) {
    setStructureEditingId(Number(row.id));
    setStructureForm({
      categoryKey: `${row.main_category}|||${row.sub_category}`,
      identifier: row.identifier || "",
      display_order: String(row.display_order ?? 0),
    });
    setActiveTab("structure");
  }

  async function removeStructure(row: any) {
    setError("");
    setMessage("");
    try {
      await deleteMetalcoStructure(Number(row.id));
      setMessage("Structure row deleted.");
      if (structureEditingId === Number(row.id)) {
        setStructureEditingId(null);
        setStructureForm({ categoryKey: "", identifier: "", display_order: "0" });
      }
      await loadData();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to delete structure row."));
    }
  }

  if (!selectedCompanyId) {
    return (
      <div className="h-full min-h-[420px] bg-white rounded-xl border border-slate-200 flex items-center justify-center p-6">
        <div className="text-center max-w-xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 text-white flex items-center justify-center mb-4">
            <FolderTree className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Metalco MIS Structure</h1>
          <p className="text-sm text-slate-500 mt-2">Select a company to define categories and reporting structure.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-[1300px] mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Metalco MIS - MIS Structure</h1>
          <p className="text-xs text-slate-500 mt-1">
            Define category hierarchy (Main/Sub) and reporting identifiers for P&amp;L and Balance Sheet.
          </p>
          <p className="text-[11px] text-slate-400 mt-1">Company: {selectedCompany?.display_name || selectedCompanyId}</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={statementType}
            onChange={(e) => setStatementType(e.target.value as StatementType)}
            className="h-8 rounded-lg border border-slate-200 px-3 text-xs"
          >
            <option value="profit_loss">P&amp;L</option>
            <option value="balance_sheet">Balance Sheet</option>
          </select>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search..."
            className="h-8 w-64 max-w-full rounded-lg border border-slate-200 px-3 text-xs"
          />
        </div>
      </div>

      {message && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{message}</div>}
      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}

      <div className="bg-white rounded-xl border border-slate-200 p-1.5 inline-flex items-center gap-1">
        <button
          type="button"
          onClick={() => setActiveTab("categories")}
          className={`h-8 px-3 rounded-lg text-xs border ${activeTab === "categories" ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-transparent hover:bg-slate-50"}`}
        >
          Categories
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("structure")}
          className={`h-8 px-3 rounded-lg text-xs border ${activeTab === "structure" ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-transparent hover:bg-slate-50"}`}
        >
          Structure
        </button>
      </div>

      {activeTab === "categories" && (
        <>
          <div className="bg-white rounded-xl border border-slate-200 p-3 grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Main Category</label>
              <input
                value={categoryForm.main_category}
                onChange={(e) => setCategoryForm((prev) => ({ ...prev, main_category: e.target.value }))}
                className="h-9 w-full rounded-lg border border-slate-200 px-3 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Sub Category</label>
              <input
                value={categoryForm.sub_category}
                onChange={(e) => setCategoryForm((prev) => ({ ...prev, sub_category: e.target.value }))}
                className="h-9 w-full rounded-lg border border-slate-200 px-3 text-xs"
              />
            </div>
            <div className="flex items-end">
              <label className="inline-flex items-center gap-2 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={categoryForm.is_active}
                  onChange={(e) => setCategoryForm((prev) => ({ ...prev, is_active: e.target.checked }))}
                />
                Active
              </label>
            </div>
            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={() => void saveCategory()}
                className="h-9 px-3 rounded-lg bg-teal-600 text-white text-xs hover:bg-teal-700"
              >
                {categoryEditingId ? "Update" : "Add"} Category
              </button>
              {categoryEditingId && (
                <button
                  type="button"
                  onClick={() => {
                    setCategoryEditingId(null);
                    setCategoryForm({ main_category: "", sub_category: "", is_active: true });
                  }}
                  className="h-9 px-3 rounded-lg border border-slate-200 text-slate-700 text-xs"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="text-left px-3 py-2 font-semibold">Statement</th>
                  <th className="text-left px-3 py-2 font-semibold">Main Category</th>
                  <th className="text-left px-3 py-2 font-semibold">Sub Category</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                  <th className="text-right px-3 py-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr>
                    <td colSpan={5} className="px-3 py-8 text-center text-slate-400">Loading...</td>
                  </tr>
                )}
                {!loading && filteredCategories.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-8 text-center text-slate-400">No category rows found.</td>
                  </tr>
                )}
                {!loading && filteredCategories.map((row) => (
                  <tr key={row.id} className="border-b border-slate-100">
                    <td className="px-3 py-2.5 text-slate-600">{statementLabel(row.statement_type)}</td>
                    <td className="px-3 py-2.5 text-slate-700">{row.main_category}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.sub_category}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.is_active ? "Active" : "Inactive"}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <button type="button" onClick={() => editCategory(row)} className="px-2 py-1 rounded border border-slate-200 text-[11px] text-slate-700">Edit</button>
                        <button type="button" onClick={() => void removeCategory(row)} className="px-2 py-1 rounded border border-rose-200 text-[11px] text-rose-600">Delete</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {activeTab === "structure" && (
        <>
          <div className="bg-white rounded-xl border border-slate-200 p-3 grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Category</label>
              <select
                value={structureForm.categoryKey}
                onChange={(e) => setStructureForm((prev) => ({ ...prev, categoryKey: e.target.value }))}
                className="h-9 w-full rounded-lg border border-slate-200 px-3 text-xs"
              >
                <option value="">Select category</option>
                {activeCategoryOptions.map((row) => (
                  <option key={row.key} value={row.key}>{row.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Identifier (optional)</label>
              <input
                value={structureForm.identifier}
                onChange={(e) => setStructureForm((prev) => ({ ...prev, identifier: e.target.value }))}
                className="h-9 w-full rounded-lg border border-slate-200 px-3 text-xs"
                placeholder="auto if blank"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Display Order</label>
              <input
                type="number"
                value={structureForm.display_order}
                onChange={(e) => setStructureForm((prev) => ({ ...prev, display_order: e.target.value }))}
                className="h-9 w-full rounded-lg border border-slate-200 px-3 text-xs"
              />
            </div>
            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={() => void saveStructure()}
                className="h-9 px-3 rounded-lg bg-teal-600 text-white text-xs hover:bg-teal-700"
              >
                {structureEditingId ? "Update" : "Add"} Structure
              </button>
              {structureEditingId && (
                <button
                  type="button"
                  onClick={() => {
                    setStructureEditingId(null);
                    setStructureForm({ categoryKey: "", identifier: "", display_order: "0" });
                  }}
                  className="h-9 px-3 rounded-lg border border-slate-200 text-slate-700 text-xs"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="text-left px-3 py-2 font-semibold">Statement</th>
                  <th className="text-left px-3 py-2 font-semibold">Main Category</th>
                  <th className="text-left px-3 py-2 font-semibold">Sub Category</th>
                  <th className="text-left px-3 py-2 font-semibold">Identifier</th>
                  <th className="text-right px-3 py-2 font-semibold">Order</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                  <th className="text-right px-3 py-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-slate-400">Loading...</td>
                  </tr>
                )}
                {!loading && filteredStructureRows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-slate-400">No structure rows found.</td>
                  </tr>
                )}
                {!loading && filteredStructureRows.map((row) => (
                  <tr key={row.id} className="border-b border-slate-100">
                    <td className="px-3 py-2.5 text-slate-600">{statementLabel(row.statement_type)}</td>
                    <td className="px-3 py-2.5 text-slate-700">{row.main_category}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.sub_category}</td>
                    <td className="px-3 py-2.5 text-slate-700">{row.identifier}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{row.display_order ?? 0}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.is_active ? "Active" : "Inactive"}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <button type="button" onClick={() => editStructure(row)} className="px-2 py-1 rounded border border-slate-200 text-[11px] text-slate-700">Edit</button>
                        <button type="button" onClick={() => void removeStructure(row)} className="px-2 py-1 rounded border border-rose-200 text-[11px] text-rose-600">Delete</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
