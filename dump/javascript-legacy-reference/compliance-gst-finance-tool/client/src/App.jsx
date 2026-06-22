import { Routes, Route, Navigate } from 'react-router-dom';
import { lazy, Suspense } from 'react';
import { useAuth } from './context/AuthContext';
import { Box, CircularProgress } from '@mui/material';

// Auth Pages
import Login from './pages/auth/Login';
import Register from './pages/auth/Register';
import ForgotPassword from './pages/auth/ForgotPassword';
import VerifyOTP from './pages/auth/VerifyOTP';
import ResetPassword from './pages/auth/ResetPassword';
import AuthCallback from './pages/auth/AuthCallback';

// Layout
import AppLayout from './components/layout/AppLayout';
import ProtectedRoute from './components/common/ProtectedRoute';

const Dashboard = lazy(() => import('./pages/dashboard/Dashboard'));
const MonthClosePage = lazy(() => import('./pages/monthClose/MonthClosePage'));
const ClientManagement = lazy(() => import('./pages/clients/ClientManagement'));
const GSTR1Import = lazy(() => import('./pages/gstr/GSTR1Import'));
const GSTR2BImport = lazy(() => import('./pages/gstr/GSTR2BImport'));
const GSTR3BEntry = lazy(() => import('./pages/gstr/GSTR3BEntry'));
const EInvoiceImport = lazy(() => import('./pages/gstr/EInvoiceImport'));
const LedgersPage = lazy(() => import('./pages/ledgers/LedgersPage'));
const IMSPage = lazy(() => import('./pages/ims/IMSPage'));
const BooksSales = lazy(() => import('./pages/books/BooksSales'));
const BooksPurchases = lazy(() => import('./pages/books/BooksPurchases'));
const SalesReconciliation = lazy(() => import('./pages/reconciliation').then((m) => ({ default: m.SalesReconciliation })));
const PurchaseReconciliation = lazy(() => import('./pages/reconciliation').then((m) => ({ default: m.PurchaseReconciliation })));
const GSTR3BReconciliation = lazy(() => import('./pages/reconciliation').then((m) => ({ default: m.GSTR3BReconciliation })));
const EInvoiceReconciliation = lazy(() => import('./pages/reconciliation').then((m) => ({ default: m.EInvoiceReconciliation })));
const ReportsDashboard = lazy(() => import('./pages/reports').then((m) => ({ default: m.ReportsDashboard })));
const ComplianceReports = lazy(() => import('./pages/reports').then((m) => ({ default: m.ComplianceReports })));
const AdvancedReportsHub = lazy(() => import('./pages/reports/advanced').then((m) => ({ default: m.AdvancedReportsHub })));
const OutwardReports = lazy(() => import('./pages/reports/advanced').then((m) => ({ default: m.OutwardReports })));
const Gstr3bControlReports = lazy(() => import('./pages/reports/advanced').then((m) => ({ default: m.Gstr3bControlReports })));
const InwardReports = lazy(() => import('./pages/reports/advanced').then((m) => ({ default: m.InwardReports })));
const ItcControlReports = lazy(() => import('./pages/reports/advanced').then((m) => ({ default: m.ItcControlReports })));
const AuditReports = lazy(() => import('./pages/reports/advanced').then((m) => ({ default: m.AuditReports })));
const Gstr1VsBooksReports = lazy(() => import('./pages/reports/Gstr1VsBooksReports'));
const Gstr3bVsGstr1Reports = lazy(() => import('./pages/reports/Gstr3bVsGstr1Reports'));
const Gstr2bVsBooksReports = lazy(() => import('./pages/reports/Gstr2bVsBooksReports'));
const Gstr3bVs2bReports = lazy(() => import('./pages/reports/Gstr3bVs2bReports'));
const BooksVs3bReports = lazy(() => import('./pages/reports/BooksVs3bReports'));
const ActionListsReports = lazy(() => import('./pages/reports/ActionListsReports'));
const ManagementDashboard = lazy(() => import('./pages/reports/ManagementDashboard'));
const GstReportsHub = lazy(() => import('./pages/reports/GstReportsHub'));
const Gstr1Filing = lazy(() => import('./pages/reports/Gstr1Filing'));
const Gstr3bFiling = lazy(() => import('./pages/reports/Gstr3bFiling'));
const Settings = lazy(() => import('./pages/settings/Settings'));
const TaggingInterface = lazy(() => import('./pages/TaggingInterface'));
const UploadsList = lazy(() => import('./pages/UploadsList'));

