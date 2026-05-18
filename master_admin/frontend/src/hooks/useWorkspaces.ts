import { useEffect, useState } from "react";
import { workspaceService } from "../services/workspaceService";

export function useWorkspaces() {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const refresh = async () => {
    setLoading(true);
    try { const { data } = await workspaceService.list(); setRows(data || []); } finally { setLoading(false); }
  };
  useEffect(() => { refresh(); }, []);
  return { rows, loading, refresh };
}
