import { Routes, Route, Navigate } from 'react-router-dom';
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

// Dashboard
import Dashboard from './pages/dashboard/Dashboard';

// Client Management
import ClientManagement from './pages/clients/ClientManagement';

// GST Returns
import GSTR1Import from './pages/gstr/GSTR1Import';
import GSTR2BImport from './pages/gstr/GSTR2BImport';
import GSTR3BEntry from './pages/gstr/GSTR3BEntry';
import EInvoiceImport from './pages/gstr/EInvoiceImport';
import LedgersPage from './pages/ledgers/LedgersPage';

// Books
import BooksSales from './pages/books/BooksSales';
import BooksPurchases from './pages/books/BooksPurchases';

// Reconciliation
import { SalesReconciliation, PurchaseReconciliation, GSTR3BReconciliation, EInvoiceReconciliation } from './pages/reconciliation';

// Reports
import { ReportsDashboard, ReconciliationReports, ComplianceReports } from './pages/reports';
import {
  AdvancedReportsHub,
  OutwardReports,
  Gstr3bControlReports,
  InwardReports,
  ItcControlReports,
  AuditReports,
} from './pages/reports/advanced';
import Gstr1VsBooksReports from './pages/reports/Gstr1VsBooksReports';
import Gstr3bVsGstr1Reports from './pages/reports/Gstr3bVsGstr1Reports';
import Gstr2bVsBooksReports from './pages/reports/Gstr2bVsBooksReports';
import Gstr3bVs2bReports from './pages/reports/Gstr3bVs2bReports';
import BooksVs3bReports from './pages/reports/BooksVs3bReports';
import ActionListsReports from './pages/reports/ActionListsReports';
import ManagementDashboard from './pages/reports/ManagementDashboard';
import GstReportsHub from './pages/reports/GstReportsHub';
import Gstr1Filing from './pages/reports/Gstr1Filing';
import Gstr3bFiling from './pages/reports/Gstr3bFiling';

// Settings
import Settings from './pages/settings/Settings';

// Tagging & Uploads
import TaggingInterface from './pages/TaggingInterface';
import UploadsList from './pages/UploadsList';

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

  return (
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
        
        {/* Client Management */}
        <Route path="clients" element={<ClientManagement />} />
        
        {/* GST Returns */}
        <Route path="gstr1" element={<GSTR1Import />} />
        <Route path="gstr2b" element={<GSTR2BImport />} />
        <Route path="gstr3b" element={<GSTR3BEntry />} />
        <Route path="einvoice" element={<EInvoiceImport />} />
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
  );
}

export default App;
