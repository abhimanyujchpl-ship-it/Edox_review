import { api } from "../lib/api";

export const authService = {
  login: (identifier: string, password: string) => api.post('/master-admin/auth/login', { identifier, password }),
  logout: () => api.post('/master-admin/auth/logout'),
  forgotPassword: (identifier: string) => api.post('/master-admin/auth/forgot-password', { identifier }),
  verifyOtp: (email: string, otp: string) => api.post('/master-admin/auth/verify-otp', { email, otp }),
  resetPassword: (email: string, otp: string, newPassword: string) => api.post('/master-admin/auth/reset-password', { email, otp, new_password: newPassword }),
};
