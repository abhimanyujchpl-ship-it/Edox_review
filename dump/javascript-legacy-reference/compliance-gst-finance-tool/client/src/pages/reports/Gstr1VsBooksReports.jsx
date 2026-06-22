import React, { useState, useEffect, useContext, useMemo } from 'react';
import {
  Box, Paper, Typography, Tabs, Tab, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, Alert, CircularProgress,
  Card, CardContent, Grid, Chip, Button, Tooltip, IconButton,
} from '@mui/material';
import {
  FileDownload as ExportIcon,
  Warning as WarningIcon,
  Error as ErrorIcon,
  CheckCircle as CheckIcon,
  CompareArrows as CompareIcon,
} from '@mui/icons-material';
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

export default function Gstr1VsBooksReports() {
  const { selectedClient, selectedFinancialYear: fy, selectFinancialYear: setFy } = useContext(WorkspaceContext);
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const tabs = [
    { label: 'Missing in GSTR-1', key: 'missingInGstr1' },
    { label: 'Missing in Books', key: 'missingInBooks' },
    { label: 'Value/Tax Diff', key: 'valueMismatch' },
    { label: 'POS Mismatch', key: 'posMismatch' },
    { label: 'Tax Type Mismatch', key: 'taxTypeMismatch' },
    { label: 'Rate Mismatch', key: 'rateMismatch' },
    { label: 'Date Mismatch', key: 'dateMismatch' },
    { label: 'CN/DN Mismatch', key: 'cdnMismatch' },
    { label: 'B2B/B2C Mismatch', key: 'b2bB2cMismatch' },
    { label: 'HSN Summary', key: 'hsnSummary' },
  ];
  const activeTabKey = tabs[tab].key;

  const tableColumns = useMemo(() => {
    switch (activeTabKey) {
      case 'missingInGstr1':
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'customer_gstin', label: 'Customer GSTIN' },
          { id: 'customer_name', label: 'Customer' },
          { id: 'taxable_value', label: 'Taxable' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
          { id: 'total_tax', label: 'Total Tax' },
        ];
      case 'missingInBooks':
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'receiver_gstin', label: 'Receiver GSTIN' },
          { id: 'receiver_name', label: 'Receiver' },
          { id: 'invoice_type', label: 'Type' },
          { id: 'taxable_value', label: 'Taxable' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
        ];
      case 'valueMismatch':
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'gstr1_date', label: 'GSTR-1 Date' },
          { id: 'books_date', label: 'Books Date' },
          { id: 'receiver_gstin', label: 'GSTIN' },
          { id: 'gstr1_taxable', label: 'GSTR-1 Taxable' },
          { id: 'books_taxable', label: 'Books Taxable' },
          { id: 'taxable_diff', label: 'Taxable Diff' },
          { id: 'tax_diff', label: 'Tax Diff' },
        ];
      case 'posMismatch':
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'receiver_gstin', label: 'GSTIN' },
          { id: 'receiver_name', label: 'Customer' },
          { id: 'gstr1_pos', label: 'GSTR-1 POS' },
          { id: 'books_pos', label: 'Books POS' },
          { id: 'taxable_value', label: 'Taxable' },
        ];
      case 'taxTypeMismatch':
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'receiver_gstin', label: 'GSTIN' },
          { id: 'gstr1_tax_type', label: 'GSTR-1 Tax Type' },
          { id: 'books_tax_type', label: 'Books Tax Type' },
          { id: 'taxable_value', label: 'Taxable' },
        ];
      case 'rateMismatch':
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'receiver_gstin', label: 'GSTIN' },
          { id: 'receiver_name', label: 'Customer' },
          { id: 'gstr1_rate', label: 'GSTR-1 Rate' },
          { id: 'books_rate', label: 'Books Rate' },
          { id: 'taxable_value', label: 'Taxable' },
        ];
      case 'dateMismatch':
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'gstr1_date', label: 'GSTR-1 Date' },
          { id: 'books_date', label: 'Books Date' },
          { id: 'days_diff', label: 'Days Diff' },
          { id: 'receiver_gstin', label: 'GSTIN' },
          { id: 'receiver_name', label: 'Customer' },
          { id: 'taxable_value', label: 'Taxable' },
        ];
      case 'cdnMismatch':
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'customer_gstin', label: 'GSTIN' },
          { id: 'customer_name', label: 'Name' },
          { id: 'taxable_value', label: 'Taxable' },
        ];
      case 'b2bB2cMismatch':
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'gstr1_type', label: 'GSTR-1 Type' },
          { id: 'books_type', label: 'Books Type' },
          { id: 'receiver_gstin', label: 'GSTR-1 GSTIN' },
          { id: 'customer_gstin', label: 'Books GSTIN' },
          { id: 'taxable_value', label: 'Taxable' },
        ];
      case 'hsnSummary':
        return [
          { id: 'hsn', label: 'HSN/SAC Code' },
          { id: 'count', label: 'Invoice Count' },
          { id: 'taxable', label: 'Taxable Value' },
          { id: 'tax', label: 'Tax Amount' },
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
        case 'missingInGstr1':
          res = await coreReportsAPI.getMissingInGstr1(selectedClient.id, params);
          break;
        case 'missingInBooks':
          res = await coreReportsAPI.getMissingInBooks(selectedClient.id, params);
          break;
        case 'valueMismatch':
          res = await coreReportsAPI.getValueMismatch(selectedClient.id, params);
          break;
        case 'posMismatch':
          res = await coreReportsAPI.getPosMismatch(selectedClient.id, params);
          break;
        case 'taxTypeMismatch':
          res = await coreReportsAPI.getTaxTypeMismatch(selectedClient.id, params);
          break;
        case 'rateMismatch':
          res = await coreReportsAPI.getRateMismatch(selectedClient.id, params);
          break;
        case 'dateMismatch':
          res = await coreReportsAPI.getDateMismatch(selectedClient.id, params);
          break;
        case 'cdnMismatch':
          res = await coreReportsAPI.getCdnMismatch(selectedClient.id, params);
          break;
        case 'b2bB2cMismatch':
          res = await coreReportsAPI.getB2bB2cMismatch(selectedClient.id, params);
          break;
        case 'hsnSummary':
          res = await coreReportsAPI.getHsnSummary(selectedClient.id, params);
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

  const getExportRows = () => {
    if (!data) return [];
    if (activeTabKey === 'hsnSummary') return data.hsnSummary || [];
    if (activeTabKey === 'cdnMismatch') return data.missingInGstr1 || [];
    return data.rows || [];
  };

  const exportCsv = () => {
    const rows = getExportRows();
    if (!rows.length) return;
    const exportColumns = getVisibleColumns(tableColumns, visibleColumns).filter((col) => col.export !== false);
    downloadCsv(`${tabs[tab].key}_${fy?.year || 'report'}.csv`, rows, exportColumns);
  };

  if (!selectedClient) {
    return <Alert severity="info">Please select a client to view reports.</Alert>;
  }

  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
        <Typography variant="h5">GSTR-1 vs Books (Outward Sales)</Typography>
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
              {/* Missing in GSTR-1 */}
              <TabPanel value={tab} index={0}>
                {data?.summary && (
                  <Grid container spacing={2} sx={{ mb: 2 }}>
                    <Grid item xs={4}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Invoices Missing</Typography>
                        <Typography variant="h4" color="error">{fmtInt(data.summary.count)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={4}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Taxable Value</Typography>
                        <Typography variant="h5">₹{fmt(data.summary.taxableValue)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={4}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Tax Impact</Typography>
                        <Typography variant="h5" color="error">₹{fmt(data.summary.totalTax)}</Typography>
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
                        <TableCell>Customer GSTIN</TableCell>
                        <TableCell>Customer</TableCell>
                        <TableCell align="right">Taxable</TableCell>
                        <TableCell align="right">IGST</TableCell>
                        <TableCell align="right">CGST</TableCell>
                        <TableCell align="right">SGST</TableCell>
                        <TableCell align="right">Total Tax</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{r.invoice_number}</TableCell>
                          <TableCell>{r.invoice_date?.substring(0, 10)}</TableCell>
                          <TableCell>{r.customer_gstin}</TableCell>
                          <TableCell>{r.customer_name}</TableCell>
                          <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                          <TableCell align="right">{fmt(r.igst)}</TableCell>
                          <TableCell align="right">{fmt(r.cgst)}</TableCell>
                          <TableCell align="right">{fmt(r.sgst)}</TableCell>
                          <TableCell align="right">{fmt(r.total_tax)}</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={9} align="center">No mismatches found</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Missing in Books */}
              <TabPanel value={tab} index={1}>
                {data?.summary && (
                  <Grid container spacing={2} sx={{ mb: 2 }}>
                    <Grid item xs={4}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Invoices in GSTR-1 not in Books</Typography>
                        <Typography variant="h4" color="warning.main">{fmtInt(data.summary.count)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={4}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Taxable Value</Typography>
                        <Typography variant="h5">₹{fmt(data.summary.taxableValue)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={4}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Tax Value</Typography>
                        <Typography variant="h5">₹{fmt(data.summary.totalTax)}</Typography>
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
                        <TableCell>Receiver GSTIN</TableCell>
                        <TableCell>Receiver</TableCell>
                        <TableCell>Type</TableCell>
                        <TableCell align="right">Taxable</TableCell>
                        <TableCell align="right">IGST</TableCell>
                        <TableCell align="right">CGST</TableCell>
                        <TableCell align="right">SGST</TableCell>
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
                          <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                          <TableCell align="right">{fmt(r.igst)}</TableCell>
                          <TableCell align="right">{fmt(r.cgst)}</TableCell>
                          <TableCell align="right">{fmt(r.sgst)}</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={9} align="center">No mismatches found</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Value/Tax Mismatch */}
              <TabPanel value={tab} index={2}>
                {data?.summary && (
                  <Grid container spacing={2} sx={{ mb: 2 }}>
                    <Grid item xs={4}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Invoices with Differences</Typography>
                        <Typography variant="h4">{fmtInt(data.summary.count)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={4}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Net Taxable Diff</Typography>
                        <Typography variant="h5" color={data.summary.totalTaxableDiff > 0 ? 'success.main' : 'error'}>
                          ₹{fmt(data.summary.totalTaxableDiff)}
                        </Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={4}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Net Tax Diff</Typography>
                        <Typography variant="h5" color={data.summary.totalTaxDiff > 0 ? 'success.main' : 'error'}>
                          ₹{fmt(data.summary.totalTaxDiff)}
                        </Typography>
                      </CardContent></Card>
                    </Grid>
                  </Grid>
                )}
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>GSTR-1 Date</TableCell>
                        <TableCell>Books Date</TableCell>
                        <TableCell>GSTIN</TableCell>
                        <TableCell align="right">GSTR-1 Taxable</TableCell>
                        <TableCell align="right">Books Taxable</TableCell>
                        <TableCell align="right">Taxable Diff</TableCell>
                        <TableCell align="right">Tax Diff</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{r.invoice_number}</TableCell>
                          <TableCell>{r.gstr1_date?.substring(0, 10)}</TableCell>
                          <TableCell>{r.books_date?.substring(0, 10)}</TableCell>
                          <TableCell>{r.receiver_gstin}</TableCell>
                          <TableCell align="right">{fmt(r.gstr1_taxable)}</TableCell>
                          <TableCell align="right">{fmt(r.books_taxable)}</TableCell>
                          <TableCell align="right" sx={{ color: r.taxable_diff > 0 ? 'green' : 'red' }}>
                            {fmt(r.taxable_diff)}
                          </TableCell>
                          <TableCell align="right" sx={{ color: r.tax_diff > 0 ? 'green' : 'red' }}>
                            {fmt(r.tax_diff)}
                          </TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={8} align="center">No value differences found</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* POS Mismatch */}
              <TabPanel value={tab} index={3}>
                <Alert severity="info" sx={{ mb: 2 }}>
                  Invoices where Place of Supply differs between GSTR-1 and Books (Total: {data?.count || 0})
                </Alert>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>GSTIN</TableCell>
                        <TableCell>Customer</TableCell>
                        <TableCell>GSTR-1 POS</TableCell>
                        <TableCell>Books POS</TableCell>
                        <TableCell align="right">Taxable</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{r.invoice_number}</TableCell>
                          <TableCell>{r.invoice_date?.substring(0, 10)}</TableCell>
                          <TableCell>{r.receiver_gstin}</TableCell>
                          <TableCell>{r.receiver_name}</TableCell>
                          <TableCell><Chip label={r.gstr1_pos || 'N/A'} size="small" /></TableCell>
                          <TableCell><Chip label={r.books_pos || 'N/A'} size="small" color="warning" /></TableCell>
                          <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={7} align="center">No POS mismatches</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Tax Type Mismatch */}
              <TabPanel value={tab} index={4}>
                <Alert severity="warning" sx={{ mb: 2 }}>
                  Invoices with IGST ↔ CGST/SGST mismatch (Total: {data?.count || 0})
                </Alert>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>GSTIN</TableCell>
                        <TableCell>GSTR-1 Tax Type</TableCell>
                        <TableCell>Books Tax Type</TableCell>
                        <TableCell align="right">Taxable</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{r.invoice_number}</TableCell>
                          <TableCell>{r.invoice_date?.substring(0, 10)}</TableCell>
                          <TableCell>{r.receiver_gstin}</TableCell>
                          <TableCell><Chip label={r.gstr1_tax_type} size="small" color="primary" /></TableCell>
                          <TableCell><Chip label={r.books_tax_type} size="small" color="secondary" /></TableCell>
                          <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={6} align="center">No tax type mismatches</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Rate Mismatch */}
              <TabPanel value={tab} index={5}>
                <Alert severity="info" sx={{ mb: 2 }}>
                  Invoices with different tax rates (Total: {data?.count || 0})
                </Alert>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>GSTIN</TableCell>
                        <TableCell>Customer</TableCell>
                        <TableCell align="right">GSTR-1 Rate</TableCell>
                        <TableCell align="right">Books Rate</TableCell>
                        <TableCell align="right">Taxable</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{r.invoice_number}</TableCell>
                          <TableCell>{r.invoice_date?.substring(0, 10)}</TableCell>
                          <TableCell>{r.receiver_gstin}</TableCell>
                          <TableCell>{r.receiver_name}</TableCell>
                          <TableCell align="right">{r.gstr1_rate}%</TableCell>
                          <TableCell align="right">{r.books_rate}%</TableCell>
                          <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={7} align="center">No rate mismatches</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Date Mismatch */}
              <TabPanel value={tab} index={6}>
                <Alert severity="info" sx={{ mb: 2 }}>
                  Invoices with different dates / periods (Total: {data?.count || 0})
                </Alert>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>GSTR-1 Date</TableCell>
                        <TableCell>Books Date</TableCell>
                        <TableCell>Days Diff</TableCell>
                        <TableCell>GSTIN</TableCell>
                        <TableCell>Customer</TableCell>
                        <TableCell align="right">Taxable</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{r.invoice_number}</TableCell>
                          <TableCell>{r.gstr1_date?.substring(0, 10)}</TableCell>
                          <TableCell>{r.books_date?.substring(0, 10)}</TableCell>
                          <TableCell><Chip label={`${r.days_diff} days`} size="small" color={Math.abs(r.days_diff) > 30 ? 'error' : 'warning'} /></TableCell>
                          <TableCell>{r.receiver_gstin}</TableCell>
                          <TableCell>{r.receiver_name}</TableCell>
                          <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={7} align="center">No date mismatches</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* CDN Mismatch */}
              <TabPanel value={tab} index={7}>
                {data?.summary && (
                  <Grid container spacing={2} sx={{ mb: 2 }}>
                    <Grid item xs={3}>
                      <Card><CardContent>
                        <Typography color="textSecondary">CN/DN in GSTR-1</Typography>
                        <Typography variant="h5">{fmtInt(data.summary.gstr1Count)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={3}>
                      <Card><CardContent>
                        <Typography color="textSecondary">CN/DN in Books</Typography>
                        <Typography variant="h5">{fmtInt(data.summary.booksCount)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={3}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Missing in GSTR-1</Typography>
                        <Typography variant="h5" color="error">{fmtInt(data.summary.missingInGstr1Count)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={3}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Missing in Books</Typography>
                        <Typography variant="h5" color="warning.main">{fmtInt(data.summary.missingInBooksCount)}</Typography>
                      </CardContent></Card>
                    </Grid>
                  </Grid>
                )}
                <Typography variant="subtitle1" sx={{ mb: 1 }}>Credit/Debit Notes Missing in GSTR-1</Typography>
                <TableContainer component={Paper} sx={{ mb: 2 }}>
                  <Table size="small" sx={tableSx}>
                    <TableHead><TableRow>
                      <TableCell>Invoice No</TableCell>
                      <TableCell>Date</TableCell>
                      <TableCell>GSTIN</TableCell>
                      <TableCell>Name</TableCell>
                      <TableCell align="right">Taxable</TableCell>
                    </TableRow></TableHead>
                    <TableBody>
                      {(data?.missingInGstr1 || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{r.invoice_number}</TableCell>
                          <TableCell>{r.invoice_date?.substring(0, 10)}</TableCell>
                          <TableCell>{r.customer_gstin}</TableCell>
                          <TableCell>{r.customer_name}</TableCell>
                          <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.missingInGstr1 || data.missingInGstr1.length === 0) && (
                        <TableRow><TableCell colSpan={5} align="center">None</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* B2B/B2C Mismatch */}
              <TabPanel value={tab} index={8}>
                <Alert severity="warning" sx={{ mb: 2 }}>
                  B2B ↔ B2C classification mismatches (Total: {data?.count || 0})
                </Alert>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>GSTR-1 Type</TableCell>
                        <TableCell>Books Type</TableCell>
                        <TableCell>GSTR-1 GSTIN</TableCell>
                        <TableCell>Books GSTIN</TableCell>
                        <TableCell align="right">Taxable</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{r.invoice_number}</TableCell>
                          <TableCell>{r.invoice_date?.substring(0, 10)}</TableCell>
                          <TableCell><Chip label={r.gstr1_type} size="small" color={r.gstr1_type === 'B2B' ? 'primary' : 'default'} /></TableCell>
                          <TableCell><Chip label={r.books_type} size="small" color={r.books_type === 'B2B' ? 'primary' : 'default'} /></TableCell>
                          <TableCell>{r.receiver_gstin || '-'}</TableCell>
                          <TableCell>{r.customer_gstin || '-'}</TableCell>
                          <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={7} align="center">No classification mismatches</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* HSN Summary */}
              <TabPanel value={tab} index={9}>
                {data?.missingHsn > 0 && (
                  <Alert severity="warning" sx={{ mb: 2 }}>
                    {data.missingHsn} invoices have missing HSN codes
                  </Alert>
                )}
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>HSN/SAC Code</TableCell>
                        <TableCell align="right">Invoice Count</TableCell>
                        <TableCell align="right">Taxable Value</TableCell>
                        <TableCell align="right">Tax Amount</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.hsnSummary || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell><Chip label={r.hsn} size="small" color={r.hsn === 'N/A' ? 'error' : 'default'} /></TableCell>
                          <TableCell align="right">{fmtInt(r.count)}</TableCell>
                          <TableCell align="right">₹{fmt(r.taxable)}</TableCell>
                          <TableCell align="right">₹{fmt(r.tax)}</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.hsnSummary || data.hsnSummary.length === 0) && (
                        <TableRow><TableCell colSpan={4} align="center">No HSN data</TableCell></TableRow>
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
