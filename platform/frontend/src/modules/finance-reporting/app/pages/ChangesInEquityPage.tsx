// @ts-nocheck
import { useEffect, useState, type ReactNode } from 'react';
import PeriodSelector from '../components/PeriodSelector';
import StatementTable from '../components/StatementTable';
import MonthlyGrid from '../components/MonthlyGrid';
import { useLineItems, usePeriods, type FinancialStandard } from '../hooks/useFinancials';
import { useCompany } from '../contexts/CompanyContext';
import { useFinancialBasisContext } from '../lib/financialBasis';

interface ChangesInEquityPageProps {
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

export default function ChangesInEquityPage({
  standard = 'schedule_iii',
  headerAction,
  externalPeriodId,
  onExternalPeriodChange,
  showPeriodSelector = true,
  refreshSignal,
  externalViewMode,
  onExternalViewModeChange,
  showViewModeToggle = true,
}: ChangesInEquityPageProps) {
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
  const { items, loading, updateItem, addItem, deleteItem, refetch } = useLineItems(periodId, 'changes_in_equity');

  const company = companies.find((c) => c.id === selectedCompanyId);
  const period = periods.find((p) => p.id === periodId);

  useEffect(() => {
    if (refreshSignal == null || !periodId) return;
    refetch();
  }, [refreshSignal, periodId, refetch]);

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Statement of Changes in Equity</h1>
          <p className="text-xs text-slate-500">As per Ind AS presentation requirements</p>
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
        <StatementTable
          title="Statement of Changes in Equity"
          subtitle="For the year ended"
          titleAction={headerAction}
          companyName={company?.display_name || company?.tally_company_name || 'Company'}
          periodLabel={period ? `${period.name} (${period.start_date} to ${period.end_date})` : ''}
          items={items}
          loading={loading}
          onUpdate={updateItem}
          onAdd={addItem}
          onDelete={deleteItem}
          statement="changes_in_equity"
          periodId={periodId}
        />
      )}
      {periodId && viewMode === 'monthly' && (
        <MonthlyGrid periodId={periodId} standard={standard} statement="changes_in_equity" showStatementTabs={false} />
      )}
    </div>
  );
}

