import { Fragment, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { RefreshCw, X } from "lucide-react";
import api from "../../../lib/api";
import { formatCurrency, formatDate, formatNumber } from "../../../lib/utils";
import { useSelectedBookId, useSelectedCompanyId } from "../lib/selection";

type VoucherDetail = {
  header: {
    id: number;
    voucher_number: string | null;
    voucher_type: string;
    voucher_date: string;
    effective_date: string | null;
    party_name: string | null;
    party_gstin: string | null;
    place_of_supply: string | null;
    reference_number: string | null;
    reference_date: string | null;
    narration: string | null;
    amount: number | null;
    is_cancelled: boolean;
    is_optional: boolean;
    irn: string | null;
    irn_ack_number: string | null;
    eway_bill_number: string | null;
    vehicle_number: string | null;
    transport_mode: string | null;
    transporter_name: string | null;
    transporter_id: string | null;
    distance_km: number | null;
    bill_to_name: string | null;
    bill_to_address: string | null;
    ship_to_name: string | null;
    ship_to_address: string | null;
    entered_by: string | null;
    altered_by: string | null;
    extra?: Record<string, string | number | null> | null;
  };
  ledger_lines: Array<{
    id: number;
    ledger_name: string;
    amount: number;
    is_debit: boolean;
    cost_centre?: string | null;
    cost_centre_status?: string | null;
    cost_centre_allocated_amount?: number | null;
    cost_centre_allocation_gap?: number | null;
    extra?: { source?: string } | null;
    bill_allocations?: Array<{
      type_of_ref?: string | null;
      name?: string | null;
      credit_period?: string | null;
      due_date?: string | null;
      amount?: number | null;
      is_debit?: boolean | null;
    }> | null;
  }>;
  inventory_lines: Array<{
    id: number;
    item_name: string;
    quantity: number | null;
    rate: number | null;
    amount: number | null;
    unit: string | null;
    hsn_code: string | null;
    discount: number | null;
    godown: string | null;
    batch_name: string | null;
    tracking_number: string | null;
  }>;
  tax_lines: Array<{
    id: number;
    tax_type: string;
    tax_rate: number | null;
    taxable_amount: number | null;
    tax_amount: number | null;
    ledger_name: string | null;
  }>;
};

export default function VoucherDetailDrawer({
  open,
  voucherId,
  companyId,
  bookId,
  onClose
}: {
  open: boolean;
  voucherId: number | null;
  companyId?: number | null;
  bookId?: number | null;
  onClose: () => void;
}) {
  const selectedCompanyId = useSelectedCompanyId();
  const selectedBookId = useSelectedBookId();
  const effectiveCompanyId = companyId === undefined ? selectedCompanyId : companyId;
  const effectiveBookId = bookId === undefined ? selectedBookId : bookId;
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detail, setDetail] = useState<VoucherDetail | null>(null);

  useEffect(() => {
    if (!open || !voucherId) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);

    const loadVoucherDetail = async () => {
      const fetchDetail = (includeSelectedBook: boolean) =>
        api.get<VoucherDetail>(`/reports/vouchers/${voucherId}`, {
          params: {
            company_id: effectiveCompanyId || undefined,
            entity_book_id: includeSelectedBook && effectiveBookId ? effectiveBookId : undefined,
          },
        });

      try {
        const response = await fetchDetail(true);
        if (!cancelled) setDetail(response.data);
      } catch (err: unknown) {
        const status = (err as { response?: { status?: number } })?.response?.status;
        if (status === 404 && effectiveBookId) {
          try {
            const response = await fetchDetail(false);
            if (!cancelled) setDetail(response.data);
            return;
          } catch (fallbackErr: unknown) {
            if (cancelled) return;
            const message =
              (fallbackErr as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
              "Could not load voucher details.";
            setDetailError(message);
            return;
          }
        }
        if (cancelled) return;
        const message =
          (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
          "Could not load voucher details.";
        setDetailError(message);
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
    };

    void loadVoucherDetail();

    return () => {
      cancelled = true;
    };
  }, [open, voucherId, effectiveCompanyId, effectiveBookId]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open || !voucherId) return null;
  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[180]">
      <div className="absolute inset-0 bg-slate-900/45 backdrop-blur-[2px]" onClick={onClose} />
      <div className="absolute inset-y-3 right-3 left-3 md:left-auto md:w-[78vw] lg:w-[70vw] xl:w-[64vw] bg-slate-50 shadow-2xl border border-slate-200 rounded-2xl overflow-hidden">
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Transaction View</h3>
            <p className="text-[11px] text-slate-500">Voucher #{voucherId}</p>
          </div>
          <button
            onClick={onClose}
            className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50"
          >
            <X className="w-3.5 h-3.5" />
            Close
          </button>
        </div>

        <div className="h-[calc(100%-58px)] overflow-y-auto p-4 space-y-4">
          {detailLoading && (
            <div className="rounded-xl border border-slate-200 bg-white p-6 flex items-center gap-2 text-xs text-slate-500">
              <RefreshCw className="w-4 h-4 animate-spin" />
              Loading voucher details...
            </div>
          )}
          {detailError && !detailLoading && (
            <div className="rounded-xl border border-red-200 bg-red-50 text-red-700 p-4 text-xs">{detailError}</div>
          )}
          {detail && !detailLoading && <VoucherDetailView data={detail} />}
        </div>
      </div>
    </div>,
    document.body
  );
}

function DetailField({ label, value }: { label: string; value: string | number | null | undefined }) {
  if (value == null || value === "") return null;
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-xs font-medium text-slate-800 mt-0.5 whitespace-pre-wrap break-words">{value}</p>
    </div>
  );
}

