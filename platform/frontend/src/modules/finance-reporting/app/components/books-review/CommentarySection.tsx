// @ts-nocheck
import { useState, useEffect } from 'react';
import api from '../../lib/api';
import { formatCurrency } from '../../lib/utils';
import { TrendingUp, TrendingDown, Minus, AlertCircle, CheckCircle2, Lightbulb, Sparkles } from 'lucide-react';

type Insight = {
  category: string;
  sentiment: string;
  title: string;
  detail: string;
  metric?: string;
  value?: number | string;
};

const sentimentConfig: Record<string, { icon: any; bg: string; border: string; accent: string; badge: string }> = {
  positive: { icon: TrendingUp, bg: 'bg-emerald-50', border: 'border-emerald-200', accent: 'text-emerald-700', badge: 'bg-emerald-100 text-emerald-700' },
  negative: { icon: TrendingDown, bg: 'bg-red-50', border: 'border-red-200', accent: 'text-red-700', badge: 'bg-red-100 text-red-700' },
  neutral: { icon: Minus, bg: 'bg-slate-50', border: 'border-slate-200', accent: 'text-slate-700', badge: 'bg-slate-100 text-slate-600' },
  warning: { icon: AlertCircle, bg: 'bg-amber-50', border: 'border-amber-200', accent: 'text-amber-700', badge: 'bg-amber-100 text-amber-700' },
  info: { icon: Lightbulb, bg: 'bg-blue-50', border: 'border-blue-200', accent: 'text-blue-700', badge: 'bg-blue-100 text-blue-700' },
};

const categoryIcons: Record<string, string> = {
  profitability: 'ðŸ“Š',
  working_capital: 'ðŸ’°',
  cash: 'ðŸ¦',
  debtors: 'ðŸ“‹',
  expenses: 'ðŸ’¸',
  journals: 'ðŸ“',
  top_expenses: 'ðŸ”',
};

export default function CommentarySection() {
  const [data, setData] = useState<{ insights: Insight[] } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/books-review/commentary')
      .then(r => setData(r.data))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex items-center justify-center py-12 text-slate-400 text-sm">Generating insights...</div>;
  if (!data) return <div className="text-center py-12 text-slate-400 text-sm">Failed to load.</div>;

  const positive = data.insights.filter(i => i.sentiment === 'positive').length;
  const negative = data.insights.filter(i => i.sentiment === 'negative' || i.sentiment === 'warning').length;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-gradient-to-r from-slate-800 to-slate-700 rounded-xl p-5 text-white">
        <div className="flex items-center gap-2 mb-2">
          <Sparkles className="w-5 h-5 text-amber-400" />
          <h3 className="text-sm font-bold">Auto-Generated Insights</h3>
        </div>
        <p className="text-xs text-slate-300">
          {data.insights.length} observations generated from your financial data.
          {positive > 0 && <span className="text-emerald-400 ml-1">{positive} positive.</span>}
          {negative > 0 && <span className="text-red-400 ml-1">{negative} need attention.</span>}
        </p>
      </div>

      {/* Insights */}
      {data.insights.length === 0 && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-8 text-center">
          <CheckCircle2 className="w-8 h-8 text-slate-400 mx-auto mb-2" />
          <p className="text-sm text-slate-500">No significant observations found for this period.</p>
        </div>
      )}

      <div className="space-y-3">
        {data.insights.map((insight, i) => {
          const cfg = sentimentConfig[insight.sentiment] || sentimentConfig.neutral;
          const Icon = cfg.icon;
          return (
            <div key={i} className={`rounded-xl border p-4 ${cfg.bg} ${cfg.border}`}>
              <div className="flex items-start gap-3">
                <div className="flex flex-col items-center gap-1">
                  <span className="text-lg">{categoryIcons[insight.category] || 'ðŸ“Œ'}</span>
                  <Icon className={`w-3.5 h-3.5 ${cfg.accent}`} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <span className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded ${cfg.badge}`}>{insight.sentiment}</span>
                    <span className="text-[9px] text-slate-400 uppercase">{insight.category.replace(/_/g, ' ')}</span>
                  </div>
                  <p className="text-xs font-semibold text-slate-800">{insight.title}</p>
                  <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">{insight.detail}</p>
                  {insight.metric && (
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-[10px] text-slate-400">{insight.metric}:</span>
                      <span className={`text-xs font-bold ${cfg.accent}`}>
                        {typeof insight.value === 'number' ? formatCurrency(insight.value) : insight.value}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

