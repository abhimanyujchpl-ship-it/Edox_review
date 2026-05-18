import { Outlet, Route, Routes } from "../../../platform/frontend/node_modules/react-router-dom";
import TdsLandingPage from "./pages/TdsLandingPage";
import DataIngestionPage from "./pages/DataIngestionPage";
import TdsAccountedPage from "./pages/TdsAccountedPage";
import MastersConfigPage from "./pages/MastersConfigPage";
import ComputationEnginePage from "./pages/ComputationEnginePage";
import SectionMappingPage from "./pages/SectionMappingPage";
import ReconciliationCenterPage from "./pages/ReconciliationCenterPage";
import VarianceAnalysisPage from "./pages/VarianceAnalysisPage";
import ChallanManagementPage from "./pages/ChallanManagementPage";
import ItPortalChallanPage from "./pages/ItPortalChallanPage";
import LedgerReconciliationPage from "./pages/LedgerReconciliationPage";
import ApprovalFinalizationPage from "./pages/ApprovalFinalizationPage";
import ReportsDashboardsPage from "./pages/ReportsDashboardsPage";
import AdjustmentsCorrectionsPage from "./pages/AdjustmentsCorrectionsPage";
import ValidationSystemControlsPage from "./pages/ValidationSystemControlsPage";
import BuilderPage from "./pages/BuilderPage";
import TdsFilingPage from "./pages/TdsFilingPage";
import ThreeCdReportingPage from "./pages/ThreeCdReportingPage";
import TdsErrorBoundary from "./components/TdsErrorBoundary";

function TdsShell() {
  return (
    <Outlet />
  );
}

export default function TdsModulePage() {
  return (
    <TdsErrorBoundary>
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
    </TdsErrorBoundary>
  );
}
