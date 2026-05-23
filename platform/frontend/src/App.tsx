import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";

import { AuthProvider, useAuth } from "./contexts/AuthContext";
import { MasterAdminAuthProvider, useMasterAdminAuth } from "./contexts/MasterAdminAuthContext";
import { ToastProvider } from "./contexts/ToastContext";
import ForgotPasswordPage from "./pages/ForgotPasswordPage";
import LoginPage from "./pages/LoginPage";
import NotFoundPage from "./pages/NotFoundPage";
import NoLicenseAccessPage from "./pages/NoLicenseAccessPage";
import AccessDeniedPage from "./pages/AccessDeniedPage";
import SignupPage from "./pages/SignupPage";
import AdminModuleLayout from "./pages/module/AdminModuleLayout";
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
import TrackerFixedAssetsDashboardPage from "./modules/tracker/TrackerFixedAssetsDashboardPage";
import TrackerFixedAssetRegisterPage from "./modules/tracker/TrackerFixedAssetRegisterPage";
import TrackerDepreciationSchedulePage from "./modules/tracker/TrackerDepreciationSchedulePage";
import TrackerMonthlyFarPage from "./modules/tracker/TrackerMonthlyFarPage";
import TrackerScheduleIIIPage from "./modules/tracker/TrackerScheduleIIIPage";
import TrackerFixedAssetsMasterPage from "./modules/tracker/TrackerFixedAssetsMasterPage";
import TrackerAssetTrackerStatusPage from "./modules/tracker/TrackerAssetTrackerStatusPage";
import { MODULE_OPTIONS } from "./pages/module/moduleOptions";
import ComplianceModuleLayout from "./modules/compliance/layout/ComplianceModuleLayout";
import AdminFinancialYearsPage from "./modules/admin/pages/AdminFinancialYearsPage";
import AdminLicenseAccessPage from "./modules/admin/pages/AdminLicenseAccessPage";
import ConnectorsModuleLayout from "./modules/connectors/layout/ConnectorsModuleLayout";
import TdsModulePage from "./modules/compliance/pages/TdsModulePage";
import TaxLens26ASBridgePage from "./modules/compliance/pages/TaxLens26ASBridgePage";
import GstPortalModuleLayout from "./modules/gst-portal/layout/GstPortalModuleLayout";
import GstPortalCompaniesBranchesPage from "./modules/gst-portal/pages/GstPortalCompaniesBranchesPage";
import GstPortalFinancialYearsPage from "./modules/gst-portal/pages/GstPortalFinancialYearsPage";
import GstPortalNoticesPage from "./modules/gst-portal/pages/GstPortalNoticesPage";
import GstPortalPaymentsChallanHistoryPage from "./modules/gst-portal/pages/GstPortalPaymentsChallanHistoryPage";
import GstPortalPaymentsPage from "./modules/gst-portal/pages/GstPortalPaymentsPage";
import GstPortalReturnsPage from "./modules/gst-portal/pages/GstPortalReturnsPage";
import GstPortalStylesPage from "./modules/gst-portal/pages/GstPortalStylesPage";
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
  GstReconciliationPage,
  GstReconciliationEinvoicePage,
  GstReconciliationGstr3bPage,
  GstReconciliationPurchasesPage,
  GstReconciliationSalesPage,
  GstReportsPage,
  GstSettingsPage,
  GstTab26asPage,
  GstTaggingPage,
  GstUploadsPage,
} from "./modules/gst-portal/pages/GstPages";
import {
  GstBooksPurchasesPage as PortalGstBooksPurchasesPage,
  GstBooksSalesPage as PortalGstBooksSalesPage,
  GstClientsPage as PortalGstClientsPage,
  GstDashboardPage as PortalGstDashboardPage,
  GstEinvoicePage as PortalGstEinvoicePage,
  GstGstr1Page as PortalGstGstr1Page,
  GstGstr2bPage as PortalGstGstr2bPage,
  GstLedgersPage as PortalGstLedgersPage,
  GstReconciliationPage as PortalGstReconciliationPage,
  GstReportsPage as PortalGstReportsPage,
  GstSettingsPage as PortalGstSettingsPage,
  GstTab26asPage as PortalGstTab26asPage,
  GstTaggingPage as PortalGstTaggingPage,
  GstUploadsPage as PortalGstUploadsPage,
} from "./modules/gst-portal/pages/GstPagesGouthami";
import GstPortalDownloadHistoryPage from "./modules/gst-portal/pages/GstPortalDownloadHistoryPage";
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
import TaxComplianceReportsPage from "./modules/connectors/pages/TaxComplianceReportsPage";
import MetalcoAdjStockValuationPage from "./modules/connectors/pages/MetalcoAdjStockValuationPage";
import StockValuationPage from "./modules/connectors/pages/StockValuationPage";
import SyncPage from "./modules/connectors/pages/SyncPage";
import VoucherWiseStockMovementPage from "./modules/connectors/pages/VoucherWiseStockMovementPage";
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
import MasterAdminDashboardPage from "./pages/master-admin/MasterAdminDashboardPage";
import MasterAdminLayout from "./pages/master-admin/MasterAdminLayout";
import MasterAdminLicensesPage from "./pages/master-admin/MasterAdminLicensesPage";
import MasterAdminLoginPage from "./pages/master-admin/MasterAdminLoginPage";
import MasterAdminOrganizationsPage from "./pages/master-admin/MasterAdminOrganizationsPage";
import MasterAdminSettingsPage from "./pages/master-admin/MasterAdminSettingsPage";
import MasterAdminUsersPage from "./pages/master-admin/MasterAdminUsersPage";
import GstPortalPage from "./modules/external-connectors/pages/GstPortalPage";
import { hasEntityAccess, hasPermission } from "./lib/permissions";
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
import IncomeTaxSessionManagerPage from "./modules/external-connectors/pages/income-tax/IncomeTaxSessionManagerPage";

