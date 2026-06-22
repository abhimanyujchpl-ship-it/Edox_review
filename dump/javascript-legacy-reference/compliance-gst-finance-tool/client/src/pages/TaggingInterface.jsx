import React, { useState, useEffect, useMemo } from 'react';
import {
  Box,
  Paper,
  Typography,
  Button,
  Grid,
  Card,
  CardContent,
  Chip,
  IconButton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Tabs,
  Tab,
  Alert,
  CircularProgress,
  Tooltip,
  LinearProgress,
  Divider,
  TextField,
  InputAdornment,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
} from '@mui/material';
import {
  AutoFixHigh as AutoTagIcon,
  CheckCircle as ConfirmIcon,
  Cancel as RejectIcon,
  Link as LinkIcon,
  LinkOff as UnlinkIcon,
  Search as SearchIcon,
  Refresh as RefreshIcon,
  ThumbUp as ThumbUpIcon,
  ThumbDown as ThumbDownIcon,
  FilterList as FilterIcon,
} from '@mui/icons-material';
import { useWorkspace } from '../context/WorkspaceContext';
import api from '../services/api';
import { formatDisplayDate } from '../utils/formatDate';
import { formatReturnPeriodMMMYY } from '../utils/dateUtils';
import toast from 'react-hot-toast';

function TabPanel({ children, value, index, ...other }) {
  return (
    <div role="tabpanel" hidden={value !== index} {...other}>
      {value === index && <Box sx={{ py: 2 }}>{children}</Box>}
    </div>
  );
}

