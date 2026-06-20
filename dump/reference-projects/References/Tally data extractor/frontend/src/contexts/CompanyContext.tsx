import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import api from '../lib/api';
import { useAuth } from './AuthContext';
import { useWorkspace } from './WorkspaceContext';

const SELECTED_COMPANY_KEY = 'selected_company_id';
const SELECTED_REPORTING_ENTITY_KEY = 'selected_reporting_entity_id';
const SELECTED_BRANCH_COMPANY_KEY = 'selected_branch_company_id';

export interface Company {
  id: number;
  workspace_id?: number | null;
  display_name: string;
  tally_company_name: string;
  tally_host?: string | null;
  tally_port?: number | null;
  is_active?: boolean;
  gstin?: string | null;
  branch_name?: string | null;
  reporting_entity_name?: string | null;
  branch_code?: string | null;
  is_primary_reporting_source?: boolean;
}

export interface ReportingEntityMember {
  id: number;
  display_name: string;
  tally_company_name: string;
  branch_name?: string | null;
  branch_code?: string | null;
  is_active: boolean;
  is_primary_reporting_source: boolean;
}

export interface ReportingEntity {
  id: number;
  name: string;
  workspace_id?: number | null;
  primary_company_id: number;
  company_ids: number[];
  company_count: number;
  members: ReportingEntityMember[];
}

interface CompanyContextType {
  companies: Company[];
  selectedCompanyId: number | null;
  selectedCompany: Company | null;
  setSelectedCompanyId: (id: number | null) => void;
  reportingEntities: ReportingEntity[];
  selectedReportingEntityId: number | null;
  selectedReportingEntity: ReportingEntity | null;
  setSelectedReportingEntityId: (id: number | null) => void;
  selectedBranchCompanyId: number | null;
  setSelectedBranchCompanyId: (id: number | null) => void;
  refreshCompanies: () => Promise<void>;
  loading: boolean;
}

const CompanyContext = createContext<CompanyContextType>({} as CompanyContextType);

