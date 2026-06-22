import React, { useState, useEffect, useContext } from 'react';
import {
  Box, Paper, Typography, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, Alert, CircularProgress,
  Card, CardContent, Grid, Chip, Button, LinearProgress,
} from '@mui/material';
import {
  FileDownload as ExportIcon,
  TrendingUp as TrendIcon,
  Warning as WarningIcon,
  CheckCircle as CheckIcon,
  Speed as SpeedIcon,
} from '@mui/icons-material';
import { WorkspaceContext } from '../../context/WorkspaceContext';
import FinancialYearSelector from '../../components/common/FinancialYearSelector';
import { operationalReportsAPI } from '../../services/api';
import { buildSectionedCsv, downloadCsvFromString } from '../../utils/csv';

const fmt = (v) => Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInt = (v) => Number(v || 0).toLocaleString('en-IN');

function HealthScoreGauge({ score }) {
  let color = 'success';
  let label = 'Excellent';
  if (score < 50) { color = 'error'; label = 'Critical'; }
  else if (score < 70) { color = 'warning'; label = 'Needs Attention'; }
  else if (score < 85) { color = 'info'; label = 'Good'; }

  return (
    <Box sx={{ textAlign: 'center' }}>
      <Box sx={{ 
        position: 'relative', 
        display: 'inline-flex',
        width: 150,
        height: 150,
      }}>
        <CircularProgress
          variant="determinate"
          value={100}
          size={150}
          thickness={4}
          sx={{ color: 'grey.200', position: 'absolute' }}
        />
        <CircularProgress
          variant="determinate"
          value={score}
          size={150}
          thickness={4}
          color={color}
        />
        <Box sx={{
          top: 0, left: 0, bottom: 0, right: 0,
          position: 'absolute',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'column',
        }}>
          <Typography variant="h3" color={`${color}.main`}>{score}</Typography>
          <Typography variant="caption" color="textSecondary">/ 100</Typography>
        </Box>
      </Box>
      <Typography variant="h6" color={`${color}.main`} sx={{ mt: 1 }}>{label}</Typography>
    </Box>
  );
}

