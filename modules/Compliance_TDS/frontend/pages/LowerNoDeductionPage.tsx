import { useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";

type ValidationStatus = "pending" | "valid" | "invalid" | "processing";
type ValidityStatus = "active" | "expired" | "unknown";

type DeducteeOption = {
  id: number;
  name: string;
  pan: string;
};

type CertificateRow = {
  local_id: string;
  id?: number;
  deductee_id: number | null;
  deductee_name: string;
  pan: string;
  financial_year: string;
  certificate_number: string;
  validation_status: ValidationStatus;
  validity_status: ValidityStatus;
  remarks: string;
  errors: string[];
  dirty: boolean;
};

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const FY_REGEX = /^\d{4}-\d{2}$/;
const FINANCIAL_YEAR_OPTIONS = buildFinancialYearOptions(2025, 12);

function buildFinancialYearOptions(startYear: number, count: number): string[] {
  const options: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const start = startYear + i;
    const end = (start + 1) % 100;
    options.push(`${start}-${String(end).padStart(2, "0")}`);
  }
  return options;
}

function getSelectedEntityContext() {
  const id = Number(localStorage.getItem("selected_company_id") || "0");
  const name = localStorage.getItem("selected_company_name") || "Selected Entity";
  return { entityId: Number.isFinite(id) && id > 0 ? id : 0, entityName: name };
}

function localId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function isNotFoundError(error: any): boolean {
  const status = Number(error?.response?.status || 0);
  const detail = String(error?.response?.data?.detail || error?.message || "").toLowerCase();
  return status === 404 || detail === "notfound" || detail === "not found";
}

function normalizeStatus(value: unknown): ValidationStatus {
  const status = String(value || "").trim().toLowerCase();
  if (status === "valid" || status === "invalid" || status === "processing") return status;
  return "pending";
}

function normalizeValidityStatus(value: unknown): ValidityStatus {
  const status = String(value || "").trim().toLowerCase();
  if (status === "active" || status === "expired") return status;
  return "unknown";
}

function deriveValidityStatus(financialYear: string): ValidityStatus {
  const value = String(financialYear || "").trim();
  if (!FY_REGEX.test(value)) return "unknown";
  const startYear = Number(value.slice(0, 4));
  if (!Number.isInteger(startYear)) return "unknown";
  const now = new Date();
  const currentFyStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  if (startYear === currentFyStart) return "active";
  if (startYear < currentFyStart) return "expired";
  return "unknown";
}

function statusBadgeClass(status: ValidationStatus): string {
  if (status === "valid") return "border-emerald-200 bg-emerald-100 text-emerald-800";
  if (status === "invalid") return "border-rose-200 bg-rose-100 text-rose-800";
  if (status === "processing") return "border-sky-200 bg-sky-100 text-sky-800";
  return "border-amber-200 bg-amber-100 text-amber-800";
}

function validityBadgeClass(status: ValidityStatus): string {
  if (status === "active") return "border-emerald-200 bg-emerald-100 text-emerald-800";
  if (status === "expired") return "border-rose-200 bg-rose-100 text-rose-800";
  return "border-slate-200 bg-slate-100 text-slate-700";
}

