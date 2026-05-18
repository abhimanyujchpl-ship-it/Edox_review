import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import api from "../../../lib/api";
import { formatCurrency, formatDate, formatNumber } from "../../../lib/utils";

type ExplainMeta = {
  method: string;
  method_label: string;
  section: string;
  metric: string;
  item_name: string;
  godown: string;
  date_from: string;
  date_to: string;
};

type ExplainBucket = {
  qty: number;
  rate: number;
  value: number;
};

type ExplainSummary = {
  opening: ExplainBucket;
  inward: ExplainBucket;
  outward: ExplainBucket;
  closing: ExplainBucket;
};

type DetailRow = {
  source_kind?: string | null;
  source_date?: string | null;
  voucher_id?: number | null;
  voucher_number?: string | null;
  voucher_type?: string | null;
  particulars?: string | null;
  qty_taken?: number;
  layer_rate?: number;
  value_taken?: number;
  layer_qty_before?: number;
  layer_qty_after?: number;
  qty_considered?: number;
  rate_considered?: number;
  value_considered?: number;
};

type EventRow = {
  voucher_id?: number | null;
  voucher_number?: string | null;
  voucher_date?: string;
  voucher_type?: string | null;
  particulars?: string | null;
  direction?: string;
  is_value_only?: boolean;
  qty?: number;
  input_rate?: number;
  input_value?: number;
  effective_rate?: number;
  effective_value?: number;
  before_qty?: number;
  before_value?: number;
  after_qty?: number;
  after_value?: number;
  detail_kind?: string | null;
  window_days?: number | null;
  detail_rows?: DetailRow[];
};

type ClosingLayerRow = {
  source_kind?: string | null;
  source_date?: string | null;
  voucher_id?: number | null;
  voucher_number?: string | null;
  voucher_type?: string | null;
  particulars?: string | null;
  qty_balance?: number;
  rate?: number;
  value?: number;
};

type ExplainResponse = {
  meta: ExplainMeta;
  summary: ExplainSummary;
  rows: Array<EventRow | ClosingLayerRow>;
  opening_events: EventRow[];
  period_events: EventRow[];
  closing_layers: ClosingLayerRow[];
  formula_lines: string[];
  notes: string[];
};

const EMPTY_SUMMARY: ExplainSummary = {
  opening: { qty: 0, rate: 0, value: 0 },
  inward: { qty: 0, rate: 0, value: 0 },
  outward: { qty: 0, rate: 0, value: 0 },
  closing: { qty: 0, rate: 0, value: 0 }
};

function readBoolParam(params: URLSearchParams, key: string, fallback = false): boolean {
  const value = (params.get(key) || "").trim().toLowerCase();
  if (!value) return fallback;
  return value === "1" || value === "true" || value === "yes" || value === "on";
}

