import axios from 'axios';

const getDefaultApiBase = () => {
  if (typeof window === 'undefined') return '/api';
  const pathname = window.location?.pathname || '';
  const isPlatformEmbedded = isPlatformEmbeddedPath(pathname);

  return isPlatformEmbedded ? '/api/compliance/gst' : '/api';
};

const isPlatformEmbeddedPath = (pathname = '') =>
  pathname.startsWith('/module/gst-portal') ||
  pathname.startsWith('/module/compliance/gst');

const getAuthToken = () =>
  localStorage.getItem('platform_auth_token') ||
  localStorage.getItem('token') ||
  localStorage.getItem('auth_token') ||
  localStorage.getItem('access_token') ||
  sessionStorage.getItem('platform_auth_token') ||
  sessionStorage.getItem('token') ||
  sessionStorage.getItem('auth_token') ||
  sessionStorage.getItem('access_token');

const getSelectedLicenseId = () =>
  localStorage.getItem('selected_license_id') ||
  sessionStorage.getItem('selected_license_id');

const normalizeApiBase = (value, fallback = '/api') => {
  if (!value) return fallback;

  const trimmed = String(value).trim().replace(/\/+$/, '');
  if (!trimmed) return fallback;

  // Relative values (e.g. '/api') are used as-is.
  if (trimmed.startsWith('/')) {
    return trimmed;
  }

  // Absolute URL values are normalized to include '/api' when path is empty.
  try {
    const url = new URL(trimmed);
    const path = (url.pathname || '').replace(/\/+$/, '');
    if (!path || path === '/') {
      return `${trimmed}/api`;
    }
    return trimmed;
  } catch {
    return trimmed;
  }
};

export const API_URL = normalizeApiBase(import.meta.env.VITE_API_URL, getDefaultApiBase());

