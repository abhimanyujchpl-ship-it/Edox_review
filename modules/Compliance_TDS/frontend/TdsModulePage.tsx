import { lazy, Suspense } from "react";
import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { TracesModuleProvider } from "../../../platform/frontend/src/modules/external-connectors/components/traces/TracesModuleContext";
import TdsErrorBoundary from "./components/TdsErrorBoundary";
import { PORTAL_SESSION_MANAGER_ROUTES } from "./pages/portal-session-manager/routes";

const TdsLandingPage = lazy(() => import("./pages/TdsLandingPage"));
const DataIngestionPage = lazy(() => import("./pages/DataIngestionPage"));
const TdsAccountedPage = lazy(() => import("./pages/TdsAccountedPage"));
const MastersConfigPage = lazy(() => import("./pages/MastersConfigPage"));
const PortalSessionManagerModuleLayout = lazy(() => import("./pages/portal-session-manager/PortalSessionManagerModuleLayout"));
const PortalTracesSessionManagerPage = lazy(() => import("./pages/portal-session-manager/PortalTracesSessionManagerPage"));
const PortalIncomeTaxSessionManagerPage = lazy(() => import("./pages/portal-session-manager/PortalIncomeTaxSessionManagerPage"));
const TracesDeductorPortalPage = lazy(() => import("./pages/portal-session-manager/TracesDeductorPortalPage"));
const ComputationEnginePage = lazy(() => import("./pages/ComputationEnginePage"));
const SectionMappingPage = lazy(() => import("./pages/SectionMappingPage"));
const ReconciliationCenterPage = lazy(() => import("./pages/ReconciliationCenterPage"));
const VarianceAnalysisPage = lazy(() => import("./pages/VarianceAnalysisPage"));
const ChallanManagementPage = lazy(() => import("./pages/ChallanManagementPage"));
const ItPortalChallanPage = lazy(() => import("./pages/ItPortalChallanPage"));
const LedgerReconciliationPage = lazy(() => import("./pages/LedgerReconciliationPage"));
const ApprovalFinalizationPage = lazy(() => import("./pages/ApprovalFinalizationPage"));
const ReportsDashboardsPage = lazy(() => import("./pages/ReportsDashboardsPage"));
const AdjustmentsCorrectionsPage = lazy(() => import("./pages/AdjustmentsCorrectionsPage"));
const ValidationSystemControlsPage = lazy(() => import("./pages/ValidationSystemControlsPage"));
const BuilderPage = lazy(() => import("./pages/BuilderPage"));
const TdsFilingPage = lazy(() => import("./pages/TdsFilingPage"));
const ThreeCdReportingPage = lazy(() => import("./pages/ThreeCdReportingPage"));
const TracesDownloadsPage = lazy(() => import("../../../platform/frontend/src/modules/external-connectors/pages/traces/DownloadsPage"));
const TracesCompliancePage = lazy(() => import("../../../platform/frontend/src/modules/external-connectors/pages/traces/CompliancePage"));
const TracesFormsPage = lazy(() => import("../../../platform/frontend/src/modules/external-connectors/pages/traces/FormsPage"));
const TracesCommunicationsPage = lazy(() => import("../../../platform/frontend/src/modules/external-connectors/pages/traces/CommunicationsPage"));
const TracesDefaultsPage = lazy(() => import("../../../platform/frontend/src/modules/external-connectors/pages/traces/DefaultsPage"));
const TracesStatementsPaymentsPage = lazy(() => import("../../../platform/frontend/src/modules/external-connectors/pages/traces/StatementsPaymentsPage"));
const IncomeTaxPage = lazy(() => import("../../../platform/frontend/src/modules/external-connectors/pages/income-tax/IncomeTaxPage"));

function TdsLoading() {
  return <div className="min-h-[220px] flex items-center justify-center text-slate-500">Loading...</div>;
}

function TdsShell() {
  return (
    <Outlet />
  );
}

