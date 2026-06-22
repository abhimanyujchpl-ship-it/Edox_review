import { api } from "../lib/api";

export const licenseService = {
  list: (params?: Record<string, unknown>) => api.get('/master-admin/licenses', { params }),
  create: (payload: unknown) => api.post('/master-admin/licenses', payload),
  activate: (id: number) => api.patch(`/master-admin/licenses/${id}/activate`),
  revoke: (id: number) => api.patch(`/master-admin/licenses/${id}/revoke`),
  remove: (id: number) => api.delete(`/master-admin/licenses/${id}`),
};
