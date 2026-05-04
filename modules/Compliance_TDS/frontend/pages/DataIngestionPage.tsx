import { useEffect, useMemo, useRef, useState } from "react";
import { PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";

type IngestionType = "transactions" | "ledger" | "traces";
type ValidateResponse = {
  upload_id: string;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  error_count: number;
  preview_rows: Record<string, unknown>[];
  errors: Array<{ row_number: number; error_code: string; message: string }>;
  warnings?: Array<{ row_number: number; message: string }>;
  structured_data?: any;
  summary?: any;
  duplicates?: number[];
  ignored_rows?: Record<string, unknown>[];
};

const tabs: Array<{ key: IngestionType; label: string; hint: string }> = [
  { key: "transactions", label: "Transaction Upload", hint: "CSV/Excel with section, vendor and category checks" },
  { key: "ledger", label: "Ledger Upload", hint: "Classifies Opening, Deduction, Payment, Transfer, Others" },
  { key: "traces", label: "TRACES Upload", hint: "Upload -> Parse -> Preview -> Save with structured view" },
];

const deductorColumns: Array<{ key: string; label: string }> = [
  { key: "tan", label: "TAN" },
  { key: "deductor_name", label: "Deductor Name" },
  { key: "return_type", label: "Return Type" },
  { key: "financial_year", label: "Financial Year" },
  { key: "assessment_year", label: "Assessment Year" },
  { key: "quarter", label: "Quarter" },
  { key: "email", label: "Email" },
  { key: "mobile", label: "Mobile" },
  { key: "responsible_person", label: "Responsible Person" },
  { key: "responsible_person_designation", label: "Designation" },
];
const challanColumns: Array<{ key: string; label: string }> = [
  { key: "financial_year", label: "Financial Year" },
  { key: "assessment_year", label: "Assessment Year" },
  { key: "quarter", label: "Quarter" },
  { key: "batch_no", label: "Batch No" },
  { key: "challan_serial_index", label: "Challan Serial Index" },
  { key: "challan_no", label: "Challan No" },
  { key: "bsr_code", label: "BSR Code" },
  { key: "challan_date", label: "Challan Date" },
  { key: "deductee_count", label: "Deductee Count" },
  { key: "tds_amount", label: "TDS Amount" },
  { key: "surcharge", label: "Surcharge" },
  { key: "cess", label: "Cess" },
  { key: "interest", label: "Interest" },
  { key: "fee", label: "Fee" },
  { key: "total_tax_deposit", label: "Total Tax Deposit" },
];
const deducteeColumns: Array<{ key: string; label: string }> = [
  { key: "financial_year", label: "Financial Year" },
  { key: "assessment_year", label: "Assessment Year" },
  { key: "quarter", label: "Quarter" },
  { key: "batch_no", label: "Batch No" },
  { key: "challan_serial_index", label: "Challan Serial Index" },
  { key: "deductee_serial_no", label: "Deductee Serial No" },
  { key: "deductee_code", label: "Deductee Code" },
  { key: "pan", label: "PAN" },
  { key: "deductee_name", label: "Deductee Name" },
  { key: "section_code", label: "Section Code" },
  { key: "payment_amount", label: "Payment Amount" },
  { key: "tds_amount", label: "TDS Amount" },
  { key: "total_tax_deducted", label: "Total Tax Deducted" },
  { key: "total_tax_deposited", label: "Total Tax Deposited" },
  { key: "payment_date", label: "Payment Date" },
  { key: "deduction_date", label: "Deduction Date" },
  { key: "deposit_date", label: "Deposit Date" },
  { key: "rate", label: "Rate" },
];
const transactionDefaultColumns = [
  "accounting_date",
  "vch_typ",
  "voucher_no",
  "invoice_date",
  "invoice_no",
  "party_name",
  "party_pan",
  "party_tan",
  "party_acs_classification",
  "party_head_classification",
  "books_ledger_name",
  "expense_acs_classification",
  "expense_head_classification",
  "taxable_value",
  "gst_amount",
  "other",
  "total_invoice_amount",
  "tds_payable_amount",
  "tds_receivable_amount",
  "narration",
  "status",
];
const txColumnLabels: Record<string, string> = {
  accounting_date: "Accounting date",
  vch_typ: "Vch typ",
  voucher_no: "vch no",
  invoice_date: "Invoice date",
  invoice_no: "Invoice no",
  party_name: "Party name",
  party_pan: "Party PAN",
  party_tan: "Party TAN",
  party_acs_classification: "Party A/cs Classification",
  party_head_classification: "Party - Head Classification",
  books_ledger_name: "Books Ledger Name",
  expense_acs_classification: "Expense A/cs Classification",
  expense_head_classification: "Expense - Head Classification",
  taxable_value: "taxable value",
  gst_amount: "gst amount",
  other: "other",
  total_invoice_amount: "Total invoice amount",
  tds_payable_amount: "TDS Payable amount",
  tds_receivable_amount: "TDS Receivable amount",
  narration: "narration",
  status: "status",
};

export default function DataIngestionPage() {
  const normalizeFilterValue = (v: unknown): string => String(v ?? "").trim();
  const [active, setActive] = useState<IngestionType>("transactions");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [validation, setValidation] = useState<ValidateResponse | null>(null);
  const [previewRows, setPreviewRows] = useState<Record<string, unknown>[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string>("");
  const [ignoredCount, setIgnoredCount] = useState<number>(0);
  const [structuredData, setStructuredData] = useState<any>(null);
  const [selectedTab, setSelectedTab] = useState<"deductor" | "challans" | "deductees">("deductor");
  const [meta, setMeta] = useState({ fy: "", ay: "", quarter: "", return_type: "" });
  const [savedView, setSavedView] = useState<any>(null);
  const [dragActive, setDragActive] = useState(false);
  const [saveConflict, setSaveConflict] = useState<{ show: boolean; existingCount: number }>({ show: false, existingCount: 0 });
  const [txSaveConflict, setTxSaveConflict] = useState<{ show: boolean; duplicates: any[]; count: number }>({ show: false, duplicates: [], count: 0 });
  const [challanFilters, setChallanFilters] = useState<Record<string, string[]>>({});
  const [deducteeFilters, setDeducteeFilters] = useState<Record<string, string[]>>({});
  const [sortState, setSortState] = useState<{ table: "challan" | "deductee" | "tx"; col: string; dir: "asc" | "desc" } | null>(null);
  const [filterPopup, setFilterPopup] = useState<{ open: boolean; table: "challan" | "deductee" | "tx"; col: string }>({ open: false, table: "challan", col: "" });
  const [filterSearch, setFilterSearch] = useState("");
  const [filterTempSelection, setFilterTempSelection] = useState<string[]>([]);
  const challanOptionCache = useRef<Record<string, string[]>>({});
  const deducteeOptionCache = useRef<Record<string, string[]>>({});
  const [savedOptions, setSavedOptions] = useState<{ fy: string[]; ay: string[]; quarter: string[]; return_type: string[] }>({
    fy: [],
    ay: [],
    quarter: [],
    return_type: [],
  });
  const [txSearch, setTxSearch] = useState("");
  const [txSortBy, setTxSortBy] = useState("voucher_no");
  const [txSortDir, setTxSortDir] = useState<"asc" | "desc">("asc");
  const [txPage, setTxPage] = useState(1);
  const [txFy, setTxFy] = useState("");
  const [txBasis, setTxBasis] = useState<"accounting" | "invoice" | "both">("both");
  const [txFyOptions, setTxFyOptions] = useState<string[]>([]);
  const [txLoadedKeys, setTxLoadedKeys] = useState<string[]>([]);
  const [txFilters, setTxFilters] = useState<Record<string, string[]>>({});
  const txPageSize = 25;

  const fyToAy = (fy: string): string => {
    const m = /^(\d{4})-(\d{2})$/.exec((fy || "").trim());
    if (!m) return "";
    const start = Number(m[1]) + 1;
    const end2 = String((Number(m[2]) + 1) % 100).padStart(2, "0");
    return `${start}-${end2}`;
  };

  const tracesSummary = useMemo(() => {
    const s = validation?.summary || structuredData?.summary || {};
    return {
      challans: Number(s.total_challans || s.challan_count || 0),
      deductees: Number(s.total_deductees || s.deductee_count || 0),
      tax: Number(s.total_tax || 0),
    };
  }, [validation, structuredData]);

  const fyOptions = useMemo(() => {
    const set = new Set<string>(["2023-24", "2024-25", "2025-26", "2026-27"]);
    (savedOptions.fy || []).forEach((x) => x && set.add(x));
    if (meta.fy) set.add(meta.fy);
    return Array.from(set).sort();
  }, [savedOptions.fy, meta.fy]);
  const ayOptions = useMemo(() => {
    const set = new Set<string>(["2024-25", "2025-26", "2026-27", "2027-28"]);
    (savedOptions.ay || []).forEach((x) => x && set.add(x));
    if (meta.ay) set.add(meta.ay);
    return Array.from(set).sort();
  }, [savedOptions.ay, meta.ay]);
  const quarterOptions = useMemo(() => {
    const set = new Set<string>(["Q1", "Q2", "Q3", "Q4"]);
    (savedOptions.quarter || []).forEach((x) => x && set.add(x));
    if (meta.quarter) set.add(meta.quarter);
    return Array.from(set);
  }, [savedOptions.quarter, meta.quarter]);
  const returnTypeOptions = useMemo(() => {
    const set = new Set<string>(["24Q", "26Q", "27Q", "27EQ"]);
    (savedOptions.return_type || []).forEach((x) => x && set.add(x));
    if (meta.return_type) set.add(meta.return_type);
    return Array.from(set);
  }, [savedOptions.return_type, meta.return_type]);

  const challanRows = useMemo(
    () =>
      (structuredData?.challans || []).map((x: any) => ({
        ...x,
        financial_year: x?.financial_year ?? structuredData?.batch_header?.financial_year ?? meta.fy ?? "",
        assessment_year: x?.assessment_year ?? structuredData?.batch_header?.assessment_year ?? meta.ay ?? "",
        quarter: x?.quarter ?? structuredData?.batch_header?.quarter ?? meta.quarter ?? "",
        return_type: x?.return_type ?? structuredData?.batch_header?.return_type ?? meta.return_type ?? "",
      })),
    [structuredData, meta],
  );
  const deducteeRows = useMemo(
    () =>
      (structuredData?.challans || []).flatMap((x: any) =>
        (x.deductees || []).map((d: any) => ({
          ...(x.challan_details || x || {}),
          ...d,
          financial_year: x?.financial_year ?? structuredData?.batch_header?.financial_year ?? meta.fy ?? "",
          assessment_year: x?.assessment_year ?? structuredData?.batch_header?.assessment_year ?? meta.ay ?? "",
          quarter: x?.quarter ?? structuredData?.batch_header?.quarter ?? meta.quarter ?? "",
          return_type: x?.return_type ?? structuredData?.batch_header?.return_type ?? meta.return_type ?? "",
        })),
      ),
    [structuredData, meta],
  );
  const filteredChallanRows = useMemo(
    () =>
      challanRows.filter((r: any) => {
        if (meta.fy && String(r.financial_year || "") !== meta.fy) return false;
        if (meta.ay && String(r.assessment_year || "") !== meta.ay) return false;
        if (meta.quarter && String(r.quarter || "") !== meta.quarter) return false;
        if (meta.return_type && String(r.return_type || "") !== meta.return_type) return false;
        for (const [k, selected] of Object.entries(challanFilters)) {
          if (selected?.length) {
            const value = normalizeFilterValue(k === "deductee_count" ? r?.deductees?.length ?? 0 : r?.[k]);
            const normalizedSelected = selected.map((x) => normalizeFilterValue(x));
            if (!normalizedSelected.includes(value)) return false;
          }
        }
        return true;
      }),
    [challanRows, meta, challanFilters],
  );
  const filteredDeducteeRows = useMemo(
    () =>
      deducteeRows.filter((r: any) => {
        if (meta.fy && String(r.financial_year || "") !== meta.fy) return false;
        if (meta.ay && String(r.assessment_year || "") !== meta.ay) return false;
        if (meta.quarter && String(r.quarter || "") !== meta.quarter) return false;
        if (meta.return_type && String(r.return_type || "") !== meta.return_type) return false;
        for (const [k, selected] of Object.entries(deducteeFilters)) {
          if (selected?.length) {
            const value = normalizeFilterValue(r?.[k]);
            const normalizedSelected = selected.map((x) => normalizeFilterValue(x));
            if (!normalizedSelected.includes(value)) return false;
          }
        }
        return true;
      }),
    [deducteeRows, meta, deducteeFilters],
  );

  const getChallanOptionsForColumn = (col: string): string[] => {
    if (challanOptionCache.current[col]) return challanOptionCache.current[col];
    const set = new Set<string>();
    for (const r of challanRows) {
      const value = normalizeFilterValue(col === "deductee_count" ? r?.deductees?.length ?? 0 : r?.[col]);
      if (value) set.add(value);
    }
    const values = Array.from(set).sort();
    challanOptionCache.current[col] = values;
    return values;
  };

  const getDeducteeOptionsForColumn = (col: string): string[] => {
    if (deducteeOptionCache.current[col]) return deducteeOptionCache.current[col];
    const set = new Set<string>();
    for (const r of deducteeRows) {
      const value = normalizeFilterValue(r?.[col]);
      if (value) set.add(value);
    }
    const values = Array.from(set).sort();
    deducteeOptionCache.current[col] = values;
    return values;
  };

  const sortedChallanRows = useMemo(() => {
    const rows = [...filteredChallanRows];
    if (!sortState || sortState.table !== "challan") return rows;
    rows.sort((a: any, b: any) => {
      const av = String(sortState.col === "deductee_count" ? (a?.deductees?.length ?? 0) : (a?.[sortState.col] ?? ""));
      const bv = String(sortState.col === "deductee_count" ? (b?.deductees?.length ?? 0) : (b?.[sortState.col] ?? ""));
      return sortState.dir === "asc" ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true });
    });
    return rows;
  }, [filteredChallanRows, sortState]);

  const sortedDeducteeRows = useMemo(() => {
    const rows = [...filteredDeducteeRows];
    if (!sortState || sortState.table !== "deductee") return rows;
    rows.sort((a: any, b: any) => {
      const av = String(a?.[sortState.col] ?? "");
      const bv = String(b?.[sortState.col] ?? "");
      return sortState.dir === "asc" ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true });
    });
    return rows;
  }, [filteredDeducteeRows, sortState]);

  const openFilterPopup = (table: "challan" | "deductee" | "tx", col: string) => {
    const current = table === "challan" ? (challanFilters[col] || []) : table === "deductee" ? (deducteeFilters[col] || []) : (txFilters[col] || []);
    setFilterTempSelection([...current]);
    setFilterSearch("");
    setFilterPopup({ open: true, table, col });
  };

  const popupOptions = useMemo(() => {
    if (!filterPopup.open) return [];
    const options =
      filterPopup.table === "challan"
        ? getChallanOptionsForColumn(filterPopup.col)
        : filterPopup.table === "deductee"
          ? getDeducteeOptionsForColumn(filterPopup.col)
          : Array.from(new Set((previewRows || []).map((r: any) => normalizeFilterValue(r?.[filterPopup.col])))).filter(Boolean).sort();
    return options.filter((x) => x.toLowerCase().includes(filterSearch.toLowerCase()));
  }, [filterPopup, filterSearch, challanRows, deducteeRows, previewRows]);

  const txRows = useMemo(() => {
    if (active !== "transactions") return [];
    const rows = (previewRows || []) as any[];
    const filtered = rows.filter((r) => {
      if (txSearch && !JSON.stringify(r).toLowerCase().includes(txSearch.toLowerCase())) return false;
      for (const [k, selected] of Object.entries(txFilters)) {
        if (!selected?.length) continue;
        const value = normalizeFilterValue((r as any)?.[k]);
        if (!selected.map((x) => normalizeFilterValue(x)).includes(value)) return false;
      }
      return true;
    });
    return [...filtered].sort((a, b) => {
      const av = String(a?.[txSortBy] ?? "");
      const bv = String(b?.[txSortBy] ?? "");
      return txSortDir === "asc" ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true });
    });
  }, [active, previewRows, txSearch, txSortBy, txSortDir, txFilters]);

  const txColumns = useMemo(() => {
    const first = txRows[0] || {};
    const preferred = transactionDefaultColumns;
    const keys = Object.keys(first);
    const merged = [...preferred.filter((k) => keys.includes(k)), ...keys.filter((k) => !preferred.includes(k))];
    return merged.length ? merged : transactionDefaultColumns;
  }, [txRows]);

  const txPagedRows = useMemo(() => txRows.slice((txPage - 1) * txPageSize, txPage * txPageSize), [txRows, txPage]);
  const txTotals = useMemo(
    () => ({
      amount: txRows.reduce((s, r: any) => s + Number(r?.amount || 0), 0),
      booksTds: txRows.reduce((s, r: any) => s + Number(r?.books_tds || 0), 0),
      valid: txRows.filter((r: any) => String(r?.status || "") === "valid").length,
      invalid: txRows.filter((r: any) => String(r?.status || "") === "invalid").length,
    }),
    [txRows],
  );

  useEffect(() => {
    challanOptionCache.current = {};
  }, [challanRows]);

  useEffect(() => {
    deducteeOptionCache.current = {};
  }, [deducteeRows]);

  const runValidation = async () => {
    if (!file) return setMessage("Choose a file first.");
    setUploading(true);
    setProgress(5);
    setMessage("");
    try {
      const response = (await tdsApi.validateIngestion(active, file, {}, setProgress)) as ValidateResponse;
      setValidation(response);
      setPreviewRows(response.preview_rows || []);
      setStructuredData(response.structured_data || null);
      if (active === "ledger") setIgnoredCount((response.ignored_rows || []).length);
      setProgress(100);
    } catch (error: any) {
      const detail = error?.response?.data?.detail;
      const msg = typeof detail === "string" ? detail : detail ? JSON.stringify(detail) : (error?.message || "Validation failed.");
      setMessage(msg);
    } finally {
      setUploading(false);
    }
  };

  const parseTraces = async () => {
    if (!file) return setMessage("Choose a .tds file first.");
    setUploading(true);
    setMessage("");
    try {
      const response = await tdsApi.parseTracesFile(file);
      setPreviewRows(response.preview_rows || []);
      setStructuredData(response.structured_data || null);
      setValidation({
        upload_id: "",
        total_rows: (response.preview_rows || []).length,
        valid_rows: (response.preview_rows || []).filter((x: any) => x.status === "valid").length,
        invalid_rows: (response.preview_rows || []).filter((x: any) => x.status === "invalid").length,
        error_count: (response.errors || []).length,
        preview_rows: response.preview_rows || [],
        errors: response.errors || [],
        warnings: response.warnings || [],
        summary: response.summary || {},
        structured_data: response.structured_data || {},
      });
      const bh = response?.structured_data?.batch_header || {};
      setMeta((prev) => ({
        fy: String(bh.financial_year || prev.fy || ""),
        ay: String(bh.assessment_year || prev.ay || ""),
        quarter: String(bh.quarter || prev.quarter || ""),
        return_type: String(bh.return_type || prev.return_type || ""),
      }));
      const s = response.summary || {};
      const hasNoTracesRecords = Number(s.total_challans || s.challan_count || 0) === 0 && Number(s.total_deductees || s.deductee_count || 0) === 0;
      if (hasNoTracesRecords) {
        setMessage("TRACES records were not detected. This may be because the uploaded file is encrypted, zipped incorrectly, or invalid.");
      } else {
        setMessage("TRACES parsed successfully.");
      }
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "TRACES parse failed.");
    } finally {
      setUploading(false);
    }
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = window.URL.createObjectURL(new Blob([blob]));
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    link.parentNode?.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

  const saveParsedTraces = async (mode: "prompt" | "overwrite" | "append" | unknown = "prompt") => {
    if (!structuredData) return setMessage("Parse TRACES first.");
    setSaving(true);
    setMessage("");
    try {
      const safeMode: "prompt" | "overwrite" | "append" =
        mode === "overwrite" || mode === "append" || mode === "prompt" ? mode : "prompt";
      if (typeof (tdsApi as any).saveParsedTraces !== "function") {
        throw new Error("saveParsedTraces API method is unavailable in current frontend bundle.");
      }
      const response = await tdsApi.saveParsedTraces({
        upload_id: validation?.upload_id || "",
        structured_data: structuredData,
        summary: structuredData?.summary || validation?.summary || {},
        meta: {
          ...meta,
          fy: meta.fy || structuredData?.batch_header?.financial_year || "",
          ay: meta.ay || structuredData?.batch_header?.assessment_year || "",
          quarter: meta.quarter || structuredData?.batch_header?.quarter || "",
          return_type: meta.return_type || structuredData?.batch_header?.return_type || "",
          tan: structuredData?.batch_header?.tan || "",
        },
        mode: safeMode,
      });
      if (response?.conflict) {
        setSaveConflict({ show: true, existingCount: Number(response?.existing_count || 0) });
        setMessage("Data already exists for selected criteria. Choose overwrite or append.");
        return;
      }
      setSaveConflict({ show: false, existingCount: 0 });
      setMessage(`TRACES saved (id ${response.id}).`);
      try {
        const options = await tdsApi.getSavedTracesOptions();
        setSavedOptions({
          fy: options?.fy || [],
          ay: options?.ay || [],
          quarter: options?.quarter || [],
          return_type: options?.return_type || [],
        });
      } catch {
        // Do not fail save if options endpoint is unavailable in current backend runtime.
      }
    } catch (error: any) {
      const backendDetail = error?.response?.data?.detail;
      const backendMsg = typeof backendDetail === "string" ? backendDetail : backendDetail ? JSON.stringify(backendDetail) : "";
      setMessage(backendMsg || error?.message || "TRACES save failed.");
    } finally {
      setSaving(false);
    }
  };

  const exportFromSaved = async (format: "xlsx" | "pdf") => {
    try {
      const blob = await tdsApi.exportTracesFromSaved({
        structured_data: structuredData || undefined,
        format,
        fy: meta.fy,
        ay: meta.ay,
        quarter: meta.quarter,
        return_type: meta.return_type,
      });
      downloadBlob(blob, `traces_export.${format}`);
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Export failed.");
    }
  };

  const loadSaved = async () => {
    try {
      const params: { fy?: string; ay?: string; quarter?: string; type?: string } = {};
      if (meta.fy) params.fy = meta.fy;
      if (meta.ay) params.ay = meta.ay;
      if (meta.quarter) params.quarter = meta.quarter;
      if (meta.return_type) params.type = meta.return_type;
      const data = await tdsApi.getLatestSavedTraces(params);
      setSavedView(data);
      if (data?.found) {
        setStructuredData(data.structured_data || null);
        setPreviewRows(data.rows || []);
        setValidation((prev) =>
          prev
            ? {
                ...prev,
                summary: data.summary || prev.summary,
              }
            : null,
        );
        const scopeParts = [
          params.fy ? `FY=${params.fy}` : "FY=All",
          params.ay ? `AY=${params.ay}` : "AY=All",
          params.quarter ? `Quarter=${params.quarter}` : "Quarter=All",
          params.type ? `Return Type=${params.type}` : "Return Type=All",
        ];
        const loadedRows = Number(data?.rows?.length || 0);
        setMessage(`Loaded saved data (${scopeParts.join(", ")}). Rows loaded: ${loadedRows}.`);
      } else {
        const hasSelection = Boolean(params.fy || params.ay || params.quarter || params.type);
        setMessage(hasSelection ? "Data not found for selected filters." : "No saved data found.");
      }
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Failed to load saved TRACES.");
    }
  };

  const deleteSaved = async () => {
    try {
      const loadedMeta = savedView?.meta || {};
      const params = {
        fy: String(loadedMeta.fy || ""),
        ay: String(loadedMeta.ay || ""),
        quarter: String(loadedMeta.quarter || ""),
        return_type: String(loadedMeta.return_type || ""),
      };
      if (!params.fy || !params.ay || !params.quarter || !params.return_type) {
        setMessage("Load saved data first, then delete the loaded dataset.");
        return;
      }
      const response = await tdsApi.deleteSavedTraces({
        ...params,
      });
      const scopeParts = [
        `FY=${params.fy}`,
        `AY=${params.ay}`,
        `Quarter=${params.quarter}`,
        `Return Type=${params.return_type}`,
      ];
      setMessage(`Deleted loaded data (${scopeParts.join(", ")}). Files: ${response?.deleted_files || 0}, Rows: ${response?.deleted_rows || 0}.`);
      setSavedView(null);
      setStructuredData(null);
      setPreviewRows([]);
      const options = await tdsApi.getSavedTracesOptions();
      setSavedOptions({
        fy: options?.fy || [],
        ay: options?.ay || [],
        quarter: options?.quarter || [],
        return_type: options?.return_type || [],
      });
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Failed to delete saved data.");
    }
  };

  const onDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const picked = e.dataTransfer.files?.[0];
    if (!picked) return;
    const name = picked.name.toLowerCase();
    const validForTraces = name.endsWith(".tds");
    const validForNonTraces = name.endsWith(".csv") || name.endsWith(".xlsx") || name.endsWith(".xls");
    if ((active === "traces" && !validForTraces) || (active !== "traces" && !validForNonTraces)) {
      setMessage(active === "traces" ? "Only .tds files are allowed." : "Only .csv/.xlsx/.xls files are allowed.");
      return;
    }
    setFile(picked);
  };

  useEffect(() => {
    if (active !== "traces") return;
    (async () => {
      try {
        const options = await tdsApi.getSavedTracesOptions();
        setSavedOptions({
          fy: options?.fy || [],
          ay: options?.ay || [],
          quarter: options?.quarter || [],
          return_type: options?.return_type || [],
        });
      } catch {
        // keep UI usable even if options endpoint fails
      }
    })();
  }, [active]);

  useEffect(() => {
    if (active !== "transactions") return;
    (async () => {
      try {
        const options = await tdsApi.getSavedTransactionOptions();
        setTxFyOptions(options?.fy || []);
      } catch {
        // keep page usable
      }
    })();
  }, [active]);

  const saveRows = async (mode: "prompt" | "overwrite" | "append" = "prompt") => {
    if (!validation || !validation.upload_id) return;
    setSaving(true);
    setMessage("");
    try {
      const response = await tdsApi.commitIngestion(active, validation.upload_id, previewRows, mode);
      if (active === "transactions" && response?.conflict) {
        setTxSaveConflict({
          show: true,
          duplicates: response?.duplicates || [],
          count: Number(response?.duplicates_count || 0),
        });
        setMessage("Duplicate records found. Choose Overwrite or Append.");
        return;
      }
      setTxSaveConflict({ show: false, duplicates: [], count: 0 });
      setMessage(`Saved. Inserted ${response.inserted}, skipped ${response.skipped}.`);
      if (active === "ledger") {
        const ignored = await tdsApi.listIgnoredLedger();
        setIgnoredCount(ignored.count || 0);
      }
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Commit failed.");
    } finally {
      setSaving(false);
    }
  };

  const loadSavedTransactions = async () => {
    try {
      const data = await tdsApi.loadSavedTransactions({ fy: txFy || undefined, basis: txBasis });
      setPreviewRows(data?.rows || []);
      setValidation(null);
      setTxLoadedKeys((data?.rows || []).map((x: any) => String(x?.record_key || x?.voucher_no || "")).filter(Boolean));
      if (data?.found) {
        setMessage(`Loaded saved transaction data (FY=${txFy || "ALL"}, basis=${txBasis}). Rows: ${data?.count || 0}.`);
      } else {
        setMessage(txFy ? "Data not found for selected FY/basis." : "No saved transaction data found.");
      }
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Failed to load saved transaction data.");
    }
  };

  const deleteLoadedTransactions = async () => {
    if (!txLoadedKeys.length) {
      setMessage("Load saved transaction data first, then delete viewed data.");
      return;
    }
    try {
      const resp = await tdsApi.deleteSavedTransactions(txLoadedKeys);
      setMessage(`Deleted viewed transaction rows: ${resp?.deleted || 0}.`);
      setPreviewRows([]);
      setTxLoadedKeys([]);
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Failed to delete viewed transaction data.");
    }
  };

  return (
    <div className="space-y-4">
      <PageCard title="Data Ingestion" subtitle="Upload, validate, preview, correct, and save TDS ingestion files">
        <div className="grid gap-2 md:grid-cols-3">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => {
                setActive(tab.key);
                setValidation(null);
                setPreviewRows([]);
                setStructuredData(null);
                setMessage("");
                setProgress(0);
              }}
              className={`rounded-xl border p-3 text-left transition-all duration-200 ${
                active === tab.key ? "border-cyan-400 bg-cyan-50 shadow-sm" : "border-slate-200 hover:border-cyan-200 hover:bg-slate-50"
              }`}
            >
              <p className="text-sm font-semibold text-slate-800">{tab.label}</p>
              <p className="mt-1 text-xs text-slate-500">{tab.hint}</p>
            </button>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label
            className={`w-full cursor-pointer rounded-lg border border-dashed px-4 py-3 text-sm transition md:w-auto ${dragActive ? "border-cyan-500 bg-cyan-50 text-cyan-900" : "border-slate-300 bg-slate-50 text-slate-700 hover:border-cyan-300 hover:bg-cyan-50"}`}
            onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
            onDragLeave={() => setDragActive(false)}
            onDrop={onDropFile}
          >
            <input
              type="file"
              className="hidden"
              accept={active === "traces" ? ".tds,text/plain" : ".csv,.xlsx,.xls"}
              onChange={(e) => {
                const picked = e.target.files?.[0] || null;
                if (picked) {
                  const name = picked.name.toLowerCase();
                  const validForTraces = name.endsWith(".tds");
                  const validForNonTraces = name.endsWith(".csv") || name.endsWith(".xlsx") || name.endsWith(".xls");
                  if ((active === "traces" && !validForTraces) || (active !== "traces" && !validForNonTraces)) {
                    setMessage(active === "traces" ? "Only .tds files are allowed." : "Only .csv/.xlsx/.xls files are allowed.");
                    return;
                  }
                }
                setFile(picked);
              }}
            />
            <span>{file ? file.name : "Choose file"}</span>
            <p className="mt-1 text-xs text-slate-500">
              {active === "traces" ? "Drag and drop .tds file here" : "Drag and drop .csv/.xlsx/.xls file here"}
            </p>
          </label>
          <button onClick={runValidation} disabled={uploading || !file} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
            {uploading ? "Validating..." : "Validate Upload"}
          </button>
          <button
            onClick={async () => {
              try {
                const blob = await tdsApi.downloadTemplate(active);
                downloadBlob(blob, `tds_${active}_template.xlsx`);
              } catch (error: any) {
                const detail = error?.response?.data?.detail;
                const msg = typeof detail === "string" ? detail : detail ? JSON.stringify(detail) : "Template download failed.";
                setMessage(msg);
              }
            }}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
          >
            Download Template
          </button>
          {active === "traces" && (
            <>
              <button onClick={parseTraces} disabled={uploading || !file} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-40">
                Parse TRACES
              </button>
              <button onClick={() => saveParsedTraces("prompt")} disabled={saving || !structuredData} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
                {saving ? "Saving..." : "Save Parsed"}
              </button>
              <button onClick={() => exportFromSaved("xlsx")} disabled={!structuredData && !savedView?.found} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-40">
                Export XLSX
              </button>
              <button onClick={() => exportFromSaved("pdf")} disabled={!structuredData && !savedView?.found} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-40">
                Export PDF
              </button>
            </>
          )}
          <button onClick={saveRows} disabled={saving || !validation?.upload_id} className="rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
            {active === "transactions" ? "Save to Database" : "Commit Valid Rows"}
          </button>
          {active === "ledger" && <StatusPill tone="amber" label={`Ignored entries: ${ignoredCount}`} />}
        </div>

        {active === "traces" && (
          <div className="mt-3 grid gap-2 md:grid-cols-4">
            <select
              value={meta.fy}
              onChange={(e) =>
                setMeta((p) => {
                  const fy = e.target.value;
                  if (!fy) {
                    return { ...p, fy: "", ay: "" };
                  }
                  return { ...p, fy, ay: fyToAy(fy) || p.ay };
                })
              }
              className="rounded border border-slate-300 px-2 py-1 text-sm"
            >
              <option value="">FY (All)</option>
              {fyOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <select value={meta.ay} onChange={(e) => setMeta((p) => ({ ...p, ay: e.target.value }))} className="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="">AY (All)</option>
              {ayOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <select value={meta.quarter} onChange={(e) => setMeta((p) => ({ ...p, quarter: e.target.value }))} className="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="">Quarter (All)</option>
              {quarterOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <select value={meta.return_type} onChange={(e) => setMeta((p) => ({ ...p, return_type: e.target.value }))} className="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="">Return Type (All)</option>
              {returnTypeOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <button onClick={loadSaved} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700">Load Latest Saved</button>
            <button onClick={deleteSaved} className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700">Delete Loaded Data</button>
          </div>
        )}
        {active === "transactions" && (
          <div className="mt-3 grid gap-2 md:grid-cols-4">
            <select value={txFy} onChange={(e) => setTxFy(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="">FY (All)</option>
              {txFyOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <select value={txBasis} onChange={(e) => setTxBasis(e.target.value as "accounting" | "invoice" | "both")} className="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="both">Both Dates</option>
              <option value="accounting">Accounting Date</option>
              <option value="invoice">Invoice Date</option>
            </select>
            <button onClick={loadSavedTransactions} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700">Load Saved</button>
            <button onClick={deleteLoadedTransactions} className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700">Delete Viewed Data</button>
            <button
              onClick={() => saveRows("prompt")}
              disabled={saving || !validation?.upload_id || !previewRows.length}
              className="rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
            >
              {saving ? "Saving..." : "Save to Database"}
            </button>
          </div>
        )}

        {(uploading || progress > 0) && (
          <div className="mt-3">
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="h-full bg-cyan-500 transition-all duration-500" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}
        {message && <p className="mt-3 text-sm text-slate-700">{message}</p>}
      </PageCard>

      {active === "traces" && (
        <PageCard title="TRACES Summary" subtitle="Live parsed summary and structured preview">
          <div className="mb-3 flex flex-wrap gap-2 text-xs">
            <StatusPill tone="emerald" label={`Challans: ${tracesSummary.challans}`} />
            <StatusPill tone="emerald" label={`Deductees: ${tracesSummary.deductees}`} />
            <StatusPill tone="amber" label={`Total Tax: ${tracesSummary.tax.toFixed(2)}`} />
            <StatusPill tone="slate" label={`Warnings: ${validation?.warnings?.length || 0}`} />
          </div>
          <div className="mb-3 flex gap-2 text-xs">
            {["deductor", "challans", "deductees"].map((x) => (
              <button key={x} onClick={() => setSelectedTab(x as any)} className={`rounded px-3 py-1 ${selectedTab === x ? "bg-slate-900 text-white" : "border border-slate-300 bg-white"}`}>
                {x === "deductor" ? "Deductor Info" : x.charAt(0).toUpperCase() + x.slice(1)}
              </button>
            ))}
          </div>
          {selectedTab === "deductor" && (
            <div className="max-h-64 overflow-auto rounded border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>{deductorColumns.map((c) => <th key={c.key} className="px-2 py-2 text-left">{c.label}</th>)}</tr>
                </thead>
                <tbody>
                  <tr>
                    {deductorColumns.map((c) => (
                      <td key={c.key} className="border-t border-slate-100 px-2 py-1">{String(structuredData?.batch_header?.[c.key] ?? "-")}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
          {selectedTab === "challans" && (
            <div className="max-h-64 overflow-auto rounded border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>
                    {challanColumns.map((c) => (
                      <th key={c.key} className="px-2 py-2 text-left">
                        <button type="button" className="flex items-center gap-1" onClick={() => openFilterPopup("challan", c.key)}>
                          <span>{c.label}</span><span>▼</span>
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sortedChallanRows.length ? sortedChallanRows.map((r: any, i: number) => (
                    <tr key={`ch-${i}`}>
                      {challanColumns.map((c) => {
                        const value =
                          c.key === "deductee_count"
                            ? (r?.deductees?.length ?? 0)
                            : r?.[c.key];
                        return (
                          <td key={c.key} className="border-t border-slate-100 px-2 py-1">
                            {value ?? "-"}
                          </td>
                        );
                      })}
                    </tr>
                  )) : <tr><td className="px-2 py-2 text-slate-500" colSpan={challanColumns.length}>No challans found for selected filters.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          {selectedTab === "deductees" && (
            <div className="max-h-64 overflow-auto rounded border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>
                    {deducteeColumns.map((c) => (
                      <th key={c.key} className="px-2 py-2 text-left">
                        <button type="button" className="flex items-center gap-1" onClick={() => openFilterPopup("deductee", c.key)}>
                          <span>{c.label}</span><span>▼</span>
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sortedDeducteeRows.length ? sortedDeducteeRows.map((r: any, i: number) => (
                    <tr key={`dd-${i}`}>
                      {deducteeColumns.map((c) => (
                        <td key={c.key} className="border-t border-slate-100 px-2 py-1">{String(r?.[c.key] ?? "-")}</td>
                      ))}
                    </tr>
                  )) : <tr><td className="px-2 py-2 text-slate-500" colSpan={deducteeColumns.length}>No deductees found for selected filters.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </PageCard>
      )}
      {active === "transactions" && (Boolean(validation) || Boolean(file)) && (
        <PageCard title="Transactions Preview" subtitle="Books-style upload preview table">
          <div className="mb-3">
            <button
              onClick={() => saveRows("prompt")}
              disabled={saving || !validation?.upload_id || !previewRows.length}
              className="rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
            >
              {saving ? "Saving..." : "Save Viewed Data to Database"}
            </button>
          </div>
          {validation && (
            <div className="mb-3 flex flex-wrap gap-2 text-xs">
              <StatusPill tone="slate" label={`Total Rows: ${validation.total_rows || 0}`} />
              <StatusPill tone="emerald" label={`Valid Rows: ${validation.valid_rows || 0}`} />
              <StatusPill tone="rose" label={`Invalid Rows: ${validation.invalid_rows || 0}`} />
              <StatusPill tone="amber" label={`Errors: ${validation.error_count || 0}`} />
            </div>
          )}
          <div className="mb-3 flex flex-wrap gap-2 text-xs">
            <StatusPill tone="slate" label={`Rows: ${txRows.length}`} />
            <StatusPill tone="emerald" label={`Valid: ${txTotals.valid}`} />
            <StatusPill tone="rose" label={`Invalid: ${txTotals.invalid}`} />
            <StatusPill tone="amber" label={`Amount: ${txTotals.amount.toFixed(2)}`} />
            <StatusPill tone="amber" label={`Books TDS: ${txTotals.booksTds.toFixed(2)}`} />
          </div>
          <div className="mb-3 flex flex-wrap gap-2">
            <input
              value={txSearch}
              onChange={(e) => {
                setTxSearch(e.target.value);
                setTxPage(1);
              }}
              placeholder="Search any field"
              className="rounded border border-slate-300 px-2 py-1 text-sm"
            />
            <select value={txSortBy} onChange={(e) => setTxSortBy(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm">
              {txColumns.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <select value={txSortDir} onChange={(e) => setTxSortDir(e.target.value as "asc" | "desc")} className="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="asc">Asc</option>
              <option value="desc">Desc</option>
            </select>
            <button onClick={() => setTxPage((p) => Math.max(1, p - 1))} className="rounded border border-slate-300 bg-white px-3 py-1 text-sm">Prev</button>
            <button onClick={() => setTxPage((p) => (p * txPageSize < txRows.length ? p + 1 : p))} className="rounded border border-slate-300 bg-white px-3 py-1 text-sm">Next</button>
          </div>
          {txRows.length > 0 ? (
            <div className="max-h-80 overflow-auto rounded border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>
                    {txColumns.map((c) => (
                      <th key={c} className="px-2 py-2 text-left">
                        <button type="button" className="flex items-center gap-1" onClick={() => openFilterPopup("tx", c)}>
                          <span>{txColumnLabels[c] || c}</span><span>▼</span>
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {txPagedRows.map((r: any, i) => (
                    <tr key={`tx-${i}`} className={String(r?.status || "") === "invalid" ? "bg-rose-50" : "bg-white"}>
                      {txColumns.map((c) => <td key={c} className="border-t border-slate-100 px-2 py-1">{String(r?.[c] ?? "")}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
              No transaction rows to preview yet. Upload a populated transaction file or use <strong>Download Template</strong> first.
            </div>
          )}
          {Boolean(validation?.errors?.length) && (
            <div className="mt-3 max-h-48 overflow-auto rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800">
              <p className="mb-1 font-semibold">Validation Errors</p>
              <table className="min-w-full">
                <thead>
                  <tr>
                    <th className="px-2 py-1 text-left">Row</th>
                    <th className="px-2 py-1 text-left">Code</th>
                    <th className="px-2 py-1 text-left">Message</th>
                  </tr>
                </thead>
                <tbody>
                  {(validation?.errors || []).slice(0, 100).map((err, idx) => (
                    <tr key={`txe-${idx}`}>
                      <td className="px-2 py-1">{err.row_number}</td>
                      <td className="px-2 py-1">{err.error_code}</td>
                      <td className="px-2 py-1">{err.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PageCard>
      )}
      {filterPopup.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div className="w-[320px] rounded-lg bg-white p-3 shadow-xl">
            <div className="flex gap-2 text-sm">
              <button className="rounded border border-slate-300 px-2 py-1" onClick={() => setSortState({ table: filterPopup.table, col: filterPopup.col, dir: "asc" })}>Sort A to Z</button>
              <button className="rounded border border-slate-300 px-2 py-1" onClick={() => setSortState({ table: filterPopup.table, col: filterPopup.col, dir: "desc" })}>Sort Z to A</button>
            </div>
            <div className="mt-2">
              <input
                value={filterSearch}
                onChange={(e) => setFilterSearch(e.target.value)}
                placeholder="Search"
                className="w-full rounded border border-slate-300 px-2 py-1 text-sm"
              />
            </div>
            <div className="mt-2 max-h-56 overflow-auto rounded border border-slate-200 p-2 text-sm">
              <label className="mb-1 flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={popupOptions.length > 0 && popupOptions.every((v) => filterTempSelection.includes(v))}
                  onChange={(e) => {
                    if (e.target.checked) setFilterTempSelection(Array.from(new Set([...filterTempSelection, ...popupOptions])));
                    else setFilterTempSelection((prev) => prev.filter((x) => !popupOptions.includes(x)));
                  }}
                />
                <span>(Select All)</span>
              </label>
              {popupOptions.map((v) => (
                <label key={v} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={filterTempSelection.includes(v)}
                    onChange={(e) =>
                      setFilterTempSelection((prev) =>
                        e.target.checked ? Array.from(new Set([...prev, v])) : prev.filter((x) => x !== v),
                      )
                    }
                  />
                  <span>{v}</span>
                </label>
              ))}
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button className="rounded border border-slate-300 px-3 py-1 text-sm" onClick={() => setFilterPopup({ open: false, table: "challan", col: "" })}>Cancel</button>
              <button
                className="rounded border border-slate-900 bg-slate-900 px-3 py-1 text-sm text-white"
                onClick={() => {
                  if (filterPopup.table === "challan") {
                    setChallanFilters((p) => ({ ...p, [filterPopup.col]: filterTempSelection }));
                  } else if (filterPopup.table === "deductee") {
                    setDeducteeFilters((p) => ({ ...p, [filterPopup.col]: filterTempSelection }));
                  } else {
                    setTxFilters((p) => ({ ...p, [filterPopup.col]: filterTempSelection }));
                  }
                  setFilterPopup({ open: false, table: "challan", col: "" });
                }}
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
      {saveConflict.show && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div className="w-[420px] rounded-lg bg-white p-4 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Data Already Exists</h3>
            <p className="mt-2 text-sm text-slate-700">Found {saveConflict.existingCount} saved dataset(s) for this Entity/FY/AY/Quarter/Return Type.</p>
            <p className="mt-1 text-sm text-slate-700">Choose how to save this parsed file:</p>
            <div className="mt-4 flex justify-end gap-2">
              <button className="rounded border border-slate-300 px-3 py-1 text-sm" onClick={() => setSaveConflict({ show: false, existingCount: 0 })}>Cancel</button>
              <button className="rounded border border-amber-300 bg-amber-50 px-3 py-1 text-sm text-amber-800" onClick={() => saveParsedTraces("append")}>Append</button>
              <button className="rounded border border-rose-300 bg-rose-50 px-3 py-1 text-sm text-rose-800" onClick={() => saveParsedTraces("overwrite")}>Overwrite All</button>
            </div>
          </div>
        </div>
      )}
      {txSaveConflict.show && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div className="max-h-[85vh] w-[95vw] overflow-auto rounded-lg bg-white p-4 shadow-xl md:w-[1100px]">
            <h3 className="text-base font-semibold text-slate-900">Duplicate Records Found ({txSaveConflict.count})</h3>
            <p className="mt-1 text-sm text-slate-600">Review changed fields, then choose overwrite or append.</p>
            <div className="mt-3 max-h-[55vh] overflow-auto rounded border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>
                    <th className="px-2 py-2 text-left">Record Key</th>
                    <th className="px-2 py-2 text-left">Field</th>
                    <th className="px-2 py-2 text-left">Existing Value</th>
                    <th className="px-2 py-2 text-left">New Value</th>
                  </tr>
                </thead>
                <tbody>
                  {txSaveConflict.duplicates.map((d: any, i: number) => {
                    const changed = (d?.changed_fields || []) as string[];
                    if (!changed.length) {
                      return (
                        <tr key={`dup-${i}`} className="align-top">
                          <td className="border-t border-slate-100 px-2 py-1">{String(d?.record_key || "-")}</td>
                          <td className="border-t border-slate-100 px-2 py-1 text-slate-500" colSpan={3}>No field changes detected</td>
                        </tr>
                      );
                    }
                    return changed.map((field: string, idx: number) => (
                      <tr key={`dup-${i}-${field}`} className="align-top">
                        {idx === 0 ? (
                          <td className="border-t border-slate-100 px-2 py-1 font-semibold" rowSpan={changed.length}>
                            {String(d?.record_key || "-")}
                          </td>
                        ) : null}
                        <td className="border-t border-slate-100 px-2 py-1">{field}</td>
                        <td className="border-t border-slate-100 px-2 py-1 bg-rose-50">
                          {String(d?.existing_data?.[field] ?? "-")}
                        </td>
                        <td className="border-t border-slate-100 px-2 py-1 bg-emerald-50">
                          {String(d?.new_data?.[field] ?? "-")}
                        </td>
                      </tr>
                    ));
                  })}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button className="rounded border border-slate-300 px-3 py-1 text-sm" onClick={() => setTxSaveConflict({ show: false, duplicates: [], count: 0 })}>Cancel</button>
              <button
                className="rounded border border-amber-300 bg-amber-50 px-3 py-1 text-sm text-amber-700"
                onClick={async () => {
                  setTxSaveConflict({ show: false, duplicates: [], count: 0 });
                  await saveRows("append");
                }}
              >
                Append
              </button>
              <button
                className="rounded border border-rose-300 bg-rose-50 px-3 py-1 text-sm text-rose-700"
                onClick={async () => {
                  setTxSaveConflict({ show: false, duplicates: [], count: 0 });
                  await saveRows("overwrite");
                }}
              >
                Overwrite
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