function ProtectedRoute({ children, allowWithoutLicense = false }: { children: React.ReactNode; allowWithoutLicense?: boolean }) {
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

function PermissionRoute({ children, permission }: { children: React.ReactNode; permission: string }) {
  const { user } = useAuth();
  if (!hasPermission(user, permission)) {
    return <AccessDeniedPage />;
  }
  return <>{children}</>;
}

function EntityRoute({ children, moduleKey, entityKey }: { children: React.ReactNode; moduleKey: string; entityKey: string }) {
  const { user } = useAuth();
  if (!hasEntityAccess(user, moduleKey, entityKey)) {
    return <AccessDeniedPage />;
  }
  return <>{children}</>;
}

function ComplianceIndexRedirect() {
  const { user } = useAuth();
  if (hasEntityAccess(user, "compliance", "tds")) {
    return <Navigate to="tds/landing" replace />;
  }
  if (hasEntityAccess(user, "compliance", "26as")) {
    return <Navigate to="26as/tax-hub" replace />;
  }
  if (hasEntityAccess(user, "compliance", "gst_returns")) {
    return <Navigate to="gst/dashboard" replace />;
  }
  return <AccessDeniedPage />;
}

function FinanceLegacyRedirect() {
  const location = useLocation();
  const next = `/module/finance-reporting${location.pathname}${location.search}${location.hash}`;
  return <Navigate to={next} replace />;
}

function MasterAdminProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useMasterAdminAuth();
  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-slate-500">Loading...</div>;
  }
  if (!user || (user.role || "").toUpperCase() !== "MASTER_ADMIN") {
    return <Navigate to="/master-admin/login" replace />;
  }
  return <>{children}</>;
}