export default function StockValuationExplainPage() {
  const [searchParams] = useSearchParams();
  const [loading, setLoading] = useState(false);
  const [meta, setMeta] = useState<ExplainMeta | null>(null);
  const [summary, setSummary] = useState<ExplainSummary>(EMPTY_SUMMARY);
  const [rows, setRows] = useState<Array<EventRow | ClosingLayerRow>>([]);
  const [closingLayers, setClosingLayers] = useState<ClosingLayerRow[]>([]);
  const [formulaLines, setFormulaLines] = useState<string[]>([]);
  const [notes, setNotes] = useState<string[]>([]);

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const response = await api.get<ExplainResponse>("/reports/stock-valuation/explain", {
          params: {
            item_name: searchParams.get("item_name") || "",
            date_from: searchParams.get("date_from") || "",
            date_to: searchParams.get("date_to") || "",
            method: searchParams.get("method") || "fifo_perpetual",
            section: searchParams.get("section") || "closing",
            metric: searchParams.get("metric") || "value",
            godown: searchParams.get("godown") || undefined,
            exclude_exact_match_stock_journal_pairs:
              readBoolParam(searchParams, "exclude_exact_match_stock_journal_pairs", false) || undefined
          }
        });
        setMeta(response.data.meta || null);
        setSummary(response.data.summary || EMPTY_SUMMARY);
        setRows(response.data.rows || []);
        setClosingLayers(response.data.closing_layers || []);
        setFormulaLines(response.data.formula_lines || []);
        setNotes(response.data.notes || []);
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [searchParams]);

  const contributionRows = useMemo(() => {
    return (rows as EventRow[]).flatMap((row) =>
      (row.detail_rows || []).map((detail) => ({
        parent_date: row.voucher_date || "",
        parent_number: row.voucher_number || "",
        parent_type: row.voucher_type || "",
        parent_particulars: row.particulars || "",
        parent_direction: row.direction || "",
        ...detail
      }))
    );
  }, [rows]);

  const showClosingLayers = (meta?.section || "") === "closing" && closingLayers.length > 0;

  return (
    <div className="max-w-[1800px] mx-auto p-4 space-y-4">
      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <h1 className="text-xl font-bold text-slate-900">
          {meta?.item_name || "Stock Valuation"} {meta ? `- ${meta.method_label}` : ""}
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          {meta?.godown || "All Godowns"} | {(meta?.section || "").toUpperCase()} {(meta?.metric || "").toUpperCase()} |{" "}
          {meta?.date_from ? formatDate(meta.date_from) : "-"} to {meta?.date_to ? formatDate(meta.date_to) : "-"}
        </p>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Summary</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider text-[10px]">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">Section</th>
                <th className="px-3 py-2 text-right font-semibold">Qty</th>
                <th className="px-3 py-2 text-right font-semibold">Rate</th>
                <th className="px-3 py-2 text-right font-semibold">Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(["opening", "inward", "outward", "closing"] as const).map((section) => (
                <tr key={section}>
                  <td className="px-3 py-2.5 font-medium text-slate-800 capitalize">{section}</td>
                  <td className="px-3 py-2.5 text-right">{formatNumber(summary[section].qty)}</td>
                  <td className="px-3 py-2.5 text-right">{formatCurrency(summary[section].rate)}</td>
                  <td className="px-3 py-2.5 text-right">{formatCurrency(summary[section].value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <h2 className="text-sm font-semibold text-slate-900">Formula</h2>
          <div className="mt-3 space-y-2 text-xs text-slate-700">
            {formulaLines.map((line, idx) => (
              <div key={idx} className="rounded-lg bg-slate-50 px-3 py-2">
                {line}
              </div>
            ))}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <h2 className="text-sm font-semibold text-slate-900">Notes</h2>
          <div className="mt-3 space-y-2 text-xs text-slate-700">
            {notes.length === 0 ? <div className="rounded-lg bg-slate-50 px-3 py-2">No additional notes.</div> : null}
            {notes.map((line, idx) => (
              <div key={idx} className="rounded-lg bg-slate-50 px-3 py-2">
                {line}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">
            {showClosingLayers ? "Closing Layers / Included Transactions" : "Selected Transactions"}
          </h2>
        </div>
        <div className="overflow-x-auto">
          {loading ? (
            <div className="px-4 py-8 text-center text-sm text-slate-400">Loading...</div>
          ) : showClosingLayers ? (
            <table className="w-full text-xs whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Source</th>
                  <th className="px-3 py-2 text-left font-semibold">Date</th>
                  <th className="px-3 py-2 text-left font-semibold">Voucher No</th>
                  <th className="px-3 py-2 text-left font-semibold">Voucher Type</th>
                  <th className="px-3 py-2 text-left font-semibold">Particulars</th>
                  <th className="px-3 py-2 text-right font-semibold">Qty Balance</th>
                  <th className="px-3 py-2 text-right font-semibold">Rate</th>
                  <th className="px-3 py-2 text-right font-semibold">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {closingLayers.map((row, idx) => (
                  <tr key={`${row.voucher_id || "layer"}_${idx}`}>
                    <td className="px-3 py-2.5">{row.source_kind || "-"}</td>
                    <td className="px-3 py-2.5">{row.source_date ? formatDate(row.source_date) : "-"}</td>
                    <td className="px-3 py-2.5">{row.voucher_number || "-"}</td>
                    <td className="px-3 py-2.5">{row.voucher_type || "-"}</td>
                    <td className="px-3 py-2.5">{row.particulars || "-"}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.qty_balance || 0)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.rate || 0)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.value || 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-xs whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Date</th>
                  <th className="px-3 py-2 text-left font-semibold">Voucher No</th>
                  <th className="px-3 py-2 text-left font-semibold">Voucher Type</th>
                  <th className="px-3 py-2 text-left font-semibold">Particulars</th>
                  <th className="px-3 py-2 text-left font-semibold">Dir</th>
                  <th className="px-3 py-2 text-right font-semibold">Qty</th>
                  <th className="px-3 py-2 text-right font-semibold">Input Rate</th>
                  <th className="px-3 py-2 text-right font-semibold">Input Value</th>
                  <th className="px-3 py-2 text-right font-semibold">Effective Rate</th>
                  <th className="px-3 py-2 text-right font-semibold">Effective Value</th>
                  <th className="px-3 py-2 text-right font-semibold">After Qty</th>
                  <th className="px-3 py-2 text-right font-semibold">After Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(rows as EventRow[]).map((row, idx) => (
                  <tr key={`${row.voucher_id || "event"}_${idx}`}>
                    <td className="px-3 py-2.5">{row.voucher_date ? formatDate(row.voucher_date) : "-"}</td>
                    <td className="px-3 py-2.5">{row.voucher_number || "-"}</td>
                    <td className="px-3 py-2.5">{row.voucher_type || "-"}</td>
                    <td className="px-3 py-2.5">{row.particulars || "-"}</td>
                    <td className="px-3 py-2.5 uppercase">{row.direction || "-"}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.qty || 0)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.input_rate || 0)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.input_value || 0)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.effective_rate || 0)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.effective_value || 0)}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.after_qty || 0)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.after_value || 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {!showClosingLayers && contributionRows.length > 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Contribution Detail</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Parent Date</th>
                  <th className="px-3 py-2 text-left font-semibold">Parent Voucher</th>
                  <th className="px-3 py-2 text-left font-semibold">Parent Type</th>
                  <th className="px-3 py-2 text-left font-semibold">Source</th>
                  <th className="px-3 py-2 text-left font-semibold">Source Date</th>
                  <th className="px-3 py-2 text-left font-semibold">Source Voucher</th>
                  <th className="px-3 py-2 text-left font-semibold">Particulars</th>
                  <th className="px-3 py-2 text-right font-semibold">Qty</th>
                  <th className="px-3 py-2 text-right font-semibold">Rate</th>
                  <th className="px-3 py-2 text-right font-semibold">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {contributionRows.map((row, idx) => (
                  <tr key={`${row.parent_number}_${idx}`}>
                    <td className="px-3 py-2.5">{row.parent_date ? formatDate(row.parent_date) : "-"}</td>
                    <td className="px-3 py-2.5">{row.parent_number || "-"}</td>
                    <td className="px-3 py-2.5">{row.parent_type || "-"}</td>
                    <td className="px-3 py-2.5">{row.source_kind || "-"}</td>
                    <td className="px-3 py-2.5">{row.source_date ? formatDate(row.source_date) : "-"}</td>
                    <td className="px-3 py-2.5">{row.voucher_number || "-"}</td>
                    <td className="px-3 py-2.5">{row.particulars || "-"}</td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(row.qty_taken || row.qty_considered || 0)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.layer_rate || row.rate_considered || 0)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.value_taken || row.value_considered || 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
