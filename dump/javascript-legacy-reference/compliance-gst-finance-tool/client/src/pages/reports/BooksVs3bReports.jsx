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

export default function BooksVs3bReports() {
  const { selectedClient, selectedFinancialYear: fy, selectFinancialYear: setFy } = useContext(WorkspaceContext);
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const tabs = [
    { label: 'Output Tax Comparison', key: 'outputComparison' },
    { label: 'Net Payable Summary', key: 'netPayable' },
  ];
  const activeTabKey = tabs[tab].key;

  const tableColumns = useMemo(() => {
    switch (activeTabKey) {
      case 'outputComparison':
        return [
          { id: 'period', label: 'Period' },
          { id: 'books_taxable', label: 'Books Taxable', exportValue: (row) => row.books?.taxable },
          { id: 'books_igst', label: 'Books IGST', exportValue: (row) => row.books?.igst },
          { id: 'books_cgst', label: 'Books CGST', exportValue: (row) => row.books?.cgst },
          { id: 'books_sgst', label: 'Books SGST', exportValue: (row) => row.books?.sgst },
          { id: 'gstr3b_igst', label: '3B IGST', exportValue: (row) => row.gstr3b?.igst },
          { id: 'gstr3b_cgst', label: '3B CGST', exportValue: (row) => row.gstr3b?.cgst },
          { id: 'gstr3b_sgst', label: '3B SGST', exportValue: (row) => row.gstr3b?.sgst },
          { id: 'variance', label: 'Variance' },
        ];
      case 'netPayable':
        return [
          { id: 'return_period', label: 'Period' },
          { id: 'total_payable', label: 'Total Payable' },
          { id: 'cash_paid', label: 'Cash Paid' },
          { id: 'itc_used', label: 'ITC Utilized' },
          { id: 'interest', label: 'Interest' },
          { id: 'late_fee', label: 'Late Fee' },
          { id: 'filing_status', label: 'Filing Status' },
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
        case 'outputComparison':
          res = await coreReportsAPI.getOutputComparison(selectedClient.id, params);
          break;
        case 'netPayable':
          res = await coreReportsAPI.getNetPayable(selectedClient.id, params);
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
    downloadCsv(`books_vs_3b_${tabs[tab].key}_${fy?.year || 'report'}.csv`, rows, exportColumns);
  };

  if (!selectedClient) {
    return <Alert severity="info">Please select a client to view reports.</Alert>;
  }

  // Calculate totals
  const totals = (data?.rows || []).reduce((acc, r) => ({
    booksTax: acc.booksTax + (r.books?.total || 0),
    gstr3bTax: acc.gstr3bTax + (r.gstr3b?.total || 0),
    variance: acc.variance + (r.variance || 0),
  }), { booksTax: 0, gstr3bTax: 0, variance: 0 });

  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
        <Typography variant="h5">Books vs GSTR-3B (Books Control Reports)</Typography>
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
              {/* Output Tax Comparison */}
              <TabPanel value={tab} index={0}>
                <Grid container spacing={2} sx={{ mb: 2 }}>
                  <Grid item xs={4}>
                    <Card><CardContent>
                      <Typography color="textSecondary">Books Output Tax (Year)</Typography>
                      <Typography variant="h5">₹{fmt(totals.booksTax)}</Typography>
                    </CardContent></Card>
                  </Grid>
                  <Grid item xs={4}>
                    <Card><CardContent>
                      <Typography color="textSecondary">GSTR-3B Filed (Year)</Typography>
                      <Typography variant="h5">₹{fmt(totals.gstr3bTax)}</Typography>
                    </CardContent></Card>
                  </Grid>
                  <Grid item xs={4}>
                    <Card sx={{ bgcolor: totals.variance > 0 ? 'success.light' : totals.variance < 0 ? 'error.light' : 'grey.100' }}>
                      <CardContent>
                        <Typography color="textSecondary">Net Variance</Typography>
                        <Typography variant="h5" color={totals.variance > 0 ? 'success.dark' : totals.variance < 0 ? 'error.dark' : 'textPrimary'}>
                          ₹{fmt(totals.variance)}
                        </Typography>
                        <Typography variant="caption">
                          {totals.variance > 0 ? 'Books > 3B (Under-reported)' : totals.variance < 0 ? 'Books < 3B (Over-reported)' : 'Matched'}
                        </Typography>
                      </CardContent>
                    </Card>
                  </Grid>
                </Grid>

                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Period</TableCell>
                        <TableCell align="right">Books Taxable</TableCell>
                        <TableCell align="right">Books IGST</TableCell>
                        <TableCell align="right">Books CGST</TableCell>
                        <TableCell align="right">Books SGST</TableCell>
                        <TableCell align="right">3B IGST</TableCell>
                        <TableCell align="right">3B CGST</TableCell>
                        <TableCell align="right">3B SGST</TableCell>
                        <TableCell align="right">Variance</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{formatReturnPeriodMMMYY(r.period)}</TableCell>
                          <TableCell align="right">₹{fmt(r.books?.taxable)}</TableCell>
                          <TableCell align="right">{fmt(r.books?.igst)}</TableCell>
                          <TableCell align="right">{fmt(r.books?.cgst)}</TableCell>
                          <TableCell align="right">{fmt(r.books?.sgst)}</TableCell>
                          <TableCell align="right">{fmt(r.gstr3b?.igst)}</TableCell>
                          <TableCell align="right">{fmt(r.gstr3b?.cgst)}</TableCell>
                          <TableCell align="right">{fmt(r.gstr3b?.sgst)}</TableCell>
                          <TableCell align="right" sx={{ 
                            color: r.variance > 0 ? 'success.main' : r.variance < 0 ? 'error.main' : 'inherit',
                            fontWeight: 'bold'
                          }}>
                            ₹{fmt(r.variance)}
                          </TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={9} align="center">No data available</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Net Payable Summary */}
              <TabPanel value={tab} index={1}>
                <Alert severity="info" sx={{ mb: 2 }}>
                  GSTR-3B Net GST Payable movement - Cash paid, ITC utilized, Interest & Late Fees
                </Alert>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Period</TableCell>
                        <TableCell align="right">Total Payable</TableCell>
                        <TableCell align="right">Cash Paid</TableCell>
                        <TableCell align="right">ITC Utilized</TableCell>
                        <TableCell align="right">Interest</TableCell>
                        <TableCell align="right">Late Fee</TableCell>
                        <TableCell>Filing Status</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{formatReturnPeriodMMMYY(r.return_period)}</TableCell>
                          <TableCell align="right">₹{fmt(r.total_payable)}</TableCell>
                          <TableCell align="right">₹{fmt(r.cash_paid)}</TableCell>
                          <TableCell align="right">₹{fmt(r.itc_used)}</TableCell>
                          <TableCell align="right" sx={{ color: parseFloat(r.interest || 0) > 0 ? 'error.main' : 'inherit' }}>
                            ₹{fmt(r.interest)}
                          </TableCell>
                          <TableCell align="right" sx={{ color: parseFloat(r.late_fee || 0) > 0 ? 'warning.main' : 'inherit' }}>
                            ₹{fmt(r.late_fee)}
                          </TableCell>
                          <TableCell>
                            <Chip 
                              label={r.filing_status || 'N/A'}
                              size="small"
                              color={r.filing_status === 'Filed' ? 'success' : r.filing_status === 'Pending' ? 'warning' : 'default'}
                            />
                          </TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={7} align="center">No GSTR-3B data</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>

                {/* Summary Cards */}
                {data?.rows && data.rows.length > 0 && (
                  <Grid container spacing={2} sx={{ mt: 2 }}>
                    <Grid item xs={3}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Total Paid (Cash)</Typography>
                        <Typography variant="h6">₹{fmt(data.rows.reduce((s, r) => s + parseFloat(r.cash_paid || 0), 0))}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={3}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Total ITC Used</Typography>
                        <Typography variant="h6">₹{fmt(data.rows.reduce((s, r) => s + parseFloat(r.itc_used || 0), 0))}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={3}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Total Interest</Typography>
                        <Typography variant="h6" color="error">₹{fmt(data.rows.reduce((s, r) => s + parseFloat(r.interest || 0), 0))}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={3}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Total Late Fees</Typography>
                        <Typography variant="h6" color="warning.main">₹{fmt(data.rows.reduce((s, r) => s + parseFloat(r.late_fee || 0), 0))}</Typography>
                      </CardContent></Card>
                    </Grid>
                  </Grid>
                )}
              </TabPanel>
            </>
          )}
        </>
      )}
    </Box>
  );
}
