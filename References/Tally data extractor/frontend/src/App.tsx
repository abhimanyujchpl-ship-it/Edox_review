import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { lazy, Suspense } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { CompanyProvider } from './contexts/CompanyContext';
import { WorkspaceProvider } from './contexts/WorkspaceContext';
import { ToastProvider } from './contexts/ToastContext';
import ErrorBoundary from './components/ErrorBoundary';
import Layout from './components/Layout';
import LoginPage from './pages/LoginPage';
import { RefreshCw } from 'lucide-react';
import { TabProvider } from './contexts/TabContext';

// Lazy-loaded auth pages
const SignupPage = lazy(() => import('./pages/SignupPage'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'));

// Lazy-loaded pages
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const VouchersPage = lazy(() => import('./pages/VouchersPage'));
const VoucherDetailPage = lazy(() => import('./pages/VoucherDetailPage'));
const LedgerRegisterPage = lazy(() => import('./pages/LedgerRegisterPage'));
const SyncPage = lazy(() => import('./pages/SyncPage'));
const CompaniesPage = lazy(() => import('./pages/CompaniesPage'));
const UsersPage = lazy(() => import('./pages/UsersPage'));
const TaxSummaryPage = lazy(() => import('./pages/TaxSummaryPage'));
const EInvoiceReportPage = lazy(() => import('./pages/EInvoiceReportPage'));
const EWayBillReportPage = lazy(() => import('./pages/EWayBillReportPage'));
const LedgersPage = lazy(() => import('./pages/LedgersPage'));
const StockItemsPage = lazy(() => import('./pages/StockItemsPage'));
const SalesSummaryPage = lazy(() => import('./pages/SalesSummaryPage'));
const PurchaseSummaryPage = lazy(() => import('./pages/PurchaseSummaryPage'));
const ItemSummaryPage = lazy(() => import('./pages/ItemSummaryPage'));
const DataBookPage = lazy(() => import('./pages/DataBookPage'));
const BalanceSheetPage = lazy(() => import('./pages/BalanceSheetPage'));
const ProfitLossPage = lazy(() => import('./pages/ProfitLossPage'));
const CashFlowPage = lazy(() => import('./pages/CashFlowPage'));
const ChangesInEquityPage = lazy(() => import('./pages/ChangesInEquityPage'));
const NotesToAccountsPage = lazy(() => import('./pages/NotesToAccountsPage'));
const AnnexuresPage = lazy(() => import('./pages/AnnexuresPage'));
const SignificantAccountingPoliciesPage = lazy(() => import('./pages/SignificantAccountingPoliciesPage'));
const BooksSummaryPage = lazy(() => import('./pages/BooksSummaryPage'));
const BooksLandingPage = lazy(() => import('./pages/BooksLandingPage'));
const FinancialsLandingPage = lazy(() => import('./pages/FinancialsLandingPage'));
const BooksReviewPage = lazy(() => import('./pages/BooksReviewPage'));
const BooksReviewSectionPage = lazy(() => import('./pages/BooksReviewSectionPage'));
const TrialBalancePage = lazy(() => import('./pages/TrialBalancePage'));
const AdjustmentsPage = lazy(() => import('./pages/AdjustmentsPage'));
const MappingEnginePage = lazy(() => import('./pages/MappingEnginePage'));
const DisclosureChecklistPage = lazy(() => import('./pages/DisclosureChecklistPage'));
const ValidationDashboardPage = lazy(() => import('./pages/ValidationDashboardPage'));
const DocumentsPage = lazy(() => import('./pages/DocumentsPage'));
const AnalyticsDashboardPage = lazy(() => import('./pages/AnalyticsDashboardPage'));
const GlobalSearchPage = lazy(() => import('./pages/GlobalSearchPage'));
const SchedulesPage = lazy(() => import('./pages/SchedulesPage'));
const MastersPage = lazy(() => import('./pages/MastersPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

function PageLoader() {
  return <div className="flex items-center justify-center h-64"><RefreshCw className="w-5 h-5 animate-spin text-primary-500" /></div>;
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="flex items-center justify-center h-screen text-slate-400">Loading...</div>;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function AppRoutes() {
  const { user, loading } = useAuth();
  if (loading) return <div className="flex items-center justify-center h-screen text-slate-400">Loading...</div>;

  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
        <Route path="/signup" element={user ? <Navigate to="/" replace /> : <SignupPage />} />
        <Route path="/forgot-password" element={user ? <Navigate to="/" replace /> : <ForgotPasswordPage />} />
        <Route path="/ledger-register/:id" element={<ProtectedRoute><LedgerRegisterPage /></ProtectedRoute>} />
        <Route path="/" element={<ProtectedRoute><Layout /></ProtectedRoute>}>
          <Route index element={<DashboardPage />} />
          <Route path="vouchers" element={<VouchersPage />} />
          <Route path="books" element={<BooksLandingPage />} />
          <Route path="books/data" element={<DataBookPage />} />
          <Route path="vouchers/:id" element={<VoucherDetailPage />} />
          <Route path="sync" element={<SyncPage />} />
          <Route path="companies" element={<CompaniesPage />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="settings/masters" element={<MastersPage />} />
          <Route path="reports/tax" element={<TaxSummaryPage />} />
          <Route path="reports/einvoice" element={<EInvoiceReportPage />} />
          <Route path="reports/ewaybill" element={<EWayBillReportPage />} />
          <Route path="reports/ledgers" element={<LedgersPage />} />
          <Route path="reports/stock" element={<StockItemsPage />} />
          <Route path="reports/books-summary" element={<BooksSummaryPage />} />
          <Route path="reports/financials" element={<FinancialsLandingPage />} />
          <Route path="books-review" element={<BooksReviewPage />} />
          <Route path="books-review/:section" element={<BooksReviewSectionPage />} />
          <Route path="reports/sales" element={<SalesSummaryPage />} />
          <Route path="reports/purchases" element={<PurchaseSummaryPage />} />
          <Route path="reports/items" element={<ItemSummaryPage />} />
          <Route path="financials/balance-sheet" element={<BalanceSheetPage />} />
          <Route path="financials/profit-loss" element={<ProfitLossPage />} />
          <Route path="financials/changes-in-equity" element={<ChangesInEquityPage />} />
          <Route path="financials/cash-flow" element={<CashFlowPage />} />
          <Route path="financials/significant-policies" element={<SignificantAccountingPoliciesPage />} />
          <Route path="financials/notes-to-accounts" element={<NotesToAccountsPage />} />
          <Route path="financials/other-notes" element={<AnnexuresPage />} />
          <Route path="financials/notes" element={<NotesToAccountsPage />} />
          <Route path="financials/annexures" element={<AnnexuresPage />} />
          <Route path="financials/trial-balance" element={<TrialBalancePage />} />
          <Route path="financials/adjustments" element={<AdjustmentsPage />} />
          <Route path="financials/mapping" element={<MappingEnginePage />} />
          <Route path="financials/disclosures" element={<DisclosureChecklistPage />} />
          <Route path="financials/validation" element={<ValidationDashboardPage />} />
          <Route path="financials/schedules" element={<SchedulesPage />} />
          <Route path="documents" element={<DocumentsPage />} />
          <Route path="analytics" element={<AnalyticsDashboardPage />} />
          <Route path="search" element={<GlobalSearchPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ErrorBoundary>
        <ToastProvider>
          <AuthProvider>
            <WorkspaceProvider>
              <CompanyProvider>
                <TabProvider>
                  <AppRoutes />
                </TabProvider>
              </CompanyProvider>
            </WorkspaceProvider>
          </AuthProvider>
        </ToastProvider>
      </ErrorBoundary>
    </BrowserRouter>
  );
}
