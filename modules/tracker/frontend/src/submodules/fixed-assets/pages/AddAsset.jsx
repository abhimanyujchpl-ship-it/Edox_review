import { Download, FileUp, Plus, Save, Upload, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import "../../rent/tracker-rent.css";
import {
  getSelectedTrackerEntityId,
  subscribeTrackerEntityChange
} from "../../common/trackerEntity.js";
import {
  createAssetEntry,
  createCostCentreMaster,
  createLocationMaster,
  createVendorMaster,
  getAssetEntryMasters
} from "../asset-data-entry/assetDataEntryApi.js";
import {
  buildCsvTemplate,
  normalizeUploadRow,
  parseUploadSpreadsheet,
  validateUploadRow
} from "../asset-data-entry/assetUploadUtils.js";

const ENTITY_REQUIRED_MESSAGE = "Please select an entity to continue";

function toNumber(value, fallback = 0) {
  const numeric = Number(String(value || "").replace(/,/g, "").trim());
  return Number.isFinite(numeric) ? numeric : fallback;
}

function toInteger(value, fallback = 0) {
  const numeric = Number.parseInt(String(value || "").trim(), 10);
  return Number.isInteger(numeric) ? numeric : fallback;
}

function normalizeDate(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) return raw;
  const dmy = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (!dmy) return raw;
  const day = dmy[1].padStart(2, "0");
  const month = dmy[2].padStart(2, "0");
  const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
  return `${year}-${month}-${day}`;
}

function toDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read attachment file"));
    reader.readAsDataURL(file);
  });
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

function emptyManualForm() {
  return {
    vendorCodeMode: "AUTO",
    vendorId: "",
    vendorCode: "",
    vendorName: "",
    accountDate: "",
    capitalisedDate: "",
    categoryId: "",
    subCategoryId: "",
    invoiceNo: "",
    invoiceDate: "",
    taxableAmount: "",
    gstAmount: "",
    invoiceValue: "",
    depreciableBase: "WITH_GST",
    locationId: "",
    locationName: "",
    costCentreId: "",
    costCentreName: "",
    usefulLifeMonths: "",
    depreciationMethod: "SLM",
    assetCode: "",
    assetLedgerName: "",
    remarks: "",
    isAssetSold: false,
    saleDate: "",
    attachments: []
  };
}

function buildManualPayload(form, group, item, entityId) {
  const taxableAmount = toNumber(form.taxableAmount, 0);
  const gstAmount = toNumber(form.gstAmount, 0);
  const invoiceValue = form.invoiceValue === ""
    ? taxableAmount + gstAmount
    : toNumber(form.invoiceValue, taxableAmount + gstAmount);
  const depreciableBase = String(form.depreciableBase || "WITH_GST").trim().toUpperCase() === "WITHOUT_GST"
    ? "WITHOUT_GST"
    : "WITH_GST";
  const depreciableCost = depreciableBase === "WITH_GST" ? invoiceValue : taxableAmount;
  const usefulLifeMonths = toInteger(form.usefulLifeMonths, 0);
  const usefulLifeYears = usefulLifeMonths > 0 ? Number((usefulLifeMonths / 12).toFixed(4)) : 0;
  const accountDate = normalizeDate(form.accountDate || form.capitalisedDate || form.invoiceDate);
  const capitalisedDate = normalizeDate(form.capitalisedDate || form.accountDate || form.invoiceDate);
  const saleDate = form.isAssetSold ? normalizeDate(form.saleDate) : "";

  return {
    entity_id: entityId,
    uploadMode: "MANUAL",
    vendorCodeMode: form.vendorCodeMode || "AUTO",
    vendorCode: form.vendorCode,
    vendorName: form.vendorName,
    supplier: form.vendorName,
    accountDate,
    capitalisedDate,
    capitalisationDate: capitalisedDate,
    category: group?.groupName || "",
    assetCategoryId: group?.id || "",
    categoryId: group?.id || "",
    subCategory: item?.itemName || "",
    subCategoryId: item?.id || "",
    invoiceNo: form.invoiceNo,
    invoiceDate: normalizeDate(form.invoiceDate),
    taxableAmount,
    gstAmount,
    invoiceValue,
    depreciableBase,
    cost: depreciableCost,
    gst: gstAmount,
    totalValue: invoiceValue,
    locationId: form.locationId || "",
    location: form.locationName || "",
    costCentreId: form.costCentreId || "",
    costCentreName: form.costCentreName || "",
    usefulLifeMonths,
    usefulLife: usefulLifeYears,
    depreciationMethod: form.depreciationMethod || "SLM",
    depreciation_method: form.depreciationMethod || "SLM",
    assetCode: form.assetCode,
    assetLedgerName: form.assetLedgerName,
    remarks: form.remarks,
    notes: form.remarks,
    isAssetSold: Boolean(form.isAssetSold),
    saleDate,
    disposalDate: saleDate,
    saleValue: 0,
    status: "Active"
  };
}

