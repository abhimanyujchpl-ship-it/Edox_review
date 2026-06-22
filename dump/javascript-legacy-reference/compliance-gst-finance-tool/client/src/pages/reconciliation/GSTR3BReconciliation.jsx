import { useState, useEffect } from 'react';
import {
  Box,
  Paper,
  Typography,
  Button,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Chip,
  CircularProgress,
  Alert,
  Card,
  CardContent,
  Grid,
  Divider,
} from '@mui/material';
import {
  CompareArrows as ReconcileIcon,
  CheckCircle as MatchIcon,
  Warning as MismatchIcon,
  Assessment as ReportIcon,
  Receipt as ReceiptIcon,
  TrendingUp as SalesIcon,
  TrendingDown as PurchaseIcon,
  AccountBalance as TaxIcon,
  Schedule as ScheduleIcon,
  Refresh as RefreshIcon,
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import { reconciliationAPI } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';
import FinancialYearSelector from '../../components/common/FinancialYearSelector';
import ClientSelector from '../../components/common/ClientSelector';
import { getReturnPeriodRangeParams, getReturnPeriodRangeKey } from '../../utils/returnPeriodRange';
import { formatDisplayDate } from '../../utils/formatDate';

const STORAGE_KEY = 'lastRecon_gstr3b';

// Compact table styles with sticky header
const compactTableSx = {
  '& .MuiTableCell-root': {
    py: 0.5,
    px: 1,
    fontSize: '0.8rem',
    whiteSpace: 'nowrap',
  },
  '& .MuiTableCell-head': {
    fontWeight: 600,
    bgcolor: 'grey.100',
    position: 'sticky',
    top: 0,
    zIndex: 1,
  },
};

const GSTR3BReconciliation = () => {
  const {
    selectedClient,
    selectedFinancialYear,
    selectFinancialYear,
    selectedReturnPeriod,
    selectReturnPeriod,
    selectedReturnPeriodRange,
  } = useWorkspace();
  const rangeParams = getReturnPeriodRangeParams(selectedReturnPeriodRange);
  const hasRange = !!rangeParams;
  const periodKey = hasRange ? getReturnPeriodRangeKey(selectedReturnPeriodRange) : selectedReturnPeriod;
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [lastReconTime, setLastReconTime] = useState(null);

  // Auto-load last reconciliation when period changes
  useEffect(() => {
    if (selectedClient?.id && selectedFinancialYear?.id && (selectedReturnPeriod || hasRange)) {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (parsed.clientId === selectedClient.id &&
              parsed.fyId === selectedFinancialYear.id &&
              parsed.period === periodKey &&
              parsed.data) {
            setData(parsed.data);
            setLastReconTime(new Date(parsed.timestamp));
            return;
          }
        } catch (e) { /* ignore */ }
      }
      autoRunReconciliation();
    }
  }, [selectedClient?.id, selectedFinancialYear?.id, selectedReturnPeriod, selectedReturnPeriodRange?.from, selectedReturnPeriodRange?.to]);

  const normalizeResult = (raw) => {
    const gstr3b = raw.gstr3b;
    const gstr1Totals = raw.gstr1Totals || {};
    const gstr2bTotals = raw.gstr2bTotals || { itcAvailable: {}, itcNotAvailable: {} };
    const recon = raw.reconciliation || { outwardSupplies: { comparisons: [] }, itcClaimed: { comparisons: [] }, taxLiability: { comparisons: [] } };

    const itcAvail = gstr2bTotals.itcAvailable || {};
    const totalItc = (parseFloat(itcAvail.igst || 0) + parseFloat(itcAvail.cgst || 0) + parseFloat(itcAvail.sgst || 0));

    const taxPayable = gstr3b ? (parseFloat(gstr3b.tax_payable_igst || 0) + parseFloat(gstr3b.tax_payable_cgst || 0) + parseFloat(gstr3b.tax_payable_sgst || 0)) : 0;

    const hasDiscrep = (recon.outwardSupplies.comparisons || []).some(c => c.status === 'mismatch') ||
      (recon.itcClaimed.comparisons || []).some(c => c.status === 'mismatch');

    return {
      summary: {
        gstr1TotalTaxable: gstr1Totals.taxableValue || 0,
        gstr2bTotalItc: totalItc,
        gstr3bTaxPayable: taxPayable,
        hasDiscrepancies: hasDiscrep,
      },
      table3_1: (recon.outwardSupplies.comparisons || []).map(c => ({
        description: c.field,
        gstr1Value: c.gstr1 ?? 0,
        gstr3bValue: c.gstr3b ?? 0,
        difference: c.difference ?? 0,
      })),
      table4: (recon.itcClaimed.comparisons || []).map(c => ({
        description: c.field,
        gstr2bValue: c.gstr2b ?? 0,
        gstr3bValue: c.gstr3b ?? 0,
        difference: c.difference ?? 0,
      })),
      table6_1: (recon.taxLiability.comparisons || []).map(c => ({
        taxHead: c.field,
        taxOnOutward: c.declared ?? 0,
        itcAvailable: 0,
        netPayable: c.declared ?? 0,
        paidInCash: c.paid ?? 0,
        status: (c.paid ?? 0) >= (c.declared ?? 0) ? 'Paid' : 'Pending',
      })),
      observations: raw.observations || [],
    };
  };

  const autoRunReconciliation = async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || (!selectedReturnPeriod && !hasRange)) return;
    try {
      setLoading(true);
      const params = { financialYearId: selectedFinancialYear.id };
      if (rangeParams) {
        Object.assign(params, rangeParams);
      } else {
        params.returnPeriod = selectedReturnPeriod;
      }
      const response = await reconciliationAPI.getGstr3bReconciliation(selectedClient.id, params);
      const raw = response.data?.data || response.data;
      const result = normalizeResult(raw);
      setData(result);
      const now = new Date();
      setLastReconTime(now);
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        clientId: selectedClient.id, fyId: selectedFinancialYear.id,
        period: periodKey, data: result, timestamp: now.toISOString(),
      }));
    } catch (error) {
      console.error('Reconciliation error:', error);
    } finally {
      setLoading(false);
    }
  };

  const runReconciliation = async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || (!selectedReturnPeriod && !hasRange)) {
      toast.error('Please select client, financial year, and return period or range');
      return;
    }

    try {
      setLoading(true);
      const params = { financialYearId: selectedFinancialYear.id };
      if (rangeParams) {
        Object.assign(params, rangeParams);
      } else {
        params.returnPeriod = selectedReturnPeriod;
      }
      const response = await reconciliationAPI.getGstr3bReconciliation(selectedClient.id, params);
      const raw = response.data?.data || response.data;
      const result = normalizeResult(raw);
      setData(result);
      const now = new Date();
      setLastReconTime(now);
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        clientId: selectedClient.id, fyId: selectedFinancialYear.id,
        period: periodKey, data: result, timestamp: now.toISOString(),
      }));
      toast.success('GSTR-3B Reconciliation completed!');
    } catch (error) {
      console.error('Reconciliation error:', error);
      toast.error('Failed to run reconciliation');
    } finally {
      setLoading(false);
    }
  };

  const formatCurrency = (value) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
    }).format(value || 0);
  };

  const getDifferenceChip = (difference) => {
    if (Math.abs(difference) <= 1) {
      return <Chip label="Match" color="success" size="small" icon={<MatchIcon />} />;
    }
    return (
      <Chip 
        label={formatCurrency(difference)} 
        color="error" 
        size="small" 
        icon={<MismatchIcon />} 
      />
    );
  };

  if (!selectedClient) {
    return (
      <Box sx={{ p: 2 }} className="fade-in">
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <ReportIcon sx={{ color: '#f59e0b', fontSize: 28 }} />
            <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">GSTR-3B Reconciliation</Typography>
          </Box>
          <ClientSelector />
        </Box>
        <Alert severity="info" sx={{ borderRadius: 3, background: 'linear-gradient(135deg, #3b82f610 0%, #6366f110 100%)', border: '1px solid #6366f130' }}>Please select a client to get started.</Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2 }} className="fade-in">
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ReportIcon sx={{ color: '#f59e0b', fontSize: 28 }} />
          <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">
            GSTR-3B Reconciliation
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <ClientSelector />
          {lastReconTime && (
            <Chip
              icon={<ScheduleIcon sx={{ fontSize: 14 }} />}
              label={`Last: ${formatDisplayDate(lastReconTime)} ${lastReconTime.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`}
              size="small"
              sx={{ height: 26, fontSize: '0.7rem', fontWeight: 600, bgcolor: '#10b98115', color: '#10b981' }}
            />
          )}
          <Button
            variant="contained"
            size="small"
            startIcon={loading ? <CircularProgress size={16} color="inherit" /> : (data ? <RefreshIcon /> : <ReconcileIcon />)}
            onClick={runReconciliation}
            disabled={loading || (!selectedReturnPeriod && !hasRange)}
            sx={{ background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', borderRadius: 2, textTransform: 'none' }}
          >
            {data ? 'Run Again' : 'Run Reconciliation'}
          </Button>
        </Box>
      </Box>

      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }} fontSize="0.8rem">
        Compare GSTR-3B (Monthly Summary Return) with GSTR-1 (Sales) and GSTR-2B (ITC) to verify correctness
      </Typography>

      {/* Filters */}
      <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }} className="card-hover">
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
          <FinancialYearSelector
            clientId={selectedClient.id}
            selectedFinancialYear={selectedFinancialYear}
            onFinancialYearChange={selectFinancialYear}
            selectedReturnPeriod={selectedReturnPeriod}
            onReturnPeriodChange={selectReturnPeriod}
            showFilingFrequency={true}
          />
        </Box>
      </Paper>

      {/* Results */}
      {data && (
        <>
          {/* Summary Cards */}
          <Grid container spacing={2} sx={{ mb: 3 }}>
            <Grid item xs={12} sm={6} md={3}>
              <Card>
                <CardContent sx={{ textAlign: 'center' }}>
                  <SalesIcon color="primary" sx={{ fontSize: 40 }} />
                  <Typography color="text.secondary" variant="body2">GSTR-1 Outward</Typography>
                  <Typography variant="h5" fontWeight="bold">{formatCurrency(data.summary.gstr1TotalTaxable)}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <Card>
                <CardContent sx={{ textAlign: 'center' }}>
                  <PurchaseIcon color="secondary" sx={{ fontSize: 40 }} />
                  <Typography color="text.secondary" variant="body2">GSTR-2B ITC</Typography>
                  <Typography variant="h5" fontWeight="bold">{formatCurrency(data.summary.gstr2bTotalItc)}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <Card>
                <CardContent sx={{ textAlign: 'center' }}>
                  <TaxIcon color="error" sx={{ fontSize: 40 }} />
                  <Typography color="text.secondary" variant="body2">GSTR-3B Tax Payable</Typography>
                  <Typography variant="h5" fontWeight="bold">{formatCurrency(data.summary.gstr3bTaxPayable)}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <Card sx={{ bgcolor: data.summary.hasDiscrepancies ? 'warning.light' : 'success.light' }}>
                <CardContent sx={{ textAlign: 'center' }}>
                  {data.summary.hasDiscrepancies ? (
                    <MismatchIcon sx={{ fontSize: 40 }} color="warning" />
                  ) : (
                    <MatchIcon sx={{ fontSize: 40 }} color="success" />
                  )}
                  <Typography color={data.summary.hasDiscrepancies ? 'warning.dark' : 'success.dark'} variant="body2">
                    Status
                  </Typography>
                  <Typography variant="h6" fontWeight="bold" color={data.summary.hasDiscrepancies ? 'warning.dark' : 'success.dark'}>
                    {data.summary.hasDiscrepancies ? 'Discrepancies Found' : 'All Matched'}
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
          </Grid>

          {/* Table 3.1 - Outward Supplies Comparison */}
          <Paper sx={{ p: 3, mb: 3 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
              <SalesIcon color="primary" />
              <Typography variant="h6" fontWeight="bold">
                Table 3.1 - Outward Supplies (GSTR-3B vs GSTR-1)
              </Typography>
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Comparison of outward supplies declared in GSTR-3B with GSTR-1 summary
            </Typography>
            
            <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
              <Table stickyHeader size="small" sx={compactTableSx}>
                <TableHead>
                  <TableRow>
                    <TableCell><strong>Description</strong></TableCell>
                    <TableCell align="right"><strong>GSTR-1 Value</strong></TableCell>
                    <TableCell align="right"><strong>GSTR-3B Value</strong></TableCell>
                    <TableCell align="right"><strong>Difference</strong></TableCell>
                    <TableCell align="center"><strong>Status</strong></TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.table3_1.map((row, idx) => (
                    <TableRow key={idx} hover>
                      <TableCell>{row.description}</TableCell>
                      <TableCell align="right">{formatCurrency(row.gstr1Value)}</TableCell>
                      <TableCell align="right">{formatCurrency(row.gstr3bValue)}</TableCell>
                      <TableCell align="right" sx={{ color: Math.abs(row.difference) > 1 ? 'error.main' : 'success.main', fontWeight: 'bold' }}>
                        {formatCurrency(row.difference)}
                      </TableCell>
                      <TableCell align="center">
                        {getDifferenceChip(row.difference)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>

          {/* Table 4 - ITC Comparison */}
          <Paper sx={{ p: 3, mb: 3 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
              <PurchaseIcon color="secondary" />
              <Typography variant="h6" fontWeight="bold">
                Table 4 - Input Tax Credit (GSTR-3B vs GSTR-2B)
              </Typography>
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Comparison of ITC claimed in GSTR-3B with ITC available in GSTR-2B
            </Typography>
            
            <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
              <Table stickyHeader size="small" sx={compactTableSx}>
                <TableHead>
                  <TableRow>
                    <TableCell><strong>Description</strong></TableCell>
                    <TableCell align="right"><strong>GSTR-2B ITC</strong></TableCell>
                    <TableCell align="right"><strong>GSTR-3B Claimed</strong></TableCell>
                    <TableCell align="right"><strong>Difference</strong></TableCell>
                    <TableCell align="center"><strong>Status</strong></TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.table4.map((row, idx) => (
                    <TableRow key={idx} hover>
                      <TableCell>{row.description}</TableCell>
                      <TableCell align="right">{formatCurrency(row.gstr2bValue)}</TableCell>
                      <TableCell align="right">{formatCurrency(row.gstr3bValue)}</TableCell>
                      <TableCell align="right" sx={{ color: Math.abs(row.difference) > 1 ? 'error.main' : 'success.main', fontWeight: 'bold' }}>
                        {formatCurrency(row.difference)}
                      </TableCell>
                      <TableCell align="center">
                        {getDifferenceChip(row.difference)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>

            {/* ITC Alert */}
            {data.table4.some(row => row.difference > 0) && (
              <Alert severity="warning" sx={{ mt: 2 }}>
                <strong>ITC Overclaimed:</strong> You have claimed more ITC in GSTR-3B than available in GSTR-2B. 
                This may attract interest and penalty if not corrected.
              </Alert>
            )}
          </Paper>

          {/* Table 6.1 - Tax Liability */}
          <Paper sx={{ p: 3, mb: 3 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
              <TaxIcon color="error" />
              <Typography variant="h6" fontWeight="bold">
                Table 6.1 - Tax Liability Summary
              </Typography>
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Summary of tax payable as per GSTR-3B filing
            </Typography>
            
            <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
              <Table stickyHeader size="small" sx={compactTableSx}>
                <TableHead>
                  <TableRow>
                    <TableCell><strong>Tax Head</strong></TableCell>
                    <TableCell align="right"><strong>Tax on Outward</strong></TableCell>
                    <TableCell align="right"><strong>ITC Available</strong></TableCell>
                    <TableCell align="right"><strong>Net Tax Payable</strong></TableCell>
                    <TableCell align="right"><strong>Paid in Cash</strong></TableCell>
                    <TableCell align="center"><strong>Status</strong></TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.table6_1.map((row, idx) => (
                    <TableRow key={idx} hover>
                      <TableCell><strong>{row.taxHead}</strong></TableCell>
                      <TableCell align="right">{formatCurrency(row.taxOnOutward)}</TableCell>
                      <TableCell align="right">{formatCurrency(row.itcAvailable)}</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 'bold', color: 'primary.main' }}>
                        {formatCurrency(row.netPayable)}
                      </TableCell>
                      <TableCell align="right">{formatCurrency(row.paidInCash)}</TableCell>
                      <TableCell align="center">
                        <Chip 
                          label={row.status} 
                          color={row.status === 'Paid' ? 'success' : row.status === 'Pending' ? 'warning' : 'default'} 
                          size="small" 
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>

          {/* Observations */}
          {data.observations && data.observations.length > 0 && (
            <Paper sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight="bold" sx={{ mb: 2 }}>
                Observations & Recommendations
              </Typography>
              <Divider sx={{ mb: 2 }} />
              {data.observations.map((obs, idx) => (
                <Alert 
                  key={idx} 
                  severity={obs.type || 'info'} 
                  sx={{ mb: 1 }}
                >
                  {obs.message}
                </Alert>
              ))}
            </Paper>
          )}
        </>
      )}

      {!data && !loading && (
        <Paper sx={{ p: 6, textAlign: 'center' }}>
          <ReconcileIcon sx={{ fontSize: 80, color: 'text.secondary', mb: 2 }} />
          <Typography variant="h6" color="text.secondary">
            Select a return period or range and click "Run Reconciliation" to compare GSTR-3B with GSTR-1 and GSTR-2B
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            This will verify if your GSTR-3B declarations match with the source data
          </Typography>
        </Paper>
      )}
    </Box>
  );
};

export default GSTR3BReconciliation;
