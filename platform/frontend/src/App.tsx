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
import { MODULE_OPTIONS } from "./pages/module/moduleOptions";
import ComplianceModuleLayout from "./modules/compliance/layout/ComplianceModuleLayout";
import ConnectorsModuleLayout from "./modules/connectors/layout/ConnectorsModuleLayout";
import ComplianceFeaturePage from "./modules/compliance/pages/ComplianceFeaturePage";
import DeducteesPage from "./modules/compliance/pages/DeducteesPage";
import MasterDataPage from "./modules/compliance/pages/MasterDataPage";
import TdsDashboardPage from "./modules/compliance/pages/TdsDashboardPage";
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
  const complianceIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "compliance")?.icon || connectorsIcon;
  const financeIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "finance-reporting")?.icon || connectorsIcon;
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
        <Route
          path="tds/reco"
          element={
            <ComplianceFeaturePage
              title="TDS Reconciliation"
              summary="Run reconciliation for books vs TDS records and track mismatches."
              points={[
                "Upload books payloads",
                "Section-wise and party-wise reconciliation",
                "Variance flags with tolerance handling",
              ]}
            />
          }
        />
        <Route
          path="tds/results"
          element={
            <ComplianceFeaturePage
              title="TDS Results"
              summary="Review finalized reconciliation output and exception summaries."
              points={["Matched vs unmatched buckets", "Export-ready summaries", "Follow-up workflow hooks"]}
            />
          }
        />
        <Route
          path="tds/rules"
          element={
            <ComplianceFeaturePage
              title="TDS Rules"
              summary="Manage default/manual/AI assisted rule orchestration."
              points={[
                "Applicability and rate determination",
                "Lower deduction and missing PAN behavior",
                "Rule versioning and simulation",
              ]}
            />
          }
        />
        <Route
          path="tds/compute"
          element={
            <ComplianceFeaturePage
              title="TDS Computation"
              summary="Compute expected TDS by transaction and PAN-level logic."
              points={["Rule-driven computation", "Exception tagging", "Computation run audit trail"]}
            />
          }
        />
        <Route
          path="tds/traces"
          element={
            <ComplianceFeaturePage
              title="TRACES"
              summary="Import and process TRACES files for reconciliation and reporting."
              points={["TRACES parsing", "Consolidated comparison views", "Download and export support"]}
            />
          }
        />
        <Route
          path="tds/challan"
          element={
            <ComplianceFeaturePage
              title="Challan"
              summary="Manage challan master, utilization and portal payment history mapping."
              points={["Challan ledger mapping", "Utilized/unutilized visibility", "Payment history reconciliation"]}
            />
          }
        />
        <Route
          path="tds/books"
          element={
            <ComplianceFeaturePage
              title="Books Data"
              summary="Connector-side books extraction views relevant for TDS workflows."
              points={["Books sync status", "Voucher and ledger datasets", "TDS payable traceability"]}
            />
          }
        />
        <Route
          path="tds/accounting"
          element={
            <ComplianceFeaturePage
              title="Standard Accounting"
              summary="Accounting-side review for journals and trial summaries linked to TDS."
              points={["GL review", "Accounting linkage checks", "Working-paper support"]}
            />
          }
        />
        <Route
          path="tds/admin"
          element={
            <ComplianceFeaturePage
              title="Administration"
              summary="Workspace/client/user controls and module configuration."
              points={["User and role controls", "Workspace-level settings", "Client-level module configuration"]}
            />
          }
        />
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
