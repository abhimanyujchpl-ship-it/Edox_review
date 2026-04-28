import { useState, useEffect } from 'react';
import {
  Box,
  Paper,
  Typography,
  Grid,
  Card,
  CardContent,
  CircularProgress,
  Alert,
  LinearProgress,
  Chip,
  Divider,
} from '@mui/material';
import {
  Dashboard as DashboardIcon,
  Receipt as GSTR1Icon,
  ReceiptLong as GSTR2BIcon,
  Description as GSTR3BIcon,
  TrendingUp as SalesIcon,
  ShoppingCart as PurchasesIcon,
  CheckCircle as MatchIcon,
  Warning as MismatchIcon,
  AccountBalance as TaxIcon,
} from '@mui/icons-material';
import { reportsAPI } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';
import FinancialYearSelector from '../../components/common/FinancialYearSelector';
import ClientSelector from '../../components/common/ClientSelector';

const ReportsDashboard = () => {
  const { selectedClient, selectedFinancialYear, selectFinancialYear } = useWorkspace();
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (selectedClient?.id && selectedFinancialYear?.id) {
      fetchDashboardData();
    }
  }, [selectedClient?.id, selectedFinancialYear?.id]);

  const fetchDashboardData = async () => {
    try {
      setLoading(true);
      setError('');
      const response = await reportsAPI.getDashboardSummary(selectedClient.id, {
        financialYearId: selectedFinancialYear.id,
      });
      const raw = response.data?.data || response.data || {};
      setData({
        gstr1: { count: 0, total: 0, ...raw.gstr1 },
        gstr2b: { count: 0, total: 0, itcAvailable: 0, ...raw.gstr2b },
        booksSales: { count: 0, total: 0, ...raw.booksSales },
        booksPurchases: { count: 0, total: 0, ...raw.booksPurchases },
        gstr3b: { monthsFiled: 0, taxPayable: 0, ...raw.gstr3b },
        reconciliation: { salesMatched: 0, salesTotal: 0, purchasesMatched: 0, purchasesTotal: 0, ...raw.reconciliation },
      });
    } catch (error) {
      console.error('Dashboard fetch error:', error);
      setError(error.response?.data?.message || 'Failed to load dashboard data');
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  const formatCurrency = (value) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(value || 0);
  };

  const getMatchPercentage = (matched, total) => {
    if (total === 0) return 0;
    return Math.round((matched / total) * 100);
  };

  if (!selectedClient) {
    return (
      <Box sx={{ p: 2 }} className="fade-in">
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Box sx={{ width: 36, height: 36, borderRadius: 2, background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <DashboardIcon sx={{ color: 'white', fontSize: 20 }} />
            </Box>
            <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">Reports Dashboard</Typography>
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
          <Box sx={{
            width: 36,
            height: 36,
            borderRadius: 2,
            background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
            <DashboardIcon sx={{ color: 'white', fontSize: 20 }} />
          </Box>
          <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">
            Reports Dashboard
          </Typography>
        </Box>
        <ClientSelector />
      </Box>

      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }} fontSize="0.8rem">
        Summary of GST data and reconciliation status for {selectedClient.name}
      </Typography>

      {/* Financial Year Selector */}
      <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }} className="card-hover">
        <FinancialYearSelector
          clientId={selectedClient.id}
          selectedFinancialYear={selectedFinancialYear}
          onFinancialYearChange={selectFinancialYear}
          showReturnPeriod={false}
          showFilingFrequency={false}
        />
      </Paper>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {loading && (
        <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
          <CircularProgress size={36} sx={{ color: '#6366f1' }} />
        </Box>
      )}

      {!loading && !error && !data && (
        <Alert severity="info" sx={{ mb: 2 }}>
          No dashboard data available for the selected financial year.
        </Alert>
      )}

      {data && !loading && (
        <>
          {/* GST Returns Summary */}
          <Typography variant="subtitle1" fontWeight="bold" sx={{ mb: 1.5 }}>
            📊 GST Returns Summary
          </Typography>
          <Grid container spacing={2} sx={{ mb: 3 }}>
            <Grid item xs={6} md={3}>
              <Card sx={{ height: '100%', borderRadius: 3 }} className="card-hover">
                <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                    <Box sx={{
                      width: 32,
                      height: 32,
                      borderRadius: 2,
                      background: 'linear-gradient(135deg, #3b82f6 0%, #6366f1 100%)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}>
                      <GSTR1Icon sx={{ color: 'white', fontSize: 18 }} />
                    </Box>
                    <Typography variant="body2" fontWeight="bold">GSTR-1</Typography>
                  </Box>
                  <Typography variant="h5" fontWeight="bold">{data.gstr1.count}</Typography>
                  <Typography variant="caption" color="text.secondary">Invoices</Typography>
                  <Divider sx={{ my: 1 }} />
                  <Typography variant="body1" fontWeight="bold" sx={{ color: '#3b82f6' }}>{formatCurrency(data.gstr1.total)}</Typography>
                  <Typography variant="caption" color="text.secondary">Taxable Value</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={6} md={3}>
              <Card sx={{ height: '100%', borderRadius: 3 }} className="card-hover">
                <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                    <Box sx={{
                      width: 32,
                      height: 32,
                      borderRadius: 2,
                      background: 'linear-gradient(135deg, #8b5cf6 0%, #a855f7 100%)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}>
                      <GSTR2BIcon sx={{ color: 'white', fontSize: 18 }} />
                    </Box>
                    <Typography variant="body2" fontWeight="bold">GSTR-2B</Typography>
                  </Box>
                  <Typography variant="h5" fontWeight="bold">{data.gstr2b.count}</Typography>
                  <Typography variant="caption" color="text.secondary">Invoices</Typography>
                  <Divider sx={{ my: 1 }} />
                  <Typography variant="body1" fontWeight="bold" sx={{ color: '#10b981' }}>{formatCurrency(data.gstr2b.itcAvailable)}</Typography>
                  <Typography variant="caption" color="text.secondary">ITC Available</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={6} md={3}>
              <Card sx={{ height: '100%', borderRadius: 3 }} className="card-hover">
                <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                    <Box sx={{
                      width: 32,
                      height: 32,
                      borderRadius: 2,
                      background: 'linear-gradient(135deg, #ef4444 0%, #f43f5e 100%)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}>
                      <GSTR3BIcon sx={{ color: 'white', fontSize: 18 }} />
                    </Box>
                    <Typography variant="body2" fontWeight="bold">GSTR-3B</Typography>
                  </Box>
                  <Typography variant="h5" fontWeight="bold">{data.gstr3b.monthsFiled}</Typography>
                  <Typography variant="caption" color="text.secondary">Months Filed</Typography>
                  <Divider sx={{ my: 1 }} />
                  <Typography variant="body1" fontWeight="bold" sx={{ color: '#ef4444' }}>{formatCurrency(data.gstr3b.taxPayable)}</Typography>
                  <Typography variant="caption" color="text.secondary">Tax Payable</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={6} md={3}>
              <Card sx={{ 
                height: '100%', 
                borderRadius: 3,
                background: 'linear-gradient(135deg, #6366f115 0%, #8b5cf615 100%)',
                border: '1px solid #6366f130',
              }} className="card-hover">
                <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                    <Box sx={{
                      width: 32,
                      height: 32,
                      borderRadius: 2,
                      background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}>
                      <TaxIcon sx={{ color: 'white', fontSize: 18 }} />
                    </Box>
                    <Typography variant="body2" fontWeight="bold">Tax Summary</Typography>
                  </Box>
                  <Typography variant="caption" color="text.secondary">Outward Tax</Typography>
                  <Typography variant="body1" fontWeight="bold" color="text.primary">
                    {formatCurrency(data.gstr1.total * 0.18)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">Less: ITC</Typography>
                  <Typography variant="body1" fontWeight="bold" sx={{ color: '#10b981' }}>
                    -{formatCurrency(data.gstr2b.itcAvailable)}
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
          </Grid>

          {/* Books Summary */}
          <Typography variant="subtitle1" fontWeight="bold" sx={{ mb: 1.5 }}>
            📚 Books Summary
          </Typography>
          <Grid container spacing={2} sx={{ mb: 3 }}>
            <Grid item xs={12} sm={6}>
              <Card sx={{ borderRadius: 3 }} className="card-hover">
                <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                    <Box sx={{
                      width: 32,
                      height: 32,
                      borderRadius: 2,
                      background: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}>
                      <SalesIcon sx={{ color: 'white', fontSize: 18 }} />
                    </Box>
                    <Typography variant="body2" fontWeight="bold">Sales Register</Typography>
                  </Box>
                  <Grid container spacing={2}>
                    <Grid item xs={6}>
                      <Typography variant="h5" fontWeight="bold">{data.booksSales.count}</Typography>
                      <Typography variant="caption" color="text.secondary">Invoices</Typography>
                    </Grid>
                    <Grid item xs={6}>
                      <Typography variant="h6" fontWeight="bold" sx={{ color: '#10b981' }}>
                        {formatCurrency(data.booksSales.total)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">Taxable Value</Typography>
                    </Grid>
                  </Grid>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6}>
              <Card sx={{ borderRadius: 3 }} className="card-hover">
                <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                    <Box sx={{
                      width: 32,
                      height: 32,
                      borderRadius: 2,
                      background: 'linear-gradient(135deg, #f59e0b 0%, #f97316 100%)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}>
                      <PurchasesIcon sx={{ color: 'white', fontSize: 18 }} />
                    </Box>
                    <Typography variant="body2" fontWeight="bold">Purchase Register</Typography>
                  </Box>
                  <Grid container spacing={2}>
                    <Grid item xs={6}>
                      <Typography variant="h5" fontWeight="bold">{data.booksPurchases.count}</Typography>
                      <Typography variant="caption" color="text.secondary">Invoices</Typography>
                    </Grid>
                    <Grid item xs={6}>
                      <Typography variant="h6" fontWeight="bold" sx={{ color: '#f59e0b' }}>
                        {formatCurrency(data.booksPurchases.total)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">Taxable Value</Typography>
                    </Grid>
                  </Grid>
                </CardContent>
              </Card>
            </Grid>
          </Grid>

          {/* Reconciliation Status */}
          <Typography variant="subtitle1" fontWeight="bold" sx={{ mb: 1.5 }}>
            🔄 Reconciliation Status
          </Typography>
          <Grid container spacing={2}>
            <Grid item xs={12} md={6}>
              <Card sx={{ borderRadius: 3 }} className="card-hover">
                <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Box sx={{
                        width: 28,
                        height: 28,
                        borderRadius: 1.5,
                        background: 'linear-gradient(135deg, #3b82f6 0%, #6366f1 100%)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}>
                        <SalesIcon sx={{ color: 'white', fontSize: 16 }} />
                      </Box>
                      <Typography variant="body2" fontWeight="bold">Sales Reconciliation</Typography>
                    </Box>
                    <Chip 
                      label={`${getMatchPercentage(data.reconciliation.salesMatched, data.reconciliation.salesTotal)}%`}
                      size="small"
                      sx={{
                        height: 22,
                        fontSize: '0.7rem',
                        fontWeight: 600,
                        background: getMatchPercentage(data.reconciliation.salesMatched, data.reconciliation.salesTotal) >= 90 
                          ? 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)'
                          : 'linear-gradient(135deg, #f59e0b 0%, #f97316 100%)',
                        color: 'white',
                      }}
                    />
                  </Box>
                  <Box sx={{ mb: 1 }}>
                    <LinearProgress 
                      variant="determinate" 
                      value={getMatchPercentage(data.reconciliation.salesMatched, data.reconciliation.salesTotal)} 
                      sx={{ 
                        height: 8, 
                        borderRadius: 4,
                        bgcolor: 'grey.100',
                        '& .MuiLinearProgress-bar': {
                          background: getMatchPercentage(data.reconciliation.salesMatched, data.reconciliation.salesTotal) >= 90 
                            ? 'linear-gradient(90deg, #10b981 0%, #14b8a6 100%)'
                            : 'linear-gradient(90deg, #f59e0b 0%, #f97316 100%)',
                          borderRadius: 4,
                        }
                      }}
                    />
                  </Box>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <MatchIcon sx={{ color: '#10b981', fontSize: 16 }} />
                      <Typography variant="caption">
                        {data.reconciliation.salesMatched} Matched
                      </Typography>
                    </Box>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <MismatchIcon sx={{ color: '#f59e0b', fontSize: 16 }} />
                      <Typography variant="caption">
                        {data.reconciliation.salesTotal - data.reconciliation.salesMatched} Pending
                      </Typography>
                    </Box>
                  </Box>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} md={6}>
              <Card sx={{ borderRadius: 3 }} className="card-hover">
                <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Box sx={{
                        width: 28,
                        height: 28,
                        borderRadius: 1.5,
                        background: 'linear-gradient(135deg, #8b5cf6 0%, #a855f7 100%)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}>
                        <PurchasesIcon sx={{ color: 'white', fontSize: 16 }} />
                      </Box>
                      <Typography variant="body2" fontWeight="bold">Purchase Reconciliation</Typography>
                    </Box>
                    <Chip 
                      label={`${getMatchPercentage(data.reconciliation.purchasesMatched, data.reconciliation.purchasesTotal)}%`}
                      size="small"
                      sx={{
                        height: 22,
                        fontSize: '0.7rem',
                        fontWeight: 600,
                        background: getMatchPercentage(data.reconciliation.purchasesMatched, data.reconciliation.purchasesTotal) >= 90 
                          ? 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)'
                          : 'linear-gradient(135deg, #f59e0b 0%, #f97316 100%)',
                        color: 'white',
                      }}
                    />
                  </Box>
                  <Box sx={{ mb: 1 }}>
                    <LinearProgress 
                      variant="determinate" 
                      value={getMatchPercentage(data.reconciliation.purchasesMatched, data.reconciliation.purchasesTotal)} 
                      sx={{ 
                        height: 8, 
                        borderRadius: 4,
                        bgcolor: 'grey.100',
                        '& .MuiLinearProgress-bar': {
                          background: getMatchPercentage(data.reconciliation.purchasesMatched, data.reconciliation.purchasesTotal) >= 90 
                            ? 'linear-gradient(90deg, #10b981 0%, #14b8a6 100%)'
                            : 'linear-gradient(90deg, #f59e0b 0%, #f97316 100%)',
                          borderRadius: 4,
                        }
                      }}
                    />
                  </Box>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <MatchIcon sx={{ color: '#10b981', fontSize: 16 }} />
                      <Typography variant="caption">
                        {data.reconciliation.purchasesMatched} Matched
                      </Typography>
                    </Box>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <MismatchIcon sx={{ color: '#f59e0b', fontSize: 16 }} />
                      <Typography variant="caption">
                        {data.reconciliation.purchasesTotal - data.reconciliation.purchasesMatched} Pending
                      </Typography>
                    </Box>
                  </Box>
                </CardContent>
              </Card>
            </Grid>
          </Grid>
        </>
      )}

      {!data && !loading && selectedFinancialYear && (
        <Paper sx={{ p: 4, textAlign: 'center', borderRadius: 3 }}>
          <Box sx={{
            width: 64,
            height: 64,
            borderRadius: '50%',
            background: 'linear-gradient(135deg, #6366f130 0%, #8b5cf630 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            mx: 'auto',
            mb: 2,
          }}>
            <DashboardIcon sx={{ fontSize: 32, color: '#6366f1' }} />
          </Box>
          <Typography variant="body1" color="text.secondary" fontWeight={500}>
            No data available for the selected financial year
          </Typography>
        </Paper>
      )}
    </Box>
  );
};

export default ReportsDashboard;