function TaggingInterface() {
  const { selectedClient, selectedFinancialYear } = useWorkspace();
  const selectedClientId = selectedClient?.id;
  const selectedFinancialYearId = selectedFinancialYear?.id;
  const [tabValue, setTabValue] = useState(0);
  const [loading, setLoading] = useState(false);
  const [autoTagging, setAutoTagging] = useState(false);
  
  // GSTR-1 to Books state
  const [gstr1Summary, setGstr1Summary] = useState(null);
  const [gstr1Pending, setGstr1Pending] = useState([]);
  const [gstr1Untagged, setGstr1Untagged] = useState({ gstr1: [], books: [] });
  const [gstr1All, setGstr1All] = useState([]);
  
  // GSTR-2B to Purchases state
  const [gstr2bSummary, setGstr2bSummary] = useState(null);
  const [gstr2bPending, setGstr2bPending] = useState([]);
  const [gstr2bUntagged, setGstr2bUntagged] = useState({ gstr2b: [], books: [] });
  const [gstr2bAll, setGstr2bAll] = useState([]);

  // E-Invoice to Books Sales state
  const [einvoiceSummary, setEinvoiceSummary] = useState(null);
  const [einvoicePending, setEinvoicePending] = useState([]);
  const [einvoiceUntagged, setEinvoiceUntagged] = useState({ einvoice: [], books: [] });
  
  // B2C Reconciliation state
  const [b2cSummary, setB2cSummary] = useState(null);
  const [b2cDetailed, setB2cDetailed] = useState([]);
  
  // All Transactions tab state
  const [allTransactionsFilter, setAllTransactionsFilter] = useState('all');
  const [allTransactionsSearch, setAllTransactionsSearch] = useState('');
  
  // Manual tagging dialog
  const [manualTagDialog, setManualTagDialog] = useState({ open: false, type: null, source: null });
  const [selectedForTag, setSelectedForTag] = useState({ source: null, target: null });
  const [searchTerm, setSearchTerm] = useState('');
  
  useEffect(() => {
    if (selectedClientId && selectedFinancialYearId) {
      loadData();
    }
  }, [selectedClientId, selectedFinancialYearId, tabValue]);

  const loadData = async () => {
    setLoading(true);
    try {
      if (tabValue === 0) {
        await loadGstr1Data();
      } else if (tabValue === 1) {
        await loadGstr2bData();
      } else if (tabValue === 2) {
        await loadEinvoiceData();
      } else if (tabValue === 3) {
        await loadB2cData();
      } else if (tabValue === 4) {
        await loadAllGstr1Transactions();
      } else if (tabValue === 5) {
        await loadAllGstr2bTransactions();
      }
    } catch (error) {
      console.error('Load data error:', error);
    } finally {
      setLoading(false);
    }
  };

  const loadGstr1Data = async () => {
    const [summaryRes, pendingRes, untaggedGstr1, untaggedBooks] = await Promise.all([
      api.get(`/tagging/gstr1-books/summary/${selectedClientId}?financialYearId=${selectedFinancialYearId}`),
      api.get(`/tagging/gstr1-books/pending/${selectedClientId}?financialYearId=${selectedFinancialYearId}`),
      api.get(`/tagging/gstr1-books/untagged/${selectedClientId}?financialYearId=${selectedFinancialYearId}&source=gstr1`),
      api.get(`/tagging/gstr1-books/untagged/${selectedClientId}?financialYearId=${selectedFinancialYearId}&source=books`),
    ]);
    
    setGstr1Summary(summaryRes.data.data);
    setGstr1Pending(pendingRes.data.data.pendingTags || []);
    setGstr1Untagged({ gstr1: untaggedGstr1.data.data.records, books: untaggedBooks.data.data.records });
  };
  
  const loadAllGstr1Transactions = async () => {
    const res = await api.get(`/tagging/gstr1-books/all/${selectedClientId}?financialYearId=${selectedFinancialYearId}`);
    setGstr1All(res.data.data.records || []);
  };
  
  const loadAllGstr2bTransactions = async () => {
    const res = await api.get(`/tagging/gstr2b-purchases/all/${selectedClientId}?financialYearId=${selectedFinancialYearId}`);
    setGstr2bAll(res.data.data.records || []);
  };

  const loadGstr2bData = async () => {
    const [summaryRes, pendingRes, untaggedGstr2b, untaggedBooks] = await Promise.all([
      api.get(`/tagging/gstr2b-purchases/summary/${selectedClientId}?financialYearId=${selectedFinancialYearId}`),
      api.get(`/tagging/gstr2b-purchases/pending/${selectedClientId}?financialYearId=${selectedFinancialYearId}`),
      api.get(`/tagging/gstr2b-purchases/untagged/${selectedClientId}?financialYearId=${selectedFinancialYearId}&source=gstr2b`),
      api.get(`/tagging/gstr2b-purchases/untagged/${selectedClientId}?financialYearId=${selectedFinancialYearId}&source=books`),
    ]);
    
    setGstr2bSummary(summaryRes.data.data);
    setGstr2bPending(pendingRes.data.data.pendingTags || []);
    setGstr2bUntagged({ gstr2b: untaggedGstr2b.data.data.records, books: untaggedBooks.data.data.records });
  };

  const loadEinvoiceData = async () => {
    const [summaryRes, pendingRes, untaggedEinvoice, untaggedBooks] = await Promise.all([
      api.get(`/tagging/einvoice-books/summary/${selectedClientId}?financialYearId=${selectedFinancialYearId}`),
      api.get(`/tagging/einvoice-books/pending/${selectedClientId}?financialYearId=${selectedFinancialYearId}`),
      api.get(`/tagging/einvoice-books/untagged/${selectedClientId}?financialYearId=${selectedFinancialYearId}&source=einvoice`),
      api.get(`/tagging/einvoice-books/untagged/${selectedClientId}?financialYearId=${selectedFinancialYearId}&source=books`),
    ]);

    setEinvoiceSummary(summaryRes.data.data);
    setEinvoicePending(pendingRes.data.data.pendingTags || []);
    setEinvoiceUntagged({ einvoice: untaggedEinvoice.data.data.records, books: untaggedBooks.data.data.records });
  };

  const loadB2cData = async () => {
    const [summaryRes, detailedRes] = await Promise.all([
      api.get(`/tagging/b2c/summary/${selectedClientId}?financialYearId=${selectedFinancialYearId}`),
      api.get(`/tagging/b2c/detailed/${selectedClientId}?financialYearId=${selectedFinancialYearId}`),
    ]);
    
    setB2cSummary(summaryRes.data.data);
    setB2cDetailed(detailedRes.data.data.records || []);
  };

  const handleAutoTag = async (type) => {
    setAutoTagging(true);
    try {
      const endpoint = type === 'gstr1'
        ? `/tagging/gstr1-books/auto-tag/${selectedClientId}`
        : type === 'gstr2b'
          ? `/tagging/gstr2b-purchases/auto-tag/${selectedClientId}`
          : `/tagging/einvoice-books/auto-tag/${selectedClientId}`;
      
      const res = await api.post(endpoint, { financialYearId: selectedFinancialYearId });
      
      if (res.data.success) {
        toast.success(`Auto-tagging complete: ${res.data.data.exactMatches} exact, ${res.data.data.partialMatches} partial, ${res.data.data.unmatched} unmatched`);
        loadData();
      }
    } catch (error) {
      console.error('Auto-tag error:', error);
      toast.error(error.response?.data?.message || 'Auto-tagging failed. Please try again.');
    } finally {
      setAutoTagging(false);
    }
  };

  const handleConfirmTag = async (tagId, type, confirm) => {
    try {
      const endpoint = type === 'gstr1'
        ? `/tagging/gstr1-books/${tagId}/confirm`
        : type === 'gstr2b'
          ? `/tagging/gstr2b-purchases/${tagId}/confirm`
          : `/tagging/einvoice-books/${tagId}/confirm`;
      
      await api.patch(endpoint, { confirm });
      loadData();
    } catch (error) {
      console.error('Confirm tag error:', error);
    }
  };

  const handleManualTag = async () => {
    if (!selectedForTag.source || !selectedForTag.target) return;
    
    try {
      const { type } = manualTagDialog;
      const endpoint = type === 'gstr1'
        ? '/tagging/gstr1-books/manual'
        : type === 'gstr2b'
          ? '/tagging/gstr2b-purchases/manual'
          : '/tagging/einvoice-books/manual';
      
      const body = type === 'gstr1'
        ? { clientId: selectedClientId, financialYearId: selectedFinancialYearId, gstr1Id: selectedForTag.source, booksSalesId: selectedForTag.target }
        : type === 'gstr2b'
          ? { clientId: selectedClientId, financialYearId: selectedFinancialYearId, gstr2bId: selectedForTag.source, booksPurchasesId: selectedForTag.target }
          : { clientId: selectedClientId, financialYearId: selectedFinancialYearId, einvoiceId: selectedForTag.source, booksSalesId: selectedForTag.target };
      
      await api.post(endpoint, body);
      setManualTagDialog({ open: false, type: null, source: null });
      setSelectedForTag({ source: null, target: null });
      loadData();
    } catch (error) {
      console.error('Manual tag error:', error);
    }
  };

  const formatCurrency = (value) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
    }).format(value || 0);
  };

  const formatDate = (date) => {
    return formatDisplayDate(date);
  };

  // Compute status label and color
  const getStatusConfig = (row) => {
    if (row.is_confirmed === true || row.match_type === 'exact') {
      return { label: 'Matched', color: 'success' };
    }
    if (row.match_type === 'partial' && row.match_score >= 80) {
      if (row.is_confirmed === false) return { label: 'Rejected', color: 'error' };
      return { label: `${row.match_score}% Match`, color: 'warning' };
    }
    if (row.match_type === 'manual') {
      return { label: 'Manual Tag', color: 'info' };
    }
    if (row.source === 'books' || (!row.gstr1_id && row.books_id)) {
      return { label: 'Missing in GST', color: 'error' };
    }
    if (row.gstr1_id && !row.books_id) {
      return { label: 'Missing in Books', color: 'warning' };
    }
    return { label: 'Untagged', color: 'default' };
  };
  
  // Filter transactions for All Transactions view
  const getFilteredAllTransactions = (data, type) => {
    let filtered = data;
    
    // Filter by status
    if (allTransactionsFilter !== 'all') {
      filtered = data.filter(row => {
        const status = getStatusConfig(row);
        switch (allTransactionsFilter) {
          case 'matched': return status.label === 'Matched' || status.label === 'Manual Tag';
          case 'pending': return status.label.includes('Match') && status.color === 'warning';
          case 'missing_gst': return status.label === 'Missing in GST';
          case 'missing_books': return status.label === 'Missing in Books';
          case 'untagged': return status.label === 'Untagged';
          default: return true;
        }
      });
    }
    
    // Filter by search
    if (allTransactionsSearch) {
      const search = allTransactionsSearch.toLowerCase();
      filtered = filtered.filter(row => 
        row.gstr1_invoice?.toLowerCase().includes(search) ||
        row.books_invoice?.toLowerCase().includes(search) ||
        row.gstr1_party?.toLowerCase().includes(search) ||
        row.books_party?.toLowerCase().includes(search) ||
        row.gstr1_gstin?.toLowerCase().includes(search) ||
        row.books_gstin?.toLowerCase().includes(search) ||
        row.gstr2b_invoice?.toLowerCase().includes(search) ||
        row.gstr2b_party?.toLowerCase().includes(search) ||
        row.gstr2b_gstin?.toLowerCase().includes(search)
      );
    }
    
    return filtered;
  };
  
  // Compute summary counts for All Transactions
  const getAllTransactionsSummary = (data) => {
    const summary = { matched: 0, pending: 0, missingGst: 0, missingBooks: 0, untagged: 0, total: data.length };
    data.forEach(row => {
      const status = getStatusConfig(row);
      if (status.label === 'Matched' || status.label === 'Manual Tag') summary.matched++;
      else if (status.label.includes('Match') && status.color === 'warning') summary.pending++;
      else if (status.label === 'Missing in GST') summary.missingGst++;
      else if (status.label === 'Missing in Books') summary.missingBooks++;
      else summary.untagged++;
    });
    return summary;
  };
  
  // Render B2C Reconciliation View
  const renderB2cView = () => {
    if (!b2cSummary) {
      return (
        <Alert severity="info">
          No B2C data available. Upload GSTR-1 data with B2C transactions and Books sales data (without GSTIN) to see reconciliation.
        </Alert>
      );
    }
    
    const formatCurrency = (value) => {
      const num = parseFloat(value || 0);
      return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(num);
    };
    
    const { b2cs, b2cl, books, variance } = b2cSummary;
    
    return (
      <Box>
        {/* B2C Summary Cards */}
        <Typography variant="h6" gutterBottom>B2C Reconciliation Summary</Typography>
        <Typography variant="body2" color="textSecondary" sx={{ mb: 2 }}>
          Comparing GSTR-1 B2C (B2CS + B2CL) with Books B2C Sales (transactions without GSTIN)
        </Typography>
        
        <Grid container spacing={2} sx={{ mb: 3 }}>
          <Grid item xs={12} md={3}>
            <Card>
              <CardContent>
                <Typography variant="caption" color="textSecondary">GSTR-1 B2CS (Aggregated)</Typography>
                <Typography variant="h6">{formatCurrency(b2cs.gstr1Total.taxable)}</Typography>
                <Typography variant="caption" color="textSecondary">Tax: {formatCurrency(b2cs.gstr1Total.tax)}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={3}>
            <Card>
              <CardContent>
                <Typography variant="caption" color="textSecondary">GSTR-1 B2CL (Large)</Typography>
                <Typography variant="h6">{formatCurrency(b2cl.gstr1Total.taxable)}</Typography>
                <Typography variant="caption" color="textSecondary">Tax: {formatCurrency(b2cl.gstr1Total.tax)} | {b2cl.gstr1.length} invoices</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={3}>
            <Card>
              <CardContent>
                <Typography variant="caption" color="textSecondary">Books B2C Sales</Typography>
                <Typography variant="h6">{formatCurrency(books.total.taxable)}</Typography>
                <Typography variant="caption" color="textSecondary">Tax: {formatCurrency(books.total.tax)} | {books.total.invoices} invoices</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={3}>
            <Card sx={{ bgcolor: Math.abs(variance.taxable) < 1 ? 'success.light' : 'warning.light' }}>
              <CardContent>
                <Typography variant="caption" color="textSecondary">Variance (GSTR-1 - Books)</Typography>
                <Typography variant="h6" color={variance.taxable >= 0 ? 'error.main' : 'success.main'}>
                  {formatCurrency(variance.taxable)}
                </Typography>
                <Typography variant="caption" color="textSecondary">Tax Diff: {formatCurrency(variance.tax)}</Typography>
              </CardContent>
            </Card>
          </Grid>
        </Grid>
        
        <Divider sx={{ my: 3 }} />
        
        {/* Detailed Comparison by POS */}
        <Typography variant="h6" gutterBottom>Comparison by Place of Supply</Typography>
        
        <TableContainer component={Paper} sx={{ maxHeight: 500 }}>
          <Table stickyHeader size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 'bold', bgcolor: 'grey.100' }}>Place of Supply</TableCell>
                <TableCell colSpan={4} align="center" sx={{ fontWeight: 'bold', bgcolor: 'primary.50' }}>GSTR-1</TableCell>
                <TableCell colSpan={4} align="center" sx={{ fontWeight: 'bold', bgcolor: 'secondary.50' }}>Books</TableCell>
                <TableCell colSpan={2} align="center" sx={{ fontWeight: 'bold', bgcolor: 'warning.50' }}>Difference</TableCell>
                <TableCell sx={{ fontWeight: 'bold', bgcolor: 'grey.100' }}>Status</TableCell>
              </TableRow>
              <TableRow>
                <TableCell sx={{ top: 37, bgcolor: 'grey.50' }}></TableCell>
                <TableCell sx={{ top: 37, bgcolor: 'primary.50' }}>Taxable</TableCell>
                <TableCell sx={{ top: 37, bgcolor: 'primary.50' }}>IGST</TableCell>
                <TableCell sx={{ top: 37, bgcolor: 'primary.50' }}>CGST</TableCell>
                <TableCell sx={{ top: 37, bgcolor: 'primary.50' }}>SGST</TableCell>
                <TableCell sx={{ top: 37, bgcolor: 'secondary.50' }}>Taxable</TableCell>
                <TableCell sx={{ top: 37, bgcolor: 'secondary.50' }}>IGST</TableCell>
                <TableCell sx={{ top: 37, bgcolor: 'secondary.50' }}>CGST</TableCell>
                <TableCell sx={{ top: 37, bgcolor: 'secondary.50' }}>SGST</TableCell>
                <TableCell sx={{ top: 37, bgcolor: 'warning.50' }}>Taxable</TableCell>
                <TableCell sx={{ top: 37, bgcolor: 'warning.50' }}>Tax Total</TableCell>
                <TableCell sx={{ top: 37, bgcolor: 'grey.50' }}></TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {b2cDetailed.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={13} align="center">No data available</TableCell>
                </TableRow>
              ) : (
                b2cDetailed.map((row, idx) => (
                  <TableRow key={idx} hover sx={{ bgcolor: row.status === 'matched' ? 'success.50' : 'inherit' }}>
                    <TableCell sx={{ fontWeight: 'medium' }}>{row.pos || 'Unknown'}</TableCell>
                    <TableCell align="right">{formatCurrency(row.gstr1_taxable)}</TableCell>
                    <TableCell align="right">{formatCurrency(row.gstr1_igst)}</TableCell>
                    <TableCell align="right">{formatCurrency(row.gstr1_cgst)}</TableCell>
                    <TableCell align="right">{formatCurrency(row.gstr1_sgst)}</TableCell>
                    <TableCell align="right">{formatCurrency(row.books_taxable)}</TableCell>
                    <TableCell align="right">{formatCurrency(row.books_igst)}</TableCell>
                    <TableCell align="right">{formatCurrency(row.books_cgst)}</TableCell>
                    <TableCell align="right">{formatCurrency(row.books_sgst)}</TableCell>
                    <TableCell align="right" sx={{ color: row.diff_taxable > 0 ? 'error.main' : row.diff_taxable < 0 ? 'success.main' : 'inherit' }}>
                      {formatCurrency(row.diff_taxable)}
                    </TableCell>
                    <TableCell align="right" sx={{ color: row.diff_total > 0 ? 'error.main' : row.diff_total < 0 ? 'success.main' : 'inherit' }}>
                      {formatCurrency(row.diff_total)}
                    </TableCell>
                    <TableCell>
                      <Chip 
                        label={row.status === 'matched' ? 'Matched' : 'Variance'} 
                        size="small" 
                        color={row.status === 'matched' ? 'success' : 'warning'}
                      />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableContainer>
        
        <Divider sx={{ my: 3 }} />
        
        {/* B2CL Individual Invoices if any */}
        {b2cl.gstr1.length > 0 && (
          <>
            <Typography variant="h6" gutterBottom>B2CL Invoices (Large Inter-state &gt; ₹2.5L)</Typography>
            <TableContainer component={Paper} sx={{ maxHeight: 400 }}>
              <Table stickyHeader size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Invoice No</TableCell>
                    <TableCell>Date</TableCell>
                    <TableCell>POS</TableCell>
                    <TableCell align="right">Taxable</TableCell>
                    <TableCell align="right">IGST</TableCell>
                    <TableCell align="right">Total</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {b2cl.gstr1.map((inv, idx) => (
                    <TableRow key={idx} hover>
                      <TableCell>{inv.invoice_number}</TableCell>
                      <TableCell>{formatDisplayDate(inv.invoice_date)}</TableCell>
                      <TableCell>{inv.place_of_supply}</TableCell>
                      <TableCell align="right">{formatCurrency(inv.taxable_value)}</TableCell>
                      <TableCell align="right">{formatCurrency(inv.igst)}</TableCell>
                      <TableCell align="right">{formatCurrency(parseFloat(inv.taxable_value || 0) + parseFloat(inv.igst || 0))}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </>
        )}
      </Box>
    );
  };
  
  // Render All Transactions comprehensive table
  const renderAllTransactionsView = (data, type) => {
    const filtered = getFilteredAllTransactions(data, type);
    const summary = getAllTransactionsSummary(data);
    const isSales = type === 'sales';
    
    return (
      <Box>
        {/* Summary Cards */}
        <Grid container spacing={2} sx={{ mb: 3 }}>
          <Grid item xs={6} md={2.4}>
            <Card sx={{ cursor: 'pointer', bgcolor: allTransactionsFilter === 'matched' ? 'success.light' : 'background.paper' }}
              onClick={() => setAllTransactionsFilter(allTransactionsFilter === 'matched' ? 'all' : 'matched')}>
              <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Typography variant="caption" color="textSecondary">Matched</Typography>
                <Typography variant="h5" color="success.main">{summary.matched}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={6} md={2.4}>
            <Card sx={{ cursor: 'pointer', bgcolor: allTransactionsFilter === 'pending' ? 'warning.light' : 'background.paper' }}
              onClick={() => setAllTransactionsFilter(allTransactionsFilter === 'pending' ? 'all' : 'pending')}>
              <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Typography variant="caption" color="textSecondary">Pending Review</Typography>
                <Typography variant="h5" color="warning.main">{summary.pending}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={6} md={2.4}>
            <Card sx={{ cursor: 'pointer', bgcolor: allTransactionsFilter === 'missing_gst' ? 'error.light' : 'background.paper' }}
              onClick={() => setAllTransactionsFilter(allTransactionsFilter === 'missing_gst' ? 'all' : 'missing_gst')}>
              <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Typography variant="caption" color="textSecondary">Missing in GST</Typography>
                <Typography variant="h5" color="error.main">{summary.missingGst}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={6} md={2.4}>
            <Card sx={{ cursor: 'pointer', bgcolor: allTransactionsFilter === 'missing_books' ? 'warning.light' : 'background.paper' }}
              onClick={() => setAllTransactionsFilter(allTransactionsFilter === 'missing_books' ? 'all' : 'missing_books')}>
              <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Typography variant="caption" color="textSecondary">Missing in Books</Typography>
                <Typography variant="h5" color="warning.dark">{summary.missingBooks}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={6} md={2.4}>
            <Card sx={{ cursor: 'pointer', bgcolor: allTransactionsFilter === 'all' ? 'primary.light' : 'background.paper' }}
              onClick={() => setAllTransactionsFilter('all')}>
              <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Typography variant="caption" color="textSecondary">Total</Typography>
                <Typography variant="h5">{summary.total}</Typography>
              </CardContent>
            </Card>
          </Grid>
        </Grid>
        
        {/* Search */}
        <Box sx={{ display: 'flex', gap: 2, mb: 2, alignItems: 'center' }}>
          <TextField
            size="small"
            placeholder="Search invoice, party, GSTIN..."
            value={allTransactionsSearch}
            onChange={(e) => setAllTransactionsSearch(e.target.value)}
            sx={{ width: 300 }}
            InputProps={{
              startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>
            }}
          />
          <Typography variant="body2" color="textSecondary">
            Showing {filtered.length} of {data.length} records
          </Typography>
        </Box>
        
        {/* Comprehensive Table */}
        <TableContainer component={Paper} sx={{ maxHeight: 'calc(100vh - 450px)' }}>
          <Table size="small" stickyHeader sx={{ 
            '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.75rem', whiteSpace: 'nowrap' },
            '& .MuiTableCell-head': { fontWeight: 600, bgcolor: 'grey.100', position: 'sticky', top: 0, zIndex: 2 }
          }}>
            <TableHead>
              <TableRow>
                <TableCell sx={{ minWidth: 80, position: 'sticky', left: 0, zIndex: 3, bgcolor: 'grey.100' }}>Status</TableCell>
                <TableCell sx={{ minWidth: 50 }}>Period</TableCell>
                <TableCell colSpan={7} align="center" sx={{ bgcolor: 'primary.50', borderLeft: '2px solid', borderColor: 'primary.main' }}>
                  {isSales ? 'As per GSTR-1' : 'As per GSTR-2B'}
                </TableCell>
                <TableCell colSpan={7} align="center" sx={{ bgcolor: 'success.50', borderLeft: '2px solid', borderColor: 'success.main' }}>
                  As per Books
                </TableCell>
                <TableCell colSpan={5} align="center" sx={{ bgcolor: 'warning.50', borderLeft: '2px solid', borderColor: 'warning.main' }}>
                  Difference
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell sx={{ position: 'sticky', left: 0, zIndex: 3, bgcolor: 'grey.100' }}></TableCell>
                <TableCell></TableCell>
                {/* GST Columns */}
                <TableCell sx={{ borderLeft: '2px solid', borderColor: 'primary.main' }}>Invoice No</TableCell>
                <TableCell>GSTIN</TableCell>
                <TableCell>Party Name</TableCell>
                <TableCell align="right">Taxable</TableCell>
                <TableCell align="right">IGST</TableCell>
                <TableCell align="right">CGST</TableCell>
                <TableCell align="right">SGST</TableCell>
                {/* Books Columns */}
                <TableCell sx={{ borderLeft: '2px solid', borderColor: 'success.main' }}>Invoice No</TableCell>
                <TableCell>GSTIN</TableCell>
                <TableCell>Party Name</TableCell>
                <TableCell align="right">Taxable</TableCell>
                <TableCell align="right">IGST</TableCell>
                <TableCell align="right">CGST</TableCell>
                <TableCell align="right">SGST</TableCell>
                {/* Difference Columns */}
                <TableCell align="right" sx={{ borderLeft: '2px solid', borderColor: 'warning.main' }}>Taxable</TableCell>
                <TableCell align="right">IGST</TableCell>
                <TableCell align="right">CGST</TableCell>
                <TableCell align="right">SGST</TableCell>
                <TableCell align="right">Total</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={22} align="center" sx={{ py: 4 }}>
                    <Typography color="textSecondary">No transactions found</Typography>
                  </TableCell>
                </TableRow>
              ) : (
                filtered.slice(0, 500).map((row) => {
                  const status = getStatusConfig(row);
                  const gstTaxable = isSales ? parseFloat(row.gstr1_taxable || 0) : parseFloat(row.gstr2b_taxable || 0);
                  const gstIgst = isSales ? parseFloat(row.gstr1_igst || 0) : parseFloat(row.gstr2b_igst || 0);
                  const gstCgst = isSales ? parseFloat(row.gstr1_cgst || 0) : parseFloat(row.gstr2b_cgst || 0);
                  const gstSgst = isSales ? parseFloat(row.gstr1_sgst || 0) : parseFloat(row.gstr2b_sgst || 0);
                  const booksTaxable = parseFloat(row.books_taxable || 0);
                  const booksIgst = parseFloat(row.books_igst || 0);
                  const booksCgst = parseFloat(row.books_cgst || 0);
                  const booksSgst = parseFloat(row.books_sgst || 0);
                  const diffTaxable = gstTaxable - booksTaxable;
                  const diffIgst = gstIgst - booksIgst;
                  const diffCgst = gstCgst - booksCgst;
                  const diffSgst = gstSgst - booksSgst;
                  const diffTotal = diffTaxable + diffIgst + diffCgst + diffSgst;
                  
                  return (
                    <TableRow key={row.id} hover>
                      <TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 1 }}>
                        <Chip label={status.label} size="small" color={status.color} sx={{ height: 20, fontSize: '0.65rem' }} />
                      </TableCell>
                      <TableCell>{formatReturnPeriodMMMYY(row.return_period)}</TableCell>
                      {/* GST Data */}
                      <TableCell sx={{ borderLeft: '2px solid', borderColor: 'primary.main' }}>
                        {isSales ? row.gstr1_invoice : row.gstr2b_invoice || '-'}
                      </TableCell>
                      <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.7rem' }}>
                        {isSales ? row.gstr1_gstin : row.gstr2b_gstin || '-'}
                      </TableCell>
                      <TableCell sx={{ maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {isSales ? row.gstr1_party : row.gstr2b_party || '-'}
                      </TableCell>
                      <TableCell align="right">{gstTaxable ? formatCurrency(gstTaxable) : '-'}</TableCell>
                      <TableCell align="right">{gstIgst ? formatCurrency(gstIgst) : '-'}</TableCell>
                      <TableCell align="right">{gstCgst ? formatCurrency(gstCgst) : '-'}</TableCell>
                      <TableCell align="right">{gstSgst ? formatCurrency(gstSgst) : '-'}</TableCell>
                      {/* Books Data */}
                      <TableCell sx={{ borderLeft: '2px solid', borderColor: 'success.main' }}>{row.books_invoice || '-'}</TableCell>
                      <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.7rem' }}>{row.books_gstin || '-'}</TableCell>
                      <TableCell sx={{ maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.books_party || '-'}</TableCell>
                      <TableCell align="right">{booksTaxable ? formatCurrency(booksTaxable) : '-'}</TableCell>
                      <TableCell align="right">{booksIgst ? formatCurrency(booksIgst) : '-'}</TableCell>
                      <TableCell align="right">{booksCgst ? formatCurrency(booksCgst) : '-'}</TableCell>
                      <TableCell align="right">{booksSgst ? formatCurrency(booksSgst) : '-'}</TableCell>
                      {/* Difference */}
                      <TableCell align="right" sx={{ borderLeft: '2px solid', borderColor: 'warning.main', color: diffTaxable !== 0 ? 'error.main' : 'inherit' }}>
                        {diffTaxable !== 0 ? formatCurrency(diffTaxable) : '-'}
                      </TableCell>
                      <TableCell align="right" sx={{ color: diffIgst !== 0 ? 'error.main' : 'inherit' }}>
                        {diffIgst !== 0 ? formatCurrency(diffIgst) : '-'}
                      </TableCell>
                      <TableCell align="right" sx={{ color: diffCgst !== 0 ? 'error.main' : 'inherit' }}>
                        {diffCgst !== 0 ? formatCurrency(diffCgst) : '-'}
                      </TableCell>
                      <TableCell align="right" sx={{ color: diffSgst !== 0 ? 'error.main' : 'inherit' }}>
                        {diffSgst !== 0 ? formatCurrency(diffSgst) : '-'}
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 'bold', color: diffTotal !== 0 ? 'error.main' : 'success.main' }}>
                        {diffTotal !== 0 ? formatCurrency(diffTotal) : '✓'}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </TableContainer>
        {filtered.length > 500 && (
          <Alert severity="info" sx={{ mt: 1 }}>
            Showing first 500 of {filtered.length} records. Use filters to narrow down.
          </Alert>
        )}
      </Box>
    );
  };

  const renderSummaryCard = (summary, type) => {
    if (!summary) return null;
    
    const total = type === 'gstr1'
      ? summary.gstr1Total
      : type === 'gstr2b'
        ? summary.gstr2bTotal
        : summary.einvoiceTotal;
    const matchedPercent = total > 0 ? (summary.totalTagged / total * 100).toFixed(1) : 0;
    
    return (
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid item xs={12} md={3}>
          <Card>
            <CardContent>
              <Typography color="textSecondary" gutterBottom>
                {type === 'gstr1' ? 'GSTR-1 Records' : 'GSTR-2B Records'}
              </Typography>
              <Typography variant="h4">{total}</Typography>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} md={3}>
          <Card>
            <CardContent>
              <Typography color="textSecondary" gutterBottom>Books Records</Typography>
              <Typography variant="h4">{summary.booksTotal}</Typography>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} md={3}>
          <Card sx={{ bgcolor: 'success.light' }}>
            <CardContent>
              <Typography color="textSecondary" gutterBottom>Tagged</Typography>
              <Typography variant="h4">{summary.totalTagged}</Typography>
              <LinearProgress 
                variant="determinate" 
                value={parseFloat(matchedPercent)} 
                sx={{ mt: 1, height: 8, borderRadius: 4 }}
              />
              <Typography variant="caption">{matchedPercent}% matched</Typography>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} md={3}>
          <Card sx={{ bgcolor: summary.pendingConfirmation > 0 ? 'warning.light' : 'grey.100' }}>
            <CardContent>
              <Typography color="textSecondary" gutterBottom>Pending Confirmation</Typography>
              <Typography variant="h4">{summary.pendingConfirmation}</Typography>
              <Typography variant="caption" color="textSecondary">
                80%+ matches need review
              </Typography>
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    );
  };

  const renderPendingConfirmations = (pending, type) => {
    if (pending.length === 0) {
      return (
        <Alert severity="info" sx={{ mb: 2 }}>
          No pending confirmations. All partial matches have been reviewed.
        </Alert>
      );
    }

    return (
      <TableContainer component={Paper} sx={{ mb: 3 }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Score</TableCell>
              <TableCell>{type === 'gstr1' ? 'GSTR-1' : type === 'gstr2b' ? 'GSTR-2B' : 'E-Invoice'} Invoice</TableCell>
              <TableCell>{type === 'gstr1' ? 'GSTR-1' : type === 'gstr2b' ? 'GSTR-2B' : 'E-Invoice'} Party</TableCell>
              <TableCell>{type === 'gstr1' ? 'GSTR-1' : type === 'gstr2b' ? 'GSTR-2B' : 'E-Invoice'} Amount</TableCell>
              {type === 'einvoice' && <TableCell>Status</TableCell>}
              <TableCell>Books Invoice</TableCell>
              <TableCell>Books Party</TableCell>
              <TableCell>Books Amount</TableCell>
              <TableCell align="center">Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {pending.map((tag) => (
              <TableRow key={tag.id}>
                <TableCell>
                  <Chip 
                    label={`${tag.match_score}%`}
                    size="small"
                    color={tag.match_score >= 90 ? 'success' : 'warning'}
                  />
                </TableCell>
                <TableCell>
                  <Typography variant="body2" fontWeight="bold">
                    {type === 'gstr1' ? tag.gstr1_invoice : type === 'gstr2b' ? tag.gstr2b_invoice : tag.einvoice_invoice}
                  </Typography>
                  <Typography variant="caption" color="textSecondary">
                    {type === 'gstr1' ? formatDate(tag.gstr1_date) : type === 'gstr2b' ? formatDate(tag.gstr2b_date) : formatDate(tag.einvoice_date)}
                  </Typography>
                </TableCell>
                <TableCell>
                  <Typography variant="body2">
                    {type === 'gstr1' ? tag.gstr1_party : type === 'gstr2b' ? tag.gstr2b_party : tag.einvoice_party}
                  </Typography>
                  <Typography variant="caption" color="textSecondary">
                    {type === 'gstr1' ? tag.gstr1_gstin : type === 'gstr2b' ? tag.gstr2b_gstin : tag.einvoice_gstin}
                  </Typography>
                </TableCell>
                <TableCell>
                  {formatCurrency(type === 'gstr1' ? tag.gstr1_taxable : type === 'gstr2b' ? tag.gstr2b_taxable : tag.einvoice_taxable)}
                </TableCell>
                {type === 'einvoice' && (
                  <TableCell>
                    {tag.einvoice_status && (
                      <Chip 
                        label={tag.einvoice_status} 
                        size="small" 
                        color={tag.einvoice_status === 'ACT' ? 'success' : tag.einvoice_status === 'CNL' ? 'error' : 'default'}
                      />
                    )}
                  </TableCell>
                )}
                <TableCell>
                  <Typography variant="body2" fontWeight="bold">
                    {tag.books_invoice}
                  </Typography>
                  <Typography variant="caption" color="textSecondary">
                    {formatDate(tag.books_date)}
                  </Typography>
                </TableCell>
                <TableCell>
                  <Typography variant="body2">{tag.books_party}</Typography>
                  <Typography variant="caption" color="textSecondary">
                    {tag.books_gstin}
                  </Typography>
                </TableCell>
                <TableCell>{formatCurrency(tag.books_taxable)}</TableCell>
                <TableCell align="center">
                  <Tooltip title="Confirm Match">
                    <IconButton 
                      color="success" 
                      size="small"
                      onClick={() => handleConfirmTag(tag.id, type, true)}
                    >
                      <ThumbUpIcon />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title="Reject Match">
                    <IconButton 
                      color="error" 
                      size="small"
                      onClick={() => handleConfirmTag(tag.id, type, false)}
                    >
                      <ThumbDownIcon />
                    </IconButton>
                  </Tooltip>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    );
  };

  const renderUntaggedSection = (untagged, type) => {
    const sourceKey = type === 'gstr1' ? 'gstr1' : type === 'gstr2b' ? 'gstr2b' : 'einvoice';
    const sourceRecords = untagged[sourceKey] || [];
    const booksRecords = untagged.books || [];

    return (
      <Box>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
          <Typography variant="h6">
            Untagged Records
          </Typography>
          <Button
            variant="outlined"
            startIcon={<LinkIcon />}
            onClick={() => setManualTagDialog({ open: true, type, source: sourceKey })}
          >
            Manual Tag
          </Button>
        </Box>
        
        <Grid container spacing={2}>
          <Grid item xs={12} md={6}>
            <Paper sx={{ p: 2 }}>
              <Typography variant="subtitle1" gutterBottom fontWeight="bold">
                {type === 'gstr1' ? 'GSTR-1' : type === 'gstr2b' ? 'GSTR-2B' : 'E-Invoice'} - Unmatched ({sourceRecords.length})
              </Typography>
              <Box sx={{ maxHeight: 300, overflow: 'auto' }}>
                {sourceRecords.slice(0, 20).map((record) => (
                  <Box 
                    key={record.id} 
                    sx={{ 
                      p: 1, 
                      mb: 1, 
                      bgcolor: 'grey.50', 
                      borderRadius: 1,
                      border: '1px solid',
                      borderColor: 'grey.200'
                    }}
                  >
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <Typography variant="body2" fontWeight="bold">
                        {record.invoice_number}
                      </Typography>
                      {type === 'einvoice' && record.einvoice_status && (
                        <Chip 
                          label={record.einvoice_status} 
                          size="small" 
                          color={record.einvoice_status === 'ACT' ? 'success' : record.einvoice_status === 'CNL' ? 'error' : 'default'}
                          sx={{ height: 18, fontSize: '0.65rem' }}
                        />
                      )}
                    </Box>
                    <Typography variant="caption" color="textSecondary">
                      {type === 'gstr1'
                        ? record.receiver_name
                        : type === 'gstr2b'
                          ? record.supplier_name
                          : record.receiver_name
                      } | {formatCurrency(record.taxable_value)}
                    </Typography>
                  </Box>
                ))}
                {sourceRecords.length > 20 && (
                  <Typography variant="caption" color="textSecondary">
                    +{sourceRecords.length - 20} more records
                  </Typography>
                )}
              </Box>
            </Paper>
          </Grid>
          <Grid item xs={12} md={6}>
            <Paper sx={{ p: 2 }}>
              <Typography variant="subtitle1" gutterBottom fontWeight="bold">
                Books - Unmatched ({booksRecords.length})
              </Typography>
              <Box sx={{ maxHeight: 300, overflow: 'auto' }}>
                {booksRecords.slice(0, 20).map((record) => (
                  <Box 
                    key={record.id} 
                    sx={{ 
                      p: 1, 
                      mb: 1, 
                      bgcolor: 'grey.50', 
                      borderRadius: 1,
                      border: '1px solid',
                      borderColor: 'grey.200'
                    }}
                  >
                    <Typography variant="body2" fontWeight="bold">
                      {record.invoice_number}
                    </Typography>
                    <Typography variant="caption" color="textSecondary">
                      {type === 'gstr2b' ? record.supplier_name : record.customer_name} | {formatCurrency(record.taxable_value)}
                    </Typography>
                  </Box>
                ))}
                {booksRecords.length > 20 && (
                  <Typography variant="caption" color="textSecondary">
                    +{booksRecords.length - 20} more records
                  </Typography>
                )}
              </Box>
            </Paper>
          </Grid>
        </Grid>
      </Box>
    );
  };

  if (!selectedClient || !selectedFinancialYear) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="warning">
          Please select a client and financial year to view the tagging interface.
        </Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 3 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3 }}>
        <Typography variant="h4">Transaction Tagging</Typography>
        <Box>
          <Button
            variant="outlined"
            startIcon={<RefreshIcon />}
            onClick={loadData}
            sx={{ mr: 1 }}
          >
            Refresh
          </Button>
          {tabValue < 3 && (
            <Button
              variant="contained"
              startIcon={autoTagging ? <CircularProgress size={20} /> : <AutoTagIcon />}
              onClick={() => handleAutoTag(tabValue === 0 ? 'gstr1' : tabValue === 1 ? 'gstr2b' : 'einvoice')}
              disabled={autoTagging}
            >
              {autoTagging ? 'Auto-Tagging...' : 'Run Auto-Tag'}
            </Button>
          )}
        </Box>
      </Box>

      <Paper sx={{ mb: 3 }}>
        <Tabs value={tabValue} onChange={(e, v) => setTabValue(v)} variant="scrollable" scrollButtons="auto">
          <Tab label="GSTR-1 to Books" />
          <Tab label="GSTR-2B to Purchases" />
          <Tab label="E-Invoice to Books" />
          <Tab label="B2C Sales" sx={{ bgcolor: tabValue === 3 ? 'warning.50' : 'transparent' }} />
          <Tab label="All Sales (GSTR1)" sx={{ bgcolor: tabValue === 4 ? 'primary.50' : 'transparent' }} />
          <Tab label="All Purchases (2B)" sx={{ bgcolor: tabValue === 5 ? 'primary.50' : 'transparent' }} />
        </Tabs>
      </Paper>

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
          <CircularProgress />
        </Box>
      ) : (
        <>
          <TabPanel value={tabValue} index={0}>
            {renderSummaryCard(gstr1Summary, 'gstr1')}
            
            <Typography variant="h6" gutterBottom sx={{ mt: 3 }}>
              Pending Confirmations (80%+ Matches)
            </Typography>
            {renderPendingConfirmations(gstr1Pending, 'gstr1')}
            
            <Divider sx={{ my: 3 }} />
            
            {renderUntaggedSection(gstr1Untagged, 'gstr1')}
          </TabPanel>

          <TabPanel value={tabValue} index={1}>
            {renderSummaryCard(gstr2bSummary, 'gstr2b')}
            
            <Typography variant="h6" gutterBottom sx={{ mt: 3 }}>
              Pending Confirmations (80%+ Matches)
            </Typography>
            {renderPendingConfirmations(gstr2bPending, 'gstr2b')}
            
            <Divider sx={{ my: 3 }} />
            
            {renderUntaggedSection(gstr2bUntagged, 'gstr2b')}
          </TabPanel>

          <TabPanel value={tabValue} index={2}>
            {renderSummaryCard(einvoiceSummary, 'einvoice')}
            
            <Typography variant="h6" gutterBottom sx={{ mt: 3 }}>
              Pending Confirmations (80%+ Matches)
            </Typography>
            {renderPendingConfirmations(einvoicePending, 'einvoice')}
            
            <Divider sx={{ my: 3 }} />
            
            {renderUntaggedSection(einvoiceUntagged, 'einvoice')}
          </TabPanel>
          
          {/* B2C Sales Reconciliation Tab */}
          <TabPanel value={tabValue} index={3}>
            {renderB2cView()}
          </TabPanel>
          
          {/* All Sales Transactions Tab */}
          <TabPanel value={tabValue} index={4}>
            {renderAllTransactionsView(gstr1All, 'sales')}
          </TabPanel>
          
          {/* All Purchases Transactions Tab */}
          <TabPanel value={tabValue} index={5}>
            {renderAllTransactionsView(gstr2bAll, 'purchases')}
          </TabPanel>
        </>
      )}

      {/* Manual Tag Dialog */}
      <Dialog 
        open={manualTagDialog.open} 
        onClose={() => {
          setManualTagDialog({ open: false, type: null, source: null });
          setSelectedForTag({ source: null, target: null });
        }}
        maxWidth="lg"
        fullWidth
      >
        <DialogTitle>Manual Tagging</DialogTitle>
        <DialogContent>
          <TextField
            fullWidth
            placeholder="Search by invoice number..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            sx={{ mb: 2 }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon />
                </InputAdornment>
              ),
            }}
          />
          
          <Grid container spacing={2}>
            <Grid item xs={6}>
              <Typography variant="subtitle1" gutterBottom fontWeight="bold">
                {manualTagDialog.type === 'gstr1'
                  ? 'GSTR-1 Records'
                  : manualTagDialog.type === 'gstr2b'
                    ? 'GSTR-2B Records'
                    : 'E-Invoice Records'}
              </Typography>
              <Paper sx={{ maxHeight: 400, overflow: 'auto' }}>
                {(manualTagDialog.type === 'gstr1'
                  ? gstr1Untagged.gstr1
                  : manualTagDialog.type === 'gstr2b'
                    ? gstr2bUntagged.gstr2b
                    : einvoiceUntagged.einvoice)
                  .filter(r => !searchTerm || r.invoice_number?.toLowerCase().includes(searchTerm.toLowerCase()))
                  .map((record) => (
                    <Box
                      key={record.id}
                      sx={{
                        p: 1.5,
                        cursor: 'pointer',
                        bgcolor: selectedForTag.source === record.id ? 'primary.light' : 'transparent',
                        '&:hover': { bgcolor: 'grey.100' },
                        borderBottom: '1px solid',
                        borderColor: 'grey.200',
                      }}
                      onClick={() => setSelectedForTag(prev => ({ ...prev, source: record.id }))}
                    >
                      <Typography variant="body2" fontWeight="bold">
                        {record.invoice_number}
                      </Typography>
                      <Typography variant="caption" color="textSecondary">
                        {manualTagDialog.type === 'gstr1'
                          ? record.receiver_name
                          : manualTagDialog.type === 'gstr2b'
                            ? record.supplier_name
                            : record.receiver_name}
                        {' | '}{formatCurrency(record.taxable_value)}
                      </Typography>
                    </Box>
                  ))}
              </Paper>
            </Grid>
            <Grid item xs={6}>
              <Typography variant="subtitle1" gutterBottom fontWeight="bold">
                Books Records
              </Typography>
              <Paper sx={{ maxHeight: 400, overflow: 'auto' }}>
                {(manualTagDialog.type === 'gstr1'
                  ? gstr1Untagged.books
                  : manualTagDialog.type === 'gstr2b'
                    ? gstr2bUntagged.books
                    : einvoiceUntagged.books)
                  .filter(r => !searchTerm || r.invoice_number?.toLowerCase().includes(searchTerm.toLowerCase()))
                  .map((record) => (
                    <Box
                      key={record.id}
                      sx={{
                        p: 1.5,
                        cursor: 'pointer',
                        bgcolor: selectedForTag.target === record.id ? 'success.light' : 'transparent',
                        '&:hover': { bgcolor: 'grey.100' },
                        borderBottom: '1px solid',
                        borderColor: 'grey.200',
                      }}
                      onClick={() => setSelectedForTag(prev => ({ ...prev, target: record.id }))}
                    >
                      <Typography variant="body2" fontWeight="bold">
                        {record.invoice_number}
                      </Typography>
                      <Typography variant="caption" color="textSecondary">
                        {manualTagDialog.type === 'gstr2b' ? record.supplier_name : record.customer_name}
                        {' | '}{formatCurrency(record.taxable_value)}
                      </Typography>
                    </Box>
                  ))}
              </Paper>
            </Grid>
          </Grid>
          
          {/* Difference Preview - Show when both source and target are selected */}
          {selectedForTag.source && selectedForTag.target && (() => {
            const sourceList = manualTagDialog.type === 'gstr1'
              ? gstr1Untagged.gstr1
              : manualTagDialog.type === 'gstr2b'
                ? gstr2bUntagged.gstr2b
                : einvoiceUntagged.einvoice;
            const targetList = manualTagDialog.type === 'gstr1'
              ? gstr1Untagged.books
              : manualTagDialog.type === 'gstr2b'
                ? gstr2bUntagged.books
                : einvoiceUntagged.books;
            const sourceRecord = sourceList.find(r => r.id === selectedForTag.source);
            const targetRecord = targetList.find(r => r.id === selectedForTag.target);
            
            if (!sourceRecord || !targetRecord) return null;
            
            const taxableDiff = parseFloat(sourceRecord.taxable_value || 0) - parseFloat(targetRecord.taxable_value || 0);
            const igstDiff = parseFloat(sourceRecord.igst || 0) - parseFloat(targetRecord.igst || 0);
            const cgstDiff = parseFloat(sourceRecord.cgst || 0) - parseFloat(targetRecord.cgst || 0);
            const sgstDiff = parseFloat(sourceRecord.sgst || 0) - parseFloat(targetRecord.sgst || 0);
            const totalTaxDiff = igstDiff + cgstDiff + sgstDiff;
            const hasSignificantDiff = Math.abs(taxableDiff) >= 1 || Math.abs(totalTaxDiff) >= 1;
            
            return (
              <Paper sx={{ mt: 2, p: 2, bgcolor: hasSignificantDiff ? 'warning.50' : 'success.50' }}>
                <Typography variant="subtitle2" fontWeight="bold" gutterBottom>
                  Difference Preview {hasSignificantDiff && '(Mismatch Detected)'}
                </Typography>
                <Grid container spacing={2}>
                  <Grid item xs={4}>
                    <Typography variant="caption" color="textSecondary" display="block">
                      {manualTagDialog.type === 'gstr1' ? 'GSTR-1' : manualTagDialog.type === 'gstr2b' ? 'GSTR-2B' : 'E-Invoice'}
                    </Typography>
                    <Typography variant="body2">Taxable: {formatCurrency(sourceRecord.taxable_value || 0)}</Typography>
                    <Typography variant="body2">IGST: {formatCurrency(sourceRecord.igst || 0)}</Typography>
                    <Typography variant="body2">CGST: {formatCurrency(sourceRecord.cgst || 0)}</Typography>
                    <Typography variant="body2">SGST: {formatCurrency(sourceRecord.sgst || 0)}</Typography>
                  </Grid>
                  <Grid item xs={4}>
                    <Typography variant="caption" color="textSecondary" display="block">Books</Typography>
                    <Typography variant="body2">Taxable: {formatCurrency(targetRecord.taxable_value || 0)}</Typography>
                    <Typography variant="body2">IGST: {formatCurrency(targetRecord.igst || 0)}</Typography>
                    <Typography variant="body2">CGST: {formatCurrency(targetRecord.cgst || 0)}</Typography>
                    <Typography variant="body2">SGST: {formatCurrency(targetRecord.sgst || 0)}</Typography>
                  </Grid>
                  <Grid item xs={4}>
                    <Typography variant="caption" color="textSecondary" display="block">Difference</Typography>
                    <Typography variant="body2" color={Math.abs(taxableDiff) >= 1 ? 'error.main' : 'success.main'}>
                      Taxable: {taxableDiff >= 0 ? '+' : ''}{formatCurrency(taxableDiff)}
                    </Typography>
                    <Typography variant="body2" color={Math.abs(igstDiff) >= 1 ? 'error.main' : 'success.main'}>
                      IGST: {igstDiff >= 0 ? '+' : ''}{formatCurrency(igstDiff)}
                    </Typography>
                    <Typography variant="body2" color={Math.abs(cgstDiff) >= 1 ? 'error.main' : 'success.main'}>
                      CGST: {cgstDiff >= 0 ? '+' : ''}{formatCurrency(cgstDiff)}
                    </Typography>
                    <Typography variant="body2" color={Math.abs(sgstDiff) >= 1 ? 'error.main' : 'success.main'}>
                      SGST: {sgstDiff >= 0 ? '+' : ''}{formatCurrency(sgstDiff)}
                    </Typography>
                  </Grid>
                </Grid>
              </Paper>
            );
          })()}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => {
            setManualTagDialog({ open: false, type: null, source: null });
            setSelectedForTag({ source: null, target: null });
          }}>
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={handleManualTag}
            disabled={!selectedForTag.source || !selectedForTag.target}
            startIcon={<LinkIcon />}
          >
            Create Tag
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

export default TaggingInterface;
