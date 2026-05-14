import { api } from "../lib/api";

export const dashboardService = {
  stats: () => api.get('/master-admin/dashboard/stats'),
};
