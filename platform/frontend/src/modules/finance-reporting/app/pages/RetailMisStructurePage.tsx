// @ts-nocheck
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Calculator, FolderTree, Pencil, Plus, Save, Trash2, X } from "lucide-react";

import { useCompany } from "../contexts/CompanyContext";
import {
  createRetailMisStructure,
  deleteRetailMisStructure,
  getRetailMisStructure,
  updateRetailMisStructure,
} from "../lib/retailMisApi";

type StructureForm = {
  mainCategory: string;
  subCategory: string;
  subSubCategory: string;
  identifier: string;
  isCalculated: boolean;
  expression: string;
  displayOrder: string;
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

const STATEMENT_OPTIONS = [
  { key: "profit_loss", label: "Profit & Loss" },
  { key: "balance_sheet", label: "Balance Sheet" },
] as const;

export default function RetailMisStructurePage() {
  const { selectedCompanyId, selectedCompany } = useCompany();

  const [statementType, setStatementType] = useState<"profit_loss" | "balance_sheet">("profit_loss");
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<StructureForm>(INITIAL_FORM);
  const isAnyModalOpen = isModalOpen;

  const [search, setSearch] = useState("");

  const loadRows = useCallback(async () => {
    if (!selectedCompanyId) {
      setRows([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await getRetailMisStructure(selectedCompanyId, statementType);
      setRows(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to load MIS structure."));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [selectedCompanyId, statementType]);

  useEffect(() => {
    setIsModalOpen(false);
    setEditingId(null);
    setForm(INITIAL_FORM);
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

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) =>
      [
        row.identifier,
        row.main_category,
        row.sub_category,
        row.sub_sub_category,
        row.expression,
      ].some((field) => String(field || "").toLowerCase().includes(q))
    );
  }, [rows, search]);

  function openAddModal() {
    setEditingId(null);
    setForm(INITIAL_FORM);
    setError("");
    setIsModalOpen(true);
  }

  function closeModal() {
    setIsModalOpen(false);
    setEditingId(null);
    setForm(INITIAL_FORM);
  }

  function editRow(row: any) {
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
    const ok = window.confirm(`Delete identifier \"${row.identifier}\"?`);
    if (!ok) return;
    try {
      await deleteRetailMisStructure(Number(row.id));
      setMessage("Structure row deleted.");
      await loadRows();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to delete structure row."));
    }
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
      setError(String(err?.response?.data?.detail || err?.message || "Failed to save structure row."));
    }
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
              Define Main/Sub/Sub-Sub categories for P&amp;L and Balance Sheet. System creates identifier per row.
            </p>
            <p className="text-[11px] text-slate-400 mt-1">Company: {selectedCompany?.display_name || selectedCompanyId}</p>
          </div>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Structure Row
          </button>
        </div>

        {message && <div className="text-xs px-2.5 py-2 rounded-lg bg-slate-50 text-slate-600 border border-slate-200">{message}</div>}
        {error && <div className="text-xs px-2.5 py-2 rounded-lg bg-rose-50 text-rose-700 border border-rose-200">{error}</div>}

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
          <p className="font-semibold mb-1">Calculation Example</p>
          <p>- Main: Revenue, Sub: Sale of Goods, Sub-sub: Retail Sales</p>
          <p>- Main: Other Income, Sub: Operational Income, Sub-sub: Interest Income</p>
          <p>- Calculated row: Total Income, Expression: `revenue_sale_of_goods_retail_sales + other_income_operational_income_interest_income`</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200">
          <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {STATEMENT_OPTIONS.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setStatementType(option.key)}
                  className={`h-8 px-3 rounded-lg text-xs border ${statementType === option.key ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"}`}
                >
                  {option.label}
                </button>
              ))}
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search identifier/category"
                className="h-8 w-64 max-w-full rounded-lg border border-slate-200 px-3 text-xs"
              />
            </div>
            <p className="text-[11px] text-slate-500">Rows: {filteredRows.length}</p>
          </div>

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
                {!loading && filteredRows.map((row) => (
                  <tr key={row.id} className="border-b border-slate-100 align-top">
                    <td className="px-3 py-2.5 text-slate-700 font-medium">{row.identifier}</td>
                    <td className="px-3 py-2.5 text-slate-700">{row.main_category || "-"}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.sub_category || "-"}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.sub_sub_category || "-"}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.is_calculated ? "Calculated" : "Base"}</td>
                    <td className="px-3 py-2.5 text-slate-600 min-w-[320px]">{row.expression || "-"}</td>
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
                <span className="text-slate-600">Main Category *</span>
                <input
                  value={form.mainCategory}
                  onChange={(event) => setForm((prev) => ({ ...prev, mainCategory: event.target.value }))}
                  className="w-full h-9 rounded-lg border border-slate-200 px-3"
                  placeholder="Revenue"
                />
              </label>

              <label className="text-xs space-y-1">
                <span className="text-slate-600">Sub Category</span>
                <input
                  value={form.subCategory}
                  onChange={(event) => setForm((prev) => ({ ...prev, subCategory: event.target.value }))}
                  className="w-full h-9 rounded-lg border border-slate-200 px-3"
                  placeholder="Sale of Goods"
                />
              </label>

              <label className="text-xs space-y-1">
                <span className="text-slate-600">Sub Sub Category</span>
                <input
                  value={form.subSubCategory}
                  onChange={(event) => setForm((prev) => ({ ...prev, subSubCategory: event.target.value }))}
                  className="w-full h-9 rounded-lg border border-slate-200 px-3"
                  placeholder="Retail Sales"
                />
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
                <span className="text-slate-600">Expression {form.isCalculated ? "*" : ""}</span>
                <textarea
                  value={form.expression}
                  onChange={(event) => setForm((prev) => ({ ...prev, expression: event.target.value }))}
                  className="w-full min-h-[84px] rounded-lg border border-slate-200 px-3 py-2"
                  placeholder="identifier_1 + identifier_2 - identifier_3"
                  disabled={!form.isCalculated}
                />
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
    </>
  );
}
