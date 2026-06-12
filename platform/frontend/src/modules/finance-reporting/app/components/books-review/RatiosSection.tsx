// @ts-nocheck
import { useState, useEffect } from 'react';
import api from '../../lib/api';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import ExportButtons from '../ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../../lib/export';

type Ratio = {
  name: string;
  value: number | null;
  unit: string;
  category: string;
  components?: Record<string, number>;
};

const categoryColors: Record<string, string> = {
  profitability: 'border-l-blue-500',
  liquidity: 'border-l-emerald-500',
  leverage: 'border-l-amber-500',
  efficiency: 'border-l-violet-500',
  returns: 'border-l-pink-500',
};

const categoryLabels: Record<string, string> = {
  profitability: 'Profitability',
  liquidity: 'Liquidity',
  leverage: 'Leverage',
  efficiency: 'Efficiency',
  returns: 'Returns',
};

function getBenchmark(name: string): { good: number; bad: number } | null {
  const m: Record<string, { good: number; bad: number }> = {
    'Gross Profit Margin': { good: 25, bad: 10 },
    'Net Profit Margin': { good: 10, bad: 2 },
    'EBITDA Margin': { good: 15, bad: 5 },
    'Current Ratio': { good: 1.5, bad: 1 },
    'Quick Ratio': { good: 1, bad: 0.5 },
    'Debt-to-Equity': { good: 1, bad: 3 },
    'Interest Coverage': { good: 3, bad: 1.5 },
    'ROCE': { good: 15, bad: 8 },
    'ROE': { good: 15, bad: 8 },
  };
  return m[name] || null;
}

export default function RatiosSection() {
  const [data, setData] = useState<{ ratios: Ratio[] } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/books-review/ratios')
      .then(r => setData(r.data))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex items-center justify-center py-12 text-slate-400 text-sm">Computing ratios...</div>;
  if (!data) return <div className="text-center py-12 text-slate-400 text-sm">Failed to load.</div>;

  const exportColumns: ExportColumn<Ratio>[] = [
    { header: 'Category', value: r => r.category },
    { header: 'Ratio', value: r => r.name },
    { header: 'Value', value: r => r.value ?? '' },
    { header: 'Unit', value: r => r.unit },
  ];

  // Group by category
  const groups: Record<string, Ratio[]> = {};
  for (const r of data.ratios) {
    (groups[r.category] ??= []).push(r);
  }

  const formatValue = (v: number | null, unit: string) => {
    if (v == null) return '\u2014';
    if (unit === '%') return `${v.toFixed(1)}%`;
    if (unit === 'x') return `${v.toFixed(2)}x`;
    if (unit === 'days') return `${v.toFixed(0)} days`;
    return v.toFixed(2);
  };

  const getSignal = (name: string, value: number | null) => {
    if (value == null) return { icon: Minus, cls: 'text-slate-400' };
    const bench = getBenchmark(name);
    if (!bench) return { icon: Minus, cls: 'text-slate-400' };
    if (name === 'Debt-to-Equity') {
      if (value <= bench.good) return { icon: TrendingUp, cls: 'text-emerald-600' };
      if (value >= bench.bad) return { icon: TrendingDown, cls: 'text-red-600' };
      return { icon: Minus, cls: 'text-amber-600' };
    }
    if (value >= bench.good) return { icon: TrendingUp, cls: 'text-emerald-600' };
    if (value <= bench.bad) return { icon: TrendingDown, cls: 'text-red-600' };
    return { icon: Minus, cls: 'text-amber-600' };
  };

  return (
    <div className="space-y-6">
      {Object.entries(groups).map(([cat, ratios]) => (
        <div key={cat}>
          <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">{categoryLabels[cat] || cat}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {ratios.map((ratio, i) => {
              const signal = getSignal(ratio.name, ratio.value);
              const Signal = signal.icon;
              return (
                <div key={i} className={`rounded-xl border border-slate-200 bg-white p-4 border-l-4 ${categoryColors[cat] || 'border-l-slate-400'}`}>
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-2xl font-bold text-slate-800">{formatValue(ratio.value, ratio.unit)}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">{ratio.name}</p>
                    </div>
                    <Signal className={`w-5 h-5 ${signal.cls}`} />
                  </div>
                  {ratio.components && Object.keys(ratio.components).length > 0 && (
                    <div className="mt-3 pt-2 border-t border-slate-100 space-y-1">
                      {Object.entries(ratio.components).map(([k, v]) => (
                        <div key={k} className="flex justify-between text-[10px]">
                          <span className="text-slate-500">{k.replace(/_/g, ' ')}</span>
                          <span className="font-medium text-slate-700">
                            {new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {data.ratios.length > 0 && (
        <ExportButtons
          onExportCsv={() => exportCsv('financial_ratios', exportColumns, data.ratios)}
          onExportExcel={() => exportExcel('financial_ratios', exportColumns, data.ratios)}
        />
      )}
    </div>
  );
}

