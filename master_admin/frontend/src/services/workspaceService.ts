import { api } from "../lib/api";

export const workspaceService = {
  list: () => api.get('/master-admin/workspaces'),
  create: (payload: unknown) => api.post('/master-admin/workspaces', payload),
  addUser: (workspaceId: number, userId: number) => api.post(`/master-admin/workspaces/${workspaceId}/users`, { user_id: userId }),
};
