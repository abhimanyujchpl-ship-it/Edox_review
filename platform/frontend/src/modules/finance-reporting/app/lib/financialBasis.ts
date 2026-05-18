import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';

export type FinancialBasis = 'general_mis_fin' | 'as_fin' | 'ind_as_fin';
export type BasisRouteKey = 'general-mis-fin' | 'as-fin' | 'ind-as-fin';
export type BasisStandard = 'schedule_iii' | 'ind_as';

export const DEFAULT_FINANCIAL_BASIS: FinancialBasis = 'general_mis_fin';

export const BASIS_ROUTE_KEY_BY_VALUE: Record<FinancialBasis, BasisRouteKey> = {
  general_mis_fin: 'general-mis-fin',
  as_fin: 'as-fin',
  ind_as_fin: 'ind-as-fin',
};

export function getFinancialBasisFromPath(pathname: string): FinancialBasis {
  const value = String(pathname || '').toLowerCase();
  if (value.includes('/ind-as-fin')) return 'ind_as_fin';
  if (value.includes('/as-fin')) return 'as_fin';
  if (value.includes('/general-mis-fin')) return 'general_mis_fin';
  return DEFAULT_FINANCIAL_BASIS;
}

export function getStandardFromFinancialBasis(financialBasis: FinancialBasis): BasisStandard {
  return financialBasis === 'ind_as_fin' ? 'ind_as' : 'schedule_iii';
}

export function getRouteKeyFromFinancialBasis(financialBasis: FinancialBasis): BasisRouteKey {
  return BASIS_ROUTE_KEY_BY_VALUE[financialBasis] || BASIS_ROUTE_KEY_BY_VALUE[DEFAULT_FINANCIAL_BASIS];
}

export function useFinancialBasisContext() {
  const location = useLocation();
  return useMemo(() => {
    const financialBasis = getFinancialBasisFromPath(location.pathname);
    const routeKey = getRouteKeyFromFinancialBasis(financialBasis);
    const standard = getStandardFromFinancialBasis(financialBasis);
    return { financialBasis, routeKey, standard };
  }, [location.pathname]);
}

export function toBasisPath(routeKey: BasisRouteKey, subPath = ''): string {
  const suffix = String(subPath || '').replace(/^\/+/, '');
  return suffix
    ? `/module/finance-reporting/${routeKey}/${suffix}`
    : `/module/finance-reporting/${routeKey}`;
}
