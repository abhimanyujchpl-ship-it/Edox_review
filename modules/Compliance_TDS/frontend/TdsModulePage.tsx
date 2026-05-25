import { lazy, Suspense } from "react";
import { Outlet, Route, Routes } from "react-router-dom";
import TdsErrorBoundary from "./components/TdsErrorBoundary";

const TdsLandingPage = lazy(() => import("./pages/TdsLandingPage"));
const DataIngestionPage = lazy(() => import("./pages/DataIngestionPage"));
const TdsAccountedPage = lazy(() => import("./pages/TdsAccountedPage"));
const MastersConfigPage = lazy(() => import("./pages/MastersConfigPage"));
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
            <Route path="ingestion" element={<DataIngestionPage />} />
            <Route path="accounted" element={<TdsAccountedPage />} />
            <Route path="masters" element={<MastersConfigPage />} />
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
