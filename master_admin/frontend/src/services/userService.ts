import { api } from "../lib/api";

export const userService = {
  list: (params?: Record<string, unknown>) => api.get('/master-admin/users', { params }),
  create: (payload: unknown) => api.post('/master-admin/users', payload),
};
