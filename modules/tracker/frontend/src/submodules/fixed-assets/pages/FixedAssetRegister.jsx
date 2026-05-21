import { Download, FileUp, Plus, Save, X, XCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { createPortal } from "react-dom";

import "../../rent/tracker-rent.css";
import { getSelectedTrackerEntityId, subscribeTrackerEntityChange } from "../../common/trackerEntity.js";
import ColumnVisibilityDropdown from "../../common/components/ColumnVisibilityDropdown.jsx";
import TrackerPagination from "../../common/components/TrackerPagination.jsx";
import TrackerRowActions from "../../common/components/TrackerRowActions.jsx";
import TrackerToast from "../../common/components/TrackerToast.jsx";
import { openAttachmentFile } from "../../common/utils/attachment.js";
import { useColumnVisibility } from "../../common/hooks/useColumnVisibility.js";
import FarMethodSelector from "../components/FarMethodSelector.jsx";
import { getFarMethod, subscribeFarMethodChange } from "../services/farMethodState.js";

const API_BASE = import.meta.env.VITE_TRACKER_API_BASE_URL || "/tracker-api";
const ENTITY_REQUIRED_MESSAGE = "Please select an entity to continue";
const MODULE_KEY = "fixed-assets";
const ROWS_PER_PAGE = 10;
const EXPORT_OPTIONS = [{ value: "xsl", label: "Excel (XLS)" }, { value: "csv", label: "CSV" }];
const IMPORT_OPTIONS = [
  { value: "overwrite_insert", label: "Add & Update Data", description: "Update existing assets and insert new assets." },
  { value: "insert_only", label: "Add New Only", description: "Insert only new assets. Existing assets are skipped." },
  { value: "update_only", label: "Update Existing Only", description: "Update only existing assets. New assets are skipped." }
];

const TABLE_COLUMNS = [
  "assetNo", "assetCode", "category", "subCategory", "description", "location",
  "person", "supplier", "invoiceNo", "invoiceDate", "cost", "gst", "totalValue",
  "gstClaimed", "depreciableValue", "capitalisationDate", "depreciationEndDate", "usefulLife",
  "residualRatePercent", "residualValueAmount", "depreciationMethod", "depreciationRate", "accumulatedDep", "netValue", "status", "disposalDate", "saleValue", "profitOrLossOnSale"
];

const TEMPLATE_COLUMNS = [
  "Asset No", "Asset Code", "Asset Category per CA 2013", "Asset Sub Category", "For Schedule III", "Detailed description", "Location", "Person in charge",
  "Supplier name", "Invoice number", "Invoice date", "Cost of the Asset including GST if GST not claimed", "GST if claimed", "Total invoice value",
  "GST Claimed", "Date of capitalisation", "Depreciation end date", "Date of sale of asset", "Sale value", "Residual value %", "Residual value of asset",
  "Useful Life as per Schedule II", "Rate of depreciation", "Depreciation method"
];

const REVIEW_COLUMNS = [
  "assetNo", "assetCode", "category", "subCategory", "description", "location",
  "person", "supplier", "invoiceNo", "invoiceDate", "cost", "gst", "totalValue", "capitalisationDate", "usefulLife", "status"
];

function authHeaders() {
  const token = localStorage.getItem("token") || localStorage.getItem("platform_auth_token") || "";
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function fetchJson(path, init) {
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers: { ...(init?.headers || {}), ...authHeaders() } });
  if (!response.ok) {
    const raw = await response.text();
    throw new Error(raw || `Request failed: ${response.status}`);
  }
  return response.json();
}

function addEntityToPath(path, entityId) {
  const joiner = String(path).includes("?") ? "&" : "?";
  return `${path}${joiner}entity_id=${encodeURIComponent(entityId)}`;
}

function toMoney(value) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number(value || 0));
}

function toDate(value) {
  const raw = String(value || "").trim();
  if (!raw) return "-";
  const d = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (d) return `${d[3]}-${d[2]}-${d[1]}`;
  return raw;
}

function toInputDate(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const dmy = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return raw.slice(0, 10);
}

function toDdMmYyyy(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) return `${ymd[3]}-${ymd[2]}-${ymd[1]}`;
  return raw;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read attachment file"));
    reader.readAsDataURL(file);
  });
}

function labelOf(column) {
  const labels = {
    assetNo: "Asset No", assetCode: "Asset Code", subCategory: "Sub Category", person: "Person In Charge",
    invoiceNo: "Invoice No", invoiceDate: "Invoice Date", totalValue: "Total Value",
    capitalisationDate: "Capitalisation Date", usefulLife: "Useful Life", depreciationRate: "Depreciation Rate",
    accumulatedDep: "Accumulated Depreciation", netValue: "Net Value", status: "Renewal Status",
    gstClaimed: "GST Claimed", depreciableValue: "Depreciable Value", residualRatePercent: "Residual %",
    residualValueAmount: "Residual Value", depreciationMethod: "Method", depreciationEndDate: "Depreciation End Date",
    disposalDate: "Disposal Date", saleValue: "Sale Value", profitOrLossOnSale: "Profit/Loss"
  };
  return labels[column] || column.charAt(0).toUpperCase() + column.slice(1);
}

function farStatusTone(status) {
  const value = String(status || "").toLowerCase();
  if (value === "active") return "active";
  if (value === "under repair" || value === "upcoming") return "upcoming";
  return "pending";
}

function emptyForm() {
  return {
    id: "",
    assetNo: "", assetCode: "", category: "", subCategory: "", description: "", location: "", person: "",
    supplier: "", invoiceNo: "", invoiceDate: "", cost: "", gst: "", capitalisationDate: "",
    usefulLife: "", depreciationRate: "", residualValue: "", residualRatePercent: "5", gstClaimed: true,
    depreciationMethod: "SLM", disposalDate: "", saleValue: "", status: "Active", attachment: null
  };
}

