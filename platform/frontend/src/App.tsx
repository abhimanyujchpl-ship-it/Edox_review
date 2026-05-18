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
import { MODULE_OPTIONS } from "./pages/module/moduleOptions";
import AdminFinancialYearsPage from "./modules/admin/pages/AdminFinancialYearsPage";
import AdminLicenseAccessPage from "./modules/admin/pages/AdminLicenseAccessPage";
import ComplianceModuleLayout from "./modules/compliance/layout/ComplianceModuleLayout";
import ConnectorsModuleLayout from "./modules/connectors/layout/ConnectorsModuleLayout";
import {
  GstBooksPurchasesPage,
  GstBooksSalesPage,
  GstClientsPage,
  GstDashboardPage,
  GstEinvoicePage,
  GstGstr1Page,
  GstGstr2bPage,
  GstGstr3bPage,
  GstImsPage,
  GstLedgersPage,
  GstReconciliationEinvoicePage,
  GstReconciliationGstr3bPage,
  GstReconciliationPurchasesPage,
  GstReconciliationSalesPage,
  GstReportsPage,
  GstSettingsPage,
  GstTab26asPage,
  GstUploadsPage,
} from "./modules/compliance/pages/GstPages";
import TaxLens26ASBridgePage from "./modules/compliance/pages/TaxLens26ASBridgePage";
import TdsModulePage from "./modules/compliance/pages/TdsModulePage";
import FinanceReportingModuleLayout from "./modules/finance-reporting/layout/FinanceReportingModuleLayout";
import AdjustmentsPage from "./modules/finance-reporting/app/pages/AdjustmentsPage";
import AnalyticsDashboardPage from "./modules/finance-reporting/app/pages/AnalyticsDashboardPage";
import AnnexuresPage from "./modules/finance-reporting/app/pages/AnnexuresPage";
import BalanceSheetPage from "./modules/finance-reporting/app/pages/BalanceSheetPage";
import BooksReviewPage from "./modules/finance-reporting/app/pages/BooksReviewPage";
import BooksReviewSectionPage from "./modules/finance-reporting/app/pages/BooksReviewSectionPage";
import CashFlowPage from "./modules/finance-reporting/app/pages/CashFlowPage";
import ChangesInEquityPage from "./modules/finance-reporting/app/pages/ChangesInEquityPage";
import FinanceCostCentresPage from "./modules/finance-reporting/app/pages/CostCentresPage";
import DisclosureChecklistPage from "./modules/finance-reporting/app/pages/DisclosureChecklistPage";
import DocumentsPage from "./modules/finance-reporting/app/pages/DocumentsPage";
import FinancialsLandingPage from "./modules/finance-reporting/app/pages/FinancialsLandingPage";
import GlobalSearchPage from "./modules/finance-reporting/app/pages/GlobalSearchPage";
import MappingEnginePage from "./modules/finance-reporting/app/pages/MappingEnginePage";
import NotesToAccountsPage from "./modules/finance-reporting/app/pages/NotesToAccountsPage";
import ProfitLossPage from "./modules/finance-reporting/app/pages/ProfitLossPage";
import RetailMisMappingPage from "./modules/finance-reporting/app/pages/RetailMisMappingPage";
import RetailMisMastersPage from "./modules/finance-reporting/app/pages/RetailMisMastersPage";
import RetailMisReportsPage from "./modules/finance-reporting/app/pages/RetailMisReportsPage";
import RetailMisStructurePage from "./modules/finance-reporting/app/pages/RetailMisStructurePage";
import MetalcoMisMastersPage from "./modules/finance-reporting/app/pages/MetalcoMisMastersPage";
import MetalcoMisTransactionsPage from "./modules/finance-reporting/app/pages/MetalcoMisTransactionsPage";
import MetalcoMisMappingPage from "./modules/finance-reporting/app/pages/MetalcoMisMappingPage";
import MetalcoMisReportsPage from "./modules/finance-reporting/app/pages/MetalcoMisReportsPage";
import SchedulesPage from "./modules/finance-reporting/app/pages/SchedulesPage";
import SignificantAccountingPoliciesPage from "./modules/finance-reporting/app/pages/SignificantAccountingPoliciesPage";
import TrialBalancePage from "./modules/finance-reporting/app/pages/TrialBalancePage";
import ValidationDashboardPage from "./modules/finance-reporting/app/pages/ValidationDashboardPage";
import CompaniesPage from "./modules/connectors/pages/CompaniesPage";
import ConnectorsCostCentresPage from "./modules/connectors/pages/CostCentresPage";
import DataBookPage from "./modules/connectors/pages/DataBookPage";
import DayBookPage from "./modules/connectors/pages/DayBookPage";
import LedgerTaxMappingPage from "./modules/connectors/pages/LedgerTaxMappingPage";
import LedgersPage from "./modules/connectors/pages/LedgersPage";
import RegistersPage from "./modules/connectors/pages/RegistersPage";
import ReportsPage from "./modules/connectors/pages/ReportsPage";
import StockItemsPage from "./modules/connectors/pages/StockItemsPage";
import StockReconciliationPage from "./modules/connectors/pages/StockReconciliationPage";
import StockValuationExplainPage from "./modules/connectors/pages/StockValuationExplainPage";
import StockValuationAdjustedPage from "./modules/connectors/pages/StockValuationAdjustedPage";
import StockValuationAdjustedGodownPage from "./modules/connectors/pages/StockValuationAdjustedGodownPage";
import StockValuationPage from "./modules/connectors/pages/StockValuationPage";
import SyncPage from "./modules/connectors/pages/SyncPage";
import VoucherWiseStockMovementPage from "./modules/connectors/pages/VoucherWiseStockMovementPage";
import VoucherTypeMappingPage from "./modules/connectors/pages/VoucherTypeMappingPage";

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
        <Route path="masters/cost-centres" element={<ConnectorsCostCentresPage />} />
        <Route path="reports/day-book" element={<DayBookPage />} />
        <Route path="reports/registers" element={<RegistersPage />} />
        <Route path="reports/data" element={<DataBookPage />} />
        <Route path="reports/duties-taxes" element={<ReportsPage />} />
        <Route path="reports/stock-reco" element={<StockReconciliationPage />} />
        <Route path="reports/stock-valuation" element={<StockValuationPage />} />
        <Route path="reports/stock-valuation-adjusted" element={<StockValuationAdjustedPage />} />
        <Route path="reports/stock-valuation-adjusted-godown" element={<StockValuationAdjustedGodownPage />} />
        <Route path="reports/stock-valuation/explain" element={<StockValuationExplainPage />} />
        <Route path="reports/voucher-wise-stock-movement" element={<VoucherWiseStockMovementPage />} />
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
        <Route index element={<Navigate to="gst/dashboard" replace />} />
        <Route path="gst/dashboard" element={<GstDashboardPage />} />
        <Route path="gst/clients" element={<GstClientsPage />} />
        <Route path="gst/gstr1" element={<GstGstr1Page />} />
        <Route path="gst/gstr2b" element={<GstGstr2bPage />} />
        <Route path="gst/ims" element={<GstImsPage />} />
        <Route path="gst/gstr3b" element={<GstGstr3bPage />} />
        <Route path="gst/einvoice" element={<GstEinvoicePage />} />
        <Route path="gst/books-sales" element={<GstBooksSalesPage />} />
        <Route path="gst/books-purchases" element={<GstBooksPurchasesPage />} />
        <Route path="gst/reconciliation" element={<Navigate to="/module/compliance/gst/reconciliation/sales" replace />} />
        <Route path="gst/reconciliation/sales" element={<GstReconciliationSalesPage />} />
        <Route path="gst/reconciliation/einvoice" element={<GstReconciliationEinvoicePage />} />
        <Route path="gst/reconciliation/purchases" element={<GstReconciliationPurchasesPage />} />
        <Route path="gst/reconciliation/gstr3b" element={<GstReconciliationGstr3bPage />} />
        <Route path="gst/reports" element={<GstReportsPage />} />
        <Route path="gst/tagging" element={<Navigate to="/module/compliance/gst/reconciliation/sales" replace />} />
        <Route path="gst/uploads" element={<GstUploadsPage />} />
        <Route path="gst/ledgers" element={<GstLedgersPage />} />
        <Route path="gst/settings" element={<GstSettingsPage />} />
        <Route path="gst/26as" element={<GstTab26asPage />} />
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
        path="/module/finance-reporting"
        element={
          <ProtectedRoute>
            <FinanceReportingModuleLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="general-mis-fin" replace />} />
        <Route path="companies" element={<CompaniesPage />} />

        <Route path="ind-as-fin" element={<Navigate to="/module/finance-reporting/ind-as-fin/balance-sheet" replace />} />
        <Route path="ind-as-fin/balance-sheet" element={<BalanceSheetPage standard="ind_as" />} />
        <Route path="ind-as-fin/profit-loss" element={<ProfitLossPage standard="ind_as" />} />
        <Route path="ind-as-fin/changes-in-equity" element={<ChangesInEquityPage standard="ind_as" />} />
        <Route path="ind-as-fin/cash-flow" element={<CashFlowPage standard="ind_as" />} />
        <Route path="ind-as-fin/significant-policies" element={<SignificantAccountingPoliciesPage standard="ind_as" />} />
        <Route path="ind-as-fin/notes-to-accounts" element={<NotesToAccountsPage standard="ind_as" />} />
        <Route path="ind-as-fin/notes" element={<NotesToAccountsPage standard="ind_as" />} />
        <Route path="ind-as-fin/other-notes" element={<AnnexuresPage standard="ind_as" />} />
        <Route path="ind-as-fin/annexures" element={<AnnexuresPage standard="ind_as" />} />
        <Route path="ind-as-fin/trial-balance" element={<TrialBalancePage />} />
        <Route path="ind-as-fin/cost-centres" element={<FinanceCostCentresPage />} />
        <Route path="ind-as-fin/adjustments" element={<AdjustmentsPage />} />
        <Route path="ind-as-fin/mapping" element={<MappingEnginePage />} />
        <Route path="ind-as-fin/schedules" element={<SchedulesPage />} />
        <Route path="ind-as-fin/disclosures" element={<DisclosureChecklistPage />} />
        <Route path="ind-as-fin/validation" element={<ValidationDashboardPage />} />

        <Route path="as-fin" element={<Navigate to="/module/finance-reporting/as-fin/balance-sheet" replace />} />
        <Route path="as-fin/balance-sheet" element={<BalanceSheetPage standard="schedule_iii" />} />
        <Route path="as-fin/profit-loss" element={<ProfitLossPage standard="schedule_iii" />} />
        <Route path="as-fin/changes-in-equity" element={<ChangesInEquityPage standard="schedule_iii" />} />
        <Route path="as-fin/cash-flow" element={<CashFlowPage standard="schedule_iii" />} />
        <Route path="as-fin/significant-policies" element={<SignificantAccountingPoliciesPage standard="schedule_iii" />} />
        <Route path="as-fin/notes-to-accounts" element={<NotesToAccountsPage standard="schedule_iii" />} />
        <Route path="as-fin/notes" element={<NotesToAccountsPage standard="schedule_iii" />} />
        <Route path="as-fin/other-notes" element={<AnnexuresPage standard="schedule_iii" />} />
        <Route path="as-fin/annexures" element={<AnnexuresPage standard="schedule_iii" />} />
        <Route path="as-fin/trial-balance" element={<TrialBalancePage />} />
        <Route path="as-fin/cost-centres" element={<FinanceCostCentresPage />} />
        <Route path="as-fin/adjustments" element={<AdjustmentsPage />} />
        <Route path="as-fin/mapping" element={<MappingEnginePage />} />
        <Route path="as-fin/schedules" element={<SchedulesPage />} />
        <Route path="as-fin/disclosures" element={<DisclosureChecklistPage />} />
        <Route path="as-fin/validation" element={<ValidationDashboardPage />} />

        <Route path="general-mis-fin" element={<Navigate to="/module/finance-reporting/general-mis-fin/balance-sheet" replace />} />
        <Route path="general-mis-fin/balance-sheet" element={<BalanceSheetPage standard="schedule_iii" />} />
        <Route path="general-mis-fin/profit-loss" element={<ProfitLossPage standard="schedule_iii" />} />
        <Route path="general-mis-fin/changes-in-equity" element={<ChangesInEquityPage standard="schedule_iii" />} />
        <Route path="general-mis-fin/cash-flow" element={<CashFlowPage standard="schedule_iii" />} />
        <Route path="general-mis-fin/significant-policies" element={<SignificantAccountingPoliciesPage standard="schedule_iii" />} />
        <Route path="general-mis-fin/notes-to-accounts" element={<NotesToAccountsPage standard="schedule_iii" />} />
        <Route path="general-mis-fin/notes" element={<NotesToAccountsPage standard="schedule_iii" />} />
        <Route path="general-mis-fin/other-notes" element={<AnnexuresPage standard="schedule_iii" />} />
        <Route path="general-mis-fin/annexures" element={<AnnexuresPage standard="schedule_iii" />} />
        <Route path="general-mis-fin/trial-balance" element={<TrialBalancePage />} />
        <Route path="general-mis-fin/cost-centres" element={<FinanceCostCentresPage />} />
        <Route path="general-mis-fin/adjustments" element={<AdjustmentsPage />} />
        <Route path="general-mis-fin/mapping" element={<MappingEnginePage />} />
        <Route path="general-mis-fin/schedules" element={<SchedulesPage />} />
        <Route path="general-mis-fin/disclosures" element={<DisclosureChecklistPage />} />
        <Route path="general-mis-fin/validation" element={<ValidationDashboardPage />} />

        <Route path="financials" element={<Navigate to="/module/finance-reporting/general-mis-fin/balance-sheet" replace />} />
        <Route path="financials/balance-sheet" element={<Navigate to="/module/finance-reporting/general-mis-fin/balance-sheet" replace />} />
        <Route path="financials/profit-loss" element={<Navigate to="/module/finance-reporting/general-mis-fin/profit-loss" replace />} />
        <Route path="financials/changes-in-equity" element={<Navigate to="/module/finance-reporting/general-mis-fin/changes-in-equity" replace />} />
        <Route path="financials/cash-flow" element={<Navigate to="/module/finance-reporting/general-mis-fin/cash-flow" replace />} />
        <Route path="financials/significant-policies" element={<Navigate to="/module/finance-reporting/general-mis-fin/significant-policies" replace />} />
        <Route path="financials/notes-to-accounts" element={<Navigate to="/module/finance-reporting/general-mis-fin/notes-to-accounts" replace />} />
        <Route path="financials/notes" element={<Navigate to="/module/finance-reporting/general-mis-fin/notes-to-accounts" replace />} />
        <Route path="financials/other-notes" element={<Navigate to="/module/finance-reporting/general-mis-fin/other-notes" replace />} />
        <Route path="financials/annexures" element={<Navigate to="/module/finance-reporting/general-mis-fin/other-notes" replace />} />
        <Route path="financials/trial-balance" element={<Navigate to="/module/finance-reporting/general-mis-fin/trial-balance" replace />} />
        <Route path="financials/cost-centres" element={<Navigate to="/module/finance-reporting/general-mis-fin/cost-centres" replace />} />
        <Route path="financials/adjustments" element={<Navigate to="/module/finance-reporting/general-mis-fin/adjustments" replace />} />
        <Route path="financials/mapping" element={<Navigate to="/module/finance-reporting/general-mis-fin/mapping" replace />} />
        <Route path="financials/schedules" element={<Navigate to="/module/finance-reporting/general-mis-fin/schedules" replace />} />
        <Route path="financials/disclosures" element={<Navigate to="/module/finance-reporting/general-mis-fin/disclosures" replace />} />
        <Route path="financials/validation" element={<Navigate to="/module/finance-reporting/general-mis-fin/validation" replace />} />
        <Route path="financials/landing" element={<FinancialsLandingPage />} />
        <Route path="books-review" element={<BooksReviewPage />} />
        <Route path="books-review/:section" element={<BooksReviewSectionPage />} />
        <Route path="documents" element={<DocumentsPage />} />
        <Route path="analytics" element={<AnalyticsDashboardPage />} />
        <Route path="search" element={<GlobalSearchPage />} />
        <Route path="retail-mis" element={<Navigate to="/module/finance-reporting/retail-mis/masters" replace />} />
        <Route path="retail-mis/masters" element={<RetailMisMastersPage />} />
        <Route path="retail-mis/structure" element={<RetailMisStructurePage />} />
        <Route path="retail-mis/mapping" element={<RetailMisMappingPage />} />
        <Route path="retail-mis/reports" element={<RetailMisReportsPage />} />

        <Route path="metalco-mis" element={<Navigate to="/module/finance-reporting/metalco-mis/masters" replace />} />
        <Route path="metalco-mis/masters" element={<MetalcoMisMastersPage />} />
        <Route path="metalco-mis/transactions" element={<MetalcoMisTransactionsPage />} />
        <Route path="metalco-mis/structure" element={<Navigate to="/module/finance-reporting/metalco-mis/mapping" replace />} />
        <Route path="metalco-mis/mapping" element={<MetalcoMisMappingPage />} />
        <Route path="metalco-mis/reports" element={<MetalcoMisReportsPage />} />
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
