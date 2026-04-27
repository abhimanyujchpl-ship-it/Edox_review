// @ts-nocheck
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import api from "../lib/api";

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_REPORTING_ENTITY_KEY = "selected_reporting_entity_id";
const SELECTED_BRANCH_COMPANY_KEY = "selected_branch_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const ENTITIES_UPDATED_EVENT = "entities-updated";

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

function toReportingEntity(company: Company): ReportingEntity {
  const name = company.display_name || company.tally_company_name || `Entity-${company.id}`;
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
}

export function CompanyProvider({ children }: { children: ReactNode }) {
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
    const normalized = id && id > 0 ? id : null;
    setSelectedCompanyIdState(normalized);
    setStoredId(SELECTED_COMPANY_KEY, normalized);
    setSelectedBranchCompanyIdState(null);
    setStoredId(SELECTED_BRANCH_COMPANY_KEY, null);

    if (normalized) {
      setSelectedReportingEntityIdState(normalized);
      setStoredId(SELECTED_REPORTING_ENTITY_KEY, normalized);
    } else {
      setSelectedReportingEntityIdState(null);
      setStoredId(SELECTED_REPORTING_ENTITY_KEY, null);
    }

    window.dispatchEvent(new CustomEvent(SELECTED_COMPANY_EVENT, { detail: { companyId: normalized } }));
  }, []);

  const setSelectedReportingEntityId = useCallback((id: number | null) => {
    const normalized = id && id > 0 ? id : null;
    setSelectedReportingEntityIdState(normalized);
    setStoredId(SELECTED_REPORTING_ENTITY_KEY, normalized);
    if (normalized) {
      setSelectedCompanyId(normalized);
    }
  }, [setSelectedCompanyId]);

  const setSelectedBranchCompanyId = useCallback((id: number | null) => {
    const normalized = id && id > 0 ? id : null;
    setSelectedBranchCompanyIdState(normalized);
    setStoredId(SELECTED_BRANCH_COMPANY_KEY, normalized);
  }, []);

  const refreshCompanies = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get<Company[]>("/companies");
      const list = (response.data || []).slice().sort((a, b) =>
        (a.display_name || a.tally_company_name || "").localeCompare(b.display_name || b.tally_company_name || "", undefined, {
          sensitivity: "base",
        })
      );
      setCompanies(list);

      const entities = list.map(toReportingEntity);
      setReportingEntities(entities);

      const preferred = getStoredId(SELECTED_COMPANY_KEY);
      const exists = preferred ? list.some((company) => company.id === preferred) : false;
      const next = exists ? preferred : (list.find((company) => company.is_active)?.id || list[0]?.id || null);

      setSelectedCompanyIdState(next);
      setStoredId(SELECTED_COMPANY_KEY, next);
      setSelectedReportingEntityIdState(next);
      setStoredId(SELECTED_REPORTING_ENTITY_KEY, next);

      window.dispatchEvent(new CustomEvent(SELECTED_COMPANY_EVENT, { detail: { companyId: next } }));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshCompanies();
  }, [refreshCompanies]);

  useEffect(() => {
    const onEntitiesUpdated = () => {
      refreshCompanies();
    };
    const onSelectedCompanyEvent = (event: Event) => {
      const custom = event as CustomEvent<{ companyId?: number | null }>;
      const next = custom.detail?.companyId ?? getStoredId(SELECTED_COMPANY_KEY);
      setSelectedCompanyIdState(next && next > 0 ? next : null);
    };

    window.addEventListener(ENTITIES_UPDATED_EVENT, onEntitiesUpdated);
    window.addEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyEvent as EventListener);

    return () => {
      window.removeEventListener(ENTITIES_UPDATED_EVENT, onEntitiesUpdated);
      window.removeEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyEvent as EventListener);
    };
  }, [refreshCompanies]);

  const selectedCompany = useMemo(
    () => companies.find((company) => company.id === selectedCompanyIdState) || null,
    [companies, selectedCompanyIdState]
  );

  const selectedReportingEntity = useMemo(
    () => reportingEntities.find((entity) => entity.id === selectedReportingEntityIdState) || null,
    [reportingEntities, selectedReportingEntityIdState]
  );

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

