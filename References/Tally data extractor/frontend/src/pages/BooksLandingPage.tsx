import { useNavigate } from 'react-router-dom';
import { BookOpen, TrendingUp, TrendingDown, CreditCard, Receipt, ChevronRight } from 'lucide-react';

const booksBlocks = [
  {
    to: '/vouchers',
    label: 'Day Book',
    description: 'Full chronological journal of all voucher entries across all types.',
    icon: BookOpen,
    iBg: 'bg-violet-100',
    iFg: 'text-violet-700',
    accent: 'border-violet-200 hover:border-violet-400',
    badge: 'bg-violet-50 text-violet-700',
  },
  {
    to: '/vouchers?type=Sales',
    label: 'Sales',
    description: 'All sales vouchers with party details, amounts, and dates.',
    icon: TrendingUp,
    iBg: 'bg-emerald-100',
    iFg: 'text-emerald-700',
    accent: 'border-emerald-200 hover:border-emerald-400',
    badge: 'bg-emerald-50 text-emerald-700',
  },
  {
    to: '/vouchers?type=Purchase',
    label: 'Purchase',
    description: 'All purchase vouchers with supplier details and amounts.',
    icon: TrendingDown,
    iBg: 'bg-purple-100',
    iFg: 'text-purple-700',
    accent: 'border-purple-200 hover:border-purple-400',
    badge: 'bg-purple-50 text-purple-700',
  },
  {
    to: '/vouchers?type=Payment',
    label: 'Payments',
    description: 'All payment vouchers showing outgoing cash and bank transactions.',
    icon: CreditCard,
    iBg: 'bg-red-100',
    iFg: 'text-red-700',
    accent: 'border-red-200 hover:border-red-400',
    badge: 'bg-red-50 text-red-700',
  },
  {
    to: '/vouchers?type=Receipt',
    label: 'Receipts',
    description: 'All receipt vouchers showing incoming cash and bank transactions.',
    icon: Receipt,
    iBg: 'bg-blue-100',
    iFg: 'text-blue-700',
    accent: 'border-blue-200 hover:border-blue-400',
    badge: 'bg-blue-50 text-blue-700',
  },
];

export default function BooksLandingPage() {
  const navigate = useNavigate();

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Books</h1>
        <p className="text-xs text-slate-500 mt-0.5">Browse voucher registers by type. Select a book to view and filter entries.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {booksBlocks.map((block) => {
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
                  Open Register
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
