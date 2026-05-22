import { useCallback, useState } from "react";
import {
  listFiledReturns,
  type IncomeTaxFiledReturnGroup,
  type IncomeTaxFiledReturnRow,
  type IncomeTaxWorkflowType,
} from "../api/incomeTaxApi";

export function useIncomeTaxFiledReturns() {
  const [groupedRows, setGroupedRows] = useState<IncomeTaxFiledReturnGroup[]>([]);
  const [allRows, setAllRows] = useState<IncomeTaxFiledReturnRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const refreshFiledReturns = useCallback(async (
    entityId: string,
    workflowType: IncomeTaxWorkflowType,
    filters: {
      assessmentYear?: string;
      documentKind?: string;
    } = {},
  ) => {
    if (!entityId) return;
    setLoading(true);
    setError("");
    try {
      const data = await listFiledReturns(entityId, workflowType, filters);
      setGroupedRows(Array.isArray(data?.groupedRows) ? data.groupedRows : []);
      setAllRows(Array.isArray(data?.allRows) ? data.allRows : []);
    } catch (loadError: any) {
      setError(loadError?.response?.data?.detail || loadError?.message || "Failed to load filed returns");
    } finally {
      setLoading(false);
    }
  }, []);

  return { groupedRows, allRows, loading, error, refreshFiledReturns };
}

