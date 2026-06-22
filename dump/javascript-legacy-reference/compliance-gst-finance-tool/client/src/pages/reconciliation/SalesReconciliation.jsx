import { useState, useEffect, useMemo } from 'react';
import {
  Box,
  Paper,
  Typography,
  Button,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TablePagination,
  Chip,
  CircularProgress,
  Alert,
  Card,
  CardContent,
  Grid,
  Tabs,
  Tab,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  Tooltip,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  AppBar,
  Toolbar,
  TextField,
  TableSortLabel,
  Select,
  MenuItem,
  Popover,
} from '@mui/material';
import {
  CompareArrows as ReconcileIcon,
  CheckCircle as MatchIcon,
  Warning as MismatchIcon,
  Error as MissingIcon,
  ExpandMore as ExpandMoreIcon,
  Receipt as ReceiptIcon,
  Refresh as RefreshIcon,
  Download as DownloadIcon,
  TrendingUp as SalesIcon,
  Schedule as ScheduleIcon,
  OpenInFull as OpenInFullIcon,
  Close as CloseIcon,
  FilterAlt as FilterAltIcon,
  LocalOffer as TagIcon,
  History as HistoryIcon,
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import { reconciliationAPI } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';
import FinancialYearSelector from '../../components/common/FinancialYearSelector';
import ClientSelector from '../../components/common/ClientSelector';
import TaggingModal from '../../components/modals/TaggingModal';
import ColumnVisibilityMenu from '../../components/common/ColumnVisibilityMenu';
import { getReturnPeriodRangeParams, getReturnPeriodRangeKey } from '../../utils/returnPeriodRange';
import { buildColumnVisibilityStyles, getVisibleColumns } from '../../utils/columnVisibility';
import { downloadCsv } from '../../utils/csv';
import { formatReturnPeriodMMMYY } from '../../utils/dateUtils';

const STORAGE_KEY = 'lastRecon_sales_v3';

// Compact table styles with sticky header
const compactTableSx = {
  '& .MuiTableCell-root': {
    py: 0.5,
    px: 1,
    fontSize: '0.8rem',
    whiteSpace: 'nowrap',
  },
  '& .MuiTableCell-head': {
    fontWeight: 600,
    bgcolor: 'grey.100',
    position: 'sticky',
    top: 0,
    zIndex: 1,
  },
};

const SalesReconciliation = () => {
  const {
    selectedClient,
    selectedFinancialYear,
    selectFinancialYear,
    selectedReturnPeriod,
    selectReturnPeriod,
    selectedReturnPeriodRange,
  } = useWorkspace();
  const rangeParams = getReturnPeriodRangeParams(selectedReturnPeriodRange);
  const hasRange = !!rangeParams;
  const periodKey = hasRange ? getReturnPeriodRangeKey(selectedReturnPeriodRange) : selectedReturnPeriod;
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [activeTab, setActiveTab] = useState(0);
  const [lastReconTime, setLastReconTime] = useState(null);
  const [fullScreenOpen, setFullScreenOpen] = useState(false);
  const [fullScreenFilters, setFullScreenFilters] = useState({});
  const [fullScreenSort, setFullScreenSort] = useState({ key: '', direction: 'asc' });
  const [filterAnchorEl, setFilterAnchorEl] = useState(null);
  const [activeFilterCol, setActiveFilterCol] = useState(null);
  const [taggingModalOpen, setTaggingModalOpen] = useState(false);
  const [amendmentDialogRecord, setAmendmentDialogRecord] = useState(null);

  // Pagination state
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(100);

  const toDateOnly = (value) => {
    if (!value) return null;
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return null;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  };

  const diffDays = (a, b) => {
    if (!a || !b) return null;
    return Math.round((a.getTime() - b.getTime()) / (24 * 60 * 60 * 1000));
  };

  const formatShortDate = (value) => {
    if (!value) return '-';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '-';
    return d
      .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
      .replace(/\s/g, '-');
  };

  const parseFilterDate = (value) => {
    if (!value) return null;
    const s = String(value).trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const d = new Date(s);
      return Number.isNaN(d.getTime()) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }
    const dmyText = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
    if (dmyText) {
      const [, dRaw, mon, yRaw] = dmyText;
      const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
      const mi = months.indexOf(mon.toLowerCase());
      if (mi >= 0) {
        return new Date(Number(yRaw), mi, Number(dRaw));
      }
    }
    const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmy) {
      const [, dRaw, mRaw, yRaw] = dmy;
      return new Date(Number(yRaw), Number(mRaw) - 1, Number(dRaw));
    }
    return null;
  };

  const splitDateOnlyMismatches = (mismatched = []) => {
    const promoted = [];
    const remaining = [];
    const isDateDiff = (diff) => ['Invoice Date', 'Invoice vs Book Date'].includes(diff.field);
    mismatched.forEach((item) => {
      const differences = Array.isArray(item.differences) ? item.differences : [];
      const dateDiff = differences.find((diff) => isDateDiff(diff));
      const otherDiffs = differences.filter((diff) => !isDateDiff(diff));
      if (dateDiff && otherDiffs.length === 0) {
        const gstrDate = dateDiff.gstr1 || item.gstr1?.invoice_date || null;
        const booksDate = dateDiff.books || item.books?.invoice_date || null;
        const varianceDays = diffDays(toDateOnly(gstrDate), toDateOnly(booksDate));
        promoted.push({
          gstr1: item.gstr1,
          books: item.books,
          dateMismatch: {
            gstrDate,
            booksDate,
            varianceDays,
          },
        });
      } else {
        remaining.push(item);
      }
    });
    return { promoted, remaining };
  };

  const buildResult = (raw) => {
    const base = {
      summary: raw.summary || {},
      matched: raw.matched || [],
      mismatched: raw.mismatched || [],
      missingInGstr1: raw.missingInGstr1 || [],
      missingInBooks: raw.missingInBooks || [],
      needAmendment: raw.needAmendment || [],
      invoiceToAdd: raw.invoiceToAdd || [],
      deleteFromGstr1: raw.deleteFromGstr1 || [],
      classificationIssues: raw.classificationIssues || [],
      reviewRequired: raw.reviewRequired || [],
    };
    const summary = { ...base.summary };
    summary.needAmendment = summary.needAmendment ?? base.needAmendment.length;
    summary.invoiceToAdd = summary.invoiceToAdd ?? base.invoiceToAdd.length;
    summary.deleteFromGstr1 = summary.deleteFromGstr1 ?? base.deleteFromGstr1.length;
    summary.classificationIssues = summary.classificationIssues ?? base.classificationIssues.length;
    summary.reviewRequired = summary.reviewRequired ?? base.reviewRequired.length;
    return {
      summary,
      matched: base.matched,
      mismatched: base.mismatched,
      missingInGstr1: base.missingInGstr1,
      missingInBooks: base.missingInBooks,
      needAmendment: base.needAmendment.length ? base.needAmendment : base.mismatched,
      invoiceToAdd: base.invoiceToAdd.length ? base.invoiceToAdd : base.missingInGstr1,
      deleteFromGstr1: base.deleteFromGstr1.length ? base.deleteFromGstr1 : base.missingInBooks,
      classificationIssues: base.classificationIssues,
      reviewRequired: base.reviewRequired,
    };
  };

  // Auto-load last reconciliation when period changes
  useEffect(() => {
    if (selectedClient?.id && selectedFinancialYear?.id && (selectedReturnPeriod || hasRange)) {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (parsed.clientId === selectedClient.id &&
              parsed.fyId === selectedFinancialYear.id &&
              parsed.period === periodKey &&
              parsed.data) {
            setData(parsed.data);
            setLastReconTime(new Date(parsed.timestamp));
            return;
          }
        } catch (e) { /* ignore */ }
      }
      // No cached data for this selection — auto-run
      autoRunReconciliation();
    }
  }, [selectedClient?.id, selectedFinancialYear?.id, selectedReturnPeriod, selectedReturnPeriodRange?.from, selectedReturnPeriodRange?.to]);

  // Reset page when tab or data changes
  useEffect(() => {
    setPage(0);
  }, [activeTab, data]);

  const autoRunReconciliation = async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || (!selectedReturnPeriod && !hasRange)) return;
    try {
      setLoading(true);
      const params = { financialYearId: selectedFinancialYear.id };
      if (rangeParams) {
        Object.assign(params, rangeParams);
      } else {
        params.returnPeriod = selectedReturnPeriod;
      }
      const response = await reconciliationAPI.getSalesReconciliation(selectedClient.id, params);
      const raw = response.data?.data || response.data;
      const result = buildResult(raw);
      setData(result);
      const now = new Date();
      setLastReconTime(now);
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        clientId: selectedClient.id, fyId: selectedFinancialYear.id,
        period: periodKey, data: result, timestamp: now.toISOString(),
      }));
    } catch (error) {
      console.error('Reconciliation error:', error);
    } finally {
      setLoading(false);
    }
  };

  const runReconciliation = async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || (!selectedReturnPeriod && !hasRange)) {
      toast.error('Please select client, financial year, and return period or range');
      return;
    }
    try {
      setLoading(true);
      const params = { financialYearId: selectedFinancialYear.id };
      if (rangeParams) {
        Object.assign(params, rangeParams);
      } else {
        params.returnPeriod = selectedReturnPeriod;
      }
      const response = await reconciliationAPI.getSalesReconciliation(selectedClient.id, params);
      const raw = response.data?.data || response.data;
      const result = buildResult(raw);
      setData(result);
      const now = new Date();
      setLastReconTime(now);
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        clientId: selectedClient.id, fyId: selectedFinancialYear.id,
        period: periodKey, data: result, timestamp: now.toISOString(),
      }));
      toast.success('Reconciliation completed!');
    } catch (error) {
      console.error('Reconciliation error:', error);
      toast.error('Failed to run reconciliation');
    } finally {
      setLoading(false);
    }
  };

  const formatCurrency = (value) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
    }).format(value || 0);
  };

  const hasAmendmentHistory = (row) => Boolean(
    row?.is_amended ||
    Number(row?.amendment_count || 0) > 0 ||
    (Array.isArray(row?.amendment_history) && row.amendment_history.length > 0)
  );

  const openAmendmentHistory = (row) => {
    if (!hasAmendmentHistory(row)) return;
    setAmendmentDialogRecord(row);
  };

  const renderAmendmentButton = (row) => {
    if (!hasAmendmentHistory(row)) return null;
    return (
      <Tooltip title="View amendment history">
        <IconButton
          size="small"
          color="warning"
          onClick={(event) => {
            event.stopPropagation();
            openAmendmentHistory(row);
          }}
          aria-label="View amendment history"
        >
          <HistoryIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    );
  };

  const renderAmendmentSummary = (record, label, key = '') => {
    if (!record) return null;
    return (
      <Paper key={key || `${label}-${record.id || record.invoice_number || ''}`} variant="outlined" sx={{ p: 1, borderRadius: 1, mb: 1 }}>
        <Typography variant="caption" fontWeight={700} color="text.secondary">{label}</Typography>
        <Grid container spacing={1} sx={{ mt: 0.25 }}>
          <Grid item xs={6}>
            <Typography variant="caption" color="text.secondary">Invoice / Note No</Typography>
            <Typography variant="body2" fontWeight={700} sx={{ fontFamily: 'monospace' }}>{record.invoice_number || '-'}</Typography>
          </Grid>
          <Grid item xs={6}>
            <Typography variant="caption" color="text.secondary">Date</Typography>
            <Typography variant="body2">{formatShortDate(record.invoice_date)}</Typography>
          </Grid>
          <Grid item xs={6}>
            <Typography variant="caption" color="text.secondary">Return Period</Typography>
            <Typography variant="body2">{record.return_period ? formatReturnPeriodMMMYY(record.return_period) : '-'}</Typography>
          </Grid>
          <Grid item xs={6}>
            <Typography variant="caption" color="text.secondary">Taxable</Typography>
            <Typography variant="body2" fontWeight={700}>{formatCurrency(record.taxable_value)}</Typography>
          </Grid>
        </Grid>
      </Paper>
    );
  };

  const getActionColor = (status) => {
    switch (status) {
      case 'matched':
      case 'matched_amended':
        return 'success';
      case 'invoice_to_add':
        return 'error';
      case 'delete_from_gstr1':
        return 'info';
      case 'classification_issue':
      case 'review_required':
      case 'need_amendment':
      case 'need_further_amendment':
      default:
        return 'warning';
    }
  };

  const renderActionChip = (item, fallback = 'Review') => (
    <Chip
      label={item?.action_label || fallback}
      color={getActionColor(item?.reconciliation_status)}
      size="small"
      sx={{ fontWeight: 700, maxWidth: 220 }}
    />
  );

  const openFullScreen = () => {
    setFullScreenFilters({});
    setFullScreenSort({ key: '', direction: 'asc' });
    setFilterAnchorEl(null);
    setActiveFilterCol(null);
    setFullScreenOpen(true);
  };

  const closeFullScreen = () => {
    setFullScreenOpen(false);
    setFilterAnchorEl(null);
    setActiveFilterCol(null);
  };

  const handleOpenFilter = (event, colId) => {
    event.stopPropagation();
    setActiveFilterCol(colId);
    setFilterAnchorEl(event.currentTarget);
  };

  const handleCloseFilter = () => {
    setFilterAnchorEl(null);
    setActiveFilterCol(null);
  };

  const clearFilter = (colId) => {
    setFullScreenFilters((prev) => {
      const next = { ...prev };
      delete next[colId];
      return next;
    });
  };

  const getUniqueOptions = (rows, key) => {
    const values = new Set();
    rows.forEach((row) => {
      const raw = row[key];
      if (raw == null) return;
      const value = String(raw).trim();
      if (!value || value === '-') return;
      values.add(value);
    });
    return Array.from(values).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  };

  const fullScreenConfig = useMemo(() => {
    if (!data) return null;

    if (activeTab === 0) {
      const rows = (data.matched || []).map((item) => ({
        invoice_number: item.gstr1?.invoice_number || '',
        invoice_date: item.gstr1?.invoice_date || '',
        party_gstin: item.gstr1?.party_gstin || item.gstr1?.receiver_gstin || '',
        party_name: item.gstr1?.receiver_name || item.books?.customer_name || '',
        taxable_value: item.gstr1?.taxable_value || 0,
        igst: item.gstr1?.igst || 0,
        cgst: item.gstr1?.cgst || 0,
        sgst: item.gstr1?.sgst || 0,
        status: item.dateMismatch ? 'Date mismatch' : 'Matched',
        dateMismatch: item.dateMismatch || null,
      }));
      const optionSets = {
        invoice_number: getUniqueOptions(rows, 'invoice_number'),
        party_gstin: getUniqueOptions(rows, 'party_gstin'),
        party_name: getUniqueOptions(rows, 'party_name'),
      };
      const columns = [
        { id: 'invoice_number', label: 'Invoice No', type: 'string', filter: 'select', filterOptions: optionSets.invoice_number },
        { id: 'invoice_date', label: 'Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'party_gstin', label: 'Party GSTIN', type: 'string', filter: 'select', filterOptions: optionSets.party_gstin },
        { id: 'party_name', label: 'Party Name', type: 'string', filter: 'select', filterOptions: optionSets.party_name },
        { id: 'taxable_value', label: 'Taxable Value', type: 'number', format: 'currency' },
        { id: 'igst', label: 'IGST', type: 'number', format: 'currency' },
        { id: 'cgst', label: 'CGST', type: 'number', format: 'currency' },
        { id: 'sgst', label: 'SGST', type: 'number', format: 'currency' },
        { id: 'status', label: 'Status', type: 'string', format: 'status', filter: 'select', filterOptions: ['Matched', 'Date mismatch'] },
      ];
      return { title: 'Matched', rows, columns };
    }

    if (activeTab === 1) {
      const rows = (data.needAmendment || []).map((item) => ({
        // GSTR-1 details
        invoice_number: item.gstr1?.invoice_number || item.invoice_number || '',
        invoice_date: item.gstr1?.invoice_date || item.invoice_date || '',
        party_gstin: item.gstr1?.party_gstin || item.gstr1?.receiver_gstin || item.receiver_gstin || '',
        party_name: item.gstr1?.receiver_name || item.receiver_name || '',
        gstr1_taxable: parseFloat(item.gstr1?.taxable_value || item.gstr1_taxable || 0),
        gstr1_igst: parseFloat(item.gstr1?.igst || item.gstr1_igst || 0),
        gstr1_cgst: parseFloat(item.gstr1?.cgst || item.gstr1_cgst || 0),
        gstr1_sgst: parseFloat(item.gstr1?.sgst || item.gstr1_sgst || 0),
        // Books details (may be aggregated from multiple invoices)
        books_invoice: item.books?.invoice_number || item.books_invoice || '',
        books_date: item.books?.invoice_date || item.books_date || '',
        books_name: item.books?.customer_name || item.customer_name || '',
        books_taxable: parseFloat(item.books?.taxable_value || item.books_taxable || 0),
        books_igst: parseFloat(item.books?.igst || item.books_igst || 0),
        books_cgst: parseFloat(item.books?.cgst || item.books_cgst || 0),
        books_sgst: parseFloat(item.books?.sgst || item.books_sgst || 0),
        // Multiple books indicator
        multiple_books: item.multiple_books || false,
        books_count: item.books_count || 1,
        // Differences
        diff_taxable: parseFloat(item.gstr1?.taxable_value || item.gstr1_taxable || 0) - parseFloat(item.books?.taxable_value || item.books_taxable || 0),
        diff_igst: parseFloat(item.gstr1?.igst || item.gstr1_igst || 0) - parseFloat(item.books?.igst || item.books_igst || 0),
        diff_cgst: parseFloat(item.gstr1?.cgst || item.gstr1_cgst || 0) - parseFloat(item.books?.cgst || item.books_cgst || 0),
        diff_sgst: parseFloat(item.gstr1?.sgst || item.gstr1_sgst || 0) - parseFloat(item.books?.sgst || item.books_sgst || 0),
        difference_count: item.differences?.length || 0,
        differences: (item.differences || []).map((diff) => diff.field).join(', '),
        action: item.action_label || 'Need Amendment',
        status: item.reconciliation_status || 'need_amendment',
      }));
      const optionSets = {
        invoice_number: getUniqueOptions(rows, 'invoice_number'),
        party_gstin: getUniqueOptions(rows, 'party_gstin'),
        party_name: getUniqueOptions(rows, 'party_name'),
      };
      const columns = [
        { id: 'invoice_number', label: 'Invoice No', type: 'string', filter: 'select', filterOptions: optionSets.invoice_number },
        { id: 'invoice_date', label: 'GSTR-1 Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'party_gstin', label: 'Party GSTIN', type: 'string', filter: 'select', filterOptions: optionSets.party_gstin },
        { id: 'party_name', label: 'Party Name', type: 'string', filter: 'select', filterOptions: optionSets.party_name },
        { id: 'gstr1_taxable', label: 'GSTR-1 Taxable', type: 'number', format: 'currency' },
        { id: 'books_invoice', label: 'Books Inv #', type: 'string', tooltip: 'Multiple invoices shown comma-separated' },
        { id: 'books_taxable', label: 'Books Taxable', type: 'number', format: 'currency' },
        { id: 'diff_taxable', label: 'Diff Taxable', type: 'number', format: 'currency', color: 'error' },
        { id: 'gstr1_igst', label: 'GSTR-1 IGST', type: 'number', format: 'currency' },
        { id: 'books_igst', label: 'Books IGST', type: 'number', format: 'currency' },
        { id: 'diff_igst', label: 'Diff IGST', type: 'number', format: 'currency', color: 'error' },
        { id: 'gstr1_cgst', label: 'GSTR-1 CGST', type: 'number', format: 'currency' },
        { id: 'books_cgst', label: 'Books CGST', type: 'number', format: 'currency' },
        { id: 'diff_cgst', label: 'Diff CGST', type: 'number', format: 'currency', color: 'error' },
        { id: 'gstr1_sgst', label: 'GSTR-1 SGST', type: 'number', format: 'currency' },
        { id: 'books_sgst', label: 'Books SGST', type: 'number', format: 'currency' },
        { id: 'diff_sgst', label: 'Diff SGST', type: 'number', format: 'currency', color: 'error' },
        { id: 'differences', label: 'Mismatch Fields', type: 'string' },
        { id: 'action', label: 'Action', type: 'string', filter: 'select', filterOptions: getUniqueOptions(rows, 'action') },
        { id: 'status', label: 'Status', type: 'string', format: 'mismatch', filter: 'select', filterOptions: getUniqueOptions(rows, 'status') },
      ];
      return { title: 'Need Amendment', rows, columns };
    }

    if (activeTab === 2) {
      const rows = (data.invoiceToAdd || []).map((item) => ({
        invoice_number: item.invoice_number || '',
        invoice_date: item.invoice_date || '',
        customer_gstin: item.customer_gstin || '',
        customer_name: item.customer_name || '',
        taxable_value: item.taxable_value || 0,
        total_tax: parseFloat(item.igst || 0) + parseFloat(item.cgst || 0) + parseFloat(item.sgst || 0),
        status: item.action_label || 'Invoice to be Added',
      }));
      const optionSets = {
        invoice_number: getUniqueOptions(rows, 'invoice_number'),
        customer_gstin: getUniqueOptions(rows, 'customer_gstin'),
        customer_name: getUniqueOptions(rows, 'customer_name'),
      };
      const columns = [
        { id: 'invoice_number', label: 'Invoice No', type: 'string', filter: 'select', filterOptions: optionSets.invoice_number },
        { id: 'invoice_date', label: 'Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'customer_gstin', label: 'Customer GSTIN', type: 'string', filter: 'select', filterOptions: optionSets.customer_gstin },
        { id: 'customer_name', label: 'Customer Name', type: 'string', filter: 'select', filterOptions: optionSets.customer_name },
        { id: 'taxable_value', label: 'Taxable Value', type: 'number', format: 'currency' },
        { id: 'total_tax', label: 'Total Tax', type: 'number', format: 'currency' },
        { id: 'status', label: 'Action', type: 'string', format: 'missing', filter: 'select', filterOptions: ['Invoice to be Added'] },
      ];
      return { title: 'Invoice to be Added', rows, columns };
    }

    if (activeTab === 3) {
      const rows = (data.deleteFromGstr1 || []).map((item) => ({
        invoice_number: item.invoice_number || '',
        invoice_date: item.invoice_date || '',
        party_gstin: item.party_gstin || item.receiver_gstin || '',
        party_name: item.receiver_name || '',
        invoice_type: item.invoice_type || '',
        taxable_value: item.taxable_value || 0,
        total_tax: parseFloat(item.igst || 0) + parseFloat(item.cgst || 0) + parseFloat(item.sgst || 0),
        status: item.action_label || 'Delete / Amend from GSTR-1',
      }));
      const optionSets = {
        invoice_number: getUniqueOptions(rows, 'invoice_number'),
        party_gstin: getUniqueOptions(rows, 'party_gstin'),
        party_name: getUniqueOptions(rows, 'party_name'),
      };
      const columns = [
        { id: 'invoice_number', label: 'Invoice No', type: 'string', filter: 'select', filterOptions: optionSets.invoice_number },
        { id: 'invoice_date', label: 'Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'party_gstin', label: 'Party GSTIN', type: 'string', filter: 'select', filterOptions: optionSets.party_gstin },
        { id: 'party_name', label: 'Party Name', type: 'string', filter: 'select', filterOptions: optionSets.party_name },
        { id: 'invoice_type', label: 'Type', type: 'string' },
        { id: 'taxable_value', label: 'Taxable Value', type: 'number', format: 'currency' },
        { id: 'total_tax', label: 'Total Tax', type: 'number', format: 'currency' },
        { id: 'status', label: 'Action', type: 'string', format: 'missing-info', filter: 'select', filterOptions: ['Delete / Amend from GSTR-1'] },
      ];
      return { title: 'Delete / Amend from GSTR-1', rows, columns };
    }

    if (activeTab === 4) {
      const rows = (data.classificationIssues || []).map((item) => ({
        invoice_number: item.gstr1?.invoice_number || '',
        invoice_date: item.gstr1?.invoice_date || '',
        gstr1_type: item.gstr1?.invoice_type || '',
        books_type: item.books?.invoice_type || '',
        party_gstin: item.gstr1?.party_gstin || item.gstr1?.receiver_gstin || item.books?.customer_gstin || '',
        party_name: item.gstr1?.receiver_name || item.books?.customer_name || '',
        gstr1_taxable: parseFloat(item.gstr1?.taxable_value || 0),
        books_taxable: parseFloat(item.books?.taxable_value || 0),
        differences: (item.differences || []).map((diff) => diff.field).join(', '),
        action: item.action_label || 'Amendment Required - Classification Issue',
      }));
      const columns = [
        { id: 'invoice_number', label: 'Invoice No', type: 'string', filter: 'select', filterOptions: getUniqueOptions(rows, 'invoice_number') },
        { id: 'invoice_date', label: 'Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'party_gstin', label: 'Party GSTIN', type: 'string', filter: 'select', filterOptions: getUniqueOptions(rows, 'party_gstin') },
        { id: 'party_name', label: 'Party Name', type: 'string', filter: 'select', filterOptions: getUniqueOptions(rows, 'party_name') },
        { id: 'gstr1_type', label: 'GSTR-1 Type', type: 'string' },
        { id: 'books_type', label: 'Books Type', type: 'string' },
        { id: 'gstr1_taxable', label: 'GSTR-1 Taxable', type: 'number', format: 'currency' },
        { id: 'books_taxable', label: 'Books Taxable', type: 'number', format: 'currency' },
        { id: 'differences', label: 'Mismatch Fields', type: 'string' },
        { id: 'action', label: 'Action', type: 'string', format: 'classification', filter: 'select', filterOptions: getUniqueOptions(rows, 'action') },
      ];
      return { title: 'Classification Issues', rows, columns };
    }

    if (activeTab === 5) {
      const rows = (data.reviewRequired || []).map((item) => ({
        invoice_number: item.invoice_number || '',
        source: item.source === 'gstr1' ? 'GSTR-1' : 'Books',
        record_count: item.record_count || item.records?.length || 0,
        issue: item.issue || '',
        action: item.action_label || 'Review Required',
      }));
      const columns = [
        { id: 'invoice_number', label: 'Invoice No', type: 'string', filter: 'select', filterOptions: getUniqueOptions(rows, 'invoice_number') },
        { id: 'source', label: 'Source', type: 'string', filter: 'select', filterOptions: getUniqueOptions(rows, 'source') },
        { id: 'record_count', label: 'Records', type: 'number' },
        { id: 'issue', label: 'Issue', type: 'string' },
        { id: 'action', label: 'Action', type: 'string', format: 'review', filter: 'select', filterOptions: getUniqueOptions(rows, 'action') },
      ];
      return { title: 'Review Required', rows, columns };
    }

    return null;
  }, [data, activeTab]);

  const [visibleColumnsMap, setVisibleColumnsMap] = useState({});

  useEffect(() => {
    if (!fullScreenConfig) return;
    setVisibleColumnsMap((prev) => {
      if (prev[activeTab]) return prev;
      return { ...prev, [activeTab]: fullScreenConfig.columns.map((col) => col.id) };
    });
  }, [fullScreenConfig, activeTab]);

  const visibleColumns = fullScreenConfig
    ? (visibleColumnsMap[activeTab] || fullScreenConfig.columns.map((col) => col.id))
    : [];

  const handleVisibleColumnsChange = (next) => {
    setVisibleColumnsMap((prev) => ({ ...prev, [activeTab]: next }));
  };

  const tableSx = useMemo(
    () => (fullScreenConfig ? buildColumnVisibilityStyles(fullScreenConfig.columns, visibleColumns) : {}),
    [fullScreenConfig, visibleColumns]
  );

  const visibleColumnDefs = useMemo(
    () => (fullScreenConfig ? getVisibleColumns(fullScreenConfig.columns, visibleColumns) : []),
    [fullScreenConfig, visibleColumns]
  );

  const filteredAndSortedRows = useMemo(() => {
    if (!fullScreenConfig) return [];
    const { rows, columns } = fullScreenConfig;
    const filtered = rows.filter((row) =>
      columns.every((col) => {
        const filterValue = fullScreenFilters[col.id];
        if (col.filter === 'dateRange') {
          const range = filterValue || {};
          if (!range.from && !range.to) return true;
          const rowDate = toDateOnly(row[col.id]);
          if (!rowDate) return false;
          const fromDate = parseFilterDate(range.from);
          const toDate = parseFilterDate(range.to);
          if (fromDate && rowDate < fromDate) return false;
          if (toDate && rowDate > toDate) return false;
          return true;
        }
        if (col.filter === 'select') {
          if (!filterValue) return true;
          const raw = col.filterValue ? col.filterValue(row) : row[col.id];
          return String(raw ?? '') === String(filterValue);
        }
        if (!filterValue) return true;
        const raw = col.filterValue ? col.filterValue(row) : row[col.id];
        return String(raw ?? '').toLowerCase().includes(String(filterValue).toLowerCase());
      })
    );

    if (!fullScreenSort.key) return filtered;
    const column = columns.find((col) => col.id === fullScreenSort.key);
    if (!column) return filtered;
    const direction = fullScreenSort.direction === 'desc' ? -1 : 1;

    return [...filtered].sort((a, b) => {
      const av = a[column.id];
      const bv = b[column.id];
      if (column.type === 'number') {
        const an = Number(av) || 0;
        const bn = Number(bv) || 0;
        return (an - bn) * direction;
      }
      if (column.type === 'date') {
        const at = new Date(av).getTime() || 0;
        const bt = new Date(bv).getTime() || 0;
        return (at - bt) * direction;
      }
      return String(av ?? '').localeCompare(String(bv ?? ''), undefined, { sensitivity: 'base' }) * direction;
    });
  }, [fullScreenConfig, fullScreenFilters, fullScreenSort]);

  const handleExportCsv = (rows, suffix = '') => {
    if (!fullScreenConfig) {
      toast.error('No data to export');
      return;
    }
    if (!rows.length) {
      toast.error('No data to export');
      return;
    }
    const exportColumns = visibleColumnDefs.filter((col) => col.export !== false);
    const label = fullScreenConfig.title || 'report';
    const safeLabel = label.toLowerCase().replace(/\s+/g, '_');
    downloadCsv(`sales_vs_gstr1_${safeLabel}${suffix}.csv`, rows, exportColumns);
  };

  const stickyHeaderCellSx = {
    position: 'sticky',
    top: 0,
    zIndex: 3,
    backgroundColor: 'background.paper',
  };

  const renderFilterField = (col) => {
    if (col.filter === 'select') {
      const options = col.filterOptions || [];
      return (
        <Select
          size="small"
          displayEmpty
          value={fullScreenFilters[col.id] || ''}
          onChange={(e) => {
            setFullScreenFilters((prev) => ({ ...prev, [col.id]: e.target.value }));
          }}
          renderValue={(selected) => selected || 'All'}
          MenuProps={{ PaperProps: { style: { maxHeight: 320 } } }}
          fullWidth
        >
          <MenuItem value="">All</MenuItem>
          {options.map((option) => (
            <MenuItem key={option} value={option}>
              {option}
            </MenuItem>
          ))}
        </Select>
      );
    }

    if (col.filter === 'dateRange') {
      const current = fullScreenFilters[col.id] || { from: '', to: '' };
      return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          <TextField
            size="small"
            variant="outlined"
            placeholder="From (DD-MMM-YYYY)"
            value={current.from || ''}
            onChange={(e) => {
              const value = e.target.value;
              setFullScreenFilters((prev) => ({
                ...prev,
                [col.id]: { ...(prev[col.id] || { from: '', to: '' }), from: value },
              }));
            }}
            fullWidth
          />
          <TextField
            size="small"
            variant="outlined"
            placeholder="To (DD-MMM-YYYY)"
            value={current.to || ''}
            onChange={(e) => {
              const value = e.target.value;
              setFullScreenFilters((prev) => ({
                ...prev,
                [col.id]: { ...(prev[col.id] || { from: '', to: '' }), to: value },
              }));
            }}
            fullWidth
          />
        </Box>
      );
    }

    return (
      <TextField
        size="small"
        variant="outlined"
        value={fullScreenFilters[col.id] || ''}
        onChange={(e) => {
          const value = e.target.value;
          setFullScreenFilters((prev) => ({ ...prev, [col.id]: value }));
        }}
        placeholder="Filter"
        fullWidth
      />
    );
  };

  const isFilterActive = (col) => {
    const value = fullScreenFilters[col.id];
    if (col.filter === 'dateRange') {
      return Boolean(value?.from || value?.to);
    }
    return Boolean(value);
  };

  const activeFilterColumn = fullScreenConfig?.columns.find((col) => col.id === activeFilterCol);

  if (!selectedClient) {
    return (
      <Box sx={{ p: 2 }} className="fade-in">
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <SalesIcon sx={{ color: '#3b82f6', fontSize: 28 }} />
            <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">Sales vs GSTR-1</Typography>
          </Box>
          <ClientSelector />
        </Box>
        <Alert severity="info" sx={{ borderRadius: 3, background: 'linear-gradient(135deg, #3b82f610 0%, #6366f110 100%)', border: '1px solid #6366f130' }}>Please select a client to get started.</Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2 }} className="fade-in">
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <SalesIcon sx={{ color: '#3b82f6', fontSize: 28 }} />
          <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">
            Sales vs GSTR-1
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <ClientSelector />
          {lastReconTime && (
            <Chip
              icon={<ScheduleIcon sx={{ fontSize: 14 }} />}
              label={`Last: ${formatShortDate(lastReconTime)} ${lastReconTime.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`}
              size="small"
              sx={{ height: 26, fontSize: '0.7rem', fontWeight: 600, bgcolor: '#10b98115', color: '#10b981' }}
            />
          )}
          <Button
            variant="contained"
            size="small"
            startIcon={loading ? <CircularProgress size={16} color="inherit" /> : (data ? <RefreshIcon /> : <ReconcileIcon />)}
            onClick={runReconciliation}
            disabled={loading || (!selectedReturnPeriod && !hasRange)}
            sx={{ background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', borderRadius: 2, textTransform: 'none' }}
          >
            {data ? 'Run Again' : 'Run Reconciliation'}
          </Button>
        </Box>
      </Box>

      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }} fontSize="0.8rem">
        Compare GSTR-1 (Filed Returns) with Books Sales to identify mismatches and missing invoices
      </Typography>

      {/* Filters */}
      <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }} className="card-hover">
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
          <FinancialYearSelector
            clientId={selectedClient.id}
            selectedFinancialYear={selectedFinancialYear}
            onFinancialYearChange={selectFinancialYear}
            selectedReturnPeriod={selectedReturnPeriod}
            onReturnPeriodChange={selectReturnPeriod}
            showFilingFrequency={true}
          />
        </Box>
      </Paper>

      {/* Results */}
      {data && (
        <>
          {/* Summary Cards */}
          <Grid container spacing={2} sx={{ mb: 3 }}>
            <Grid item xs={12} sm={6} md={3}>
              <Card>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="text.secondary" variant="body2">GSTR-1 Invoices</Typography>
                  <Typography variant="h4" fontWeight="bold">{data.summary.totalGstr1}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <Card>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="text.secondary" variant="body2">Books Invoices</Typography>
                  <Typography variant="h4" fontWeight="bold">{data.summary.totalBooks}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <Card sx={{ bgcolor: 'success.light' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="success.dark" variant="body2">Matched</Typography>
                  <Typography variant="h4" fontWeight="bold" color="success.dark">{data.summary.matched}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <Card sx={{ bgcolor: 'warning.light' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="warning.dark" variant="body2">Need Amendment</Typography>
                  <Typography variant="h4" fontWeight="bold" color="warning.dark">{data.summary.needAmendment || 0}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <Card sx={{ bgcolor: 'error.light' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="error.dark" variant="body2">Invoice to be Added</Typography>
                  <Typography variant="h4" fontWeight="bold" color="error.dark">{data.summary.invoiceToAdd || 0}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <Card sx={{ bgcolor: 'info.light' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="info.dark" variant="body2">Delete / Amend</Typography>
                  <Typography variant="h4" fontWeight="bold" color="info.dark">{data.summary.deleteFromGstr1 || 0}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <Card sx={{ bgcolor: 'warning.light' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="warning.dark" variant="body2">Classification Issues</Typography>
                  <Typography variant="h4" fontWeight="bold" color="warning.dark">{data.summary.classificationIssues || 0}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <Card>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="text.secondary" variant="body2">Review / Duplicates</Typography>
                  <Typography variant="h4" fontWeight="bold">{data.summary.reviewRequired || 0}</Typography>
                </CardContent>
              </Card>
            </Grid>
          </Grid>

          {/* Value Summary */}
          <Paper sx={{ p: 2, mb: 3 }}>
            <Grid container spacing={3}>
              <Grid item xs={12} md={4}>
                <Typography variant="subtitle2" color="text.secondary">GSTR-1 Taxable Value</Typography>
                <Typography variant="h6" fontWeight="bold">{formatCurrency(data.summary.gstr1TaxableValue)}</Typography>
              </Grid>
              <Grid item xs={12} md={4}>
                <Typography variant="subtitle2" color="text.secondary">Books Taxable Value</Typography>
                <Typography variant="h6" fontWeight="bold">{formatCurrency(data.summary.booksTaxableValue)}</Typography>
              </Grid>
              <Grid item xs={12} md={4}>
                <Typography variant="subtitle2" color="text.secondary">Difference</Typography>
                <Typography 
                  variant="h6" 
                  fontWeight="bold"
                  color={data.summary.taxableValueDifference === 0 ? 'success.main' : 'error.main'}
                >
                  {formatCurrency(data.summary.taxableValueDifference)}
                </Typography>
              </Grid>
            </Grid>
          </Paper>

          {/* Data Tabs */}
          <Paper sx={{ width: '100%' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: 1, borderColor: 'divider' }}>
              <Tabs
                value={activeTab}
                onChange={(e, v) => setActiveTab(v)}
                variant="scrollable"
                scrollButtons="auto"
                sx={{ flex: 1 }}
              >
                <Tab label={`Matched (${data.matched.length})`} icon={<MatchIcon color="success" />} iconPosition="start" />
                <Tab label={`Need Amendment (${data.needAmendment.length})`} icon={<MismatchIcon color="warning" />} iconPosition="start" />
                <Tab label={`Invoice to be Added (${data.invoiceToAdd.length})`} icon={<MissingIcon color="error" />} iconPosition="start" />
                <Tab label={`Delete / Amend (${data.deleteFromGstr1.length})`} icon={<MissingIcon color="info" />} iconPosition="start" />
                <Tab label={`Classification (${data.classificationIssues.length})`} icon={<MismatchIcon color="warning" />} iconPosition="start" />
                <Tab label={`Review (${data.reviewRequired.length})`} icon={<MissingIcon color="warning" />} iconPosition="start" />
              </Tabs>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <Tooltip title="Export CSV">
                  <span>
                    <IconButton
                      size="small"
                      onClick={() => handleExportCsv(fullScreenConfig?.rows || [])}
                      disabled={!fullScreenConfig || (fullScreenConfig.rows || []).length === 0}
                      aria-label="Export CSV"
                    >
                      <DownloadIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                <ColumnVisibilityMenu
                  columns={fullScreenConfig?.columns || []}
                  visibleColumns={visibleColumns}
                  onChange={handleVisibleColumnsChange}
                />
                <Tooltip title="Transaction Tagging">
                  <span>
                    <IconButton
                      size="small"
                      onClick={() => setTaggingModalOpen(true)}
                      disabled={!data || !selectedFinancialYear}
                      aria-label="Open transaction tagging"
                      sx={{ 
                        color: '#6366f1',
                        '&:hover': { bgcolor: '#6366f115' },
                      }}
                    >
                      <TagIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                <Tooltip title="Full Screen">
                  <span>
                    <IconButton
                      size="small"
                      onClick={openFullScreen}
                      disabled={!data}
                      aria-label="Open full screen table"
                      sx={{ mr: 1 }}
                    >
                      <OpenInFullIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
              </Box>
            </Box>

            <Box sx={{ p: 2 }}>
              {/* Matched Tab */}
              {activeTab === 0 && (
                <>
                <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                  <Table stickyHeader size="small" sx={{ ...compactTableSx, ...tableSx }}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>Return Period</TableCell>
                        <TableCell>Party GSTIN</TableCell>
                        <TableCell>Party Name</TableCell>
                        <TableCell align="right">Taxable Value</TableCell>
                        <TableCell align="right">IGST</TableCell>
                        <TableCell align="right">CGST</TableCell>
                        <TableCell align="right">SGST</TableCell>
                        <TableCell align="center">Status</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.matched.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={10} align="center" sx={{ py: 4 }}>
                            <Typography color="text.secondary">No matched invoices found</Typography>
                          </TableCell>
                        </TableRow>
                      ) : (
                        data.matched
                          .slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage)
                          .map((item, idx) => (
                          <TableRow key={idx} hover>
                            <TableCell>
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                                <span>{item.gstr1.invoice_number}</span>
                                {renderAmendmentButton(item.gstr1)}
                              </Box>
                            </TableCell>
                            <TableCell>{formatShortDate(item.gstr1.invoice_date)}</TableCell>
                            <TableCell>
                              {item.gstr1.return_period ? <Chip label={formatReturnPeriodMMMYY(item.gstr1.return_period)} size="small" variant="outlined" sx={{ fontSize: '0.65rem' }} /> : '-'}
                            </TableCell>
                            <TableCell>{item.gstr1.party_gstin || item.gstr1.receiver_gstin || '-'}</TableCell>
                            <TableCell>{item.gstr1.receiver_name || item.books?.customer_name || '-'}</TableCell>
                            <TableCell align="right">{formatCurrency(item.gstr1.taxable_value)}</TableCell>
                            <TableCell align="right">{formatCurrency(item.gstr1.igst)}</TableCell>
                            <TableCell align="right">{formatCurrency(item.gstr1.cgst)}</TableCell>
                            <TableCell align="right">{formatCurrency(item.gstr1.sgst)}</TableCell>
                            <TableCell align="center">
                              {item.dateMismatch ? (
                                <Tooltip
                                  arrow
                                  placement="top"
                                  title={
                                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                                      <Typography variant="caption" fontWeight={600}>Date mismatch</Typography>
                                      <Typography variant="caption">
                                        Date as per GSTR-1: {formatShortDate(item.dateMismatch.gstrDate)}
                                      </Typography>
                                      <Typography variant="caption">
                                        Date as per Sale: {formatShortDate(item.dateMismatch.booksDate)}
                                      </Typography>
                                      <Typography variant="caption">
                                        Variance: {item.dateMismatch.varianceDays == null ? '-' : `${Math.abs(item.dateMismatch.varianceDays)} day(s)`}
                                      </Typography>
                                    </Box>
                                  }
                                >
                                  <Box sx={{ display: 'inline-flex', alignItems: 'center' }}>
                                    <MismatchIcon color="warning" fontSize="small" />
                                  </Box>
                                </Tooltip>
                              ) : (
                                <Chip label="Matched" color="success" size="small" icon={<MatchIcon />} />
                              )}
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
                <TablePagination
                  component="div"
                  count={data.matched.length}
                  page={page}
                  onPageChange={(e, newPage) => setPage(newPage)}
                  rowsPerPage={rowsPerPage}
                  onRowsPerPageChange={(e) => {
                    setRowsPerPage(parseInt(e.target.value, 10));
                    setPage(0);
                  }}
                  rowsPerPageOptions={[50, 100, 250, 500]}
                  sx={{ borderTop: '1px solid #e0e0e0', bgcolor: 'grey.50' }}
                />
                </>
              )}

              {/* Need Amendment Tab */}
              {activeTab === 1 && (
                <Box>
                  {data.needAmendment.length === 0 ? (
                    <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
                      No amendment required for tagged invoices
                    </Typography>
                  ) : (
                    data.needAmendment.map((item, idx) => (
                      <Accordion key={idx} sx={{ mb: 1 }}>
                        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, width: '100%' }}>
                            <MismatchIcon color="warning" />
                            <Typography fontWeight="bold">{item.gstr1.invoice_number}</Typography>
                            {renderAmendmentButton(item.gstr1)}
                            <Typography color="text.secondary" variant="body2">
                              {formatShortDate(item.gstr1.invoice_date)}
                            </Typography>
                            {renderActionChip(item, 'Need Amendment')}
                            <Chip 
                              label={`${item.differences.length} difference(s)`} 
                              color="warning" 
                              size="small" 
                              sx={{ ml: 'auto', mr: 2 }}
                            />
                          </Box>
                        </AccordionSummary>
                        <AccordionDetails>
                          <TableContainer>
                            <Table size="small">
                              <TableHead>
                                <TableRow>
                                  <TableCell>Field</TableCell>
                                  <TableCell align="right">GSTR-1 Value</TableCell>
                                  <TableCell align="right">Books Value</TableCell>
                                  <TableCell align="right">Difference</TableCell>
                                </TableRow>
                              </TableHead>
                              <TableBody>
                                {item.differences.map((diff, dIdx) => (
                                  <TableRow key={dIdx}>
                                    <TableCell>{diff.field}</TableCell>
                                    <TableCell align="right">
                                      {typeof diff.gstr1 === 'number' ? formatCurrency(diff.gstr1) : diff.gstr1}
                                    </TableCell>
                                    <TableCell align="right">
                                      {typeof diff.books === 'number' ? formatCurrency(diff.books) : diff.books}
                                    </TableCell>
                                    <TableCell align="right" sx={{ color: 'error.main', fontWeight: 'bold' }}>
                                      {typeof diff.difference === 'number' ? formatCurrency(diff.difference) : diff.difference}
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </TableContainer>
                        </AccordionDetails>
                      </Accordion>
                    ))
                  )}
                </Box>
              )}

              {/* Invoice to be Added Tab */}
              {activeTab === 2 && (
                <>
                <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                  <Table stickyHeader size="small" sx={{ ...compactTableSx, ...tableSx }}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>Customer GSTIN</TableCell>
                        <TableCell>Customer Name</TableCell>
                        <TableCell align="right">Taxable Value</TableCell>
                        <TableCell align="right">Total Tax</TableCell>
                        <TableCell>Issue</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.invoiceToAdd.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={7} align="center" sx={{ py: 4 }}>
                            <Typography color="text.secondary">No Books invoices need to be added to GSTR-1</Typography>
                          </TableCell>
                        </TableRow>
                      ) : (
                        data.invoiceToAdd
                          .slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage)
                          .map((item, idx) => (
                          <TableRow key={idx} hover sx={{ bgcolor: 'error.light' }}>
                            <TableCell>
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                                <span>{item.invoice_number}</span>
                                {renderAmendmentButton(item)}
                              </Box>
                            </TableCell>
                            <TableCell>{formatShortDate(item.invoice_date)}</TableCell>
                            <TableCell>{item.customer_gstin || '-'}</TableCell>
                            <TableCell>{item.customer_name || '-'}</TableCell>
                            <TableCell align="right">{formatCurrency(item.taxable_value)}</TableCell>
                            <TableCell align="right">
                              {formatCurrency(parseFloat(item.igst || 0) + parseFloat(item.cgst || 0) + parseFloat(item.sgst || 0))}
                            </TableCell>
                            <TableCell>
                              {renderActionChip(item, 'Invoice to be Added')}
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
                <TablePagination
                  component="div"
                  count={data.invoiceToAdd.length}
                  page={page}
                  onPageChange={(e, newPage) => setPage(newPage)}
                  rowsPerPage={rowsPerPage}
                  onRowsPerPageChange={(e) => {
                    setRowsPerPage(parseInt(e.target.value, 10));
                    setPage(0);
                  }}
                  rowsPerPageOptions={[50, 100, 250, 500]}
                  sx={{ borderTop: '1px solid #e0e0e0', bgcolor: 'grey.50' }}
                />
                </>
              )}

              {/* Delete / Amend from GSTR-1 Tab */}
              {activeTab === 3 && (
                <>
                <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                  <Table stickyHeader size="small" sx={{ ...compactTableSx, ...tableSx }}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>Return Period</TableCell>
                        <TableCell>Party GSTIN</TableCell>
                        <TableCell>Party Name</TableCell>
                        <TableCell>Type</TableCell>
                        <TableCell align="right">Taxable Value</TableCell>
                        <TableCell align="right">Total Tax</TableCell>
                        <TableCell>Issue</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.deleteFromGstr1.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={9} align="center" sx={{ py: 4 }}>
                            <Typography color="text.secondary">No GSTR-1-only invoices need deletion or amendment</Typography>
                          </TableCell>
                        </TableRow>
                      ) : (
                        data.deleteFromGstr1
                          .slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage)
                          .map((item, idx) => (
                          <TableRow key={idx} hover sx={{ bgcolor: 'info.light' }}>
                            <TableCell>
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                                <span>{item.invoice_number}</span>
                                {renderAmendmentButton(item)}
                              </Box>
                            </TableCell>
                            <TableCell>{formatShortDate(item.invoice_date)}</TableCell>
                            <TableCell>
                              {item.return_period ? <Chip label={formatReturnPeriodMMMYY(item.return_period)} size="small" variant="outlined" sx={{ fontSize: '0.65rem' }} /> : '-'}
                            </TableCell>
                            <TableCell>{item.party_gstin || item.receiver_gstin || '-'}</TableCell>
                            <TableCell>{item.receiver_name || '-'}</TableCell>
                            <TableCell>{item.invoice_type}</TableCell>
                            <TableCell align="right">{formatCurrency(item.taxable_value)}</TableCell>
                            <TableCell align="right">
                              {formatCurrency(parseFloat(item.igst || 0) + parseFloat(item.cgst || 0) + parseFloat(item.sgst || 0))}
                            </TableCell>
                            <TableCell>
                              {renderActionChip(item, 'Delete / Amend from GSTR-1')}
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
                <TablePagination
                  component="div"
                  count={data.deleteFromGstr1.length}
                  page={page}
                  onPageChange={(e, newPage) => setPage(newPage)}
                  rowsPerPage={rowsPerPage}
                  onRowsPerPageChange={(e) => {
                    setRowsPerPage(parseInt(e.target.value, 10));
                    setPage(0);
                  }}
                  rowsPerPageOptions={[50, 100, 250, 500]}
                  sx={{ borderTop: '1px solid #e0e0e0', bgcolor: 'grey.50' }}
                />
                </>
              )}

              {/* Classification Issues Tab */}
              {activeTab === 4 && (
                <Box>
                  {data.classificationIssues.length === 0 ? (
                    <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
                      No B2B/B2C or document classification issues found
                    </Typography>
                  ) : (
                    data.classificationIssues.map((item, idx) => (
                      <Accordion key={idx} sx={{ mb: 1 }}>
                        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, width: '100%' }}>
                            <MismatchIcon color="warning" />
                            <Typography fontWeight="bold">{item.gstr1?.invoice_number || item.books?.invoice_number}</Typography>
                            {renderAmendmentButton(item.gstr1)}
                            <Typography color="text.secondary" variant="body2">
                              GSTR-1: {item.gstr1?.invoice_type || '-'} | Books: {item.books?.invoice_type || '-'}
                            </Typography>
                            {renderActionChip(item, 'Classification Issue')}
                          </Box>
                        </AccordionSummary>
                        <AccordionDetails>
                          <TableContainer>
                            <Table size="small">
                              <TableHead>
                                <TableRow>
                                  <TableCell>Field</TableCell>
                                  <TableCell align="right">GSTR-1 Value</TableCell>
                                  <TableCell align="right">Books Value</TableCell>
                                  <TableCell align="right">Difference</TableCell>
                                </TableRow>
                              </TableHead>
                              <TableBody>
                                {(item.differences || []).map((diff, dIdx) => (
                                  <TableRow key={dIdx}>
                                    <TableCell>{diff.field}</TableCell>
                                    <TableCell align="right">{typeof diff.gstr1 === 'number' ? formatCurrency(diff.gstr1) : diff.gstr1}</TableCell>
                                    <TableCell align="right">{typeof diff.books === 'number' ? formatCurrency(diff.books) : diff.books}</TableCell>
                                    <TableCell align="right" sx={{ color: 'warning.main', fontWeight: 'bold' }}>
                                      {typeof diff.difference === 'number' ? formatCurrency(diff.difference) : diff.difference}
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </TableContainer>
                        </AccordionDetails>
                      </Accordion>
                    ))
                  )}
                </Box>
              )}

              {/* Review Tab */}
              {activeTab === 5 && (
                <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                  <Table stickyHeader size="small" sx={{ ...compactTableSx, ...tableSx }}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Source</TableCell>
                        <TableCell align="right">Records</TableCell>
                        <TableCell>Issue</TableCell>
                        <TableCell>Action</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.reviewRequired.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={5} align="center" sx={{ py: 4 }}>
                            <Typography color="text.secondary">No duplicate or review items found</Typography>
                          </TableCell>
                        </TableRow>
                      ) : (
                        data.reviewRequired.map((item, idx) => (
                          <TableRow key={idx} hover>
                            <TableCell sx={{ fontFamily: 'monospace' }}>{item.invoice_number || '-'}</TableCell>
                            <TableCell>{item.source === 'gstr1' ? 'GSTR-1' : 'Books'}</TableCell>
                            <TableCell align="right">{item.record_count || item.records?.length || 0}</TableCell>
                            <TableCell>{item.issue || '-'}</TableCell>
                            <TableCell>{renderActionChip(item, 'Review Required')}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </Box>
          </Paper>
        </>
      )}

      {!data && !loading && (
        <Paper sx={{ p: 6, textAlign: 'center' }}>
          <ReconcileIcon sx={{ fontSize: 80, color: 'text.secondary', mb: 2 }} />
          <Typography variant="h6" color="text.secondary">
            Select a return period or range and click "Run Reconciliation" to compare GSTR-1 with Books Sales
          </Typography>
        </Paper>
      )}

      <Dialog fullScreen open={fullScreenOpen} onClose={closeFullScreen}>
        <AppBar sx={{ position: 'relative' }}>
          <Toolbar>
            <IconButton edge="start" color="inherit" onClick={closeFullScreen} aria-label="close">
              <CloseIcon />
            </IconButton>
            <Typography sx={{ ml: 2, flex: 1 }} variant="h6" component="div">
              {fullScreenConfig?.title || 'Reconciliation'}
            </Typography>
          </Toolbar>
        </AppBar>
        <Box sx={{ p: 2 }}>
          {!fullScreenConfig ? (
            <Alert severity="info">No data available.</Alert>
          ) : (
            <>
            <TableContainer component={Paper} sx={{ maxHeight: 'calc(100vh - 160px)' }}>
              <Table
                stickyHeader
                size="small"
                sx={{
                  '& th, & td': {
                    whiteSpace: 'nowrap',
                    py: 0.5,
                    px: 1,
                    fontSize: '0.75rem',
                  },
                  ...tableSx,
                }}
              >
                <TableHead>
                  <TableRow>
                    {fullScreenConfig.columns.map((col) => (
                      <TableCell key={col.id} sx={stickyHeaderCellSx}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                          <TableSortLabel
                            active={fullScreenSort.key === col.id}
                            direction={fullScreenSort.key === col.id ? fullScreenSort.direction : 'asc'}
                            onClick={() => {
                              setFullScreenSort((prev) => {
                                const isSame = prev.key === col.id;
                                const nextDir = isSame && prev.direction === 'asc' ? 'desc' : 'asc';
                                return { key: col.id, direction: nextDir };
                              });
                            }}
                          >
                            {col.label}
                          </TableSortLabel>
                          <IconButton
                            size="small"
                            onClick={(event) => handleOpenFilter(event, col.id)}
                            color={isFilterActive(col) ? 'primary' : 'default'}
                            aria-label={`Filter ${col.label}`}
                          >
                            <FilterAltIcon fontSize="inherit" />
                          </IconButton>
                        </Box>
                      </TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {filteredAndSortedRows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={fullScreenConfig.columns.length} align="center" sx={{ py: 4 }}>
                        <Typography color="text.secondary">No rows match the current filters</Typography>
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredAndSortedRows.map((row, idx) => (
                      <TableRow key={idx} hover>
                        {fullScreenConfig.columns.map((col) => {
                          let content = row[col.id];
                          if (col.format === 'currency') content = formatCurrency(row[col.id]);
                          if (col.format === 'date') content = formatShortDate(row[col.id]);
                          if (col.format === 'status') {
                            content = row.dateMismatch ? (
                              <Tooltip
                                arrow
                                placement="top"
                                title={
                                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                                    <Typography variant="caption" fontWeight={600}>Date mismatch</Typography>
                                    <Typography variant="caption">
                                      Date as per GSTR-1: {formatShortDate(row.dateMismatch?.gstrDate)}
                                    </Typography>
                                    <Typography variant="caption">
                                      Date as per Sale: {formatShortDate(row.dateMismatch?.booksDate)}
                                    </Typography>
                                    <Typography variant="caption">
                                      Variance: {row.dateMismatch?.varianceDays == null ? '-' : `${Math.abs(row.dateMismatch.varianceDays)} day(s)`}
                                    </Typography>
                                  </Box>
                                }
                              >
                                <Box sx={{ display: 'inline-flex', alignItems: 'center' }}>
                                  <MismatchIcon color="warning" fontSize="small" />
                                </Box>
                              </Tooltip>
                            ) : (
                              <Chip label="Matched" color="success" size="small" icon={<MatchIcon />} />
                            );
                          }
                          if (col.format === 'mismatch') {
                            content = <Chip label={row.action || 'Need Amendment'} color="warning" size="small" icon={<MismatchIcon />} />;
                          }
                          if (col.format === 'missing') {
                            content = <Chip label={row.status || 'Invoice to be Added'} color="error" size="small" />;
                          }
                          if (col.format === 'missing-info') {
                            content = <Chip label={row.status || 'Delete / Amend from GSTR-1'} color="info" size="small" />;
                          }
                          if (col.format === 'classification') {
                            content = <Chip label={row.action || 'Classification Issue'} color="warning" size="small" />;
                          }
                          if (col.format === 'review') {
                            content = <Chip label={row.action || 'Review Required'} color="warning" size="small" />;
                          }
                          return (
                            <TableCell key={`${idx}-${col.id}`}>
                              {content ?? '-'}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableContainer>
            <Popover
              open={Boolean(filterAnchorEl)}
              anchorEl={filterAnchorEl}
              onClose={handleCloseFilter}
              anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
              transformOrigin={{ vertical: 'top', horizontal: 'left' }}
            >
              <Box sx={{ p: 1.5, width: 260 }}>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>
                  {activeFilterColumn?.label || 'Filter'}
                </Typography>
                {activeFilterColumn ? renderFilterField(activeFilterColumn) : null}
                <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 1 }}>
                  <Button
                    size="small"
                    onClick={() => {
                      if (activeFilterColumn) clearFilter(activeFilterColumn.id);
                    }}
                  >
                    Clear
                  </Button>
                </Box>
              </Box>
            </Popover>
            </>
          )}
        </Box>
      </Dialog>

      <Dialog
        open={Boolean(amendmentDialogRecord)}
        onClose={() => setAmendmentDialogRecord(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <HistoryIcon color="warning" />
          <Typography fontWeight={700}>GSTR-1 Amendment History</Typography>
        </DialogTitle>
        <DialogContent>
          {amendmentDialogRecord && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mt: 1 }}>
              <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 1 }}>
                <Typography variant="caption" color="text.secondary">Effective transaction used for reconciliation</Typography>
                <Typography variant="body2" fontWeight={700} sx={{ fontFamily: 'monospace' }}>
                  {amendmentDialogRecord.invoice_number || '-'}
                </Typography>
                <Typography variant="body2">
                  {formatShortDate(amendmentDialogRecord.invoice_date)} | {formatCurrency(amendmentDialogRecord.taxable_value)}
                </Typography>
              </Paper>
              {renderAmendmentSummary(amendmentDialogRecord.original_transaction, 'First transaction')}
              {(amendmentDialogRecord.amendment_history || [])
                .filter((record) => record.version_type === 'amendment')
                .map((record, index) => renderAmendmentSummary(record, `Amendment ${index + 1}`, `amendment-${record.id || index}`))}
              {!amendmentDialogRecord.original_transaction && (
                <Typography variant="caption" color="text.secondary">
                  Original transaction is not available in the selected data. Showing amendment record from the imported GSTR-1.
                </Typography>
              )}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAmendmentDialogRecord(null)}>Close</Button>
        </DialogActions>
      </Dialog>

      {/* Tagging Modal */}
        <TaggingModal
          open={taggingModalOpen}
          onClose={() => setTaggingModalOpen(false)}
          clientId={selectedClient?.id}
          financialYearId={selectedFinancialYear?.id}
          type="sales"
          returnPeriod={selectedReturnPeriod}
          returnPeriodRange={selectedReturnPeriodRange}
          onTaggingComplete={() => autoRunReconciliation()}
        />
    </Box>
  );
};

export default SalesReconciliation;
