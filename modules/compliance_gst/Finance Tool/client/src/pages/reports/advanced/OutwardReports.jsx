import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box, Paper, Typography, Tabs, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Chip, CircularProgress, Alert, Card, CardContent, Grid, IconButton, Tooltip,
} from '@mui/material';
import {
  CompareArrows as VarianceIcon,
  Refresh as RefreshIcon,
  Download as DownloadIcon,
  Warning as WarningIcon,
  CheckCircle as OkIcon,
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
import { buildSectionedCsv, downloadCsv, downloadCsvFromString } from '../../../utils/csv';
import { formatReturnPeriodMMMYY } from '../../../utils/dateUtils';

const fmt = (v) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(v || 0);
const fmtN = (v) => new Intl.NumberFormat('en-IN').format(v || 0);

const DiffChip = ({ value }) => {
  if (Math.abs(value) < 1) return <Chip label="Match" size="small" color="success" variant="outlined" />;
  return <Chip label={fmt(value)} size="small" color={value > 0 ? 'warning' : 'error'} />;
};

const OutwardReports = () => {
  const navigate = useNavigate();
  const { selectedClient, selectedFinancialYear: fy, selectFinancialYear: setFy } = useWorkspace();
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const tabLabels = [
    'Customer Variance', 'Invoice Gaps', 'Rate Slab', 'Tax-Head Variance',
    'HSN Summary', 'Credit Notes', 'Rounding Diffs', 'POS Mismatch',
  ];

  const apiMap = {
    0: 'getCustomerVariance',
    1: 'getInvoiceGaps',
    2: 'getRateSummary',
    3: 'getTaxHeadVariance',
    4: 'getHsnMismatch',
    5: 'getCreditNotes',
    6: 'getRoundingDiffs',
    7: 'getPosMismatch',
  };

  const fetchData = useCallback(async () => {
    if (!selectedClient?.id || !fy?.id) return;
    try {
      setLoading(true);
      setError('');
      const fn = advancedReportsAPI[apiMap[tab]];
      const res = await fn(selectedClient.id, { financialYearId: fy.id });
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
          { id: 'name', label: 'Name' },
          { id: 'gstr1Count', label: 'GSTR-1 Inv' },
          { id: 'booksCount', label: 'Books Inv' },
          { id: 'gstr1Taxable', label: 'GSTR-1 Taxable' },
          { id: 'booksTaxable', label: 'Books Taxable' },
          { id: 'taxableDiff', label: 'Variance' },
          { id: 'matchPct', label: 'Match %' },
        ];
      case 1:
        return [];
      case 2:
        return [
          { id: 'rate', label: 'Rate %' },
          { id: 'gstr1_count', label: 'GSTR-1 Count', exportValue: (row) => row.gstr1?.count },
          { id: 'gstr1_taxable', label: 'GSTR-1 Taxable', exportValue: (row) => row.gstr1?.taxable },
          { id: 'books_count', label: 'Books Count', exportValue: (row) => row.books?.count },
          { id: 'books_taxable', label: 'Books Taxable', exportValue: (row) => row.books?.taxable },
          { id: 'taxableDiff', label: 'Taxable Diff' },
          { id: 'taxDiff', label: 'Tax Diff' },
        ];
      case 3:
        return [
          { id: 'period', label: 'Period' },
          { id: 'gstr1_igst', label: 'GSTR-1 IGST', exportValue: (row) => row.gstr1?.igst },
          { id: 'books_igst', label: 'Books IGST', exportValue: (row) => row.books?.igst },
          { id: 'diff_igst', label: 'Diff IGST', exportValue: (row) => row.diff?.igst },
          { id: 'gstr1_cgst', label: 'GSTR-1 CGST', exportValue: (row) => row.gstr1?.cgst },
          { id: 'books_cgst', label: 'Books CGST', exportValue: (row) => row.books?.cgst },
          { id: 'diff_cgst', label: 'Diff CGST', exportValue: (row) => row.diff?.cgst },
          { id: 'gstr1_sgst', label: 'GSTR-1 SGST', exportValue: (row) => row.gstr1?.sgst },
          { id: 'books_sgst', label: 'Books SGST', exportValue: (row) => row.books?.sgst },
          { id: 'diff_sgst', label: 'Diff SGST', exportValue: (row) => row.diff?.sgst },
        ];
      case 4:
        return [
          { id: 'hsn', label: 'HSN Code' },
          { id: 'count', label: 'Invoice Count' },
          { id: 'taxable', label: 'Taxable Value' },
          { id: 'tax', label: 'Total Tax' },
        ];
      case 5:
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'receiver_gstin', label: 'GSTIN' },
          { id: 'receiver_name', label: 'Name' },
          { id: 'taxable_value', label: 'Taxable' },
          { id: 'tax', label: 'Tax', exportValue: (row) => (parseFloat(row.igst || 0) + parseFloat(row.cgst || 0) + parseFloat(row.sgst || 0)) },
          { id: 'invoice_type', label: 'Type' },
        ];
      case 6:
        return [
          { id: 'invoiceNumber', label: 'Invoice No' },
          { id: 'date', label: 'Date' },
          { id: 'gstin', label: 'GSTIN' },
          { id: 'gstr1Taxable', label: 'GSTR-1' },
          { id: 'booksTaxable', label: 'Books' },
          { id: 'diff', label: 'Diff' },
        ];
      case 7:
        return [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'receiver_gstin', label: 'GSTIN' },
          { id: 'receiver_name', label: 'Name' },
          { id: 'gstr1_pos', label: 'GSTR-1 POS' },
          { id: 'books_pos', label: 'Books POS' },
          { id: 'taxable_value', label: 'Taxable' },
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
    if (tab === 1) {
      const sections = [
        { title: 'Invoice Gaps', rows: data?.gaps || [] },
        { title: 'Duplicate Invoice Numbers', rows: data?.duplicates || [] },
      ];
      const csvString = buildSectionedCsv(sections);
      downloadCsvFromString(`invoice_gaps_${selectedClient?.name || 'report'}.csv`, csvString);
      return;
    }

    let rows = data?.rows || [];
    if (tab === 4) rows = data?.hsnSummary || [];
    if (tab === 5) rows = data?.gstr1Notes || [];

    if (!rows?.length) return toast.error('No data to export');
    const exportColumns = getVisibleColumns(tableColumns, visibleColumns).filter((col) => col.export !== false);
    downloadCsv(`${tabLabels[tab]}_${selectedClient?.name || ''}.csv`, rows, exportColumns);
    toast.success('Downloaded');
  };

  if (!selectedClient) {
    return <Box sx={{ p: 3 }}><Alert severity="info">Select a client from the sidebar to view outward reports.</Alert></Box>;
  }

  const renderCustomerVariance = () => {
    const rows = data?.rows || [];
    return (
      <>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          {[
            { label: 'Customers', value: rows.length },
            { label: 'Total GSTR-1 Taxable', value: fmt(rows.reduce((s, r) => s + r.gstr1Taxable, 0)) },
            { label: 'Total Books Taxable', value: fmt(rows.reduce((s, r) => s + r.booksTaxable, 0)) },
            { label: 'Net Variance', value: fmt(rows.reduce((s, r) => s + r.taxableDiff, 0)) },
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
            <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
              <TableCell>GSTIN</TableCell><TableCell>Name</TableCell>
              <TableCell align="right">GSTR-1 Inv</TableCell><TableCell align="right">Books Inv</TableCell>
              <TableCell align="right">GSTR-1 Taxable</TableCell><TableCell align="right">Books Taxable</TableCell>
              <TableCell align="right">Variance</TableCell><TableCell align="center">Match %</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={i} sx={{ bgcolor: Math.abs(r.taxableDiff) > 100 ? '#fff3e0' : undefined }}>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{r.gstin}</TableCell>
                  <TableCell>{r.name}</TableCell>
                  <TableCell align="right">{fmtN(r.gstr1Count)}</TableCell>
                  <TableCell align="right">{fmtN(r.booksCount)}</TableCell>
                  <TableCell align="right">{fmt(r.gstr1Taxable)}</TableCell>
                  <TableCell align="right">{fmt(r.booksTaxable)}</TableCell>
                  <TableCell align="right"><DiffChip value={r.taxableDiff} /></TableCell>
                  <TableCell align="center">
                    <Chip label={`${r.matchPct}%`} size="small" color={r.matchPct >= 95 ? 'success' : r.matchPct >= 80 ? 'warning' : 'error'} variant="outlined" />
                  </TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && <TableRow><TableCell colSpan={8} align="center" sx={{ py: 4 }}>No data</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      </>
    );
  };

  const renderInvoiceGaps = () => {
    const { gaps = [], duplicates = [], totalInvoices = 0, uniqueCount = 0 } = data || {};
    return (
      <>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          {[
            { label: 'Total Invoices', value: fmtN(totalInvoices) },
            { label: 'Unique', value: fmtN(uniqueCount) },
            { label: 'Gaps Found', value: gaps.length, color: gaps.length ? '#e65100' : '#2e7d32' },
            { label: 'Duplicates', value: duplicates.length, color: duplicates.length ? '#c62828' : '#2e7d32' },
          ].map((c, i) => (
            <Grid item xs={6} md={3} key={i}>
              <Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Typography variant="caption" color="text.secondary">{c.label}</Typography>
                <Typography variant="h6" fontWeight={700} sx={{ color: c.color }}>{c.value}</Typography>
              </CardContent></Card>
            </Grid>
          ))}
        </Grid>

        {gaps.length > 0 && (
          <Paper variant="outlined" sx={{ mb: 2 }}>
            <Box sx={{ px: 2, py: 1, bgcolor: '#fff3e0' }}><Typography variant="subtitle2" fontWeight={700}>Invoice Number Gaps</Typography></Box>
            <Table size="small" sx={tableSx}>
              <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
                <TableCell>Prefix</TableCell><TableCell>From</TableCell><TableCell>To</TableCell><TableCell align="right">Missing Count</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {gaps.map((g, i) => (
                  <TableRow key={i}><TableCell>{g.prefix || '—'}</TableCell><TableCell>{g.from}</TableCell><TableCell>{g.to}</TableCell><TableCell align="right"><Chip label={g.count} size="small" color="warning" /></TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        )}

        {duplicates.length > 0 && (
          <Paper variant="outlined">
            <Box sx={{ px: 2, py: 1, bgcolor: '#fce4ec' }}><Typography variant="subtitle2" fontWeight={700}>Duplicate Invoice Numbers</Typography></Box>
            <Table size="small" sx={tableSx}>
              <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
                <TableCell>Invoice No</TableCell><TableCell align="right">Books Count</TableCell><TableCell align="right">GSTR-1 Count</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {duplicates.map((d, i) => (
                  <TableRow key={i}><TableCell sx={{ fontFamily: 'monospace' }}>{d.invoiceNumber}</TableCell><TableCell align="right">{d.booksCount}</TableCell><TableCell align="right">{d.gstr1Count}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        )}
        {gaps.length === 0 && duplicates.length === 0 && <Alert severity="success" sx={{ mt: 2 }}>No gaps or duplicates found. Invoice series is clean.</Alert>}
      </>
    );
  };

  const renderRateSummary = () => {
    const rows = data?.rows || [];
    return (
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" sx={tableSx}>
          <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
            <TableCell>Rate %</TableCell>
            <TableCell align="right">GSTR-1 Count</TableCell><TableCell align="right">GSTR-1 Taxable</TableCell>
            <TableCell align="right">Books Count</TableCell><TableCell align="right">Books Taxable</TableCell>
            <TableCell align="right">Taxable Diff</TableCell><TableCell align="right">Tax Diff</TableCell>
          </TableRow></TableHead>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={i} sx={{ bgcolor: Math.abs(r.taxableDiff) > 100 ? '#fff3e0' : undefined }}>
                <TableCell><Chip label={`${r.rate}%`} size="small" variant="outlined" /></TableCell>
                <TableCell align="right">{fmtN(r.gstr1.count)}</TableCell><TableCell align="right">{fmt(r.gstr1.taxable)}</TableCell>
                <TableCell align="right">{fmtN(r.books.count)}</TableCell><TableCell align="right">{fmt(r.books.taxable)}</TableCell>
                <TableCell align="right"><DiffChip value={r.taxableDiff} /></TableCell>
                <TableCell align="right"><DiffChip value={r.taxDiff} /></TableCell>
              </TableRow>
            ))}
            {rows.length === 0 && <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4 }}>No data</TableCell></TableRow>}
          </TableBody>
        </Table>
      </TableContainer>
    );
  };

  const renderTaxHeadVariance = () => {
    const rows = data?.rows || [];
    return (
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" sx={tableSx}>
          <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
            <TableCell>Period</TableCell>
            <TableCell align="right">GSTR-1 IGST</TableCell><TableCell align="right">Books IGST</TableCell><TableCell align="right">Diff</TableCell>
            <TableCell align="right">GSTR-1 CGST</TableCell><TableCell align="right">Books CGST</TableCell><TableCell align="right">Diff</TableCell>
            <TableCell align="right">GSTR-1 SGST</TableCell><TableCell align="right">Books SGST</TableCell><TableCell align="right">Diff</TableCell>
          </TableRow></TableHead>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={i}>
                <TableCell fontWeight={600}>{formatReturnPeriodMMMYY(r.period)}</TableCell>
                <TableCell align="right">{fmt(r.gstr1.igst)}</TableCell><TableCell align="right">{fmt(r.books.igst)}</TableCell>
                <TableCell align="right"><DiffChip value={r.diff.igst} /></TableCell>
                <TableCell align="right">{fmt(r.gstr1.cgst)}</TableCell><TableCell align="right">{fmt(r.books.cgst)}</TableCell>
                <TableCell align="right"><DiffChip value={r.diff.cgst} /></TableCell>
                <TableCell align="right">{fmt(r.gstr1.sgst)}</TableCell><TableCell align="right">{fmt(r.books.sgst)}</TableCell>
                <TableCell align="right"><DiffChip value={r.diff.sgst} /></TableCell>
              </TableRow>
            ))}
            {rows.length === 0 && <TableRow><TableCell colSpan={10} align="center" sx={{ py: 4 }}>No data</TableCell></TableRow>}
          </TableBody>
        </Table>
      </TableContainer>
    );
  };

  const renderHsnSummary = () => {
    const { hsnSummary = [], missingHsnCount = 0, missingHsnValue = 0 } = data || {};
    return (
      <>
        {missingHsnCount > 0 && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            <strong>{fmtN(missingHsnCount)} invoices</strong> ({fmt(missingHsnValue)} taxable) have no HSN code in books.
          </Alert>
        )}
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
              <TableCell>HSN Code</TableCell><TableCell align="right">Invoice Count</TableCell>
              <TableCell align="right">Taxable Value</TableCell><TableCell align="right">Total Tax</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {hsnSummary.map((r, i) => (
                <TableRow key={i}><TableCell sx={{ fontFamily: 'monospace' }}>{r.hsn}</TableCell>
                <TableCell align="right">{fmtN(r.count)}</TableCell><TableCell align="right">{fmt(r.taxable)}</TableCell><TableCell align="right">{fmt(r.tax)}</TableCell></TableRow>
              ))}
              {hsnSummary.length === 0 && <TableRow><TableCell colSpan={4} align="center" sx={{ py: 4 }}>No HSN data</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      </>
    );
  };

  const renderCreditNotes = () => {
    const { gstr1Notes = [], booksNotes = [], gstr1Total = 0, booksTotal = 0 } = data || {};
    return (
      <>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid item xs={6} md={3}><Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}><Typography variant="caption" color="text.secondary">GSTR-1 CN/DN</Typography><Typography variant="h6" fontWeight={700}>{gstr1Notes.length}</Typography></CardContent></Card></Grid>
          <Grid item xs={6} md={3}><Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}><Typography variant="caption" color="text.secondary">GSTR-1 CN Value</Typography><Typography variant="h6" fontWeight={700}>{fmt(gstr1Total)}</Typography></CardContent></Card></Grid>
          <Grid item xs={6} md={3}><Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}><Typography variant="caption" color="text.secondary">Books CN/DN</Typography><Typography variant="h6" fontWeight={700}>{booksNotes.length}</Typography></CardContent></Card></Grid>
          <Grid item xs={6} md={3}><Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}><Typography variant="caption" color="text.secondary">Books CN Value</Typography><Typography variant="h6" fontWeight={700}>{fmt(booksTotal)}</Typography></CardContent></Card></Grid>
        </Grid>
        <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>GSTR-1 Credit/Debit Notes</Typography>
        <TableContainer component={Paper} variant="outlined" sx={{ mb: 3 }}>
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
              <TableCell>Invoice No</TableCell><TableCell>Date</TableCell><TableCell>GSTIN</TableCell><TableCell>Name</TableCell>
              <TableCell align="right">Taxable</TableCell><TableCell align="right">Tax</TableCell><TableCell>Type</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {gstr1Notes.slice(0, 100).map((r, i) => (
                <TableRow key={i}><TableCell sx={{ fontFamily: 'monospace' }}>{r.invoice_number}</TableCell><TableCell>{r.invoice_date?.split('T')[0]}</TableCell>
                <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{r.receiver_gstin}</TableCell><TableCell>{r.receiver_name}</TableCell>
                <TableCell align="right">{fmt(r.taxable_value)}</TableCell><TableCell align="right">{fmt(parseFloat(r.igst||0)+parseFloat(r.cgst||0)+parseFloat(r.sgst||0))}</TableCell>
                <TableCell><Chip label={r.invoice_type || 'CN'} size="small" variant="outlined" /></TableCell></TableRow>
              ))}
              {gstr1Notes.length === 0 && <TableRow><TableCell colSpan={7} align="center" sx={{ py: 3 }}>None</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      </>
    );
  };

  const renderRoundingDiffs = () => {
    const { rows = [], buckets = {}, totalDiff = 0 } = data || {};
    return (
      <>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          {[
            { label: 'Total Rounding Diffs', value: rows.length },
            { label: 'Net Rounding Diff', value: fmt(totalDiff) },
            { label: '≤ ₹0.50', value: buckets['0-0.50'] || 0 },
            { label: '₹0.50–₹2', value: (buckets['0.50-1.00'] || 0) + (buckets['1.00-2.00'] || 0) },
          ].map((c, i) => (
            <Grid item xs={6} md={3} key={i}><Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
              <Typography variant="caption" color="text.secondary">{c.label}</Typography>
              <Typography variant="h6" fontWeight={700}>{c.value}</Typography>
            </CardContent></Card></Grid>
          ))}
        </Grid>
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
              <TableCell>Invoice No</TableCell><TableCell>Date</TableCell><TableCell>GSTIN</TableCell>
              <TableCell align="right">GSTR-1</TableCell><TableCell align="right">Books</TableCell><TableCell align="right">Diff</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rows.slice(0, 200).map((r, i) => (
                <TableRow key={i}><TableCell sx={{ fontFamily: 'monospace' }}>{r.invoiceNumber}</TableCell><TableCell>{r.date?.split?.('T')?.[0] || r.date}</TableCell>
                <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{r.gstin}</TableCell>
                <TableCell align="right">{fmt(r.gstr1Taxable)}</TableCell><TableCell align="right">{fmt(r.booksTaxable)}</TableCell>
                <TableCell align="right"><Chip label={fmt(r.diff)} size="small" color="warning" variant="outlined" /></TableCell></TableRow>
              ))}
              {rows.length === 0 && <TableRow><TableCell colSpan={6} align="center" sx={{ py: 4 }}>No rounding differences found. Great!</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      </>
    );
  };

  const renderPosMismatch = () => {
    const { rows = [], count = 0 } = data || {};
    return (
      <>
        {count > 0 && <Alert severity="warning" sx={{ mb: 2 }}>{count} invoices have Place of Supply mismatch between GSTR-1 and Books.</Alert>}
        {count === 0 && <Alert severity="success" sx={{ mb: 2 }}>No POS mismatch found.</Alert>}
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
              <TableCell>Invoice No</TableCell><TableCell>Date</TableCell><TableCell>GSTIN</TableCell><TableCell>Name</TableCell>
              <TableCell>GSTR-1 POS</TableCell><TableCell>Books POS</TableCell><TableCell align="right">Taxable</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={i}><TableCell sx={{ fontFamily: 'monospace' }}>{r.invoice_number}</TableCell><TableCell>{r.invoice_date?.split('T')[0]}</TableCell>
                <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{r.receiver_gstin}</TableCell><TableCell>{r.receiver_name}</TableCell>
                <TableCell><Chip label={r.gstr1_pos || '—'} size="small" variant="outlined" /></TableCell>
                <TableCell><Chip label={r.books_pos || '—'} size="small" color="warning" variant="outlined" /></TableCell>
                <TableCell align="right">{fmt(r.taxable_value)}</TableCell></TableRow>
              ))}
              {rows.length === 0 && <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4 }}>—</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      </>
    );
  };

  const renderers = [renderCustomerVariance, renderInvoiceGaps, renderRateSummary, renderTaxHeadVariance, renderHsnSummary, renderCreditNotes, renderRoundingDiffs, renderPosMismatch];

  return (
    <Box>
      <Paper sx={{ p: 2.5, mb: 2, background: 'linear-gradient(135deg, #1565c0 0%, #1976d2 100%)', color: 'white', display: 'flex', alignItems: 'center', gap: 1 }}>
        <Tooltip title="Back to Hub"><IconButton onClick={() => navigate('/reports/advanced')} sx={{ color: 'white' }}><BackIcon /></IconButton></Tooltip>
        <VarianceIcon />
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6" fontWeight={700}>GSTR-1 vs Books — Outward Reports</Typography>
          <Typography variant="caption" sx={{ opacity: 0.85 }}>Customer variance · Invoice gaps · Rate slabs · Tax-head · HSN · Credit notes · Rounding · POS</Typography>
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

export default OutwardReports;
