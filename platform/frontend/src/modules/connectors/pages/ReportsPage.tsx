import { useEffect, useMemo, useState } from "react";
import { Filter, Search } from "lucide-react";
import api from "../../../lib/api";
import ExportButtons from "../../../components/ExportButtons";
import { exportCsv, exportExcel, type ExportColumn } from "../../../lib/export";
import { formatDate, formatNumber } from "../../../lib/utils";
import { useToast } from "../../../contexts/ToastContext";
import { useSelectedBookId, useSelectedCompanyId } from "../lib/selection";

type ReportBlockKey = "duties_taxes";

type BookDataRow = {
  line_id: number;
  voucher_id: number;
  voucher_date: string | null;
  voucher_number: string | null;
  voucher_type: string | null;
  party_name: string | null;
  party_gstin: string | null;
  reference_number: string | null;
  account_name: string;
  account_group: string | null;
  dr_amount: number;
  cr_amount: number;
  igst_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  cess_amount: number;
  igst_output_amount: number;
  cgst_output_amount: number;
  sgst_output_amount: number;
  igst_input_amount: number;
  cgst_input_amount: number;
  sgst_input_amount: number;
  igst_output_rcm_amount: number;
  cgst_output_rcm_amount: number;
  sgst_output_rcm_amount: number;
  igst_input_rcm_amount: number;
  cgst_input_rcm_amount: number;
  sgst_input_rcm_amount: number;
  igst_import_amount: number;
};

type BookDataResponse = {
  total: number;
  page: number;
  page_size: number;
  items: BookDataRow[];
};

type DutiesTaxesRow = Record<string, string | number | null>;

const REPORT_BLOCKS: Array<{ key: ReportBlockKey; title: string; hint: string }> = [
  {
    key: "duties_taxes",
    title: "Duties & Taxes Report",
    hint: "Template mapped from shared format",
  },
];

const TEMPLATE_HEADERS = [
  "S. NO",
  "Main Head",
  "Sub Head",
  "Further Sub head",
  "Expense Ledger Name",
  "Date",
  "Voucher No.",
  "Voucher Type",
  "Reference",
  "Reference Date",
  "Party Name",
  "GSTIN",
  "PAN",
  "DR/CR",
  "Respective PnL  Amount/ Asset Amount (Dr)",
  "Respective PnL  Amount/ Asset Amount (Cr)",
  "IGST Output",
  "CGST Output",
  "SGST Output",
  "IGST Input",
  "CGST Input",
  "SGST Input",
  "IGST Output RCM",
  "CGST Output RCM",
  "SGST Output RCM",
  "IGST Input RCM",
  "CGST Input RCM",
  "SGST Input RCM",
  "IGST Import",
  "IGST",
  "CGST",
  "SGST",
  "GSTR 3B",
  "GSTR Credit Ledger",
  "GSTR Cash Ledger",
] as const;

const PAGE_SIZES = [50, 100, 250, 500];

