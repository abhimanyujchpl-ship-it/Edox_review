import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthContext";
import { LoginPage } from "../pages/LoginPage";
import { DashboardPage } from "../pages/DashboardPage";
import { UploadPage } from "../pages/UploadPage";
import { ResultsPage } from "../pages/ResultsPage";
import { AppLayout } from "../components/AppLayout";
import { ModuleTabsProvider } from "./tabs/ModuleTabsContext";
import { PeekPanelProvider } from "./peek/PeekPanelContext";
import { ModulesHomePage } from "../pages/ModulesHomePage";
import { ModuleBoundary } from "../components/ModuleBoundary";
import { PlaceholderModulePage } from "../pages/modules/PlaceholderModulePage";
import { TdsModuleLayout } from "../pages/modules/TdsModuleLayout";
import { AdminModulePage } from "../pages/modules/AdminModulePage";
import { TdsRuleModulePage } from "../pages/modules/TdsRuleModulePage";
import { StandardAccountingPage } from "../pages/modules/StandardAccountingPage";
import { TdsComputationPage } from "../pages/modules/TdsComputationPage";
import { MasterModulePage } from "../pages/modules/MasterModulePage";
import { MasterDeducteesPage } from "../pages/modules/MasterDeducteesPage";
import { ChallanModulePage } from "../pages/modules/ChallanModulePage";
import { BooksModulePage } from "../pages/modules/BooksModulePage";
import { TracesModulePage } from "../pages/modules/TracesModulePage";

function PrivateRoute({ children }: { children: JSX.Element }) {
  const { token } = useAuth();
  if (!token) return <Navigate to="/login" replace />;
  return children;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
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
              <Route path="upload" element={<UploadPage />} />
              <Route path="results" element={<ResultsPage />} />
            </Route>

            <Route
              path="m/master"
              element={
                <ModuleBoundary>
                  <MasterModulePage />
                </ModuleBoundary>
              }
            />
            <Route
              path="m/master/deductees"
              element={
                <ModuleBoundary>
                  <MasterDeducteesPage />
                </ModuleBoundary>
              }
            />
            <Route
              path="m/books"
              element={
                <ModuleBoundary>
                  <BooksModulePage />
                </ModuleBoundary>
              }
            />
            <Route
              path="m/traces"
              element={
                <ModuleBoundary>
                  <TracesModulePage />
                </ModuleBoundary>
              }
            />
            <Route
              path="m/challan"
              element={
                <ModuleBoundary>
                  <ChallanModulePage />
                </ModuleBoundary>
              }
            />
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
                  <PlaceholderModulePage title="Reports" description="Variance reports with tolerance, round-off, and quarter-level adjustments." />
                </ModuleBoundary>
              }
            />
            <Route
              path="m/approvals"
              element={
                <ModuleBoundary>
                  <PlaceholderModulePage title="Approval Controls" description="Approve, lock, and track reconciliation status workflows." />
                </ModuleBoundary>
              }
            />
            <Route
              path="m/rule"
              element={
                <ModuleBoundary>
                  <TdsRuleModulePage />
                </ModuleBoundary>
              }
            />
            <Route
              path="m/admin"
              element={
                <ModuleBoundary>
                  <AdminModulePage />
                </ModuleBoundary>
              }
            />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