function buildUploadPayload(row, groups, items, entityId) {
  const group = groups.find(
    (entry) => String(entry.groupName || "").trim().toLowerCase() === String(row.category || "").trim().toLowerCase()
  ) || null;
  const relatedItems = group
    ? items.filter((entry) => String(entry.groupId) === String(group.id))
    : [];
  const item = relatedItems.find(
    (entry) => String(entry.itemName || "").trim().toLowerCase() === String(row.subCategory || "").trim().toLowerCase()
  ) || null;
  const usefulLifeMonths = toInteger(row.usefulLifeMonths, 0);
  const usefulLifeYears = usefulLifeMonths > 0 ? Number((usefulLifeMonths / 12).toFixed(4)) : 0;
  const depreciableBase = String(row.depreciableBase || "WITH_GST").trim().toUpperCase() === "WITHOUT_GST"
    ? "WITHOUT_GST"
    : "WITH_GST";
  const invoiceValue = toNumber(row.invoiceValue, toNumber(row.taxableAmount, 0) + toNumber(row.gstAmount, 0));
  const depreciableCost = depreciableBase === "WITH_GST" ? invoiceValue : toNumber(row.taxableAmount, 0);

  return {
    entity_id: entityId,
    uploadMode: "UPLOAD",
    vendorCodeMode: row.vendorCodeMode || "AUTO",
    vendorCode: row.vendorCode,
    vendorName: row.vendorName,
    supplier: row.vendorName,
    accountDate: normalizeDate(row.accountDate || row.capitalisedDate || row.invoiceDate),
    capitalisedDate: normalizeDate(row.capitalisedDate || row.accountDate || row.invoiceDate),
    capitalisationDate: normalizeDate(row.capitalisedDate || row.accountDate || row.invoiceDate),
    category: row.category,
    assetCategoryId: group?.id || "",
    categoryId: group?.id || "",
    subCategory: row.subCategory,
    subCategoryId: item?.id || "",
    invoiceNo: row.invoiceNo,
    invoiceDate: normalizeDate(row.invoiceDate),
    taxableAmount: toNumber(row.taxableAmount, 0),
    gstAmount: toNumber(row.gstAmount, 0),
    invoiceValue,
    depreciableBase,
    cost: depreciableCost,
    gst: toNumber(row.gstAmount, 0),
    totalValue: toNumber(row.invoiceValue, toNumber(row.taxableAmount, 0) + toNumber(row.gstAmount, 0)),
    location: row.locationName,
    costCentreName: row.costCentreName,
    usefulLifeMonths,
    usefulLife: usefulLifeYears,
    depreciationMethod: row.depreciationMethod || "SLM",
    depreciation_method: row.depreciationMethod || "SLM",
    assetCode: row.assetCode,
    assetLedgerName: row.assetLedgerName,
    remarks: row.remarks,
    notes: row.remarks,
    isAssetSold: Boolean(row.isAssetSold),
    saleDate: row.isAssetSold ? normalizeDate(row.saleDate) : "",
    disposalDate: row.isAssetSold ? normalizeDate(row.saleDate) : "",
    saleValue: 0,
    attachmentUrls: row.attachmentUrls,
    attachment_urls: row.attachmentUrls,
    status: "Active"
  };
}

