import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box, Paper, Typography, Tabs, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Chip, CircularProgress, Alert, Card, CardContent, Grid, IconButton, Tooltip, LinearProgress,
} from '@mui/material';
import {
  ShoppingCart as InwardIcon,
  Refresh as RefreshIcon,
  Download as DownloadIcon,
  ArrowBack as BackIcon,
  Warning as WarningIcon,
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';
import { advancedReportsAPI } from '../../../services/api';
import { useWorkspace } from '../../../context/WorkspaceContext';
import FinancialYearSelector from '../../../components/common/FinancialYearSelector';
import ClientSelector from '../../../components/common/ClientSelector';
import ColumnVisibilityMenu from '../../../components/common/ColumnVisibilityMenu';
import { buildColumnVisibilityStyles, getVisibleColumns } from '../../../utils/columnVisibility';
import { downloadCsv } from '../../../utils/csv';

const fmt = (v) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(v || 0);
const fmtN = (v) => new Intl.NumberFormat('en-IN').format(v || 0);

const InwardReports = () => {
  const navigate = useNavigate();
  const { selectedClient, selectedFinancialYear: fy, selectFinancialYear: setFy } = useWorkspace();
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const tabLabels = ['Vendor Scorecard', 'ITC at Risk', 'Duplicate ITC', 'Vendor GSTIN Mismatch'];
  const apiMap = { 0: 'getVendorScorecard', 1: 'getItcAtRisk', 2: 'getDuplicateItc', 3: 'getVendorGstinMismatch' };

  const fetchData = useCallback(async () => {
    if (!selectedClient?.id || !fy?.id) return;
    try {
      setLoading(true);
      setError('');
      const res = await advancedReportsAPI[apiMap[tab]](selectedClient.id, { financialYearId: fy.id });
      setData(res.data?.data || res.data || {});
    } catch (e) {
      console.error(e);
      const message = e.response?.data?.message || 'Failed to load report';
      setError(message);
      setData(null);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }, [selectedClient?.id, fy?.id, tab]);

  useEffect(() => { setData(null); fetchData(); }, [fetchData]);

  const tableColumns = useMemo(() => {
    switch (tab) {
      case 0:
        return [
          { id: 'gstin', label: 'GSTIN' },
          { id: 'name', label: 'Vendor Name' },
          { id: 'in2b', label: '2B Inv' },
          { id: 'inBooks', label: 'Books Inv' },
          { id: 'in2bTax', label: '2B Tax' },
          { id: 'inBooksTax', label: 'Books Tax' },
          { id: 'matchPct', label: 'Match %' },
          { id: 'itcAtRisk', label: 'ITC at Risk' },
        ];
      case 1:
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'supplier_gstin', label: 'GSTIN' },
          { id: 'supplier_name', label: 'Vendor' },
          { id: 'taxable_value', label: 'Taxable' },
          { id: 'itcAmount', label: 'ITC Amount' },
          { id: 'ageBucket', label: 'Age' },
        ];
      case 2:
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'supplier_gstin', label: 'GSTIN' },
          { id: 'supplier_name', label: 'Vendor' },
          { id: 'claimCount', label: 'Appearances' },
          { id: 'totalTaxable', label: 'Total Taxable' },
          { id: 'totalTax', label: 'Total Tax' },
        ];
      case 3:
        return [
          { id: 'supplier_gstin', label: 'GSTIN' },
          { id: 'books_name', label: 'Books Name' },
          { id: 'portal_name', label: 'Portal Name' },
          { id: 'books_inv_count', label: 'Invoice Count' },
          { id: 'books_value', label: 'Books Value' },
        ];
      default:
        return [];
    }
  }, [tab]);

  const [visibleColumnsMap, setVisibleColumnsMap] = useState({});

  useEffect(() => {
    if (!tableColumns.length) return;
    setVisibleColumnsMap((prev) => {
      if (prev[tab]) return prev;
      return { ...prev, [tab]: tableColumns.map((col) => col.id) };
    });
  }, [tab, tableColumns]);

  const visibleColumns = visibleColumnsMap[tab] || tableColumns.map((col) => col.id);

  const handleVisibleColumnsChange = (next) => {
    setVisibleColumnsMap((prev) => ({ ...prev, [tab]: next }));
  };

  const tableSx = useMemo(
    () => buildColumnVisibilityStyles(tableColumns, visibleColumns),
    [tableColumns, visibleColumns]
  );

  const exportCsv = () => {
    const rows = data?.rows || [];
    if (!rows.length) return toast.error('No data');
    const exportColumns = getVisibleColumns(tableColumns, visibleColumns).filter((col) => col.export !== false);
    downloadCsv(`Inward_${tabLabels[tab]}_${selectedClient?.name || ''}.csv`, rows, exportColumns);
    toast.success('Downloaded');
  };

  if (!selectedClient) {
    return <Box sx={{ p: 3 }}><Alert severity="info">Select a client from the sidebar.</Alert></Box>;
  }

  const renderVendorScorecard = () => {
    const rows = data?.rows || [];
    const totalItcAtRisk = rows.reduce((s, r) => s + r.itcAtRisk, 0);
    const avgMatch = rows.length > 0 ? Math.round(rows.reduce((s, r) => s + r.matchPct, 0) / rows.length) : 0;
    return (
      <>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          {[
            { label: 'Vendors', value: rows.length },
            { label: 'Avg Match %', value: `${avgMatch}%`, color: avgMatch >= 90 ? '#2e7d32' : avgMatch >= 70 ? '#e65100' : '#c62828' },
            { label: 'Total ITC at Risk', value: fmt(totalItcAtRisk), color: totalItcAtRisk > 0 ? '#c62828' : '#2e7d32' },
            { label: 'Missing in 2B', value: fmtN(rows.reduce((s, r) => s + r.missingIn2b, 0)) },
          ].map((c, i) => (
            <Grid item xs={6} md={3} key={i}>
              <Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Typography variant="caption" color="text.secondary">{c.label}</Typography>
                <Typography variant="h6" fontWeight={700} sx={{ color: c.color }}>{c.value}</Typography>
              </CardContent></Card>
            </Grid>
          ))}
        </Grid>
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow sx={{ bgcolor: '#e0f2f1' }}>
              <TableCell>GSTIN</TableCell><TableCell>Vendor Name</TableCell>
              <TableCell align="right">2B Inv</TableCell><TableCell align="right">Books Inv</TableCell>
              <TableCell align="right">2B Tax</TableCell><TableCell align="right">Books Tax</TableCell>
              <TableCell align="center">Match</TableCell><TableCell align="right">ITC at Risk</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={i} sx={{ bgcolor: r.itcAtRisk > 1000 ? '#fff3e0' : undefined }}>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{r.gstin}</TableCell>
                  <TableCell>{r.name}</TableCell>
                  <TableCell align="right">{fmtN(r.in2b)}</TableCell>
                  <TableCell align="right">{fmtN(r.inBooks)}</TableCell>
                  <TableCell align="right">{fmt(r.in2bTax)}</TableCell>
                  <TableCell align="right">{fmt(r.inBooksTax)}</TableCell>
                  <TableCell align="center">
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <LinearProgress variant="determinate" value={r.matchPct} sx={{ flex: 1, height: 6, borderRadius: 3, bgcolor: '#e0e0e0',
                        '& .MuiLinearProgress-bar': { bgcolor: r.matchPct >= 90 ? '#2e7d32' : r.matchPct >= 70 ? '#e65100' : '#c62828' } }} />
                      <Typography variant="caption" fontWeight={600}>{r.matchPct}%</Typography>
                    </Box>
                  </TableCell>
                  <TableCell align="right" sx={{ color: r.itcAtRisk > 0 ? '#c62828' : '#2e7d32', fontWeight: 700 }}>{fmt(r.itcAtRisk)}</TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && <TableRow><TableCell colSpan={8} align="center" sx={{ py: 4 }}>No data</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      </>
    );
  };

  const renderItcAtRisk = () => {
    const { rows = [], summary = {} } = data || {};
    return (
      <>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          {[
            { label: 'Total ITC at Risk', value: fmt(summary.totalAtRisk), color: '#c62828' },
            { label: 'Invoices', value: fmtN(summary.count) },
            { label: '> 90 Days', value: fmtN(summary.over90), color: '#c62828' },
            { label: '< 30 Days', value: fmtN(summary.under30), color: '#2e7d32' },
          ].map((c, i) => (
            <Grid item xs={6} md={3} key={i}>
              <Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Typography variant="caption" color="text.secondary">{c.label}</Typography>
                <Typography variant="h6" fontWeight={700} sx={{ color: c.color }}>{c.value}</Typography>
              </CardContent></Card>
            </Grid>
          ))}
        </Grid>
        {summary.totalAtRisk > 0 && <Alert severity="error" sx={{ mb: 2 }} icon={<WarningIcon />}>{fmt(summary.totalAtRisk)} ITC is at risk — {summary.count} purchase invoices from books are NOT found in GSTR-2B.</Alert>}
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow sx={{ bgcolor: '#ffebee' }}>
              <TableCell>Invoice No</TableCell><TableCell>Date</TableCell><TableCell>GSTIN</TableCell><TableCell>Vendor</TableCell>
              <TableCell align="right">Taxable</TableCell><TableCell align="right">ITC Amount</TableCell><TableCell>Age</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rows.slice(0, 200).map((r, i) => (
                <TableRow key={i}>
                  <TableCell sx={{ fontFamily: 'monospace' }}>{r.invoice_number}</TableCell>
                  <TableCell>{r.invoice_date?.split('T')[0]}</TableCell>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{r.supplier_gstin}</TableCell>
                  <TableCell>{r.supplier_name}</TableCell>
                  <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                  <TableCell align="right" sx={{ color: '#c62828', fontWeight: 700 }}>{fmt(r.itcAmount)}</TableCell>
                  <TableCell><Chip label={r.ageBucket} size="small" color={r.daysOld > 90 ? 'error' : r.daysOld > 60 ? 'warning' : 'default'} variant="outlined" /></TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4 }}>No ITC at risk — all books purchases are in 2B 🎉</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      </>
    );
  };

  const renderDuplicateItc = () => {
    const { rows = [], totalDuplicateTax = 0 } = data || {};
    return (
      <>
        {totalDuplicateTax > 0 && <Alert severity="error" sx={{ mb: 2 }}>Potential duplicate ITC of {fmt(totalDuplicateTax)} detected.</Alert>}
        {rows.length === 0 && <Alert severity="success" sx={{ mb: 2 }}>No duplicate purchase invoices found.</Alert>}
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow sx={{ bgcolor: '#fce4ec' }}>
              <TableCell>Invoice No</TableCell><TableCell>Date</TableCell><TableCell>GSTIN</TableCell><TableCell>Vendor</TableCell>
              <TableCell align="right">Appearances</TableCell><TableCell align="right">Total Taxable</TableCell><TableCell align="right">Total Tax</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={i}>
                  <TableCell sx={{ fontFamily: 'monospace' }}>{r.invoice_number}</TableCell>
                  <TableCell>{r.invoice_date?.split('T')[0]}</TableCell>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{r.supplier_gstin}</TableCell>
                  <TableCell>{r.supplier_name}</TableCell>
                  <TableCell align="right"><Chip label={`×${r.claimCount}`} size="small" color="error" /></TableCell>
                  <TableCell align="right">{fmt(r.totalTaxable)}</TableCell>
                  <TableCell align="right">{fmt(r.totalTax)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </>
    );
  };

  const renderVendorGstinMismatch = () => {
    const { rows = [], count = 0 } = data || {};
    return (
      <>
        {count > 0 ? <Alert severity="warning" sx={{ mb: 2 }}>{count} vendors have name mismatch between Books and GST Portal.</Alert>
          : <Alert severity="success" sx={{ mb: 2 }}>All vendor names match between Books and Portal.</Alert>}
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow sx={{ bgcolor: '#fff3e0' }}>
              <TableCell>GSTIN</TableCell><TableCell>Books Name</TableCell><TableCell>Portal Name</TableCell>
              <TableCell align="right">Invoice Count</TableCell><TableCell align="right">Books Value</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={i}>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{r.supplier_gstin}</TableCell>
                  <TableCell>{r.books_name}</TableCell>
                  <TableCell>{r.portal_name}</TableCell>
                  <TableCell align="right">{fmtN(r.books_inv_count)}</TableCell>
                  <TableCell align="right">{fmt(r.books_value)}</TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && <TableRow><TableCell colSpan={5} align="center" sx={{ py: 4 }}>—</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      </>
    );
  };

  const renderers = [renderVendorScorecard, renderItcAtRisk, renderDuplicateItc, renderVendorGstinMismatch];

  return (
    <Box>
      <Paper sx={{ p: 2.5, mb: 2, background: 'linear-gradient(135deg, #00695c 0%, #00897b 100%)', color: 'white', display: 'flex', alignItems: 'center', gap: 1 }}>
        <Tooltip title="Back to Hub"><IconButton onClick={() => navigate('/reports/advanced')} sx={{ color: 'white' }}><BackIcon /></IconButton></Tooltip>
        <InwardIcon />
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6" fontWeight={700}>2B vs Books — Inward / ITC Reports</Typography>
          <Typography variant="caption" sx={{ opacity: 0.85 }}>Vendor scorecard · ITC at risk · Duplicate ITC · GSTIN mismatch</Typography>
        </Box>
        <Tooltip title="Refresh"><IconButton onClick={fetchData} sx={{ color: 'white' }}><RefreshIcon /></IconButton></Tooltip>
        <Tooltip title="Export CSV"><IconButton onClick={exportCsv} sx={{ color: 'white' }}><DownloadIcon /></IconButton></Tooltip>
        <ColumnVisibilityMenu
          columns={tableColumns}
          visibleColumns={visibleColumns}
          onChange={handleVisibleColumnsChange}
          iconButtonProps={{ sx: { color: 'white' } }}
        />
      </Paper>

      <Box sx={{ display: 'flex', gap: 2, mb: 2, flexWrap: 'wrap' }}>
        <Box sx={{ minWidth: 220 }}><ClientSelector /></Box>
        <Box sx={{ minWidth: 220 }}><FinancialYearSelector clientId={selectedClient?.id} selectedFinancialYear={fy} onFinancialYearChange={setFy} showReturnPeriod={false} /></Box>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Paper sx={{ mb: 2 }}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
          {tabLabels.map((l, i) => <Tab key={i} label={l} sx={{ textTransform: 'none', fontWeight: 600 }} />)}
        </Tabs>
      </Paper>

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress /></Box>
      ) : !fy?.id ? (
        <Alert severity="info">Select a financial year to generate the report.</Alert>
      ) : data ? renderers[tab]() : (
        <Alert severity="info">No data available for the selected financial year.</Alert>
      )}
    </Box>
  );
};

export default InwardReports;
