import { useCallback, useState } from "react";
import { listFiles, type IncomeTaxFileFilters, type IncomeTaxFileItem, type IncomeTaxWorkflowType } from "../api/incomeTaxApi";

export function useIncomeTaxFiles() {
  const [files, setFiles] = useState<IncomeTaxFileItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const refreshFiles = useCallback(async (
    entityId: string,
    workflowType: IncomeTaxWorkflowType,
    filters: IncomeTaxFileFilters = {},
  ) => {
    if (!entityId) return;
    setLoading(true);
    setError("");
    try {
      const data = await listFiles(entityId, workflowType, filters);
      setFiles(Array.isArray(data?.items) ? data.items : []);
    } catch (loadError: any) {
      setError(loadError?.response?.data?.detail || loadError?.message || "Failed to load saved files");
    } finally {
      setLoading(false);
    }
  }, []);

  return { files, loading, error, refreshFiles };
}
