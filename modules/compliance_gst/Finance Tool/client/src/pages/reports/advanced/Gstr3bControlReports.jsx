import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box, Paper, Typography, Tabs, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Chip, CircularProgress, Alert, Card, CardContent, Grid, IconButton, Tooltip,
} from '@mui/material';
import {
  AccountBalance as Icon3b,
  Refresh as RefreshIcon,
  Download as DownloadIcon,
  ArrowBack as BackIcon,
  TrendingUp as TrendIcon,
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

const DiffChip = ({ value }) => {
  if (Math.abs(value) < 1) return <Chip label="Match" size="small" color="success" variant="outlined" />;
  return <Chip label={fmt(value)} size="small" color={value > 0 ? 'warning' : 'error'} />;
};

const Gstr3bControlReports = () => {
  const navigate = useNavigate();
  const { selectedClient, selectedFinancialYear: fy, selectFinancialYear: setFy } = useWorkspace();
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const tabLabels = ['Liability Variance', 'Tax Utilisation', 'Monthly Trend'];

  const apiMap = { 0: 'getLiabilityVariance', 1: 'getTaxUtilisation', 2: 'get3bTrend' };

  const tableColumns = useMemo(() => {
    if (tab === 0) {
      return [
        { id: 'period', label: 'Period' },
        { id: 'gstr3b_igst', label: '3B IGST', exportValue: (row) => row?.gstr3b?.igst ?? 0 },
        { id: 'gstr3b_cgst', label: '3B CGST', exportValue: (row) => row?.gstr3b?.cgst ?? 0 },
        { id: 'gstr3b_sgst', label: '3B SGST', exportValue: (row) => row?.gstr3b?.sgst ?? 0 },
        { id: 'books_total', label: 'Books Tax', exportValue: (row) => row?.books?.total ?? 0 },
        { id: 'books_invCount', label: 'Books Inv', exportValue: (row) => row?.books?.invCount ?? 0 },
        { id: 'variance', label: 'Variance', exportValue: (row) => row?.variance ?? 0 },
      ];
    }
    if (tab === 1) {
      return [
        { id: 'period', label: 'Period' },
        {
          id: 'payableTotal',
          label: 'Payable (Total)',
          exportValue: (row) => (row?.payable?.igst || 0) + (row?.payable?.cgst || 0) + (row?.payable?.sgst || 0) + (row?.payable?.cess || 0),
        },
        {
          id: 'paidCashTotal',
          label: 'Paid Cash',
          exportValue: (row) => (row?.paidCash?.igst || 0) + (row?.paidCash?.cgst || 0) + (row?.paidCash?.sgst || 0) + (row?.paidCash?.cess || 0),
        },
        {
          id: 'paidItcTotal',
          label: 'Paid ITC',
          exportValue: (row) => (row?.paidItc?.igst || 0) + (row?.paidItc?.cgst || 0) + (row?.paidItc?.sgst || 0) + (row?.paidItc?.cess || 0),
        },
        {
          id: 'itcAvailedTotal',
          label: 'ITC Availed',
          exportValue: (row) => (row?.itcAvailed?.igst || 0) + (row?.itcAvailed?.cgst || 0) + (row?.itcAvailed?.sgst || 0) + (row?.itcAvailed?.cess || 0),
        },
        {
          id: 'itcNetTotal',
          label: 'Net ITC',
          exportValue: (row) => (row?.itcNet?.igst || 0) + (row?.itcNet?.cgst || 0) + (row?.itcNet?.sgst || 0) + (row?.itcNet?.cess || 0),
        },
        { id: 'interest', label: 'Interest', exportValue: (row) => row?.interest ?? 0 },
        { id: 'lateFee', label: 'Late Fee', exportValue: (row) => row?.lateFee ?? 0 },
      ];
    }
    if (tab === 2) {
      return [
        { id: 'period', label: 'Period' },
        { id: 'totalTax', label: '3B Tax' },
        { id: 'booksTax', label: 'Books Tax' },
        { id: 'cashPaid', label: 'Cash Paid' },
        { id: 'itcUsed', label: 'ITC Used' },
        { id: 'variance', label: 'Variance' },
        { id: 'filingStatus', label: 'Filing', exportValue: (row) => row?.filingStatus || '' },
      ];
    }
    return [];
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

  const exportCsv = () => {
    const rows = data?.rows || [];
    if (!rows.length) return toast.error('No data to export');
    const exportColumns = getVisibleColumns(tableColumns, visibleColumns).filter((col) => col.export !== false);
    downloadCsv(`3B_${tabLabels[tab]}_${selectedClient?.name || ''}.csv`, rows, exportColumns);
    toast.success('Downloaded');
  };

  if (!selectedClient) {
    return <Box sx={{ p: 3 }}><Alert severity="info">Select a client from the sidebar.</Alert></Box>;
  }

  const renderLiabilityVariance = () => {
    const rows = data?.rows || [];
    return (
      <>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          {[
            { label: 'Periods', value: rows.length },
            { label: 'Total 3B Tax', value: fmt(rows.reduce((s, r) => s + r.gstr3b.total, 0)) },
            { label: 'Total Books Tax', value: fmt(rows.reduce((s, r) => s + r.books.total, 0)) },
            { label: 'Net Variance', value: fmt(rows.reduce((s, r) => s + r.variance, 0)) },
          ].map((c, i) => (
            <Grid item xs={6} md={3} key={i}>
              <Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Typography variant="caption" color="text.secondary">{c.label}</Typography>
                <Typography variant="h6" fontWeight={700}>{c.value}</Typography>
              </CardContent></Card>
            </Grid>
          ))}
        </Grid>
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow sx={{ bgcolor: '#f3e5f5' }}>
              <TableCell>Period</TableCell>
              <TableCell align="right">3B IGST</TableCell><TableCell align="right">3B CGST</TableCell><TableCell align="right">3B SGST</TableCell>
              <TableCell align="right">Books Tax</TableCell>
              <TableCell align="right">Books Inv</TableCell>
              <TableCell align="right">Variance</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={i} sx={{ bgcolor: Math.abs(r.variance) > 1000 ? '#fff3e0' : undefined }}>
                  <TableCell fontWeight={600}>{r.period}</TableCell>
                  <TableCell align="right">{fmt(r.gstr3b.igst)}</TableCell>
                  <TableCell align="right">{fmt(r.gstr3b.cgst)}</TableCell>
                  <TableCell align="right">{fmt(r.gstr3b.sgst)}</TableCell>
                  <TableCell align="right">{fmt(r.books.total)}</TableCell>
                  <TableCell align="right">{fmtN(r.books.invCount)}</TableCell>
                  <TableCell align="right"><DiffChip value={r.variance} /></TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4 }}>No data</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      </>
    );
  };

  const renderTaxUtilisation = () => {
    const rows = data?.rows || [];
    return (
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" sx={tableSx}>
          <TableHead><TableRow sx={{ bgcolor: '#f3e5f5' }}>
            <TableCell>Period</TableCell>
            <TableCell align="right">Payable (Total)</TableCell>
            <TableCell align="right">Paid Cash</TableCell>
            <TableCell align="right">Paid ITC</TableCell>
            <TableCell align="right">ITC Availed</TableCell>
            <TableCell align="right">Net ITC</TableCell>
            <TableCell align="right">Interest</TableCell>
            <TableCell align="right">Late Fee</TableCell>
          </TableRow></TableHead>
          <TableBody>
            {rows.map((r, i) => {
              const payableTotal = r.payable.igst + r.payable.cgst + r.payable.sgst + r.payable.cess;
              const cashTotal = r.paidCash.igst + r.paidCash.cgst + r.paidCash.sgst + r.paidCash.cess;
              const itcPaidTotal = r.paidItc.igst + r.paidItc.cgst + r.paidItc.sgst + r.paidItc.cess;
              const availedTotal = r.itcAvailed.igst + r.itcAvailed.cgst + r.itcAvailed.sgst + r.itcAvailed.cess;
              const netTotal = r.itcNet.igst + r.itcNet.cgst + r.itcNet.sgst + r.itcNet.cess;
              return (
                <TableRow key={i}>
                  <TableCell fontWeight={600}>{r.period}</TableCell>
                  <TableCell align="right">{fmt(payableTotal)}</TableCell>
                  <TableCell align="right">{fmt(cashTotal)}</TableCell>
                  <TableCell align="right">{fmt(itcPaidTotal)}</TableCell>
                  <TableCell align="right">{fmt(availedTotal)}</TableCell>
                  <TableCell align="right">{fmt(netTotal)}</TableCell>
                  <TableCell align="right" sx={{ color: r.interest > 0 ? '#c62828' : undefined }}>{fmt(r.interest)}</TableCell>
                  <TableCell align="right" sx={{ color: r.lateFee > 0 ? '#c62828' : undefined }}>{fmt(r.lateFee)}</TableCell>
                </TableRow>
              );
            })}
            {rows.length === 0 && <TableRow><TableCell colSpan={8} align="center" sx={{ py: 4 }}>No data</TableCell></TableRow>}
          </TableBody>
        </Table>
      </TableContainer>
    );
  };

  const renderTrend = () => {
    const rows = data?.rows || [];
    return (
      <>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          {[
            { label: 'Total Tax', value: fmt(rows.reduce((s, r) => s + r.totalTax, 0)) },
            { label: 'Cash Paid', value: fmt(rows.reduce((s, r) => s + r.cashPaid, 0)) },
            { label: 'ITC Used', value: fmt(rows.reduce((s, r) => s + r.itcUsed, 0)) },
            { label: 'Net Variance vs Books', value: fmt(rows.reduce((s, r) => s + r.variance, 0)) },
          ].map((c, i) => (
            <Grid item xs={6} md={3} key={i}>
              <Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Typography variant="caption" color="text.secondary">{c.label}</Typography>
                <Typography variant="h6" fontWeight={700}>{c.value}</Typography>
              </CardContent></Card>
            </Grid>
          ))}
        </Grid>
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow sx={{ bgcolor: '#f3e5f5' }}>
              <TableCell>Period</TableCell>
              <TableCell align="right">3B Tax</TableCell>
              <TableCell align="right">Books Tax</TableCell>
              <TableCell align="right">Cash Paid</TableCell>
              <TableCell align="right">ITC Used</TableCell>
              <TableCell align="right">Variance</TableCell>
              <TableCell>Filing</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={i}>
                  <TableCell fontWeight={600}>{r.period}</TableCell>
                  <TableCell align="right">{fmt(r.totalTax)}</TableCell>
                  <TableCell align="right">{fmt(r.booksTax)}</TableCell>
                  <TableCell align="right">{fmt(r.cashPaid)}</TableCell>
                  <TableCell align="right">{fmt(r.itcUsed)}</TableCell>
                  <TableCell align="right"><DiffChip value={r.variance} /></TableCell>
                  <TableCell>
                    <Chip
                      label={r.filingStatus || 'Unknown'}
                      size="small"
                      color={r.filingStatus === 'Filed' ? 'success' : 'default'}
                      variant="outlined"
                    />
                  </TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4 }}>No data</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      </>
    );
  };

  const renderers = [renderLiabilityVariance, renderTaxUtilisation, renderTrend];

  return (
    <Box>
      <Paper sx={{ p: 2.5, mb: 2, background: 'linear-gradient(135deg, #6a1b9a 0%, #8e24aa 100%)', color: 'white', display: 'flex', alignItems: 'center', gap: 1 }}>
        <Tooltip title="Back to Hub"><IconButton onClick={() => navigate('/reports/advanced')} sx={{ color: 'white' }}><BackIcon /></IconButton></Tooltip>
        <Icon3b />
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6" fontWeight={700}>GSTR-3B Control Suite</Typography>
          <Typography variant="caption" sx={{ opacity: 0.85 }}>Liability variance · Tax utilisation · Monthly trend</Typography>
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

export default Gstr3bControlReports;
