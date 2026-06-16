import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { fetchPayrollAccessContext, type PayrollAccessContextData } from "../api/payrollAccessApi";
import { usePayRollEntity } from "./PayRollEntityContext";

type PayRollAccessContextValue = {
  access: PayrollAccessContextData | null;
  loading: boolean;
  error: string;
  refresh: () => void;
};

const PayRollAccessContext = createContext<PayRollAccessContextValue | null>(null);

function parseAccessError(error: unknown): string {
  const maybe = error as { response?: { data?: { detail?: unknown } } };
  const detail = maybe.response?.data?.detail;
  return typeof detail === "string" && detail.trim() ? detail : "Unable to load Payroll access.";
}

export function PayRollAccessProvider({ children }: { children: ReactNode }) {
  const { selectedEntityId } = usePayRollEntity();
  const [access, setAccess] = useState<PayrollAccessContextData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [refreshToken, setRefreshToken] = useState(0);

  useEffect(() => {
    if (!selectedEntityId) {
      setAccess(null);
      setError("");
      setLoading(false);
      return;
    }

    const entityId = selectedEntityId;
    let cancelled = false;
    async function loadAccess() {
      setLoading(true);
      setError("");
      try {
        const data = await fetchPayrollAccessContext(entityId);
        if (!cancelled) setAccess(data);
      } catch (loadError) {
        if (!cancelled) {
          setAccess(null);
          setError(parseAccessError(loadError));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadAccess();
    return () => {
      cancelled = true;
    };
  }, [refreshToken, selectedEntityId]);

  useEffect(() => {
    const refresh = () => setRefreshToken((current) => current + 1);
    window.addEventListener("payroll-master-records-updated", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("payroll-master-records-updated", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  const value = useMemo<PayRollAccessContextValue>(
    () => ({
      access,
      loading,
      error,
      refresh: () => setRefreshToken((current) => current + 1),
    }),
    [access, error, loading],
  );

  return <PayRollAccessContext.Provider value={value}>{children}</PayRollAccessContext.Provider>;
}

export function usePayRollAccess() {
  const context = useContext(PayRollAccessContext);
  if (!context) {
    throw new Error("usePayRollAccess must be used inside PayRollAccessProvider.");
  }
  return context;
}
