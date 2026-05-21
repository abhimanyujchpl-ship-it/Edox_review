import { useCallback, useState } from "react";
import { listJobs, type IncomeTaxJobItem, type IncomeTaxWorkflowType } from "../api/incomeTaxApi";

export function useIncomeTaxJobs() {
  const [jobs, setJobs] = useState<IncomeTaxJobItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const refreshJobs = useCallback(async (entityId: string, workflowType: IncomeTaxWorkflowType) => {
    if (!entityId) return;
    setLoading(true);
    setError("");
    try {
      const data = await listJobs(entityId, workflowType);
      setJobs(Array.isArray(data?.items) ? data.items : []);
    } catch (loadError: any) {
      setError(loadError?.response?.data?.detail || loadError?.message || "Failed to load automation jobs");
    } finally {
      setLoading(false);
    }
  }, []);

  return { jobs, loading, error, refreshJobs };
}
