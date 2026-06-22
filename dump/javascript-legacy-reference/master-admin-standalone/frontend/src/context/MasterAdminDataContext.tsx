import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { api } from "../lib/api";
import type { AccessModule } from "../lib/access";
import { EDOX_MODULES } from "../utils/constants";

type MasterAdminDataContextValue = {
  features: AccessModule[];
  featuresLoading: boolean;
  backendOnline: boolean | null;
  refreshFeatures: () => Promise<void>;
  refreshHealth: () => Promise<void>;
};

const MasterAdminDataContext = createContext<MasterAdminDataContextValue | null>(null);

export function MasterAdminDataProvider({ children }: { children: ReactNode }) {
  const [features, setFeatures] = useState<AccessModule[]>([...EDOX_MODULES]);
  const [featuresLoading, setFeaturesLoading] = useState(true);
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);

  const refreshHealth = useCallback(async () => {
    try {
      const response = await api.get("/health");
      setBackendOnline(response.data?.status === "ok");
    } catch {
      setBackendOnline(false);
    }
  }, []);

  const refreshFeatures = useCallback(async () => {
    setFeaturesLoading(true);
    try {
      const response = await api.get("/master-admin/features");
      if (Array.isArray(response.data) && response.data.length > 0) {
        setFeatures(response.data);
      } else {
        setFeatures([...EDOX_MODULES]);
      }
    } catch {
      setFeatures([...EDOX_MODULES]);
    } finally {
      setFeaturesLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.all([refreshHealth(), refreshFeatures()]);
  }, [refreshFeatures, refreshHealth]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      void refreshHealth();
    }, 60000);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [refreshHealth]);

  const value = useMemo(
    () => ({
      features,
      featuresLoading,
      backendOnline,
      refreshFeatures,
      refreshHealth,
    }),
    [backendOnline, features, featuresLoading, refreshFeatures, refreshHealth],
  );

  return (
    <MasterAdminDataContext.Provider value={value}>
      {children}
    </MasterAdminDataContext.Provider>
  );
}

export function useMasterAdminData() {
  const context = useContext(MasterAdminDataContext);
  if (!context) {
    throw new Error("useMasterAdminData must be used within MasterAdminDataProvider");
  }
  return context;
}
