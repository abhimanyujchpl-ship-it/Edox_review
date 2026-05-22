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
import GstPortalReturnsPage from "./modules/gst-portal/pages/GstPortalReturnsPage";
import {
  GstBooksPurchasesPage,
  GstBooksSalesPage,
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
import MasterAdminDashboardPage from "./pages/master-admin/MasterAdminDashboardPage";
import MasterAdminLayout from "./pages/master-admin/MasterAdminLayout";
import MasterAdminLicensesPage from "./pages/master-admin/MasterAdminLicensesPage";
import MasterAdminLoginPage from "./pages/master-admin/MasterAdminLoginPage";
import MasterAdminOrganizationsPage from "./pages/master-admin/MasterAdminOrganizationsPage";
import MasterAdminSettingsPage from "./pages/master-admin/MasterAdminSettingsPage";
import MasterAdminUsersPage from "./pages/master-admin/MasterAdminUsersPage";
import ExternalConnectorsModuleLayout from "./modules/external-connectors/layout/ExternalConnectorsModuleLayout";
import GstPortalPage from "./modules/external-connectors/pages/GstPortalPage";
import TracesPage from "./modules/external-connectors/pages/TracesPage";
import TrackerDashboardPage from "./modules/tracker/TrackerDashboardPage";
import TrackerDepositsPage from "./modules/tracker/TrackerDepositsPage";
import TrackerInsurancePage from "./modules/tracker/TrackerInsurancePage";
import TrackerInvestmentsPage from "./modules/tracker/TrackerInvestmentsPage";
import TrackerLoansPage from "./modules/tracker/TrackerLoansPage";
import TrackerPrepaidExpensesPage from "./modules/tracker/TrackerPrepaidExpensesPage";
import TrackerProvisionsPage from "./modules/tracker/TrackerProvisionsPage";
import TrackerRentPage from "./modules/tracker/TrackerRentPage";
import TrackerShareCapitalPage from "./modules/tracker/TrackerShareCapitalPage";
import TrackerModuleLayout from "./pages/module/TrackerModuleLayout";
import { hasEntityAccess, hasPermission } from "./lib/permissions";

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
              <ExternalConnectorsModuleLayout />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route
          index
          element={
            hasEntityAccess(user, "external_connectors", "traces") ? (
              <Navigate to="traces" replace />
            ) : hasEntityAccess(user, "external_connectors", "gst") ? (
              <Navigate to="gst" replace />
            ) : (
              <AccessDeniedPage />
            )
          }
        />
        <Route path="traces" element={<EntityRoute moduleKey="external_connectors" entityKey="traces"><TracesPage /></EntityRoute>} />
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
            <PermissionRoute permission="compliance.open">
              <ComplianceModuleLayout />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route index element={<ComplianceIndexRedirect />} />
        <Route path="tds/:page" element={<EntityRoute moduleKey="compliance" entityKey="tds"><TdsModulePage /></EntityRoute>} />
        <Route path="26as/:page" element={<EntityRoute moduleKey="compliance" entityKey="26as"><TaxLens26ASBridgePage /></EntityRoute>} />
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
        <Route path="gstr1" element={<GstGstr1Page />} />
        <Route path="gstr2b" element={<GstGstr2bPage />} />
        <Route path="gstr3b" element={<GstPortalReturnsPage />} />
        <Route path="einvoice" element={<GstEinvoicePage />} />
        <Route path="books/sales" element={<GstBooksSalesPage />} />
        <Route path="books/purchases" element={<GstBooksPurchasesPage />} />
        <Route path="reconciliation" element={<GstReconciliationPage />} />
        <Route path="reports" element={<GstReportsPage />} />
        <Route path="tagging" element={<GstTaggingPage />} />
        <Route path="uploads" element={<GstUploadsPage />} />
        <Route path="ledgers" element={<GstLedgersPage />} />
        <Route path="settings" element={<GstSettingsPage />} />
        <Route path="26as" element={<GstTab26asPage />} />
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
            <PermissionRoute permission="books_closure.open">
              <PlaceholderModuleLayout moduleLabel="Books Closure" moduleTo="/module/books-closure" appIcon={closureIcon} />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route index element={<ModuleComingSoonPage moduleLabel="Books Closure" />} />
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
