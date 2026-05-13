// @ts-nocheck
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Building2, ChevronDown, Download, Pencil, Plus, Save, Trash2, Upload, X } from "lucide-react";
import * as XLSX from "xlsx";

import { useCompany } from "../contexts/CompanyContext";
import {
  RETAIL_MIS_STATUS_OPTIONS,
  RETAIL_MIS_TYPES,
  getCategoryOptions,
  getDefaultCategory,
  isStoreStatusApplicable,
} from "../lib/retailMisStore";
import {
  bulkUpsertRetailMisMasters,
  createRetailMisMaster,
  deleteRetailMisMaster,
  getRetailMisMasters,
  updateRetailMisMaster,
} from "../lib/retailMisApi";

type MasterForm = {
  storeCode: string;
  storeName: string;
  sqf: string;
  investment: string;
  type: string;
  category: string;
  address: string;
  state: string;
  city: string;
  openDate: string;
  storeStatus: string;
};

const INITIAL_FORM: MasterForm = {
  storeCode: "",
  storeName: "",
  sqf: "",
  investment: "",
  type: "Retail",
  category: "Highstreet",
  address: "",
  state: "",
  city: "",
  openDate: "",
  storeStatus: "Operational",
};

function formatAmount(value?: number | null) {
  if (value == null) return "-";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(value);
}

function parseExcelDate(value: any): string | null {
  if (!value && value !== 0) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const utcDays = Math.floor(value - 25569);
    const utcValue = utcDays * 86400;
    const dt = new Date(utcValue * 1000);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  }
  const text = String(value || "").trim();
  if (!text) return null;
  const dt = new Date(text);
  if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  return null;
}

