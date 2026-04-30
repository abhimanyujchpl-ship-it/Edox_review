import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthContext";
import { DashboardPage } from "../pages/DashboardPage";
import { ResultsPage } from "../pages/ResultsPage";
import { AppLayout } from "../components/AppLayout";
import { ModuleTabsProvider } from "./tabs/ModuleTabsContext";
import { PeekPanelProvider } from "./peek/PeekPanelContext";
import { ModulesHomePage } from "../pages/ModulesHomePage";
import { ModuleBoundary } from "../components/ModuleBoundary";
import { PlaceholderModulePage } from "../pages/modules/PlaceholderModulePage";
import { TdsModuleLayout } from "../pages/modules/TdsModuleLayout";
import { TdsApprovalsPage } from "../pages/modules/TdsApprovalsPage";
import { TdsAdjustmentsPage } from "../pages/modules/TdsAdjustmentsPage";
import { AdminModulePage } from "../pages/modules/AdminModulePage";
import { TdsRuleModulePage } from "../pages/modules/TdsRuleModulePage";
import { StandardAccountingPage } from "../pages/modules/StandardAccountingPage";
import { TdsComputationPage } from "../pages/modules/TdsComputationPage";
import { MasterModulePage } from "../pages/modules/MasterModulePage";
import { MasterDeducteesPage } from "../pages/modules/MasterDeducteesPage";
import { ChallanModulePage } from "../pages/modules/ChallanModulePage";
import { BooksModulePage } from "../pages/modules/BooksModulePage";
import { TracesModulePage } from "../pages/modules/TracesModulePage";
import { SectionMappingPage } from "../pages/modules/SectionMappingPage";
import { ReportingDashboardPage } from "../pages/modules/ReportingDashboardPage";

function PrivateRoute({ children }: { children: JSX.Element }) {
  const { token, loading } = useAuth();
  if (loading) return <div className="min-h-screen flex items-center justify-center text-slate-500">Loading...</div>;
  if (!token) return <Navigate to="/login" replace />;
  return children;
}

function AppRoutes() {
  return (
    <Routes>
      <Route
        path="/"
        element={
          <PrivateRoute>
            <ModuleTabsProvider>
              <PeekPanelProvider>
                <AppLayout />
              </PeekPanelProvider>
            </ModuleTabsProvider>
          </PrivateRoute>
        }
      >
        <Route index element={<Navigate to="/modules" replace />} />
        <Route path="modules" element={<ModulesHomePage />} />

        <Route
          path="m/tds"
          element={
            <ModuleBoundary>
              <TdsModuleLayout />
            </ModuleBoundary>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="dashboard" element={<DashboardPage />} />
          <Route path="traces" element={<TracesModulePage />} />
          <Route path="master" element={<MasterModulePage />} />
          <Route path="compute" element={<TdsComputationPage />} />
          <Route path="upload" element={<SectionMappingPage />} />
          <Route path="results" element={<ResultsPage />} />
          <Route path="challan" element={<ChallanModulePage />} />
          <Route path="accounting" element={<StandardAccountingPage />} />
          <Route path="approvals" element={<TdsApprovalsPage />} />
          <Route path="reports" element={<ReportingDashboardPage />} />
          <Route path="rule" element={<TdsAdjustmentsPage />} />
        </Route>

        <Route
          path="m/master"
          element={
            <ModuleBoundary>
              <TdsModuleLayout />
            </ModuleBoundary>
          }
        >
          <Route index element={<MasterModulePage />} />
          <Route path="deductees" element={<MasterDeducteesPage />} />
        </Route>
        <Route
          path="m/books"
          element={
            <ModuleBoundary>
              <TdsModuleLayout />
            </ModuleBoundary>
          }
        >
          <Route index element={<BooksModulePage />} />
        </Route>
        <Route
          path="m/traces"
          element={
            <ModuleBoundary>
              <TdsModuleLayout />
            </ModuleBoundary>
          }
        >
          <Route index element={<TracesModulePage />} />
        </Route>
        <Route
          path="m/challan"
          element={
            <ModuleBoundary>
              <TdsModuleLayout />
            </ModuleBoundary>
          }
        >
          <Route index element={<ChallanModulePage />} />
        </Route>
        <Route
          path="m/flow"
          element={
            <ModuleBoundary>
              <PlaceholderModulePage title="Flow & Determination" description="Thresholds, lower deduction, imports, missing PAN logic, and rule flows." />
            </ModuleBoundary>
          }
        />
        <Route
          path="m/compute"
          element={
            <ModuleBoundary>
              <TdsComputationPage />
            </ModuleBoundary>
          }
        />
        <Route
          path="m/accounting"
          element={
            <ModuleBoundary>
              <StandardAccountingPage />
            </ModuleBoundary>
          }
        />
        <Route
          path="m/reports"
          element={
            <ModuleBoundary>
              <ReportingDashboardPage />
            </ModuleBoundary>
          }
        />
        <Route
          path="m/approvals"
          element={
            <ModuleBoundary>
              <TdsApprovalsPage />
            </ModuleBoundary>
          }
        />
        <Route
          path="m/rule"
          element={
            <ModuleBoundary>
              <TdsModuleLayout />
            </ModuleBoundary>
          }
        >
          <Route index element={<TdsRuleModulePage />} />
        </Route>
        <Route
          path="m/admin"
          element={
            <ModuleBoundary>
              <AdminModulePage />
            </ModuleBoundary>
          }
        />
      </Route>
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}