export default function TdsModulePage() {
  return (
    <TdsErrorBoundary>
      <Suspense fallback={<TdsLoading />}>
        <Routes>
          <Route element={<TdsShell />}>
            <Route index element={<TdsLandingPage />} />
            <Route path="landing" element={<TdsLandingPage />} />
            <Route path="accounted" element={<TdsAccountedPage />} />
            <Route path="masters" element={<MastersConfigPage />} />
            <Route
              path="portal-session-manager"
              element={(
                <TracesModuleProvider>
                  <PortalSessionManagerModuleLayout />
                </TracesModuleProvider>
              )}
            >
              <Route index element={<Navigate to="traces/dashboard" replace />} />

              <Route path="traces" element={<Navigate to="dashboard" replace />} />
              <Route path="traces/dashboard" element={<PortalTracesSessionManagerPage />} />
              <Route path="traces/deductor" element={<TracesDeductorPortalPage />}>
                <Route index element={<Navigate to="downloads" replace />} />
                <Route path="downloads" element={<TracesDownloadsPage />} />
                <Route path="compliance" element={<TracesCompliancePage />} />
                <Route path="forms" element={<TracesFormsPage />} />
                <Route path="communications" element={<TracesCommunicationsPage />} />
                <Route path="defaults" element={<TracesDefaultsPage />} />
                <Route path="statements-payments" element={<TracesStatementsPaymentsPage />} />
              </Route>
              <Route path="traces/tax-payers" element={<Navigate to={PORTAL_SESSION_MANAGER_ROUTES.tracesDeductor} replace />} />
              <Route path="traces/tax-payers/*" element={<Navigate to={PORTAL_SESSION_MANAGER_ROUTES.tracesDeductor} replace />} />

              <Route path="traces/downloads" element={<Navigate to={PORTAL_SESSION_MANAGER_ROUTES.tracesDeductorDownloads} replace />} />
              <Route path="traces/downloads-pan" element={<Navigate to={PORTAL_SESSION_MANAGER_ROUTES.tracesDeductorDownloads} replace />} />
              <Route path="traces/compliance" element={<Navigate to={PORTAL_SESSION_MANAGER_ROUTES.tracesDeductorCompliance} replace />} />
              <Route path="traces/forms" element={<Navigate to={PORTAL_SESSION_MANAGER_ROUTES.tracesDeductorForms} replace />} />
              <Route path="traces/communications" element={<Navigate to={PORTAL_SESSION_MANAGER_ROUTES.tracesDeductorCommunications} replace />} />
              <Route path="traces/defaults" element={<Navigate to={PORTAL_SESSION_MANAGER_ROUTES.tracesDeductorDefaults} replace />} />
              <Route path="traces/view-verify-tax-credit" element={<Navigate to={PORTAL_SESSION_MANAGER_ROUTES.tracesDeductor} replace />} />
              <Route path="traces/view-verify-taxcredit" element={<Navigate to={PORTAL_SESSION_MANAGER_ROUTES.tracesDeductor} replace />} />
              <Route path="traces/statements-payments" element={<Navigate to={PORTAL_SESSION_MANAGER_ROUTES.tracesDeductorStatementsPayments} replace />} />

              <Route path="income-tax" element={<Navigate to="session-manager" replace />} />
              <Route path="income-tax/session-manager" element={<PortalIncomeTaxSessionManagerPage />} />
              <Route path="income-tax/deductor" element={<IncomeTaxPage workflowType="deductor" />} />
              <Route path="income-tax/tax-payers" element={<Navigate to={PORTAL_SESSION_MANAGER_ROUTES.incomeTaxDeductor} replace />} />
              <Route path="income-tax/tax-payers/*" element={<Navigate to={PORTAL_SESSION_MANAGER_ROUTES.incomeTaxDeductor} replace />} />
            </Route>
            <Route path="ingestion" element={<DataIngestionPage />} />
            <Route path="computation" element={<ComputationEnginePage />} />
            <Route path="section-mapping" element={<SectionMappingPage />} />
            <Route path="reconciliation" element={<ReconciliationCenterPage />} />
            <Route path="variance" element={<VarianceAnalysisPage />} />
            <Route path="challan" element={<ChallanManagementPage />} />
            <Route path="challan/it-portal" element={<ItPortalChallanPage />} />
            <Route path="ledger" element={<LedgerReconciliationPage />} />
            <Route path="approval" element={<ApprovalFinalizationPage />} />
            <Route path="reports" element={<ReportsDashboardsPage />} />
            <Route path="adjustments" element={<AdjustmentsCorrectionsPage />} />
            <Route path="system-controls" element={<ValidationSystemControlsPage />} />
            <Route path="builder" element={<BuilderPage />} />
            <Route path="filing" element={<TdsFilingPage />} />
            <Route path="3cd-reporting" element={<ThreeCdReportingPage />} />
          </Route>
        </Routes>
      </Suspense>
    </TdsErrorBoundary>
  );
}