export default function RetailMisMastersPage() {
  const { selectedCompanyId, selectedCompany } = useCompany();
  const [rows, setRows] = useState<any[]>([]);
  const [form, setForm] = useState<MasterForm>(INITIAL_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [isImportMenuOpen, setIsImportMenuOpen] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const importMenuRef = useRef<HTMLDivElement | null>(null);
  const isAnyModalOpen = isFormModalOpen;

  async function loadRows() {
    if (!selectedCompanyId) {
      setRows([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await getRetailMisMasters(selectedCompanyId);
      setRows(data);
    } catch (err: any) {
      setRows([]);
      setError(String(err?.response?.data?.detail || err?.message || "Failed to load masters."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setEditingId(null);
    setForm(INITIAL_FORM);
    setIsFormModalOpen(false);
    void loadRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCompanyId]);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (importMenuRef.current && !importMenuRef.current.contains(event.target as Node)) {
        setIsImportMenuOpen(false);
      }
    }
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, []);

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
        row.store_code,
        row.store_name,
        row.type,
        row.category,
        row.city,
        row.state,
        row.address,
      ].some((field) => String(field || "").toLowerCase().includes(q))
    );
  }, [rows, search]);

  const categoryOptions = useMemo(() => getCategoryOptions(form.type), [form.type]);
  const categoryLocked = categoryOptions.length === 1;
  const statusEnabled = isStoreStatusApplicable(form.type);

  const typeCounts = useMemo(() => {
    const out: Record<string, number> = {};
    RETAIL_MIS_TYPES.forEach((type) => {
      out[type] = rows.filter((row) => row.type === type).length;
    });
    return out;
  }, [rows]);

  function setType(nextType: string) {
    const nextCategoryOptions = getCategoryOptions(nextType);
    const keepCategory = nextCategoryOptions.includes(form.category);
    setForm((prev) => ({
      ...prev,
      type: nextType,
      category: keepCategory ? prev.category : nextCategoryOptions[0],
      storeStatus: isStoreStatusApplicable(nextType) ? prev.storeStatus || "Operational" : "",
    }));
  }

  function resetForm() {
    setEditingId(null);
    setForm(INITIAL_FORM);
  }

  function openAddModal() {
    resetForm();
    setError("");
    setIsFormModalOpen(true);
  }

  function closeFormModal() {
    setIsFormModalOpen(false);
    resetForm();
  }

  async function submit() {
    if (!selectedCompanyId) return;
    const storeCode = form.storeCode.trim();
    const storeName = form.storeName.trim();
    if (!storeCode || !storeName) {
      setError("Store code and store name are required.");
      return;
    }

    const payload = {
      store_code: storeCode,
      store_name: storeName,
      sqf: form.sqf ? Number(form.sqf) : null,
      investment: form.investment ? Number(form.investment) : null,
      type: form.type,
      category: form.category || getDefaultCategory(form.type),
      address: form.address.trim() || null,
      state: form.state.trim() || null,
      city: form.city.trim() || null,
      open_date: form.openDate || null,
      store_status: statusEnabled ? (form.storeStatus || "Operational") : null,
    };

    try {
      setError("");
      if (editingId) {
        await updateRetailMisMaster(editingId, payload);
        setMessage("Master updated.");
      } else {
        await createRetailMisMaster(selectedCompanyId, payload);
        setMessage("Master added.");
      }
      closeFormModal();
      await loadRows();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to save master."));
    }
  }

  function editRow(row: any) {
    setEditingId(Number(row.id));
    setForm({
      storeCode: row.store_code || "",
      storeName: row.store_name || "",
      sqf: row.sqf == null ? "" : String(row.sqf),
      investment: row.investment == null ? "" : String(row.investment),
      type: row.type || "Retail",
      category: row.category || getDefaultCategory(row.type || "Retail"),
      address: row.address || "",
      state: row.state || "",
      city: row.city || "",
      openDate: row.open_date || "",
      storeStatus: row.store_status || "Operational",
    });
    setError("");
    setIsFormModalOpen(true);
  }

  async function removeRow(row: any) {
    const ok = window.confirm(`Delete master "${row.store_name}"?`);
    if (!ok) return;
    try {
      await deleteRetailMisMaster(Number(row.id));
      setMessage("Master row deleted.");
      await loadRows();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to delete master."));
    }
  }

  function downloadTemplate() {
    const headers = [
      "Store code",
      "Store name",
      "SQF",
      "Investment",
      "Type",
      "Category",
      "Address",
      "State",
      "City",
      "Store open date",
      "Store status",
    ];
    const sampleRows = [
      {
        "Store code": "ST001",
        "Store name": "Retail Sample Store",
        SQF: 1200,
        Investment: 1500000,
        Type: "Retail",
        Category: "Highstreet",
        Address: "Sample address",
        State: "Maharashtra",
        City: "Mumbai",
        "Store open date": "2026-04-01",
        "Store status": "Operational",
      },
      {
        "Store code": "MKT001",
        "Store name": "Marketplace Sample",
        SQF: "",
        Investment: "",
        Type: "Marketplace",
        Category: "Online",
        Address: "",
        State: "",
        City: "",
        "Store open date": "",
        "Store status": "",
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleRows, { header: headers });
    ws["!cols"] = headers.map((header) => ({ wch: Math.max(header.length + 2, 18) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Retail MIS Masters");
    XLSX.writeFile(wb, "retail_mis_masters_template.xlsx");
    setIsImportMenuOpen(false);
  }

  function triggerUploadTemplate() {
    setIsImportMenuOpen(false);
    importInputRef.current?.click();
  }

  async function importFromExcel(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !selectedCompanyId) return;
    const name = file.name.toLowerCase();
    if (!name.endsWith(".xlsx") && !name.endsWith(".xls")) {
      setError("Please upload an Excel file (.xlsx or .xls).");
      return;
    }

    setIsImporting(true);
    setError("");
    setMessage("");
    try {
      const arrayBuffer = await file.arrayBuffer();
      const wb = XLSX.read(arrayBuffer, { type: "array" });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) throw new Error("Workbook has no sheets.");
      const ws = wb.Sheets[firstSheet];
      const rawRows = XLSX.utils.sheet_to_json(ws, { defval: "", raw: false }) as Record<string, any>[];
      if (!rawRows.length) throw new Error("No rows found in the uploaded file.");

      const parsedRows = rawRows
        .map((raw) => {
          const normalized: Record<string, any> = {};
          Object.entries(raw).forEach(([key, value]) => {
            normalized[String(key).toLowerCase().replace(/[^a-z0-9]/g, "")] = value;
          });
          const type = String(normalized.type || "").trim() || "Retail";
          const categoryInput = String(normalized.category || "").trim();
          const statusInput = String(normalized.storestatus || "").trim();

          const sqfRaw = Number(normalized.sqf);
          const invRaw = Number(normalized.investment);
          const sqf = Number.isFinite(sqfRaw) ? sqfRaw : null;
          const investment = Number.isFinite(invRaw) ? invRaw : null;

          const storeCode = String(normalized.storecode || "").trim();
          const storeName = String(normalized.storename || "").trim();
          if (!storeCode || !storeName) return null;

          return {
            store_code: storeCode,
            store_name: storeName,
            sqf,
            investment,
            type,
            category: categoryInput || getDefaultCategory(type),
            address: String(normalized.address || "").trim() || null,
            state: String(normalized.state || "").trim() || null,
            city: String(normalized.city || "").trim() || null,
            open_date: parseExcelDate(normalized.storeopendate),
            store_status: statusInput || null,
          };
        })
        .filter(Boolean);

      if (!parsedRows.length) {
        throw new Error("No valid rows found. Ensure Store code and Store name are filled.");
      }

      const result = await bulkUpsertRetailMisMasters(selectedCompanyId, parsedRows, true);
      setMessage(
        `Import completed. Processed ${result?.processed ?? parsedRows.length}, inserted ${result?.inserted ?? 0}, updated ${result?.updated ?? 0}.`
      );
      await loadRows();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to import master data."));
    } finally {
      setIsImporting(false);
    }
  }

  if (!selectedCompanyId) {
    return (
      <div className="h-full min-h-[420px] bg-white rounded-xl border border-slate-200 flex items-center justify-center p-6">
        <div className="text-center max-w-xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 text-white flex items-center justify-center mb-4">
            <Building2 className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Retail MIS Masters</h1>
          <p className="text-sm text-slate-500 mt-2">Select a company to manage Retail MIS masters.</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-5 max-w-[1200px] mx-auto">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-800">Retail MIS - Masters</h1>
            <p className="text-xs text-slate-500 mt-1">
              Single master table for Retail, Franchise, Marketplace, Own E-commerce, Corporate, and Warehouse entries.
            </p>
            <p className="text-[11px] text-slate-400 mt-1">Company: {selectedCompany?.display_name || selectedCompanyId}</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {RETAIL_MIS_TYPES.map((type) => (
              <span key={type} className="px-2 py-1 rounded-md bg-slate-100 text-[11px] text-slate-600">
                {type}: <span className="font-semibold text-slate-700">{typeCounts[type] || 0}</span>
              </span>
            ))}
          </div>
        </div>

        {message && <div className="text-xs px-2.5 py-2 rounded-lg bg-slate-50 text-slate-600 border border-slate-200">{message}</div>}
        {error && <div className="text-xs px-2.5 py-2 rounded-lg bg-rose-50 text-rose-700 border border-rose-200">{error}</div>}

        <div className="bg-white rounded-xl border border-slate-200">
          <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-800">Master Table</h2>
            <div className="flex items-center gap-2">
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search store, type, city..."
                className="h-8 w-64 max-w-full rounded-lg border border-slate-200 px-3 text-xs"
              />
              <div className="relative" ref={importMenuRef}>
                <button
                  type="button"
                  onClick={() => setIsImportMenuOpen((open) => !open)}
                  className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                  disabled={isImporting}
                >
                  <Upload className={`w-3.5 h-3.5 ${isImporting ? "animate-pulse" : ""}`} />
                  Import/Export
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
                {isImportMenuOpen && (
                  <div className="absolute right-0 mt-2 w-48 rounded-lg border border-slate-200 bg-white shadow-lg z-20 p-1">
                    <button
                      type="button"
                      onClick={downloadTemplate}
                      className="w-full text-left px-2.5 py-2 text-xs rounded-md hover:bg-slate-50 text-slate-700 flex items-center gap-2"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Template
                    </button>
                    <button
                      type="button"
                      onClick={triggerUploadTemplate}
                      className="w-full text-left px-2.5 py-2 text-xs rounded-md hover:bg-slate-50 text-slate-700 flex items-center gap-2"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Upload Data
                    </button>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Master
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                onChange={(event) => void importFromExcel(event)}
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="text-left px-3 py-2 font-semibold">Store Code</th>
                  <th className="text-left px-3 py-2 font-semibold">Store Name</th>
                  <th className="text-right px-3 py-2 font-semibold">SQF</th>
                  <th className="text-right px-3 py-2 font-semibold">Investment</th>
                  <th className="text-left px-3 py-2 font-semibold">Type</th>
                  <th className="text-left px-3 py-2 font-semibold">Category</th>
                  <th className="text-left px-3 py-2 font-semibold">Address</th>
                  <th className="text-left px-3 py-2 font-semibold">State</th>
                  <th className="text-left px-3 py-2 font-semibold">City</th>
                  <th className="text-left px-3 py-2 font-semibold">Open Date</th>
                  <th className="text-left px-3 py-2 font-semibold">Store Status</th>
                  <th className="text-right px-3 py-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr>
                    <td colSpan={12} className="px-3 py-8 text-center text-slate-400">Loading...</td>
                  </tr>
                )}
                {!loading && filteredRows.length === 0 && (
                  <tr>
                    <td colSpan={12} className="px-3 py-8 text-center text-slate-400">
                      No master rows found.
                    </td>
                  </tr>
                )}
                {!loading && filteredRows.map((row) => (
                  <tr key={row.id} className="border-b border-slate-100 align-top">
                    <td className="px-3 py-2.5 font-medium text-slate-700">{row.store_code || "-"}</td>
                    <td className="px-3 py-2.5 text-slate-700">{row.store_name || "-"}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{formatAmount(row.sqf)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{formatAmount(row.investment)}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.type || "-"}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.category || "-"}</td>
                    <td className="px-3 py-2.5 text-slate-600 min-w-[220px]">{row.address || "-"}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.state || "-"}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.city || "-"}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.open_date || "-"}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.store_status || "-"}</td>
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

      {isFormModalOpen && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[2200] isolate flex items-center justify-center p-4">
          <button type="button" className="absolute inset-0 bg-slate-900/45" onClick={closeFormModal} aria-label="Close" />
          <div className="relative w-[min(96vw,1400px)] max-h-[90dvh] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-800">{editingId ? "Edit Master" : "Add Master"}</h2>
              <button
                type="button"
                onClick={closeFormModal}
                className="w-8 h-8 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto">
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                <label className="text-xs space-y-1">
                  <span className="text-slate-600">Store Code *</span>
                  <input
                    value={form.storeCode}
                    onChange={(event) => setForm((prev) => ({ ...prev, storeCode: event.target.value }))}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3"
                    placeholder="ST001 / MKT001"
                  />
                </label>

                <label className="text-xs space-y-1">
                  <span className="text-slate-600">Store Name *</span>
                  <input
                    value={form.storeName}
                    onChange={(event) => setForm((prev) => ({ ...prev, storeName: event.target.value }))}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3"
                    placeholder="Myntra PPMP"
                  />
                </label>

                <label className="text-xs space-y-1">
                  <span className="text-slate-600">SQF</span>
                  <input
                    type="number"
                    min="0"
                    value={form.sqf}
                    onChange={(event) => setForm((prev) => ({ ...prev, sqf: event.target.value }))}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3"
                    placeholder="1200"
                  />
                </label>

                <label className="text-xs space-y-1">
                  <span className="text-slate-600">Investment</span>
                  <input
                    type="number"
                    min="0"
                    value={form.investment}
                    onChange={(event) => setForm((prev) => ({ ...prev, investment: event.target.value }))}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3"
                    placeholder="1500000"
                  />
                </label>

                <label className="text-xs space-y-1">
                  <span className="text-slate-600">Type</span>
                  <select
                    value={form.type}
                    onChange={(event) => setType(event.target.value)}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3 bg-white"
                  >
                    {RETAIL_MIS_TYPES.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="text-xs space-y-1">
                  <span className="text-slate-600">Category</span>
                  <select
                    value={form.category}
                    disabled={categoryLocked}
                    onChange={(event) => setForm((prev) => ({ ...prev, category: event.target.value }))}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3 bg-white disabled:bg-slate-50 disabled:text-slate-500"
                  >
                    {categoryOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="text-xs space-y-1">
                  <span className="text-slate-600">State</span>
                  <input
                    value={form.state}
                    onChange={(event) => setForm((prev) => ({ ...prev, state: event.target.value }))}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3"
                    placeholder="Maharashtra"
                  />
                </label>

                <label className="text-xs space-y-1">
                  <span className="text-slate-600">City</span>
                  <input
                    value={form.city}
                    onChange={(event) => setForm((prev) => ({ ...prev, city: event.target.value }))}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3"
                    placeholder="Mumbai"
                  />
                </label>

                <label className="text-xs space-y-1 md:col-span-2">
                  <span className="text-slate-600">Address</span>
                  <input
                    value={form.address}
                    onChange={(event) => setForm((prev) => ({ ...prev, address: event.target.value }))}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3"
                    placeholder="Full address"
                  />
                </label>

                <label className="text-xs space-y-1">
                  <span className="text-slate-600">Store Open Date</span>
                  <input
                    type="date"
                    value={form.openDate}
                    onChange={(event) => setForm((prev) => ({ ...prev, openDate: event.target.value }))}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3"
                  />
                </label>

                <label className="text-xs space-y-1">
                  <span className="text-slate-600">Store Status (Retail/Franchise)</span>
                  <select
                    value={statusEnabled ? form.storeStatus : ""}
                    disabled={!statusEnabled}
                    onChange={(event) => setForm((prev) => ({ ...prev, storeStatus: event.target.value }))}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3 bg-white disabled:bg-slate-50 disabled:text-slate-500"
                  >
                    {RETAIL_MIS_STATUS_OPTIONS.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeFormModal}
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