export default function AddAsset() {
  const navigate = useNavigate();
  const [entryMode, setEntryMode] = useState("MANUAL");
  const [selectedEntityId, setSelectedEntityId] = useState(() => getSelectedTrackerEntityId());
  const [loadingMasters, setLoadingMasters] = useState(false);
  const [masterError, setMasterError] = useState("");
  const [groups, setGroups] = useState([]);
  const [items, setItems] = useState([]);
  const [usefulLives, setUsefulLives] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [locations, setLocations] = useState([]);
  const [costCentres, setCostCentres] = useState([]);
  const [form, setForm] = useState(emptyManualForm);
  const [savingManual, setSavingManual] = useState(false);
  const [manualError, setManualError] = useState("");
  const [manualMessage, setManualMessage] = useState("");
  const [newVendorName, setNewVendorName] = useState("");
  const [newVendorCode, setNewVendorCode] = useState("");
  const [newLocationName, setNewLocationName] = useState("");
  const [newCostCentreName, setNewCostCentreName] = useState("");
  const [isCreatingVendor, setIsCreatingVendor] = useState(false);
  const [isCreatingLocation, setIsCreatingLocation] = useState(false);
  const [isCreatingCostCentre, setIsCreatingCostCentre] = useState(false);
  const [uploadFileName, setUploadFileName] = useState("");
  const [uploadRows, setUploadRows] = useState([]);
  const [uploadError, setUploadError] = useState("");
  const [uploadSummary, setUploadSummary] = useState("");
  const [uploading, setUploading] = useState(false);
  const isEntityMissing = !selectedEntityId;

  const selectedGroup = useMemo(
    () => groups.find((group) => String(group.id) === String(form.categoryId)) || null,
    [form.categoryId, groups]
  );
  const filteredItems = useMemo(
    () => items.filter((item) => String(item.groupId) === String(form.categoryId)),
    [items, form.categoryId]
  );
  const selectedItem = useMemo(
    () => filteredItems.find((item) => String(item.id) === String(form.subCategoryId)) || null,
    [filteredItems, form.subCategoryId]
  );

  useEffect(() => subscribeTrackerEntityChange((id) => setSelectedEntityId(id)), []);

  async function loadMasters(entityId) {
    if (!entityId) {
      setGroups([]);
      setItems([]);
      setUsefulLives([]);
      setVendors([]);
      setLocations([]);
      setCostCentres([]);
      return;
    }
    setLoadingMasters(true);
    setMasterError("");
    try {
      const masters = await getAssetEntryMasters(entityId);
      setGroups(masters.groups);
      setItems(masters.items);
      setUsefulLives(masters.usefulLives);
      setVendors(masters.vendors);
      setLocations(masters.locations);
      setCostCentres(masters.costCentres);
    } catch (error) {
      setMasterError(error instanceof Error ? error.message : "Failed to load asset entry masters.");
    } finally {
      setLoadingMasters(false);
    }
  }

  useEffect(() => {
    if (!selectedEntityId) {
      setMasterError(ENTITY_REQUIRED_MESSAGE);
      return;
    }
    void loadMasters(selectedEntityId);
  }, [selectedEntityId]);

  useEffect(() => {
    if (!selectedGroup) return;
    const categoryName = String(selectedGroup.groupName || "").trim().toLowerCase();
    const subCategoryName = String(selectedItem?.itemName || "").trim().toLowerCase();
    const match = usefulLives.find((entry) => {
      const name = String(entry.name || "").trim().toLowerCase();
      if (!name) return false;
      if (!name.includes(categoryName)) return false;
      if (subCategoryName && !name.includes(subCategoryName)) return false;
      return true;
    });
    if (!match) return;
    const months = Number.isFinite(Number(match.usefulLife))
      ? Math.round(Number(match.usefulLife) * 12)
      : 0;
    setForm((prev) => ({
      ...prev,
      usefulLifeMonths: months > 0 ? String(months) : prev.usefulLifeMonths,
      depreciationMethod: String(prev.depreciationMethod || "SLM").toUpperCase() === "WDV" ? "WDV" : "SLM"
    }));
  }, [selectedGroup, selectedItem, usefulLives]);

  function updateManualField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function onVendorSelect(vendorId) {
    const selected = vendors.find((vendor) => String(vendor.id) === String(vendorId));
    setForm((prev) => ({
      ...prev,
      vendorId,
      vendorCodeMode: "AUTO",
      vendorCode: selected?.vendorCode || "",
      vendorName: selected?.vendorName || ""
    }));
  }

  async function handleCreateVendor() {
    if (!selectedEntityId) {
      setManualError(ENTITY_REQUIRED_MESSAGE);
      return;
    }
    const vendorName = String(newVendorName || "").trim();
    const vendorCode = String(newVendorCode || "").trim();
    if (!vendorName && !vendorCode) {
      setManualError("Vendor name or vendor code is required.");
      return;
    }
    setIsCreatingVendor(true);
    setManualError("");
    try {
      const response = await createVendorMaster({
        vendorName,
        vendorCode,
        vendorCodeMode: vendorCode ? "MANUAL" : "AUTO",
        entity_id: selectedEntityId
      }, selectedEntityId);
      const created = response?.data || response;
      await loadMasters(selectedEntityId);
      setForm((prev) => ({
        ...prev,
        vendorCodeMode: vendorCode ? "MANUAL" : "AUTO",
        vendorCode: created?.vendorCode || vendorCode,
        vendorName: created?.vendorName || vendorName
      }));
      setNewVendorName("");
      setNewVendorCode("");
    } catch (error) {
      setManualError(error instanceof Error ? error.message : "Failed to create vendor.");
    } finally {
      setIsCreatingVendor(false);
    }
  }

  async function handleCreateLocation() {
    if (!selectedEntityId) {
      setManualError(ENTITY_REQUIRED_MESSAGE);
      return;
    }
    const locationName = String(newLocationName || "").trim();
    if (!locationName) {
      setManualError("Location name is required.");
      return;
    }
    setIsCreatingLocation(true);
    setManualError("");
    try {
      const response = await createLocationMaster({ locationName, entity_id: selectedEntityId }, selectedEntityId);
      const created = response?.data || response;
      await loadMasters(selectedEntityId);
      setForm((prev) => ({
        ...prev,
        locationId: created?.id || "",
        locationName: created?.locationName || locationName
      }));
      setNewLocationName("");
    } catch (error) {
      setManualError(error instanceof Error ? error.message : "Failed to create location.");
    } finally {
      setIsCreatingLocation(false);
    }
  }

  async function handleCreateCostCentre() {
    if (!selectedEntityId) {
      setManualError(ENTITY_REQUIRED_MESSAGE);
      return;
    }
    const costCentreName = String(newCostCentreName || "").trim();
    if (!costCentreName) {
      setManualError("Cost centre name is required.");
      return;
    }
    setIsCreatingCostCentre(true);
    setManualError("");
    try {
      const response = await createCostCentreMaster({ costCentreName, entity_id: selectedEntityId }, selectedEntityId);
      const created = response?.data || response;
      await loadMasters(selectedEntityId);
      setForm((prev) => ({
        ...prev,
        costCentreId: created?.id || "",
        costCentreName: created?.costCentreName || costCentreName
      }));
      setNewCostCentreName("");
    } catch (error) {
      setManualError(error instanceof Error ? error.message : "Failed to create cost centre.");
    } finally {
      setIsCreatingCostCentre(false);
    }
  }

  async function submitManual(event) {
    event.preventDefault();
    if (!selectedEntityId) {
      setManualError(ENTITY_REQUIRED_MESSAGE);
      return;
    }
    if (!form.vendorName.trim()) {
      setManualError("Vendor name is required.");
      return;
    }
    if (!selectedGroup) {
      setManualError("Asset category is required.");
      return;
    }
    if (!form.invoiceNo.trim()) {
      setManualError("Invoice number is required.");
      return;
    }

    setSavingManual(true);
    setManualError("");
    setManualMessage("");
    try {
      const payload = buildManualPayload(form, selectedGroup, selectedItem, selectedEntityId);
      if (Array.isArray(form.attachments) && form.attachments.length > 0) {
        const attachments = await Promise.all(
          form.attachments.map(async (file, index) => ({
            id: `${Date.now()}-${index + 1}`,
            filename: file.name || `attachment-${index + 1}`,
            file_url: await toDataUrl(file)
          }))
        );
        payload.attachments = attachments;
      }
      await createAssetEntry(payload, selectedEntityId);
      setManualMessage("Asset data entry saved successfully.");
      setForm(emptyManualForm());
      await loadMasters(selectedEntityId);
    } catch (error) {
      setManualError(error instanceof Error ? error.message : "Failed to save asset data entry.");
    } finally {
      setSavingManual(false);
    }
  }

  function downloadUploadTemplate() {
    downloadTextFile("asset-data-entry-template.csv", buildCsvTemplate(), "text/csv;charset=utf-8;");
  }

  async function handleUploadFileChange(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!selectedEntityId) {
      setUploadError(ENTITY_REQUIRED_MESSAGE);
      return;
    }
    setUploadError("");
    setUploadSummary("");
    setUploadFileName(file.name);
    try {
      const parsedRows = await parseUploadSpreadsheet(file);
      const normalizedRows = parsedRows.map((raw, index) => {
        const row = normalizeUploadRow(raw, index + 2);
        return {
          ...row,
          errors: validateUploadRow(row),
          status: "PENDING",
          message: ""
        };
      });
      setUploadRows(normalizedRows);
    } catch (error) {
      setUploadRows([]);
      setUploadError(error instanceof Error ? error.message : "Failed to parse upload file.");
    }
  }

  async function submitUploadRows() {
    if (!selectedEntityId) {
      setUploadError(ENTITY_REQUIRED_MESSAGE);
      return;
    }
    if (!uploadRows.length) {
      setUploadError("Please choose an Excel/CSV file with rows to upload.");
      return;
    }
    setUploading(true);
    setUploadError("");
    setUploadSummary("");

    let successCount = 0;
    let failedCount = 0;
    let skippedCount = 0;
    const nextRows = [...uploadRows];

    for (let index = 0; index < nextRows.length; index += 1) {
      const row = nextRows[index];
      if (row.errors.length) {
        nextRows[index] = { ...row, status: "SKIPPED", message: "Skipped due to validation errors." };
        skippedCount += 1;
        continue;
      }

      const payload = buildUploadPayload(row, groups, items, selectedEntityId);
      try {
        await createAssetEntry(payload, selectedEntityId);
        nextRows[index] = { ...row, status: "SUCCESS", message: "Created" };
        successCount += 1;
      } catch (error) {
        nextRows[index] = {
          ...row,
          status: "FAILED",
          message: error instanceof Error ? error.message : "Upload failed."
        };
        failedCount += 1;
      }
    }

    setUploadRows(nextRows);
    setUploadSummary(`Upload completed. Success: ${successCount}, Failed: ${failedCount}, Skipped: ${skippedCount}.`);
    setUploading(false);
    await loadMasters(selectedEntityId);
  }

  const uploadPreviewRows = useMemo(() => uploadRows.slice(0, 50), [uploadRows]);

  return (
    <main className="content-area">
      <section className="panel-card">
        <div className="section-head">
          <h1>Asset Data Entry</h1>
          <p className="muted">Create fixed asset additions via manual form or Excel/CSV upload.</p>
        </div>

        <div className="row-actions" style={{ marginBottom: 12 }}>
          <button
            type="button"
            className={entryMode === "MANUAL" ? "primary-btn" : "outline-btn"}
            onClick={() => setEntryMode("MANUAL")}
          >
            Manual Entry
          </button>
          <button
            type="button"
            className={entryMode === "UPLOAD" ? "primary-btn" : "outline-btn"}
            onClick={() => setEntryMode("UPLOAD")}
          >
            Upload (Excel/CSV)
          </button>
        </div>

        {isEntityMissing ? <p className="status error">{ENTITY_REQUIRED_MESSAGE}</p> : null}
        {loadingMasters ? <p className="status info">Loading asset entry masters...</p> : null}
        {masterError ? <p className="status error">{masterError}</p> : null}

        <div className="module-form-grid" style={{ marginBottom: 16 }}>
          <label>
            <span className="label-title">Entity (Auto-selected)</span>
            <input value={selectedEntityId || ""} readOnly />
          </label>
        </div>

        {entryMode === "MANUAL" ? (
          <form className="stack-form" onSubmit={submitManual}>
            <div className="section-head"><h2>Vendor</h2></div>
            <div className="module-form-grid">
              <label>
                <span className="label-title">Vendor (Master)</span>
                <select value={form.vendorId} onChange={(event) => onVendorSelect(event.target.value)}>
                  <option value="">Select vendor (optional)</option>
                  {vendors.map((vendor) => (
                    <option key={vendor.id} value={vendor.id}>
                      {vendor.vendorName} ({vendor.vendorCode})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="label-title">Vendor Code Mode</span>
                <select
                  value={form.vendorCodeMode}
                  onChange={(event) => updateManualField("vendorCodeMode", event.target.value)}
                >
                  <option value="AUTO">System Generated</option>
                  <option value="MANUAL">Manual</option>
                </select>
              </label>
              <label>
                <span className="label-title">Vendor Code</span>
                <input
                  value={form.vendorCode}
                  onChange={(event) => updateManualField("vendorCode", event.target.value.toUpperCase())}
                  readOnly={form.vendorCodeMode === "AUTO" && !!form.vendorId}
                />
              </label>
              <label>
                <span className="label-title">Vendor Name</span>
                <input
                  value={form.vendorName}
                  onChange={(event) => updateManualField("vendorName", event.target.value)}
                  required
                />
              </label>
            </div>

            <div className="row-actions" style={{ marginBottom: 12 }}>
              <input
                className="tracker-form-control"
                placeholder="New vendor name"
                value={newVendorName}
                onChange={(event) => setNewVendorName(event.target.value)}
              />
              <input
                className="tracker-form-control"
                placeholder="New vendor code (optional)"
                value={newVendorCode}
                onChange={(event) => setNewVendorCode(event.target.value.toUpperCase())}
              />
              <button type="button" className="outline-btn" onClick={handleCreateVendor} disabled={isCreatingVendor}>
                <Plus size={16} />
                {isCreatingVendor ? "Creating..." : "Create Vendor"}
              </button>
            </div>

            <div className="section-head"><h2>Asset & Invoice Details</h2></div>
            <div className="module-form-grid">
              <label>
                <span className="label-title">Asset Category</span>
                <select
                  value={form.categoryId}
                  onChange={(event) => {
                    updateManualField("categoryId", event.target.value);
                    updateManualField("subCategoryId", "");
                  }}
                  required
                >
                  <option value="">Select category</option>
                  {groups.map((group) => (
                    <option key={group.id} value={group.id}>{group.groupName || "-"}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="label-title">Asset Sub Category</span>
                <select
                  value={form.subCategoryId}
                  onChange={(event) => updateManualField("subCategoryId", event.target.value)}
                >
                  <option value="">{form.categoryId ? "Select sub category" : "Select category first"}</option>
                  {filteredItems.map((item) => (
                    <option key={item.id} value={item.id}>{item.itemName || "-"}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="label-title">Account Date</span>
                <input type="date" value={form.accountDate} onChange={(event) => updateManualField("accountDate", event.target.value)} required />
              </label>
              <label>
                <span className="label-title">Capitalised Date</span>
                <input type="date" value={form.capitalisedDate} onChange={(event) => updateManualField("capitalisedDate", event.target.value)} required />
              </label>
              <label>
                <span className="label-title">Invoice Number</span>
                <input value={form.invoiceNo} onChange={(event) => updateManualField("invoiceNo", event.target.value)} required />
              </label>
              <label>
                <span className="label-title">Invoice Date</span>
                <input type="date" value={form.invoiceDate} onChange={(event) => updateManualField("invoiceDate", event.target.value)} required />
              </label>
              <label>
                <span className="label-title">Taxable Amount</span>
                <input type="number" step="0.01" value={form.taxableAmount} onChange={(event) => updateManualField("taxableAmount", event.target.value)} required />
              </label>
              <label>
                <span className="label-title">GST Amount</span>
                <input type="number" step="0.01" value={form.gstAmount} onChange={(event) => updateManualField("gstAmount", event.target.value)} required />
              </label>
              <label>
                <span className="label-title">Invoice Value</span>
                <input type="number" step="0.01" value={form.invoiceValue} onChange={(event) => updateManualField("invoiceValue", event.target.value)} placeholder="Auto = Taxable + GST" />
              </label>
              <label>
                <span className="label-title">Depreciable Base</span>
                <select
                  value={form.depreciableBase}
                  onChange={(event) => updateManualField("depreciableBase", event.target.value)}
                >
                  <option value="WITH_GST">With GST</option>
                  <option value="WITHOUT_GST">Without GST</option>
                </select>
              </label>
              <label>
                <span className="label-title">Asset Code (Optional)</span>
                <input value={form.assetCode} onChange={(event) => updateManualField("assetCode", event.target.value)} placeholder="Auto-generated if blank" />
              </label>
              <label>
                <span className="label-title">Asset Ledger Name</span>
                <input value={form.assetLedgerName} onChange={(event) => updateManualField("assetLedgerName", event.target.value)} />
              </label>
            </div>

            <div className="section-head"><h2>Tagging & Depreciation</h2></div>
            <div className="module-form-grid">
              <label>
                <span className="label-title">Location</span>
                <select
                  value={form.locationId}
                  onChange={(event) => {
                    const selected = locations.find((item) => String(item.id) === String(event.target.value));
                    setForm((prev) => ({ ...prev, locationId: event.target.value, locationName: selected?.locationName || "" }));
                  }}
                >
                  <option value="">Select location</option>
                  {locations.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.locationName}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="label-title">Location Name (Manual)</span>
                <input
                  value={form.locationName}
                  onChange={(event) => updateManualField("locationName", event.target.value)}
                  placeholder="Used if location not selected"
                />
              </label>
              <label>
                <span className="label-title">Cost Centre</span>
                <select
                  value={form.costCentreId}
                  onChange={(event) => {
                    const selected = costCentres.find((item) => String(item.id) === String(event.target.value));
                    setForm((prev) => ({ ...prev, costCentreId: event.target.value, costCentreName: selected?.costCentreName || "" }));
                  }}
                >
                  <option value="">Select cost centre</option>
                  {costCentres.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.costCentreName}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="label-title">Cost Centre Name (Manual)</span>
                <input
                  value={form.costCentreName}
                  onChange={(event) => updateManualField("costCentreName", event.target.value)}
                  placeholder="Used if cost centre not selected"
                />
              </label>
              <label>
                <span className="label-title">Useful Life (Months)</span>
                <input type="number" value={form.usefulLifeMonths} onChange={(event) => updateManualField("usefulLifeMonths", event.target.value)} />
              </label>
              <label>
                <span className="label-title">Depreciation Method</span>
                <select value={form.depreciationMethod} onChange={(event) => updateManualField("depreciationMethod", event.target.value)}>
                  <option value="SLM">SLM</option>
                  <option value="WDV">WDV</option>
                </select>
              </label>
            </div>

            <div className="row-actions" style={{ marginBottom: 12 }}>
              <input
                className="tracker-form-control"
                placeholder="New location name"
                value={newLocationName}
                onChange={(event) => setNewLocationName(event.target.value)}
              />
              <button type="button" className="outline-btn" onClick={handleCreateLocation} disabled={isCreatingLocation}>
                <Plus size={16} />
                {isCreatingLocation ? "Creating..." : "Create Location"}
              </button>
              <input
                className="tracker-form-control"
                placeholder="New cost centre name"
                value={newCostCentreName}
                onChange={(event) => setNewCostCentreName(event.target.value)}
              />
              <button type="button" className="outline-btn" onClick={handleCreateCostCentre} disabled={isCreatingCostCentre}>
                <Plus size={16} />
                {isCreatingCostCentre ? "Creating..." : "Create Cost Centre"}
              </button>
            </div>

            <div className="section-head"><h2>Tracking & Attachments</h2></div>
            <div className="module-form-grid">
              <label>
                <span className="label-title">Is Asset Sold?</span>
                <select
                  value={form.isAssetSold ? "YES" : "NO"}
                  onChange={(event) => updateManualField("isAssetSold", event.target.value === "YES")}
                >
                  <option value="NO">No</option>
                  <option value="YES">Yes</option>
                </select>
              </label>
              <label>
                <span className="label-title">Sale Date</span>
                <input type="date" value={form.saleDate} onChange={(event) => updateManualField("saleDate", event.target.value)} disabled={!form.isAssetSold} />
              </label>
              <label>
                <span className="label-title">Remarks</span>
                <input value={form.remarks} onChange={(event) => updateManualField("remarks", event.target.value)} />
              </label>
              <label>
                <span className="label-title">Attachments</span>
                <input
                  type="file"
                  multiple
                  accept=".pdf,.png,.jpg,.jpeg"
                  onChange={(event) => updateManualField("attachments", Array.from(event.target.files || []))}
                />
              </label>
            </div>

            {Array.isArray(form.attachments) && form.attachments.length > 0 ? (
              <p className="muted">{form.attachments.length} attachment(s) selected.</p>
            ) : null}

            <div className="form-actions">
              <button type="submit" className="primary-btn module-submit-btn" disabled={savingManual || isEntityMissing}>
                <Save size={16} />
                {savingManual ? "Saving..." : "Save Asset Data Entry"}
              </button>
              <button type="button" className="outline-btn" onClick={() => navigate("/module/tracker/fixed-assets/register")} disabled={savingManual}>
                <XCircle size={16} />
                Cancel
              </button>
            </div>
            {manualError ? <p className="status error">{manualError}</p> : null}
            {manualMessage ? <p className="status success">{manualMessage}</p> : null}
          </form>
        ) : (
          <section className="stack-form">
            <div className="section-head">
              <h2>Upload Asset Additions</h2>
              <p className="muted">Each row is validated independently and saved as a separate asset line.</p>
            </div>
            <div className="row-actions" style={{ marginBottom: 12 }}>
              <button type="button" className="outline-btn" onClick={downloadUploadTemplate}>
                <Download size={16} />
                Download Template
              </button>
              <label className="primary-btn module-submit-btn" style={{ cursor: "pointer" }}>
                <FileUp size={16} />
                Choose Excel/CSV
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  style={{ display: "none" }}
                  onChange={handleUploadFileChange}
                />
              </label>
              <button type="button" className="primary-btn module-submit-btn" onClick={submitUploadRows} disabled={uploading || isEntityMissing || !uploadRows.length}>
                <Upload size={16} />
                {uploading ? "Uploading..." : "Submit Upload"}
              </button>
            </div>

            {uploadFileName ? <p className="muted">Selected file: {uploadFileName}</p> : null}
            {uploadError ? <p className="status error">{uploadError}</p> : null}
            {uploadSummary ? <p className="status success">{uploadSummary}</p> : null}

            {uploadRows.length ? (
              <div className="records-table-wrapper" style={{ maxHeight: 420, overflow: "auto" }}>
                <table className="records-table">
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Vendor</th>
                      <th>Category</th>
                      <th>Invoice No</th>
                      <th>Invoice Value</th>
                      <th>Status</th>
                      <th>Validation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {uploadPreviewRows.map((row) => (
                      <tr key={`upload-row-${row.rowNumber}`}>
                        <td>{row.rowNumber}</td>
                        <td>{row.vendorName || "-"}</td>
                        <td>{row.category || "-"}</td>
                        <td>{row.invoiceNo || "-"}</td>
                        <td>{toNumber(row.invoiceValue, 0).toFixed(2)}</td>
                        <td>{row.status}</td>
                        <td>{row.errors.length ? row.errors.join(" | ") : (row.message || "OK")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {uploadRows.length > 50 ? <p className="muted">Preview limited to first 50 rows.</p> : null}
              </div>
            ) : null}
          </section>
        )}
      </section>
    </main>
  );
}