export default function ManagementDashboard() {
  const { selectedClient, selectedFinancialYear: fy, selectFinancialYear: setFy } = useContext(WorkspaceContext);
  const [loading, setLoading] = useState(false);
  const [healthData, setHealthData] = useState(null);
  const [trendData, setTrendData] = useState(null);
  const [topVendors, setTopVendors] = useState(null);
  const [topCustomers, setTopCustomers] = useState(null);
  const [error, setError] = useState('');

  const fetchAll = async () => {
    if (!selectedClient?.id || !fy?.id) return;
    setLoading(true);
    setError('');
    try {
      const params = { financialYearId: fy.id };
      const [h, t, v, c] = await Promise.all([
        operationalReportsAPI.getHealthScore(selectedClient.id, params),
        operationalReportsAPI.getMonthlyTrend(selectedClient.id, params),
        operationalReportsAPI.getTopVendorsGaps(selectedClient.id, params),
        operationalReportsAPI.getTopCustomersGaps(selectedClient.id, params),
      ]);
      setHealthData(h.data?.data);
      setTrendData(t.data?.data);
      setTopVendors(v.data?.data);
      setTopCustomers(c.data?.data);
    } catch (e) {
      setError(e.response?.data?.message || 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchAll(); }, [selectedClient?.id, fy?.id]);

  const exportCsv = () => {
    const sections = [
      { title: 'Monthly Trend', rows: trendData?.rows || [] },
      { title: 'Top Vendors', rows: topVendors?.rows || [] },
      { title: 'Top Customers', rows: topCustomers?.rows || [] },
    ];
    const csvString = buildSectionedCsv(sections);
    downloadCsvFromString(`management_dashboard_${fy?.year || 'report'}.csv`, csvString);
  };

  if (!selectedClient) {
    return <Alert severity="info">Please select a client to view dashboard.</Alert>;
  }

  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3 }}>
        <Typography variant="h5">
          <SpeedIcon sx={{ mr: 1, verticalAlign: 'middle' }} />
          Management Dashboard
        </Typography>
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'center' }}>
          <FinancialYearSelector
            clientId={selectedClient?.id}
            selectedFinancialYear={fy}
            onFinancialYearChange={setFy}
            showReturnPeriod={false}
          />
          <Button variant="outlined" startIcon={<ExportIcon />} onClick={exportCsv} disabled={!trendData}>
            Export All
          </Button>
        </Box>
      </Box>

      {!fy?.id ? (
        <Alert severity="info">Select a financial year to view the dashboard.</Alert>
      ) : loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress size={60} /></Box>
      ) : error ? (
        <Alert severity="error">{error}</Alert>
      ) : (
        <>
          {/* Health Score Section */}
          <Grid container spacing={3} sx={{ mb: 4 }}>
            <Grid item xs={12} md={4}>
              <Paper sx={{ p: 3, height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                <Typography variant="h6" gutterBottom>GST Recon Health Score</Typography>
                <HealthScoreGauge score={healthData?.healthScore || 0} />
              </Paper>
            </Grid>
            <Grid item xs={12} md={4}>
              <Paper sx={{ p: 3, height: '100%' }}>
                <Typography variant="h6" gutterBottom>Outward Reconciliation</Typography>
                <Box sx={{ mb: 2 }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
                    <Typography variant="body2">Match Rate</Typography>
                    <Typography variant="body2" fontWeight="bold">{healthData?.outward?.matchPct || 0}%</Typography>
                  </Box>
                  <LinearProgress 
                    variant="determinate" 
                    value={healthData?.outward?.matchPct || 0} 
                    color={healthData?.outward?.matchPct >= 90 ? 'success' : 'warning'}
                    sx={{ height: 10, borderRadius: 1 }}
                  />
                </Box>
                <Grid container spacing={1}>
                  <Grid item xs={6}>
                    <Typography variant="caption" color="textSecondary">Books Invoices</Typography>
                    <Typography variant="h6">{fmtInt(healthData?.outward?.booksCount)}</Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="caption" color="textSecondary">GSTR-1 Invoices</Typography>
                    <Typography variant="h6">{fmtInt(healthData?.outward?.gstr1Count)}</Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="caption" color="textSecondary">Books Tax</Typography>
                    <Typography variant="body1">₹{fmt(healthData?.outward?.booksTax)}</Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="caption" color="textSecondary">GSTR-1 Tax</Typography>
                    <Typography variant="body1">₹{fmt(healthData?.outward?.gstr1Tax)}</Typography>
                  </Grid>
                </Grid>
              </Paper>
            </Grid>
            <Grid item xs={12} md={4}>
              <Paper sx={{ p: 3, height: '100%' }}>
                <Typography variant="h6" gutterBottom>ITC Reconciliation</Typography>
                <Box sx={{ mb: 2 }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
                    <Typography variant="body2">ITC Match Rate</Typography>
                    <Typography variant="body2" fontWeight="bold">{healthData?.inward?.matchPct || 0}%</Typography>
                  </Box>
                  <LinearProgress 
                    variant="determinate" 
                    value={healthData?.inward?.matchPct || 0} 
                    color={healthData?.inward?.matchPct >= 90 ? 'success' : 'warning'}
                    sx={{ height: 10, borderRadius: 1 }}
                  />
                </Box>
                <Grid container spacing={1}>
                  <Grid item xs={6}>
                    <Typography variant="caption" color="textSecondary">Books ITC</Typography>
                    <Typography variant="h6">₹{fmt(healthData?.inward?.booksItc)}</Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="caption" color="textSecondary">2B ITC</Typography>
                    <Typography variant="h6">₹{fmt(healthData?.inward?.gstr2bItc)}</Typography>
                  </Grid>
                </Grid>
              </Paper>
            </Grid>
          </Grid>

          {/* Exposure Section */}
          <Grid container spacing={3} sx={{ mb: 4 }}>
            <Grid item xs={12} md={6}>
              <Card sx={{ bgcolor: 'error.light' }}>
                <CardContent>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <WarningIcon />
                    <Typography variant="h6">Potential ITC Loss</Typography>
                  </Box>
                  <Typography variant="h4" sx={{ mt: 1 }}>
                    ₹{fmt(healthData?.exposure?.potentialItcLoss)}
                  </Typography>
                  <Typography variant="body2">ITC in books not appearing in GSTR-2B</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} md={6}>
              <Card sx={{ bgcolor: 'warning.light' }}>
                <CardContent>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <TrendIcon />
                    <Typography variant="h6">Outward Under-reporting</Typography>
                  </Box>
                  <Typography variant="h4" sx={{ mt: 1 }}>
                    ₹{fmt(healthData?.exposure?.outwardUnderReporting)}
                  </Typography>
                  <Typography variant="body2">Difference between Books Tax and GSTR-1 Tax</Typography>
                </CardContent>
              </Card>
            </Grid>
          </Grid>

          {/* Monthly Trend */}
          <Paper sx={{ p: 3, mb: 4 }}>
            <Typography variant="h6" gutterBottom>
              <TrendIcon sx={{ mr: 1, verticalAlign: 'middle' }} />
              Month-wise Variance Trend
            </Typography>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Period</TableCell>
                    <TableCell align="right">Books Outward</TableCell>
                    <TableCell align="right">GSTR-1</TableCell>
                    <TableCell align="right">Outward Variance</TableCell>
                    <TableCell align="right">Books ITC</TableCell>
                    <TableCell align="right">2B ITC</TableCell>
                    <TableCell align="right">ITC Variance</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(trendData?.rows || []).map((r, i) => (
                    <TableRow key={i}>
                      <TableCell>{r.period}</TableCell>
                      <TableCell align="right">₹{fmt(r.booksOutward)}</TableCell>
                      <TableCell align="right">₹{fmt(r.gstr1)}</TableCell>
                      <TableCell align="right" sx={{ 
                        color: r.outwardVariance > 0 ? 'success.main' : r.outwardVariance < 0 ? 'error.main' : 'inherit',
                        fontWeight: 'bold'
                      }}>
                        ₹{fmt(r.outwardVariance)}
                      </TableCell>
                      <TableCell align="right">₹{fmt(r.booksItc)}</TableCell>
                      <TableCell align="right">₹{fmt(r.g2bItc)}</TableCell>
                      <TableCell align="right" sx={{ 
                        color: r.itcVariance > 0 ? 'warning.main' : r.itcVariance < 0 ? 'error.main' : 'inherit',
                        fontWeight: 'bold'
                      }}>
                        ₹{fmt(r.itcVariance)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>

          {/* Top 10 Vendors & Customers */}
          <Grid container spacing={3}>
            <Grid item xs={12} md={6}>
              <Paper sx={{ p: 3 }}>
                <Typography variant="h6" gutterBottom color="error">
                  Top 10 Vendors Causing ITC Gaps
                </Typography>
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>#</TableCell>
                        <TableCell>Vendor</TableCell>
                        <TableCell align="right">Invoices</TableCell>
                        <TableCell align="right">Missing ITC</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(topVendors?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{i + 1}</TableCell>
                          <TableCell>
                            <Typography variant="body2" noWrap sx={{ maxWidth: 150 }}>{r.supplier_name}</Typography>
                            <Typography variant="caption" color="textSecondary" sx={{ fontFamily: 'monospace' }}>
                              {r.supplier_gstin}
                            </Typography>
                          </TableCell>
                          <TableCell align="right">{fmtInt(r.inv_count)}</TableCell>
                          <TableCell align="right" sx={{ color: 'error.main', fontWeight: 'bold' }}>
                            ₹{fmt(r.missing_itc)}
                          </TableCell>
                        </TableRow>
                      ))}
                      {(!topVendors?.rows || topVendors.rows.length === 0) && (
                        <TableRow>
                          <TableCell colSpan={4} align="center">
                            <CheckIcon color="success" /> No ITC gaps
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Paper>
            </Grid>
            <Grid item xs={12} md={6}>
              <Paper sx={{ p: 3 }}>
                <Typography variant="h6" gutterBottom color="warning.dark">
                  Top 10 Customers Causing Outward Gaps
                </Typography>
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>#</TableCell>
                        <TableCell>Customer</TableCell>
                        <TableCell align="right">Invoices</TableCell>
                        <TableCell align="right">Missing Tax</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(topCustomers?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{i + 1}</TableCell>
                          <TableCell>
                            <Typography variant="body2" noWrap sx={{ maxWidth: 150 }}>{r.customer_name}</Typography>
                            <Typography variant="caption" color="textSecondary" sx={{ fontFamily: 'monospace' }}>
                              {r.customer_gstin || 'B2C'}
                            </Typography>
                          </TableCell>
                          <TableCell align="right">{fmtInt(r.inv_count)}</TableCell>
                          <TableCell align="right" sx={{ color: 'warning.main', fontWeight: 'bold' }}>
                            ₹{fmt(r.missing_tax)}
                          </TableCell>
                        </TableRow>
                      ))}
                      {(!topCustomers?.rows || topCustomers.rows.length === 0) && (
                        <TableRow>
                          <TableCell colSpan={4} align="center">
                            <CheckIcon color="success" /> All sales in GSTR-1
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Paper>
            </Grid>
          </Grid>
        </>
      )}
    </Box>
  );
}
