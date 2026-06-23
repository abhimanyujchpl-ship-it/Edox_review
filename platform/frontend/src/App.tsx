import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";

import { AuthProvider, useAuth } from "./contexts/AuthContext";
import { MasterAdminAuthProvider, useMasterAdminAuth } from "./contexts/MasterAdminAuthContext";
import { NotificationsProvider } from "./contexts/NotificationsContext";
import { ToastProvider } from "./contexts/ToastContext";
import ForgotPasswordPage from "./pages/ForgotPasswordPage";
import LoginPage from "./pages/LoginPage";
import NotFoundPage from "./pages/NotFoundPage";
import NoLicenseAccessPage from "./pages/NoLicenseAccessPage";
import AccessDeniedPage from "./pages/AccessDeniedPage";
import SignupPage from "./pages/SignupPage";
import { MODULE_OPTIONS } from "./pages/module/moduleOptions";
import { hasEntityAccess, hasPermission } from "./lib/permissions";
import { TracesModuleProvider } from "./modules/external-connectors/components/traces/TracesModuleContext";
import TeamAccessDenied from "./modules/team/components/TeamAccessDenied";

function lazyNamed<TModule, TKey extends keyof TModule>(loader: () => Promise<TModule>, exportName: TKey) {
  return lazy(async () => ({ default: (await loader())[exportName] as ComponentType<any> }));
}