const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor to add auth token
api.interceptors.request.use(
  (config) => {
    const token = getAuthToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    const selectedLicenseId = getSelectedLicenseId();
    if (selectedLicenseId) {
      config.headers['x-license-id'] = selectedLicenseId;
    }
    const selectedGstinRaw = localStorage.getItem('selectedGstin');
    if (selectedGstinRaw) {
      try {
        const selectedGstin = JSON.parse(selectedGstinRaw);
        const gstin = String(selectedGstin?.gstin || '').trim().toUpperCase();
        if (gstin) {
          config.headers['x-selected-gstin'] = gstin;
          config.headers['x-company-gstin'] = gstin;
        }
      } catch {
        localStorage.removeItem('selectedGstin');
      }
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Response interceptor to handle errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      const requestUrl = error.config?.url || '';
      const responseUrl = error.request?.responseURL || '';
      const urls = `${requestUrl} ${responseUrl}`;
      const isAuthRequest = [
        '/auth/login',
        '/auth/register',
        '/auth/me',
        '/auth/forgot-password',
        '/auth/verify-otp',
        '/auth/reset-password',
      ].some((path) => urls.includes(path));

      const isAlreadyOnLogin = window.location?.pathname === '/login';

      // Only force logout/redirect for protected routes
      if (!isAuthRequest && !isAlreadyOnLogin && !isPlatformEmbeddedPath(window.location?.pathname || '')) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

// Auth APIs
export const authAPI = {
  login: (data) => api.post('/auth/login', data),
  register: (data) => api.post('/auth/register', data),
  forgotPassword: (data) => api.post('/auth/forgot-password', data),
  verifyOTP: (data) => api.post('/auth/verify-otp', data),
  resetPassword: (data) => api.post('/auth/reset-password', data),
  getMe: () => api.get('/auth/me'),
  updateProfile: (data) => api.put('/auth/profile', data),
  logout: () => api.post('/auth/logout'),
};

// Workspace APIs
export const workspaceAPI = {
  getAll: () => api.get('/workspaces'),
  getById: (id) => api.get(`/workspaces/${id}`),
  create: (data) => api.post('/workspaces', data),
  update: (id, data) => api.put(`/workspaces/${id}`, data),
  delete: (id) => api.delete(`/workspaces/${id}`),
  // Team management
  getMembers: (workspaceId) => api.get(`/workspaces/${workspaceId}/members`),
  addMember: (workspaceId, data) => api.post(`/workspaces/${workspaceId}/members`, data),
  updateMemberRole: (workspaceId, memberId, data) => api.put(`/workspaces/${workspaceId}/members/${memberId}`, data),
  removeMember: (workspaceId, memberId) => api.delete(`/workspaces/${workspaceId}/members/${memberId}`),
};

// Client APIs
export const clientAPI = {
  getByWorkspace: (workspaceId) => api.get(`/clients/workspace/${workspaceId}`),
  getById: (id) => api.get(`/clients/${id}`),
  create: (data) => api.post('/clients', data),
  update: (id, data) => api.put(`/clients/${id}`, data),
  delete: (id) => api.delete(`/clients/${id}`),
  // GSTIN management
  getGstins: (clientId) => api.get(`/clients/${clientId}/gstins`),
  addGstin: (clientId, data) => api.post(`/clients/${clientId}/gstins`, data),
  updateGstin: (gstinId, data) => api.put(`/clients/gstins/${gstinId}`, data),
  deleteGstin: (gstinId) => api.delete(`/clients/gstins/${gstinId}`),
};

// Financial Year APIs
export const financialYearAPI = {
  getByClient: (clientId) => api.get(`/financial-years/client/${clientId}`),
  getById: (id) => api.get(`/financial-years/${id}`),
  create: (data) => api.post('/financial-years', data),
  update: (id, data) => api.put(`/financial-years/${id}`, data),
  delete: (id) => api.delete(`/financial-years/${id}`),
};

// GSTR-1 APIs
export const gstr1API = {
  getByClient: (clientId, params) => api.get(`/gstr1/client/${clientId}`, { params }),
  getById: (id) => api.get(`/gstr1/${id}`),
  import: (clientId, financialYearId, returnPeriod, file, gstinId) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('clientId', clientId);
    formData.append('financialYearId', financialYearId);
    formData.append('returnPeriod', returnPeriod);
    if (gstinId) formData.append('gstinId', gstinId);
    return api.post('/gstr1/import', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  updateFiling: (clientId, returnPeriod, data) =>
    api.put(`/gstr1/filing/${clientId}/${returnPeriod}`, data),
  delete: (id) => api.delete(`/gstr1/${id}`),
  deleteByPeriod: (clientId, financialYearId, returnPeriod, gstinId) =>
    api.delete(`/gstr1/client/${clientId}/period/${returnPeriod}`, { params: { financialYearId, gstin_id: gstinId || undefined } }),
};

// GSTR-2B APIs
export const gstr2bAPI = {
  getByClient: (clientId, params) => api.get(`/gstr2b/client/${clientId}`, { params }),
  getSupplierSummary: (clientId, params) => api.get(`/gstr2b/client/${clientId}/supplier-summary`, { params }),
  getById: (id) => api.get(`/gstr2b/${id}`),
  import: (clientId, financialYearId, returnPeriod, file, gstinId) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('clientId', clientId);
    formData.append('financialYearId', financialYearId);
    formData.append('returnPeriod', returnPeriod);
    if (gstinId) formData.append('gstinId', gstinId);
    return api.post('/gstr2b/import', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  delete: (id) => api.delete(`/gstr2b/${id}`),
  deleteByPeriod: (clientId, financialYearId, returnPeriod, gstinId) =>
    api.delete(`/gstr2b/client/${clientId}/period/${returnPeriod}`, { params: { financialYearId, gstin_id: gstinId || undefined } }),
  deleteByRange: (clientId, financialYearId, start_date, end_date, gstinId) =>
    api.delete(`/gstr2b/client/${clientId}/range`, { params: { financialYearId, start_date, end_date, gstin_id: gstinId || undefined } }),
};

// IMS APIs
export const imsAPI = {
  getSummary: (clientId, params) => api.get(`/ims/summary/${clientId}`, { params }),
  getRecords: (clientId, params) => api.get(`/ims/records/${clientId}`, { params }),
  updateActions: (clientId, data) => api.post(`/ims/records/${clientId}/actions`, data),
  exportRecords: (clientId, params) => api.get(`/ims/export/${clientId}`, { params, responseType: 'blob' }),
  getApprovals: (clientId, params) => api.get(`/ims/approvals/${clientId}`, { params }),
  decideApproval: (clientId, approvalId, data) => api.post(`/ims/approvals/${clientId}/${approvalId}/decision`, data),
  pushPortalInteractive: (clientId, data) => api.post(`/ims/push-portal-interactive/${clientId}`, data),
};

// GST Month Close APIs
export const monthCloseAPI = {
  getPeriod: (clientId, returnPeriod, params) =>
    api.get(`/month-close/${clientId}/period/${returnPeriod}`, { params }),
  saveProfile: (clientId, data) =>
    api.put(`/month-close/${clientId}/profile`, data),
  updateGstr1a: (clientId, returnPeriod, data) =>
    api.put(`/month-close/${clientId}/period/${returnPeriod}/gstr1a`, data),
  updatePmt06: (clientId, returnPeriod, data) =>
    api.put(`/month-close/${clientId}/period/${returnPeriod}/pmt06`, data),
  updateApproval: (clientId, returnPeriod, data) =>
    api.post(`/month-close/${clientId}/period/${returnPeriod}/approval`, data),
  updateFreeze: (clientId, returnPeriod, data) =>
    api.post(`/month-close/${clientId}/period/${returnPeriod}/freeze`, data),
  requestUploadRollback: (clientId, uploadId, data) =>
    api.post(`/month-close/${clientId}/uploads/${uploadId}/rollback-request`, data),
  exportReviewPack: (clientId, returnPeriod, params) =>
    api.get(`/month-close/${clientId}/period/${returnPeriod}/review-pack.xlsx`, { params, responseType: 'blob' }),
  exportReviewPackHtml: (clientId, returnPeriod, params) =>
    api.get(`/month-close/${clientId}/period/${returnPeriod}/review-pack.html`, { params, responseType: 'blob' }),
};

// GSTR-3B APIs
export const gstr3bAPI = {
  getByClient: (clientId, params) => api.get(`/gstr3b/client/${clientId}`, { params }),
  getById: (id) => api.get(`/gstr3b/${id}`),
  create: (data) => api.post('/gstr3b', data),
  update: (idOrData, data) => api.post('/gstr3b', data ?? idOrData),
  delete: (clientId, returnPeriod, gstinId) =>
    api.delete(`/gstr3b/${clientId}/${returnPeriod}`, { params: { gstin_id: gstinId || undefined } }),
  import: (clientId, financialYearId, returnPeriod, file, gstinId) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('clientId', clientId);
    formData.append('financialYearId', financialYearId);
    formData.append('returnPeriod', returnPeriod);
    if (gstinId) formData.append('gstinId', gstinId);
    return api.post('/gstr3b/import', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  toggleFreeze: (clientId, returnPeriod, gstinId) =>
    api.post(`/gstr3b/toggle-freeze/${clientId}/${returnPeriod}`, null, { params: { gstin_id: gstinId || undefined } }),
  deleteByPeriod: (clientId, _financialYearId, returnPeriod, gstinId) =>
    api.delete(`/gstr3b/${clientId}/${returnPeriod}`, { params: { gstin_id: gstinId || undefined } }),
  // Month-on-Month consolidated view
  getMonthlyConsolidated: (clientId, params) => api.get(`/gstr3b/monthly-consolidated/${clientId}`, { params }),
  // Export APIs
  exportSingleMonth: (clientId, params) => api.get(`/gstr3b/export/single/${clientId}`, { params, responseType: 'blob' }),
  exportMonthly: (clientId, params) => api.get(`/gstr3b/export/monthly/${clientId}`, { params, responseType: 'blob' }),
};

// E-Invoice APIs
export const einvoiceAPI = {
  getByClient: (clientId, params) => api.get(`/einvoice/client/${clientId}`, { params }),
  import: (clientId, financialYearId, returnPeriod, file, gstinId) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('clientId', clientId);
    formData.append('financialYearId', financialYearId);
    if (returnPeriod) formData.append('returnPeriod', returnPeriod);
    if (gstinId) formData.append('gstinId', gstinId);
    return api.post('/einvoice/import', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  delete: (id) => api.delete(`/einvoice/${id}`),
  deleteByPeriod: (clientId, financialYearId, returnPeriod, gstinId) =>
    api.delete(`/einvoice/client/${clientId}/period/${returnPeriod}`, { params: { financialYearId, gstin_id: gstinId || undefined } }),
};

// Books APIs (Sales & Purchases)
export const booksAPI = {
  // Sales
  getSalesByClient: (clientId, params) => api.get(`/books/sales/client/${clientId}`, { params }),
  getSalesById: (id) => api.get(`/books/sales/${id}`),
  createSales: (data) => api.post('/books/sales', data),
  updateSales: (id, data) => api.put(`/books/sales/${id}`, data),
  deleteSales: (id) => api.delete(`/books/sales/${id}`),
  importSales: (clientId, financialYearId, returnPeriod, file, gstinId) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('clientId', clientId);
    formData.append('financialYearId', financialYearId);
    formData.append('returnPeriod', returnPeriod);
    if (gstinId) formData.append('gstinId', gstinId);
    return api.post('/books/sales/import', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  deleteSalesByPeriod: (clientId, financialYearId, returnPeriod) => 
    api.delete(`/books/sales/client/${clientId}/period/${returnPeriod}`, { params: { financialYearId } }),
  deleteSalesByRange: (clientId, financialYearId, start_date, end_date) =>
    api.delete(`/books/sales/client/${clientId}/range`, { params: { financialYearId, start_date, end_date } }),

  // Purchases
  getPurchasesByClient: (clientId, params) => api.get(`/books/purchases/client/${clientId}`, { params }),
  getPurchasesById: (id) => api.get(`/books/purchases/${id}`),
  createPurchases: (data) => api.post('/books/purchases', data),
  updatePurchases: (id, data) => api.put(`/books/purchases/${id}`, data),
  deletePurchases: (id) => api.delete(`/books/purchases/${id}`),
  importPurchases: (clientId, financialYearId, returnPeriod, file, gstinId) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('clientId', clientId);
    formData.append('financialYearId', financialYearId);
    formData.append('returnPeriod', returnPeriod);
    if (gstinId) formData.append('gstinId', gstinId);
    return api.post('/books/purchases/import', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  deletePurchasesByPeriod: (clientId, financialYearId, returnPeriod) => 
    api.delete(`/books/purchases/client/${clientId}/period/${returnPeriod}`, { params: { financialYearId } }),
  deletePurchasesByRange: (clientId, financialYearId, start_date, end_date) =>
    api.delete(`/books/purchases/client/${clientId}/range`, { params: { financialYearId, start_date, end_date } }),
};

// Reconciliation APIs
export const reconciliationAPI = {
  // Sales Reconciliation (GSTR-1 vs Books)
  getSalesReconciliation: (clientId, params) => 
    api.get(`/reconciliation/sales/${clientId}`, { params }),

  // Sales Reconciliation (E-Invoice vs Books)
  getEinvoiceReconciliation: (clientId, params) =>
    api.get(`/reconciliation/einvoice/${clientId}`, { params }),
  
  // Purchase Reconciliation (GSTR-2B vs Books)
  getPurchaseReconciliation: (clientId, params) => 
    api.get(`/reconciliation/purchases/${clientId}`, { params }),
  
  // GSTR-3B Reconciliation
  getGstr3bReconciliation: (clientId, params) => 
    api.get(`/reconciliation/gstr3b/${clientId}`, { params }),
};

// Filing Reports APIs - GSTR-1 & GSTR-3B Filing Views
export const filingReportsAPI = {
  // GSTR-1 Filing View
  getGstr1Filing: (clientId, params) =>
    api.get(`/reports/gstr1-filing/${clientId}`, { params }),
  
  getGstr1FilingDrilldown: (clientId, params) =>
    api.get(`/reports/gstr1-filing/${clientId}/drilldown`, { params }),
  
  // GSTR-3B Filing View
  getGstr3bFiling: (clientId, params) =>
    api.get(`/reports/gstr3b-filing/${clientId}`, { params }),
  
  getGstr3bFilingDrilldown: (clientId, params) =>
    api.get(`/reports/gstr3b-filing/${clientId}/drilldown`, { params }),
};

// Tagging APIs - Transaction matching between GST returns and Books
export const taggingAPI = {
  // ── GSTR-1 to Books Sales ──
  // Run auto-tagging algorithm (100% exact + 80%+ fuzzy matches)
  autoTagGstr1ToBooks: (clientId, data) => 
    api.post(`/tagging/gstr1-books/auto-tag/${clientId}`, data),
  
  // Get tagging summary statistics
  getGstr1BooksSummary: (clientId, params) => 
    api.get(`/tagging/gstr1-books/summary/${clientId}`, { params }),
  
  // Get pending confirmations (80% matches needing review)
  getGstr1BooksPending: (clientId, params) => 
    api.get(`/tagging/gstr1-books/pending/${clientId}`, { params }),
  
  // Confirm or reject a suggested tag
  confirmGstr1BooksTag: (tagId, data) => 
    api.patch(`/tagging/gstr1-books/${tagId}/confirm`, data),
  
  // Create manual tag between two transactions
  manualTagGstr1Books: (data) => 
    api.post('/tagging/gstr1-books/manual', data),
  
  // Remove a tag
  untagGstr1Books: (tagId) => 
    api.delete(`/tagging/gstr1-books/${tagId}`),
  
  // Get untagged records for manual matching
  getGstr1BooksUntagged: (clientId, params) => 
    api.get(`/tagging/gstr1-books/untagged/${clientId}`, { params }),
  
  // Restore tags after data re-import
  restoreGstr1BooksTags: (clientId, data) => 
    api.post(`/tagging/gstr1-books/restore-tags/${clientId}`, data),
  
  // Get tagged records (with optional matchType filter: 'exact', 'partial', 'manual')
  getGstr1BooksTagged: (clientId, params) => 
    api.get(`/tagging/gstr1-books/tagged/${clientId}`, { params }),
  
  // Get all transactions with tagging status
  getGstr1BooksAll: (clientId, params) => 
    api.get(`/tagging/gstr1-books/all/${clientId}`, { params }),

  // ── E-Invoice to Books Sales ──
  autoTagEinvoiceToBooks: (clientId, data) =>
    api.post(`/tagging/einvoice-books/auto-tag/${clientId}`, data),

  getEinvoiceBooksSummary: (clientId, params) =>
    api.get(`/tagging/einvoice-books/summary/${clientId}`, { params }),

  getEinvoiceBooksPending: (clientId, params) =>
    api.get(`/tagging/einvoice-books/pending/${clientId}`, { params }),

  confirmEinvoiceBooksTag: (tagId, data) =>
    api.patch(`/tagging/einvoice-books/${tagId}/confirm`, data),

  manualTagEinvoiceBooks: (data) =>
    api.post('/tagging/einvoice-books/manual', data),

  untagEinvoiceBooks: (tagId) =>
    api.delete(`/tagging/einvoice-books/${tagId}`),

  getEinvoiceBooksUntagged: (clientId, params) =>
    api.get(`/tagging/einvoice-books/untagged/${clientId}`, { params }),
  
  // ── GSTR-2B to Books Purchases ──
  autoTagGstr2bToPurchases: (clientId, data) => 
    api.post(`/tagging/gstr2b-purchases/auto-tag/${clientId}`, data),
  
  getGstr2bPurchasesSummary: (clientId, params) => 
    api.get(`/tagging/gstr2b-purchases/summary/${clientId}`, { params }),
  
  getGstr2bPurchasesPending: (clientId, params) => 
    api.get(`/tagging/gstr2b-purchases/pending/${clientId}`, { params }),
  
  confirmGstr2bPurchasesTag: (tagId, data) => 
    api.patch(`/tagging/gstr2b-purchases/${tagId}/confirm`, data),
  
  manualTagGstr2bPurchases: (data) => 
    api.post('/tagging/gstr2b-purchases/manual', data),
  
  untagGstr2bPurchases: (tagId) => 
    api.delete(`/tagging/gstr2b-purchases/${tagId}`),
  
  getGstr2bPurchasesUntagged: (clientId, params) => 
    api.get(`/tagging/gstr2b-purchases/untagged/${clientId}`, { params }),
  
  // Restore tags after data re-import
  restoreGstr2bPurchasesTags: (clientId, data) => 
    api.post(`/tagging/gstr2b-purchases/restore-tags/${clientId}`, data),
  
  // Get tagged records (with optional matchType filter: 'exact', 'partial', 'manual')
  getGstr2bPurchasesTagged: (clientId, params) => 
    api.get(`/tagging/gstr2b-purchases/tagged/${clientId}`, { params }),
  
  // Get all transactions with tagging status
  getGstr2bPurchasesAll: (clientId, params) => 
    api.get(`/tagging/gstr2b-purchases/all/${clientId}`, { params }),
  
  // ── B2C Reconciliation ──
  getB2cSummary: (clientId, params) => 
    api.get(`/tagging/b2c/summary/${clientId}`, { params }),
  
  getB2cDetailed: (clientId, params) => 
    api.get(`/tagging/b2c/detailed/${clientId}`, { params }),
};

// Reports APIs
export const reportsAPI = {
  // Reconciliation Summary Report
  getReconciliationSummary: (clientId, params) => 
    api.get(`/reports/reconciliation-summary/${clientId}`, { params }),
  
  // Matched Transactions Report
  getMatchedReport: (clientId, params) => 
    api.get(`/reports/matched/${clientId}`, { params }),
  
  // Mismatched Transactions Report
  getMismatchedReport: (clientId, params) => 
    api.get(`/reports/mismatched/${clientId}`, { params }),
  
  // Missing Transactions Report
  getMissingReport: (clientId, params) => 
    api.get(`/reports/missing/${clientId}`, { params }),
  
  // Compliance Status Report
  getComplianceReport: (clientId, params) => 
    api.get(`/reports/compliance/${clientId}`, { params }),
  
  // Compliance Settings (per-client)
  getComplianceSettings: (clientId) => 
    api.get(`/reports/compliance-settings/${clientId}`),
  saveComplianceSettings: (clientId, data) => 
    api.put(`/reports/compliance-settings/${clientId}`, data),
  getComplianceVerifications: (clientId, params) =>
    api.get(`/reports/compliance-verifications/${clientId}`, { params }),
  saveComplianceVerification: (clientId, returnPeriod, data) =>
    api.put(`/reports/compliance-verifications/${clientId}/${returnPeriod}`, data),
  
  // Dashboard Summary
  getDashboardSummary: (clientId, params) => 
    api.get(`/reports/dashboard/${clientId}`, { params }),
  
  // Overall Dashboard (all clients)
  getOverallDashboard: (workspaceId, params) =>
    api.get(`/reports/dashboard-overall/${workspaceId}`, { params }),
  getAuditEvents: (clientId, params) =>
    api.get(`/reports/audit-events/${clientId}`, { params }),
};

// Advanced Reports APIs
export const advancedReportsAPI = {
  // ── Outward (GSTR-1 vs Books) ──
  getCustomerVariance: (clientId, params) =>
    api.get(`/advanced-reports/outward/customer-variance/${clientId}`, { params }),
  getInvoiceGaps: (clientId, params) =>
    api.get(`/advanced-reports/outward/invoice-gaps/${clientId}`, { params }),
  getRateSummary: (clientId, params) =>
    api.get(`/advanced-reports/outward/rate-summary/${clientId}`, { params }),
  getTaxHeadVariance: (clientId, params) =>
    api.get(`/advanced-reports/outward/tax-head-variance/${clientId}`, { params }),
  getHsnMismatch: (clientId, params) =>
    api.get(`/advanced-reports/outward/hsn-mismatch/${clientId}`, { params }),
  getCreditNotes: (clientId, params) =>
    api.get(`/advanced-reports/outward/credit-notes/${clientId}`, { params }),
  getRoundingDiffs: (clientId, params) =>
    api.get(`/advanced-reports/outward/rounding-diffs/${clientId}`, { params }),
  getPosMismatch: (clientId, params) =>
    api.get(`/advanced-reports/outward/pos-mismatch/${clientId}`, { params }),

  // ── GSTR-3B Controls ──
  getLiabilityVariance: (clientId, params) =>
    api.get(`/advanced-reports/gstr3b/liability-variance/${clientId}`, { params }),
  getTaxUtilisation: (clientId, params) =>
    api.get(`/advanced-reports/gstr3b/tax-utilisation/${clientId}`, { params }),
  get3bTrend: (clientId, params) =>
    api.get(`/advanced-reports/gstr3b/trend/${clientId}`, { params }),

  // ── Inward (2B vs Books) ──
  getVendorScorecard: (clientId, params) =>
    api.get(`/advanced-reports/inward/vendor-scorecard/${clientId}`, { params }),
  getItcAtRisk: (clientId, params) =>
    api.get(`/advanced-reports/inward/itc-at-risk/${clientId}`, { params }),
  getDuplicateItc: (clientId, params) =>
    api.get(`/advanced-reports/inward/duplicate-itc/${clientId}`, { params }),
  getVendorGstinMismatch: (clientId, params) =>
    api.get(`/advanced-reports/inward/vendor-gstin-mismatch/${clientId}`, { params }),

  // ── ITC Controls (2B vs 3B) ──
  getItcAvailableVsClaimed: (clientId, params) =>
    api.get(`/advanced-reports/itc-control/available-vs-claimed/${clientId}`, { params }),
  getItcHeatmap: (clientId, params) =>
    api.get(`/advanced-reports/itc-control/heatmap/${clientId}`, { params }),

  // ── Audit / Cross-source ──
  getThreeWayOutward: (clientId, params) =>
    api.get(`/advanced-reports/audit/three-way-outward/${clientId}`, { params }),
  getThreeWayInward: (clientId, params) =>
    api.get(`/advanced-reports/audit/three-way-inward/${clientId}`, { params }),
  getDuplicateOutward: (clientId, params) =>
    api.get(`/advanced-reports/audit/duplicate-outward/${clientId}`, { params }),
  getUnusualPatterns: (clientId, params) =>
    api.get(`/advanced-reports/audit/unusual-patterns/${clientId}`, { params }),
  getGstinValidity: (clientId, params) =>
    api.get(`/advanced-reports/audit/gstin-validity/${clientId}`, { params }),
};

// Core Reports APIs (GSTR-1 vs Books, 3B vs 1, 2B vs Books, etc.)
export const coreReportsAPI = {
  // ── GSTR-1 vs Books (Outward Sales) ──
  getMissingInGstr1: (clientId, params) =>
    api.get(`/core-reports/gstr1-books/missing-in-gstr1/${clientId}`, { params }),
  getMissingInBooks: (clientId, params) =>
    api.get(`/core-reports/gstr1-books/missing-in-books/${clientId}`, { params }),
  getValueMismatch: (clientId, params) =>
    api.get(`/core-reports/gstr1-books/value-mismatch/${clientId}`, { params }),
  getPosMismatch: (clientId, params) =>
    api.get(`/core-reports/gstr1-books/pos-mismatch/${clientId}`, { params }),
  getTaxTypeMismatch: (clientId, params) =>
    api.get(`/core-reports/gstr1-books/tax-type-mismatch/${clientId}`, { params }),
  getRateMismatch: (clientId, params) =>
    api.get(`/core-reports/gstr1-books/rate-mismatch/${clientId}`, { params }),
  getDateMismatch: (clientId, params) =>
    api.get(`/core-reports/gstr1-books/date-mismatch/${clientId}`, { params }),
  getCdnMismatch: (clientId, params) =>
    api.get(`/core-reports/gstr1-books/cdn-mismatch/${clientId}`, { params }),
  getB2bB2cMismatch: (clientId, params) =>
    api.get(`/core-reports/gstr1-books/b2b-b2c-mismatch/${clientId}`, { params }),
  getHsnSummary: (clientId, params) =>
    api.get(`/core-reports/gstr1-books/hsn-summary/${clientId}`, { params }),

  // ── GSTR-3B vs GSTR-1 (Outward Liability Control) ──
  get3b1LiabilityVariance: (clientId, params) =>
    api.get(`/core-reports/gstr3b-gstr1/liability-variance/${clientId}`, { params }),
  get3b1RateWise: (clientId, params) =>
    api.get(`/core-reports/gstr3b-gstr1/rate-wise/${clientId}`, { params }),
  get3b1SectionWise: (clientId, params) =>
    api.get(`/core-reports/gstr3b-gstr1/section-wise/${clientId}`, { params }),
  get3b1TopVariance: (clientId, params) =>
    api.get(`/core-reports/gstr3b-gstr1/top-variance/${clientId}`, { params }),

  // ── GSTR-2B vs Books (ITC / Purchases) ──
  getMissingIn2B: (clientId, params) =>
    api.get(`/core-reports/gstr2b-books/missing-in-2b/${clientId}`, { params }),
  getMissingInBooksInward: (clientId, params) =>
    api.get(`/core-reports/gstr2b-books/missing-in-books/${clientId}`, { params }),
  getAmountMismatch: (clientId, params) =>
    api.get(`/core-reports/gstr2b-books/amount-mismatch/${clientId}`, { params }),
  getSupplierMissing: (clientId, params) =>
    api.get(`/core-reports/gstr2b-books/supplier-missing/${clientId}`, { params }),
  getItcAgeing: (clientId, params) =>
    api.get(`/core-reports/gstr2b-books/itc-ageing/${clientId}`, { params }),

  // ── GSTR-3B vs GSTR-2B (ITC Claim Control) ──
  getItcComparison: (clientId, params) =>
    api.get(`/core-reports/gstr3b-gstr2b/itc-comparison/${clientId}`, { params }),
  getVendorItcVariance: (clientId, params) =>
    api.get(`/core-reports/gstr3b-gstr2b/vendor-variance/${clientId}`, { params }),

  // ── Books vs 3B (Books Control Reports) ──
  getOutputComparison: (clientId, params) =>
    api.get(`/core-reports/books-gstr3b/output-comparison/${clientId}`, { params }),
  getNetPayable: (clientId, params) =>
    api.get(`/core-reports/books-gstr3b/net-payable/${clientId}`, { params }),
};

// Operational Reports APIs (Action Lists & Dashboard)
export const operationalReportsAPI = {
  // ── Action Lists ──
  getVendorFollowup: (clientId, params) =>
    api.get(`/operational-reports/vendor-followup/${clientId}`, { params }),
  getCustomerFollowup: (clientId, params) =>
    api.get(`/operational-reports/customer-followup/${clientId}`, { params }),
  getInvoiceErrors: (clientId, params) =>
    api.get(`/operational-reports/invoice-errors/${clientId}`, { params }),
  getAuditTrail: (clientId, params) =>
    api.get(`/operational-reports/audit-trail/${clientId}`, { params }),

  // ── Management Dashboard ──
  getHealthScore: (clientId, params) =>
    api.get(`/operational-reports/dashboard/health-score/${clientId}`, { params }),
  getMonthlyTrend: (clientId, params) =>
    api.get(`/operational-reports/dashboard/monthly-trend/${clientId}`, { params }),
  getTopVendorsGaps: (clientId, params) =>
    api.get(`/operational-reports/dashboard/top-vendors-gaps/${clientId}`, { params }),
  getTopCustomersGaps: (clientId, params) =>
    api.get(`/operational-reports/dashboard/top-customers-gaps/${clientId}`, { params }),
};

// Books Import APIs - Smart import with reconciliation
export const booksImportAPI = {
  // Upload and stage file
  upload: (data) => {
    const formData = new FormData();
    formData.append('file', data.file);
    formData.append('clientId', data.clientId);
    formData.append('financialYearId', data.financialYearId);
    formData.append('module', data.module);
    formData.append('importMode', data.importMode || 'strict');
    formData.append('periodType', data.periodType || 'month');
    if (data.returnPeriod) formData.append('returnPeriod', data.returnPeriod);
    if (data.startDate) formData.append('startDate', data.startDate);
    if (data.endDate) formData.append('endDate', data.endDate);
    if (data.gstinId) formData.append('gstinId', data.gstinId);
    return api.post('/books-import/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  
  // Get batch details
  getBatch: (batchId) => api.get(`/books-import/batch/${batchId}`),
  
  // List batches for client
  listBatches: (params) => api.get('/books-import/batches', { params }),
  
  // Get staged records with filtering
  getStaged: (batchId, params) => api.get(`/books-import/batch/${batchId}/staged`, { params }),
  getStagedIds: (batchId, params) => api.get(`/books-import/batch/${batchId}/staged/ids`, { params }),
  
  // Get missing records (existing not in upload)
  getMissing: (batchId, params) => api.get(`/books-import/batch/${batchId}/missing`, { params }),
  getMissingIds: (batchId, params) => api.get(`/books-import/batch/${batchId}/missing/ids`, { params }),
  
  // Update decision for records
  updateDecision: (batchId, data) => api.put(`/books-import/batch/${batchId}/decision`, data),
  
  // Dry run preview
  getDryRun: (batchId) => api.get(`/books-import/batch/${batchId}/dry-run`),
  
  // Apply import
  applyImport: (batchId) => api.post(`/books-import/batch/${batchId}/apply`),
  
  // Rollback import
  rollbackImport: (batchId) => api.post(`/books-import/batch/${batchId}/rollback`),
  
  // Delete/cancel batch
  deleteBatch: (batchId) => api.delete(`/books-import/batch/${batchId}`),
  
  // Export conflicts to Excel
  exportConflicts: (batchId) => api.get(`/books-import/batch/${batchId}/export-conflicts`, { responseType: 'blob' }),

  // Download Excel template with dropdown validations (sales | purchases)
  downloadTemplate: (module) => api.get(`/books-import/template/${module}`, { responseType: 'blob' }),
};

// GST Portal bridge APIs - import already downloaded portal files into GST module
export const portalImportAPI = {
  listFiles: (params) => api.get('/portal-import/files', { params }),
  preview: (data) => api.post('/portal-import/preview', data),
  apply: (data) => api.post('/portal-import/apply', data),
};

// Uploads API - File upload history and status
export const uploadsAPI = {
  // Get uploads for a client
  getByClient: (clientId, params) => api.get(`/uploads/client/${clientId}`, { params }),
  
  // Get upload details
  getById: (uploadId) => api.get(`/uploads/${uploadId}`),
  
  // Get upload validations/errors
  getValidations: (uploadId) => api.get(`/uploads/${uploadId}/validations`),
  
  // Delete upload
  delete: (uploadId) => api.delete(`/uploads/${uploadId}`),
  
  // Reprocess upload
  reprocess: (uploadId) => api.post(`/uploads/${uploadId}/reprocess`),
};

export default api;