function AppRoutes() {
  const location = useLocation();
  const { user, loading } = useAuth();
  const { user: masterAdminUser, loading: masterAdminLoading } = useMasterAdminAuth();
  const isMasterAdminPath = location.pathname.startsWith("/master-admin");

  if (loading && !isMasterAdminPath) {
    return <div className="min-h-screen flex items-center justify-center text-slate-500">Loading...</div>;
  }

  const connectorsIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "connectors")?.icon || MODULE_OPTIONS[0].icon;
  const closureIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "books-closure")?.icon || connectorsIcon;
  const booksIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "books")?.icon || connectorsIcon;
  const builderToPortalIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "builder-to-portal")?.icon || connectorsIcon;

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
        path="/master-admin/login"
        element={
          masterAdminLoading ? (
            <div className="min-h-screen flex items-center justify-center text-slate-500">Loading...</div>
          ) : masterAdminUser && (masterAdminUser.role || "").toUpperCase() === "MASTER_ADMIN" ? (
            <Navigate to="/master-admin/dashboard" replace />
          ) : (
            <MasterAdminLoginPage />
          )
        }
      />

      <Route
        path="/master-admin"
        element={
          <MasterAdminProtectedRoute>
            <MasterAdminLayout />
          </MasterAdminProtectedRoute>
        }
      >
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="dashboard" element={<MasterAdminDashboardPage />} />
        <Route path="licenses" element={<MasterAdminLicensesPage />} />
        <Route path="users" element={<MasterAdminUsersPage />} />
        <Route path="organizations" element={<MasterAdminOrganizationsPage />} />
        <Route path="settings" element={<MasterAdminSettingsPage />} />
      </Route>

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
            <PermissionRoute permission="admin.open">
              <AdminModuleLayout />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="masters/financial-years" replace />} />
        <Route path="masters/financial-years" element={<AdminFinancialYearsPage />} />
        <Route path="masters/license-access" element={<AdminLicenseAccessPage />} />
      </Route>

      <Route
        path="/module/external-connectors"
        element={
          <ProtectedRoute>
            <PermissionRoute permission="external_connectors.open">
              <TracesModuleProvider>
                <ExternalConnectorsLayout />
              </TracesModuleProvider>
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route
          index
          element={
            hasEntityAccess(user, "external_connectors", "traces") ? (
              <Navigate to="traces/dashboard" replace />
            ) : hasEntityAccess(user, "external_connectors", "income_tax") ? (
              <Navigate to="income-tax/session-manager" replace />
            ) : hasEntityAccess(user, "external_connectors", "gst") ? (
              <Navigate to="gst" replace />
            ) : (
              <AccessDeniedPage />
            )
          }
        />
        <Route path="traces" element={<EntityRoute moduleKey="external_connectors" entityKey="traces"><Navigate to="/module/external-connectors/traces/dashboard" replace /></EntityRoute>} />
        <Route path="traces/dashboard" element={<EntityRoute moduleKey="external_connectors" entityKey="traces"><TracesDashboardPage /></EntityRoute>} />
        <Route path="traces/deductor" element={<EntityRoute moduleKey="external_connectors" entityKey="traces"><TracesDeductorPage /></EntityRoute>}>
          <Route index element={<Navigate to="downloads" replace />} />
          <Route path="downloads" element={<TracesDownloadsPage />} />
          <Route path="compliance" element={<TracesCompliancePage />} />
          <Route path="forms" element={<TracesFormsPage />} />
          <Route path="communications" element={<TracesCommunicationsPage />} />
          <Route path="defaults" element={<TracesDefaultsPage />} />
          <Route path="statements-payments" element={<TracesStatementsPaymentsPage />} />
        </Route>
        <Route path="traces/tax-payers" element={<EntityRoute moduleKey="external_connectors" entityKey="traces"><TracesTaxPayersPage /></EntityRoute>}>
          <Route index element={<Navigate to="downloads-pan" replace />} />
          <Route path="downloads-pan" element={<TracesDownloadsPanPage />} />
          <Route path="view-verify-taxcredit" element={<ViewVerifyTaxCreditPage />} />
          <Route path="view-verify-tax-credit" element={<Navigate to="/module/external-connectors/traces/tax-payers/view-verify-taxcredit" replace />} />
        </Route>
        <Route path="traces/downloads" element={<EntityRoute moduleKey="external_connectors" entityKey="traces"><Navigate to="/module/external-connectors/traces/deductor/downloads" replace /></EntityRoute>} />
        <Route path="traces/downloads-pan" element={<EntityRoute moduleKey="external_connectors" entityKey="traces"><Navigate to="/module/external-connectors/traces/tax-payers/downloads-pan" replace /></EntityRoute>} />
        <Route path="traces/compliance" element={<EntityRoute moduleKey="external_connectors" entityKey="traces"><Navigate to="/module/external-connectors/traces/deductor/compliance" replace /></EntityRoute>} />
        <Route path="traces/forms" element={<EntityRoute moduleKey="external_connectors" entityKey="traces"><Navigate to="/module/external-connectors/traces/deductor/forms" replace /></EntityRoute>} />
        <Route path="traces/communications" element={<EntityRoute moduleKey="external_connectors" entityKey="traces"><Navigate to="/module/external-connectors/traces/deductor/communications" replace /></EntityRoute>} />
        <Route path="traces/defaults" element={<EntityRoute moduleKey="external_connectors" entityKey="traces"><Navigate to="/module/external-connectors/traces/deductor/defaults" replace /></EntityRoute>} />
        <Route path="traces/view-verify-tax-credit" element={<EntityRoute moduleKey="external_connectors" entityKey="traces"><Navigate to="/module/external-connectors/traces/tax-payers/view-verify-taxcredit" replace /></EntityRoute>} />
        <Route path="traces/view-verify-taxcredit" element={<EntityRoute moduleKey="external_connectors" entityKey="traces"><Navigate to="/module/external-connectors/traces/tax-payers/view-verify-taxcredit" replace /></EntityRoute>} />
        <Route path="traces/statements-payments" element={<EntityRoute moduleKey="external_connectors" entityKey="traces"><Navigate to="/module/external-connectors/traces/deductor/statements-payments" replace /></EntityRoute>} />
        <Route path="income-tax" element={<EntityRoute moduleKey="external_connectors" entityKey="income_tax"><Navigate to="/module/external-connectors/income-tax/session-manager" replace /></EntityRoute>} />
        <Route path="income-tax/session-manager" element={<EntityRoute moduleKey="external_connectors" entityKey="income_tax"><IncomeTaxSessionManagerPage /></EntityRoute>} />
        <Route path="income-tax/deductor" element={<EntityRoute moduleKey="external_connectors" entityKey="income_tax"><IncomeTaxPage workflowType="deductor" /></EntityRoute>} />
        <Route path="income-tax/tax-payers" element={<EntityRoute moduleKey="external_connectors" entityKey="income_tax"><IncomeTaxPage workflowType="tax_payer" /></EntityRoute>} />
        <Route path="gst" element={<EntityRoute moduleKey="external_connectors" entityKey="gst"><GstPortalPage /></EntityRoute>} />
        <Route path="client-intranet" element={<Navigate to="/module/external-connectors" replace />} />
      </Route>

      <Route path="/external-connectors" element={<Navigate to="/module/external-connectors" replace />} />
      <Route path="/external-connectors/traces" element={<Navigate to="/module/external-connectors/traces" replace />} />

      <Route
        path="/module/connectors"
        element={
          <ProtectedRoute>
            <PermissionRoute permission="connectors.open">
              <ConnectorsModuleLayout />
            </PermissionRoute>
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
        <Route path="reports/gst" element={<TaxComplianceReportsPage mode="gst" />} />
        <Route path="reports/tds" element={<TaxComplianceReportsPage mode="tds" />} />
        <Route path="reports/stock-reco" element={<StockReconciliationPage />} />
        <Route path="reports/stock-valuation" element={<StockValuationPage />} />
        <Route path="reports/stock-valuation-adjusted" element={<StockValuationAdjustedPage />} />
        <Route path="reports/metalco-adj-stock-valuation" element={<MetalcoAdjStockValuationPage />} />
        <Route path="reports/stock-valuation-adjusted-godown" element={<StockValuationAdjustedGodownPage />} />
        <Route path="reports/stock-valuation/explain" element={<StockValuationExplainPage />} />
        <Route path="reports/voucher-wise-stock-movement" element={<VoucherWiseStockMovementPage />} />
      </Route>

      <Route
        path="/module/compliance"
        element={
          <ProtectedRoute>
            <PermissionRoute permission="compliance.open">
              <ComplianceModuleLayout />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route index element={<ComplianceIndexRedirect />} />
        <Route path="tds" element={<EntityRoute moduleKey="compliance" entityKey="tds"><Navigate to="landing" replace /></EntityRoute>} />
        <Route path="tds/workbench" element={<EntityRoute moduleKey="compliance" entityKey="tds"><Navigate to="/module/compliance/tds/landing" replace /></EntityRoute>} />
        <Route path="tds/*" element={<EntityRoute moduleKey="compliance" entityKey="tds"><TdsModulePage /></EntityRoute>} />
        <Route path="master" element={<Navigate to="vendor" replace />} />
        <Route path="master/vendor" element={<VendorMasterPage />} />
        <Route path="master/customer" element={<CustomerMasterPage />} />
        <Route path="master/*" element={<Navigate to="/module/compliance/master/vendor" replace />} />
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
        <Route path="26as" element={<EntityRoute moduleKey="compliance" entityKey="26as"><Navigate to="tax-hub" replace /></EntityRoute>} />
        <Route path="26as/*" element={<EntityRoute moduleKey="compliance" entityKey="26as"><TaxLens26ASBridgePage /></EntityRoute>} />
      </Route>

      <Route
        path="/module/gst-portal"
        element={
          <ProtectedRoute>
            <PermissionRoute permission="gst_portal.open">
              <GstPortalModuleLayout />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="workspace/companies-branches" replace />} />
        <Route path="workspace/companies-branches" element={<GstPortalCompaniesBranchesPage />} />
        <Route path="workspace/financial-years" element={<GstPortalFinancialYearsPage />} />
        <Route path="workspace/gst" element={<PortalGstDashboardPage />} />
        <Route path="dashboard" element={<PortalGstDashboardPage />} />
        <Route path="clients" element={<PortalGstClientsPage />} />
        <Route path="gstr1" element={<PortalGstGstr1Page />} />
        <Route path="gstr2b" element={<PortalGstGstr2bPage />} />
        <Route path="gstr3b" element={<GstPortalReturnsPage />} />
        <Route path="einvoice" element={<PortalGstEinvoicePage />} />
        <Route path="books-sales" element={<PortalGstBooksSalesPage />} />
        <Route path="books-purchases" element={<PortalGstBooksPurchasesPage />} />
        <Route path="reconciliation" element={<PortalGstReconciliationPage />} />
        <Route path="reports" element={<PortalGstReportsPage />} />
        <Route path="notices" element={<GstPortalNoticesPage />} />
        <Route path="challan-payments" element={<GstPortalPaymentsChallanHistoryPage />} />
        <Route path="payments" element={<GstPortalPaymentsPage />} />
        <Route path="styles/*" element={<GstPortalStylesPage />} />
        <Route path="download-history" element={<GstPortalDownloadHistoryPage />} />
        <Route path="ledger-excel-reports" element={<PortalGstLedgersPage />} />
        <Route path="tagging" element={<PortalGstTaggingPage />} />
        <Route path="uploads" element={<PortalGstUploadsPage />} />
        <Route path="ledgers" element={<PortalGstLedgersPage />} />
        <Route path="settings" element={<PortalGstSettingsPage />} />
        <Route path="26as" element={<PortalGstTab26asPage />} />
      </Route>

      <Route
        path="/module/tracker"
        element={
          <ProtectedRoute>
            <PermissionRoute permission="tracker.open">
              <TrackerModuleLayout />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="masters/dashboard" replace />} />
        <Route path="masters" element={<Navigate to="/module/tracker/masters/dashboard" replace />} />
        <Route path="masters/dashboard" element={<TrackerDashboardPage />} />
        <Route path="masters/dashboard/overview" element={<TrackerDashboardPage />} />
        <Route path="masters/rent/*" element={<TrackerRentPage />} />
        <Route path="masters/insurance/*" element={<TrackerInsurancePage />} />
        <Route path="masters/prepaid-expenses/*" element={<TrackerPrepaidExpensesPage />} />
        <Route path="masters/loans/*" element={<TrackerLoansPage />} />
        <Route path="masters/investments/*" element={<TrackerInvestmentsPage />} />
        <Route path="masters/deposits/*" element={<TrackerDepositsPage />} />
        <Route path="masters/share-capital/*" element={<TrackerShareCapitalPage />} />
        <Route path="masters/provisions/*" element={<TrackerProvisionsPage />} />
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
        path="/module/finance-reporting"
        element={
          <ProtectedRoute>
            <PermissionRoute permission="finance_reporting.open">
              <FinanceReportingModuleLayout />
            </PermissionRoute>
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
            <PermissionRoute permission="books_closure.open">
              <PlaceholderModuleLayout moduleLabel="Books Closure" moduleTo="/module/books-closure" appIcon={closureIcon} />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route index element={<ModuleComingSoonPage moduleLabel="Books Closure" />} />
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
            <PermissionRoute permission="books.open">
              <PlaceholderModuleLayout moduleLabel="Books" moduleTo="/module/books" appIcon={booksIcon} />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route index element={<ModuleComingSoonPage moduleLabel="Books" />} />
      </Route>

      <Route
        path="/module/builder-to-portal"
        element={
          <ProtectedRoute>
            <PermissionRoute permission="builder_to_portal.open">
              <PlaceholderModuleLayout moduleLabel="Builder to Portal" moduleTo="/module/builder-to-portal" appIcon={builderToPortalIcon} />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route index element={<ModuleComingSoonPage moduleLabel="Builder to Portal" />} />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <MasterAdminAuthProvider>
          <ToastProvider>
            <AppRoutes />
          </ToastProvider>
        </MasterAdminAuthProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
