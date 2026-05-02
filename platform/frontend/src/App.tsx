import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";

import { AuthProvider, useAuth } from "./contexts/AuthContext";
import { ToastProvider } from "./contexts/ToastContext";
import ForgotPasswordPage from "./pages/ForgotPasswordPage";
import LoginPage from "./pages/LoginPage";
import NotFoundPage from "./pages/NotFoundPage";
import SignupPage from "./pages/SignupPage";
import ModuleComingSoonPage from "./pages/module/ModuleComingSoonPage";
import ModuleHomePage from "./pages/module/ModuleHomePage";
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
import { MODULE_OPTIONS } from "./pages/module/moduleOptions";
import ComplianceModuleLayout from "./modules/compliance/layout/ComplianceModuleLayout";
import ConnectorsModuleLayout from "./modules/connectors/layout/ConnectorsModuleLayout";
import DeducteesPage from "./modules/compliance/pages/DeducteesPage";
import MasterDataPage from "./modules/compliance/pages/MasterDataPage";
import TdsAccountingPage from "./modules/compliance/pages/TdsAccountingPage";
import TdsAdminPage from "./modules/compliance/pages/TdsAdminPage";
import TdsBooksPage from "./modules/compliance/pages/TdsBooksPage";
import TdsChallanPage from "./modules/compliance/pages/TdsChallanPage";
import TdsComputePage from "./modules/compliance/pages/TdsComputePage";
import TdsDashboardPage from "./modules/compliance/pages/TdsDashboardPage";
import TdsRecoPage from "./modules/compliance/pages/TdsRecoPage";
import TdsResultsPage from "./modules/compliance/pages/TdsResultsPage";
import TdsRulesPage from "./modules/compliance/pages/TdsRulesPage";
import TdsTracesPage from "./modules/compliance/pages/TdsTracesPage";
import {
  GstBooksPurchasesPage,
  GstBooksSalesPage,
  GstClientsPage,
  GstDashboardPage,
  GstEinvoicePage,
  GstGstr1Page,
  GstGstr2bPage,
  GstGstr3bPage,
  GstLedgersPage,
  GstReconciliationPage,
  GstReportsPage,
  GstSettingsPage,
  GstTaggingPage,
  GstUploadsPage,
} from "./modules/compliance/pages/GstPages";
import FinanceReportingModuleLayout from "./modules/finance-reporting/layout/FinanceReportingModuleLayout";
import AdjustmentsPage from "./modules/finance-reporting/app/pages/AdjustmentsPage";
import AnalyticsDashboardPage from "./modules/finance-reporting/app/pages/AnalyticsDashboardPage";
import AnnexuresPage from "./modules/finance-reporting/app/pages/AnnexuresPage";
import BalanceSheetPage from "./modules/finance-reporting/app/pages/BalanceSheetPage";
import BooksReviewPage from "./modules/finance-reporting/app/pages/BooksReviewPage";
import BooksReviewSectionPage from "./modules/finance-reporting/app/pages/BooksReviewSectionPage";
import CashFlowPage from "./modules/finance-reporting/app/pages/CashFlowPage";
import ChangesInEquityPage from "./modules/finance-reporting/app/pages/ChangesInEquityPage";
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

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-slate-500">Loading...</div>;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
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
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route path="/signup" element={user ? <Navigate to="/" replace /> : <SignupPage />} />
      <Route path="/forgot-password" element={user ? <Navigate to="/" replace /> : <ForgotPasswordPage />} />

      <Route
        path="/"
        element={
          <ProtectedRoute>
            <ModuleHomePage />
          </ProtectedRoute>
        }
      />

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
        <Route index element={<Navigate to="masters/overview" replace />} />
        <Route path="masters/overview" element={<MasterDataPage />} />
        <Route path="masters/deductees" element={<DeducteesPage />} />
        <Route path="tds/dashboard" element={<TdsDashboardPage />} />
        <Route path="tds/reco" element={<TdsRecoPage />} />
        <Route path="tds/results" element={<TdsResultsPage />} />
        <Route path="tds/rules" element={<TdsRulesPage />} />
        <Route path="tds/compute" element={<TdsComputePage />} />
        <Route path="tds/traces" element={<TdsTracesPage />} />
        <Route path="tds/challan" element={<TdsChallanPage />} />
        <Route path="tds/books" element={<TdsBooksPage />} />
        <Route path="tds/accounting" element={<TdsAccountingPage />} />
        <Route path="tds/admin" element={<TdsAdminPage />} />
        <Route path="gst/dashboard" element={<GstDashboardPage />} />
        <Route path="gst/clients" element={<GstClientsPage />} />
        <Route path="gst/gstr1" element={<GstGstr1Page />} />
        <Route path="gst/gstr2b" element={<GstGstr2bPage />} />
        <Route path="gst/gstr3b" element={<GstGstr3bPage />} />
        <Route path="gst/einvoice" element={<GstEinvoicePage />} />
        <Route path="gst/books-sales" element={<GstBooksSalesPage />} />
        <Route path="gst/books-purchases" element={<GstBooksPurchasesPage />} />
        <Route path="gst/reconciliation" element={<GstReconciliationPage />} />
        <Route path="gst/reports" element={<GstReportsPage />} />
        <Route path="gst/tagging" element={<GstTaggingPage />} />
        <Route path="gst/uploads" element={<GstUploadsPage />} />
        <Route path="gst/ledgers" element={<GstLedgersPage />} />
        <Route path="gst/settings" element={<GstSettingsPage />} />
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