const AdminModuleLayout = lazy(() => import("./pages/module/AdminModuleLayout"));
const ModuleHomePage = lazy(() => import("./pages/module/ModuleHomePage"));
const NotificationsPage = lazy(() => import("./pages/NotificationsPage"));
const TrackerModuleLayout = lazy(() => import("./pages/module/TrackerModuleLayout"));
const PayRollModule = lazy(() => import("./modules/PayRoll/PayRollModule"));
const TrackerRentPage = lazy(() => import("./modules/tracker/TrackerRentPage"));
const TrackerDashboardPage = lazy(() => import("./modules/tracker/TrackerDashboardPage"));
const TrackerInsurancePage = lazy(() => import("./modules/tracker/TrackerInsurancePage"));
const TrackerPrepaidExpensesPage = lazy(() => import("./modules/tracker/TrackerPrepaidExpensesPage"));
const TrackerLoansPage = lazy(() => import("./modules/tracker/TrackerLoansPage"));
const TrackerInvestmentsPage = lazy(() => import("./modules/tracker/TrackerInvestmentsPage"));
const TrackerDepositsPage = lazy(() => import("./modules/tracker/TrackerDepositsPage"));
const TrackerShareCapitalPage = lazy(() => import("./modules/tracker/TrackerShareCapitalPage"));
const TrackerProvisionsPage = lazy(() => import("./modules/tracker/TrackerProvisionsPage"));
const TrackerFixedAssetsDashboardPage = lazy(() => import("./modules/tracker/TrackerFixedAssetsDashboardPage"));
const TrackerAssetDataEntryPage = lazy(() => import("./modules/tracker/TrackerAssetDataEntryPage"));
const TrackerFixedAssetRegisterPage = lazy(() => import("./modules/tracker/TrackerFixedAssetRegisterPage"));
const TrackerDepreciationSchedulePage = lazy(() => import("./modules/tracker/TrackerDepreciationSchedulePage"));
const TrackerMonthlyFarPage = lazy(() => import("./modules/tracker/TrackerMonthlyFarPage"));
const TrackerScheduleIIIPage = lazy(() => import("./modules/tracker/TrackerScheduleIIIPage"));
const TrackerFixedAssetsMasterPage = lazy(() => import("./modules/tracker/TrackerFixedAssetsMasterPage"));
const TrackerAssetTrackerStatusPage = lazy(() => import("./modules/tracker/TrackerAssetTrackerStatusPage"));
const ComplianceModuleLayout = lazy(() => import("./modules/compliance/layout/ComplianceModuleLayout"));
const KycModuleLayout = lazy(() => import("./modules/kyc/layout/KycModuleLayout"));
const AdminFinancialYearsPage = lazy(() => import("./modules/admin/pages/AdminFinancialYearsPage"));
const AdminLicenseAccessPage = lazy(() => import("./modules/admin/pages/AdminLicenseAccessPage"));
const ConnectorsModuleLayout = lazy(() => import("./modules/connectors/layout/ConnectorsModuleLayout"));
const TdsModulePage = lazy(() => import("./modules/compliance/pages/TdsModulePage"));
const TaxLens26ASBridgePage = lazy(() => import("./modules/compliance/pages/TaxLens26ASBridgePage"));
const GstApiSetupPage = lazy(() => import("./modules/compliance/pages/GstApiSetupPage"));
const GstPortalModuleLayout = lazy(() => import("./modules/gst-portal/layout/GstPortalModuleLayout"));
const GstPortalCompaniesBranchesPage = lazy(() => import("./modules/gst-portal/pages/GstPortalCompaniesBranchesPage"));
const GstPortalFinancialYearsPage = lazy(() => import("./modules/gst-portal/pages/GstPortalFinancialYearsPage"));
const GstPortalNoticesPage = lazy(() => import("./modules/gst-portal/pages/GstPortalNoticesPage"));
const GstPortalPaymentsChallanHistoryPage = lazy(() => import("./modules/gst-portal/pages/GstPortalPaymentsChallanHistoryPage"));
const GstPortalPaymentsPage = lazy(() => import("./modules/gst-portal/pages/GstPortalPaymentsPage"));
const GstPortalReturnsPage = lazy(() => import("./modules/gst-portal/pages/GstPortalReturnsPage"));
const GstPortalStylesPage = lazy(() => import("./modules/gst-portal/pages/GstPortalStylesPage"));
const GstPortalDownloadHistoryPage = lazy(() => import("./modules/gst-portal/pages/GstPortalDownloadHistoryPage"));
const GstBooksPurchasesPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstBooksPurchasesPage");
const GstBooksSalesPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstBooksSalesPage");
const GstFileGstr1Page = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstFileGstr1Page");
const GstClientsPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstClientsPage");
const GstDashboardPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstDashboardPage");
const GstEinvoicePage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstEinvoicePage");
const GstGstr1Page = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstGstr1Page");
const GstGstr2bPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstGstr2bPage");
const GstGstr3bPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstGstr3bPage");
const GstImsPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstImsPage");
const GstLedgersPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstLedgersPage");
const GstReconciliationEinvoicePage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstReconciliationEinvoicePage");
const GstReconciliationGstr3bPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstReconciliationGstr3bPage");
const GstReconciliationPurchasesPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstReconciliationPurchasesPage");
const GstReconciliationSalesPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstReconciliationSalesPage");
const GstReportsPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstReportsPage");
const GstSettingsPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstSettingsPage");
const GstTab26asPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstTab26asPage");
const GstUploadsPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPages"), "GstUploadsPage");
const PortalGstBooksPurchasesPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPagesGouthami"), "GstBooksPurchasesPage");
const PortalGstBooksSalesPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPagesGouthami"), "GstBooksSalesPage");
const PortalGstClientsPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPagesGouthami"), "GstClientsPage");
const PortalGstDashboardPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPagesGouthami"), "GstDashboardPage");
const PortalGstEinvoicePage = lazyNamed(() => import("./modules/gst-portal/pages/GstPagesGouthami"), "GstEinvoicePage");
const PortalGstGstr1Page = lazyNamed(() => import("./modules/gst-portal/pages/GstPagesGouthami"), "GstGstr1Page");
const PortalGstGstr2bPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPagesGouthami"), "GstGstr2bPage");
const PortalGstLedgersPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPagesGouthami"), "GstLedgersPage");
const PortalGstReconciliationPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPagesGouthami"), "GstReconciliationPage");
const PortalGstReportsPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPagesGouthami"), "GstReportsPage");
const PortalGstSettingsPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPagesGouthami"), "GstSettingsPage");
const PortalGstTab26asPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPagesGouthami"), "GstTab26asPage");
const PortalGstTaggingPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPagesGouthami"), "GstTaggingPage");
const PortalGstUploadsPage = lazyNamed(() => import("./modules/gst-portal/pages/GstPagesGouthami"), "GstUploadsPage");
const VendorMasterPage = lazyNamed(() => import("./modules/compliance/pages/MasterPages"), "VendorMasterPage");
const CustomerMasterPage = lazyNamed(() => import("./modules/compliance/pages/CustomerMasterPage"), "CustomerMasterPage");
const KycOverviewPage = lazyNamed(() => import("./modules/kyc/pages/KycPages"), "KycOverviewPage");
const KycRegistrationsPage = lazyNamed(() => import("./modules/kyc/pages/KycPages"), "KycRegistrationsPage");
const KycVendorsPage = lazyNamed(() => import("./modules/kyc/pages/KycPages"), "KycVendorsPage");
const KycCustomersPage = lazyNamed(() => import("./modules/kyc/pages/KycPages"), "KycCustomersPage");
const KycContactsPage = lazyNamed(() => import("./modules/kyc/pages/KycPages"), "KycContactsPage");
const KycTeamPage = lazyNamed(() => import("./modules/kyc/pages/KycPages"), "KycTeamPage");
const FinanceReportingModuleLayout = lazy(() => import("./modules/finance-reporting/layout/FinanceReportingModuleLayout"));
const BooksModuleLayout = lazy(() => import("./modules/books/layout/BooksModuleLayout"));
const BooksClosureModuleLayout = lazy(() => import("./modules/books-closure/layout/BooksClosureModuleLayout"));
const BooksClosurePage = lazy(() => import("./modules/books-closure/pages/BooksClosurePage"));
const BooksOverviewPage = lazyNamed(() => import("./modules/books/pages/BooksPages"), "BooksOverviewPage");
const BooksMastersPage = lazyNamed(() => import("./modules/books/pages/BooksPages"), "BooksMastersPage");
const BooksSalesOrderPage = lazyNamed(() => import("./modules/books/pages/BooksPages"), "BooksSalesOrderPage");
const BooksSalesPage = lazyNamed(() => import("./modules/books/pages/BooksPages"), "BooksSalesPage");
const BooksPurchaseOrderPage = lazyNamed(() => import("./modules/books/pages/BooksPages"), "BooksPurchaseOrderPage");
const BooksPurchasePage = lazyNamed(() => import("./modules/books/pages/BooksPages"), "BooksPurchasePage");
const BooksExpensesPage = lazyNamed(() => import("./modules/books/pages/BooksPages"), "BooksExpensesPage");
const BooksPaymentsPage = lazyNamed(() => import("./modules/books/pages/BooksPages"), "BooksPaymentsPage");
const BooksReceiptsPage = lazyNamed(() => import("./modules/books/pages/BooksPages"), "BooksReceiptsPage");
const BooksJournalsPage = lazyNamed(() => import("./modules/books/pages/BooksPages"), "BooksJournalsPage");
const BooksBalanceSheetPage = lazyNamed(() => import("./modules/books/pages/BooksPages"), "BooksBalanceSheetPage");
const DebtorsFollowupModuleLayout = lazy(() => import("./modules/debtors-followup/layout/DebtorsFollowupModuleLayout"));
const DebtorsDashboardPage = lazy(() => import("./modules/debtors-followup/pages/DebtorsDashboardPage"));
const DebtorsCustomersPage = lazy(() => import("./modules/debtors-followup/pages/DebtorsCustomersPage"));
const DebtorsSalesRepsPage = lazy(() => import("./modules/debtors-followup/pages/DebtorsSalesRepsPage"));
const DebtorsUploadPage = lazy(() => import("./modules/debtors-followup/pages/DebtorsUploadPage"));
const DebtorsFollowupQueuePage = lazy(() => import("./modules/debtors-followup/pages/DebtorsFollowupQueuePage"));
const DebtorsFollowupExecutionPage = lazy(() => import("./modules/debtors-followup/pages/DebtorsFollowupExecutionPage"));
const DebtorsAgingReportPage = lazy(() => import("./modules/debtors-followup/pages/DebtorsAgingReportPage"));
const DebtorsCalendarPage = lazy(() => import("./modules/debtors-followup/pages/DebtorsCalendarPage"));
const DebtorsExclusionRulesPage = lazy(() => import("./modules/debtors-followup/pages/DebtorsExclusionRulesPage"));
const DebtorsManualFollowupsPage = lazy(() => import("./modules/debtors-followup/pages/DebtorsManualFollowupsPage"));
const DebtorsSettingsPage = lazy(() => import("./modules/debtors-followup/pages/DebtorsSettingsPage"));
const TeamModuleLayout = lazy(() => import("./modules/team/layout/TeamModuleLayout"));
const TeamDashboardPage = lazyNamed(() => import("./modules/team/pages/TeamPages"), "TeamDashboardPage");
const TeamProjectsPage = lazy(() => import("./modules/team/pages/TeamProjectsPage"));
const TeamTasksPage = lazy(() => import("./modules/team/pages/TeamTasksPage"));
const TeamAttachmentsPage = lazy(() => import("./modules/team/pages/TeamAttachmentsPage"));
const TeamCalendarPage = lazy(() => import("./modules/team/pages/TeamCalendarPage"));
const TeamApprovalsPage = lazy(() => import("./modules/team/pages/TeamApprovalsPage"));
const TeamClientsPage = lazyNamed(() => import("./modules/team/pages/TeamPages"), "TeamClientsPage");
const TeamChecklistPage = lazy(() => import("./modules/team/pages/TeamChecklistPage"));
const TeamRecurringPage = lazy(() => import("./modules/team/pages/TeamRecurringPage"));
const TeamChatPage = lazy(() => import("./modules/team/pages/TeamChatPage"));
const TeamActivityPage = lazy(() => import("./modules/team/pages/TeamActivityPage"));
const TeamNotificationsPage = lazy(() => import("./modules/team/pages/TeamNotificationsPage"));
const TeamAdminAnalyticsPage = lazy(() => import("./modules/team/pages/TeamAdminAnalyticsPage"));
const TeamSettingsPage = lazyNamed(() => import("./modules/team/pages/TeamPages"), "TeamSettingsPage");
const TeamSavedViewsPage = lazy(() => import("./modules/team/pages/TeamSavedViewsPage"));
const TeamShareLinksPage = lazy(() => import("./modules/team/pages/TeamShareLinksPage"));
const TeamGlobalSearchPage = lazy(() => import("./modules/team/pages/TeamGlobalSearchPage"));
const TeamPublicSharePage = lazy(() => import("./modules/team/pages/TeamPublicSharePage"));
const AdjustmentsPage = lazy(() => import("./modules/finance-reporting/app/pages/AdjustmentsPage"));
const AnalyticsDashboardPage = lazy(() => import("./modules/finance-reporting/app/pages/AnalyticsDashboardPage"));
const AnnexuresPage = lazy(() => import("./modules/finance-reporting/app/pages/AnnexuresPage"));
const BalanceSheetPage = lazy(() => import("./modules/finance-reporting/app/pages/BalanceSheetPage"));
const BooksReviewPage = lazy(() => import("./modules/finance-reporting/app/pages/BooksReviewPage"));
const BooksReviewSectionPage = lazy(() => import("./modules/finance-reporting/app/pages/BooksReviewSectionPage"));
const CashFlowPage = lazy(() => import("./modules/finance-reporting/app/pages/CashFlowPage"));
const ChangesInEquityPage = lazy(() => import("./modules/finance-reporting/app/pages/ChangesInEquityPage"));
const FinanceCostCentresPage = lazy(() => import("./modules/finance-reporting/app/pages/CostCentresPage"));
const DisclosureChecklistPage = lazy(() => import("./modules/finance-reporting/app/pages/DisclosureChecklistPage"));
const DocumentsPage = lazy(() => import("./modules/finance-reporting/app/pages/DocumentsPage"));
const FinancialsLandingPage = lazy(() => import("./modules/finance-reporting/app/pages/FinancialsLandingPage"));
const GlobalSearchPage = lazy(() => import("./modules/finance-reporting/app/pages/GlobalSearchPage"));
const MappingEnginePage = lazy(() => import("./modules/finance-reporting/app/pages/MappingEnginePage"));
const NotesToAccountsPage = lazy(() => import("./modules/finance-reporting/app/pages/NotesToAccountsPage"));
const ProfitLossPage = lazy(() => import("./modules/finance-reporting/app/pages/ProfitLossPage"));
const RetailMisMappingPage = lazy(() => import("./modules/finance-reporting/app/pages/RetailMisMappingPage"));
const RetailMisMastersPage = lazy(() => import("./modules/finance-reporting/app/pages/RetailMisMastersPage"));
const RetailMisReportsPage = lazy(() => import("./modules/finance-reporting/app/pages/RetailMisReportsPage"));
const RetailMisStructurePage = lazy(() => import("./modules/finance-reporting/app/pages/RetailMisStructurePage"));
const MetalcoMisMastersPage = lazy(() => import("./modules/finance-reporting/app/pages/MetalcoMisMastersPage"));
const MetalcoMisTransactionsPage = lazy(() => import("./modules/finance-reporting/app/pages/MetalcoMisTransactionsPage"));
const MetalcoMisMappingPage = lazy(() => import("./modules/finance-reporting/app/pages/MetalcoMisMappingPage"));
const MetalcoMisReportsPage = lazy(() => import("./modules/finance-reporting/app/pages/MetalcoMisReportsPage"));
const SchedulesPage = lazy(() => import("./modules/finance-reporting/app/pages/SchedulesPage"));
const SignificantAccountingPoliciesPage = lazy(() => import("./modules/finance-reporting/app/pages/SignificantAccountingPoliciesPage"));
const TrialBalancePage = lazy(() => import("./modules/finance-reporting/app/pages/TrialBalancePage"));
const ValidationDashboardPage = lazy(() => import("./modules/finance-reporting/app/pages/ValidationDashboardPage"));
const CompaniesPage = lazy(() => import("./modules/connectors/pages/CompaniesPage"));
const ConnectorsCostCentresPage = lazy(() => import("./modules/connectors/pages/CostCentresPage"));
const DataBookPage = lazy(() => import("./modules/connectors/pages/DataBookPage"));
const DayBookPage = lazy(() => import("./modules/connectors/pages/DayBookPage"));
const LedgerTaxMappingPage = lazy(() => import("./modules/connectors/pages/LedgerTaxMappingPage"));
const LedgersPage = lazy(() => import("./modules/connectors/pages/LedgersPage"));
const RegistersPage = lazy(() => import("./modules/connectors/pages/RegistersPage"));
const ReportsPage = lazy(() => import("./modules/connectors/pages/ReportsPage"));
const StockItemsPage = lazy(() => import("./modules/connectors/pages/StockItemsPage"));
const StockReconciliationPage = lazy(() => import("./modules/connectors/pages/StockReconciliationPage"));
const StockValuationExplainPage = lazy(() => import("./modules/connectors/pages/StockValuationExplainPage"));
const StockValuationAdjustedPage = lazy(() => import("./modules/connectors/pages/StockValuationAdjustedPage"));
const StockValuationAdjustedGodownPage = lazy(() => import("./modules/connectors/pages/StockValuationAdjustedGodownPage"));
const TaxComplianceReportsPage = lazy(() => import("./modules/connectors/pages/TaxComplianceReportsPage"));
const MetalcoAdjStockValuationPage = lazy(() => import("./modules/connectors/pages/MetalcoAdjStockValuationPage"));
const StockValuationPage = lazy(() => import("./modules/connectors/pages/StockValuationPage"));
const SyncPage = lazy(() => import("./modules/connectors/pages/SyncPage"));
const VoucherWiseStockMovementPage = lazy(() => import("./modules/connectors/pages/VoucherWiseStockMovementPage"));
const VoucherTypeMappingPage = lazy(() => import("./modules/connectors/pages/VoucherTypeMappingPage"));
const MasterAdminDashboardPage = lazy(() => import("./pages/master-admin/MasterAdminDashboardPage"));
const MasterAdminLayout = lazy(() => import("./pages/master-admin/MasterAdminLayout"));
const MasterAdminLicensesPage = lazy(() => import("./pages/master-admin/MasterAdminLicensesPage"));
const MasterAdminLoginPage = lazy(() => import("./pages/master-admin/MasterAdminLoginPage"));
const MasterAdminOrganizationsPage = lazy(() => import("./pages/master-admin/MasterAdminOrganizationsPage"));
const MasterAdminSettingsPage = lazy(() => import("./pages/master-admin/MasterAdminSettingsPage"));
const MasterAdminUsersPage = lazy(() => import("./pages/master-admin/MasterAdminUsersPage"));
const GstPortalPage = lazy(() => import("./modules/external-connectors/pages/GstPortalPage"));
const ExternalConnectorsLayout = lazy(() => import("./modules/external-connectors/components/layout/ExternalConnectorsLayout"));
const TracesDashboardPage = lazy(() => import("./modules/external-connectors/pages/traces/DashboardPage"));
const TracesDeductorPage = lazy(() => import("./modules/external-connectors/pages/traces/DeductorPage"));
const TracesDownloadsPage = lazy(() => import("./modules/external-connectors/pages/traces/DownloadsPage"));
const TracesDownloadsPanPage = lazy(() => import("./modules/external-connectors/pages/traces/DownloadsPanPage"));
const TracesCompliancePage = lazy(() => import("./modules/external-connectors/pages/traces/CompliancePage"));
const TracesFormsPage = lazy(() => import("./modules/external-connectors/pages/traces/FormsPage"));
const TracesCommunicationsPage = lazy(() => import("./modules/external-connectors/pages/traces/CommunicationsPage"));
const TracesDefaultsPage = lazy(() => import("./modules/external-connectors/pages/traces/DefaultsPage"));
const TracesStatementsPaymentsPage = lazy(() => import("./modules/external-connectors/pages/traces/StatementsPaymentsPage"));
const TracesTaxPayersPage = lazy(() => import("./modules/external-connectors/pages/traces/TaxPayersPage"));
const ViewVerifyTaxCreditPage = lazy(() => import("./modules/external-connectors/pages/traces/ViewVerifyTaxCreditPage"));
const IncomeTaxPage = lazy(() => import("./modules/external-connectors/pages/income-tax/IncomeTaxPage"));
const IncomeTaxSessionManagerPage = lazy(() => import("./modules/external-connectors/pages/income-tax/IncomeTaxSessionManagerPage"));