export default function LowerNoDeductionPage() {
  const [entity, setEntity] = useState(getSelectedEntityContext());
  const [deductees, setDeductees] = useState<DeducteeOption[]>([]);
  const [rows, setRows] = useState<CertificateRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [validationFilter, setValidationFilter] = useState("");
  const [sortBy, setSortBy] = useState<keyof CertificateRow>("deductee_name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selectedFinancialYear, setSelectedFinancialYear] = useState<string>("2025-26");
  const [uploadSummary, setUploadSummary] = useState("");
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const [draft, setDraft] = useState({
    deductee_id: "",
    financial_year: "2025-26",
    certificate_number: "",
    remarks: "",
  });

  const selectedDraftDeductee = useMemo(() => {
    const id = Number(draft.deductee_id || 0);
    if (!id) return null;
    return deductees.find((item) => item.id === id) || null;
  }, [draft.deductee_id, deductees]);

  const deducteeMap = useMemo(() => {
    const map = new Map<number, DeducteeOption>();
    deductees.forEach((row) => map.set(row.id, row));
    return map;
  }, [deductees]);

  const deducteePanMap = useMemo(() => {
    const map = new Map<string, DeducteeOption>();
    deductees.forEach((row) => {
      const pan = String(row.pan || "").trim().toUpperCase();
      if (pan) map.set(pan, row);
    });
    return map;
  }, [deductees]);

  const deducteeNameMap = useMemo(() => {
    const grouped = new Map<string, DeducteeOption[]>();
    deductees.forEach((row) => {
      const key = String(row.name || "").trim().toLowerCase();
      if (!key) return;
      const existing = grouped.get(key) || [];
      existing.push(row);
      grouped.set(key, existing);
    });
    const unique = new Map<string, DeducteeOption>();
    grouped.forEach((list, key) => {
      if (list.length === 1) unique.set(key, list[0]);
    });
    return unique;
  }, [deductees]);

  const revalidateRows = (
    sourceRows: CertificateRow[],
    overrideMap?: Map<number, DeducteeOption>,
    overridePanMap?: Map<string, DeducteeOption>,
    overrideNameMap?: Map<string, DeducteeOption>,
  ): CertificateRow[] => {
    const effectiveDeducteeMap = overrideMap || deducteeMap;
    const effectivePanMap = overridePanMap || deducteePanMap;
    const effectiveNameMap = overrideNameMap || deducteeNameMap;
    const validated = sourceRows.map((row) => {
      const errors: string[] = [];
      const rowPan = String(row.pan || "").toUpperCase().trim();
      const rowName = String(row.deductee_name || "").trim().toLowerCase();
      const deducteeById = row.deductee_id ? effectiveDeducteeMap.get(row.deductee_id) : undefined;
      const deducteeByPan = !deducteeById && rowPan ? effectivePanMap.get(rowPan) : undefined;
      const deducteeByName = !deducteeById && !deducteeByPan && rowName ? effectiveNameMap.get(rowName) : undefined;
      const deductee = deducteeById || deducteeByPan || deducteeByName;
      const nextName = deductee?.name || row.deductee_name || "";
      const nextPan = (deductee?.pan || rowPan).toUpperCase().trim();
      const nextDeducteeId = deductee?.id || row.deductee_id || null;
      const fy = String(row.financial_year || "").trim();
      const cert = String(row.certificate_number || "").trim();

      if (!deductee) errors.push("Deductee not found in master");
      if (!nextPan || !PAN_REGEX.test(nextPan)) errors.push("Invalid PAN format");
      if (!fy || !FY_REGEX.test(fy)) errors.push("Financial Year should be YYYY-YY");
      if (fy && FY_REGEX.test(fy)) {
        const start = Number(fy.slice(0, 4));
        const end = Number(fy.slice(-2));
        if (Number.isFinite(start) && Number.isFinite(end) && end !== (start + 1) % 100) {
          errors.push("Financial Year is inconsistent");
        }
      }
      const selectedFy = String(selectedFinancialYear || "").trim();
      if (selectedFy && fy && fy !== selectedFy) {
        errors.push(`Financial Year must match selected FY ${selectedFy}`);
      }
      if (!cert) errors.push("Certificate Number is required");

      const nextStatus: ValidationStatus = errors.length
        ? "invalid"
        : row.validation_status === "valid" || row.validation_status === "processing"
          ? row.validation_status
          : "pending";

      return {
        ...row,
        deductee_id: nextDeducteeId,
        deductee_name: nextName,
        pan: nextPan,
        financial_year: fy,
        certificate_number: cert,
        validity_status: deriveValidityStatus(fy),
        validation_status: nextStatus,
        errors,
      };
    });

    const grouped = new Map<string, number[]>();
    validated.forEach((row, idx) => {
      if (!row.pan || !row.financial_year || !row.certificate_number) return;
      const key = `${row.pan}|${row.financial_year}|${row.certificate_number.toLowerCase()}`;
      const existing = grouped.get(key) || [];
      existing.push(idx);
      grouped.set(key, existing);
    });

    grouped.forEach((indexes) => {
      if (indexes.length < 2) return;
      indexes.forEach((idx) => {
        const row = validated[idx];
        if (!row.errors.includes("Duplicate row in current table")) {
          row.errors = [...row.errors, "Duplicate row in current table"];
        }
        row.validation_status = "invalid";
      });
    });

    return validated;
  };

  async function loadData(financialYearOverride?: string) {
    if (!entity.entityId) {
      setRows([]);
      setDeductees([]);
      return;
    }

    setLoading(true);
    setError("");
    setMessage("");
    const fyToLoad = financialYearOverride !== undefined ? financialYearOverride : selectedFinancialYear;
    try {
      const [deducteeResult, listResult] = await Promise.allSettled([
        tdsApi.listDeductees(entity.entityId),
        tdsApi.listLowerNoDeduction(entity.entityId, {
          page: 1,
          page_size: 1000,
          financial_year: fyToLoad || undefined,
        }),
      ]);

      const deducteeRes = deducteeResult.status === "fulfilled" ? deducteeResult.value : null;
      const listRes = listResult.status === "fulfilled" ? listResult.value : null;

      let deducteeSourceRows: any[] = Array.isArray(deducteeRes?.rows) ? deducteeRes.rows : [];
      if (!deducteeSourceRows.length) {
        const masterRes = await tdsApi.listMaster("deductee");
        const masterRows = Array.isArray(masterRes?.rows) ? masterRes.rows : [];
        const activeMasterRows = masterRows.filter((row: any) => String(row?.status || "").toLowerCase() !== "deleted");
        deducteeSourceRows = activeMasterRows.map((row: any) => ({
          id: row?.id,
          name: row?.payload?.name || row?.payload?.deductee_name || "",
          pan: row?.payload?.pan || "",
        }));
        if (!activeMasterRows.length && masterRows.length > 0) {
          setMessage("No active deductees found for this entity. Existing deductees appear to be deleted.");
        }
      }

      const dedupeByPan = new Map<string, DeducteeOption>();
      deducteeSourceRows.forEach((row: any) => {
        const id = Number(row?.id || 0);
        const name = String(row?.name || "").trim();
        const pan = String(row?.pan || "").trim().toUpperCase();
        if (!id || !name || !pan) return;
        dedupeByPan.set(pan, { id, name, pan });
      });
      const deducteeOptions = Array.from(dedupeByPan.values()).sort((a, b) => a.name.localeCompare(b.name));
      setDeductees(deducteeOptions);
      const localDeducteeMap = new Map<number, DeducteeOption>();
      deducteeOptions.forEach((item) => localDeducteeMap.set(item.id, item));
      const localDeducteePanMap = new Map<string, DeducteeOption>();
      deducteeOptions.forEach((item) => localDeducteePanMap.set(item.pan.toUpperCase(), item));
      const groupedByName = new Map<string, DeducteeOption[]>();
      deducteeOptions.forEach((item) => {
        const key = String(item.name || "").trim().toLowerCase();
        if (!key) return;
        const existing = groupedByName.get(key) || [];
        existing.push(item);
        groupedByName.set(key, existing);
      });
      const localDeducteeNameMap = new Map<string, DeducteeOption>();
      groupedByName.forEach((list, key) => {
        if (list.length === 1) localDeducteeNameMap.set(key, list[0]);
      });

      const mappedRows: CertificateRow[] = (listRes?.rows || []).map((row: any) => ({
        local_id: localId("db"),
        id: Number(row.id),
        deductee_id: Number(row.deductee_id || 0) || null,
        deductee_name: String(row.deductee_name || ""),
        pan: String(row.pan || "").toUpperCase(),
        financial_year: String(row.financial_year || ""),
        certificate_number: String(row.certificate_number || ""),
        validation_status: normalizeStatus(row.validation_status),
        validity_status: normalizeValidityStatus(row.validity_status),
        remarks: String(row.remarks || ""),
        errors: [],
        dirty: false,
      }));
      if (listResult.status === "fulfilled") {
        setRows(revalidateRows(mappedRows, localDeducteeMap, localDeducteePanMap, localDeducteeNameMap));
        setPage(1);
        setMessage(`Loaded ${mappedRows.length} row(s)${fyToLoad ? ` for FY ${fyToLoad}` : ""}.`);
      } else if (isNotFoundError(listResult.reason)) {
        const legacyRes = await tdsApi.listMaster("lower_deduction");
        const legacyRows = (legacyRes?.rows || []).filter((row: any) => {
          if (String(row?.status || "").toLowerCase() === "deleted") return false;
          const payload = row?.payload || {};
          return String(payload?.source_module || "") === "lower_no_deduction";
        });
        const legacyMapped: CertificateRow[] = legacyRows
          .map((row: any) => {
            const payload = row?.payload || {};
            const fy = String(payload?.financial_year || "").trim();
            if (fyToLoad && fy !== fyToLoad) return null;
            return {
              local_id: localId("legacy"),
              id: Number(row?.id),
              deductee_id: Number(payload?.deductee_id || 0) || null,
              deductee_name: String(payload?.deductee_name || payload?.name || ""),
              pan: String(payload?.pan || "").toUpperCase(),
              financial_year: fy,
              certificate_number: String(payload?.certificate_number || ""),
              validation_status: normalizeStatus(payload?.validation_status),
              validity_status: normalizeValidityStatus(payload?.validity_status),
              remarks: String(payload?.remarks || ""),
              errors: [],
              dirty: false,
            } as CertificateRow;
          })
          .filter(Boolean) as CertificateRow[];
        setRows(revalidateRows(legacyMapped, localDeducteeMap, localDeducteePanMap, localDeducteeNameMap));
        setPage(1);
        setError("");
        setMessage(`Loaded ${legacyMapped.length} row(s) from fallback store${fyToLoad ? ` for FY ${fyToLoad}` : ""}.`);
      } else {
        const detail = (listResult.reason as any)?.response?.data?.detail;
        setError(detail || "Lower / No Deduction rows could not be loaded. Deductee list is available.");
      }
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Unable to load Lower / No Deduction data");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity.entityId, selectedFinancialYear]);

  useEffect(() => {
    if (!selectedFinancialYear) return;
    setDraft((prev) => ({ ...prev, financial_year: selectedFinancialYear }));
  }, [selectedFinancialYear]);

  useEffect(() => {
    const syncEntity = () => {
      const next = getSelectedEntityContext();
      setEntity((prev) => {
        if (prev.entityId === next.entityId && prev.entityName === next.entityName) {
          return prev;
        }
        return next;
      });
    };

    const onStorage = () => syncEntity();
    const onSelectedCompanyChange = () => syncEntity();
    const timer = window.setInterval(syncEntity, 1000);

    window.addEventListener("storage", onStorage);
    window.addEventListener("selected-company-id-change", onSelectedCompanyChange as EventListener);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("selected-company-id-change", onSelectedCompanyChange as EventListener);
    };
  }, []);

  function addRow() {
    setError("");
    setMessage("");
    const deducteeId = Number(draft.deductee_id || 0);
    const deductee = deducteeMap.get(deducteeId);
    if (!deductee) {
      setError("Select a deductee from master");
      return;
    }

    const draftFinancialYear = String(draft.financial_year || selectedFinancialYear || "").trim();
    const nextRow: CertificateRow = {
      local_id: localId("new"),
      deductee_id: deductee.id,
      deductee_name: deductee.name,
      pan: deductee.pan,
      financial_year: draftFinancialYear,
      certificate_number: draft.certificate_number.trim(),
      validation_status: "pending",
      validity_status: deriveValidityStatus(draftFinancialYear),
      remarks: draft.remarks.trim(),
      errors: [],
      dirty: true,
    };

    const next = revalidateRows([nextRow, ...rows]);
    setRows(next);
    setDraft({ deductee_id: "", financial_year: selectedFinancialYear || "", certificate_number: "", remarks: "" });
    setMessage("Row added to table. Save to persist.");
  }

  function updateRow(localId: string, patch: Partial<CertificateRow>) {
    const updated = rows.map((row) => {
      if (row.local_id !== localId) return row;
      const next: CertificateRow = {
        ...row,
        ...patch,
        dirty: true,
      };
      if (patch.deductee_id) {
        const deductee = deducteeMap.get(patch.deductee_id);
        if (deductee) {
          next.deductee_name = deductee.name;
          next.pan = deductee.pan;
        }
      }
      return next;
    });
    setRows(revalidateRows(updated));
  }

  async function deleteRow(localId: string) {
    setError("");
    setMessage("");
    const target = rows.find((row) => row.local_id === localId);
    if (!target) return;

    if (!target.id) {
      setRows((prev) => prev.filter((row) => row.local_id !== localId));
      return;
    }

    try {
      setLoading(true);
      await tdsApi.deleteLowerNoDeduction(entity.entityId, target.id);
      setRows((prev) => prev.filter((row) => row.local_id !== localId));
      setMessage("Row deleted successfully");
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Unable to delete row");
    } finally {
      setLoading(false);
    }
  }

  async function saveRows() {
    setError("");
    setMessage("");
    const selectedFy = String(selectedFinancialYear || "").trim();
    if (!selectedFy) {
      setError("Select a specific Financial Year (not All Financial Years) before saving.");
      return;
    }

    const validated = revalidateRows(rows);
    setRows(validated);

    const visibleLocalIds = new Set(filteredRows.map((row) => row.local_id));
    const visibleRows = validated.filter((row) => visibleLocalIds.has(row.local_id));

    const mismatched = visibleRows.filter(
      (row) => String(row.financial_year || "").trim() !== selectedFy,
    );
    if (mismatched.length) {
      setError(`Save blocked. ${mismatched.length} row(s) do not match selected FY ${selectedFy}.`);
      return;
    }

    const toSave = visibleRows.filter(
      (row) => row.errors.length === 0 && String(row.financial_year || "").trim() === selectedFy,
    );
    if (!toSave.length) {
      setError("No valid visible rows to save");
      return;
    }

    try {
      setLoading(true);
      let response: any;
      try {
        response = await tdsApi.saveLowerNoDeduction(entity.entityId, {
          selected_financial_year: selectedFy,
          rows: toSave.map((row) => ({
            id: row.id,
            deductee_id: row.deductee_id,
            deductee_name: row.deductee_name,
            pan: row.pan,
            financial_year: row.financial_year,
            certificate_number: row.certificate_number,
            validation_status: row.validation_status,
            remarks: row.remarks,
          })),
        });
      } catch (saveErr: any) {
        if (!isNotFoundError(saveErr)) throw saveErr;
        for (const row of toSave) {
          const key = `LND-${String(row.pan || "").toUpperCase()}-${String(row.financial_year || "").trim()}-${String(row.certificate_number || "").trim().toLowerCase()}`;
          await tdsApi.upsert("lower_deduction_master", key, {
            source_module: "lower_no_deduction",
            deductee_id: row.deductee_id,
            deductee_name: row.deductee_name,
            pan: row.pan,
            financial_year: row.financial_year,
            certificate_number: row.certificate_number,
            validation_status: row.validation_status,
            validity_status: row.validity_status,
            remarks: row.remarks || "",
          });
        }
        response = { saved: toSave.length, created: toSave.length, updated: 0, failed: 0, legacy_fallback: true };
      }

      if ((response?.failed || 0) > 0 && (response?.saved || 0) > 0) {
        setMessage(`Saved ${response.saved || 0} row(s). Failed: ${response.failed}.`);
      } else if (response?.failed) {
        setError(`Save failed. Failed rows: ${response.failed}`);
      } else {
        const suffix = response?.legacy_fallback ? " (legacy fallback)" : "";
        setMessage(`Saved successfully${suffix}. Created: ${response.created || 0}, Updated: ${response.updated || 0}`);
      }
      await loadData();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Save failed");
    } finally {
      setLoading(false);
    }
  }

  async function exportTemplate() {
    setError("");
    setMessage("");
    const headers = ["Deductee Name", "PAN", "Financial Year", "Certificate Number"];
    try {
      setLoading(true);
      const dedup = new Map<string, DeducteeOption>();
      deductees.forEach((item) => {
        const pan = String(item.pan || "").trim().toUpperCase();
        const name = String(item.name || "").trim();
        if (!pan || !name) return;
        dedup.set(pan, { ...item, pan, name });
      });
      if (!dedup.size) {
        throw new Error("No deductees loaded in UI cache");
      }

      const rows = Array.from(dedup.values())
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((item) => [item.name, item.pan, "", ""]);
      const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "LowerNoDeduction");
      const binary = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
      const blob = new Blob([binary], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      downloadBlob(blob, "lower_no_deduction_template.xlsx");
      setMessage("Template exported");
    } catch (e: any) {
      try {
        const blob = await tdsApi.exportLowerNoDeductionTemplate(entity.entityId);
        downloadBlob(blob, "lower_no_deduction_template.xlsx");
        setMessage("Template exported");
      } catch (inner: any) {
        setError(inner?.response?.data?.detail || e?.response?.data?.detail || "Template export failed");
      }
    } finally {
      setLoading(false);
    }
  }

  async function uploadExcel(file: File | null) {
    if (!file) return;
    setError("");
    setMessage("");
    setUploadSummary("");

    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      setError("Only .xlsx format is accepted");
      if (uploadInputRef.current) uploadInputRef.current.value = "";
      return;
    }

    try {
      setLoading(true);
      const preview = await tdsApi.uploadLowerNoDeduction(entity.entityId, file);
      const incomingRows: CertificateRow[] = (preview?.preview_rows || []).map((row: any) => ({
        local_id: localId("upl"),
        deductee_id: Number(row.deductee_id || 0) || null,
        deductee_name: String(row.deductee_name || ""),
        pan: String(row.pan || "").toUpperCase(),
        financial_year: String(row.financial_year || ""),
        certificate_number: String(row.certificate_number || ""),
        validation_status: normalizeStatus(row.validation_status || row.status),
        validity_status: normalizeValidityStatus(row.validity_status),
        remarks: String(row.remarks || ""),
        errors: Array.isArray(row.errors) ? row.errors.map((x: unknown) => String(x)) : [],
        dirty: true,
      }));

      setRows((prev) => revalidateRows([...incomingRows, ...prev]));
      setUploadSummary(`Upload preview staged: ${preview.valid_rows || 0} valid / ${preview.invalid_rows || 0} invalid`);
      setMessage("Uploaded rows added to table preview. Review and save valid rows.");
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Upload failed");
    } finally {
      setLoading(false);
      if (uploadInputRef.current) uploadInputRef.current.value = "";
    }
  }

  async function bulkValidate() {
    setError("");
    setMessage("");

    const readyRowIds = rows
      .filter((row) => row.id && row.errors.length === 0 && row.financial_year && row.certificate_number)
      .map((row) => Number(row.id));

    if (!readyRowIds.length) {
      setError("No saved rows are ready for bulk validation");
      return;
    }

    try {
      setLoading(true);
      const response = await tdsApi.validateLowerNoDeduction(entity.entityId, readyRowIds);
      setMessage(response?.message || "Rows marked for validation");
      if (response?.traces_url) {
        window.open(response.traces_url, "_blank");
      }
      await loadData();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Bulk validation failed");
    } finally {
      setLoading(false);
    }
  }

  const unsavedCount = useMemo(() => rows.filter((row) => row.dirty).length, [rows]);
  const saveDisabled = loading || !selectedFinancialYear;

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    let data = [...rows];
    if (q) {
      data = data.filter((row) => {
        return (
          row.deductee_name.toLowerCase().includes(q)
          || row.pan.toLowerCase().includes(q)
          || row.financial_year.toLowerCase().includes(q)
          || row.certificate_number.toLowerCase().includes(q)
        );
      });
    }
    if (validationFilter) {
      data = data.filter((row) => row.validation_status === validationFilter);
    }

    data.sort((a, b) => {
      const first = String(a[sortBy] ?? "").toLowerCase();
      const second = String(b[sortBy] ?? "").toLowerCase();
      return sortDir === "asc" ? first.localeCompare(second) : second.localeCompare(first);
    });
    return data;
  }, [rows, search, validationFilter, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filteredRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard
        title="Lower / No Deduction"
        subtitle="Unified management for lower and no-deduction certificates"
        actions={<StatusPill label={loading ? "Loading" : "Ready"} tone={loading ? "amber" : "emerald"} />}
      >
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-slate-900">Certificate Table</h3>
            <span className="rounded-full border border-slate-300 px-3 py-1 text-xs text-slate-700">
              Entity: {entity.entityName} (ID: {entity.entityId || "-"})
            </span>
            <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs text-amber-800">
              Unsaved rows: {unsavedCount}
            </span>
          </div>

          {error ? <div className="mb-2 rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
          {message ? <div className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-xs text-emerald-700">{message}</div> : null}
          {uploadSummary ? <div className="mb-2 rounded-lg border border-sky-200 bg-sky-50 p-2 text-xs text-sky-700">{uploadSummary}</div> : null}

          <div className="grid gap-2 md:grid-cols-4">
            <select
              value={draft.deductee_id}
              onChange={(e) => setDraft((prev) => ({ ...prev, deductee_id: e.target.value }))}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="">Select Deductee *</option>
              {deductees.map((deductee) => (
                <option key={deductee.id} value={deductee.id}>
                  {deductee.name} ({deductee.pan})
                </option>
              ))}
            </select>
            <select
              value={draft.financial_year}
              onChange={(e) => setDraft((prev) => ({ ...prev, financial_year: e.target.value }))}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="">Financial Year *</option>
              {FINANCIAL_YEAR_OPTIONS.map((fy) => (
                <option key={`draft-fy-${fy}`} value={fy}>
                  FY {fy}
                </option>
              ))}
            </select>
            <input
              value={draft.certificate_number}
              onChange={(e) => setDraft((prev) => ({ ...prev, certificate_number: e.target.value }))}
              placeholder="Certificate Number *"
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              value={draft.remarks}
              onChange={(e) => setDraft((prev) => ({ ...prev, remarks: e.target.value }))}
              placeholder="Remarks"
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Deductee options loaded: {deductees.length}
          </p>
          {draft.deductee_id ? (
            <p className="mt-1 text-[11px] text-slate-600">
              Selected Deductee:{" "}
              {selectedDraftDeductee
                ? `${selectedDraftDeductee.name} (${selectedDraftDeductee.pan})`
                : `ID ${draft.deductee_id} not found in current list`}
            </p>
          ) : null}

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              onClick={addRow}
              className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700"
            >
              Add Row
            </button>
            <button
              onClick={exportTemplate}
              className="rounded-full border border-indigo-300 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-800 transition hover:bg-indigo-100"
            >
              Export Template
            </button>
            <input
              ref={uploadInputRef}
              type="file"
              accept=".xlsx"
              className="hidden"
              onChange={(e) => uploadExcel(e.target.files?.[0] || null)}
            />
            <button
              onClick={() => uploadInputRef.current?.click()}
              className="rounded-full border border-cyan-300 bg-cyan-50 px-4 py-2 text-xs font-semibold text-cyan-800 transition hover:bg-cyan-100"
            >
              Upload Excel
            </button>
            <button onClick={() => loadData(selectedFinancialYear)} className="rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50">Refresh</button>
            <button
              onClick={saveRows}
              disabled={saveDisabled}
              className="rounded-full bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
              title={!selectedFinancialYear ? "Select a Financial Year to save" : ""}
            >
              Save
            </button>
            <button
              onClick={bulkValidate}
              disabled={loading}
              className="rounded-full bg-slate-800 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-900 disabled:opacity-50"
            >
              Bulk Validate
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="mb-2 grid gap-2 md:grid-cols-6">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by deductee/PAN/FY/certificate"
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <select
              value={selectedFinancialYear}
              onChange={(e) => setSelectedFinancialYear(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="">All Financial Years</option>
              {FINANCIAL_YEAR_OPTIONS.map((fy) => (
                <option key={`filter-fy-${fy}`} value={fy}>
                  FY {fy}
                </option>
              ))}
            </select>
            <select
              value={validationFilter}
              onChange={(e) => setValidationFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="">All Validation Status</option>
              <option value="pending">Pending</option>
              <option value="valid">Valid</option>
              <option value="invalid">Invalid</option>
              <option value="processing">Processing</option>
            </select>
            <select
              value={`${sortBy}:${sortDir}`}
              onChange={(e) => {
                const [column, direction] = e.target.value.split(":");
                setSortBy(column as keyof CertificateRow);
                setSortDir(direction as "asc" | "desc");
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="deductee_name:asc">Deductee A-Z</option>
              <option value="deductee_name:desc">Deductee Z-A</option>
              <option value="pan:asc">PAN A-Z</option>
              <option value="financial_year:desc">FY Desc</option>
              <option value="validation_status:asc">Validation Status</option>
            </select>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value={10}>10 / page</option>
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
            </select>
            <button
              onClick={() => loadData(selectedFinancialYear)}
              className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              Load Data
            </button>
            <button
              onClick={saveRows}
              disabled={saveDisabled}
              className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 transition hover:bg-blue-100 disabled:opacity-50"
              title={!selectedFinancialYear ? "Select a Financial Year to save" : ""}
            >
              Save
            </button>
          </div>
          {!selectedFinancialYear ? (
            <p className="mt-1 text-[11px] text-amber-700">Select a specific Financial Year to enable save.</p>
          ) : null}

          <div className="overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-left text-slate-600">
                  <th className="px-2 py-2">Deductee Name</th>
                  <th className="px-2 py-2">PAN of Deductee</th>
                  <th className="px-2 py-2">Financial Year</th>
                  <th className="px-2 py-2">Certificate Number</th>
                  <th className="px-2 py-2">Validity Status</th>
                  <th className="px-2 py-2">Validation Status</th>
                  <th className="px-2 py-2">Remarks</th>
                  <th className="px-2 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => {
                  const remarksToDisplay = row.errors.length ? row.errors.join("; ") : row.remarks;
                  const saved = !!row.id && !row.dirty;
                  return (
                    <tr key={row.local_id} className={`border-t border-slate-100 ${row.errors.length ? "bg-rose-50/30" : ""}`}>
                      <td className="px-2 py-2">
                        {(() => {
                          const rowHasOption =
                            !!row.deductee_id && deductees.some((deductee) => deductee.id === row.deductee_id);
                          return (
                        <select
                          value={row.deductee_id || ""}
                          onChange={(e) => updateRow(row.local_id, { deductee_id: Number(e.target.value) || null })}
                          className={`w-full rounded border px-2 py-1 ${row.errors.some((x) => x.toLowerCase().includes("deductee")) ? "border-rose-300" : "border-slate-300"}`}
                        >
                          <option value="">Select</option>
                          {!!row.deductee_id && !rowHasOption ? (
                            <option value={row.deductee_id}>
                              {row.deductee_name || `Deductee ${row.deductee_id}`} ({row.pan || "No PAN"})
                            </option>
                          ) : null}
                          {deductees.map((deductee) => (
                            <option key={`${row.local_id}-${deductee.id}`} value={deductee.id}>
                              {deductee.name}
                            </option>
                          ))}
                        </select>
                          );
                        })()}
                      </td>
                      <td className="px-2 py-2">
                        <input value={row.pan} readOnly className="w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 text-slate-700" />
                      </td>
                      <td className="px-2 py-2">
                        <select
                          value={row.financial_year}
                          onChange={(e) => updateRow(row.local_id, { financial_year: e.target.value })}
                          className={`w-full rounded border px-2 py-1 ${row.errors.some((x) => x.toLowerCase().includes("financial year")) ? "border-rose-300" : "border-slate-300"}`}
                        >
                          <option value="">Select FY</option>
                          {FINANCIAL_YEAR_OPTIONS.map((fy) => (
                            <option key={`${row.local_id}-fy-${fy}`} value={fy}>
                              FY {fy}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={row.certificate_number}
                          onChange={(e) => updateRow(row.local_id, { certificate_number: e.target.value })}
                          className={`w-full rounded border px-2 py-1 ${row.errors.some((x) => x.toLowerCase().includes("certificate")) ? "border-rose-300" : "border-slate-300"}`}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <span className={`rounded-full border px-2 py-0.5 ${validityBadgeClass(row.validity_status)}`}>
                          {row.validity_status}
                        </span>
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex flex-wrap gap-1">
                          <span className={`rounded-full border px-2 py-0.5 ${statusBadgeClass(row.validation_status)}`}>
                            {row.validation_status}
                          </span>
                          <span className={`rounded-full border px-2 py-0.5 ${saved ? "border-emerald-200 bg-emerald-100 text-emerald-800" : "border-slate-200 bg-slate-100 text-slate-700"}`}>
                            {saved ? "saved" : "draft"}
                          </span>
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={remarksToDisplay}
                          onChange={(e) => updateRow(row.local_id, { remarks: e.target.value })}
                          className={`w-full rounded border px-2 py-1 ${row.errors.length ? "border-rose-300 bg-rose-50" : "border-slate-300"}`}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <button
                          onClick={() => deleteRow(row.local_id)}
                          className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-rose-700"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {!pageRows.length ? (
                  <tr>
                    <td colSpan={8} className="px-2 py-4 text-center text-slate-500">No rows found</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
            <div>
              Page {safePage}/{totalPages} | Total rows: {filteredRows.length}
            </div>
            <div className="flex gap-2">
              <button onClick={() => setPage((prev) => Math.max(1, prev - 1))} className="rounded border px-2 py-1">Prev</button>
              <button onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))} className="rounded border px-2 py-1">Next</button>
            </div>
          </div>
        </div>
      </PageCard>
    </div>
  );
}

