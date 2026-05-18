import axios from "axios";

import { MASTER_ADMIN_AUTH_TOKEN_KEY } from "./masterAdminAuthStorage";

const masterAdminApi = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || "/api",
  timeout: 60_000
});

masterAdminApi.interceptors.request.use((config) => {
  const token = localStorage.getItem(MASTER_ADMIN_AUTH_TOKEN_KEY);
  if (token) {
    config.headers = config.headers || {};
    if (!config.headers.Authorization) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

export default masterAdminApi;