function fyStartIso(): string {
  const now = new Date();
  const year = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${year}-04-01`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function toDutiesTaxesRow(raw: BookDataRow, serialNo: number): DutiesTaxesRow {
  const dr = Number(raw.dr_amount || 0);
  const cr = Number(raw.cr_amount || 0);
  const igst = Number(raw.igst_amount || 0);
  const cgst = Number(raw.cgst_amount || 0);
  const sgst = Number(raw.sgst_amount || 0);
  const igstOutput = Number(raw.igst_output_amount || 0);
  const cgstOutput = Number(raw.cgst_output_amount || 0);
  const sgstOutput = Number(raw.sgst_output_amount || 0);
  const igstInput = Number(raw.igst_input_amount || 0);
  const cgstInput = Number(raw.cgst_input_amount || 0);
  const sgstInput = Number(raw.sgst_input_amount || 0);
  const igstOutputRcm = Number(raw.igst_output_rcm_amount || 0);
  const cgstOutputRcm = Number(raw.cgst_output_rcm_amount || 0);
  const sgstOutputRcm = Number(raw.sgst_output_rcm_amount || 0);
  const igstInputRcm = Number(raw.igst_input_rcm_amount || 0);
  const cgstInputRcm = Number(raw.cgst_input_rcm_amount || 0);
  const sgstInputRcm = Number(raw.sgst_input_rcm_amount || 0);
  const igstImport = Number(raw.igst_import_amount || 0);
  const drCr = dr > 0 ? "Dr" : cr > 0 ? "Cr" : "";

  return {
    "S. NO": serialNo,
    "Main Head": raw.account_group || "",
    "Sub Head": raw.account_group || "",
    "Further Sub head": raw.account_group || "",
    "Expense Ledger Name": raw.account_name || "",
    "Date": raw.voucher_date ? formatDate(raw.voucher_date) : "",
    "Voucher No.": raw.voucher_number || "",
    "Voucher Type": raw.voucher_type || "",
    "Reference": raw.reference_number || "",
    "Reference Date": "",
    "Party Name": raw.party_name || "",
    GSTIN: raw.party_gstin || "",
    PAN: "",
    "DR/CR": drCr,
    "Respective PnL  Amount/ Asset Amount (Dr)": dr || 0,
    "Respective PnL  Amount/ Asset Amount (Cr)": cr || 0,
    "IGST Output": igstOutput,
    "CGST Output": cgstOutput,
    "SGST Output": sgstOutput,
    "IGST Input": igstInput,
    "CGST Input": cgstInput,
    "SGST Input": sgstInput,
    "IGST Output RCM": igstOutputRcm,
    "CGST Output RCM": cgstOutputRcm,
    "SGST Output RCM": sgstOutputRcm,
    "IGST Input RCM": igstInputRcm,
    "CGST Input RCM": cgstInputRcm,
    "SGST Input RCM": sgstInputRcm,
    "IGST Import": igstImport,
    IGST: igst,
    CGST: cgst,
    SGST: sgst,
    "GSTR 3B": igst + cgst + sgst,
    "GSTR Credit Ledger": "",
    "GSTR Cash Ledger": 0,
  };
}

export default function ReportsPage() {
  const toast = useToast();
  const selectedCompanyId = useSelectedCompanyId();
  const selectedBookId = useSelectedBookId();
  const [activeBlock, setActiveBlock] = useState<ReportBlockKey>("duties_taxes");
  const [rows, setRows] = useState<DutiesTaxesRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [filters, setFilters] = useState({
    search: "",
    date_from: fyStartIso(),
    date_to: todayIso(),
  });

  async function loadData(nextPage = page, nextPageSize = pageSize) {
    if (!selectedCompanyId) {
      setRows([]);
      setTotal(0);
      return;
    }
    setLoading(true);
    try {
      const response = await api.get<BookDataResponse>("/reports/book-data", {
        params: {
          company_id: selectedCompanyId,
          entity_book_id: selectedBookId || undefined,
          page: nextPage,
          page_size: nextPageSize,
          search: filters.search || undefined,
          date_from: filters.date_from || undefined,
          date_to: filters.date_to || undefined,
        },
      });
      const items = response.data.items || [];
      const transformed = items.map((row, idx) => toDutiesTaxesRow(row, (nextPage - 1) * nextPageSize + idx + 1));
      setRows(transformed);
      setTotal(response.data.total || 0);
    } finally {
      setLoading(false);
    }
  }

  const exportColumns: ExportColumn<DutiesTaxesRow>[] = useMemo(
    () => TEMPLATE_HEADERS.map((header) => ({ header, value: (row) => row[header] ?? "" })),
    []
  );

  async function fetchAllRowsForExport(): Promise<DutiesTaxesRow[]> {
    if (!selectedCompanyId) return [];
    const chunk = 500;
    let nextPage = 1;
    const allRows: DutiesTaxesRow[] = [];
    while (true) {
      const response = await api.get<BookDataResponse>("/reports/book-data", {
        params: {
          company_id: selectedCompanyId,
          entity_book_id: selectedBookId || undefined,
          page: nextPage,
          page_size: chunk,
          search: filters.search || undefined,
          date_from: filters.date_from || undefined,
          date_to: filters.date_to || undefined,
        },
      });
      const items = response.data.items || [];
      allRows.push(...items.map((row, idx) => toDutiesTaxesRow(row, (nextPage - 1) * chunk + idx + 1)));
      if (items.length === 0 || allRows.length >= (response.data.total || 0) || nextPage > 10000) break;
      nextPage += 1;
    }
    return allRows;
  }

  async function onExportCsv() {
    const data = await fetchAllRowsForExport();
    exportCsv(`duties_taxes_report_${new Date().toISOString().slice(0, 10)}`, exportColumns, data);
  }

  async function onExportExcel() {
    const data = await fetchAllRowsForExport();
    exportExcel(`duties_taxes_report_${new Date().toISOString().slice(0, 10)}`, exportColumns, data);
  }

  useEffect(() => {
    setPage(1);
    void loadData(1, pageSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCompanyId, selectedBookId]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4 max-w-[1800px]">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">Report</h1>
        <div className="text-right">
          <div className="text-xs text-slate-500">{formatNumber(total)} row(s)</div>
          <div className="text-[10px] text-slate-400">
            Scope: Company {selectedCompanyId || "-"} / Book {selectedBookId || "All"}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-2">
        {REPORT_BLOCKS.map((block) => {
          const active = activeBlock === block.key;
          return (
            <button
              key={block.key}
              onClick={() => setActiveBlock(block.key)}
              className={`rounded-xl border px-3 py-2 text-left transition ${
                active ? "border-primary-600 bg-primary-50" : "border-slate-200 bg-white hover:bg-slate-50"
              }`}
            >
              <div className={`text-xs font-semibold ${active ? "text-primary-700" : "text-slate-800"}`}>{block.title}</div>
              <div className="text-[10px] text-slate-500 mt-1">{block.hint}</div>
            </button>
          );
        })}
      </div>

      {activeBlock === "duties_taxes" ? (
        <>
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="flex flex-wrap gap-2 items-end">
              <div>
                <label className="block text-[10px] font-medium text-slate-500 mb-1">From</label>
                <input
                  type="date"
                  value={filters.date_from}
                  onChange={(event) => setFilters((prev) => ({ ...prev, date_from: event.target.value }))}
                  className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
                />
              </div>

              <div>
                <label className="block text-[10px] font-medium text-slate-500 mb-1">To</label>
                <input
                  type="date"
                  value={filters.date_to}
                  onChange={(event) => setFilters((prev) => ({ ...prev, date_to: event.target.value }))}
                  className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
                />
              </div>

              <div className="relative min-w-[260px]">
                <label className="block text-[10px] font-medium text-slate-500 mb-1">Search</label>
                <Search className="w-3.5 h-3.5 absolute left-3 bottom-2.5 text-slate-400" />
                <input
                  value={filters.search}
                  onChange={(event) => setFilters((prev) => ({ ...prev, search: event.target.value }))}
                  placeholder="Voucher, party, account, narration"
                  className="h-9 w-full pl-8 pr-3 rounded-lg border border-slate-200 text-xs"
                />
              </div>

              <button
                onClick={() => {
                  if (!selectedCompanyId) {
                    toast.warning("Select a company from the top bar first.");
                    return;
                  }
                  setPage(1);
                  loadData(1, pageSize);
                }}
                className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5"
              >
                <Filter className="w-3.5 h-3.5" />
                Run
              </button>

              <ExportButtons
                onExportCsv={onExportCsv}
                onExportExcel={onExportExcel}
                disabled={loading || total === 0 || !selectedCompanyId}
              />
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
                  <tr>
                    {TEMPLATE_HEADERS.map((header) => (
                      <th key={header} className="px-3 py-2.5 text-left font-semibold">
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={TEMPLATE_HEADERS.length} className="px-3 py-6 text-center text-slate-400">
                        Loading report...
                      </td>
                    </tr>
                  ) : rows.length === 0 ? (
                    <tr>
                      <td colSpan={TEMPLATE_HEADERS.length} className="px-3 py-6 text-center text-slate-400">
                        No rows found. Run the report for selected period.
                      </td>
                    </tr>
                  ) : (
                    rows.map((row, idx) => (
                      <tr key={`${row["S. NO"]}_${idx}`} className="hover:bg-slate-50">
                        {TEMPLATE_HEADERS.map((header) => (
                          <td key={header} className="px-3 py-2.5">
                            {String(row[header] ?? "")}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <span>Page size</span>
                <select
                  value={pageSize}
                  onChange={(event) => {
                    const nextSize = Number(event.target.value);
                    setPageSize(nextSize);
                    setPage(1);
                    loadData(1, nextSize);
                  }}
                  className="h-7 px-2 rounded border border-slate-200 bg-white"
                >
                  {PAGE_SIZES.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <button
                  className="h-8 px-3 rounded border border-slate-200 bg-white disabled:opacity-40"
                  disabled={page <= 1 || loading}
                  onClick={() => {
                    const next = Math.max(1, page - 1);
                    setPage(next);
                    loadData(next, pageSize);
                  }}
                >
                  Prev
                </button>
                <span>
                  Page {page} / {totalPages}
                </span>
                <button
                  className="h-8 px-3 rounded border border-slate-200 bg-white disabled:opacity-40"
                  disabled={page >= totalPages || loading}
                  onClick={() => {
                    const next = Math.min(totalPages, page + 1);
                    setPage(next);
                    loadData(next, pageSize);
                  }}
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