function showVal(value: string | number | null | undefined) {
  if (value == null) return "-";
  const txt = String(value).trim();
  return txt ? txt : "-";
}

function VoucherDetailView({ data }: { data: VoucherDetail }) {
  const h = data.header;
  const itemAllocStartIndex = data.ledger_lines.findIndex(
    (line) => (line.extra?.source || "") === "item_accounting_allocation"
  );
  const headerExtra = h.extra || {};
  const billRows = data.ledger_lines
    .flatMap((line) =>
      (line.bill_allocations || []).map((b, idx) => ({
        key: `${line.id}-${idx}`,
        ledger_name: line.ledger_name,
        type_of_ref: b.type_of_ref || "-",
        name: b.name || "-",
        credit_period: b.credit_period || "-",
        due_date: b.due_date || "-",
        amount: b.amount ?? null,
        is_debit: Boolean(b.is_debit)
      }))
    )
    .filter((row) => {
      const hasMeta = row.type_of_ref !== "-" || row.name !== "-" || row.credit_period !== "-" || row.due_date !== "-";
      if (!hasMeta) return false;
      return true;
    });
  if (billRows.length === 0) {
    const partyLine = data.ledger_lines.find(
      (line) => (line.ledger_name || "").trim().toLowerCase() === (h.party_name || "").trim().toLowerCase()
    );
    if (partyLine && h.reference_number) {
      billRows.push({
        key: `fallback-${partyLine.id}`,
        ledger_name: partyLine.ledger_name,
        type_of_ref: "New Ref",
        name: h.reference_number,
        credit_period: "-",
        due_date: "-",
        amount: partyLine.amount,
        is_debit: Boolean(partyLine.is_debit)
      });
    }
  }
  return (
    <>
      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-semibold text-slate-900">{h.voucher_number || `Voucher #${h.id}`}</h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-primary-50 text-primary-700">
                {h.voucher_type}
              </span>
              {h.is_cancelled && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-50 text-red-700">Cancelled</span>
              )}
              {h.is_optional && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700">Optional</span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Voucher Date: {formatDate(h.voucher_date)} | Effective: {formatDate(h.effective_date)}
            </p>
          </div>
          <p className="text-lg font-bold text-slate-900">{formatCurrency(h.amount)}</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <h4 className="text-xs font-semibold text-slate-700 mb-3">Header, Party and Dispatch</h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <DetailField label="Party" value={h.party_name} />
          <DetailField label="Party GSTIN" value={h.party_gstin} />
          <DetailField label="Place of Supply" value={h.place_of_supply} />
          <DetailField label="Reference No" value={h.reference_number} />
          <DetailField label="Reference Date" value={formatDate(h.reference_date)} />
          <DetailField label="Entered By" value={h.entered_by} />
          <DetailField label="Altered By" value={h.altered_by} />
          <DetailField label="Bill To Name" value={h.bill_to_name} />
          <DetailField label="Ship To Name" value={h.ship_to_name} />
          <DetailField label="Bill To Address" value={h.bill_to_address} />
          <DetailField label="Ship To Address" value={h.ship_to_address} />
          <DetailField label="e-Way Bill" value={h.eway_bill_number} />
          <DetailField label="Vehicle No" value={h.vehicle_number} />
          <DetailField label="Transport Mode" value={h.transport_mode} />
          <DetailField label="Transporter" value={h.transporter_name} />
          <DetailField label="Transporter ID" value={h.transporter_id} />
          <DetailField label="Distance (km)" value={h.distance_km} />
          <DetailField label="IRN" value={h.irn} />
          <DetailField label="IRN Ack No" value={h.irn_ack_number} />
          <DetailField label="e-Way Date" value={String(headerExtra.eway_bill_date || "")} />
          <DetailField label="e-Way Status" value={String(headerExtra.eway_bill_status || "")} />
          <DetailField label="Dispatch From" value={String(headerExtra.dispatch_from || "")} />
          <DetailField label="Dispatched Through" value={String(headerExtra.dispatched_through || "")} />
          <DetailField label="Destination" value={String(headerExtra.dispatch_destination || "")} />
          <DetailField label="Dispatch Doc No" value={String(headerExtra.dispatch_doc_no || "")} />
          <DetailField label="Carrier/Agent" value={String(headerExtra.carrier_name_agent || "")} />
          <DetailField label="Bill of Lading/LR-RR No" value={String(headerExtra.lr_rr_no || "")} />
          <DetailField label="Bill of Lading/LR-RR Date" value={String(headerExtra.lr_rr_date || "")} />
          <DetailField label="Vehicle Type" value={String(headerExtra.vehicle_type || "")} />
          <DetailField label="Part-B Mode" value={String(headerExtra.part_b_mode || "")} />
          <DetailField label="Part-B Doc No" value={String(headerExtra.part_b_doc_no || "")} />
          <DetailField label="Part-B Doc Date" value={String(headerExtra.part_b_doc_date || "")} />
          <DetailField label="Place of Party" value={String(headerExtra.place_of_party || "")} />
          <DetailField label="Mailing Name" value={String(headerExtra.mailing_name || "")} />
          <DetailField label="Address Type" value={String(headerExtra.address_type || "")} />
          <DetailField label="Country" value={String(headerExtra.country || "")} />
          <DetailField label="GST Reg Type" value={String(headerExtra.gst_registration_type || "")} />
        </div>
        {h.narration && (
          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <p className="text-[10px] uppercase tracking-wide text-slate-500">Narration</p>
            <p className="text-xs text-slate-700 mt-0.5 whitespace-pre-wrap">{h.narration}</p>
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <h4 className="text-xs font-semibold text-slate-700 mb-3">Dispatch Details</h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Dispatch From</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.dispatch_from)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Dispatch From Name</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.dispatch_from_name)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Dispatch State</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.dispatch_from_state)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Dispatch PIN</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.dispatch_from_pincode)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Dispatched Through</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.dispatched_through || h.transport_mode)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Dispatch Date</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.dispatch_date)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Destination</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.dispatch_destination || h.place_of_supply)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Dispatch Doc No</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.dispatch_doc_no || h.reference_number || h.voucher_number)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Vehicle Number</p><p className="mt-0.5 text-slate-800">{showVal(h.vehicle_number)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Vehicle Type</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.vehicle_type)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Carrier / Agent</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.carrier_name_agent)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">LR / RR No</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.lr_rr_no)}</p></div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <h4 className="text-xs font-semibold text-slate-700 mb-3">E-Way Bill Details</h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">E-Way Bill No</p><p className="mt-0.5 text-slate-800">{showVal(h.eway_bill_number)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">E-Way Bill Date</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.eway_bill_date)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Status</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.eway_bill_status)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Transporter Name</p><p className="mt-0.5 text-slate-800">{showVal(h.transporter_name)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Transporter ID</p><p className="mt-0.5 text-slate-800">{showVal(h.transporter_id)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">E-Way Applicable</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.eway_applicable)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Part-B Mode</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.part_b_mode)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Doc / Lading / LR-RR / Airway No</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.part_b_doc_no || headerExtra.lr_rr_no)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Vehicle Number</p><p className="mt-0.5 text-slate-800">{showVal(h.vehicle_number)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Date</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.part_b_doc_date || headerExtra.lr_rr_date)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Vehicle Type</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.vehicle_type)}</p></div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <h4 className="text-xs font-semibold text-slate-700 mb-3">Additional Party Details</h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Mailing Name</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.mailing_name || h.party_name)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Place of Party</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.place_of_party || h.place_of_supply)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Address Type</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.address_type)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">GST Registration Type</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.gst_registration_type)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">State</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.party_state || h.place_of_supply)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Country</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.country)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">PIN Code</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.party_pincode)}</p></div>
          <div><p className="text-[10px] uppercase tracking-wide text-slate-500">PAN</p><p className="mt-0.5 text-slate-800">{showVal(headerExtra.party_pan)}</p></div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <h4 className="text-xs font-semibold text-slate-700 mb-3">Bill-wise Details</h4>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-100">
                <th className="text-left py-2 px-2">Type of Ref</th>
                <th className="text-left py-2 px-2">Name</th>
                <th className="text-left py-2 px-2">Due Date / Credit Period</th>
                <th className="text-left py-2 px-2">Ledger</th>
                <th className="text-right py-2 px-2">Dr</th>
                <th className="text-right py-2 px-2">Cr</th>
              </tr>
            </thead>
            <tbody>
              {billRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-4 px-2 text-center text-slate-500">
                    No bill-wise details
                  </td>
                </tr>
              )}
              {billRows.map((row) => (
                <tr key={row.key} className="border-b border-slate-50">
                  <td className="py-2 px-2">{row.type_of_ref}</td>
                  <td className="py-2 px-2 font-medium text-slate-800">{row.name}</td>
                  <td className="py-2 px-2 text-slate-600">
                    {[row.credit_period !== "-" ? row.credit_period : "", row.due_date !== "-" ? row.due_date : ""].filter(Boolean).join(" | ") || "-"}
                  </td>
                  <td className="py-2 px-2 text-slate-600">{row.ledger_name}</td>
                  <td className="py-2 px-2 text-right">{row.is_debit ? formatCurrency(row.amount) : "-"}</td>
                  <td className="py-2 px-2 text-right">{!row.is_debit ? formatCurrency(row.amount) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <h4 className="text-xs font-semibold text-slate-700 mb-3">Ledger Lines</h4>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-100">
                <th className="text-left py-2">Ledger</th>
                <th className="text-left py-2">Cost Centre</th>
                <th className="text-left py-2">Cost Centre Status</th>
                <th className="text-right py-2">Dr</th>
                <th className="text-right py-2">Cr</th>
              </tr>
            </thead>
            <tbody>
              {data.ledger_lines.map((line, idx) => (
                <Fragment key={line.id}>
                  {idx === itemAllocStartIndex && (
                    <tr className="bg-amber-50/80 border-y border-amber-200">
                      <td colSpan={5} className="py-1.5 px-2 text-[11px] font-semibold text-amber-800">
                        Item Level Accounting Allocations
                      </td>
                    </tr>
                  )}
                  <tr className="border-b border-slate-50">
                    <td className="py-2 text-slate-800">{line.ledger_name}</td>
                    <td className="py-2 text-slate-600">{line.cost_centre || "-"}</td>
                    <td className="py-2 text-slate-600">
                      {(line.cost_centre_status || "-")
                        .replace(/_/g, " ")
                        .replace(/\b\w/g, (c) => c.toUpperCase())}
                    </td>
                    <td className="py-2 text-right">{line.is_debit ? formatCurrency(line.amount) : "-"}</td>
                    <td className="py-2 text-right">{!line.is_debit ? formatCurrency(line.amount) : "-"}</td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <h4 className="text-xs font-semibold text-slate-700 mb-3">Stock / Inventory Lines</h4>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-100">
                <th className="text-left py-2 px-2">Item</th>
                <th className="text-left py-2 px-2">HSN</th>
                <th className="text-right py-2 px-2">Qty</th>
                <th className="text-left py-2 px-2">Unit</th>
                <th className="text-right py-2 px-2">Rate</th>
                <th className="text-right py-2 px-2">Amount</th>
                <th className="text-left py-2 px-2">Godown</th>
                <th className="text-left py-2 px-2">Batch</th>
                <th className="text-left py-2 px-2">Tracking</th>
              </tr>
            </thead>
            <tbody>
              {data.inventory_lines.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-4 px-2 text-center text-slate-500">
                    No inventory lines
                  </td>
                </tr>
              )}
              {data.inventory_lines.map((line) => (
                <tr key={line.id} className="border-b border-slate-50">
                  <td className="py-2 px-2 text-slate-800">{line.item_name || "-"}</td>
                  <td className="py-2 px-2 text-slate-600">{line.hsn_code || "-"}</td>
                  <td className="py-2 px-2 text-right whitespace-nowrap">{formatNumber(line.quantity)}</td>
                  <td className="py-2 px-2 whitespace-nowrap">{line.unit || "-"}</td>
                  <td className="py-2 px-2 text-right whitespace-nowrap">{formatCurrency(line.rate)}</td>
                  <td className="py-2 px-2 text-right whitespace-nowrap">{formatCurrency(line.amount)}</td>
                  <td className="py-2 px-2 whitespace-nowrap">{line.godown || "-"}</td>
                  <td className="py-2 px-2 whitespace-nowrap">{line.batch_name || "-"}</td>
                  <td className="py-2 px-2 whitespace-nowrap">{line.tracking_number || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <h4 className="text-xs font-semibold text-slate-700 mb-3">Tax Lines</h4>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-100">
                <th className="text-left py-2">Type</th>
                <th className="text-left py-2">Ledger</th>
                <th className="text-right py-2">Rate %</th>
                <th className="text-right py-2">Taxable</th>
                <th className="text-right py-2">Tax Amount</th>
              </tr>
            </thead>
            <tbody>
              {data.tax_lines.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-4 text-center text-slate-500">
                    No tax lines
                  </td>
                </tr>
              )}
              {data.tax_lines.map((line) => (
                <tr key={line.id} className="border-b border-slate-50">
                  <td className="py-2">{line.tax_type}</td>
                  <td className="py-2">{line.ledger_name || "-"}</td>
                  <td className="py-2 text-right">{line.tax_rate == null ? "-" : `${line.tax_rate}%`}</td>
                  <td className="py-2 text-right">{formatCurrency(line.taxable_amount)}</td>
                  <td className="py-2 text-right">{formatCurrency(line.tax_amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