function App() {
  const { isAuthenticated, loading } = useAuth();

  const authGate = (fallback) => {
    if (loading) {
      return (
        <Box
          sx={{
            height: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <CircularProgress />
        </Box>
      );
    }
    return isAuthenticated ? <Navigate to="/dashboard" replace /> : fallback;
  };

  const routeFallback = (
    <Box
      sx={{
        minHeight: '60vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <CircularProgress />
    </Box>
  );

  return (
    <Suspense fallback={routeFallback}>
      <Routes>
        {/* Public Routes */}
        <Route
          path="/login"
          element={authGate(<Login />)}
        />
        <Route
          path="/register"
          element={authGate(<Register />)}
        />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/verify-otp" element={<VerifyOTP />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/auth/callback" element={<AuthCallback />} />

      {/* Protected Routes */}
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="month-close" element={<MonthClosePage />} />
        
        {/* Client Management */}
        <Route path="clients" element={<ClientManagement />} />
        
        {/* GST Returns */}
        <Route path="gstr1" element={<GSTR1Import />} />
        <Route path="gstr2b" element={<GSTR2BImport />} />
        <Route path="gstr3b" element={<GSTR3BEntry />} />
        <Route path="einvoice" element={<EInvoiceImport />} />
        <Route path="ims" element={<IMSPage />} />
        <Route path="ledgers" element={<LedgersPage />} />
        
        {/* Books */}
        <Route path="books/sales" element={<BooksSales />} />
        <Route path="books/purchases" element={<BooksPurchases />} />
        
        {/* Reconciliation */}
        <Route path="reconciliation/sales" element={<SalesReconciliation />} />
        <Route path="reconciliation/einvoice" element={<EInvoiceReconciliation />} />
        <Route path="reconciliation/purchases" element={<PurchaseReconciliation />} />
        <Route path="reconciliation/gstr3b" element={<GSTR3BReconciliation />} />
        
        {/* Reports */}
        <Route path="reports" element={<ReportsDashboard />} />
        <Route path="reports/compliance" element={<ComplianceReports />} />
        <Route path="reports/advanced" element={<AdvancedReportsHub />} />
        <Route path="reports/advanced/outward" element={<OutwardReports />} />
        <Route path="reports/advanced/gstr3b" element={<Gstr3bControlReports />} />
        <Route path="reports/advanced/inward" element={<InwardReports />} />
        <Route path="reports/advanced/itc-control" element={<ItcControlReports />} />
        <Route path="reports/advanced/audit" element={<AuditReports />} />
        
        {/* GST Reports Hub */}
        <Route path="reports/gst" element={<GstReportsHub />} />
        <Route path="reports/gst/gstr1-vs-books" element={<Gstr1VsBooksReports />} />
        <Route path="reports/gst/gstr3b-vs-gstr1" element={<Gstr3bVsGstr1Reports />} />
        <Route path="reports/gst/gstr2b-vs-books" element={<Gstr2bVsBooksReports />} />
        <Route path="reports/gst/gstr3b-vs-2b" element={<Gstr3bVs2bReports />} />
        <Route path="reports/gst/books-vs-3b" element={<BooksVs3bReports />} />
        <Route path="reports/gst/action-lists" element={<ActionListsReports />} />
        <Route path="reports/gst/management-dashboard" element={<ManagementDashboard />} />
        
        {/* GST Filing Views */}
        <Route path="reports/filing/gstr1" element={<Gstr1Filing />} />
        <Route path="reports/filing/gstr3b" element={<Gstr3bFiling />} />
        
        {/* Tagging & Uploads */}
        <Route path="tagging" element={<TaggingInterface />} />
        <Route path="uploads" element={<UploadsList />} />
        
        {/* Settings */}
        <Route path="settings" element={<Settings />} />
      </Route>

      {/* 404 - Redirect to dashboard or login */}
        <Route
          path="*"
          element={
            isAuthenticated ? (
              <Navigate to="/dashboard" replace />
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />
      </Routes>
    </Suspense>
  );
}

export default App;