function RouteLoading() {
  return <div className="min-h-screen flex items-center justify-center text-slate-500">Loading...</div>;
}

function ProtectedRoute({ children, allowWithoutLicense = false }: { children: ReactNode; allowWithoutLicense?: boolean }) {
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

function PermissionRoute({ children, permission }: { children: ReactNode; permission: string }) {
  const { user } = useAuth();
  if (!hasPermission(user, permission)) {
    return <AccessDeniedPage />;
  }
  return <>{children}</>;
}

function EntityRoute({ children, moduleKey, entityKey }: { children: ReactNode; moduleKey: string; entityKey: string }) {
  const { user } = useAuth();
  if (!hasEntityAccess(user, moduleKey, entityKey)) {
    return <AccessDeniedPage />;
  }
  return <>{children}</>;
}

function TeamEntityRoute({ children, entityKey }: { children: ReactNode; entityKey: string }) {
  const { user } = useAuth();
  if (!hasEntityAccess(user, "team", entityKey)) {
    return <TeamAccessDenied />;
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
  if (hasEntityAccess(user, "compliance", "gst")) {
    return <Navigate to="gst/dashboard" replace />;
  }
  return <AccessDeniedPage />;
}

function DebtorsIndexRedirect() {
  const { user } = useAuth();
  if (hasEntityAccess(user, "debtors_followup", "dashboard")) {
    return <Navigate to="dashboard" replace />;
  }
  if (hasEntityAccess(user, "debtors_followup", "followup_queue")) {
    return <Navigate to="followup-queue" replace />;
  }
  if (hasEntityAccess(user, "debtors_followup", "followup_execution") || hasEntityAccess(user, "debtors_followup", "execution")) {
    return <Navigate to="execution" replace />;
  }
  if (hasEntityAccess(user, "debtors_followup", "debtors_master")) {
    return <Navigate to="debtors" replace />;
  }
  if (hasEntityAccess(user, "debtors_followup", "sales_rep_mapping")) {
    return <Navigate to="sales-reps" replace />;
  }
  if (hasEntityAccess(user, "debtors_followup", "data_upload")) {
    return <Navigate to="upload" replace />;
  }
  if (hasEntityAccess(user, "debtors_followup", "aging_report")) {
    return <Navigate to="aging-report" replace />;
  }
  if (hasEntityAccess(user, "debtors_followup", "calendar_view")) {
    return <Navigate to="calendar" replace />;
  }
  if (hasEntityAccess(user, "debtors_followup", "exclusion_rules")) {
    return <Navigate to="exclusions" replace />;
  }
  if (hasEntityAccess(user, "debtors_followup", "manual_followups")) {
    return <Navigate to="manual-followups" replace />;
  }
  if (hasEntityAccess(user, "debtors_followup", "settings")) {
    return <Navigate to="settings" replace />;
  }
  return <AccessDeniedPage />;
}

function TeamIndexRedirect() {
  const { user } = useAuth();
  const candidates: Array<[string, string]> = [
    ["dashboard", "dashboard"],
    ["saved_views", "dashboard/saved-views"],
    ["global_search", "dashboard/search"],
    ["projects", "projects"],
    ["share_links", "share-links"],
    ["tasks", "tasks"],
    ["attachments", "tasks/attachments"],
    ["task_calendar", "calendar"],
    ["approvals", "approvals"],
    ["clients", "clients"],
    ["client_checklist", "checklist"],
    ["recurring_tasks", "recurring"],
    ["chat", "chat"],
    ["activity_log", "activity"],
    ["notifications", "notifications"],
    ["admin_analytics", "admin"],
    ["team_settings", "settings"],
  ];

  for (const [entityKey, path] of candidates) {
    if (hasEntityAccess(user, "team", entityKey)) {
      return <Navigate to={path} replace />;
    }
  }
  return <TeamAccessDenied />;
}

function TeamLegacyRedirect() {
  const location = useLocation();
  const nextPath = location.pathname.replace(/^\/module\/team\b/, "/team") || "/team";
  return <Navigate to={`${nextPath}${location.search}${location.hash}`} replace />;
}

function FinanceLegacyRedirect() {
  const location = useLocation();
  const next = `/module/finance-reporting${location.pathname}${location.search}${location.hash}`;
  return <Navigate to={next} replace />;
}

function BooksLegacyRedirect() {
  const location = useLocation();
  const suffix = location.pathname.replace(/^\/books\/?/, "");
  const nextPath = suffix ? `/module/books/${suffix}` : "/module/books";
  return <Navigate to={`${nextPath}${location.search}${location.hash}`} replace />;
}

function MasterAdminProtectedRoute({ children }: { children: ReactNode }) {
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
        path="/notifications"
        element={
          <ProtectedRoute>
            <NotificationsPage />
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
        <Route path="masters" element={<Navigate to="/module/connectors/masters/voucher-map" replace />} />
        <Route path="masters/voucher-map" element={<VoucherTypeMappingPage />} />
        <Route path="masters/ledger-tax-map" element={<LedgerTaxMappingPage />} />
        <Route path="masters/stock-items" element={<StockItemsPage />} />
        <Route path="masters/ledgers" element={<LedgersPage />} />
        <Route path="masters/cost-centres" element={<ConnectorsCostCentresPage />} />
        <Route path="reports" element={<Navigate to="/module/connectors/reports/day-book" replace />} />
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
        <Route path="gst" element={<Navigate to="/module/compliance/gst/dashboard" replace />} />
        <Route path="gst/dashboard" element={<GstDashboardPage />} />
        <Route path="gst/clients" element={<GstClientsPage />} />
        <Route path="gst/api-setup" element={<GstApiSetupPage />} />
        <Route path="gst/gstr1" element={<GstGstr1Page />} />
        <Route path="gst/gstr2b" element={<GstGstr2bPage />} />
        <Route path="gst/ims" element={<GstImsPage />} />
        <Route path="gst/gstr3b" element={<GstGstr3bPage />} />
        <Route path="gst/einvoice" element={<GstEinvoicePage />} />
        <Route path="gst/books-sales" element={<GstBooksSalesPage />} />
        <Route path="gst/file-gstr1" element={<GstFileGstr1Page />} />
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
        <Route path="workspace" element={<Navigate to="/module/gst-portal/workspace/companies-branches" replace />} />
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
        path="/module/payroll/*"
        element={
          <ProtectedRoute>
            <PermissionRoute permission="payroll.open">
              <PayRollModule />
            </PermissionRoute>
          </ProtectedRoute>
        }
      />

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
        <Route path="fixed-assets/asset-data-entry" element={<TrackerAssetDataEntryPage />} />
        <Route path="fixed-assets/register" element={<TrackerFixedAssetRegisterPage />} />
        <Route path="fixed-assets/depreciation" element={<TrackerDepreciationSchedulePage />} />
        <Route path="fixed-assets/monthly-far" element={<TrackerMonthlyFarPage />} />
        <Route path="fixed-assets/schedule-iii" element={<TrackerScheduleIIIPage />} />
        <Route path="fixed-assets/master" element={<TrackerFixedAssetsMasterPage />} />
        <Route path="fixed-assets/tracker-status" element={<TrackerAssetTrackerStatusPage />} />
      </Route>

      <Route
        path="/team"
        element={
          <ProtectedRoute>
            <PermissionRoute permission="team.open">
              <TeamModuleLayout />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route index element={<TeamIndexRedirect />} />
        <Route path="dashboard" element={<TeamEntityRoute entityKey="dashboard"><TeamDashboardPage /></TeamEntityRoute>} />
        <Route path="dashboard/saved-views" element={<TeamEntityRoute entityKey="saved_views"><TeamSavedViewsPage /></TeamEntityRoute>} />
        <Route path="dashboard/search" element={<TeamEntityRoute entityKey="global_search"><TeamGlobalSearchPage /></TeamEntityRoute>} />
        <Route path="projects" element={<TeamEntityRoute entityKey="projects"><TeamProjectsPage /></TeamEntityRoute>} />
        <Route path="projects/:projectId" element={<TeamEntityRoute entityKey="projects"><TeamProjectsPage /></TeamEntityRoute>} />
        <Route path="projects/share-links" element={<TeamEntityRoute entityKey="share_links"><Navigate to="/team/share-links" replace /></TeamEntityRoute>} />
        <Route path="tasks" element={<TeamEntityRoute entityKey="tasks"><TeamTasksPage /></TeamEntityRoute>} />
        <Route path="tasks/attachments" element={<TeamEntityRoute entityKey="attachments"><TeamAttachmentsPage /></TeamEntityRoute>} />
        <Route path="tasks/:taskId" element={<TeamEntityRoute entityKey="tasks"><TeamTasksPage /></TeamEntityRoute>} />
        <Route path="attachments" element={<TeamEntityRoute entityKey="attachments"><TeamAttachmentsPage /></TeamEntityRoute>} />
        <Route path="calendar" element={<TeamEntityRoute entityKey="task_calendar"><TeamCalendarPage /></TeamEntityRoute>} />
        <Route path="approvals" element={<TeamEntityRoute entityKey="approvals"><TeamApprovalsPage /></TeamEntityRoute>} />
        <Route path="clients" element={<TeamEntityRoute entityKey="clients"><TeamClientsPage /></TeamEntityRoute>} />
        <Route path="checklist" element={<TeamEntityRoute entityKey="client_checklist"><TeamChecklistPage /></TeamEntityRoute>} />
        <Route path="recurring" element={<TeamEntityRoute entityKey="recurring_tasks"><TeamRecurringPage /></TeamEntityRoute>} />
        <Route path="chat" element={<TeamEntityRoute entityKey="chat"><TeamChatPage /></TeamEntityRoute>} />
        <Route path="activity" element={<TeamEntityRoute entityKey="activity_log"><TeamActivityPage /></TeamEntityRoute>} />
        <Route path="notifications" element={<TeamEntityRoute entityKey="notifications"><TeamNotificationsPage /></TeamEntityRoute>} />
        <Route path="admin" element={<TeamEntityRoute entityKey="admin_analytics"><TeamAdminAnalyticsPage /></TeamEntityRoute>} />
        <Route path="analytics" element={<TeamEntityRoute entityKey="admin_analytics"><Navigate to="/team/admin" replace /></TeamEntityRoute>} />
        <Route path="settings" element={<TeamEntityRoute entityKey="team_settings"><TeamSettingsPage /></TeamEntityRoute>} />
        <Route path="share-links" element={<TeamEntityRoute entityKey="share_links"><TeamShareLinksPage /></TeamEntityRoute>} />
      </Route>

      <Route path="/team/share/:slug" element={<TeamPublicSharePage />} />

      <Route
        path="/module/team/*"
        element={
          <ProtectedRoute>
            <PermissionRoute permission="team.open">
              <TeamLegacyRedirect />
            </PermissionRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/debtors-followup"
        element={
          <ProtectedRoute>
            <PermissionRoute permission="debtors_followup.open">
              <DebtorsFollowupModuleLayout />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route index element={<DebtorsIndexRedirect />} />
        <Route path="dashboard" element={<EntityRoute moduleKey="debtors_followup" entityKey="dashboard"><DebtorsDashboardPage /></EntityRoute>} />
        <Route path="debtors" element={<EntityRoute moduleKey="debtors_followup" entityKey="debtors_master"><DebtorsCustomersPage /></EntityRoute>} />
        <Route path="sales-reps" element={<EntityRoute moduleKey="debtors_followup" entityKey="sales_rep_mapping"><DebtorsSalesRepsPage /></EntityRoute>} />
        <Route path="upload" element={<EntityRoute moduleKey="debtors_followup" entityKey="data_upload"><DebtorsUploadPage /></EntityRoute>} />
        <Route path="followup-queue" element={<EntityRoute moduleKey="debtors_followup" entityKey="followup_queue"><DebtorsFollowupQueuePage /></EntityRoute>} />
        <Route path="execution" element={<EntityRoute moduleKey="debtors_followup" entityKey="followup_execution"><DebtorsFollowupExecutionPage /></EntityRoute>} />
        <Route path="execution/:customerId" element={<EntityRoute moduleKey="debtors_followup" entityKey="followup_execution"><DebtorsFollowupExecutionPage /></EntityRoute>} />
        <Route path="followup/:customerId" element={<EntityRoute moduleKey="debtors_followup" entityKey="followup_execution"><DebtorsFollowupExecutionPage /></EntityRoute>} />
        <Route path="aging-report" element={<EntityRoute moduleKey="debtors_followup" entityKey="aging_report"><DebtorsAgingReportPage /></EntityRoute>} />
        <Route path="calendar" element={<EntityRoute moduleKey="debtors_followup" entityKey="calendar_view"><DebtorsCalendarPage /></EntityRoute>} />
        <Route path="exclusions" element={<EntityRoute moduleKey="debtors_followup" entityKey="exclusion_rules"><DebtorsExclusionRulesPage /></EntityRoute>} />
        <Route path="manual-followups" element={<EntityRoute moduleKey="debtors_followup" entityKey="manual_followups"><DebtorsManualFollowupsPage /></EntityRoute>} />
        <Route path="settings" element={<EntityRoute moduleKey="debtors_followup" entityKey="settings"><DebtorsSettingsPage /></EntityRoute>} />
      </Route>

      <Route path="/modules/debtors-followup" element={<Navigate to="/debtors-followup" replace />} />
      <Route path="/modules/debtors-followup/*" element={<Navigate to="/debtors-followup" replace />} />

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
              <BooksClosureModuleLayout />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="dashboard" element={<BooksClosurePage />} />
        <Route path="masters" element={<BooksClosurePage />} />
        <Route path="bank-reconciliation" element={<BooksClosurePage />} />
        <Route path="reviews/:section" element={<BooksClosurePage />} />
        <Route path="compliance" element={<BooksClosurePage />} />
        <Route path="closure" element={<BooksClosurePage />} />
      </Route>

      <Route
        path="/module/kyc"
        element={
          <ProtectedRoute>
            <PermissionRoute permission="kyc.open">
              <KycModuleLayout />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="overview" replace />} />
        <Route path="overview" element={<KycOverviewPage />} />
        <Route path="registrations" element={<KycRegistrationsPage />} />
        <Route path="vendors" element={<KycVendorsPage />} />
        <Route path="customers" element={<KycCustomersPage />} />
        <Route path="contacts" element={<KycContactsPage />} />
        <Route path="team" element={<KycTeamPage />} />
      </Route>

      <Route
        path="/module/books"
        element={
          <ProtectedRoute>
            <PermissionRoute permission="books.open">
              <BooksModuleLayout />
            </PermissionRoute>
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="overview" replace />} />
        <Route path="overview" element={<BooksOverviewPage />} />
        <Route path="masters" element={<BooksMastersPage />} />
        <Route path="masters/:masterTab" element={<BooksMastersPage />} />
        <Route path="sales-order" element={<BooksSalesOrderPage />} />
        <Route path="sales" element={<BooksSalesPage />} />
        <Route path="purchase-order" element={<BooksPurchaseOrderPage />} />
        <Route path="purchase" element={<BooksPurchasePage />} />
        <Route path="expenses" element={<BooksExpensesPage />} />
        <Route path="payments" element={<BooksPaymentsPage />} />
        <Route path="receipts" element={<BooksReceiptsPage />} />
        <Route path="journals" element={<BooksJournalsPage />} />
        <Route path="ledger" element={<Navigate to="/module/books/receipts" replace />} />
        <Route path="journal" element={<Navigate to="/module/books/journals" replace />} />
        <Route path="balance-sheet" element={<BooksBalanceSheetPage />} />
      </Route>

      <Route
        path="/books/*"
        element={
          <ProtectedRoute>
            <PermissionRoute permission="books.open">
              <BooksLegacyRedirect />
            </PermissionRoute>
          </ProtectedRoute>
        }
      />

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
            <NotificationsProvider>
              <Suspense fallback={<RouteLoading />}>
                <AppRoutes />
              </Suspense>
            </NotificationsProvider>
          </ToastProvider>
        </MasterAdminAuthProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
