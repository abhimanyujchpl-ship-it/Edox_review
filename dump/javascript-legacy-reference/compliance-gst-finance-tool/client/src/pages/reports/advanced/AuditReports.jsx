import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box, Paper, Typography, Tabs, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Chip, CircularProgress, Alert, Card, CardContent, Grid, IconButton, Tooltip,
} from '@mui/material';
import {
  Security as AuditIcon,
  Refresh as RefreshIcon,
  Download as DownloadIcon,
  ArrowBack as BackIcon,
  CheckCircle as OkIcon,
  Warning as WarnIcon,
  Error as ErrorIcon,
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';
import { advancedReportsAPI } from '../../../services/api';
import { useWorkspace } from '../../../context/WorkspaceContext';
import FinancialYearSelector from '../../../components/common/FinancialYearSelector';
import ClientSelector from '../../../components/common/ClientSelector';
import ColumnVisibilityMenu from '../../../components/common/ColumnVisibilityMenu';
import { buildColumnVisibilityStyles, getVisibleColumns } from '../../../utils/columnVisibility';
import { buildSectionedCsv, downloadCsv, downloadCsvFromString } from '../../../utils/csv';

const fmt = (v) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(v || 0);
const fmtN = (v) => new Intl.NumberFormat('en-IN').format(v || 0);

const AuditReports = () => {
  const navigate = useNavigate();
  const { selectedClient, selectedFinancialYear: fy, selectFinancialYear: setFy } = useWorkspace();
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const tabLabels = ['3-Way Outward', '3-Way Inward', 'Duplicate Outward', 'Unusual Patterns', 'GSTIN Validity'];
  const apiMap = { 0: 'getThreeWayOutward', 1: 'getThreeWayInward', 2: 'getDuplicateOutward', 3: 'getUnusualPatterns', 4: 'getGstinValidity' };

  const tableColumns = useMemo(() => {
    if (tab === 4) {
      return [
        { id: 'gstin', label: 'GSTIN' },
        { id: 'name', label: 'Name' },
        { id: 'issue', label: 'Issue' },
        { id: 'invCount', label: 'Invoice Count' },
        { id: 'value', label: 'Value' },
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
    const clientName = selectedClient?.name || '';
    if (tab === 4) {
      const rows = data?.issues || [];
      if (!rows.length) return toast.error('No data');
      const exportColumns = getVisibleColumns(tableColumns, visibleColumns).filter((col) => col.export !== false);
      downloadCsv(`Audit_${tabLabels[tab]}_${clientName}.csv`, rows, exportColumns);
      toast.success('Downloaded');
      return;
    }

    const mismatchedColumns = [
      { id: 'invoice', label: 'Invoice No', exportValue: (row) => row.invoice || row.key || '' },
      { id: 'valDiff', label: 'Value Diff', exportValue: (row) => row.valDiff ?? 0 },
      { id: 'taxDiff', label: 'Tax Diff', exportValue: (row) => row.taxDiff ?? 0 },
    ];
    const onlySourceColumns = [
      { id: 'invoice', label: 'Invoice No', exportValue: (row) => row.invoice || row.key || '' },
      { id: 'date', label: 'Date', exportValue: (row) => (row.gstr1?.invoice_date || row.gstr2b?.invoice_date || '').split?.('T')?.[0] || '' },
      { id: 'gstin', label: 'GSTIN', exportValue: (row) => row.gstr1?.receiver_gstin || row.gstr2b?.supplier_gstin || '' },
      { id: 'value', label: 'Value', exportValue: (row) => row.gstr1?.taxable_value || row.gstr2b?.taxable_value || 0 },
    ];
    const onlyBooksColumns = [
      { id: 'invoice', label: 'Invoice No', exportValue: (row) => row.invoice || row.key || '' },
      { id: 'date', label: 'Date', exportValue: (row) => row.books?.invoice_date?.split?.('T')?.[0] || '' },
      { id: 'gstin', label: 'GSTIN', exportValue: (row) => row.books?.customer_gstin || row.books?.supplier_gstin || '' },
      { id: 'value', label: 'Value', exportValue: (row) => row.books?.taxable_value || 0 },
    ];
    const duplicateColumns = [
      { id: 'invoice_number', label: 'Invoice No', exportValue: (row) => row.invoice_number || row.invoice || '' },
      { id: 'invoice_date', label: 'Date', exportValue: (row) => row.invoice_date?.split?.('T')?.[0] || '' },
      { id: 'gstin', label: 'GSTIN', exportValue: (row) => row.receiver_gstin || row.customer_gstin || '' },
      { id: 'dup_count', label: 'Count', exportValue: (row) => row.dup_count ?? 0 },
      { id: 'total_taxable', label: 'Total Taxable', exportValue: (row) => row.total_taxable ?? 0 },
      { id: 'total_tax', label: 'Total Tax', exportValue: (row) => row.total_tax ?? 0 },
    ];
    const zeroTaxColumns = [
      { id: 'source', label: 'Source' },
      { id: 'invoice_number', label: 'Invoice No' },
      { id: 'invoice_date', label: 'Date', exportValue: (row) => row.invoice_date?.split?.('T')?.[0] || '' },
      { id: 'gstin', label: 'GSTIN', exportValue: (row) => row.receiver_gstin || row.customer_gstin || '' },
      { id: 'taxable_value', label: 'Taxable', exportValue: (row) => row.taxable_value ?? 0 },
      { id: 'rate', label: 'Rate', exportValue: (row) => row.rate ?? 0 },
      { id: 'igst', label: 'IGST', exportValue: (row) => row.igst ?? 0 },
      { id: 'cgst', label: 'CGST', exportValue: (row) => row.cgst ?? 0 },
      { id: 'sgst', label: 'SGST', exportValue: (row) => row.sgst ?? 0 },
    ];
    const rateAnomalyColumns = [
      { id: 'source', label: 'Source' },
      { id: 'invoice_number', label: 'Invoice No' },
      { id: 'invoice_date', label: 'Date', exportValue: (row) => row.invoice_date?.split?.('T')?.[0] || '' },
      { id: 'taxable_value', label: 'Taxable', exportValue: (row) => row.taxable_value ?? 0 },
      { id: 'rate', label: 'Rate', exportValue: (row) => row.rate ?? 0 },
    ];

    const sections = [];
    if (tab === 0 || tab === 1) {
      const { mismatched = [], onlyGstr1 = [], only2b = [], onlyBooks = [] } = data || {};
      const onlySource = tab === 0 ? onlyGstr1 : only2b;
      const sourceLabel = tab === 0 ? 'Only GSTR-1' : 'Only 2B';
      if (mismatched.length) sections.push({ title: 'Mismatched Invoices', rows: mismatched, columns: mismatchedColumns });
      if (onlySource.length) sections.push({ title: sourceLabel, rows: onlySource, columns: onlySourceColumns });
      if (onlyBooks.length) sections.push({ title: 'Only Books', rows: onlyBooks, columns: onlyBooksColumns });
    }
    if (tab === 2) {
      const { gstr1Duplicates = [], booksDuplicates = [] } = data || {};
      if (gstr1Duplicates.length) sections.push({ title: 'GSTR-1 Duplicates', rows: gstr1Duplicates, columns: duplicateColumns });
      if (booksDuplicates.length) sections.push({ title: 'Books Duplicates', rows: booksDuplicates, columns: duplicateColumns });
    }
    if (tab === 3) {
      const { zeroTax = [], rateAnomalies = [] } = data || {};
      if (zeroTax.length) sections.push({ title: 'Zero Tax Despite Taxable Value', rows: zeroTax, columns: zeroTaxColumns });
      if (rateAnomalies.length) sections.push({ title: 'Non-Standard GST Rates', rows: rateAnomalies, columns: rateAnomalyColumns });
    }

    if (!sections.length) return toast.error('No data');
    const csvString = buildSectionedCsv(sections);
    downloadCsvFromString(`Audit_${tabLabels[tab]}_${clientName}.csv`, csvString);
    toast.success('Downloaded');
  };

  if (!selectedClient) {
    return <Box sx={{ p: 3 }}><Alert severity="info">Select a client from the sidebar.</Alert></Box>;
  }

  const renderThreeWay = (direction = 'outward') => {
    const { summary = {}, mismatched = [], onlyGstr1 = [], onlyBooks = [], only2b = [] } = data || {};
    const onlySource = direction === 'outward' ? onlyGstr1 : only2b;
    const sourceLabel = direction === 'outward' ? 'GSTR-1' : '2B';

    return (
      <>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          {[
            { label: 'Total Invoices', value: fmtN(summary.total), icon: <AuditIcon sx={{ color: '#555' }} /> },
            { label: 'Matched', value: fmtN(summary.matched), color: '#2e7d32' },
            { label: 'Mismatched', value: fmtN(summary.mismatched), color: summary.mismatched > 0 ? '#e65100' : '#2e7d32' },
            { label: `Only ${sourceLabel}`, value: fmtN(direction === 'outward' ? summary.onlyGstr1 : summary.only2b), color: '#c62828' },
            { label: 'Only Books', value: fmtN(summary.onlyBooks), color: '#c62828' },
            { label: 'Match Rate', value: `${summary.matchPct || 0}%`, color: (summary.matchPct||0) >= 90 ? '#2e7d32' : '#e65100' },
          ].map((c, i) => (
            <Grid item xs={6} md={2} key={i}>
              <Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Typography variant="caption" color="text.secondary">{c.label}</Typography>
                <Typography variant="h6" fontWeight={700} sx={{ color: c.color }}>{c.value}</Typography>
              </CardContent></Card>
            </Grid>
          ))}
        </Grid>

        {mismatched.length > 0 && (
          <Paper variant="outlined" sx={{ mb: 2 }}>
            <Box sx={{ px: 2, py: 1, bgcolor: '#fff3e0' }}><Typography variant="subtitle2" fontWeight={700}>⚠️ Mismatched Invoices ({mismatched.length})</Typography></Box>
            <Table size="small" sx={tableSx}>
              <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
                <TableCell>Invoice No</TableCell><TableCell align="right">Value Diff</TableCell><TableCell align="right">Tax Diff</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {mismatched.slice(0, 50).map((r, i) => (
                  <TableRow key={i}><TableCell sx={{ fontFamily: 'monospace' }}>{r.invoice}</TableCell>
                  <TableCell align="right"><Chip label={fmt(r.valDiff)} size="small" color="warning" /></TableCell>
                  <TableCell align="right"><Chip label={fmt(r.taxDiff)} size="small" color="warning" /></TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        )}

        {onlySource.length > 0 && (
          <Paper variant="outlined" sx={{ mb: 2 }}>
            <Box sx={{ px: 2, py: 1, bgcolor: '#ffebee' }}><Typography variant="subtitle2" fontWeight={700}>❌ Only in {sourceLabel} ({onlySource.length})</Typography></Box>
            <Table size="small" sx={tableSx}>
              <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
                <TableCell>Invoice No</TableCell><TableCell>Date</TableCell><TableCell>GSTIN</TableCell><TableCell align="right">Value</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {onlySource.slice(0, 50).map((r, i) => {
                  const d = r.gstr1 || r.gstr2b || {};
                  return (
                    <TableRow key={i}><TableCell sx={{ fontFamily: 'monospace' }}>{r.invoice || r.key}</TableCell>
                    <TableCell>{d.invoice_date?.split?.('T')?.[0]}</TableCell>
                    <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{d.receiver_gstin || d.supplier_gstin}</TableCell>
                    <TableCell align="right">{fmt(d.taxable_value)}</TableCell></TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Paper>
        )}

        {onlyBooks.length > 0 && (
          <Paper variant="outlined">
            <Box sx={{ px: 2, py: 1, bgcolor: '#e3f2fd' }}><Typography variant="subtitle2" fontWeight={700}>📘 Only in Books ({onlyBooks.length})</Typography></Box>
            <Table size="small" sx={tableSx}>
              <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
                <TableCell>Invoice No</TableCell><TableCell>Date</TableCell><TableCell>GSTIN</TableCell><TableCell align="right">Value</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {onlyBooks.slice(0, 50).map((r, i) => {
                  const d = r.books || {};
                  return (
                    <TableRow key={i}><TableCell sx={{ fontFamily: 'monospace' }}>{r.invoice || r.key}</TableCell>
                    <TableCell>{d.invoice_date?.split?.('T')?.[0]}</TableCell>
                    <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{d.customer_gstin || d.supplier_gstin}</TableCell>
                    <TableCell align="right">{fmt(d.taxable_value)}</TableCell></TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Paper>
        )}

        {(summary.matched === summary.total && summary.total > 0) && <Alert severity="success" sx={{ mt: 2 }}>All invoices matched perfectly! 🎉</Alert>}
      </>
    );
  };

  const renderDuplicateOutward = () => {
    const { gstr1Duplicates = [], booksDuplicates = [] } = data || {};
    return (
      <>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid item xs={6}><Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
            <Typography variant="caption" color="text.secondary">GSTR-1 Duplicates</Typography>
            <Typography variant="h6" fontWeight={700} sx={{ color: gstr1Duplicates.length ? '#c62828' : '#2e7d32' }}>{gstr1Duplicates.length}</Typography>
          </CardContent></Card></Grid>
          <Grid item xs={6}><Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
            <Typography variant="caption" color="text.secondary">Books Duplicates</Typography>
            <Typography variant="h6" fontWeight={700} sx={{ color: booksDuplicates.length ? '#c62828' : '#2e7d32' }}>{booksDuplicates.length}</Typography>
          </CardContent></Card></Grid>
        </Grid>
        {gstr1Duplicates.length === 0 && booksDuplicates.length === 0 && <Alert severity="success">No duplicate outward invoices found.</Alert>}

        {gstr1Duplicates.length > 0 && (
          <Paper variant="outlined" sx={{ mb: 2 }}>
            <Box sx={{ px: 2, py: 1, bgcolor: '#fce4ec' }}><Typography variant="subtitle2" fontWeight={700}>GSTR-1 Duplicates</Typography></Box>
            <Table size="small" sx={tableSx}>
              <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
                <TableCell>Invoice No</TableCell><TableCell>Date</TableCell><TableCell>GSTIN</TableCell>
                <TableCell align="right">Count</TableCell><TableCell align="right">Total Taxable</TableCell><TableCell align="right">Total Tax</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {gstr1Duplicates.map((r, i) => (
                  <TableRow key={i}><TableCell sx={{ fontFamily: 'monospace' }}>{r.invoice_number}</TableCell><TableCell>{r.invoice_date?.split('T')[0]}</TableCell>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{r.receiver_gstin}</TableCell>
                  <TableCell align="right"><Chip label={`×${r.dup_count}`} size="small" color="error" /></TableCell>
                  <TableCell align="right">{fmt(r.total_taxable)}</TableCell><TableCell align="right">{fmt(r.total_tax)}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        )}

        {booksDuplicates.length > 0 && (
          <Paper variant="outlined">
            <Box sx={{ px: 2, py: 1, bgcolor: '#e3f2fd' }}><Typography variant="subtitle2" fontWeight={700}>Books Sales Duplicates</Typography></Box>
            <Table size="small" sx={tableSx}>
              <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
                <TableCell>Invoice No</TableCell><TableCell>Date</TableCell><TableCell>GSTIN</TableCell>
                <TableCell align="right">Count</TableCell><TableCell align="right">Total Taxable</TableCell><TableCell align="right">Total Tax</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {booksDuplicates.map((r, i) => (
                  <TableRow key={i}><TableCell sx={{ fontFamily: 'monospace' }}>{r.invoice_number}</TableCell><TableCell>{r.invoice_date?.split('T')[0]}</TableCell>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{r.customer_gstin}</TableCell>
                  <TableCell align="right"><Chip label={`×${r.dup_count}`} size="small" color="error" /></TableCell>
                  <TableCell align="right">{fmt(r.total_taxable)}</TableCell><TableCell align="right">{fmt(r.total_tax)}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        )}
      </>
    );
  };

  const renderUnusualPatterns = () => {
    const { zeroTax = [], rateAnomalies = [] } = data || {};
    return (
      <>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid item xs={6}><Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
            <Typography variant="caption" color="text.secondary">Zero Tax on Taxable Value</Typography>
            <Typography variant="h6" fontWeight={700} sx={{ color: zeroTax.length ? '#e65100' : '#2e7d32' }}>{zeroTax.length}</Typography>
          </CardContent></Card></Grid>
          <Grid item xs={6}><Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
            <Typography variant="caption" color="text.secondary">Non-Standard Rate</Typography>
            <Typography variant="h6" fontWeight={700} sx={{ color: rateAnomalies.length ? '#e65100' : '#2e7d32' }}>{rateAnomalies.length}</Typography>
          </CardContent></Card></Grid>
        </Grid>

        {zeroTax.length === 0 && rateAnomalies.length === 0 && <Alert severity="success">No unusual tax patterns detected.</Alert>}

        {zeroTax.length > 0 && (
          <Paper variant="outlined" sx={{ mb: 2 }}>
            <Box sx={{ px: 2, py: 1, bgcolor: '#fff3e0' }}><Typography variant="subtitle2" fontWeight={700}>🔍 Zero Tax Despite Taxable Value & Rate</Typography></Box>
            <Table size="small" sx={tableSx}>
              <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
                <TableCell>Source</TableCell><TableCell>Invoice No</TableCell><TableCell>Date</TableCell><TableCell>GSTIN</TableCell>
                <TableCell align="right">Taxable</TableCell><TableCell>Rate</TableCell><TableCell align="right">IGST</TableCell><TableCell align="right">CGST</TableCell><TableCell align="right">SGST</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {zeroTax.slice(0, 50).map((r, i) => (
                  <TableRow key={i}><TableCell><Chip label={r.source} size="small" variant="outlined" /></TableCell>
                  <TableCell sx={{ fontFamily: 'monospace' }}>{r.invoice_number}</TableCell>
                  <TableCell>{r.invoice_date?.split('T')[0]}</TableCell>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{r.receiver_gstin || r.customer_gstin}</TableCell>
                  <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                  <TableCell><Chip label={`${r.rate}%`} size="small" /></TableCell>
                  <TableCell align="right">{fmt(r.igst)}</TableCell><TableCell align="right">{fmt(r.cgst)}</TableCell><TableCell align="right">{fmt(r.sgst)}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        )}

        {rateAnomalies.length > 0 && (
          <Paper variant="outlined">
            <Box sx={{ px: 2, py: 1, bgcolor: '#fce4ec' }}><Typography variant="subtitle2" fontWeight={700}>⚠️ Non-Standard GST Rates</Typography></Box>
            <Table size="small" sx={tableSx}>
              <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
                <TableCell>Source</TableCell><TableCell>Invoice No</TableCell><TableCell>Date</TableCell>
                <TableCell align="right">Taxable</TableCell><TableCell>Rate</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {rateAnomalies.slice(0, 50).map((r, i) => (
                  <TableRow key={i}><TableCell><Chip label={r.source} size="small" variant="outlined" /></TableCell>
                  <TableCell sx={{ fontFamily: 'monospace' }}>{r.invoice_number}</TableCell>
                  <TableCell>{r.invoice_date?.split('T')[0]}</TableCell>
                  <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                  <TableCell><Chip label={`${r.rate}%`} size="small" color="error" /></TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        )}
      </>
    );
  };

  const renderGstinValidity = () => {
    const { issues = [], count = 0 } = data || {};
    return (
      <>
        {count > 0 ? <Alert severity="warning" sx={{ mb: 2 }}>{count} GSTIN issues detected.</Alert>
          : <Alert severity="success" sx={{ mb: 2 }}>All GSTINs are valid and consistent.</Alert>}
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow sx={{ bgcolor: '#fff3e0' }}>
              <TableCell>GSTIN</TableCell><TableCell>Name</TableCell><TableCell>Issue</TableCell>
              <TableCell align="right">Invoice Count</TableCell><TableCell align="right">Value</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {issues.map((r, i) => (
                <TableRow key={i}><TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{r.gstin}</TableCell>
                <TableCell>{r.name}</TableCell>
                <TableCell><Chip label={r.issue} size="small" color="warning" /></TableCell>
                <TableCell align="right">{fmtN(r.invCount)}</TableCell>
                <TableCell align="right">{fmt(r.value)}</TableCell></TableRow>
              ))}
              {issues.length === 0 && <TableRow><TableCell colSpan={5} align="center" sx={{ py: 4 }}>—</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      </>
    );
  };

  const renderers = [() => renderThreeWay('outward'), () => renderThreeWay('inward'), renderDuplicateOutward, renderUnusualPatterns, renderGstinValidity];

  return (
    <Box>
      <Paper sx={{ p: 2.5, mb: 2, background: 'linear-gradient(135deg, #b71c1c 0%, #d32f2f 100%)', color: 'white', display: 'flex', alignItems: 'center', gap: 1 }}>
        <Tooltip title="Back to Hub"><IconButton onClick={() => navigate('/reports/advanced')} sx={{ color: 'white' }}><BackIcon /></IconButton></Tooltip>
        <AuditIcon />
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6" fontWeight={700}>Cross-Source Audit Reports</Typography>
          <Typography variant="caption" sx={{ opacity: 0.85 }}>3-way match · Duplicates · Unusual patterns · GSTIN validity</Typography>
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

export default AuditReports;
