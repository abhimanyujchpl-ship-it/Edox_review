// @ts-nocheck
import { useNavigate } from 'react-router-dom';
import { ChevronRight, Star, Zap } from 'lucide-react';
import { booksReviewCategories } from '../lib/booksReviewData';

const highlights = [
  '10 Analytics Modules',
  '100+ Report Types',
  'Tally-Native',
  'Zero Manual Entry',
  'Audit Ready',
  'AI Commentary',
];

export default function BooksReviewPage() {
  const navigate = useNavigate();

  return (
    <div className="space-y-6">
      {/* Hero */}
      <div className="relative overflow-hidden bg-gradient-to-br from-slate-900 via-primary-900 to-slate-900 rounded-2xl p-6 text-white">
        <div className="absolute -top-12 -right-12 w-64 h-64 rounded-full opacity-[0.07]"
          style={{ background: 'radial-gradient(circle,#60a5fa 0%,transparent 70%)' }} />
        <div className="absolute -bottom-10 -left-6 w-48 h-48 rounded-full opacity-[0.06]"
          style={{ background: 'radial-gradient(circle,#a78bfa 0%,transparent 70%)' }} />

        <div className="relative flex items-start gap-4">
          <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center flex-shrink-0 shadow-lg">
            <Star className="w-6 h-6 text-amber-300" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
              <h1 className="text-xl font-bold tracking-tight">Books Review</h1>
              <span className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider bg-amber-400/20 text-amber-300 border border-amber-400/30 px-2 py-0.5 rounded-full">
                <Zap className="w-2.5 h-2.5" /> Premium Analytics
              </span>
            </div>
            <p className="text-sm text-white/70 leading-relaxed max-w-2xl">
              Advanced intelligence, audit readiness, financial ratios, anomaly detection, and AI-powered commentary {'\u2014'}
              all derived exclusively from your Tally data. No manual effort. No spreadsheets.
            </p>
            <div className="flex flex-wrap gap-1.5 mt-3">
              {highlights.map((h) => (
                <span key={h} className="text-[10px] bg-white/10 text-white/65 border border-white/15 px-2 py-0.5 rounded-full font-medium">
                  {h}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Section label */}
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Select a module to explore
        </p>
        <span className="text-[10px] text-slate-400">{booksReviewCategories.length} modules available</span>
      </div>

      {/* Category grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {booksReviewCategories.map((cat) => {
          const Icon = cat.icon;
          const preview = cat.features.slice(0, 4);
          const more = cat.features.length - preview.length;

          return (
            <button
              key={cat.key}
              onClick={() => navigate(`/books-review/${cat.key}`)}
              className={`group text-left bg-white rounded-xl border p-5 transition-all duration-150 hover:shadow-md ${cat.accent}`}
            >
              {/* Icon row */}
              <div className="flex items-start justify-between gap-2">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 shadow-sm ${cat.iBg} ${cat.iFg}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <div className="flex items-center gap-1.5 pt-0.5">
                  <span className={`text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-md border ${cat.badgeCls}`}>
                    {cat.tagline}
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-slate-500 transition-colors flex-shrink-0" />
                </div>
              </div>

              {/* Title + description */}
              <div className="mt-3">
                <h3 className="text-sm font-semibold text-slate-800 group-hover:text-slate-900 leading-snug">
                  {cat.label}
                </h3>
                <p className="text-[11px] text-slate-500 mt-1 leading-relaxed line-clamp-2">
                  {cat.description}
                </p>
              </div>

              {/* Feature preview */}
              <div className="mt-3 space-y-1">
                {preview.map((f, i) => (
                  <div key={i} className="flex items-center gap-1.5">
                    <span className={`text-[9px] leading-none ${cat.iFg}`}>{'\u25CF'}</span>
                    <span className="text-[11px] text-slate-600 truncate">{f}</span>
                  </div>
                ))}
                {more > 0 && (
                  <p className="text-[10px] text-slate-400 pl-3">+{more} more reports</p>
                )}
              </div>

              {/* Footer count */}
              <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between">
                <span className="text-[10px] text-slate-400">{cat.features.length} report types</span>
                <span className={`text-[10px] font-semibold ${cat.iFg} opacity-0 group-hover:opacity-100 transition-opacity`}>
                  Explore {'\u2192'}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

