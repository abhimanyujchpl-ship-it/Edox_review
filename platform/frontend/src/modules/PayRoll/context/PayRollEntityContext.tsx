import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import api from "../../../lib/api";
import { SELECTED_LICENSE_EVENT, SELECTED_LICENSE_KEY } from "../../../lib/authStorage";

type PayrollEntity = {
  id: number;
  display_name: string;
  tally_company_name: string;
  is_active: boolean;
};

type PayRollEntityContextValue = {
  entities: PayrollEntity[];
  loading: boolean;
  loadError: string;
  selectedEntityId: number | null;
  selectedEntity: PayrollEntity | null;
  selectedEntityName: string;
  setSelectedEntityId: (entityId: number | null) => void;
};

const PAYROLL_ENTITY_STORAGE_KEY = "payroll_selected_entity_id";
const SHARED_COMPANY_STORAGE_KEY = "selected_company_id";
const SHARED_COMPANY_EVENT = "selected-company-id-change";
const ENTITIES_UPDATED_EVENT = "entities-updated";

const PayRollEntityContext = createContext<PayRollEntityContextValue | null>(null);

function parseEntityId(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function buildSearchWithEntityId(search: string, entityId: number | null): string {
  const params = new URLSearchParams(search);
  if (entityId) {
    params.set("entityId", String(entityId));
  } else {
    params.delete("entityId");
  }
  const next = params.toString();
  return next ? `?${next}` : "";
}

export function PayRollEntityProvider({ children }: { children: ReactNode }) {
  const [entities, setEntities] = useState<PayrollEntity[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedEntityId, setSelectedEntityIdState] = useState<number | null>(null);

  const location = useLocation();
  const navigate = useNavigate();

  const selectedEntity = useMemo(
    () => entities.find((entity) => entity.id === selectedEntityId) || null,
    [entities, selectedEntityId],
  );

  const selectedEntityName = useMemo(() => {
    return selectedEntity?.display_name || selectedEntity?.tally_company_name || "";
  }, [selectedEntity]);

  useEffect(() => {
    async function loadEntities() {
      setLoading(true);
      setLoadError("");
      try {
        const selectedLicenseId = parseEntityId(localStorage.getItem(SELECTED_LICENSE_KEY));
        const response = await api.get<PayrollEntity[]>("/payroll/entities", {
          params: selectedLicenseId ? { workspace_id: selectedLicenseId } : undefined,
        });
        const list = Array.isArray(response.data) ? response.data.filter((item) => item.is_active !== false) : [];
        setEntities(list);

        const queryEntityId = parseEntityId(new URLSearchParams(location.search).get("entityId"));
        const nextCandidate =
          queryEntityId ||
          parseEntityId(localStorage.getItem(PAYROLL_ENTITY_STORAGE_KEY)) ||
          parseEntityId(localStorage.getItem(SHARED_COMPANY_STORAGE_KEY));

        if (nextCandidate && list.some((item) => item.id === nextCandidate)) {
          setSelectedEntityIdState(nextCandidate);
        } else {
          setSelectedEntityIdState(list[0]?.id || null);
        }
      } catch (error: any) {
        setEntities([]);
        setSelectedEntityIdState(null);
        setLoadError(error?.response?.data?.detail || "Could not load entities.");
      } finally {
        setLoading(false);
      }
    }

    void loadEntities();

    const handleRefresh = () => {
      void loadEntities();
    };

    window.addEventListener(SELECTED_LICENSE_EVENT, handleRefresh);
    window.addEventListener(ENTITIES_UPDATED_EVENT, handleRefresh);

    return () => {
      window.removeEventListener(SELECTED_LICENSE_EVENT, handleRefresh);
      window.removeEventListener(ENTITIES_UPDATED_EVENT, handleRefresh);
    };
  }, []);

  useEffect(() => {
    if (!selectedEntityId) {
      localStorage.removeItem(PAYROLL_ENTITY_STORAGE_KEY);
      localStorage.removeItem(SHARED_COMPANY_STORAGE_KEY);
      window.dispatchEvent(new CustomEvent(SHARED_COMPANY_EVENT, { detail: { companyId: null } }));
      return;
    }

    localStorage.setItem(PAYROLL_ENTITY_STORAGE_KEY, String(selectedEntityId));
    localStorage.setItem(SHARED_COMPANY_STORAGE_KEY, String(selectedEntityId));
    window.dispatchEvent(new CustomEvent(SHARED_COMPANY_EVENT, { detail: { companyId: selectedEntityId } }));
  }, [selectedEntityId]);

  useEffect(() => {
    const currentSearchEntityId = parseEntityId(new URLSearchParams(location.search).get("entityId"));
    if (selectedEntityId === currentSearchEntityId) return;

    const nextSearch = buildSearchWithEntityId(location.search, selectedEntityId);
    if (nextSearch === location.search) return;

    navigate({ pathname: location.pathname, search: nextSearch }, { replace: true });
  }, [location.pathname, location.search, navigate, selectedEntityId]);

  function setSelectedEntityId(entityId: number | null) {
    if (!entityId) {
      setSelectedEntityIdState(null);
      return;
    }
    if (!entities.some((entity) => entity.id === entityId)) return;
    setSelectedEntityIdState(entityId);
  }

  const value = useMemo<PayRollEntityContextValue>(
    () => ({
      entities,
      loading,
      loadError,
      selectedEntityId,
      selectedEntity,
      selectedEntityName,
      setSelectedEntityId,
    }),
    [entities, loading, loadError, selectedEntityId, selectedEntity, selectedEntityName],
  );

  return <PayRollEntityContext.Provider value={value}>{children}</PayRollEntityContext.Provider>;
}

export function usePayRollEntity() {
  const context = useContext(PayRollEntityContext);
  if (!context) {
    throw new Error("usePayRollEntity must be used inside PayRollEntityProvider.");
  }
  return context;
}
