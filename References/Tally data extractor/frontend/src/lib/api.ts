import axios from 'axios';

const api = axios.create({ baseURL: '/api' });
const SELECTED_COMPANY_KEY = 'selected_company_id';
const SELECTED_WORKSPACE_KEY = 'selected_workspace_id';
const SELECTED_BRANCH_COMPANY_KEY = 'selected_branch_company_id';

function getSelectedCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getSelectedWorkspaceId(): number | null {
  const raw = localStorage.getItem(SELECTED_WORKSPACE_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getSelectedBranchCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_BRANCH_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  const method = (config.method || 'get').toLowerCase();
  const url = config.url || '';

  const selectedWorkspaceId = getSelectedWorkspaceId();
  if (selectedWorkspaceId) {
    config.headers['X-Workspace-Id'] = String(selectedWorkspaceId);
    if (url === '/companies' && method === 'get') {
      config.params = { ...(config.params || {}), workspace_id: selectedWorkspaceId };
    }
    if (url === '/companies' && method === 'post' && config.data && typeof config.data === 'object' && !Array.isArray(config.data)) {
      config.data = { ...config.data, workspace_id: config.data.workspace_id ?? selectedWorkspaceId };
    }
  }

  const selectedCompanyId = getSelectedCompanyId();
  const selectedBranchCompanyId = getSelectedBranchCompanyId();
  if (selectedCompanyId) {
    if (url.startsWith('/reports/') || url.startsWith('/books-review/') || url === '/sync/history') {
      const nextParams: Record<string, any> = { ...(config.params || {}) };
      if (nextParams.company_id == null || nextParams.company_id === '') {
        nextParams.company_id = selectedCompanyId;
      }
      config.params = nextParams;
    }
    if (url === '/sync/trigger' && config.data && typeof config.data === 'object' && !Array.isArray(config.data)) {
      if (config.data.company_id == null || config.data.company_id === '') {
        config.data = { ...config.data, company_id: selectedCompanyId };
      }
    }
    if ((url.startsWith('/reports/') || url.startsWith('/books-review/')) && selectedBranchCompanyId) {
      config.params = { ...(config.params || {}), branch_company_id: selectedBranchCompanyId };
    }
    config.headers['X-Company-Id'] = String(selectedCompanyId);
  }

  return config;
});

api.interceptors.response.use(
  (r) => r,
  (err) => {
    if (err.response?.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.location.href = '/login';
    }
    return Promise.reject(err);
  }
);

export default api;
