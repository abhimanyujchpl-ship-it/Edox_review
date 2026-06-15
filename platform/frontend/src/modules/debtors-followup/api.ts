import api from "../../lib/api";

export type JsonMap = Record<string, any>;

export const debtorsFollowupApi = {
  health: () => api.get("/debtors-followup/health"),
  getDashboard: () => api.get<JsonMap>("/debtors-followup/dashboard"),
  listSalesReps: () => api.get<JsonMap[]>("/debtors-followup/sales-reps"),
  createSalesRep: (payload: JsonMap) => api.post<JsonMap>("/debtors-followup/sales-reps", payload),
  updateSalesRep: (id: number, payload: JsonMap) => api.patch<JsonMap>(`/debtors-followup/sales-reps/${id}`, payload),
  deleteSalesRep: (id: number) => api.delete(`/debtors-followup/sales-reps/${id}`),

  listCustomers: () => api.get<JsonMap[]>("/debtors-followup/customers"),
  getCustomer: (id: number) => api.get<JsonMap>(`/debtors-followup/customers/${id}`),
  createCustomer: (payload: JsonMap) => api.post<JsonMap>("/debtors-followup/customers", payload),
  updateCustomer: (id: number, payload: JsonMap) => api.patch<JsonMap>(`/debtors-followup/customers/${id}`, payload),
  updateCustomerContact: (id: number, payload: JsonMap) => api.patch<JsonMap>(`/debtors-followup/customers/${id}/contact`, payload),
  deleteCustomer: (id: number) => api.delete(`/debtors-followup/customers/${id}`),

  listCategories: () => api.get<JsonMap[]>("/debtors-followup/categories"),
  createCategory: (payload: JsonMap) => api.post<JsonMap>("/debtors-followup/categories", payload),
  updateCategory: (id: number, payload: JsonMap) => api.patch<JsonMap>(`/debtors-followup/categories/${id}`, payload),
  deleteCategory: (id: number) => api.delete(`/debtors-followup/categories/${id}`),

  listAgingBuckets: () => api.get<JsonMap[]>("/debtors-followup/aging-buckets"),
  createAgingBucket: (payload: JsonMap) => api.post<JsonMap>("/debtors-followup/aging-buckets", payload),
  updateAgingBucket: (id: number, payload: JsonMap) => api.patch<JsonMap>(`/debtors-followup/aging-buckets/${id}`, payload),
  deleteAgingBucket: (id: number) => api.delete(`/debtors-followup/aging-buckets/${id}`),
  listHolidays: () => api.get<JsonMap[]>("/debtors-followup/holidays"),
  createHoliday: (payload: JsonMap) => api.post<JsonMap>("/debtors-followup/holidays", payload),
  updateHoliday: (id: number, payload: JsonMap) => api.patch<JsonMap>(`/debtors-followup/holidays/${id}`, payload),
  deleteHoliday: (id: number) => api.delete(`/debtors-followup/holidays/${id}`),

  listExclusionRules: () => api.get<JsonMap[]>("/debtors-followup/exclusion-rules"),
  createExclusionRule: (payload: JsonMap) => api.post<JsonMap>("/debtors-followup/exclusion-rules", payload),
  updateExclusionRule: (id: number, payload: JsonMap) => api.patch<JsonMap>(`/debtors-followup/exclusion-rules/${id}`, payload),
  deleteExclusionRule: (id: number) => api.delete(`/debtors-followup/exclusion-rules/${id}`),

  listUploads: () => api.get<JsonMap[]>("/debtors-followup/uploads"),
  getUpload: (id: number) => api.get<JsonMap>(`/debtors-followup/uploads/${id}`),
  uploadFile: (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    return api.post<JsonMap>("/debtors-followup/uploads", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    });
  },
  acceptUpload: (id: number) => api.post(`/debtors-followup/uploads/${id}/accept`),
  rejectUpload: (id: number) => api.post(`/debtors-followup/uploads/${id}/reject`),

  getFollowupQueue: (params?: JsonMap) => api.get<JsonMap>("/debtors-followup/followup-queue", { params }),
  pinCustomer: (customerId: number) => api.post("/debtors-followup/followup-queue/pin", { customer_id: customerId }),
  unpinCustomer: (customerId: number) => api.post("/debtors-followup/followup-queue/unpin", { customer_id: customerId }),

  getFollowups: (customerId: number) => api.get<JsonMap>(`/debtors-followup/followups/${customerId}`),
  saveFollowup: (payload: JsonMap) => api.post<JsonMap>("/debtors-followup/followups", payload),
  sendFollowupEmail: (payload: JsonMap) => api.post<JsonMap>("/debtors-followup/followups/send-email", payload),
  updateFollowup: (id: number, payload: JsonMap) => api.patch<JsonMap>(`/debtors-followup/followups/${id}`, payload),

  getAgingReport: (params?: JsonMap) => api.get<JsonMap>("/debtors-followup/reports/aging", { params }),
  getFollowupSummary: () => api.get<JsonMap>("/debtors-followup/reports/followup-summary"),
  getDailyFollowups: (params?: JsonMap) => api.get<JsonMap>("/debtors-followup/reports/daily-followups", { params }),
  getManualFollowups: () => api.get<JsonMap>("/debtors-followup/reports/manual-followups"),
  getCalendar: (params?: JsonMap) => api.get<JsonMap>("/debtors-followup/calendar", { params }),
  exportAging: (params?: JsonMap) => api.get("/debtors-followup/export/aging", { params, responseType: "blob" }),
  exportDailyFollowups: (params?: JsonMap) =>
    api.get("/debtors-followup/export/daily-followups", { params, responseType: "blob" }),

  getSettings: () => api.get<JsonMap>("/debtors-followup/settings"),
  updateSettings: (payload: JsonMap) => api.patch<JsonMap>("/debtors-followup/settings", payload),
};
