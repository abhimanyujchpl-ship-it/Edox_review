// @ts-nocheck
import { useEffect, useState, type ReactNode } from 'react';
import PeriodSelector from '../components/PeriodSelector';
import StatementTable from '../components/StatementTable';
import MonthlyGrid from '../components/MonthlyGrid';
import { useLineItems, usePeriods, type FinancialStandard } from '../hooks/useFinancials';
import { useCompany } from '../contexts/CompanyContext';
import { useFinancialBasisContext } from '../lib/financialBasis';

interface BalanceSheetPageProps {
  standard?: FinancialStandard;
  headerAction?: ReactNode;
  externalPeriodId?: number | null;
  onExternalPeriodChange?: (id: number | null) => void;
  showPeriodSelector?: boolean;
  refreshSignal?: number;
  externalViewMode?: 'annual' | 'monthly';
  onExternalViewModeChange?: (mode: 'annual' | 'monthly') => void;
  showViewModeToggle?: boolean;
}

export default function BalanceSheetPage({
  standard = 'schedule_iii',
  headerAction,
  externalPeriodId,
  onExternalPeriodChange,
  showPeriodSelector = true,
  refreshSignal,
  externalViewMode,
  onExternalViewModeChange,
  showViewModeToggle = true,
}: BalanceSheetPageProps) {
  const { companies, selectedCompanyId } = useCompany();
  const { financialBasis } = useFinancialBasisContext();
  const { periods } = usePeriods(financialBasis);
  const [localPeriodId, setLocalPeriodId] = useState<number | null>(null);
  const [localViewMode, setLocalViewMode] = useState<'annual' | 'monthly'>('annual');
  const isExternallyControlled = externalPeriodId !== undefined;
  const periodId = isExternallyControlled ? (externalPeriodId ?? null) : localPeriodId;
  const setPeriodId = isExternallyControlled
    ? (onExternalPeriodChange ?? (() => {}))
    : setLocalPeriodId;
  const isViewModeExternallyControlled = externalViewMode !== undefined;
  const viewMode = isViewModeExternallyControlled ? externalViewMode : localViewMode;
  const setViewMode = isViewModeExternallyControlled
    ? (onExternalViewModeChange ?? (() => {}))
    : setLocalViewMode;
  const { items, loading, updateItem, addItem, deleteItem, refetch } = useLineItems(periodId, 'balance_sheet');

  const company = companies.find(c => c.id === selectedCompanyId);
  const period = periods.find(p => p.id === periodId);
  const frameworkSubtitle = standard === 'ind_as'
    ? 'As per Ind AS 1 and Schedule III Division II'
    : 'As per Companies Act, 2013 - Schedule III';

  const amountByLineId = (lineId: string, field: 'current_amount' | 'previous_amount') => {
    const byId = items.find((item) => String(item.extra?.item_id || '') === lineId);
    if (byId) return Number(byId[field] || 0);
    const fallback = items.find((item) => item.label.toLowerCase() === (lineId === 'bs_total_eq_liab'
      ? 'total equity and liabilities'
      : 'total assets'));
    return Number(fallback?.[field] || 0);
  };
  const totalEqLiabCurrent = amountByLineId('bs_total_eq_liab', 'current_amount');
  const totalAssetsCurrent = amountByLineId('bs_total_assets', 'current_amount');
  const totalEqLiabPrevious = amountByLineId('bs_total_eq_liab', 'previous_amount');
  const totalAssetsPrevious = amountByLineId('bs_total_assets', 'previous_amount');
  const differenceCurrent = totalEqLiabCurrent - totalAssetsCurrent;
  const differencePrevious = totalEqLiabPrevious - totalAssetsPrevious;
  const fmt = (value: number) => new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
  const balancedCurrent = Math.abs(differenceCurrent) < 0.01;
  const balancedPrevious = Math.abs(differencePrevious) < 0.01;

  useEffect(() => {
    if (refreshSignal == null || !periodId) return;
    refetch();
  }, [refreshSignal, periodId, refetch]);

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Balance Sheet</h1>
          <p className="text-xs text-slate-500">{frameworkSubtitle}</p>
        </div>
        {showViewModeToggle && (
          <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
            <button
              onClick={() => setViewMode('annual')}
              title="Annual"
              className={`flex items-center justify-center px-3 py-1.5 rounded-lg text-xs font-semibold transition min-w-8 ${
                viewMode === 'annual' ? 'bg-white text-teal-700 shadow-sm border border-slate-200' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              A
            </button>
            <button
              onClick={() => setViewMode('monthly')}
              title="Monthly"
              className={`flex items-center justify-center px-3 py-1.5 rounded-lg text-xs font-semibold transition min-w-8 ${
                viewMode === 'monthly' ? 'bg-white text-teal-700 shadow-sm border border-slate-200' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              M
            </button>
          </div>
        )}
      </div>

      {showPeriodSelector && (
        <PeriodSelector
          periodId={periodId}
          onSelect={setPeriodId}
          onComputed={refetch}
          standard={standard}
          financialBasis={financialBasis}
        />
      )}

      {periodId && viewMode === 'annual' && (
        <>
          <StatementTable
            title="Balance Sheet"
            subtitle="As at the end of the financial year"
            titleAction={headerAction}
            companyName={company?.display_name || company?.tally_company_name || 'Company'}
            periodLabel={period ? `${period.name} (${period.start_date} to ${period.end_date})` : ''}
            items={items}
            loading={loading}
            onUpdate={updateItem}
            onAdd={addItem}
            onDelete={deleteItem}
            statement="balance_sheet"
            periodId={periodId}
            standard={standard}
          />
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm px-5 py-4">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div>
                <h3 className="text-sm font-semibold text-slate-800">Balance Check (Liabilities minus Assets)</h3>
                <p className="text-[11px] text-slate-500">Difference should be zero when the statement is balanced.</p>
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <span className={`px-2 py-1 rounded-md border ${balancedCurrent ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
                  Current: {balancedCurrent ? 'Balanced' : 'Difference'}
                </span>
                <span className={`px-2 py-1 rounded-md border ${balancedPrevious ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
                  Previous: {balancedPrevious ? 'Balanced' : 'Difference'}
                </span>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-slate-200 px-3 py-2">
                <p className="text-[11px] text-slate-500 uppercase tracking-wide">Current Period Difference</p>
                <p className={`mt-1 text-base font-semibold tabular-nums ${balancedCurrent ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {fmt(differenceCurrent)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 px-3 py-2">
                <p className="text-[11px] text-slate-500 uppercase tracking-wide">Previous Period Difference</p>
                <p className={`mt-1 text-base font-semibold tabular-nums ${balancedPrevious ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {fmt(differencePrevious)}
                </p>
              </div>
            </div>
          </div>
        </>
      )}
      {periodId && viewMode === 'monthly' && (
        <MonthlyGrid periodId={periodId} standard={standard} statement="balance_sheet" showStatementTabs={false} />
      )}
    </div>
  );
}

