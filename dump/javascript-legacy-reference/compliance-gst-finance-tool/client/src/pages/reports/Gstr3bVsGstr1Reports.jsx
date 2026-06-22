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

export default function Gstr3bVsGstr1Reports() {
  const { selectedClient, selectedFinancialYear: fy, selectFinancialYear: setFy } = useContext(WorkspaceContext);
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const tabs = [
    { label: 'Liability Variance', key: 'liabilityVariance' },
    { label: 'Rate-wise Outward', key: 'rateWise' },
    { label: 'Section-wise', key: 'sectionWise' },
    { label: 'Top Variance Drivers', key: 'topVariance' },
  ];
  const activeTabKey = tabs[tab].key;

  const tableColumns = useMemo(() => {
    switch (activeTabKey) {
      case 'liabilityVariance':
        return [
          { id: 'period', label: 'Period' },
          { id: 'gstr1_taxable', label: 'GSTR-1 Taxable', exportValue: (row) => row.gstr1?.taxable },
          { id: 'gstr1_igst', label: 'GSTR-1 IGST', exportValue: (row) => row.gstr1?.igst },
          { id: 'gstr1_cgst', label: 'GSTR-1 CGST', exportValue: (row) => row.gstr1?.cgst },
          { id: 'gstr1_sgst', label: 'GSTR-1 SGST', exportValue: (row) => row.gstr1?.sgst },
          { id: 'gstr3b_igst', label: '3B IGST', exportValue: (row) => row.gstr3b?.igst },
          { id: 'gstr3b_cgst', label: '3B CGST', exportValue: (row) => row.gstr3b?.cgst },
          { id: 'gstr3b_sgst', label: '3B SGST', exportValue: (row) => row.gstr3b?.sgst },
          { id: 'var_igst', label: 'IGST Var', exportValue: (row) => row.variance?.igst },
          { id: 'var_cgst', label: 'CGST Var', exportValue: (row) => row.variance?.cgst },
          { id: 'var_sgst', label: 'SGST Var', exportValue: (row) => row.variance?.sgst },
        ];
      case 'rateWise':
        return [
          { id: 'rate', label: 'Rate (%)' },
          { id: 'taxable', label: 'Taxable Value' },
          { id: 'tax', label: 'Tax Amount' },
          { id: 'count', label: 'Invoice Count' },
        ];
      case 'sectionWise':
        return [
          { id: 'section', label: 'Section' },
          { id: 'taxable', label: 'Taxable Value' },
          { id: 'tax', label: 'Tax Amount' },
          { id: 'count', label: 'Invoice Count' },
        ];
      case 'topVariance':
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'receiver_gstin', label: 'Receiver GSTIN' },
          { id: 'receiver_name', label: 'Receiver' },
          { id: 'invoice_type', label: 'Type' },
          { id: 'taxable_value', label: 'Taxable' },
          { id: 'total_tax', label: 'Total Tax' },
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
        case 'liabilityVariance':
          res = await coreReportsAPI.get3b1LiabilityVariance(selectedClient.id, params);
          break;
        case 'rateWise':
          res = await coreReportsAPI.get3b1RateWise(selectedClient.id, params);
          break;
        case 'sectionWise':
          res = await coreReportsAPI.get3b1SectionWise(selectedClient.id, params);
          break;
        case 'topVariance':
          res = await coreReportsAPI.get3b1TopVariance(selectedClient.id, params);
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
    downloadCsv(`gstr3b_vs_gstr1_${tabs[tab].key}_${fy?.year || 'report'}.csv`, rows, exportColumns);
  };

  if (!selectedClient) {
    return <Alert severity="info">Please select a client to view reports.</Alert>;
  }

  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
        <Typography variant="h5">GSTR-3B vs GSTR-1 (Outward Liability Control)</Typography>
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
              {tabs.map((t, i) => <Tab key={t.key} label={t.label} />)}
            </Tabs>
          </Paper>

          {loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>
          ) : error ? (
            <Alert severity="error">{error}</Alert>
          ) : (
            <>
              {/* Liability Variance */}
              <TabPanel value={tab} index={0}>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Period</TableCell>
                        <TableCell align="right">GSTR-1 Taxable</TableCell>
                        <TableCell align="right">GSTR-1 IGST</TableCell>
                        <TableCell align="right">GSTR-1 CGST</TableCell>
                        <TableCell align="right">GSTR-1 SGST</TableCell>
                        <TableCell align="right">3B IGST</TableCell>
                        <TableCell align="right">3B CGST</TableCell>
                        <TableCell align="right">3B SGST</TableCell>
                        <TableCell align="right">IGST Var</TableCell>
                        <TableCell align="right">CGST Var</TableCell>
                        <TableCell align="right">SGST Var</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{formatReturnPeriodMMMYY(r.period)}</TableCell>
                          <TableCell align="right">{fmt(r.gstr1?.taxable)}</TableCell>
                          <TableCell align="right">{fmt(r.gstr1?.igst)}</TableCell>
                          <TableCell align="right">{fmt(r.gstr1?.cgst)}</TableCell>
                          <TableCell align="right">{fmt(r.gstr1?.sgst)}</TableCell>
                          <TableCell align="right">{fmt(r.gstr3b?.igst)}</TableCell>
                          <TableCell align="right">{fmt(r.gstr3b?.cgst)}</TableCell>
                          <TableCell align="right">{fmt(r.gstr3b?.sgst)}</TableCell>
                          <TableCell align="right" sx={{ color: r.variance?.igst > 0 ? 'green' : r.variance?.igst < 0 ? 'red' : 'inherit' }}>
                            {fmt(r.variance?.igst)}
                          </TableCell>
                          <TableCell align="right" sx={{ color: r.variance?.cgst > 0 ? 'green' : r.variance?.cgst < 0 ? 'red' : 'inherit' }}>
                            {fmt(r.variance?.cgst)}
                          </TableCell>
                          <TableCell align="right" sx={{ color: r.variance?.sgst > 0 ? 'green' : r.variance?.sgst < 0 ? 'red' : 'inherit' }}>
                            {fmt(r.variance?.sgst)}
                          </TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={11} align="center">No data available</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Rate-wise */}
              <TabPanel value={tab} index={1}>
                <Grid container spacing={2} sx={{ mb: 2 }}>
                  {(data?.rows || []).map((r, i) => (
                    <Grid item xs={6} md={3} key={i}>
                      <Card>
                        <CardContent>
                          <Typography color="textSecondary">{r.rate}% Rate</Typography>
                          <Typography variant="h6">₹{fmt(r.taxable)}</Typography>
                          <Typography variant="body2">Tax: ₹{fmt(r.tax)}</Typography>
                          <Typography variant="caption" color="textSecondary">{fmtInt(r.count)} invoices</Typography>
                        </CardContent>
                      </Card>
                    </Grid>
                  ))}
                </Grid>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Rate (%)</TableCell>
                        <TableCell align="right">Taxable Value</TableCell>
                        <TableCell align="right">Tax Amount</TableCell>
                        <TableCell align="right">Invoice Count</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell><Chip label={`${r.rate}%`} size="small" /></TableCell>
                          <TableCell align="right">₹{fmt(r.taxable)}</TableCell>
                          <TableCell align="right">₹{fmt(r.tax)}</TableCell>
                          <TableCell align="right">{fmtInt(r.count)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Section-wise */}
              <TabPanel value={tab} index={2}>
                <Grid container spacing={2} sx={{ mb: 2 }}>
                  {(data?.rows || []).map((r, i) => (
                    <Grid item xs={6} md={3} key={i}>
                      <Card>
                        <CardContent>
                          <Typography color="textSecondary">{r.section}</Typography>
                          <Typography variant="h6">₹{fmt(r.taxable)}</Typography>
                          <Typography variant="body2">Tax: ₹{fmt(r.tax)}</Typography>
                          <Typography variant="caption" color="textSecondary">{fmtInt(r.count)} invoices</Typography>
                        </CardContent>
                      </Card>
                    </Grid>
                  ))}
                </Grid>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Section</TableCell>
                        <TableCell align="right">Taxable Value</TableCell>
                        <TableCell align="right">Tax Amount</TableCell>
                        <TableCell align="right">Invoice Count</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>
                            <Chip 
                              label={r.section} 
                              size="small" 
                              color={r.section === 'B2B' ? 'primary' : r.section === 'Exports' ? 'success' : 'default'} 
                            />
                          </TableCell>
                          <TableCell align="right">₹{fmt(r.taxable)}</TableCell>
                          <TableCell align="right">₹{fmt(r.tax)}</TableCell>
                          <TableCell align="right">{fmtInt(r.count)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Top Variance Drivers */}
              <TabPanel value={tab} index={3}>
                <Alert severity="info" sx={{ mb: 2 }}>
                  Top 20 invoices by tax value (potential variance drivers)
                </Alert>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>Receiver GSTIN</TableCell>
                        <TableCell>Receiver</TableCell>
                        <TableCell>Type</TableCell>
                        <TableCell align="right">Taxable</TableCell>
                        <TableCell align="right">Total Tax</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{r.invoice_number}</TableCell>
                          <TableCell>{r.invoice_date?.substring(0, 10)}</TableCell>
                          <TableCell>{r.receiver_gstin}</TableCell>
                          <TableCell>{r.receiver_name}</TableCell>
                          <TableCell>{r.invoice_type}</TableCell>
                          <TableCell align="right">₹{fmt(r.taxable_value)}</TableCell>
                          <TableCell align="right">₹{fmt(r.total_tax)}</TableCell>
                        </TableRow>
                      ))}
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
