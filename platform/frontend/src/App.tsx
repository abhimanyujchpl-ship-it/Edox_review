import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";

import { AuthProvider, useAuth } from "./contexts/AuthContext";
import { ToastProvider } from "./contexts/ToastContext";
import ForgotPasswordPage from "./pages/ForgotPasswordPage";
import LoginPage from "./pages/LoginPage";
import NoLicenseAccessPage from "./pages/NoLicenseAccessPage";
import NotFoundPage from "./pages/NotFoundPage";
import SignupPage from "./pages/SignupPage";
import ModuleComingSoonPage from "./pages/module/ModuleComingSoonPage";
import ModuleHomePage from "./pages/module/ModuleHomePage";
import AdminModuleLayout from "./pages/module/AdminModuleLayout";
import PlaceholderModuleLayout from "./pages/module/PlaceholderModuleLayout";
import TrackerModuleLayout from "./pages/module/TrackerModuleLayout";
import TrackerRentPage from "./modules/tracker/TrackerRentPage";
import TrackerDashboardPage from "./modules/tracker/TrackerDashboardPage";
import TrackerInsurancePage from "./modules/tracker/TrackerInsurancePage";
import TrackerPrepaidExpensesPage from "./modules/tracker/TrackerPrepaidExpensesPage";
import TrackerLoansPage from "./modules/tracker/TrackerLoansPage";
import TrackerInvestmentsPage from "./modules/tracker/TrackerInvestmentsPage";
import TrackerDepositsPage from "./modules/tracker/TrackerDepositsPage";
import TrackerShareCapitalPage from "./modules/tracker/TrackerShareCapitalPage";
import TrackerProvisionsPage from "./modules/tracker/TrackerProvisionsPage";
import TrackerFixedAssetsDashboardPage from "./modules/tracker/TrackerFixedAssetsDashboardPage";
import TrackerFixedAssetRegisterPage from "./modules/tracker/TrackerFixedAssetRegisterPage";
import TrackerDepreciationSchedulePage from "./modules/tracker/TrackerDepreciationSchedulePage";
import TrackerMonthlyFarPage from "./modules/tracker/TrackerMonthlyFarPage";
import TrackerScheduleIIIPage from "./modules/tracker/TrackerScheduleIIIPage";
import TrackerFixedAssetsMasterPage from "./modules/tracker/TrackerFixedAssetsMasterPage";
import TrackerAssetTrackerStatusPage from "./modules/tracker/TrackerAssetTrackerStatusPage";
import { MODULE_OPTIONS } from "./pages/module/moduleOptions";
import AdminFinancialYearsPage from "./modules/admin/pages/AdminFinancialYearsPage";
import AdminLicenseAccessPage from "./modules/admin/pages/AdminLicenseAccessPage";
import ComplianceModuleLayout from "./modules/compliance/layout/ComplianceModuleLayout";
import ConnectorsModuleLayout from "./modules/connectors/layout/ConnectorsModuleLayout";
import GstPortalModuleLayout from "./modules/gst-portal/layout/GstPortalModuleLayout";
import {
  GstBooksPurchasesPage,
  GstBooksSalesPage,
  GstClientsPage,
  GstDashboardPage,
  GstEinvoicePage,
  GstGstr1Page,
  GstGstr2bPage,
  GstLedgersPage,
  GstReconciliationPage,
  GstReportsPage,
  GstSettingsPage,
  GstTab26asPage,
  GstTaggingPage,
  GstUploadsPage,
} from "./modules/gst-portal/pages/GstPages";
import GstPortalCompaniesBranchesPage from "./modules/gst-portal/pages/GstPortalCompaniesBranchesPage";
import GstPortalDownloadHistoryPage from "./modules/gst-portal/pages/GstPortalDownloadHistoryPage";
import GstPortalFinancialYearsPage from "./modules/gst-portal/pages/GstPortalFinancialYearsPage";
import GstPortalReturnsPage from "./modules/gst-portal/pages/GstPortalReturnsPage";
import TaxLens26ASBridgePage from "./modules/compliance/pages/TaxLens26ASBridgePage";
import TdsModulePage from "./modules/compliance/pages/TdsModulePage";
import { VendorMasterPage } from "./modules/compliance/pages/MasterPages";
import { CustomerMasterPage } from "./modules/compliance/pages/CustomerMasterPage";
import FinanceReportingModuleLayout from "./modules/finance-reporting/layout/FinanceReportingModuleLayout";
import AdjustmentsPage from "./modules/finance-reporting/app/pages/AdjustmentsPage";
import AnalyticsDashboardPage from "./modules/finance-reporting/app/pages/AnalyticsDashboardPage";
import AnnexuresPage from "./modules/finance-reporting/app/pages/AnnexuresPage";
import BalanceSheetPage from "./modules/finance-reporting/app/pages/BalanceSheetPage";
import BooksReviewPage from "./modules/finance-reporting/app/pages/BooksReviewPage";
import BooksReviewSectionPage from "./modules/finance-reporting/app/pages/BooksReviewSectionPage";
import CashFlowPage from "./modules/finance-reporting/app/pages/CashFlowPage";
import ChangesInEquityPage from "./modules/finance-reporting/app/pages/ChangesInEquityPage";
import CostCentresPage from "./modules/finance-reporting/app/pages/CostCentresPage";
import DisclosureChecklistPage from "./modules/finance-reporting/app/pages/DisclosureChecklistPage";
import DocumentsPage from "./modules/finance-reporting/app/pages/DocumentsPage";
import FinancialsLandingPage from "./modules/finance-reporting/app/pages/FinancialsLandingPage";
import GlobalSearchPage from "./modules/finance-reporting/app/pages/GlobalSearchPage";
import MappingEnginePage from "./modules/finance-reporting/app/pages/MappingEnginePage";
import NotesToAccountsPage from "./modules/finance-reporting/app/pages/NotesToAccountsPage";
import ProfitLossPage from "./modules/finance-reporting/app/pages/ProfitLossPage";
import SchedulesPage from "./modules/finance-reporting/app/pages/SchedulesPage";
import SignificantAccountingPoliciesPage from "./modules/finance-reporting/app/pages/SignificantAccountingPoliciesPage";
import TrialBalancePage from "./modules/finance-reporting/app/pages/TrialBalancePage";
import ValidationDashboardPage from "./modules/finance-reporting/app/pages/ValidationDashboardPage";
import CompaniesPage from "./modules/connectors/pages/CompaniesPage";
import DataBookPage from "./modules/connectors/pages/DataBookPage";
import DayBookPage from "./modules/connectors/pages/DayBookPage";
import LedgerTaxMappingPage from "./modules/connectors/pages/LedgerTaxMappingPage";
import LedgersPage from "./modules/connectors/pages/LedgersPage";
import RegistersPage from "./modules/connectors/pages/RegistersPage";
import ReportsPage from "./modules/connectors/pages/ReportsPage";
import StockItemsPage from "./modules/connectors/pages/StockItemsPage";
import StockReconciliationPage from "./modules/connectors/pages/StockReconciliationPage";
import SyncPage from "./modules/connectors/pages/SyncPage";
import VoucherTypeMappingPage from "./modules/connectors/pages/VoucherTypeMappingPage";
import BuilderToPortalModuleLayout from "./modules/builder-to-portal/BuilderToPortalModuleLayout";
import BuilderDashboardPage from "./modules/builder-to-portal/pages/BuilderDashboardPage";
import PortalSetupPage from "./modules/builder-to-portal/pages/PortalSetupPage";
import SelectorBuilderPage from "./modules/builder-to-portal/pages/SelectorBuilderPage";
import WorkflowBuilderPage from "./modules/builder-to-portal/pages/WorkflowBuilderPage";
import TestRunPage from "./modules/builder-to-portal/pages/TestRunPage";
import SessionsPage from "./modules/builder-to-portal/pages/SessionsPage";
import ExecutionHistoryPage from "./modules/builder-to-portal/pages/ExecutionHistoryPage";
import DownloadsPage from "./modules/builder-to-portal/pages/DownloadsPage";
import BuilderSettingsPage from "./modules/builder-to-portal/pages/BuilderSettingsPage";
import ExternalConnectorsLayout from "./modules/external-connectors/components/layout/ExternalConnectorsLayout";
import { TracesModuleProvider } from "./modules/external-connectors/components/traces/TracesModuleContext";
import TracesDashboardPage from "./modules/external-connectors/pages/traces/DashboardPage";
import TracesDeductorPage from "./modules/external-connectors/pages/traces/DeductorPage";
import TracesDownloadsPage from "./modules/external-connectors/pages/traces/DownloadsPage";
import TracesDownloadsPanPage from "./modules/external-connectors/pages/traces/DownloadsPanPage";
import TracesCompliancePage from "./modules/external-connectors/pages/traces/CompliancePage";
import TracesFormsPage from "./modules/external-connectors/pages/traces/FormsPage";
import TracesCommunicationsPage from "./modules/external-connectors/pages/traces/CommunicationsPage";
import TracesDefaultsPage from "./modules/external-connectors/pages/traces/DefaultsPage";
import TracesStatementsPaymentsPage from "./modules/external-connectors/pages/traces/StatementsPaymentsPage";
import TracesTaxPayersPage from "./modules/external-connectors/pages/traces/TaxPayersPage";
import ViewVerifyTaxCreditPage from "./modules/external-connectors/pages/traces/ViewVerifyTaxCreditPage";
import IncomeTaxPage from "./modules/external-connectors/pages/income-tax/IncomeTaxPage";

