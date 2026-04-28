import React, { useState, useEffect, useContext, useMemo } from 'react';
import {
  Box, Paper, Typography, Tabs, Tab, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, Alert, CircularProgress,
  Card, CardContent, Grid, Chip, Button,
} from '@mui/material';
import { FileDownload as ExportIcon } from '@mui/icons-material';
import { WorkspaceContext } from '../../context/WorkspaceContext';
import FinancialYearSelector from '../../components/common/FinancialYearSelector';
import ColumnVisibilityMenu from '../../components/common/ColumnVisibilityMenu';
import { coreReportsAPI } from '../../services/api';
import { buildColumnVisibilityStyles, getVisibleColumns } from '../../utils/columnVisibility';
import { downloadCsv } from '../../utils/csv';
import { formatReturnPeriodMMMYY } from '../../utils/dateUtils';

const fmt = (v) => Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInt = (v) => Number(v || 0).toLocaleString('en-IN');

function TabPanel({ children, value, index }) {
  return value === index ? <Box sx={{ pt: 2 }}>{children}</Box> : null;
}

export default function Gstr3bVs2bReports() {
  const { selectedClient, selectedFinancialYear: fy, selectFinancialYear: setFy } = useContext(WorkspaceContext);
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const tabs = [
    { label: 'ITC Available vs Claimed', key: 'itcComparison' },
    { label: 'Vendor-wise Variance', key: 'vendorVariance' },
  ];
  const activeTabKey = tabs[tab].key;

  const tableColumns = useMemo(() => {
    switch (activeTabKey) {
      case 'itcComparison':
        return [
          { id: 'period', label: 'Period' },
          { id: 'total2b', label: '2B Total ITC' },
          { id: 'available', label: '2B Eligible ITC' },
          { id: 'claimed', label: '3B Claimed ITC' },
          { id: 'net', label: '3B Net ITC' },
          { id: 'variance', label: 'Variance' },
          { id: 'status', label: 'Status', exportValue: (row) => (row.variance > 0 ? 'Under-claimed' : row.variance < 0 ? 'Over-claimed' : 'Matched') },
        ];
      case 'vendorVariance':
        return [
          { id: 'supplier_gstin', label: 'Supplier GSTIN' },
          { id: 'supplier_name', label: 'Supplier Name' },
          { id: 'inv_count', label: 'Invoice Count' },
          { id: 'total_itc', label: 'Total ITC' },
          { id: 'eligible_itc', label: 'Eligible ITC' },
          { id: 'ineligible_itc', label: 'Ineligible', exportValue: (row) => (parseFloat(row.total_itc || 0) - parseFloat(row.eligible_itc || 0)) },
          { id: 'eligibility_pct', label: 'Eligibility %', exportValue: (row) => {
            const totalItc = parseFloat(row.total_itc || 0);
            const eligibleItc = parseFloat(row.eligible_itc || 0);
            return totalItc > 0 ? Math.round((eligibleItc / totalItc) * 100) : 0;
          } },
        ];
      default:
        return [];
    }
  }, [activeTabKey]);

  const [visibleColumnsMap, setVisibleColumnsMap] = useState({});

  useEffect(() => {
    if (!tableColumns.length) return;
    setVisibleColumnsMap((prev) => {
      if (prev[activeTabKey]) return prev;
      return { ...prev, [activeTabKey]: tableColumns.map((col) => col.id) };
    });
  }, [activeTabKey, tableColumns]);

  const visibleColumns = visibleColumnsMap[activeTabKey] || tableColumns.map((col) => col.id);

  const handleVisibleColumnsChange = (next) => {
    setVisibleColumnsMap((prev) => ({ ...prev, [activeTabKey]: next }));
  };

  const tableSx = useMemo(
    () => buildColumnVisibilityStyles(tableColumns, visibleColumns),
    [tableColumns, visibleColumns]
  );

  const fetchReport = async () => {
    if (!selectedClient?.id || !fy?.id) return;
    setLoading(true);
    setError('');
    try {
      const params = { financialYearId: fy.id };
      let res;
      switch (tabs[tab].key) {
        case 'itcComparison':
          res = await coreReportsAPI.getItcComparison(selectedClient.id, params);
          break;
        case 'vendorVariance':
          res = await coreReportsAPI.getVendorItcVariance(selectedClient.id, params);
          break;
        default:
          return;
      }
      setData(res.data?.data || null);
    } catch (e) {
      setError(e.response?.data?.message || 'Failed to load report');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchReport(); }, [selectedClient?.id, fy?.id, tab]);

  const exportCsv = () => {
    if (!data) return;
    const rows = data.rows || [];
    if (!rows.length) return;
    const exportColumns = getVisibleColumns(tableColumns, visibleColumns).filter((col) => col.export !== false);
    downloadCsv(`gstr3b_vs_2b_${tabs[tab].key}_${fy?.year || 'report'}.csv`, rows, exportColumns);
  };

  if (!selectedClient) {
    return <Alert severity="info">Please select a client to view reports.</Alert>;
  }

  // Calculate totals for summary
  const totals = (data?.rows || []).reduce((acc, r) => ({
    available: acc.available + (r.available || 0),
    claimed: acc.claimed + (r.claimed || 0),
    variance: acc.variance + (r.variance || 0),
  }), { available: 0, claimed: 0, variance: 0 });

  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
        <Typography variant="h5">GSTR-3B vs GSTR-2B (ITC Claim Control)</Typography>
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'center' }}>
          <FinancialYearSelector
            clientId={selectedClient?.id}
            selectedFinancialYear={fy}
            onFinancialYearChange={setFy}
            showReturnPeriod={false}
          />
          <Button variant="outlined" startIcon={<ExportIcon />} onClick={exportCsv} disabled={!data}>
            Export
          </Button>
          <ColumnVisibilityMenu
            columns={tableColumns}
            visibleColumns={visibleColumns}
            onChange={handleVisibleColumnsChange}
          />
        </Box>
      </Box>

      {!fy?.id ? (
        <Alert severity="info">Select a financial year to generate the report.</Alert>
      ) : (
        <>
          <Paper sx={{ mb: 2 }}>
            <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
              {tabs.map((t) => <Tab key={t.key} label={t.label} />)}
            </Tabs>
          </Paper>

          {loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>
          ) : error ? (
            <Alert severity="error">{error}</Alert>
          ) : (
            <>
              {/* ITC Available vs Claimed */}
              <TabPanel value={tab} index={0}>
                <Grid container spacing={2} sx={{ mb: 2 }}>
                  <Grid item xs={4}>
                    <Card sx={{ bgcolor: 'success.light' }}><CardContent>
                      <Typography>Total Available in 2B</Typography>
                      <Typography variant="h5">₹{fmt(totals.available)}</Typography>
                    </CardContent></Card>
                  </Grid>
                  <Grid item xs={4}>
                    <Card sx={{ bgcolor: 'primary.light' }}><CardContent>
                      <Typography>Total Claimed in 3B</Typography>
                      <Typography variant="h5">₹{fmt(totals.claimed)}</Typography>
                    </CardContent></Card>
                  </Grid>
                  <Grid item xs={4}>
                    <Card sx={{ bgcolor: totals.variance > 0 ? 'warning.light' : 'info.light' }}><CardContent>
                      <Typography>Net Variance</Typography>
                      <Typography variant="h5" color={totals.variance > 0 ? 'warning.dark' : 'info.dark'}>
                        ₹{fmt(totals.variance)}
                      </Typography>
                      <Typography variant="caption">
                        {totals.variance > 0 ? 'Under-claimed' : totals.variance < 0 ? 'Over-claimed' : 'Matched'}
                      </Typography>
                    </CardContent></Card>
                  </Grid>
                </Grid>

                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Period</TableCell>
                        <TableCell align="right">2B Total ITC</TableCell>
                        <TableCell align="right">2B Eligible ITC</TableCell>
                        <TableCell align="right">3B Claimed ITC</TableCell>
                        <TableCell align="right">3B Net ITC</TableCell>
                        <TableCell align="right">Variance</TableCell>
                        <TableCell>Status</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{formatReturnPeriodMMMYY(r.period)}</TableCell>
                          <TableCell align="right">₹{fmt(r.total2b)}</TableCell>
                          <TableCell align="right">₹{fmt(r.available)}</TableCell>
                          <TableCell align="right">₹{fmt(r.claimed)}</TableCell>
                          <TableCell align="right">₹{fmt(r.net)}</TableCell>
                          <TableCell align="right" sx={{ 
                            color: r.variance > 0 ? 'warning.dark' : r.variance < 0 ? 'error.main' : 'success.main',
                            fontWeight: 'bold' 
                          }}>
                            ₹{fmt(r.variance)}
                          </TableCell>
                          <TableCell>
                            <Chip 
                              label={r.variance > 0 ? 'Under-claimed' : r.variance < 0 ? 'Over-claimed' : 'Matched'}
                              size="small"
                              color={r.variance > 0 ? 'warning' : r.variance < 0 ? 'error' : 'success'}
                            />
                          </TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={7} align="center">No data available</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Vendor-wise Variance */}
              <TabPanel value={tab} index={1}>
                <Alert severity="info" sx={{ mb: 2 }}>
                  Top 50 vendors by ITC value with eligibility breakdown
                </Alert>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Supplier GSTIN</TableCell>
                        <TableCell>Supplier Name</TableCell>
                        <TableCell align="right">Invoice Count</TableCell>
                        <TableCell align="right">Total ITC</TableCell>
                        <TableCell align="right">Eligible ITC</TableCell>
                        <TableCell align="right">Ineligible</TableCell>
                        <TableCell>Eligibility %</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => {
                        const totalItc = parseFloat(r.total_itc || 0);
                        const eligibleItc = parseFloat(r.eligible_itc || 0);
                        const pct = totalItc > 0 ? Math.round((eligibleItc / totalItc) * 100) : 0;
                        return (
                          <TableRow key={i}>
                            <TableCell sx={{ fontFamily: 'monospace' }}>{r.supplier_gstin}</TableCell>
                            <TableCell>{r.supplier_name}</TableCell>
                            <TableCell align="right">{fmtInt(r.inv_count)}</TableCell>
                            <TableCell align="right">₹{fmt(r.total_itc)}</TableCell>
                            <TableCell align="right" sx={{ color: 'success.main' }}>₹{fmt(r.eligible_itc)}</TableCell>
                            <TableCell align="right" sx={{ color: 'error.main' }}>₹{fmt(totalItc - eligibleItc)}</TableCell>
                            <TableCell>
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                <Box sx={{ 
                                  width: 60, 
                                  height: 8, 
                                  bgcolor: 'grey.200', 
                                  borderRadius: 1,
                                  overflow: 'hidden' 
                                }}>
                                  <Box sx={{ 
                                    width: `${pct}%`, 
                                    height: '100%', 
                                    bgcolor: pct >= 80 ? 'success.main' : pct >= 50 ? 'warning.main' : 'error.main' 
                                  }} />
                                </Box>
                                <Typography variant="caption">{pct}%</Typography>
                              </Box>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={7} align="center">No vendor data</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>
            </>
          )}
        </>
      )}
    </Box>
  );
}
