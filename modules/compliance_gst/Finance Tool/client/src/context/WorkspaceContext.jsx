import { createContext, useContext, useState, useEffect } from 'react';
import { workspaceAPI, clientAPI } from '../services/api';
import { useAuth } from './AuthContext';
import toast from 'react-hot-toast';

export const WorkspaceContext = createContext(null);

export const WorkspaceProvider = ({ children }) => {
  const { isAuthenticated } = useAuth();
  const [workspaces, setWorkspaces] = useState([]);
  const [currentWorkspace, setCurrentWorkspace] = useState(null);
  const [clients, setClients] = useState([]);
  const [currentClient, setCurrentClient] = useState(null);
  const [selectedGstin, setSelectedGstinState] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selectedFinancialYear, setSelectedFinancialYearState] = useState(null);
  const [selectedReturnPeriod, setSelectedReturnPeriodState] = useState(() => {
    try { return localStorage.getItem('selectedReturnPeriod') || ''; } catch { return ''; }
  });
  const [selectedReturnPeriodRange, setSelectedReturnPeriodRangeState] = useState(() => {
    try {
      const raw = localStorage.getItem('selectedReturnPeriodRange');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed?.from && parsed?.to) return parsed;
      return null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (isAuthenticated) {
      fetchWorkspaces();
    } else {
      setWorkspaces([]);
      setCurrentWorkspace(null);
      setClients([]);
      setCurrentClient(null);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (currentWorkspace) {
      fetchClients(currentWorkspace.id);
      localStorage.setItem('currentWorkspace', JSON.stringify(currentWorkspace));
    }
  }, [currentWorkspace]);

  const fetchWorkspaces = async () => {
    try {
      setLoading(true);
      const response = await workspaceAPI.getAll();
      const workspacesList = response.data.data.workspaces;
      setWorkspaces(workspacesList);
      
      // Restore last selected workspace or select first one
      const savedWorkspace = localStorage.getItem('currentWorkspace');
      if (savedWorkspace) {
        const parsed = JSON.parse(savedWorkspace);
        const found = workspacesList.find(w => w.id === parsed.id);
        if (found) {
          setCurrentWorkspace(found);
        } else if (workspacesList.length > 0) {
          setCurrentWorkspace(workspacesList[0]);
        }
      } else if (workspacesList.length > 0) {
        setCurrentWorkspace(workspacesList[0]);
      }
    } catch (error) {
      console.error('Failed to fetch workspaces:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchClients = async (workspaceId) => {
    try {
      const response = await clientAPI.getByWorkspace(workspaceId);
      const clientsList = response.data.data.clients;
      setClients(clientsList);
      
      // Restore last selected client or select first one
      const savedClient = localStorage.getItem('currentClient');
      if (savedClient) {
        const parsed = JSON.parse(savedClient);
        const found = clientsList.find(c => c.id === parsed.id);
        if (found) {
          setCurrentClient(found);
        } else if (clientsList.length > 0) {
          setCurrentClient(clientsList[0]);
        } else {
          setCurrentClient(null);
        }
      } else if (clientsList.length > 0) {
        setCurrentClient(clientsList[0]);
      } else {
        setCurrentClient(null);
      }
    } catch (error) {
      console.error('Failed to fetch clients:', error);
    }
  };

  const selectWorkspace = (workspace) => {
    setCurrentWorkspace(workspace);
    setCurrentClient(null);
    localStorage.setItem('currentWorkspace', JSON.stringify(workspace));
    localStorage.removeItem('currentClient');
  };

  const selectClient = (client) => {
    setCurrentClient(client);
    setSelectedGstinState(null); // Reset GSTIN when client changes
    // Keep FY & month selected across client changes (Task 4)
    if (client) {
      localStorage.setItem('currentClient', JSON.stringify(client));
    } else {
      localStorage.removeItem('currentClient');
      localStorage.removeItem('selectedGstin');
    }
  };

  const selectGstin = (gstin) => {
    setSelectedGstinState(gstin);
    if (gstin) {
      localStorage.setItem('selectedGstin', JSON.stringify(gstin));
    } else {
      localStorage.removeItem('selectedGstin');
    }
  };

  const selectFinancialYear = (fy) => {
    setSelectedFinancialYearState(fy);
    if (fy) {
      localStorage.setItem('selectedFinancialYear', JSON.stringify(fy));
    } else {
      localStorage.removeItem('selectedFinancialYear');
    }
  };

  const selectReturnPeriod = (period) => {
    setSelectedReturnPeriodState(period || '');
    if (period) {
      localStorage.setItem('selectedReturnPeriod', period);
    } else {
      localStorage.removeItem('selectedReturnPeriod');
    }
    setSelectedReturnPeriodRangeState(null);
    localStorage.removeItem('selectedReturnPeriodRange');
  };

  const selectReturnPeriodRange = (range) => {
    const next = range?.from && range?.to ? { from: range.from, to: range.to } : null;
    setSelectedReturnPeriodRangeState(next);
    if (next) {
      localStorage.setItem('selectedReturnPeriodRange', JSON.stringify(next));
    } else {
      localStorage.removeItem('selectedReturnPeriodRange');
    }
  };

  const createWorkspace = async (data) => {
    try {
      const response = await workspaceAPI.create(data);
      const newWorkspace = response.data.data.workspace;
      setWorkspaces([...workspaces, newWorkspace]);
      toast.success('Workspace created!');
      return { success: true, workspace: newWorkspace };
    } catch (error) {
      const message = error.response?.data?.message || 'Failed to create workspace';
      toast.error(message);
      return { success: false, message };
    }
  };

  const createClient = async (data) => {
    try {
      const response = await clientAPI.create({
        ...data,
        workspace_id: currentWorkspace.id,
      });
      const newClient = response.data.data.client;
      setClients([...clients, newClient]);
      toast.success('Client added!');
      return { success: true, client: newClient };
    } catch (error) {
      const message = error.response?.data?.message || 'Failed to create client';
      toast.error(message);
      return { success: false, message };
    }
  };

  const refreshClients = () => {
    if (currentWorkspace) {
      fetchClients(currentWorkspace.id);
    }
  };

  const value = {
    workspaces,
    currentWorkspace,
    clients,
    currentClient,
    selectedClient: currentClient, // Alias for consistency
    selectedGstin,
    selectGstin,
    selectedFinancialYear,
    selectFinancialYear,
    selectedReturnPeriod,
    selectReturnPeriod,
    selectedReturnPeriodRange,
    selectReturnPeriodRange,
    loading,
    fetchWorkspaces,
    fetchClients,
    refreshClients,
    selectWorkspace,
    selectClient,
    createWorkspace,
    createClient,
  };

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
};

export const useWorkspace = () => {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return context;
};
