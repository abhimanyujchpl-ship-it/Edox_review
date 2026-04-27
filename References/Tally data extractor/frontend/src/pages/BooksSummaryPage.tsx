import { useNavigate } from 'react-router-dom';
import { FileText, ShoppingCart, Boxes, BarChart3, FileCheck, Truck, ChevronRight } from 'lucide-react';

const summaryBlocks = [
  {
    to: '/reports/sales',
    label: 'Sales Summary',
    description: 'Party-wise sales totals with voucher counts and trend analysis.',
    icon: FileText,
    iBg: 'bg-green-100',
    iFg: 'text-green-700',
    accent: 'border-green-200 hover:border-green-400',
    badge: 'bg-green-50 text-green-700',
  },
  {
    to: '/reports/purchases',
    label: 'Purchase Summary',
    description: 'Supplier-wise purchase totals and voucher breakdowns.',
    icon: ShoppingCart,
    iBg: 'bg-fuchsia-100',
    iFg: 'text-fuchsia-700',
    accent: 'border-fuchsia-200 hover:border-fuchsia-400',
    badge: 'bg-fuchsia-50 text-fuchsia-700',
  },
  {
    to: '/reports/items',
    label: 'Item Summary',
    description: 'Item-wise quantity sold, purchased, and value summary.',
    icon: Boxes,
    iBg: 'bg-rose-100',
    iFg: 'text-rose-700',
    accent: 'border-rose-200 hover:border-rose-400',
    badge: 'bg-rose-50 text-rose-700',
  },
  {
    to: '/reports/tax',
    label: 'Tax Summary',
    description: 'GST-wise taxable amounts, tax collected, and counts.',
    icon: BarChart3,
    iBg: 'bg-amber-100',
    iFg: 'text-amber-700',
    accent: 'border-amber-200 hover:border-amber-400',
    badge: 'bg-amber-50 text-amber-700',
  },
  {
    to: '/reports/einvoice',
    label: 'e-Invoice',
    description: 'IRN generation status, acknowledgement numbers, and export.',
    icon: FileCheck,
    iBg: 'bg-teal-100',
    iFg: 'text-teal-700',
    accent: 'border-teal-200 hover:border-teal-400',
    badge: 'bg-teal-50 text-teal-700',
  },
  {
    to: '/reports/ewaybill',
    label: 'e-Way Bill',
    description: 'E-Way Bill numbers, vehicle details, and transporter info.',
    icon: Truck,
    iBg: 'bg-orange-100',
    iFg: 'text-orange-700',
    accent: 'border-orange-200 hover:border-orange-400',
    badge: 'bg-orange-50 text-orange-700',
  },
];

export default function BooksSummaryPage() {
  const navigate = useNavigate();

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Books Summary</h1>
        <p className="text-xs text-slate-500 mt-0.5">Select a report to view detailed data and export options.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {summaryBlocks.map((block) => {
          const Icon = block.icon;
          return (
            <button
              key={block.to}
              onClick={() => navigate(block.to)}
              className={`group text-left bg-white rounded-xl border p-5 transition-all duration-150 hover:shadow-md ${block.accent}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 shadow-sm ${block.iBg} ${block.iFg}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-slate-500 mt-1 transition-colors flex-shrink-0" />
              </div>
              <div className="mt-3">
                <h3 className="text-sm font-semibold text-slate-800 group-hover:text-slate-900">{block.label}</h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">{block.description}</p>
              </div>
              <div className="mt-3">
                <span className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${block.badge}`}>
                  View Report
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