function getStoredId(key: string): number | null {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function setStoredId(key: string, id: number | null) {
  if (id && id > 0) localStorage.setItem(key, String(id));
  else localStorage.removeItem(key);
}

function normalizedEntityName(name: string): string {
  return String(name || '').trim().toLowerCase();
}

export function CompanyProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  const { selectedWorkspaceId } = useWorkspace();

  const [companies, setCompanies] = useState<Company[]>([]);
  const [reportingEntities, setReportingEntities] = useState<ReportingEntity[]>([]);
  const [selectedCompanyIdState, setSelectedCompanyIdState] = useState<number | null>(getStoredId(SELECTED_COMPANY_KEY));
  const [selectedReportingEntityIdState, setSelectedReportingEntityIdState] = useState<number | null>(
    getStoredId(SELECTED_REPORTING_ENTITY_KEY)
  );
  const [selectedBranchCompanyIdState, setSelectedBranchCompanyIdState] = useState<number | null>(
    getStoredId(SELECTED_BRANCH_COMPANY_KEY)
  );
  const [loading, setLoading] = useState(false);

  const setSelectedCompanyId = useCallback((id: number | null) => {
    setSelectedCompanyIdState(id);
    setStoredId(SELECTED_COMPANY_KEY, id);
    setSelectedBranchCompanyIdState(null);
    setStoredId(SELECTED_BRANCH_COMPANY_KEY, null);

    if (!id) {
      setSelectedReportingEntityIdState(null);
      setStoredId(SELECTED_REPORTING_ENTITY_KEY, null);
      return;
    }

    const entityForCompany = reportingEntities.find((entity) =>
      entity.company_ids.includes(id) || entity.primary_company_id === id || entity.id === id
    );
    if (entityForCompany) {
      setSelectedReportingEntityIdState(entityForCompany.id);
      setStoredId(SELECTED_REPORTING_ENTITY_KEY, entityForCompany.id);
    }
  }, [reportingEntities]);

  const setSelectedReportingEntityId = useCallback((id: number | null) => {
    setSelectedReportingEntityIdState(id);
    setStoredId(SELECTED_REPORTING_ENTITY_KEY, id);
    setSelectedBranchCompanyIdState(null);
    setStoredId(SELECTED_BRANCH_COMPANY_KEY, null);

    if (!id) return;
    const entity = reportingEntities.find((item) => item.id === id);
    if (!entity) return;
    const nextCompanyId = entity.primary_company_id || entity.company_ids[0] || null;
    setSelectedCompanyIdState(nextCompanyId);
    setStoredId(SELECTED_COMPANY_KEY, nextCompanyId);
  }, [reportingEntities]);

  const refreshCompanies = useCallback(async () => {
    if (!token) return;

    setLoading(true);
    try {
      const params = selectedWorkspaceId ? { workspace_id: selectedWorkspaceId } : undefined;
      const [companiesResponse, entitiesResponse] = await Promise.all([
        api.get('/companies', { params }),
        api.get('/reporting-entities', { params }),
      ]);

      const companyList: Company[] = (companiesResponse.data || []).slice();
      companyList.sort((a, b) => {
        const left = String(a.display_name || a.tally_company_name || '').toLowerCase();
        const right = String(b.display_name || b.tally_company_name || '').toLowerCase();
        return left.localeCompare(right);
      });
      setCompanies(companyList);

      let entityList: ReportingEntity[] = (entitiesResponse.data || []).slice();
      if (!entityList.length && companyList.length) {
        // Backward compatibility fallback if grouping endpoint is empty.
        entityList = companyList.map((company) => {
          const name = company.reporting_entity_name || company.display_name || company.tally_company_name || `Entity-${company.id}`;
          return {
            id: company.id,
            name,
            workspace_id: company.workspace_id ?? null,
            primary_company_id: company.id,
            company_ids: [company.id],
            company_count: 1,
            members: [
              {
                id: company.id,
                display_name: company.display_name,
                tally_company_name: company.tally_company_name,
                branch_name: company.branch_name ?? null,
                branch_code: company.branch_code ?? null,
                is_active: company.is_active ?? true,
                is_primary_reporting_source: true,
              },
            ],
          };
        });
      }
      entityList.sort((a, b) => normalizedEntityName(a.name).localeCompare(normalizedEntityName(b.name)));
      setReportingEntities(entityList);

      if (!companyList.length) {
        setSelectedCompanyIdState(null);
        setSelectedReportingEntityIdState(null);
        setStoredId(SELECTED_COMPANY_KEY, null);
        setStoredId(SELECTED_REPORTING_ENTITY_KEY, null);
        return;
      }

      const preferredCompanyId = getStoredId(SELECTED_COMPANY_KEY);
      const preferredEntityId = getStoredId(SELECTED_REPORTING_ENTITY_KEY);

      let nextEntity: ReportingEntity | null =
        entityList.find((e) => e.id === preferredEntityId)
        || entityList.find((e) => e.company_ids.includes(preferredCompanyId || -1))
        || entityList[0]
        || null;

      let nextCompanyId: number | null = null;
      const resolvedEntity = nextEntity;
      if (resolvedEntity) {
        const primaryExists = companyList.some((c) => c.id === resolvedEntity.primary_company_id);
        if (primaryExists) nextCompanyId = resolvedEntity.primary_company_id;
        else {
          const firstExistingMember = resolvedEntity.company_ids.find((companyId) => companyList.some((c) => c.id === companyId));
          nextCompanyId = firstExistingMember ?? null;
        }
      }

      if (!nextCompanyId) {
        const fallbackCompany =
          companyList.find((c) => c.id === preferredCompanyId)
          || companyList[0];
        nextCompanyId = fallbackCompany?.id ?? null;
      }

      if (!nextEntity && nextCompanyId) {
        nextEntity = entityList.find((e) => e.company_ids.includes(nextCompanyId)) || null;
      }

      setSelectedCompanyIdState(nextCompanyId);
      setStoredId(SELECTED_COMPANY_KEY, nextCompanyId);

      const nextEntityId = nextEntity?.id ?? null;
      setSelectedReportingEntityIdState(nextEntityId);
      setStoredId(SELECTED_REPORTING_ENTITY_KEY, nextEntityId);

      const preferredBranchCompanyId = getStoredId(SELECTED_BRANCH_COMPANY_KEY);
      const nextBranchCompanyId =
        nextEntity && preferredBranchCompanyId && nextEntity.company_ids.includes(preferredBranchCompanyId)
          ? preferredBranchCompanyId
          : null;
      setSelectedBranchCompanyIdState(nextBranchCompanyId);
      setStoredId(SELECTED_BRANCH_COMPANY_KEY, nextBranchCompanyId);
    } finally {
      setLoading(false);
    }
  }, [selectedWorkspaceId, token]);

  useEffect(() => {
    if (!token) {
      setCompanies([]);
      setReportingEntities([]);
      setSelectedCompanyIdState(null);
      setSelectedReportingEntityIdState(null);
      setSelectedBranchCompanyIdState(null);
      setStoredId(SELECTED_COMPANY_KEY, null);
      setStoredId(SELECTED_REPORTING_ENTITY_KEY, null);
      setStoredId(SELECTED_BRANCH_COMPANY_KEY, null);
      return;
    }
    refreshCompanies();
  }, [refreshCompanies, token]);

  const selectedCompany = useMemo(
    () => companies.find((company) => company.id === selectedCompanyIdState) || null,
    [companies, selectedCompanyIdState]
  );

  const selectedReportingEntity = useMemo(
    () => reportingEntities.find((entity) => entity.id === selectedReportingEntityIdState) || null,
    [reportingEntities, selectedReportingEntityIdState]
  );

  const setSelectedBranchCompanyId = useCallback((id: number | null) => {
    const normalized = id && id > 0 ? id : null;
    if (normalized && selectedReportingEntity) {
      if (!selectedReportingEntity.company_ids.includes(normalized)) {
        setSelectedBranchCompanyIdState(null);
        setStoredId(SELECTED_BRANCH_COMPANY_KEY, null);
        return;
      }
    }
    setSelectedBranchCompanyIdState(normalized);
    setStoredId(SELECTED_BRANCH_COMPANY_KEY, normalized);
  }, [selectedReportingEntity]);

  return (
    <CompanyContext.Provider
      value={{
        companies,
        selectedCompanyId: selectedCompanyIdState,
        selectedCompany,
        setSelectedCompanyId,
        reportingEntities,
        selectedReportingEntityId: selectedReportingEntityIdState,
        selectedReportingEntity,
        setSelectedReportingEntityId,
        selectedBranchCompanyId: selectedBranchCompanyIdState,
        setSelectedBranchCompanyId,
        refreshCompanies,
        loading,
      }}
    >
      {children}
    </CompanyContext.Provider>
  );
}

export const useCompany = () => useContext(CompanyContext);
