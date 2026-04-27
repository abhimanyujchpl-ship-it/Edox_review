// @ts-nocheck
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import api from '../lib/api';
import { useAuth } from './AuthContext';

const SELECTED_WORKSPACE_KEY = 'selected_workspace_id';

export interface Workspace {
  id: number;
  name: string;
  description?: string | null;
  is_active?: boolean;
}

interface WorkspaceContextType {
  workspaces: Workspace[];
  selectedWorkspaceId: number | null;
  selectedWorkspace: Workspace | null;
  setSelectedWorkspaceId: (id: number | null) => void;
  refreshWorkspaces: () => Promise<void>;
  createWorkspace: (name: string) => Promise<Workspace>;
  loading: boolean;
}

const WorkspaceContext = createContext<WorkspaceContextType>({} as WorkspaceContextType);

function getStoredWorkspaceId(): number | null {
  const raw = localStorage.getItem(SELECTED_WORKSPACE_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceIdState] = useState<number | null>(getStoredWorkspaceId());
  const [loading, setLoading] = useState(false);

  const setSelectedWorkspaceId = (id: number | null) => {
    setSelectedWorkspaceIdState(id);
    if (id && id > 0) localStorage.setItem(SELECTED_WORKSPACE_KEY, String(id));
    else localStorage.removeItem(SELECTED_WORKSPACE_KEY);
  };

  const refreshWorkspaces = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const r = await api.get('/workspaces');
      const list: Workspace[] = (r.data || []).slice().sort((a: Workspace, b: Workspace) =>
        (a.name || '').localeCompare(b.name || '')
      );
      setWorkspaces(list);

      if (!list.length) {
        setSelectedWorkspaceId(null);
        return;
      }

      setSelectedWorkspaceIdState((prev) => {
        const stored = getStoredWorkspaceId();
        const candidate = prev ?? stored;
        const exists = candidate ? list.some((w) => w.id === candidate) : false;
        const next = exists ? candidate! : list[0].id;
        localStorage.setItem(SELECTED_WORKSPACE_KEY, String(next));
        return next;
      });
    } finally {
      setLoading(false);
    }
  };

  const createWorkspace = async (name: string): Promise<Workspace> => {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Workspace name is required');
    const r = await api.post('/workspaces', { name: trimmed });
    const created: Workspace = r.data;
    await refreshWorkspaces();
    setSelectedWorkspaceId(created.id);
    return created;
  };

  useEffect(() => {
    if (!token) {
      setWorkspaces([]);
      setSelectedWorkspaceId(null);
      return;
    }
    refreshWorkspaces();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const selectedWorkspace = useMemo(
    () => workspaces.find((w) => w.id === selectedWorkspaceId) || null,
    [workspaces, selectedWorkspaceId]
  );

  return (
    <WorkspaceContext.Provider value={{
      workspaces,
      selectedWorkspaceId,
      selectedWorkspace,
      setSelectedWorkspaceId,
      refreshWorkspaces,
      createWorkspace,
      loading,
    }}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export const useWorkspace = () => useContext(WorkspaceContext);


