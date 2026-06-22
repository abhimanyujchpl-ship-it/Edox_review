import { useEffect, useState } from "react";
import { licenseService } from "../services/licenseService";

export function useLicenses() {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const refresh = async (params?: Record<string, unknown>) => {
    setLoading(true);
    try {
      const { data } = await licenseService.list(params);
      setRows(data || []);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { refresh(); }, []);
  return { rows, loading, refresh };
}