function ProtectedRoute({
  children,
  allowWithoutLicense = false,
}: {
  children: React.ReactNode;
  allowWithoutLicense?: boolean;
}) {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-slate-500">Loading...</div>;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (!allowWithoutLicense && user.has_license_access === false) {
    return <Navigate to="/no-license" replace />;
  }
  return <>{children}</>;
}

function FinanceLegacyRedirect() {
  const location = useLocation();
  const next = `/module/finance-reporting${location.pathname}${location.search}${location.hash}`;
  return <Navigate to={next} replace />;
}

function AppRoutes() {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-slate-500">Loading...</div>;
  }

  const connectorsIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "connectors")?.icon || MODULE_OPTIONS[0].icon;
  const closureIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "books-closure")?.icon || connectorsIcon;
  const booksIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "books")?.icon || connectorsIcon;

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to={user.has_license_access === false ? "/no-license" : "/"} replace /> : <LoginPage />} />
      <Route path="/signup" element={user ? <Navigate to={user.has_license_access === false ? "/no-license" : "/"} replace /> : <SignupPage />} />
      <Route path="/forgot-password" element={user ? <Navigate to={user.has_license_access === false ? "/no-license" : "/"} replace /> : <ForgotPasswordPage />} />

      <Route
        path="/no-license"
        element={
          user?.has_license_access === false ? (
            <ProtectedRoute allowWithoutLicense>
              <NoLicenseAccessPage />
            </ProtectedRoute>
          ) : (
            <Navigate to="/" replace />
          )
        }
      />

      <Route
        path="/"
        element={
          <ProtectedRoute>
            <ModuleHomePage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/module/admin"
        element={
          <ProtectedRoute>
            <AdminModuleLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="masters/financial-years" replace />} />
        <Route path="masters/financial-years" element={<AdminFinancialYearsPage />} />
        <Route path="masters/license-access" element={<AdminLicenseAccessPage />} />
      </Route>

      <Route
        path="/module/connectors"
        element={
          <ProtectedRoute>
            <ConnectorsModuleLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="companies" replace />} />
        <Route path="companies" element={<CompaniesPage />} />
        <Route path="sync" element={<SyncPage />} />
        <Route path="masters/voucher-map" element={<VoucherTypeMappingPage />} />
        <Route path="masters/ledger-tax-map" element={<LedgerTaxMappingPage />} />
        <Route path="masters/stock-items" element={<StockItemsPage />} />
        <Route path="masters/ledgers" element={<LedgersPage />} />
        <Route path="reports/day-book" element={<DayBookPage />} />
        <Route path="reports/registers" element={<RegistersPage />} />
        <Route path="reports/data" element={<DataBookPage />} />
        <Route path="reports/duties-taxes" element={<ReportsPage />} />
        <Route path="reports/stock-reco" element={<StockReconciliationPage />} />
      </Route>

      <Route
        path="/module/compliance"
        element={
        <ProtectedRoute>
          <ComplianceModuleLayout />
        </ProtectedRoute>
      }
      >
        <Route path="tds" element={<Navigate to="landing" replace />} />
        <Route path="tds/workbench" element={<Navigate to="/module/compliance/tds/landing" replace />} />
        <Route path="tds/*" element={<TdsModulePage />} />
        <Route path="master" element={<Navigate to="vendor" replace />} />
        <Route path="master/vendor" element={<VendorMasterPage />} />
        <Route path="master/customer" element={<CustomerMasterPage />} />
        <Route path="master/*" element={<Navigate to="/module/compliance/master/vendor" replace />} />
        <Route index element={<Navigate to="tds/landing" replace />} />
        <Route path="26as" element={<Navigate to="tax-hub" replace />} />
        <Route path="26as/tax-hub" element={<TaxLens26ASBridgePage />} />
        <Route path="26as/client-vault" element={<TaxLens26ASBridgePage />} />
        <Route path="26as/data-dock" element={<TaxLens26ASBridgePage />} />
        <Route path="26as/match-engine" element={<TaxLens26ASBridgePage />} />
        <Route path="26as/gap-finder" element={<TaxLens26ASBridgePage />} />
        <Route path="26as/tax-impact" element={<TaxLens26ASBridgePage />} />
        <Route path="26as/action-desk" element={<TaxLens26ASBridgePage />} />
        <Route path="26as/report-studio" element={<TaxLens26ASBridgePage />} />
        <Route path="26as/review-flow" element={<TaxLens26ASBridgePage />} />
        <Route path="26as/client-room" element={<TaxLens26ASBridgePage />} />
        <Route path="26as/control-panel" element={<TaxLens26ASBridgePage />} />
        <Route path="26as/*" element={<TaxLens26ASBridgePage />} />
      </Route>

      <Route
        path="/module/gst-portal"
        element={
          <ProtectedRoute>
            <GstPortalModuleLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="workspace/companies-branches" replace />} />
        <Route path="workspace/companies-branches" element={<GstPortalCompaniesBranchesPage />} />
        <Route path="workspace/financial-years" element={<GstPortalFinancialYearsPage />} />
        <Route path="workspace/gst" element={<GstDashboardPage />} />
        <Route path="dashboard" element={<GstDashboardPage />} />
        <Route path="clients" element={<GstClientsPage />} />
        <Route path="gstr1" element={<GstGstr1Page />} />
        <Route path="gstr2b" element={<GstGstr2bPage />} />
        <Route path="gstr3b" element={<GstPortalReturnsPage />} />
        <Route path="einvoice" element={<GstEinvoicePage />} />
        <Route path="books-sales" element={<GstBooksSalesPage />} />
        <Route path="books-purchases" element={<GstBooksPurchasesPage />} />
        <Route path="reconciliation" element={<GstReconciliationPage />} />
        <Route path="reports" element={<GstReportsPage />} />
        <Route path="download-history" element={<GstPortalDownloadHistoryPage />} />
        <Route path="ledger-excel-reports" element={<GstLedgersPage />} />
        <Route path="tagging" element={<GstTaggingPage />} />
        <Route path="uploads" element={<GstUploadsPage />} />
        <Route path="ledgers" element={<GstLedgersPage />} />
        <Route path="settings" element={<GstSettingsPage />} />
        <Route path="26as" element={<GstTab26asPage />} />
      </Route>

      <Route
        path="/module/finance-reporting"
        element={
          <ProtectedRoute>
            <FinanceReportingModuleLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="financials" replace />} />
        <Route path="companies" element={<CompaniesPage />} />
        <Route path="financials" element={<FinancialsLandingPage />} />
        <Route path="financials/balance-sheet" element={<BalanceSheetPage />} />
        <Route path="financials/profit-loss" element={<ProfitLossPage />} />
        <Route path="financials/changes-in-equity" element={<ChangesInEquityPage />} />
        <Route path="financials/cash-flow" element={<CashFlowPage />} />
        <Route path="financials/significant-policies" element={<SignificantAccountingPoliciesPage />} />
        <Route path="financials/notes-to-accounts" element={<NotesToAccountsPage />} />
        <Route path="financials/notes" element={<NotesToAccountsPage />} />
        <Route path="financials/other-notes" element={<AnnexuresPage />} />
        <Route path="financials/annexures" element={<AnnexuresPage />} />
        <Route path="financials/trial-balance" element={<TrialBalancePage />} />
        <Route path="financials/cost-centres" element={<CostCentresPage />} />
        <Route path="financials/adjustments" element={<AdjustmentsPage />} />
        <Route path="financials/mapping" element={<MappingEnginePage />} />
        <Route path="financials/schedules" element={<SchedulesPage />} />
        <Route path="financials/disclosures" element={<DisclosureChecklistPage />} />
        <Route path="financials/validation" element={<ValidationDashboardPage />} />
        <Route path="books-review" element={<BooksReviewPage />} />
        <Route path="books-review/:section" element={<BooksReviewSectionPage />} />
        <Route path="documents" element={<DocumentsPage />} />
        <Route path="analytics" element={<AnalyticsDashboardPage />} />
        <Route path="search" element={<GlobalSearchPage />} />
      </Route>

      <Route
        path="/financials/*"
        element={
          <ProtectedRoute>
            <FinanceLegacyRedirect />
          </ProtectedRoute>
        }
      />
      <Route
        path="/books-review/*"
        element={
          <ProtectedRoute>
            <FinanceLegacyRedirect />
          </ProtectedRoute>
        }
      />
      <Route
        path="/documents"
        element={
          <ProtectedRoute>
            <FinanceLegacyRedirect />
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytics"
        element={
          <ProtectedRoute>
            <FinanceLegacyRedirect />
          </ProtectedRoute>
        }
      />
      <Route
        path="/search"
        element={
          <ProtectedRoute>
            <FinanceLegacyRedirect />
          </ProtectedRoute>
        }
      />

      <Route
        path="/module/books-closure"
        element={
          <ProtectedRoute>
            <PlaceholderModuleLayout moduleLabel="Books Closure" moduleTo="/module/books-closure" appIcon={closureIcon} />
          </ProtectedRoute>
        }
      >
        <Route index element={<ModuleComingSoonPage moduleLabel="Books Closure" />} />
      </Route>

      <Route
        path="/module/tracker"
        element={
          <ProtectedRoute>
            <TrackerModuleLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="masters/dashboard" replace />} />
        <Route path="masters" element={<Navigate to="/module/tracker/masters/dashboard" replace />} />
        <Route path="masters/dashboard" element={<TrackerDashboardPage />} />
        <Route path="masters/rent/overview" element={<TrackerDashboardPage />} />
        <Route path="masters/insurance/overview" element={<TrackerDashboardPage />} />
        <Route path="masters/prepaid-expenses/overview" element={<TrackerDashboardPage />} />
        <Route path="masters/loans/overview" element={<TrackerDashboardPage />} />
        <Route path="masters/investments/overview" element={<TrackerDashboardPage />} />
        <Route path="masters/deposits/overview" element={<TrackerDashboardPage />} />
        <Route path="masters/share-capital/overview" element={<TrackerDashboardPage />} />
        <Route path="masters/provisions/overview" element={<TrackerDashboardPage />} />
        <Route path="masters/rent" element={<Navigate to="/module/tracker/masters/rent/view-table-records" replace />} />
        <Route path="masters/rent/create-records" element={<TrackerRentPage />} />
        <Route path="masters/rent/import-records" element={<TrackerRentPage />} />
        <Route path="masters/rent/view-table-records" element={<TrackerRentPage />} />
        <Route path="masters/rent/export-records" element={<TrackerRentPage />} />
        <Route path="masters/rent/upload-batch" element={<TrackerRentPage />} />
        <Route path="masters/insurance/create-records" element={<TrackerInsurancePage />} />
        <Route path="masters/insurance/view-table-records" element={<TrackerInsurancePage />} />
        <Route path="masters/insurance/import-records" element={<TrackerInsurancePage />} />
        <Route path="masters/insurance/export-records" element={<TrackerInsurancePage />} />
        <Route path="masters/insurance/upload-batch" element={<TrackerInsurancePage />} />
        <Route path="masters/prepaid-expenses/create-records" element={<TrackerPrepaidExpensesPage />} />
        <Route path="masters/prepaid-expenses/view-table-records" element={<TrackerPrepaidExpensesPage />} />
        <Route path="masters/prepaid-expenses/import-records" element={<TrackerPrepaidExpensesPage />} />
        <Route path="masters/prepaid-expenses/export-records" element={<TrackerPrepaidExpensesPage />} />
        <Route path="masters/prepaid-expenses/upload-batch" element={<TrackerPrepaidExpensesPage />} />
        <Route path="masters/loans/create-records" element={<TrackerLoansPage />} />
        <Route path="masters/loans/view-table-records" element={<TrackerLoansPage />} />
        <Route path="masters/loans/import-records" element={<TrackerLoansPage />} />
        <Route path="masters/loans/export-records" element={<TrackerLoansPage />} />
        <Route path="masters/loans/upload-batch" element={<TrackerLoansPage />} />
        <Route path="masters/investments/create-records" element={<TrackerInvestmentsPage />} />
        <Route path="masters/investments/view-table-records" element={<TrackerInvestmentsPage />} />
        <Route path="masters/investments/import-records" element={<TrackerInvestmentsPage />} />
        <Route path="masters/investments/export-records" element={<TrackerInvestmentsPage />} />
        <Route path="masters/investments/upload-batch" element={<TrackerInvestmentsPage />} />
        <Route path="masters/deposits/create-records" element={<TrackerDepositsPage />} />
        <Route path="masters/deposits/view-table-records" element={<TrackerDepositsPage />} />
        <Route path="masters/deposits/import-records" element={<TrackerDepositsPage />} />
        <Route path="masters/deposits/export-records" element={<TrackerDepositsPage />} />
        <Route path="masters/deposits/upload-batch" element={<TrackerDepositsPage />} />
        <Route path="masters/share-capital/create-records" element={<TrackerShareCapitalPage />} />
        <Route path="masters/share-capital/view-table-records" element={<TrackerShareCapitalPage />} />
        <Route path="masters/share-capital/import-records" element={<TrackerShareCapitalPage />} />
        <Route path="masters/share-capital/export-records" element={<TrackerShareCapitalPage />} />
        <Route path="masters/share-capital/upload-batch" element={<TrackerShareCapitalPage />} />
        <Route path="masters/provisions/create-records" element={<TrackerProvisionsPage />} />
        <Route path="masters/provisions/view-table-records" element={<TrackerProvisionsPage />} />
        <Route path="masters/provisions/import-records" element={<TrackerProvisionsPage />} />
        <Route path="masters/provisions/export-records" element={<TrackerProvisionsPage />} />
        <Route path="masters/provisions/upload-batch" element={<TrackerProvisionsPage />} />
        <Route path="fixed-assets" element={<Navigate to="/module/tracker/fixed-assets/dashboard" replace />} />
        <Route path="fixed-assets/dashboard" element={<TrackerFixedAssetsDashboardPage />} />
        <Route path="fixed-assets/register" element={<TrackerFixedAssetRegisterPage />} />
        <Route path="fixed-assets/depreciation" element={<TrackerDepreciationSchedulePage />} />
        <Route path="fixed-assets/monthly-far" element={<TrackerMonthlyFarPage />} />
        <Route path="fixed-assets/schedule-iii" element={<TrackerScheduleIIIPage />} />
        <Route path="fixed-assets/master" element={<TrackerFixedAssetsMasterPage />} />
        <Route path="fixed-assets/tracker-status" element={<TrackerAssetTrackerStatusPage />} />
      </Route>

      <Route
        path="/module/external-connectors"
        element={
          <ProtectedRoute>
            <TracesModuleProvider>
              <ExternalConnectorsLayout />
            </TracesModuleProvider>
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="traces/dashboard" replace />} />
        <Route path="traces" element={<Navigate to="/module/external-connectors/traces/dashboard" replace />} />
        <Route path="traces/dashboard" element={<TracesDashboardPage />} />
        <Route path="traces/deductor" element={<TracesDeductorPage />}>
          <Route index element={<Navigate to="downloads" replace />} />
          <Route path="downloads" element={<TracesDownloadsPage />} />
          <Route path="compliance" element={<TracesCompliancePage />} />
          <Route path="forms" element={<TracesFormsPage />} />
          <Route path="communications" element={<TracesCommunicationsPage />} />
          <Route path="defaults" element={<TracesDefaultsPage />} />
          <Route path="statements-payments" element={<TracesStatementsPaymentsPage />} />
        </Route>
        <Route path="traces/tax-payers" element={<TracesTaxPayersPage />}>
          <Route index element={<Navigate to="downloads-pan" replace />} />
          <Route path="downloads-pan" element={<TracesDownloadsPanPage />} />
          <Route path="view-verify-taxcredit" element={<ViewVerifyTaxCreditPage />} />
          <Route path="view-verify-tax-credit" element={<Navigate to="/module/external-connectors/traces/tax-payers/view-verify-taxcredit" replace />} />
        </Route>
        <Route path="traces/downloads" element={<Navigate to="/module/external-connectors/traces/deductor/downloads" replace />} />
        <Route path="traces/downloads-pan" element={<Navigate to="/module/external-connectors/traces/tax-payers/downloads-pan" replace />} />
        <Route path="traces/compliance" element={<Navigate to="/module/external-connectors/traces/deductor/compliance" replace />} />
        <Route path="traces/forms" element={<Navigate to="/module/external-connectors/traces/deductor/forms" replace />} />
        <Route path="traces/communications" element={<Navigate to="/module/external-connectors/traces/deductor/communications" replace />} />
        <Route path="traces/defaults" element={<Navigate to="/module/external-connectors/traces/deductor/defaults" replace />} />
        <Route path="traces/view-verify-tax-credit" element={<Navigate to="/module/external-connectors/traces/tax-payers/view-verify-taxcredit" replace />} />
        <Route path="traces/view-verify-taxcredit" element={<Navigate to="/module/external-connectors/traces/tax-payers/view-verify-taxcredit" replace />} />
        <Route path="traces/statements-payments" element={<Navigate to="/module/external-connectors/traces/deductor/statements-payments" replace />} />
        <Route path="income-tax" element={<IncomeTaxPage />} />
      </Route>

      <Route
        path="/module/builder-to-portal"
        element={
          <ProtectedRoute>
            <BuilderToPortalModuleLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="dashboard" element={<BuilderDashboardPage />} />
        <Route path="portals" element={<PortalSetupPage />} />
        <Route path="selectors" element={<SelectorBuilderPage />} />
        <Route path="workflows" element={<WorkflowBuilderPage />} />
        <Route path="test-run" element={<TestRunPage />} />
        <Route path="sessions" element={<SessionsPage />} />
        <Route path="execution-history" element={<ExecutionHistoryPage />} />
        <Route path="downloads" element={<DownloadsPage />} />
        <Route path="settings" element={<BuilderSettingsPage />} />
      </Route>

      <Route
        path="/module/books"
        element={
          <ProtectedRoute>
            <PlaceholderModuleLayout moduleLabel="Books" moduleTo="/module/books" appIcon={booksIcon} />
          </ProtectedRoute>
        }
      >
        <Route index element={<ModuleComingSoonPage moduleLabel="Books" />} />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <AppRoutes />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
