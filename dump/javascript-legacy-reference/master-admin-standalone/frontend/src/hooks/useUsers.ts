import { useEffect, useState } from "react";
import { userService } from "../services/userService";

export function useUsers() {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const refresh = async (params?: Record<string, unknown>) => {
    setLoading(true);
    try { const { data } = await userService.list(params); setRows(data || []); } finally { setLoading(false); }
  };
  useEffect(() => { refresh(); }, []);
  return { rows, loading, refresh };
}
