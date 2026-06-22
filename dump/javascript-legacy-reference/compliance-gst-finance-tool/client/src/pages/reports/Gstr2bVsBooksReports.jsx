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

const fmt = (v) => Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInt = (v) => Number(v || 0).toLocaleString('en-IN');

function TabPanel({ children, value, index }) {
  return value === index ? <Box sx={{ pt: 2 }}>{children}</Box> : null;
}

export default function Gstr2bVsBooksReports() {
  const { selectedClient, selectedFinancialYear: fy, selectFinancialYear: setFy } = useContext(WorkspaceContext);
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const tabs = [
    { label: 'Missing in 2B (Follow-up)', key: 'missingIn2b' },
    { label: 'Missing in Books (Unbooked)', key: 'missingInBooks' },
    { label: 'Amount Mismatch', key: 'amountMismatch' },
    { label: 'Supplier-wise Missing', key: 'supplierMissing' },
    { label: 'ITC Ageing', key: 'itcAgeing' },
  ];
  const activeTabKey = tabs[tab].key;

  const tableColumns = useMemo(() => {
    switch (activeTabKey) {
      case 'missingIn2b':
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'supplier_gstin', label: 'Supplier GSTIN' },
          { id: 'supplier_name', label: 'Supplier' },
          { id: 'ageBucket', label: 'Ageing' },
          { id: 'taxable_value', label: 'Taxable' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
          { id: 'itcAmount', label: 'ITC Amount' },
        ];
      case 'missingInBooks':
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'supplier_gstin', label: 'Supplier GSTIN' },
          { id: 'supplier_name', label: 'Supplier' },
          { id: 'itc_availability', label: 'Eligibility' },
          { id: 'taxable_value', label: 'Taxable' },
          { id: 'itc', label: 'ITC', exportValue: (row) => (parseFloat(row.igst || 0) + parseFloat(row.cgst || 0) + parseFloat(row.sgst || 0)) },
        ];
      case 'amountMismatch':
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'supplier_gstin', label: 'Supplier GSTIN' },
          { id: 'supplier_name', label: 'Supplier' },
          { id: 'g2b_tax', label: '2B Tax' },
          { id: 'books_tax', label: 'Books Tax' },
          { id: 'tax_diff', label: 'Difference' },
        ];
      case 'supplierMissing':
        return [
          { id: 'supplier_gstin', label: 'Supplier GSTIN' },
          { id: 'supplier_name', label: 'Supplier Name' },
          { id: 'inv_count', label: 'Invoice Count' },
          { id: 'missing_itc', label: 'Missing ITC' },
          { id: 'action', label: 'Action', export: false },
        ];
      case 'itcAgeing':
        return [
          { id: 'age_bucket', label: 'Age Bucket' },
          { id: 'inv_count', label: 'Invoice Count' },
          { id: 'missing_itc', label: 'Missing ITC' },
          { id: 'priority', label: 'Priority', export: false },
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
        case 'missingIn2b':
          res = await coreReportsAPI.getMissingIn2B(selectedClient.id, params);
          break;
        case 'missingInBooks':
          res = await coreReportsAPI.getMissingInBooksInward(selectedClient.id, params);
          break;
        case 'amountMismatch':
          res = await coreReportsAPI.getAmountMismatch(selectedClient.id, params);
          break;
        case 'supplierMissing':
          res = await coreReportsAPI.getSupplierMissing(selectedClient.id, params);
          break;
        case 'itcAgeing':
          res = await coreReportsAPI.getItcAgeing(selectedClient.id, params);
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
    downloadCsv(`gstr2b_vs_books_${tabs[tab].key}_${fy?.year || 'report'}.csv`, rows, exportColumns);
  };

  if (!selectedClient) {
    return <Alert severity="info">Please select a client to view reports.</Alert>;
  }

  const getAgeColor = (bucket) => {
    if (bucket === '>90 days') return 'error';
    if (bucket === '61-90 days') return 'warning';
    if (bucket === '31-60 days') return 'info';
    return 'success';
  };

  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
        <Typography variant="h5">GSTR-2B vs Books (ITC / Purchases)</Typography>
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
              {/* Missing in 2B (ITC at Risk) */}
              <TabPanel value={tab} index={0}>
                {data?.summary && (
                  <Grid container spacing={2} sx={{ mb: 2 }}>
                    <Grid item xs={6}>
                      <Card sx={{ bgcolor: 'error.light' }}><CardContent>
                        <Typography color="white">Invoices Not in GSTR-2B</Typography>
                        <Typography variant="h4" color="white">{fmtInt(data.summary.count)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={6}>
                      <Card sx={{ bgcolor: 'error.main' }}><CardContent>
                        <Typography color="white">ITC at Risk</Typography>
                        <Typography variant="h4" color="white">₹{fmt(data.summary.totalItc)}</Typography>
                      </CardContent></Card>
                    </Grid>
                  </Grid>
                )}
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>Supplier GSTIN</TableCell>
                        <TableCell>Supplier</TableCell>
                        <TableCell>Ageing</TableCell>
                        <TableCell align="right">Taxable</TableCell>
                        <TableCell align="right">IGST</TableCell>
                        <TableCell align="right">CGST</TableCell>
                        <TableCell align="right">SGST</TableCell>
                        <TableCell align="right">ITC Amount</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{r.invoice_number}</TableCell>
                          <TableCell>{r.invoice_date?.substring(0, 10)}</TableCell>
                          <TableCell>{r.supplier_gstin}</TableCell>
                          <TableCell>{r.supplier_name}</TableCell>
                          <TableCell>
                            <Chip label={r.ageBucket} size="small" color={getAgeColor(r.ageBucket)} />
                          </TableCell>
                          <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                          <TableCell align="right">{fmt(r.igst)}</TableCell>
                          <TableCell align="right">{fmt(r.cgst)}</TableCell>
                          <TableCell align="right">{fmt(r.sgst)}</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 'bold' }}>₹{fmt(r.itcAmount)}</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={10} align="center">All ITC reflected in GSTR-2B! ✓</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Missing in Books */}
              <TabPanel value={tab} index={1}>
                {data?.summary && (
                  <Grid container spacing={2} sx={{ mb: 2 }}>
                    <Grid item xs={6}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Invoices in 2B Not in Books</Typography>
                        <Typography variant="h4" color="warning.main">{fmtInt(data.summary.count)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={6}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Unbooked ITC</Typography>
                        <Typography variant="h4">₹{fmt(data.summary.totalItc)}</Typography>
                      </CardContent></Card>
                    </Grid>
                  </Grid>
                )}
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>Supplier GSTIN</TableCell>
                        <TableCell>Supplier</TableCell>
                        <TableCell>Eligibility</TableCell>
                        <TableCell align="right">Taxable</TableCell>
                        <TableCell align="right">ITC</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{r.invoice_number}</TableCell>
                          <TableCell>{r.invoice_date?.substring(0, 10)}</TableCell>
                          <TableCell>{r.supplier_gstin}</TableCell>
                          <TableCell>{r.supplier_name}</TableCell>
                          <TableCell>
                            <Chip 
                              label={r.itc_availability || 'N/A'} 
                              size="small" 
                              color={r.itc_availability?.includes('Y') || r.itc_availability?.includes('Available') ? 'success' : 'default'} 
                            />
                          </TableCell>
                          <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                          <TableCell align="right">₹{fmt(parseFloat(r.igst || 0) + parseFloat(r.cgst || 0) + parseFloat(r.sgst || 0))}</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={7} align="center">All 2B invoices are booked! ✓</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Amount Mismatch */}
              <TabPanel value={tab} index={2}>
                <Alert severity="info" sx={{ mb: 2 }}>
                  Invoices matched by number but with ITC amount difference (Total: {data?.count || 0})
                </Alert>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>Supplier GSTIN</TableCell>
                        <TableCell>Supplier</TableCell>
                        <TableCell align="right">2B Tax</TableCell>
                        <TableCell align="right">Books Tax</TableCell>
                        <TableCell align="right">Difference</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{r.invoice_number}</TableCell>
                          <TableCell>{r.invoice_date?.substring(0, 10)}</TableCell>
                          <TableCell>{r.supplier_gstin}</TableCell>
                          <TableCell>{r.supplier_name}</TableCell>
                          <TableCell align="right">₹{fmt(r.g2b_tax)}</TableCell>
                          <TableCell align="right">₹{fmt(r.books_tax)}</TableCell>
                          <TableCell align="right" sx={{ color: parseFloat(r.tax_diff) > 0 ? 'green' : 'red', fontWeight: 'bold' }}>
                            ₹{fmt(r.tax_diff)}
                          </TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={7} align="center">No amount mismatches</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Supplier-wise Missing */}
              <TabPanel value={tab} index={3}>
                <Alert severity="warning" sx={{ mb: 2 }}>
                  Suppliers with ITC in books not appearing in GSTR-2B - use for follow-up
                </Alert>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Supplier GSTIN</TableCell>
                        <TableCell>Supplier Name</TableCell>
                        <TableCell align="right">Invoice Count</TableCell>
                        <TableCell align="right">Missing ITC</TableCell>
                        <TableCell>Action</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell sx={{ fontFamily: 'monospace' }}>{r.supplier_gstin}</TableCell>
                          <TableCell>{r.supplier_name}</TableCell>
                          <TableCell align="right">{fmtInt(r.inv_count)}</TableCell>
                          <TableCell align="right" sx={{ color: 'error.main', fontWeight: 'bold' }}>
                            ₹{fmt(r.missing_itc)}
                          </TableCell>
                          <TableCell>
                            <Chip label="Follow Up" size="small" color="warning" />
                          </TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={5} align="center">No missing ITC by supplier</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* ITC Ageing */}
              <TabPanel value={tab} index={4}>
                <Grid container spacing={2} sx={{ mb: 2 }}>
                  {(data?.rows || []).map((r, i) => (
                    <Grid item xs={6} md={3} key={i}>
                      <Card sx={{ 
                        bgcolor: r.age_bucket === '>90 days' ? 'error.light' : 
                                 r.age_bucket === '61-90 days' ? 'warning.light' :
                                 r.age_bucket === '31-60 days' ? 'info.light' : 'success.light'
                      }}>
                        <CardContent>
                          <Typography variant="subtitle2">{r.age_bucket}</Typography>
                          <Typography variant="h5">₹{fmt(r.missing_itc)}</Typography>
                          <Typography variant="caption">{fmtInt(r.inv_count)} invoices</Typography>
                        </CardContent>
                      </Card>
                    </Grid>
                  ))}
                </Grid>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Age Bucket</TableCell>
                        <TableCell align="right">Invoice Count</TableCell>
                        <TableCell align="right">Missing ITC</TableCell>
                        <TableCell>Priority</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>
                            <Chip label={r.age_bucket} size="small" color={getAgeColor(r.age_bucket)} />
                          </TableCell>
                          <TableCell align="right">{fmtInt(r.inv_count)}</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 'bold' }}>₹{fmt(r.missing_itc)}</TableCell>
                          <TableCell>
                            <Chip 
                              label={r.age_bucket === '>90 days' ? 'Critical' : r.age_bucket === '61-90 days' ? 'High' : 'Medium'} 
                              size="small"
                              color={r.age_bucket === '>90 days' ? 'error' : r.age_bucket === '61-90 days' ? 'warning' : 'info'}
                            />
                          </TableCell>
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
