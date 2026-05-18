import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box,
  Paper,
  Typography,
  Tabs,
  Tab,
  Button,
  CircularProgress,
  Alert,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Card,
  CardContent,
  Grid,
  Chip,
  Tooltip,
  TextField,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TablePagination,
} from '@mui/material';
import {
  Upload as UploadIcon,
  Refresh as RefreshIcon,
  Delete as DeleteIcon,
  Lock as LockIcon,
  GetApp as DownloadIcon,
  TrendingUp as TrendingUpIcon,
  Edit as EditIcon,
  Save as SaveIcon,
  Cancel as CancelIcon,
  CompareArrows as CompareIcon,
} from '@mui/icons-material';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { useWorkspace } from '../../context/WorkspaceContext';
import DataTable from '../../components/common/DataTable';
import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5002';
const COLORS = ['#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#8884D8'];

const LedgersPage = () => {
  const { currentClient, selectedFinancialYear } = useWorkspace();
  const [activeTab, setActiveTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [successMessage, setSuccessMessage] = useState(null);
  
  // Data states
  const [creditLedger, setCreditLedger] = useState({ data: [], summary: {} });
  const [cashLedger, setCashLedger] = useState({ data: [], summary: {} });
  const [liabilityLedger, setLiabilityLedger] = useState({ data: [], summary: {} });
  
  // Upload dialog state
  const [uploadDialogOpen, setUploadDialogOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  
  // Strategic view dialog
  const [strategicViewOpen, setStrategicViewOpen] = useState(false);
  
  // Edit functionality
  const [editingRowId, setEditingRowId] = useState(null);
  const [editFormData, setEditFormData] = useState({});
  
  // Reconciliation dialog
  const [reconDialogOpen, setReconDialogOpen] = useState(false);
  const [reconResults, setReconResults] = useState([]);

  const ledgerTypes = [
    { id: 'credit', label: 'Credit Ledger', accept: '.csv' },
    { id: 'cash', label: 'Cash Ledger', accept: '.csv' },
    { id: 'liability', label: 'Liability Ledger', accept: '.xlsx,.xls' },
  ];

  const currentLedgerType = ledgerTypes[activeTab];

  // Fetch ledger data
  const fetchLedgerData = useCallback(async (type) => {
    if (!currentClient?.id || !selectedFinancialYear?.id) return;
    
    setLoading(true);
    setError(null);
    
    try {
      const response = await axios.get(
        `${API_BASE}/api/ledgers/${type}/${currentClient.id}/${selectedFinancialYear.id}`,
        { withCredentials: true, params: { compact: true } }
      );
      
      if (type === 'credit') {
        setCreditLedger(response.data);
      } else if (type === 'cash') {
        setCashLedger(response.data);
      } else if (type === 'liability') {
        setLiabilityLedger(response.data);
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to fetch ledger data');
    } finally {
      setLoading(false);
    }
  }, [currentClient, selectedFinancialYear]);

  // Load data when tab changes
  useEffect(() => {
    fetchLedgerData(currentLedgerType.id);
  }, [fetchLedgerData, currentLedgerType.id]);

  // Handle file upload
  const handleUpload = async () => {
    if (!uploadFile) return;
    
    setUploading(true);
    setError(null);
    
    try {
      const formData = new FormData();
      formData.append('file', uploadFile);
      formData.append('clientId', currentClient.id);
      formData.append('financialYearId', selectedFinancialYear.id);
      formData.append('gstin', currentClient.gstin || '');
      
      const response = await axios.post(
        `${API_BASE}/api/ledgers/${currentLedgerType.id}/import`,
        formData,
        {
          headers: { 'Content-Type': 'multipart/form-data' },
          withCredentials: true,
        }
      );
      
      setSuccessMessage(response.data.message);
      setUploadDialogOpen(false);
      setUploadFile(null);
      
      // Refresh data
      await fetchLedgerData(currentLedgerType.id);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to upload file');
    } finally {
      setUploading(false);
    }
  };

  // Handle delete
  const handleDelete = async () => {
    if (!confirm('Are you sure you want to delete all ledger records for this client and financial year?')) {
      return;
    }
    
    setLoading(true);
    setError(null);
    
    try {
      const response = await axios.delete(
        `${API_BASE}/api/ledgers/${currentLedgerType.id}/${currentClient.id}/${selectedFinancialYear.id}`,
        { withCredentials: true }
      );
      
      setSuccessMessage(response.data.message);
      await fetchLedgerData(currentLedgerType.id);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to delete ledger data');
    } finally {
      setLoading(false);
    }
  };

  // Handle freeze
  const handleFreeze = async () => {
    if (!confirm('Are you sure you want to freeze all ledger records? Frozen records cannot be edited or deleted.')) {
      return;
    }
    
    setLoading(true);
    setError(null);
    
    try {
      const response = await axios.put(
        `${API_BASE}/api/ledgers/${currentLedgerType.id}/freeze/${currentClient.id}/${selectedFinancialYear.id}`,
        {},
        { withCredentials: true }
      );
      
      setSuccessMessage(response.data.message);
      await fetchLedgerData(currentLedgerType.id);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to freeze ledger data');
    } finally {
      setLoading(false);
    }
  };

  // Handle edit start
  const handleEditClick = (row) => {
    if (row.is_frozen) {
      setError('Cannot edit frozen records');
      return;
    }
    setEditingRowId(row.id);
    setEditFormData({ ...row });
  };

  // Handle edit cancel
  const handleEditCancel = () => {
    setEditingRowId(null);
    setEditFormData({});
  };

  // Handle edit save
  const handleEditSave = async () => {
    setLoading(true);
    setError(null);
    
    try {
      const response = await axios.put(
        `${API_BASE}/api/ledgers/${currentLedgerType.id}/update/${editingRowId}`,
        editFormData,
        { withCredentials: true }
      );
      
      setSuccessMessage('Record updated successfully');
      setEditingRowId(null);
      setEditFormData({});
      await fetchLedgerData(currentLedgerType.id);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to update record');
    } finally {
      setLoading(false);
    }
  };

  // Handle reconciliation
  const handleReconciliation = () => {
    // Perform basic reconciliation - match credit ledger with liability ledger
    const results = [];
    
    if (activeTab === 0) {
      // Credit Ledger reconciliation with Liability Ledger
      const creditData = creditLedger.data || [];
      const liabilityData = liabilityLedger.data || [];
      
      liabilityData.forEach((liability) => {
        const matchingCredits = creditData.filter(
          (credit) => credit.tax_period === liability.tax_period
        );
        
        const totalCredit = matchingCredits.reduce(
          (sum, item) => sum + parseFloat(item.credit_total || 0),
          0
        );
        
        const totalLiability = 
          parseFloat(liability.gstr3b_igst || 0) +
          parseFloat(liability.gstr3b_cgst || 0) +
          parseFloat(liability.gstr3b_sgst || 0);
        
        results.push({
          period: liability.tax_period,
          creditAmount: totalCredit,
          liabilityAmount: totalLiability,
          difference: totalCredit - totalLiability,
          status: Math.abs(totalCredit - totalLiability) < 1 ? 'Matched' : 'Mismatch',
        });
      });
    } else if (activeTab === 1) {
      // Cash Ledger reconciliation
      const cashData = cashLedger.data || [];
      
      // Group by tax period
      const periodGroups = {};
      cashData.forEach((item) => {
        if (!periodGroups[item.tax_period]) {
          periodGroups[item.tax_period] = { deposits: 0, debits: 0 };
        }
        periodGroups[item.tax_period].deposits += 
          parseFloat(item.igst_total_deposit || 0) +
          parseFloat(item.cgst_total_deposit || 0) +
          parseFloat(item.sgst_total_deposit || 0);
        periodGroups[item.tax_period].debits += 
          parseFloat(item.igst_total_debit || 0) +
          parseFloat(item.cgst_total_debit || 0) +
          parseFloat(item.sgst_total_debit || 0);
      });
      
      Object.entries(periodGroups).forEach(([period, data]) => {
        results.push({
          period,
          deposits: data.deposits,
          debits: data.debits,
          netCash: data.deposits - data.debits,
          status: data.deposits > data.debits ? 'Surplus' : 'Deficit',
        });
      });
    }
    
    setReconResults(results);
    setReconDialogOpen(true);
  };

  // Prepare chart data for strategic view
  const prepareChartData = () => {
    if (activeTab === 0) {
      // Credit Ledger trend chart
      const trendData = (creditLedger.data || []).reduce((acc, item) => {
        const period = item.tax_period || 'Unknown';
        if (!acc[period]) {
          acc[period] = { period, credit: 0, debit: 0 };
        }
        const amount = parseFloat(item.credit_total || 0);
        if (item.transaction_type === 'Debit') {
          acc[period].debit += amount;
        } else {
          acc[period].credit += amount;
        }
        return acc;
      }, {});
      
      return Object.values(trendData).sort((a, b) => a.period.localeCompare(b.period));
    } else if (activeTab === 1) {
      // Cash Ledger chart
      const cashData = (cashLedger.data || []).reduce((acc, item) => {
        const period = item.tax_period || 'Unknown';
        if (!acc[period]) {
          acc[period] = { period, deposits: 0, debits: 0 };
        }
        acc[period].deposits += 
          parseFloat(item.igst_total_deposit || 0) +
          parseFloat(item.cgst_total_deposit || 0) +
          parseFloat(item.sgst_total_deposit || 0);
        acc[period].debits += 
          parseFloat(item.igst_total_debit || 0) +
          parseFloat(item.cgst_total_debit || 0) +
          parseFloat(item.sgst_total_debit || 0);
        return acc;
      }, {});
      
      return Object.values(cashData).sort((a, b) => a.period.localeCompare(b.period));
    } else if (activeTab === 2) {
      // Liability Ledger chart
      return (liabilityLedger.data || []).map((item) => ({
        period: item.tax_period,
        gstr3b: parseFloat(item.gstr3b_igst || 0) + parseFloat(item.gstr3b_cgst || 0) + parseFloat(item.gstr3b_sgst || 0),
        gstr2b: parseFloat(item.gstr2b_igst || 0) + parseFloat(item.gstr2b_cgst || 0) + parseFloat(item.gstr2b_sgst || 0),
        difference: parseFloat(item.diff_igst || 0) + parseFloat(item.diff_cgst || 0) + parseFloat(item.diff_sgst || 0),
      }));
    }
    
    return [];
  };

  // Prepare pie chart data for tax components
  const prepareTaxBreakdown = () => {
    if (activeTab === 0) {
      const summary = creditLedger.summary || {};
      return [
        { name: 'IGST', value: summary.totalCredit?.igst || 0 },
        { name: 'CGST', value: summary.totalCredit?.cgst || 0 },
        { name: 'SGST', value: summary.totalCredit?.sgst || 0 },
        { name: 'CESS', value: summary.totalCredit?.cess || 0 },
      ].filter((item) => item.value > 0);
    } else if (activeTab === 1) {
      const summary = cashLedger.summary || {};
      return [
        { name: 'IGST', value: summary.totalDeposits?.igst || 0 },
        { name: 'CGST', value: summary.totalDeposits?.cgst || 0 },
        { name: 'SGST', value: summary.totalDeposits?.sgst || 0 },
        { name: 'CESS', value: summary.totalDeposits?.cess || 0 },
      ].filter((item) => item.value > 0);
    } else if (activeTab === 2) {
      const summary = liabilityLedger.summary || {};
      return [
        { name: '3B IGST', value: summary.totalGstr3b?.igst || 0 },
        { name: '3B CGST', value: summary.totalGstr3b?.cgst || 0 },
        { name: '3B SGST', value: summary.totalGstr3b?.sgst || 0 },
      ].filter((item) => item.value > 0);
    }
    
    return [];
  };

  // Render summary cards
  const renderSummary = () => {
    let summary = null;
    
    if (activeTab === 0) {
      summary = creditLedger.summary;
    } else if (activeTab === 1) {
      summary = cashLedger.summary;
    } else if (activeTab === 2) {
      summary = liabilityLedger.summary;
    }
    
    if (!summary || Object.keys(summary).length === 0) return null;
    
    if (activeTab === 0) {
      // Credit Ledger Summary
      return (
        <Grid container spacing={2} sx={{ mb: 3 }}>
          <Grid item xs={12} md={3}>
            <Card>
              <CardContent>
                <Typography color="text.secondary" gutterBottom>Total Records</Typography>
                <Typography variant="h5">{summary.totalRecords || 0}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={3}>
            <Card>
              <CardContent>
                <Typography color="text.secondary" gutterBottom>Opening Balance</Typography>
                <Typography variant="h5">₹{(summary.openingBalance?.total || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={3}>
            <Card sx={{ bgcolor: 'success.light', color: 'success.contrastText' }}>
              <CardContent>
                <Typography gutterBottom>Total Credit</Typography>
                <Typography variant="h5">₹{(summary.totalCredit?.total || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={3}>
            <Card sx={{ bgcolor: 'error.light', color: 'error.contrastText' }}>
              <CardContent>
                <Typography gutterBottom>Total Debit</Typography>
                <Typography variant="h5">₹{(summary.totalDebit?.total || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={12}>
            <Card>
              <CardContent>
                <Typography color="text.secondary" gutterBottom>Closing Balance</Typography>
                <Grid container spacing={2}>
                  <Grid item xs={3}>
                    <Typography variant="body2">IGST: ₹{(summary.closingBalance?.igst || 0).toLocaleString('en-IN')}</Typography>
                  </Grid>
                  <Grid item xs={3}>
                    <Typography variant="body2">CGST: ₹{(summary.closingBalance?.cgst || 0).toLocaleString('en-IN')}</Typography>
                  </Grid>
                  <Grid item xs={3}>
                    <Typography variant="body2">SGST: ₹{(summary.closingBalance?.sgst || 0).toLocaleString('en-IN')}</Typography>
                  </Grid>
                  <Grid item xs={3}>
                    <Typography variant="h6">Total: ₹{(summary.closingBalance?.total || 0).toLocaleString('en-IN')}</Typography>
                  </Grid>
                </Grid>
              </CardContent>
            </Card>
          </Grid>
        </Grid>
      );
    } else if (activeTab === 1) {
      // Cash Ledger Summary
      return (
        <Grid container spacing={2} sx={{ mb: 3 }}>
          <Grid item xs={12} md={3}>
            <Card>
              <CardContent>
                <Typography color="text.secondary" gutterBottom>Total Records</Typography>
                <Typography variant="h5">{summary.totalRecords || 0}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={3}>
            <Card sx={{ bgcolor: 'success.light', color: 'success.contrastText' }}>
              <CardContent>
                <Typography gutterBottom>Total Deposits</Typography>
                <Typography variant="h6">IGST: ₹{(summary.totalDeposits?.igst || 0).toLocaleString('en-IN')}</Typography>
                <Typography variant="h6">CGST: ₹{(summary.totalDeposits?.cgst || 0).toLocaleString('en-IN')}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={3}>
            <Card sx={{ bgcolor: 'error.light', color: 'error.contrastText' }}>
              <CardContent>
                <Typography gutterBottom>Total Debits</Typography>
                <Typography variant="h6">SGST: ₹{(summary.totalDebits?.sgst || 0).toLocaleString('en-IN')}</Typography>
                <Typography variant="h6">CESS: ₹{(summary.totalDebits?.cess || 0).toLocaleString('en-IN')}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={3}>
            <Card>
              <CardContent>
                <Typography color="text.secondary" gutterBottom>Closing Balance</Typography>
                <Typography variant="h6">Total: ₹{((summary.closingBalance?.igst || 0) + (summary.closingBalance?.cgst || 0) + (summary.closingBalance?.sgst || 0) + (summary.closingBalance?.cess || 0)).toLocaleString('en-IN')}</Typography>
              </CardContent>
            </Card>
          </Grid>
        </Grid>
      );
    } else if (activeTab === 2) {
      // Liability Ledger Summary
      return (
        <Grid container spacing={2} sx={{ mb: 3 }}>
          <Grid item xs={12} md={3}>
            <Card>
              <CardContent>
                <Typography color="text.secondary" gutterBottom>Total Periods</Typography>
                <Typography variant="h5">{summary.totalRecords || 0}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={3}>
            <Card>
              <CardContent>
                <Typography color="text.secondary" gutterBottom>Total GSTR-3B</Typography>
                <Typography variant="h6">₹{((summary.totalGstr3b?.igst || 0) + (summary.totalGstr3b?.cgst || 0) + (summary.totalGstr3b?.sgst || 0)).toLocaleString('en-IN')}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={3}>
            <Card>
              <CardContent>
                <Typography color="text.secondary" gutterBottom>Total GSTR-2B</Typography>
                <Typography variant="h6">₹{((summary.totalGstr2b?.igst || 0) + (summary.totalGstr2b?.cgst || 0) + (summary.totalGstr2b?.sgst || 0)).toLocaleString('en-IN')}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={3}>
            <Card sx={{ bgcolor: (summary.totalDiff?.igst + summary.totalDiff?.cgst + summary.totalDiff?.sgst) > 0 ? 'success.light' : 'error.light' }}>
              <CardContent>
                <Typography gutterBottom>Total Difference</Typography>
                <Typography variant="h6">₹{((summary.totalDiff?.igst || 0) + (summary.totalDiff?.cgst || 0) + (summary.totalDiff?.sgst || 0)).toLocaleString('en-IN')}</Typography>
              </CardContent>
            </Card>
          </Grid>
        </Grid>
      );
    }
  };

  // Prepare table data based on active tab
  const getTableData = () => {
    if (activeTab === 0) {
      const rows = (creditLedger.data || []).map((item) => ({
        id: item.id,
        sr_no: item.sr_no,
        date: item.date,
        reference_no: item.reference_no,
        tax_period: item.tax_period,
        description: item.description,
        transaction_type: item.transaction_type,
        credit_igst: parseFloat(item.credit_igst || 0),
        credit_cgst: parseFloat(item.credit_cgst || 0),
        credit_sgst: parseFloat(item.credit_sgst || 0),
        credit_cess: parseFloat(item.credit_cess || 0),
        credit_total: parseFloat(item.credit_total || 0),
        balance_igst: parseFloat(item.balance_igst || 0),
        balance_cgst: parseFloat(item.balance_cgst || 0),
        balance_sgst: parseFloat(item.balance_sgst || 0),
        balance_cess: parseFloat(item.balance_cess || 0),
        balance_total: parseFloat(item.balance_total || 0),
        is_frozen: item.is_frozen,
      }));
      
      const columns = [
        { id: 'sr_no', label: 'Sr.No', type: 'number' },
        { id: 'date', label: 'Date', type: 'date', format: 'date' },
        { id: 'reference_no', label: 'Reference No', type: 'string' },
        { id: 'tax_period', label: 'Tax Period', type: 'string' },
        { id: 'description', label: 'Description', type: 'string' },
        { id: 'transaction_type', label: 'Type', type: 'string' },
        { id: 'credit_igst', label: 'IGST', type: 'number', format: 'currency' },
        { id: 'credit_cgst', label: 'CGST', type: 'number', format: 'currency' },
        { id: 'credit_sgst', label: 'SGST', type: 'number', format: 'currency' },
        { id: 'credit_total', label: 'Amount Total', type: 'number', format: 'currency' },
        { id: 'balance_igst', label: 'Bal IGST', type: 'number', format: 'currency' },
        { id: 'balance_cgst', label: 'Bal CGST', type: 'number', format: 'currency' },
        { id: 'balance_sgst', label: 'Bal SGST', type: 'number', format: 'currency' },
        { id: 'balance_total', label: 'Balance Total', type: 'number', format: 'currency' },
      ];
      
      return { title: 'Credit Ledger', rows, columns };
    } else if (activeTab === 1) {
      const rows = (cashLedger.data || []).map((item) => ({
        id: item.id,
        sr_no: item.sr_no,
        date_of_deposit: item.date_of_deposit,
        reference_no: item.reference_no,
        tax_period: item.tax_period,
        description: item.description,
        transaction_type: item.transaction_type,
        igst_total_debit: parseFloat(item.igst_total_debit || 0),
        cgst_total_debit: parseFloat(item.cgst_total_debit || 0),
        sgst_total_debit: parseFloat(item.sgst_total_debit || 0),
        cess_total_debit: parseFloat(item.cess_total_debit || 0),
        igst_total_balance: parseFloat(item.igst_total_balance || 0),
        cgst_total_balance: parseFloat(item.cgst_total_balance || 0),
        sgst_total_balance: parseFloat(item.sgst_total_balance || 0),
        cess_total_balance: parseFloat(item.cess_total_balance || 0),
        is_frozen: item.is_frozen,
      }));
      
      const columns = [
        { id: 'sr_no', label: 'Sr.No', type: 'number' },
        { id: 'date_of_deposit', label: 'Date', type: 'date', format: 'date' },
        { id: 'reference_no', label: 'Reference No', type: 'string' },
        { id: 'tax_period', label: 'Tax Period', type: 'string' },
        { id: 'description', label: 'Description', type: 'string' },
        { id: 'transaction_type', label: 'Type', type: 'string' },
        { id: 'igst_total_debit', label: 'IGST Amt', type: 'number', format: 'currency' },
        { id: 'cgst_total_debit', label: 'CGST Amt', type: 'number', format: 'currency' },
        { id: 'sgst_total_debit', label: 'SGST Amt', type: 'number', format: 'currency' },
        { id: 'igst_total_balance', label: 'IGST Bal', type: 'number', format: 'currency' },
        { id: 'cgst_total_balance', label: 'CGST Bal', type: 'number', format: 'currency' },
        { id: 'sgst_total_balance', label: 'SGST Bal', type: 'number', format: 'currency' },
      ];
      
      return { title: 'Cash Ledger', rows, columns };
    } else if (activeTab === 2) {
      const rows = (liabilityLedger.data || []).map((item) => ({
        id: item.id,
        tax_period: item.tax_period,
        gstr3b_igst: parseFloat(item.gstr3b_igst || 0),
        gstr3b_cgst: parseFloat(item.gstr3b_cgst || 0),
        gstr3b_sgst: parseFloat(item.gstr3b_sgst || 0),
        gstr2b_igst: parseFloat(item.gstr2b_igst || 0),
        gstr2b_cgst: parseFloat(item.gstr2b_cgst || 0),
        gstr2b_sgst: parseFloat(item.gstr2b_sgst || 0),
        diff_igst: parseFloat(item.diff_igst || 0),
        diff_cgst: parseFloat(item.diff_cgst || 0),
        diff_sgst: parseFloat(item.diff_sgst || 0),
        cumulative_igst: parseFloat(item.cumulative_igst || 0),
        cumulative_cgst: parseFloat(item.cumulative_cgst || 0),
        cumulative_sgst: parseFloat(item.cumulative_sgst || 0),
        percent_igst: parseFloat(item.percent_igst || 0),
        is_frozen: item.is_frozen,
      }));
      
      const columns = [
        { id: 'tax_period', label: 'Tax Period', type: 'string' },
        { id: 'gstr3b_igst', label: '3B IGST', type: 'number', format: 'currency' },
        { id: 'gstr3b_cgst', label: '3B CGST', type: 'number', format: 'currency' },
        { id: 'gstr3b_sgst', label: '3B SGST', type: 'number', format: 'currency' },
        { id: 'gstr2b_igst', label: '2B IGST', type: 'number', format: 'currency' },
        { id: 'gstr2b_cgst', label: '2B CGST', type: 'number', format: 'currency' },
        { id: 'gstr2b_sgst', label: '2B SGST', type: 'number', format: 'currency' },
        { id: 'diff_igst', label: 'Diff IGST', type: 'number', format: 'currency', color: 'error' },
        { id: 'diff_cgst', label: 'Diff CGST', type: 'number', format: 'currency', color: 'error' },
        { id: 'diff_sgst', label: 'Diff SGST', type: 'number', format: 'currency', color: 'error' },
        { id: 'cumulative_igst', label: 'Cumul IGST', type: 'number', format: 'currency' },
      ];
      
      return { title: 'Liability Ledger', rows, columns };
    }
    
    return { title: '', rows: [], columns: [] };
  };

  const tableData = useMemo(
    () => getTableData(),
    [activeTab, creditLedger.data, cashLedger.data, liabilityLedger.data]
  );
  const strategicChartData = useMemo(
    () => prepareChartData(),
    [activeTab, creditLedger.data, cashLedger.data, liabilityLedger.data]
  );
  const taxBreakdownData = useMemo(
    () => prepareTaxBreakdown(),
    [activeTab, creditLedger.summary, cashLedger.summary, liabilityLedger.summary]
  );

  if (!currentClient || !selectedFinancialYear) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="info">Please select a client and financial year to view ledgers.</Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 3 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3 }}>
        <Typography variant="h4">GST Ledgers</Typography>
        <Box>
          <Tooltip title="Strategic View">
            <IconButton onClick={() => setStrategicViewOpen(true)} color="primary">
              <TrendingUpIcon />
            </IconButton>
          </Tooltip>
          <Tooltip title="Reconciliation">
            <IconButton onClick={handleReconciliation} color="secondary">
              <CompareIcon />
            </IconButton>
          </Tooltip>
          <Tooltip title="Refresh">
            <IconButton onClick={() => fetchLedgerData(currentLedgerType.id)} disabled={loading}>
              <RefreshIcon />
            </IconButton>
          </Tooltip>
          <Button
            startIcon={<UploadIcon />}
            variant="contained"
            onClick={() => setUploadDialogOpen(true)}
            sx={{ ml: 1 }}
          >
            Import {currentLedgerType.label}
          </Button>
          <Tooltip title="Freeze Records">
            <Button
              startIcon={<LockIcon />}
              variant="outlined"
              onClick={handleFreeze}
              sx={{ ml: 1 }}
              disabled={loading}
            >
              Freeze
            </Button>
          </Tooltip>
          <Tooltip title="Delete All Records">
            <IconButton onClick={handleDelete} color="error" disabled={loading}>
              <DeleteIcon />
            </IconButton>
          </Tooltip>
        </Box>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {successMessage && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSuccessMessage(null)}>
          {successMessage}
        </Alert>
      )}

      <Paper sx={{ mb: 3 }}>
        <Tabs value={activeTab} onChange={(e, v) => setActiveTab(v)} variant="fullWidth">
          <Tab label="Credit Ledger" />
          <Tab label="Cash Ledger" />
          <Tab label="Liability Ledger" />
        </Tabs>
      </Paper>

      {renderSummary()}

      <Paper sx={{ p: 2 }}>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}>
            <CircularProgress />
          </Box>
        ) : (
          <DataTable
            title={tableData.title}
            rows={tableData.rows}
            columns={tableData.columns}
            defaultRowsPerPage={50}
            exportFileName={`${currentLedgerType.id}_ledger_${currentClient.name}_${selectedFinancialYear.year}`}
          />
        )}
      </Paper>

      {/* Upload Dialog */}
      <Dialog open={uploadDialogOpen} onClose={() => setUploadDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Import {currentLedgerType.label}</DialogTitle>
        <DialogContent>
          <Box sx={{ pt: 2 }}>
            <Alert severity="info" sx={{ mb: 2 }}>
              {activeTab === 2 
                ? 'Upload Excel file (.xlsx) for Liability Ledger' 
                : 'Upload CSV file for ' + currentLedgerType.label
              }
            </Alert>
            <input
              type="file"
              accept={currentLedgerType.accept}
              onChange={(e) => setUploadFile(e.target.files[0])}
              style={{ width: '100%' }}
            />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setUploadDialogOpen(false)}>Cancel</Button>
          <Button
            onClick={handleUpload}
            variant="contained"
            disabled={!uploadFile || uploading}
            startIcon={uploading && <CircularProgress size={20} />}
          >
            {uploading ? 'Uploading...' : 'Upload'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Strategic View Dialog */}
      <Dialog open={strategicViewOpen} onClose={() => setStrategicViewOpen(false)} maxWidth="xl" fullWidth>
        <DialogTitle>Strategic View - {currentLedgerType.label}</DialogTitle>
        <DialogContent>
          <Box sx={{ pt: 2 }}>
            <Grid container spacing={3}>
              {/* Trend Chart */}
              <Grid item xs={12} md={8}>
                <Paper sx={{ p: 2 }}>
                  <Typography variant="h6" gutterBottom>
                    {activeTab === 0 && 'Credit vs Debit Trend'}
                    {activeTab === 1 && 'Cash Flow Trend'}
                    {activeTab === 2 && 'GSTR-3B vs GSTR-2B Comparison'}
                  </Typography>
                  <ResponsiveContainer width="100%" height={300}>
                    {activeTab === 2 ? (
                      <BarChart data={strategicChartData}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="period" />
                        <YAxis />
                        <RechartsTooltip />
                        <Legend />
                        <Bar dataKey="gstr3b" fill="#8884d8" name="GSTR-3B" />
                        <Bar dataKey="gstr2b" fill="#82ca9d" name="GSTR-2B" />
                        <Bar dataKey="difference" fill="#ff7c7c" name="Difference" />
                      </BarChart>
                    ) : (
                      <LineChart data={strategicChartData}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="period" />
                        <YAxis />
                        <RechartsTooltip />
                        <Legend />
                        {activeTab === 0 ? (
                          <>
                            <Line type="monotone" dataKey="credit" stroke="#82ca9d" name="Credit" />
                            <Line type="monotone" dataKey="debit" stroke="#ff7c7c" name="Debit" />
                          </>
                        ) : (
                          <>
                            <Line type="monotone" dataKey="deposits" stroke="#82ca9d" name="Deposits" />
                            <Line type="monotone" dataKey="debits" stroke="#ff7c7c" name="Debits" />
                          </>
                        )}
                      </LineChart>
                    )}
                  </ResponsiveContainer>
                </Paper>
              </Grid>

              {/* Tax Breakdown Pie Chart */}
              <Grid item xs={12} md={4}>
                <Paper sx={{ p: 2 }}>
                  <Typography variant="h6" gutterBottom>Tax Component Breakdown</Typography>
                  <ResponsiveContainer width="100%" height={300}>
                    <PieChart>
                      <Pie
                        data={taxBreakdownData}
                        cx="50%"
                        cy="50%"
                        labelLine={false}
                        label={(entry) => `${entry.name}: ₹${(entry.value / 1000).toFixed(0)}K`}
                        outerRadius={80}
                        fill="#8884d8"
                        dataKey="value"
                      >
                        {taxBreakdownData.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                        ))}
                      </Pie>
                      <RechartsTooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </Paper>
              </Grid>

              {/* Cumulative Area Chart for Liability */}
              {activeTab === 2 && (
                <Grid item xs={12}>
                  <Paper sx={{ p: 2 }}>
                    <Typography variant="h6" gutterBottom>Cumulative Liability Trend</Typography>
                    <ResponsiveContainer width="100%" height={250}>
                      <AreaChart data={liabilityLedger.data || []}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="tax_period" />
                        <YAxis />
                        <RechartsTooltip />
                        <Legend />
                        <Area type="monotone" dataKey="cumulative_igst" stackId="1" stroke="#8884d8" fill="#8884d8" name="Cumulative IGST" />
                        <Area type="monotone" dataKey="cumulative_cgst" stackId="1" stroke="#82ca9d" fill="#82ca9d" name="Cumulative CGST" />
                        <Area type="monotone" dataKey="cumulative_sgst" stackId="1" stroke="#ffc658" fill="#ffc658" name="Cumulative SGST" />
                      </AreaChart>
                    </ResponsiveContainer>
                  </Paper>
                </Grid>
              )}

              {/* Key Insights */}
              <Grid item xs={12}>
                <Paper sx={{ p: 2, bgcolor: 'info.lighter' }}>
                  <Typography variant="h6" gutterBottom>Key Insights</Typography>
                  <Grid container spacing={2}>
                    <Grid item xs={12} md={4}>
                      <Typography variant="body2">
                        <strong>Total Records:</strong>{' '}
                        {activeTab === 0 && (creditLedger.summary?.totalRecords || 0)}
                        {activeTab === 1 && (cashLedger.summary?.totalRecords || 0)}
                        {activeTab === 2 && (liabilityLedger.summary?.totalRecords || 0)}
                      </Typography>
                    </Grid>
                    <Grid item xs={12} md={4}>
                      <Typography variant="body2">
                        <strong>Average per Period:</strong> ₹
                        {activeTab === 0 && (((creditLedger.summary?.totalCredit?.total || 0) / (creditLedger.summary?.totalRecords || 1)).toFixed(2))}
                        {activeTab === 1 && (((cashLedger.summary?.totalDeposits?.igst || 0) + (cashLedger.summary?.totalDeposits?.cgst || 0)) / (cashLedger.summary?.totalRecords || 1)).toFixed(2)}
                        {activeTab === 2 && (((liabilityLedger.summary?.totalGstr3b?.igst || 0) + (liabilityLedger.summary?.totalGstr3b?.cgst || 0)) / (liabilityLedger.summary?.totalRecords || 1)).toFixed(2)}
                      </Typography>
                    </Grid>
                    <Grid item xs={12} md={4}>
                      <Typography variant="body2">
                        <strong>Last Updated:</strong> {new Date().toLocaleDateString('en-IN')}
                      </Typography>
                    </Grid>
                  </Grid>
                </Paper>
              </Grid>
            </Grid>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setStrategicViewOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>

      {/* Reconciliation Dialog */}
      <Dialog open={reconDialogOpen} onClose={() => setReconDialogOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>Reconciliation Results</DialogTitle>
        <DialogContent>
          <Box sx={{ pt: 2 }}>
            {reconResults.length === 0 ? (
              <Alert severity="info">No reconciliation data available</Alert>
            ) : (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell><strong>Period</strong></TableCell>
                      {activeTab === 0 ? (
                        <>
                          <TableCell align="right"><strong>Credit Amount</strong></TableCell>
                          <TableCell align="right"><strong>Liability Amount</strong></TableCell>
                          <TableCell align="right"><strong>Difference</strong></TableCell>
                          <TableCell><strong>Status</strong></TableCell>
                        </>
                      ) : (
                        <>
                          <TableCell align="right"><strong>Deposits</strong></TableCell>
                          <TableCell align="right"><strong>Debits</strong></TableCell>
                          <TableCell align="right"><strong>Net Cash</strong></TableCell>
                          <TableCell><strong>Status</strong></TableCell>
                        </>
                      )}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {reconResults.map((row, index) => (
                      <TableRow key={index}>
                        <TableCell>{row.period}</TableCell>
                        {activeTab === 0 ? (
                          <>
                            <TableCell align="right">₹{row.creditAmount?.toLocaleString('en-IN')}</TableCell>
                            <TableCell align="right">₹{row.liabilityAmount?.toLocaleString('en-IN')}</TableCell>
                            <TableCell align="right" sx={{ color: row.difference > 0 ? 'success.main' : 'error.main' }}>
                              ₹{row.difference?.toLocaleString('en-IN')}
                            </TableCell>
                            <TableCell>
                              <Chip 
                                label={row.status} 
                                size="small" 
                                color={row.status === 'Matched' ? 'success' : 'error'} 
                              />
                            </TableCell>
                          </>
                        ) : (
                          <>
                            <TableCell align="right">₹{row.deposits?.toLocaleString('en-IN')}</TableCell>
                            <TableCell align="right">₹{row.debits?.toLocaleString('en-IN')}</TableCell>
                            <TableCell align="right" sx={{ color: row.netCash > 0 ? 'success.main' : 'error.main' }}>
                              ₹{row.netCash?.toLocaleString('en-IN')}
                            </TableCell>
                            <TableCell>
                              <Chip 
                                label={row.status} 
                                size="small" 
                                color={row.status === 'Surplus' ? 'success' : 'warning'} 
                              />
                            </TableCell>
                          </>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReconDialogOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default LedgersPage;
