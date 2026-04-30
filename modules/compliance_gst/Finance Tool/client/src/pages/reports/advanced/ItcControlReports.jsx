import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box, Paper, Typography, Tabs, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Chip, CircularProgress, Alert, Card, CardContent, Grid, IconButton, Tooltip,
} from '@mui/material';
import {
  VerifiedUser as ItcIcon,
  Refresh as RefreshIcon,
  Download as DownloadIcon,
  ArrowBack as BackIcon,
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
  return <Chip label={fmt(value)} size="small" color={value > 0 ? 'info' : 'error'} />;
};

const ItcControlReports = () => {
  const navigate = useNavigate();
  const { selectedClient, selectedFinancialYear: fy, selectFinancialYear: setFy } = useWorkspace();
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const tabLabels = ['Available vs Claimed', 'Vendor × Month Heatmap'];
  const apiMap = { 0: 'getItcAvailableVsClaimed', 1: 'getItcHeatmap' };

  const tableColumns = useMemo(() => {
    if (tab === 0) {
      return [
        { id: 'period', label: 'Period' },
        { id: 'available', label: '2B Available' },
        { id: 'invCount', label: '2B Invoices' },
        { id: 'claimed', label: '3B Claimed' },
        { id: 'netClaimed', label: '3B Net' },
        { id: 'reversed', label: 'Reversed' },
        { id: 'ineligible', label: 'Ineligible' },
        { id: 'variance', label: 'Variance' },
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
    if (tab === 1) {
      const { vendors = [], periods = [] } = data || {};
      if (!vendors.length || !periods.length) return toast.error('No data');
      const rows = vendors.map((v) => {
        const total = Object.values(v.periods || {}).reduce((s, x) => s + x, 0);
        const row = { gstin: v.gstin, name: v.name };
        periods.forEach((p) => { row[p] = v.periods?.[p] || 0; });
        row.total = total;
        return row;
      });
      const columns = [
        { id: 'gstin', label: 'GSTIN' },
        { id: 'name', label: 'Vendor' },
        ...periods.map((p) => ({ id: p, label: p })),
        { id: 'total', label: 'Total' },
      ];
      downloadCsv(`ITC_Heatmap_${selectedClient?.name || ''}.csv`, rows, columns);
      toast.success('Downloaded');
      return;
    }

    const rows = data?.rows || [];
    if (!rows.length) return toast.error('No data');
    const exportColumns = getVisibleColumns(tableColumns, visibleColumns).filter((col) => col.export !== false);
    downloadCsv(`ITC_${tabLabels[tab]}_${selectedClient?.name || ''}.csv`, rows, exportColumns);
    toast.success('Downloaded');
  };

  if (!selectedClient) {
    return <Box sx={{ p: 3 }}><Alert severity="info">Select a client from the sidebar.</Alert></Box>;
  }

  const renderAvailableVsClaimed = () => {
    const rows = data?.rows || [];
    const totalAvailable = rows.reduce((s, r) => s + r.available, 0);
    const totalClaimed = rows.reduce((s, r) => s + r.claimed, 0);
    return (
      <>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          {[
            { label: 'ITC Available (2B)', value: fmt(totalAvailable), color: '#2e7d32' },
            { label: 'ITC Claimed (3B)', value: fmt(totalClaimed), color: '#1565c0' },
            { label: 'Variance', value: fmt(totalAvailable - totalClaimed), color: totalAvailable - totalClaimed > 0 ? '#e65100' : '#c62828' },
            { label: 'Periods', value: rows.length },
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
            <TableHead><TableRow sx={{ bgcolor: '#fff3e0' }}>
              <TableCell>Period</TableCell>
              <TableCell align="right">2B Available</TableCell>
              <TableCell align="right">2B Invoices</TableCell>
              <TableCell align="right">3B Claimed</TableCell>
              <TableCell align="right">3B Net</TableCell>
              <TableCell align="right">Reversed</TableCell>
              <TableCell align="right">Ineligible</TableCell>
              <TableCell align="right">Variance</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={i} sx={{ bgcolor: Math.abs(r.variance) > 1000 ? '#fff3e0' : undefined }}>
                  <TableCell fontWeight={600}>{r.period}</TableCell>
                  <TableCell align="right">{fmt(r.available)}</TableCell>
                  <TableCell align="right">{fmtN(r.invCount)}</TableCell>
                  <TableCell align="right">{fmt(r.claimed)}</TableCell>
                  <TableCell align="right">{fmt(r.netClaimed)}</TableCell>
                  <TableCell align="right" sx={{ color: r.reversed > 0 ? '#c62828' : undefined }}>{fmt(r.reversed)}</TableCell>
                  <TableCell align="right" sx={{ color: r.ineligible > 0 ? '#e65100' : undefined }}>{fmt(r.ineligible)}</TableCell>
                  <TableCell align="right"><DiffChip value={r.variance} /></TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && <TableRow><TableCell colSpan={8} align="center" sx={{ py: 4 }}>No data</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      </>
    );
  };

  const renderHeatmap = () => {
    const { vendors = [], periods = [] } = data || {};
    if (!vendors.length || !periods.length) {
      return <Alert severity="info">No vendor ITC data available for the selected financial year.</Alert>;
    }

    const maxVal = Math.max(...vendors.flatMap(v => Object.values(v.periods)));
    const getColor = (val) => {
      if (!val) return '#f5f5f5';
      const pct = val / maxVal;
      if (pct > 0.75) return '#1b5e20';
      if (pct > 0.5) return '#388e3c';
      if (pct > 0.25) return '#66bb6a';
      return '#a5d6a7';
    };

    return (
      <>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Top {vendors.length} vendors by ITC value — darker = higher ITC.
        </Typography>
        <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 600 }}>
          <Table size="small" stickyHeader sx={tableSx}>
            <TableHead>
              <TableRow>
                <TableCell sx={{ bgcolor: '#fff', minWidth: 200, position: 'sticky', left: 0, zIndex: 3 }}>Vendor</TableCell>
                {periods.map(p => <TableCell key={p} align="center" sx={{ fontSize: '0.7rem', minWidth: 80 }}>{p}</TableCell>)}
                <TableCell align="right" sx={{ minWidth: 100 }}>Total</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {vendors.map((v, i) => {
                const total = Object.values(v.periods).reduce((s, x) => s + x, 0);
                return (
                  <TableRow key={i}>
                    <TableCell sx={{ position: 'sticky', left: 0, bgcolor: '#fff', zIndex: 1, borderRight: '1px solid #e0e0e0' }}>
                      <Typography variant="caption" sx={{ fontFamily: 'monospace' }}>{v.gstin}</Typography>
                      <Typography variant="caption" display="block" color="text.secondary" noWrap sx={{ maxWidth: 180 }}>{v.name}</Typography>
                    </TableCell>
                    {periods.map(p => (
                      <TableCell key={p} align="center"
                        sx={{ bgcolor: getColor(v.periods[p] || 0), color: (v.periods[p] || 0) / maxVal > 0.5 ? '#fff' : '#333', fontSize: '0.75rem', fontWeight: 600, py: 0.5 }}>
                        {v.periods[p] ? fmtN(Math.round(v.periods[p])) : '—'}
                      </TableCell>
                    ))}
                    <TableCell align="right" sx={{ fontWeight: 700 }}>{fmt(total)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </>
    );
  };

  const renderers = [renderAvailableVsClaimed, renderHeatmap];

  return (
    <Box>
      <Paper sx={{ p: 2.5, mb: 2, background: 'linear-gradient(135deg, #e65100 0%, #f57c00 100%)', color: 'white', display: 'flex', alignItems: 'center', gap: 1 }}>
        <Tooltip title="Back to Hub"><IconButton onClick={() => navigate('/reports/advanced')} sx={{ color: 'white' }}><BackIcon /></IconButton></Tooltip>
        <ItcIcon />
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6" fontWeight={700}>2B vs 3B — ITC Claim Controls</Typography>
          <Typography variant="caption" sx={{ opacity: 0.85 }}>Available vs claimed · Vendor heatmap</Typography>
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

export default ItcControlReports;