function buildCsv(headers, dataRows) {
  return [headers, ...dataRows].map((row) => row.map((cell) => `"${String(cell ?? "").replace(/"/g, "\"\"")}"`).join(",")).join("\n");
}

function downloadTextFile(name, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export default function FixedAssetRegister() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [toast, setToast] = useState(null);
  const [selectedEntityId, setSelectedEntityId] = useState(() => getSelectedTrackerEntityId());
  const [form, setForm] = useState(emptyForm());
  const [editingId, setEditingId] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [deleteId, setDeleteId] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importMode, setImportMode] = useState("overwrite_insert");
  const [reviewRows, setReviewRows] = useState([]);
  const [openReviewFilter, setOpenReviewFilter] = useState(null);
  const [draftFilters, setDraftFilters] = useState({});
  const [appliedFilters, setAppliedFilters] = useState({});
  const [reviewSearch, setReviewSearch] = useState("");
  const [renewalFilter, setRenewalFilter] = useState("");
  const [recordsPage, setRecordsPage] = useState(1);
  const [isImporting, setIsImporting] = useState(false);
  const [importFileName, setImportFileName] = useState("");
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState("");
  const [exportIntent, setExportIntent] = useState("records");
  const [farMethod, setFarMethod] = useState(() => getFarMethod());
  const isEditMode = Boolean(editingId);
  const [usefulLifeMasters, setUsefulLifeMasters] = useState([]);
  const [assetGroups, setAssetGroups] = useState([]);
  const [assetItems, setAssetItems] = useState([]);
  const importInputRef = useRef(null);
  const reviewFilterRef = useRef(null);
  const isEntityMissing = !selectedEntityId;
  const { visibleColumns, toggleColumn, setVisibleColumns } = useColumnVisibility(MODULE_KEY, TABLE_COLUMNS);
  const activeColumns = useMemo(() => TABLE_COLUMNS.filter((column) => visibleColumns.includes(column)), [visibleColumns]);
  const filteredRows = useMemo(() => {
    const filter = String(renewalFilter || "").trim().toLowerCase();
    if (!filter) return rows;
    return rows.filter((row) => String(row.status || "").toLowerCase().includes(filter));
  }, [rows, renewalFilter]);
  const totalRecordPages = Math.max(1, Math.ceil(filteredRows.length / ROWS_PER_PAGE));
  const currentRecordsPage = Math.min(recordsPage, totalRecordPages);
  const paginatedRows = useMemo(() => {
    const start = (currentRecordsPage - 1) * ROWS_PER_PAGE;
    return filteredRows.slice(start, start + ROWS_PER_PAGE);
  }, [filteredRows, currentRecordsPage]);

  function showToast(type, text) {
    const id = Date.now();
    setToast({ type, message: text, visible: true, id });
    window.setTimeout(() => {
      setToast((prev) => (prev && prev.id === id ? { ...prev, visible: false } : prev));
      window.setTimeout(() => {
        setToast((prev) => (prev && prev.id === id ? null : prev));
      }, 300);
    }, 5000);
  }

  useEffect(() => subscribeTrackerEntityChange((id) => setSelectedEntityId(id)), []);
  useEffect(() => subscribeFarMethodChange((method) => setFarMethod(method)), []);

  useEffect(() => {
    let cancelled = false;
    async function loadMasters() {
      if (!selectedEntityId) return;
      try {
        const [lifeData, groupData, itemData] = await Promise.all([
          fetchJson(addEntityToPath("/fixed-assets/masters/useful-life", selectedEntityId)),
          fetchJson(addEntityToPath("/fixed-assets/masters/groups", selectedEntityId)),
          fetchJson(addEntityToPath("/fixed-assets/masters/items", selectedEntityId))
        ]);
        if (!cancelled) {
          setUsefulLifeMasters(Array.isArray(lifeData) ? lifeData : []);
          setAssetGroups(Array.isArray(groupData) ? groupData : []);
          setAssetItems(Array.isArray(itemData) ? itemData : []);
        }
      } catch {
        if (!cancelled) {
          setUsefulLifeMasters([]);
          setAssetGroups([]);
          setAssetItems([]);
        }
      }
    }
    loadMasters();
    return () => { cancelled = true; };
  }, [selectedEntityId]);

  useEffect(() => {
    const category = String(form.category || "").trim().toLowerCase();
    const subCategory = String(form.subCategory || "").trim().toLowerCase();
    if (!category || !subCategory || !usefulLifeMasters.length) return;
    const match = usefulLifeMasters.find((item) =>
      String(item.asset_category || item.category || item.name || "").trim().toLowerCase() === category
      && String(item.asset_sub_category || item.subCategory || "").trim().toLowerCase() === subCategory
    );
    if (!match) return;
    const usefulLife = Number(match.useful_life_years || match.usefulLife || form.usefulLife || 0);
    const residual = Number(match.default_residual_percent || match.residualRatePercent || form.residualRatePercent || 5);
    const method = String(match.depreciation_method || match.depreciationMethod || form.depreciationMethod || "SLM").toUpperCase();
    const rate = usefulLife > 0 ? ((100 - residual) / usefulLife) : Number(form.depreciationRate || 0);
    setForm((prev) => ({
      ...prev,
      usefulLife: usefulLife > 0 ? String(usefulLife) : prev.usefulLife,
      residualRatePercent: String(residual),
      depreciationMethod: method === "WDV" ? "WDV" : "SLM",
      depreciationRate: usefulLife > 0 ? String(rate.toFixed(2)) : prev.depreciationRate
    }));
  }, [form.category, form.subCategory, usefulLifeMasters]);

  useEffect(() => {
    const close = (event) => {
      if (!reviewFilterRef.current) return;
      if (!reviewFilterRef.current.contains(event.target)) setOpenReviewFilter(null);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  async function loadAssets() {
    if (!selectedEntityId) {
      setRows([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await fetchJson(addEntityToPath(`/fixed-assets/assets?method=${encodeURIComponent(farMethod)}`, selectedEntityId));
      setRows(Array.isArray(response) ? response : []);
      setRecordsPage(1);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to load assets.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadAssets(); }, [selectedEntityId, farMethod]);

  function openCreateModal() {
    setEditingId("");
    setForm({ ...emptyForm(), depreciationMethod: farMethod });
    setIsModalOpen(true);
  }

  function openEditModal(row) {
    setEditingId(String(row.id || ""));
    setForm({
      id: row.id || "",
      assetNo: row.assetNo || "", assetCode: row.assetCode || "", category: row.category || "",
      subCategory: row.subCategory || "", description: row.description || "", location: row.location || "",
      person: row.person || "", supplier: row.supplier || "", invoiceNo: row.invoiceNo || "",
      invoiceDate: toInputDate(row.invoiceDate), cost: String(row.cost || ""), gst: String(row.gst || ""),
      capitalisationDate: toInputDate(row.capitalisationDate), usefulLife: String(row.usefulLife || ""),
      depreciationRate: String(row.depreciationRate || ""), residualValue: String(row.residualValue || ""),
      residualRatePercent: String(row.residualRatePercent || 5),
      gstClaimed: row.gstClaimed !== false,
      depreciationMethod: row.depreciationMethod || "SLM",
      disposalDate: toInputDate(row.disposalDate),
      saleValue: String(row.saleValue || ""),
      status: row.status || "Active", attachment: null
    });
    setIsModalOpen(true);
  }

  async function saveAsset(event) {
    event.preventDefault();
    if (!selectedEntityId) return setError(ENTITY_REQUIRED_MESSAGE);
    setIsSaving(true);
    setError("");
    try {
      const cost = Number(form.cost || 0);
      const gst = Number(form.gst || 0);
      const payload = {
        assetNo: form.assetNo, assetCode: form.assetCode, category: form.category, subCategory: form.subCategory,
        description: form.description, location: form.location, person: form.person, supplier: form.supplier,
        invoiceNo: form.invoiceNo, invoiceDate: toDdMmYyyy(form.invoiceDate), cost, gst, totalValue: cost + gst,
        capitalisationDate: toDdMmYyyy(form.capitalisationDate), usefulLife: Number(form.usefulLife || 0),
        depreciationRate: Number(String(form.depreciationRate || "").replace("%", "") || 0),
        residualValue: form.residualValue === "" ? undefined : Number(form.residualValue),
        residual_rate_percent: Number(form.residualRatePercent || 5),
        gst_claimed: Boolean(form.gstClaimed),
        depreciation_method: form.depreciationMethod || farMethod,
        disposal_date: toDdMmYyyy(form.disposalDate),
        sale_value: Number(form.saleValue || 0),
        status: form.status, entity_id: selectedEntityId
      };

      let saved;
      if (editingId) {
        const res = await fetchJson(addEntityToPath(`/fixed-assets/assets/${editingId}`, selectedEntityId), {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
        });
        saved = res?.data || res;
      } else {
        const res = await fetchJson(addEntityToPath("/fixed-assets/assets", selectedEntityId), {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
        });
        saved = res?.data || res;
      }

      if (form.attachment && saved?.id) {
        const fileUrl = await fileToDataUrl(form.attachment);
        await fetchJson(addEntityToPath(`/fixed-assets/assets/${saved.id}/attachments`, selectedEntityId), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: form.attachment.name, fileUrl, entity_id: selectedEntityId })
        });
      }

      setMessage(editingId ? "Asset updated." : "Asset created.");
      showToast("success", editingId ? "Asset updated." : "Asset created.");
      setIsModalOpen(false);
      setForm(emptyForm());
      setEditingId("");
      await loadAssets();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to save asset.");
    } finally {
      setIsSaving(false);
    }
  }

  async function confirmDelete() {
    if (!selectedEntityId || !deleteId) return;
    try {
      await fetchJson(addEntityToPath(`/fixed-assets/assets/${deleteId}`, selectedEntityId), { method: "DELETE" });
      setDeleteId("");
      setMessage("Asset deleted.");
      showToast("success", "Asset deleted.");
      await loadAssets();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Delete failed.");
    }
  }

  async function updateRowField(row, updates) {
    if (!selectedEntityId || !row?.id) return;
    try {
      await fetchJson(addEntityToPath(`/fixed-assets/assets/${row.id}`, selectedEntityId), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...row,
          ...updates,
          gst_claimed: row.gstClaimed !== false,
          depreciation_method: farMethod,
          entity_id: selectedEntityId
        })
      });
      await loadAssets();
      showToast("success", "Asset updated.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to update asset row.");
    }
  }

  async function handleImportFileChange(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!selectedEntityId) return setError(ENTITY_REQUIRED_MESSAGE);
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const parsed = XLSX.utils.sheet_to_json(sheet, { raw: false, defval: "" });
      const mapped = parsed.map((row) => ({
        assetNo: row["Asset No"] || "",
        assetCode: row["Asset Code"] || "",
        category: row["Asset Category per CA 2013"] || row["Category"] || "",
        subCategory: row["Asset Sub Category"] || row["Sub Category"] || "",
        scheduleIIIName: row["For Schedule III"] || row["Schedule III Name"] || "",
        description: row["Detailed description"] || row["Description"] || "",
        location: row["Location"] || "",
        person: row["Person in charge"] || row["Person In Charge"] || "",
        supplier: row["Supplier name"] || row["Supplier Name"] || row["Supplier"] || "",
        invoiceNo: row["Invoice number"] || row["Invoice Number"] || row["Invoice No"] || "",
        invoiceDate: row["Invoice date"] || row["Invoice Date"] || "",
        cost: row["Cost of the Asset including GST if GST not claimed"] ?? row["Cost"],
        gst: row["GST if claimed"] ?? row["GST"],
        totalValue: row["Total invoice value"] ?? row["Total Value"],
        gstClaimed: String(row["GST Claimed"] || "").toLowerCase() !== "no",
        capitalisationDate: row["Date of capitalisation"] || row["Capitalisation Date"] || "",
        depreciationEndDate: row["Depreciation end date"] || "",
        disposalDate: row["Date of sale of asset"] || "",
        saleValue: row["Sale value"] || 0,
        usefulLife: row["Useful Life as per Schedule II"] ?? row["Useful Life"],
        residualRatePercent: row["Residual value %"] ?? 5,
        residualValue: row["Residual value of asset"] ?? row["Residual Value"],
        depreciationMethod: row["Depreciation method"] || "SLM",
        depreciationRate: row["Rate of depreciation"] ?? row["Depreciation Rate"],
        status: row["Status"] || "Active",
        attachment: row["Attachment"] || ""
      }));
      const existingCodes = new Set(rows.map((row) => String(row.assetCode || "").toLowerCase()));
      const review = mapped.map((data, index) => {
        let status = "new";
        let reason = "";
        if (!String(data.assetCode || "").trim()) {
          status = "invalid";
          reason = "Asset Code is required";
        } else if (Number.isNaN(Number(data.cost))) {
          status = "invalid";
          reason = "Cost must be numeric";
        } else if (!String(data.usefulLife || "").trim()) {
          status = "invalid";
          reason = "Useful Life is required";
        } else if (existingCodes.has(String(data.assetCode).toLowerCase())) {
          status = "existing";
        }
        return { id: index + 1, data, status, reason, selected: status !== "invalid" };
      });
      setImportMode("overwrite_insert");
      setReviewRows(review);
      setImportFileName(file.name);
      setDraftFilters({});
      setAppliedFilters({});
      setReviewSearch("");
      setIsImportModalOpen(true);
    } catch {
      setError("Unable to read import file.");
    } finally {
      event.target.value = "";
      if (importInputRef.current) importInputRef.current.value = "";
    }
  }

  const reviewFilterOptions = useMemo(() => {
    const source = importMode === "insert_only"
      ? reviewRows.filter((row) => row.status === "new")
      : importMode === "update_only"
        ? reviewRows.filter((row) => row.status === "existing")
        : reviewRows;
    const out = {};
    REVIEW_COLUMNS.forEach((column) => {
      out[column] = Array.from(new Set(source.map((row) => String(row.data[column] ?? "").trim()).filter(Boolean))).slice(0, 200);
    });
    return out;
  }, [reviewRows, importMode]);

  const modeRows = useMemo(() => {
    const base = importMode === "insert_only"
      ? reviewRows.filter((row) => row.status === "new")
      : importMode === "update_only"
        ? reviewRows.filter((row) => row.status === "existing")
        : reviewRows;
    return base
      .filter((row) => REVIEW_COLUMNS.every((column) => {
        const selected = (appliedFilters[column] || []).map((item) => String(item).toLowerCase());
        if (!selected.length) return true;
        return selected.includes(String(row.data[column] || "").toLowerCase());
      }))
      .filter((row) => {
        const search = String(reviewSearch || "").trim().toLowerCase();
        if (!search) return true;
        return REVIEW_COLUMNS.some((column) => String(row.data[column] || "").toLowerCase().includes(search));
      });
  }, [reviewRows, importMode, appliedFilters, reviewSearch]);

  async function confirmImport() {
    if (!selectedEntityId) return setError(ENTITY_REQUIRED_MESSAGE);
    const selected = reviewRows.filter((row) => row.selected && row.status !== "invalid").map((row) => row.data);
    if (!selected.length) return setError("No valid rows selected for import.");
    setIsImporting(true);
    try {
      const res = await fetchJson(addEntityToPath("/fixed-assets/import", selectedEntityId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entity_id: selectedEntityId, mode: importMode, method: farMethod, rows: selected })
      });
      setMessage(`Import completed. Inserted: ${Number(res?.inserted || 0)}, Updated: ${Number(res?.updated || 0)}, Skipped: ${Number(res?.skipped || 0)}`);
      showToast("success", "Import completed successfully.");
      setIsImportModalOpen(false);
      await loadAssets();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Import failed.");
    } finally {
      setIsImporting(false);
    }
  }

  async function downloadTemplateFile() {
    if (!selectedEntityId) return;
    const templateResponse = await fetchJson(addEntityToPath("/fixed-assets/template", selectedEntityId));
    const columns = Array.isArray(templateResponse?.columns) ? templateResponse.columns : TEMPLATE_COLUMNS;
    const sampleRow = {
      "Asset No": "A001",
      "Asset Code": "COMP-001",
      "Asset Category per CA 2013": "Computers",
      "Asset Sub Category": "Laptop",
      "For Schedule III": "Plant & Equipment",
      "Detailed description": "Dell Laptop",
      "Location": "Bangalore",
      "Person in charge": "Ranjitha",
      "Supplier name": "Dell",
      "Invoice number": "INV001",
      "Invoice date": "01-04-2024",
      "Cost of the Asset including GST if GST not claimed": 100000,
      "GST if claimed": 18000,
      "Total invoice value": 118000,
      "GST Claimed": "Yes",
      "Date of capitalisation": "01-04-2024",
      "Depreciation end date": "31-03-2027",
      "Date of sale of asset": "",
      "Sale value": 0,
      "Residual value %": 5,
      "Residual value of asset": 5000,
      "Useful Life as per Schedule II": 3,
      "Rate of depreciation": "31.67",
      "Depreciation method": "SLM",
      "Status": "Active"
    };
    if (exportFormat === "csv") {
      const csv = buildCsv(columns, [columns.map((column) => sampleRow[column] ?? "")]);
      downloadTextFile("fixed-assets-template.csv", csv, "text/csv;charset=utf-8;");
      return;
    }
    const worksheet = XLSX.utils.aoa_to_sheet([columns, columns.map((column) => sampleRow[column] ?? "")]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Fixed Assets");
    XLSX.writeFile(workbook, "fixed-assets-template.xlsx");
  }

  async function downloadExportFile() {
    if (!selectedEntityId) return;
    const response = await fetchJson(addEntityToPath(`/fixed-assets/export?method=${encodeURIComponent(farMethod)}`, selectedEntityId));
    const exportedRows = Array.isArray(response?.data) ? response.data : [];
    const columns = activeColumns;
    const headers = columns.map((column) => labelOf(column));
    const payload = exportedRows.map((row) => columns.map((column) => row?.[column] ?? ""));
    const dateTag = new Date().toISOString().slice(0, 10);
    if (exportFormat === "csv") {
      const csv = buildCsv(headers, payload);
      downloadTextFile(`fixed-assets-${dateTag}.csv`, csv, "text/csv;charset=utf-8;");
      return;
    }
    const worksheet = XLSX.utils.aoa_to_sheet([headers, ...payload]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Fixed Assets");
    XLSX.writeFile(workbook, `fixed-assets-${dateTag}.xlsx`);
  }

  if (isImportModalOpen) {
    return (
      <main className="content-area">
        <section className="panel-card records-panel review-page-card far-review-full-section">
          <TrackerToast toast={toast} onClose={() => setToast((prev) => (prev ? { ...prev, visible: false } : prev))} />
          <div className="section-head records-head-row">
            <div><h2>Review Import Data</h2><p className="muted">File: {importFileName}</p></div>
            <button type="button" className="outline-btn" onClick={() => setIsImportModalOpen(false)}>Back</button>
          </div>
          <div className="review-legend">
            <span className="legend-chip legend-existing">Yellow - Existing (Update)</span>
            <span className="legend-chip legend-new">Green - New (Insert)</span>
            <span className="legend-chip legend-invalid">Red - Invalid (Error)</span>
          </div>
          <div className="import-options-list import-mode-list">
            {IMPORT_OPTIONS.map((option) => (
              <label key={option.value} className={`import-option ${importMode === option.value ? "selected" : ""}`}>
                <input type="radio" name="far-import-mode" value={option.value} checked={importMode === option.value} onChange={() => setImportMode(option.value)} />
                <div><strong>{option.label}</strong><br /><span className="muted">{option.description}</span></div>
              </label>
            ))}
          </div>
          <div className="records-filter-row">
            <label className="records-filter-label">
              <span className="label-title">Search</span>
              <input className="records-filter-input" value={reviewSearch} onChange={(event) => setReviewSearch(event.target.value)} placeholder="Search review rows" />
            </label>
          </div>
          <div className="form-actions">
            <button type="button" className="primary-btn apply-filter-btn review-static-btn" onClick={() => setAppliedFilters({ ...draftFilters })}>Apply Filters</button>
            <button type="button" className="primary-btn remove-filter-btn review-static-btn" onClick={() => { setDraftFilters({}); setAppliedFilters({}); }}>Remove Filters</button>
          </div>
          <div className="review-actions-row">
            <label className="review-select-all"><input type="checkbox" checked={modeRows.length > 0 && modeRows.every((row) => row.status === "invalid" || row.selected)} onChange={(event) => setReviewRows((prev) => prev.map((row) => {
              if (row.status === "invalid") return row;
              if (importMode === "insert_only" && row.status !== "new") return { ...row, selected: false };
              if (importMode === "update_only" && row.status !== "existing") return { ...row, selected: false };
              return { ...row, selected: event.target.checked };
            }))} /><span>Select All</span></label>
            <span className="muted">Selected: {reviewRows.filter((row) => row.selected).length}</span>
          </div>
          <div className="review-table-wrap" ref={reviewFilterRef}>
            <table className="module-table review-table">
              <thead>
                <tr><th>Select</th><th>Status</th>{REVIEW_COLUMNS.map((column) => <th key={column}>{labelOf(column)}</th>)}</tr>
                <tr>
                  <th />
                  <th />
                  {REVIEW_COLUMNS.map((column) => (
                    <th key={`${column}-filter`} className="review-filter-multi">
                      <div className="review-filter-summary" onClick={() => setOpenReviewFilter((prev) => (prev === column ? null : column))}>
                        {(() => {
                          const selected = (appliedFilters[column] || []);
                          return selected.length ? `${selected.length} selected` : "All";
                        })()}
                      </div>
                      {openReviewFilter === column ? (
                        <div className="review-filter-menu">
                          {(reviewFilterOptions[column] || []).map((option) => (
                            <label key={`${column}-${option}`} className="review-filter-option">
                              <input
                                type="checkbox"
                                checked={(draftFilters[column] || appliedFilters[column] || []).includes(option)}
                                onChange={(event) => setDraftFilters((prev) => {
                                  const current = new Set(prev[column] || appliedFilters[column] || []);
                                  if (event.target.checked) current.add(option); else current.delete(option);
                                  return { ...prev, [column]: Array.from(current) };
                                })}
                              />
                              <span>{option}</span>
                            </label>
                          ))}
                          <div className="form-actions">
                            <button type="button" className="primary-btn apply-filter-btn review-static-btn" onClick={() => { setAppliedFilters((prev) => ({ ...prev, [column]: draftFilters[column] || [] })); setOpenReviewFilter(null); }}>Apply</button>
                            <button type="button" className="primary-btn remove-filter-btn review-static-btn" onClick={() => { setDraftFilters((prev) => ({ ...prev, [column]: [] })); setAppliedFilters((prev) => ({ ...prev, [column]: [] })); }}>Clear</button>
                          </div>
                        </div>
                      ) : null}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {modeRows.map((row) => (
                  <tr key={row.id} className={`review-row review-row-${row.status}`}>
                    <td><input type="checkbox" checked={row.selected} disabled={row.status === "invalid" || isImporting} onChange={(event) => setReviewRows((prev) => prev.map((current) => current.id === row.id ? { ...current, selected: event.target.checked } : current))} /></td>
                    <td>{row.status === "invalid" ? `Invalid: ${row.reason || "Invalid data"}` : row.status === "existing" ? "Existing" : "New"}</td>
                    {REVIEW_COLUMNS.map((column) => (
                      <td key={`${row.id}-${column}`}>{column === "cost" || column === "gst" || column === "totalValue" ? toMoney(row.data[column]) : row.data[column] || "-"}</td>
                    ))}
                  </tr>
                ))}
                {!modeRows.length ? <tr><td colSpan={REVIEW_COLUMNS.length + 2} className="empty-row muted">No rows match selected import mode.</td></tr> : null}
              </tbody>
            </table>
          </div>
          <div className="form-actions confirm-actions review-footer-actions">
            <div className="right-review-actions">
              <button type="button" className="primary-btn import-btn review-static-btn" onClick={() => void confirmImport()} disabled={isImporting || isEntityMissing}>{isImporting ? "Importing..." : "Import"}</button>
              <button type="button" className="outline-btn" onClick={() => setIsImportModalOpen(false)} disabled={isImporting}>Cancel</button>
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="content-area">
      <TrackerToast toast={toast} onClose={() => setToast((prev) => (prev ? { ...prev, visible: false } : prev))} />
      <section className="panel-card records-panel">
        <div className="section-head records-head-row">
          <div><h1>Fixed Asset Register</h1><p className="muted">{filteredRows.length} of {rows.length} records</p></div>
          <div className="row-actions">
            <button type="button" className="primary-btn" onClick={openCreateModal} disabled={isEntityMissing}><Plus size={16} />Add Asset</button>
            <button type="button" className="primary-btn import-btn" onClick={() => importInputRef.current?.click()} disabled={isEntityMissing}><FileUp size={16} />Import</button>
            <ColumnVisibilityDropdown columns={TABLE_COLUMNS} visibleColumns={visibleColumns} onToggleColumn={toggleColumn} onApplyColumns={setVisibleColumns} labelFormatter={labelOf} />
            <button type="button" className="primary-btn export-file-btn" onClick={() => { setExportIntent("records"); setExportFormat(""); setIsExportModalOpen(true); }}><Download size={16} />Export</button>
            <button type="button" className="primary-btn download-template-btn" onClick={() => { setExportIntent("template"); setExportFormat(""); setIsExportModalOpen(true); }} disabled={isEntityMissing}><Download size={16} />Download Template</button>
          </div>
        </div>
        <input ref={importInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden-file-input" onChange={handleImportFileChange} />
        {isEntityMissing ? <p className="status error">{ENTITY_REQUIRED_MESSAGE}</p> : null}
        {loading ? <p className="status info">Loading assets...</p> : null}
        {message ? <p className="status info">{message}</p> : null}
        {error ? <p className="status error">{error}</p> : null}
        <div className="review-legend renewal-legend">
          <span className="legend-chip legend-existing">Yellow - Under Repair</span>
          <span className="legend-chip legend-new">Green - Active</span>
          <span className="legend-chip legend-invalid">Red - Disposed</span>
        </div>
        <div className="records-filter-row">
          <FarMethodSelector value={farMethod} onChange={setFarMethod} />
          <label className="records-filter-label">
            <span className="label-title">Renewal Status</span>
            <select className="records-filter-input" value={renewalFilter} onChange={(event) => { setRenewalFilter(event.target.value); setRecordsPage(1); }}>
              <option value="">All</option>
              <option value="Active">Active</option>
              <option value="Under Repair">Under Repair</option>
              <option value="Disposed">Disposed</option>
            </select>
          </label>
        </div>
        <div className="table-wrap">
          <table className="module-table">
            <thead>
              <tr>
                <th>Sl No.</th>
                {activeColumns.map((column) => <th key={column}>{labelOf(column)}</th>)}
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginatedRows.map((row, index) => (
                <tr key={row.id || `${row.assetCode}-${index}`} className={`renewal-row renewal-row-${farStatusTone(row.status)}`}>
                  <td>{(currentRecordsPage - 1) * ROWS_PER_PAGE + index + 1}</td>
                  {activeColumns.map((column) => {
                    if (column === "category") {
                      return (
                        <td key={column}>
                          <select
                            value={row.category || ""}
                            onChange={(event) => {
                              const nextCategory = event.target.value;
                              void updateRowField(row, { category: nextCategory, subCategory: "" });
                            }}
                          >
                            <option value="">Select Class</option>
                            {assetGroups.map((group) => (
                              <option key={group.id} value={group.groupName || ""}>{group.groupName || "-"}</option>
                            ))}
                          </select>
                        </td>
                      );
                    }
                    if (column === "subCategory") {
                      const filteredItems = assetItems.filter((item) => String(item.groupName || "") === String(row.category || ""));
                      return (
                        <td key={column}>
                          <select
                            value={row.subCategory || ""}
                            onChange={(event) => { void updateRowField(row, { subCategory: event.target.value }); }}
                          >
                            <option value="">Select Group</option>
                            {filteredItems.map((item) => (
                              <option key={item.id} value={item.itemName || ""}>{item.itemName || "-"}</option>
                            ))}
                          </select>
                        </td>
                      );
                    }
                    if (column === "cost" || column === "gst" || column === "totalValue" || column === "depreciableValue" || column === "residualValueAmount" || column === "accumulatedDep" || column === "netValue") return <td key={column}>{toMoney(row[column])}</td>;
                    if (column === "saleValue" || column === "profitOrLossOnSale") return <td key={column}>{String(row.status || "").toLowerCase() === "disposed" ? toMoney(row[column]) : "-"}</td>;
                    if (column === "invoiceDate" || column === "capitalisationDate" || column === "depreciationEndDate" || column === "disposalDate") return <td key={column}>{toDate(row[column])}</td>;
                    if (column === "status") return <td key={column}><span className={`renewal-chip renewal-chip-${farStatusTone(row[column])}`}>{row[column] || "-"}</span></td>;
                    if (column === "gstClaimed") return <td key={column}>{row[column] === false ? "No" : "Yes"}</td>;
                    if (column === "residualRatePercent" || column === "depreciationRate") return <td key={column}>{Number(row[column] || 0).toFixed(2)}%</td>;
                    return <td key={column}>{row[column] || "-"}</td>;
                  })}
                  <td className="row-actions">
                    <TrackerRowActions
                      onEdit={() => openEditModal(row)}
                      onDelete={() => setDeleteId(String(row.id || ""))}
                      onAttachment={() => openAttachmentFile(row.attachments?.[0])}
                      hasAttachment={Boolean(row.attachments?.[0]?.file_url)}
                    />
                  </td>
                </tr>
              ))}
              {!loading && !paginatedRows.length ? <tr><td colSpan={activeColumns.length + 2} className="empty-row muted">No assets added yet.</td></tr> : null}
            </tbody>
          </table>
        </div>
        {filteredRows.length > 0 && (
          <TrackerPagination
            currentPage={currentRecordsPage}
            totalPages={totalRecordPages}
            totalItems={filteredRows.length}
            pageSize={ROWS_PER_PAGE}
            onPageChange={setRecordsPage}
          />
        )}
      </section>

      {isModalOpen && createPortal(
        <div className="modal-overlay tracker-modal-backdrop" onClick={() => setIsModalOpen(false)}>
          <div className="modal-card modal-edit-card tracker-modal-panel tracker-modal-panel-wide" onClick={(event) => event.stopPropagation()}>
            <div className="tracker-modal-header">
              <div className="tracker-modal-title-wrap">
                <h2>{editingId ? "Edit Asset" : "Add Asset"}</h2>
                <p className="muted">{editingId ? "Update selected asset details." : "Create a new fixed asset record."}</p>
              </div>
              <button
                type="button"
                className="tracker-modal-close"
                aria-label="Close add asset popup"
                onClick={() => setIsModalOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <form className="tracker-modal-form" onSubmit={saveAsset}>
              <div className="tracker-modal-body">
                <section className="tracker-form-section">
                  <div className="tracker-form-section-head">
                    <h3>Basic Asset Details</h3>
                  </div>
                  <div className="tracker-form-grid">
                    <label className="tracker-field"><span className="tracker-field-label">Asset No{!isEditMode ? <span className="tracker-field-required">*</span> : null}</span><input className="tracker-form-control" value={form.assetNo} onChange={(event) => setForm((prev) => ({ ...prev, assetNo: event.target.value }))} required={!isEditMode} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">Asset Code{!isEditMode ? <span className="tracker-field-required">*</span> : null}</span><input className="tracker-form-control" value={form.assetCode} onChange={(event) => setForm((prev) => ({ ...prev, assetCode: event.target.value }))} required={!isEditMode} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">Category{!isEditMode ? <span className="tracker-field-required">*</span> : null}</span><input className="tracker-form-control" value={form.category} onChange={(event) => setForm((prev) => ({ ...prev, category: event.target.value }))} required={!isEditMode} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">Sub Category{!isEditMode ? <span className="tracker-field-required">*</span> : null}</span><input className="tracker-form-control" value={form.subCategory} onChange={(event) => setForm((prev) => ({ ...prev, subCategory: event.target.value }))} required={!isEditMode} /></label>
                    <label className="tracker-field tracker-field--full"><span className="tracker-field-label">Description{!isEditMode ? <span className="tracker-field-required">*</span> : null}</span><input className="tracker-form-control" value={form.description} onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))} required={!isEditMode} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">Location{!isEditMode ? <span className="tracker-field-required">*</span> : null}</span><input className="tracker-form-control" value={form.location} onChange={(event) => setForm((prev) => ({ ...prev, location: event.target.value }))} required={!isEditMode} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">Person In Charge{!isEditMode ? <span className="tracker-field-required">*</span> : null}</span><input className="tracker-form-control" value={form.person} onChange={(event) => setForm((prev) => ({ ...prev, person: event.target.value }))} required={!isEditMode} /></label>
                  </div>
                </section>

                <section className="tracker-form-section">
                  <div className="tracker-form-section-head">
                    <h3>Purchase / Invoice Details</h3>
                  </div>
                  <div className="tracker-form-grid">
                    <label className="tracker-field"><span className="tracker-field-label">Supplier Name{!isEditMode ? <span className="tracker-field-required">*</span> : null}</span><input className="tracker-form-control" value={form.supplier} onChange={(event) => setForm((prev) => ({ ...prev, supplier: event.target.value }))} required={!isEditMode} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">Invoice Number</span><input className="tracker-form-control" value={form.invoiceNo} onChange={(event) => setForm((prev) => ({ ...prev, invoiceNo: event.target.value }))} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">Invoice Date</span><input className="tracker-form-control" type="date" value={form.invoiceDate} onChange={(event) => setForm((prev) => ({ ...prev, invoiceDate: event.target.value }))} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">Cost</span><input className="tracker-form-control" type="number" step="0.01" value={form.cost} onChange={(event) => setForm((prev) => ({ ...prev, cost: event.target.value }))} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">GST</span><input className="tracker-form-control" type="number" step="0.01" value={form.gst} onChange={(event) => setForm((prev) => ({ ...prev, gst: event.target.value }))} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">GST Claimed</span><select className="tracker-form-control" value={form.gstClaimed ? "yes" : "no"} onChange={(event) => setForm((prev) => ({ ...prev, gstClaimed: event.target.value === "yes" }))}><option value="yes">Yes</option><option value="no">No</option></select></label>
                  </div>
                </section>

                <section className="tracker-form-section">
                  <div className="tracker-form-section-head">
                    <h3>Depreciation Details</h3>
                  </div>
                  <div className="tracker-form-grid">
                    <label className="tracker-field"><span className="tracker-field-label">Capitalisation Date</span><input className="tracker-form-control" type="date" value={form.capitalisationDate} onChange={(event) => setForm((prev) => ({ ...prev, capitalisationDate: event.target.value }))} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">Useful Life</span><input className="tracker-form-control" type="number" step="0.01" value={form.usefulLife} onChange={(event) => setForm((prev) => ({ ...prev, usefulLife: event.target.value }))} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">Residual %</span><input className="tracker-form-control" type="number" step="0.01" min="0" value={form.residualRatePercent} onChange={(event) => setForm((prev) => ({ ...prev, residualRatePercent: event.target.value }))} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">Depreciation Method</span><select className="tracker-form-control" value={form.depreciationMethod} onChange={(event) => setForm((prev) => ({ ...prev, depreciationMethod: event.target.value }))}><option value="SLM">SLM</option><option value="WDV">WDV</option></select></label>
                    <label className="tracker-field"><span className="tracker-field-label">Depreciation Rate (%)</span><input className="tracker-form-control" type="number" step="0.01" value={form.depreciationRate} onChange={(event) => setForm((prev) => ({ ...prev, depreciationRate: event.target.value }))} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">Residual Value</span><input className="tracker-form-control" type="number" step="0.01" value={form.residualValue} onChange={(event) => setForm((prev) => ({ ...prev, residualValue: event.target.value }))} /></label>
                  </div>
                </section>

                <section className="tracker-form-section">
                  <div className="tracker-form-section-head">
                    <h3>Disposal / Status</h3>
                  </div>
                  <div className="tracker-form-grid">
                    <label className="tracker-field"><span className="tracker-field-label">Status</span><select className="tracker-form-control" value={form.status} onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value }))}><option value="Active">Active</option><option value="Under Repair">Under Repair</option><option value="Disposed">Disposed</option></select></label>
                    <label className="tracker-field"><span className="tracker-field-label">Disposal Date</span><input className="tracker-form-control" type="date" value={form.disposalDate} onChange={(event) => setForm((prev) => ({ ...prev, disposalDate: event.target.value }))} disabled={form.status !== "Disposed"} /></label>
                    <label className="tracker-field"><span className="tracker-field-label">Sale Value</span><input className="tracker-form-control" type="number" step="0.01" min="0" value={form.saleValue} onChange={(event) => setForm((prev) => ({ ...prev, saleValue: event.target.value }))} disabled={form.status !== "Disposed"} /></label>
                  </div>
                </section>

                <section className="tracker-form-section">
                  <div className="tracker-form-section-head">
                    <h3>Attachment</h3>
                  </div>
                  <div className="tracker-form-grid">
                    <label className="tracker-field tracker-field--full">
                      <span className="tracker-field-label">Attachment</span>
                      <div className="tracker-upload-box">
                        <input className="tracker-form-control tracker-file-control" type="file" onChange={(event) => setForm((prev) => ({ ...prev, attachment: event.target.files?.[0] || null }))} />
                        <span className="tracker-upload-name">{form.attachment?.name || "No file chosen"}</span>
                      </div>
                    </label>
                  </div>
                </section>
              </div>
              <div className="tracker-modal-footer">
                <div className="tracker-modal-actions">
                  <button type="button" className="outline-btn" onClick={() => setIsModalOpen(false)}><XCircle size={16} />Cancel</button>
                  <button type="submit" className="primary-btn module-submit-btn" disabled={isSaving || isEntityMissing}><Save size={16} />{isSaving ? "Saving..." : editingId ? "Update Asset" : "Add Asset"}</button>
                </div>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {deleteId && (
        <div className="modal-overlay" onClick={() => setDeleteId("")}>
          <div className="modal-card modal-confirm-card" onClick={(event) => event.stopPropagation()}>
            <h2>Confirm Delete</h2>
            <p className="muted">Are you sure you want to delete this asset? This action cannot be undone.</p>
            <div className="form-actions confirm-actions">
              <button type="button" className="primary-btn delete-profile-btn" onClick={() => void confirmDelete()}>Delete</button>
              <button type="button" className="outline-btn" onClick={() => setDeleteId("")}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {isExportModalOpen && (
        <div className="modal-overlay" onClick={() => setIsExportModalOpen(false)}>
          <div className="modal-card modal-confirm-card" onClick={(event) => event.stopPropagation()}>
            <h2>{exportIntent === "template" ? "Download Template" : "Export File"}</h2>
            <p className="muted">Choose file format for download.</p>
            <div className="import-options-list">
              {EXPORT_OPTIONS.map((option) => (
                <label key={option.value} className={`import-option ${exportFormat === option.value ? "selected" : ""}`}>
                  <input type="radio" name="export-format-fixed-assets" value={option.value} checked={exportFormat === option.value} onChange={() => setExportFormat(option.value)} />
                  <div><strong>{option.label}</strong></div>
                </label>
              ))}
            </div>
            <div className="form-actions confirm-actions">
              <button
                type="button"
                className="primary-btn"
                disabled={!exportFormat}
                onClick={async () => {
                  try {
                    if (exportIntent === "template") await downloadTemplateFile();
                    else await downloadExportFile();
                    setIsExportModalOpen(false);
                  } catch (requestError) {
                    setError(requestError instanceof Error ? requestError.message : "Export failed.");
                  }
                }}
              >
                Download
              </button>
              <button type="button" className="outline-btn" onClick={() => setIsExportModalOpen(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
