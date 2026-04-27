import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../lib/api';
import { formatCurrency, formatDate, formatNumber } from '../lib/utils';
import { ArrowLeft, FileCheck, Truck, Package, Banknote, RefreshCw } from 'lucide-react';

interface Detail {
  header: any;
  ledger_lines: any[];
  inventory_lines: any[];
  tax_lines: any[];
  cost_allocations?: any[];
}

export default function VoucherDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get(`/reports/vouchers/${id}`).then((r) => setData(r.data)).finally(() => setLoading(false));
  }, [id]);

  if (loading) return <div className="flex justify-center py-20"><RefreshCw className="w-5 h-5 animate-spin text-primary-500" /></div>;
  if (!data) return <div className="text-center py-20 text-slate-500">Voucher not found</div>;

  const h = data.header;
  const costAllocations = Array.isArray(data.cost_allocations) ? data.cost_allocations : [];
  const costTotalDr = costAllocations.reduce((sum, row) => sum + (row.is_debit ? Number(row.amount || 0) : 0), 0);
  const costTotalCr = costAllocations.reduce((sum, row) => sum + (!row.is_debit ? Number(row.amount || 0) : 0), 0);
  const costStatusSummary = data.ledger_lines.reduce(
    (acc, line) => {
      const status = String(line?.cost_centre_status || '').trim().toLowerCase();
      if (status === 'maintained') acc.maintained += 1;
      else if (status === 'partial_allocation') acc.partial += 1;
      else if (status === 'not_maintained') acc.notMaintained += 1;
      acc.total += 1;
      return acc;
    },
    { total: 0, maintained: 0, partial: 0, notMaintained: 0 },
  );

  return (
    <div className="space-y-4 max-w-5xl">
      <button onClick={() => navigate(-1)} className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-primary-600 transition">
        <ArrowLeft className="w-3.5 h-3.5" /> Back
      </button>

      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <h1 className="text-lg font-bold text-slate-900">{h.voucher_number || `Voucher #${h.id}`}</h1>
              <span className="px-2 py-0.5 rounded-full bg-primary-50 text-primary-700 text-[10px] font-bold">{h.voucher_type}</span>
              {h.is_cancelled && <span className="px-2 py-0.5 rounded-full bg-red-50 text-red-600 text-[10px] font-bold">CANCELLED</span>}
            </div>
            <p className="text-xs text-slate-500">{formatDate(h.voucher_date)}</p>
          </div>
          <div className="text-right">
            <p className="text-2xl font-bold text-slate-900">{formatCurrency(h.amount)}</p>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-3 mt-5 pt-4 border-t border-slate-100 text-xs">
          {h.party_name && <div><span className="text-slate-400">Party</span><p className="font-medium text-slate-800 mt-0.5">{h.party_name}</p></div>}
          {h.party_gstin && <div><span className="text-slate-400">Party GSTIN</span><p className="font-medium text-slate-800 mt-0.5">{h.party_gstin}</p></div>}
          {h.place_of_supply && <div><span className="text-slate-400">Place of Supply</span><p className="font-medium text-slate-800 mt-0.5">{h.place_of_supply}</p></div>}
          {h.reference_number && <div><span className="text-slate-400">Reference</span><p className="font-medium text-slate-800 mt-0.5">{h.reference_number}</p></div>}
          {h.bill_to_name && <div><span className="text-slate-400">Bill To</span><p className="font-medium text-slate-800 mt-0.5">{h.bill_to_name}</p></div>}
          {h.ship_to_name && <div><span className="text-slate-400">Ship To</span><p className="font-medium text-slate-800 mt-0.5">{h.ship_to_name}</p></div>}
        </div>

        {h.narration && (
          <div className="mt-4 p-3 bg-slate-50 rounded-lg">
            <span className="text-[10px] font-medium text-slate-400">NARRATION</span>
            <p className="text-xs text-slate-700 mt-0.5">{h.narration}</p>
          </div>
        )}
      </div>

      {(h.irn || h.eway_bill_number || h.vehicle_number) && (
        <div className="grid sm:grid-cols-2 gap-3">
          {h.irn && (
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="flex items-center gap-2 mb-3">
                <FileCheck className="w-4 h-4 text-success" />
                <h3 className="text-xs font-semibold text-slate-800">e-Invoice Details</h3>
              </div>
              <div className="space-y-2 text-xs">
                <div><span className="text-slate-400">IRN</span><p className="font-mono text-[10px] text-slate-700 mt-0.5 break-all">{h.irn}</p></div>
                {h.irn_ack_number && <div><span className="text-slate-400">Ack No.</span><p className="text-slate-700 mt-0.5">{h.irn_ack_number}</p></div>}
              </div>
            </div>
          )}
          {(h.eway_bill_number || h.vehicle_number) && (
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="flex items-center gap-2 mb-3">
                <Truck className="w-4 h-4 text-primary-500" />
                <h3 className="text-xs font-semibold text-slate-800">Transport / e-Way Bill</h3>
              </div>
              <div className="space-y-2 text-xs">
                {h.eway_bill_number && <div><span className="text-slate-400">e-Way Bill No.</span><p className="text-slate-700 mt-0.5">{h.eway_bill_number}</p></div>}
                {h.vehicle_number && <div><span className="text-slate-400">Vehicle</span><p className="text-slate-700 mt-0.5">{h.vehicle_number}</p></div>}
              </div>
            </div>
          )}
        </div>
      )}

      {data.ledger_lines.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center gap-2 mb-3">
            <Banknote className="w-4 h-4 text-slate-500" />
            <h3 className="text-xs font-semibold text-slate-800">Ledger Entries</h3>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-100">
                <th className="text-left py-2 font-semibold text-slate-500">Ledger</th>
                <th className="text-left py-2 font-semibold text-slate-500">Cost Centre</th>
                <th className="text-right py-2 font-semibold text-slate-500">Debit</th>
                <th className="text-right py-2 font-semibold text-slate-500">Credit</th>
              </tr>
            </thead>
            <tbody>
              {data.ledger_lines.map((l, i) => (
                <tr key={i} className="border-b border-slate-50">
                  <td className="py-2 text-slate-700">{l.ledger_name}</td>
                  <td className="py-2 text-slate-500">{l.cost_centre || '-'}</td>
                  <td className="py-2 text-right text-slate-800">{l.is_debit ? formatCurrency(l.amount) : ''}</td>
                  <td className="py-2 text-right text-slate-800">{!l.is_debit ? formatCurrency(l.amount) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data.ledger_lines.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <h3 className="text-xs font-semibold text-slate-800 mb-3">Cost Centre Allocations</h3>
          <div className="grid sm:grid-cols-3 lg:grid-cols-6 gap-2 mb-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[10px] text-slate-500">Lines</p>
              <p className="text-xs font-semibold text-slate-800">{costAllocations.length}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[10px] text-slate-500">Total Dr</p>
              <p className="text-xs font-semibold text-emerald-700">{formatCurrency(costTotalDr)}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[10px] text-slate-500">Total Cr</p>
              <p className="text-xs font-semibold text-rose-700">{formatCurrency(costTotalCr)}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[10px] text-slate-500">Maintained</p>
              <p className="text-xs font-semibold text-emerald-700">{costStatusSummary.maintained}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[10px] text-slate-500">Partial</p>
              <p className="text-xs font-semibold text-amber-700">{costStatusSummary.partial}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[10px] text-slate-500">Not Maintained</p>
              <p className="text-xs font-semibold text-slate-800">{costStatusSummary.notMaintained}</p>
            </div>
          </div>
          {costAllocations.length > 0 ? (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-100">
                  <th className="text-left py-2 font-semibold text-slate-500">Ledger</th>
                  <th className="text-left py-2 font-semibold text-slate-500">Cost Centre</th>
                  <th className="text-left py-2 font-semibold text-slate-500">Category</th>
                  <th className="text-left py-2 font-semibold text-slate-500">Source</th>
                  <th className="text-right py-2 font-semibold text-slate-500">Debit</th>
                  <th className="text-right py-2 font-semibold text-slate-500">Credit</th>
                </tr>
              </thead>
              <tbody>
                {costAllocations.map((row, idx) => (
                  <tr key={`${row.id || idx}`} className="border-b border-slate-50">
                    <td className="py-2 text-slate-700">{row.ledger_name || '-'}</td>
                    <td className="py-2 text-slate-700">{row.cost_centre_name || '-'}</td>
                    <td className="py-2 text-slate-500">{row.category_name || '-'}</td>
                    <td className="py-2 text-slate-500">{row.source_path || '-'}</td>
                    <td className="py-2 text-right text-emerald-700">{row.is_debit ? formatCurrency(row.amount) : ''}</td>
                    <td className="py-2 text-right text-rose-700">{!row.is_debit ? formatCurrency(row.amount) : ''}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50/70 border-t border-slate-200">
                  <td colSpan={4} className="py-2 font-semibold text-slate-800">Total</td>
                  <td className="py-2 text-right font-semibold text-emerald-800">{formatCurrency(costTotalDr)}</td>
                  <td className="py-2 text-right font-semibold text-rose-800">{formatCurrency(costTotalCr)}</td>
                </tr>
              </tbody>
            </table>
          ) : (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-4 text-xs text-slate-600">
              {costStatusSummary.notMaintained > 0
                ? 'Cost centre not maintained for this voucher in selected entries.'
                : 'No cost centre allocations found for this voucher.'}
            </div>
          )}
        </div>
      )}

      {data.inventory_lines.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center gap-2 mb-3">
            <Package className="w-4 h-4 text-slate-500" />
            <h3 className="text-xs font-semibold text-slate-800">Inventory Entries</h3>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-100">
                <th className="text-left py-2 font-semibold text-slate-500">Item</th>
                <th className="text-left py-2 font-semibold text-slate-500">HSN</th>
                <th className="text-right py-2 font-semibold text-slate-500">Qty</th>
                <th className="text-right py-2 font-semibold text-slate-500">Rate</th>
                <th className="text-right py-2 font-semibold text-slate-500">Amount</th>
                <th className="text-left py-2 font-semibold text-slate-500">Godown</th>
              </tr>
            </thead>
            <tbody>
              {data.inventory_lines.map((inv, i) => (
                <tr key={i} className="border-b border-slate-50">
                  <td className="py-2 text-slate-700">{inv.item_name}</td>
                  <td className="py-2 text-slate-500">{inv.hsn_code || '-'}</td>
                  <td className="py-2 text-right text-slate-700">{formatNumber(inv.quantity)}</td>
                  <td className="py-2 text-right text-slate-700">{formatCurrency(inv.rate)}</td>
                  <td className="py-2 text-right font-medium text-slate-800">{formatCurrency(inv.amount)}</td>
                  <td className="py-2 text-slate-500">{inv.godown || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data.tax_lines.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <h3 className="text-xs font-semibold text-slate-800 mb-3">Tax Breakup</h3>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-100">
                <th className="text-left py-2 font-semibold text-slate-500">Tax Type</th>
                <th className="text-left py-2 font-semibold text-slate-500">Ledger</th>
                <th className="text-right py-2 font-semibold text-slate-500">Rate %</th>
                <th className="text-right py-2 font-semibold text-slate-500">Taxable</th>
                <th className="text-right py-2 font-semibold text-slate-500">Tax Amt</th>
              </tr>
            </thead>
            <tbody>
              {data.tax_lines.map((t, i) => (
                <tr key={i} className="border-b border-slate-50">
                  <td className="py-2 font-medium" style={{ color: t.tax_type === 'IGST' ? '#2563eb' : t.tax_type === 'CGST' ? '#059669' : '#7c3aed' }}>{t.tax_type}</td>
                  <td className="py-2 text-slate-500">{t.ledger_name || '-'}</td>
                  <td className="py-2 text-right text-slate-700">{t.tax_rate ? `${t.tax_rate}%` : '-'}</td>
                  <td className="py-2 text-right text-slate-700">{formatCurrency(t.taxable_amount)}</td>
                  <td className="py-2 text-right font-medium text-slate-800">{formatCurrency(t.tax_amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
