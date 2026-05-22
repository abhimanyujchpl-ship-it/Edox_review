import { Navigate, Route, Routes } from "react-router-dom";

import { MasterAdminLayout } from "../components/MasterAdminLayout";
import { MasterAdminErrorBoundary } from "../components/MasterAdminErrorBoundary";
import { ProtectedRoute } from "../components/ProtectedRoute";
import { MasterAdminToastProvider } from "../components/ui/Toast";
import { MasterAdminDataProvider } from "../context/MasterAdminDataContext";
import { ForgotPasswordPage } from "../pages/auth/ForgotPasswordPage";
import { LoginPage } from "../pages/auth/LoginPage";
import { ResetPasswordPage } from "../pages/auth/ResetPasswordPage";
import { VerifyOtpPage } from "../pages/auth/VerifyOtpPage";
import { MasterAdminDashboardPage } from "../pages/dashboard/MasterAdminDashboardPage";
import { Features } from "../pages/Features";
import { LicenseManagementPage } from "../pages/licenses/LicenseManagementPage";
import { MasterAdminSettingsPage } from "../pages/settings/MasterAdminSettingsPage";
import { UserManagementPage } from "../pages/users/UserManagementPage";
import { WorkspaceManagementPage } from "../pages/workspaces/WorkspaceManagementPage";

export default function MasterAdminRoutes() {
  return (
    <MasterAdminErrorBoundary>
      <MasterAdminToastProvider>
        <MasterAdminDataProvider>
          <Routes>
            <Route path="/master-admin/login" element={<LoginPage />} />
            <Route path="/master-admin/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/master-admin/verify-otp" element={<VerifyOtpPage />} />
            <Route path="/master-admin/reset-password" element={<ResetPasswordPage />} />

            <Route element={<ProtectedRoute />}>
              <Route element={<MasterAdminLayout />}>
                <Route path="/master-admin/dashboard" element={<MasterAdminDashboardPage />} />
                <Route path="/master-admin/licenses" element={<LicenseManagementPage />} />
                <Route path="/master-admin/users" element={<UserManagementPage />} />
                <Route path="/master-admin/workspaces" element={<WorkspaceManagementPage />} />
                <Route path="/master-admin/features" element={<Features />} />
                <Route path="/master-admin/settings" element={<MasterAdminSettingsPage />} />
              </Route>
            </Route>
            <Route path="/master-admin" element={<Navigate to="/master-admin/dashboard" replace />} />
            <Route path="*" element={<Navigate to="/master-admin/dashboard" replace />} />
          </Routes>
        </MasterAdminDataProvider>
      </MasterAdminToastProvider>
    </MasterAdminErrorBoundary>
  );
}
