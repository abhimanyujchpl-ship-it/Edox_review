// @ts-nocheck
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { booksReviewCategories } from '../lib/booksReviewData';
import {
  ExceptionsSection,
  AuditSection,
  RatiosSection,
  WorkingCapitalSection,
  VarianceSection,
  ExpenseControlSection,
  LedgerIntelSection,
  PartyAnalyticsSection,
  GstTdsSection,
  CommentarySection,
} from '../components/books-review';

const sectionComponents: Record<string, React.ComponentType> = {
  exceptions: ExceptionsSection,
  audit: AuditSection,
  ratios: RatiosSection,
  'working-capital': WorkingCapitalSection,
  variance: VarianceSection,
  'expense-control': ExpenseControlSection,
  'ledger-intel': LedgerIntelSection,
  'party-analytics': PartyAnalyticsSection,
  'gst-tds': GstTdsSection,
  commentary: CommentarySection,
};

export default function BooksReviewSectionPage() {
  const { section } = useParams<{ section: string }>();
  const navigate = useNavigate();

  const cat = booksReviewCategories.find((c) => c.key === section);

  if (!cat) {
    return (
      <div className="flex flex-col items-center justify-center h-64 text-slate-400 space-y-3">
        <p className="text-sm">Section not found.</p>
        <button
          onClick={() => navigate('/books-review')}
          className="text-xs text-primary-600 underline"
        >
          Back to Books Review
        </button>
      </div>
    );
  }

  const Icon = cat.icon;
  const SectionComponent = section ? sectionComponents[section] : undefined;

  return (
    <div className="space-y-5">
      {/* Back */}
      <button
        onClick={() => navigate('/books-review')}
        className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 transition-colors"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Back to Books Review
      </button>

      {/* Header card */}
      <div className={`bg-white rounded-xl border p-5 ${cat.accent.split(' ')[0]}`}>
        <div className="flex items-start gap-4">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 shadow-sm ${cat.iBg} ${cat.iFg}`}
          >
            <Icon className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <h1 className="text-base font-bold text-slate-900 leading-tight">{cat.label}</h1>
              <span
                className={`text-[9px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border ${cat.badgeCls}`}
              >
                {cat.tagline}
              </span>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">{cat.description}</p>
          </div>
        </div>
      </div>

      {/* Section content */}
      {SectionComponent ? (
        <SectionComponent />
      ) : (
        <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-8 text-center">
          <p className="text-sm text-slate-500">This module is coming soon.</p>
        </div>
      )}

      {/* Footer note */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-center">
        <p className="text-xs text-slate-500">
          All analytics derived exclusively from Tally voucher and ledger data {'\u2014'} no integrations required.
        </p>
      </div>
    </div>
  );
}

