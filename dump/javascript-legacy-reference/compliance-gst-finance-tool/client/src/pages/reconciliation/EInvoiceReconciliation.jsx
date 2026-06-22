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
  TableChart as WorkbookIcon,
} from '@mui/icons-material';
import * as XLSX from 'xlsx';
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

const STORAGE_KEY = 'lastRecon_einvoice';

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

const EInvoiceReconciliation = () => {
  const {
    selectedClient,
    selectedGstin,
    selectedFinancialYear,
    selectFinancialYear,
    selectedReturnPeriod,
    selectReturnPeriod,
    selectedReturnPeriodRange,
  } = useWorkspace();
  const rangeParams = getReturnPeriodRangeParams(selectedReturnPeriodRange);
  const hasRange = !!rangeParams;
  const periodKey = hasRange ? getReturnPeriodRangeKey(selectedReturnPeriodRange) : selectedReturnPeriod;
  const einvoiceApplicable = selectedGstin?.e_invoice_applicable !== false;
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

  const getActionChipProps = (item) => {
    if (item?.action_bucket === 'can_create_einvoice') {
      const suffix = item.days_remaining == null ? '' : ` (${item.days_remaining}d left)`;
      return { label: `${item.action_label || 'You can create E-Invoice'}${suffix}`, color: 'warning' };
    }
    if (item?.action_bucket === 'einvoice_expiring_soon') {
      const suffix = item.days_remaining == null ? '' : ` (${item.days_remaining}d left)`;
      return { label: `${item.action_label || 'Expiring soon'}${suffix}`, color: 'error' };
    }
    if (item?.action_bucket === 'einvoice_creation_expired') {
      return { label: item.action_label || 'Invoice creation not possible', color: 'error' };
    }
    if (item?.action_bucket === 'einvoice_gstin_missing') {
      return { label: item.action_label || 'GSTIN missing', color: 'error' };
    }
    if (item?.action_bucket === 'einvoice_invalid_b2b_data') {
      return { label: item.action_label || 'Invalid B2B data', color: 'warning' };
    }
    if (item?.action_bucket === 'einvoice_date_missing') {
      return { label: item.action_label || 'Invoice date missing', color: 'default' };
    }
    return { label: item?.action_label || 'Not in E-Invoice', color: 'error' };
  };

  const formatValidationErrors = (item) => {
    const errors = item?.validation_errors || [];
    if (!errors.length) return item?.exclusion_reason || '-';
    return errors.map((error) => error.message || error.code).join('; ');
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
        const gstrDate = dateDiff.einvoice || item.einvoice?.invoice_date || null;
        const booksDate = dateDiff.books || item.books?.invoice_date || null;
        const varianceDays = diffDays(toDateOnly(gstrDate), toDateOnly(booksDate));
        promoted.push({
          einvoice: item.einvoice,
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
      missingInEinvoice: raw.missingInEinvoice || [],
      missingInBooks: raw.missingInBooks || [],
      einvoiceActionQueue: raw.einvoiceActionQueue || [],
      excludedBooks: raw.excludedBooks || [],
      duplicateWarnings: raw.duplicateWarnings || [],
    };
    const { promoted, remaining } = splitDateOnlyMismatches(base.mismatched);
    const mergedMatched = [
      ...base.matched,
      ...promoted,
    ];
    const summary = { ...base.summary };
    if (typeof summary.matched === 'number' && typeof summary.mismatched === 'number') {
      summary.matched += promoted.length;
      summary.mismatched = Math.max(0, summary.mismatched - promoted.length);
    }
    return {
      summary,
      matched: mergedMatched,
      mismatched: remaining,
      missingInEinvoice: base.missingInEinvoice,
      missingInBooks: base.missingInBooks,
      einvoiceActionQueue: base.einvoiceActionQueue,
      excludedBooks: base.excludedBooks,
      duplicateWarnings: base.duplicateWarnings,
    };
  };

  // Auto-load last reconciliation when period changes
  useEffect(() => {
    if (!einvoiceApplicable) {
      setData(null);
      setLastReconTime(null);
      return;
    }
    if (selectedClient?.id && selectedFinancialYear?.id && (selectedReturnPeriod || hasRange)) {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (parsed.clientId === selectedClient.id &&
              parsed.fyId === selectedFinancialYear.id &&
              parsed.gstinId === (selectedGstin?.id || null) &&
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
  }, [selectedClient?.id, selectedGstin?.id, einvoiceApplicable, selectedFinancialYear?.id, selectedReturnPeriod, selectedReturnPeriodRange?.from, selectedReturnPeriodRange?.to]);

  const autoRunReconciliation = async () => {
    if (!einvoiceApplicable || !selectedClient?.id || !selectedFinancialYear?.id || (!selectedReturnPeriod && !hasRange)) return;
    try {
      setLoading(true);
      const params = { financialYearId: selectedFinancialYear.id };
      if (rangeParams) {
        Object.assign(params, rangeParams);
      } else {
        params.returnPeriod = selectedReturnPeriod;
      }
      if (selectedGstin?.id) {
        params.gstin_id = selectedGstin.id;
      }
      const response = await reconciliationAPI.getEinvoiceReconciliation(selectedClient.id, params);
      const raw = response.data?.data || response.data;
      const result = buildResult(raw);
      setData(result);
      const now = new Date();
      setLastReconTime(now);
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        clientId: selectedClient.id, fyId: selectedFinancialYear.id,
        gstinId: selectedGstin?.id || null,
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
    if (!einvoiceApplicable) {
      toast.error('E-Invoice is not applicable for the selected GSTIN');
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
      if (selectedGstin?.id) {
        params.gstin_id = selectedGstin.id;
      }
      const response = await reconciliationAPI.getEinvoiceReconciliation(selectedClient.id, params);
      const raw = response.data?.data || response.data;
      const result = buildResult(raw);
      setData(result);
      const now = new Date();
      setLastReconTime(now);
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        clientId: selectedClient.id, fyId: selectedFinancialYear.id,
        gstinId: selectedGstin?.id || null,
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

  const getEinvoiceStatusText = (record, fallback = '-') => {
    const rawStatus = String(record?.einvoice_status || '').trim();
    if (rawStatus) return rawStatus;
    const label = String(record?.irn_status_label || '').trim();
    if (label) return label;
    const bucket = String(record?.irn_status_bucket || '').trim();
    if (bucket === 'generated') return 'Generated';
    if (bucket === 'cancelled') return 'Cancelled';
    if (bucket === 'pending') return 'Pending';
    if (bucket === 'failed') return 'Failed';
    if (bucket === 'not_generated') return 'Not Generated';
    if (String(record?.irn || '').trim()) return 'Generated';
    return fallback;
  };

  const getEinvoiceStatusChipColor = (status) => {
    const text = String(status || '').toUpperCase();
    if (text.includes('CANCEL')) return 'error';
    if (text.includes('FAIL') || text.includes('ERROR') || text.includes('REJECT')) return 'error';
    if (text.includes('PENDING') || text.includes('PROCESS')) return 'warning';
    if (text.includes('NOT IN') || text.includes('NOT GENERATED')) return 'default';
    if (text.includes('ACTIVE') || text.includes('GENERATED') || text.includes('SUCCESS')) return 'success';
    return 'info';
  };

  const renderEinvoiceStatusChip = (status) => (
    <Chip
      label={status || '-'}
      color={getEinvoiceStatusChipColor(status)}
      size="small"
      variant={status === '-' ? 'outlined' : 'filled'}
    />
  );

  const formatMismatchValue = (value) => {
    if (value === null || value === undefined || value === '') return '-';
    return typeof value === 'number' ? formatCurrency(value) : String(value);
  };

  const buildMismatchComment = (differences = []) => {
    if (!Array.isArray(differences) || differences.length === 0) return '-';
    return differences.map((diff) => {
      const field = diff.field || 'Field';
      const einvoiceValue = formatMismatchValue(diff.einvoice);
      const booksValue = formatMismatchValue(diff.books);
      const delta = diff.difference === null || diff.difference === undefined || diff.difference === ''
        ? ''
        : `; Difference: ${formatMismatchValue(diff.difference)}`;
      return `${field}: E-Invoice ${einvoiceValue}, Books ${booksValue}${delta}`;
    }).join(' | ');
  };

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
        invoice_number: item.einvoice?.invoice_number || '',
        invoice_date: item.einvoice?.invoice_date || '',
        party_gstin: item.einvoice?.party_gstin || item.einvoice?.receiver_gstin || '',
        party_name: item.einvoice?.receiver_name || item.books?.customer_name || '',
        taxable_value: item.einvoice?.taxable_value || 0,
        igst: item.einvoice?.igst || 0,
        cgst: item.einvoice?.cgst || 0,
        sgst: item.einvoice?.sgst || 0,
        irn: item.einvoice?.irn || '',
        einvoice_status: getEinvoiceStatusText(item.einvoice),
        status: item.dateMismatch ? 'Date mismatch' : 'Matched',
        dateMismatch: item.dateMismatch || null,
      }));
      const optionSets = {
        invoice_number: getUniqueOptions(rows, 'invoice_number'),
        party_gstin: getUniqueOptions(rows, 'party_gstin'),
        party_name: getUniqueOptions(rows, 'party_name'),
        einvoice_status: getUniqueOptions(rows, 'einvoice_status'),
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
        { id: 'irn', label: 'IRN', type: 'string', format: 'irn' },
        { id: 'einvoice_status', label: 'E-Invoice Status', type: 'string', format: 'einvoice-status', filter: 'select', filterOptions: optionSets.einvoice_status },
        { id: 'status', label: 'Status', type: 'string', format: 'status', filter: 'select', filterOptions: ['Matched', 'Date mismatch'] },
      ];
      return { title: 'Matched', rows, columns };
    }

    if (activeTab === 1) {
      const rows = (data.mismatched || []).map((item) => ({
        invoice_number: item.einvoice?.invoice_number || '',
        invoice_date: item.einvoice?.invoice_date || '',
        party_gstin: item.einvoice?.party_gstin || item.einvoice?.receiver_gstin || '',
        party_name: item.einvoice?.receiver_name || item.books?.customer_name || '',
        // E-Invoice details
        einvoice_taxable: parseFloat(item.einvoice?.taxable_value || 0),
        einvoice_igst: parseFloat(item.einvoice?.igst || 0),
        einvoice_cgst: parseFloat(item.einvoice?.cgst || 0),
        einvoice_sgst: parseFloat(item.einvoice?.sgst || 0),
        irn: item.einvoice?.irn || '',
        einvoice_status: getEinvoiceStatusText(item.einvoice),
        // Books details
        books_taxable: parseFloat(item.books?.taxable_value || 0),
        books_igst: parseFloat(item.books?.igst || 0),
        books_cgst: parseFloat(item.books?.cgst || 0),
        books_sgst: parseFloat(item.books?.sgst || 0),
        // Differences
        diff_taxable: parseFloat(item.einvoice?.taxable_value || 0) - parseFloat(item.books?.taxable_value || 0),
        diff_igst: parseFloat(item.einvoice?.igst || 0) - parseFloat(item.books?.igst || 0),
        diff_cgst: parseFloat(item.einvoice?.cgst || 0) - parseFloat(item.books?.cgst || 0),
        diff_sgst: parseFloat(item.einvoice?.sgst || 0) - parseFloat(item.books?.sgst || 0),
        difference_count: item.differences?.length || 0,
        differences: (item.differences || []).map((diff) => diff.field).join(', '),
        mismatch_comment: buildMismatchComment(item.differences),
        status: 'Mismatch',
      }));
      const optionSets = {
        invoice_number: getUniqueOptions(rows, 'invoice_number'),
        party_gstin: getUniqueOptions(rows, 'party_gstin'),
        party_name: getUniqueOptions(rows, 'party_name'),
        einvoice_status: getUniqueOptions(rows, 'einvoice_status'),
      };
      const columns = [
        { id: 'invoice_number', label: 'Invoice No', type: 'string', filter: 'select', filterOptions: optionSets.invoice_number },
        { id: 'invoice_date', label: 'Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'party_gstin', label: 'Party GSTIN', type: 'string', filter: 'select', filterOptions: optionSets.party_gstin },
        { id: 'party_name', label: 'Party Name', type: 'string', filter: 'select', filterOptions: optionSets.party_name },
        { id: 'irn', label: 'IRN', type: 'string', format: 'irn' },
        { id: 'einvoice_status', label: 'E-Invoice Status', type: 'string', format: 'einvoice-status', filter: 'select', filterOptions: optionSets.einvoice_status },
        { id: 'einvoice_taxable', label: 'E-Inv Taxable', type: 'number', format: 'currency' },
        { id: 'books_taxable', label: 'Books Taxable', type: 'number', format: 'currency' },
        { id: 'diff_taxable', label: 'Diff Taxable', type: 'number', format: 'currency', color: 'error' },
        { id: 'einvoice_igst', label: 'E-Inv IGST', type: 'number', format: 'currency' },
        { id: 'books_igst', label: 'Books IGST', type: 'number', format: 'currency' },
        { id: 'diff_igst', label: 'Diff IGST', type: 'number', format: 'currency', color: 'error' },
        { id: 'differences', label: 'Mismatch Fields', type: 'string' },
        { id: 'mismatch_comment', label: 'Mismatch Comment', type: 'string' },
        { id: 'status', label: 'Status', type: 'string', format: 'mismatch', filter: 'select', filterOptions: ['Mismatch'] },
      ];
      return { title: 'Mismatched', rows, columns };
    }

    if (activeTab === 2) {
      const rows = (data.missingInEinvoice || []).map((item) => ({
        invoice_number: item.invoice_number || '',
        invoice_date: item.invoice_date || '',
        customer_gstin: item.customer_gstin || '',
        customer_name: item.customer_name || '',
        taxable_value: item.taxable_value || 0,
        total_tax: parseFloat(item.igst || 0) + parseFloat(item.cgst || 0) + parseFloat(item.sgst || 0) + parseFloat(item.cess || 0),
        einvoice_status: 'Not in E-Invoice',
        action_status: item.action_label || 'Not in E-Invoice',
        days_since_invoice: item.days_since_invoice ?? '',
        days_remaining: item.days_remaining ?? '',
        action_bucket: item.action_bucket || '',
        status: item.action_label || 'Missing in E-Invoice',
      }));
      const optionSets = {
        invoice_number: getUniqueOptions(rows, 'invoice_number'),
        customer_gstin: getUniqueOptions(rows, 'customer_gstin'),
        customer_name: getUniqueOptions(rows, 'customer_name'),
        einvoice_status: getUniqueOptions(rows, 'einvoice_status'),
        action_status: getUniqueOptions(rows, 'action_status'),
      };
      const columns = [
        { id: 'invoice_number', label: 'Invoice No', type: 'string', filter: 'select', filterOptions: optionSets.invoice_number },
        { id: 'invoice_date', label: 'Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'customer_gstin', label: 'Customer GSTIN', type: 'string', filter: 'select', filterOptions: optionSets.customer_gstin },
        { id: 'customer_name', label: 'Customer Name', type: 'string', filter: 'select', filterOptions: optionSets.customer_name },
        { id: 'taxable_value', label: 'Taxable Value', type: 'number', format: 'currency' },
        { id: 'total_tax', label: 'Total Tax', type: 'number', format: 'currency' },
        { id: 'einvoice_status', label: 'E-Invoice Status', type: 'string', format: 'einvoice-status', filter: 'select', filterOptions: optionSets.einvoice_status },
        { id: 'action_status', label: 'E-Invoice Action', type: 'string', format: 'einvoice-action', filter: 'select', filterOptions: optionSets.action_status },
        { id: 'days_remaining', label: 'Days Left', type: 'number' },
      ];
      return { title: 'Missing in E-Invoice', rows, columns };
    }

    if (activeTab === 3) {
      const rows = (data.missingInBooks || []).map((item) => ({
        invoice_number: item.invoice_number || '',
        invoice_date: item.invoice_date || '',
        party_gstin: item.party_gstin || item.receiver_gstin || '',
        party_name: item.receiver_name || '',
        invoice_type: item.invoice_type || '',
        taxable_value: item.taxable_value || 0,
        total_tax: parseFloat(item.igst || 0) + parseFloat(item.cgst || 0) + parseFloat(item.sgst || 0) + parseFloat(item.cess || 0),
        irn: item.irn || '',
        einvoice_status: getEinvoiceStatusText(item),
        status: 'Missing in Books',
      }));
      const optionSets = {
        invoice_number: getUniqueOptions(rows, 'invoice_number'),
        party_gstin: getUniqueOptions(rows, 'party_gstin'),
        party_name: getUniqueOptions(rows, 'party_name'),
        einvoice_status: getUniqueOptions(rows, 'einvoice_status'),
      };
      const columns = [
        { id: 'invoice_number', label: 'Invoice No', type: 'string', filter: 'select', filterOptions: optionSets.invoice_number },
        { id: 'invoice_date', label: 'Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'party_gstin', label: 'Party GSTIN', type: 'string', filter: 'select', filterOptions: optionSets.party_gstin },
        { id: 'party_name', label: 'Party Name', type: 'string', filter: 'select', filterOptions: optionSets.party_name },
        { id: 'invoice_type', label: 'Type', type: 'string' },
        { id: 'taxable_value', label: 'Taxable Value', type: 'number', format: 'currency' },
        { id: 'total_tax', label: 'Total Tax', type: 'number', format: 'currency' },
        { id: 'irn', label: 'IRN', type: 'string', format: 'irn' },
        { id: 'einvoice_status', label: 'E-Invoice Status', type: 'string', format: 'einvoice-status', filter: 'select', filterOptions: optionSets.einvoice_status },
        { id: 'status', label: 'Status', type: 'string', format: 'missing-info', filter: 'select', filterOptions: ['Missing in Books'] },
      ];
      return { title: 'Missing in Books', rows, columns };
    }

    if (activeTab === 4) {
      const rows = (data.einvoiceActionQueue || []).map((item) => ({
        invoice_number: item.invoice_number || '',
        invoice_date: item.invoice_date || item.book_date || '',
        customer_gstin: item.customer_gstin || '',
        customer_name: item.customer_name || '',
        taxable_value: item.taxable_value || 0,
        invoice_value: item.invoice_value || 0,
        action_status: item.action_label || 'Review',
        action_bucket: item.action_bucket || '',
        days_remaining: item.days_remaining ?? '',
        validation: formatValidationErrors(item),
      }));
      const optionSets = {
        action_status: getUniqueOptions(rows, 'action_status'),
        action_bucket: getUniqueOptions(rows, 'action_bucket'),
      };
      const columns = [
        { id: 'invoice_number', label: 'Invoice No', type: 'string' },
        { id: 'invoice_date', label: 'Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'customer_gstin', label: 'Customer GSTIN', type: 'string' },
        { id: 'customer_name', label: 'Customer Name', type: 'string' },
        { id: 'taxable_value', label: 'Taxable Value', type: 'number', format: 'currency' },
        { id: 'invoice_value', label: 'Invoice Value', type: 'number', format: 'currency' },
        { id: 'action_status', label: 'Action', type: 'string', format: 'einvoice-action', filter: 'select', filterOptions: optionSets.action_status },
        { id: 'days_remaining', label: 'Days Left', type: 'number' },
        { id: 'validation', label: 'Validation / Reason', type: 'string' },
      ];
      return { title: 'E-Invoice Action Queue', rows, columns };
    }

    if (activeTab === 5) {
      const rows = (data.excludedBooks || []).map((item) => ({
        invoice_number: item.invoice_number || '',
        invoice_date: item.invoice_date || item.book_date || '',
        customer_gstin: item.customer_gstin || '',
        customer_name: item.customer_name || '',
        invoice_type: item.invoice_type || item.einvoice_document_type || '',
        exception_code: item.exception_code || '',
        exclusion_reason: item.exclusion_reason || item.action_label || '',
      }));
      const optionSets = {
        exception_code: getUniqueOptions(rows, 'exception_code'),
      };
      const columns = [
        { id: 'invoice_number', label: 'Invoice No', type: 'string' },
        { id: 'invoice_date', label: 'Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'customer_gstin', label: 'Customer GSTIN', type: 'string' },
        { id: 'customer_name', label: 'Customer Name', type: 'string' },
        { id: 'invoice_type', label: 'Type', type: 'string' },
        { id: 'exception_code', label: 'Reason Code', type: 'string', filter: 'select', filterOptions: optionSets.exception_code },
        { id: 'exclusion_reason', label: 'Reason', type: 'string' },
      ];
      return { title: 'Excluded Books Rows', rows, columns };
    }

    if (activeTab === 6) {
      const rows = (data.duplicateWarnings || []).map((item) => ({
        source: item.source || '',
        duplicate_type: item.duplicate_type || '',
        duplicate_key: item.duplicate_key || '',
        count: item.count || 0,
        action_status: item.action_label || 'Duplicate warning',
        records: (item.records || []).map((record) => record.invoice_number || record.irn || record.id).filter(Boolean).join(', '),
      }));
      const optionSets = {
        source: getUniqueOptions(rows, 'source'),
        duplicate_type: getUniqueOptions(rows, 'duplicate_type'),
      };
      const columns = [
        { id: 'source', label: 'Source', type: 'string', filter: 'select', filterOptions: optionSets.source },
        { id: 'duplicate_type', label: 'Duplicate Type', type: 'string', filter: 'select', filterOptions: optionSets.duplicate_type },
        { id: 'duplicate_key', label: 'Duplicate Key', type: 'string' },
        { id: 'count', label: 'Count', type: 'number' },
        { id: 'action_status', label: 'Warning', type: 'string' },
        { id: 'records', label: 'Records', type: 'string' },
      ];
      return { title: 'Duplicate Warnings', rows, columns };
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
    downloadCsv(`sales_vs_einvoice_${safeLabel}${suffix}.csv`, rows, exportColumns);
  };

  const numericValue = (value) => {
    const parsed = parseFloat(value || 0);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const totalTaxValue = (row = {}) => (
    numericValue(row.igst) + numericValue(row.cgst) + numericValue(row.sgst) + numericValue(row.cess)
  );

  const dateMismatchComment = (dateMismatch) => {
    if (!dateMismatch) return '';
    const variance = dateMismatch.varianceDays == null ? '-' : `${Math.abs(dateMismatch.varianceDays)} day(s)`;
    return `Date mismatch: E-Invoice ${formatShortDate(dateMismatch.gstrDate)}, Books ${formatShortDate(dateMismatch.booksDate)}, Variance ${variance}`;
  };

  const appendWorksheet = (workbook, sheetName, rows) => {
    const safeRows = rows.length ? rows : [{ Message: 'No records' }];
    const worksheet = XLSX.utils.json_to_sheet(safeRows);
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  };

  const handleExportWorkbook = () => {
    if (!data) {
      toast.error('No reconciliation data to export');
      return;
    }

    const matchedRows = (data.matched || []).map((item) => {
      const einvoice = item.einvoice || {};
      const books = item.books || {};
      return {
        'Invoice No': einvoice.invoice_number || books.invoice_number || '',
        'E-Invoice Date': formatShortDate(einvoice.invoice_date),
        'Books Date': formatShortDate(books.book_date || books.invoice_date),
        'Return Period': einvoice.return_period || books.return_period || '',
        'Party GSTIN': einvoice.party_gstin || einvoice.receiver_gstin || books.customer_gstin || '',
        'Party Name': einvoice.receiver_name || books.customer_name || '',
        'E-Invoice Status': getEinvoiceStatusText(einvoice),
        IRN: einvoice.irn || '',
        Status: item.dateMismatch ? 'Date mismatch' : 'Matched',
        Comment: dateMismatchComment(item.dateMismatch),
        'E-Invoice Taxable': numericValue(einvoice.taxable_value),
        'Books Taxable': numericValue(books.taxable_value),
        'E-Invoice IGST': numericValue(einvoice.igst),
        'Books IGST': numericValue(books.igst),
        'E-Invoice CGST': numericValue(einvoice.cgst),
        'Books CGST': numericValue(books.cgst),
        'E-Invoice SGST': numericValue(einvoice.sgst),
        'Books SGST': numericValue(books.sgst),
        'E-Invoice Total Tax': totalTaxValue(einvoice),
        'Books Total Tax': totalTaxValue(books),
        'E-Invoice Value': numericValue(einvoice.invoice_value),
        'Books Invoice Value': numericValue(books.invoice_value),
      };
    });

    const mismatchedRows = (data.mismatched || []).map((item) => {
      const einvoice = item.einvoice || {};
      const books = item.books || {};
      return {
        'Invoice No': einvoice.invoice_number || books.invoice_number || '',
        'E-Invoice Date': formatShortDate(einvoice.invoice_date),
        'Books Date': formatShortDate(books.book_date || books.invoice_date),
        'Return Period': einvoice.return_period || books.return_period || '',
        'Party GSTIN': einvoice.party_gstin || einvoice.receiver_gstin || books.customer_gstin || '',
        'Party Name': einvoice.receiver_name || books.customer_name || '',
        'E-Invoice Status': getEinvoiceStatusText(einvoice),
        IRN: einvoice.irn || '',
        'Mismatch Fields': (item.differences || []).map((diff) => diff.field).join(', '),
        'Mismatch Comment': buildMismatchComment(item.differences),
        'E-Invoice Taxable': numericValue(einvoice.taxable_value),
        'Books Taxable': numericValue(books.taxable_value),
        'Taxable Difference': numericValue(einvoice.taxable_value) - numericValue(books.taxable_value),
        'E-Invoice IGST': numericValue(einvoice.igst),
        'Books IGST': numericValue(books.igst),
        'IGST Difference': numericValue(einvoice.igst) - numericValue(books.igst),
        'E-Invoice CGST': numericValue(einvoice.cgst),
        'Books CGST': numericValue(books.cgst),
        'CGST Difference': numericValue(einvoice.cgst) - numericValue(books.cgst),
        'E-Invoice SGST': numericValue(einvoice.sgst),
        'Books SGST': numericValue(books.sgst),
        'SGST Difference': numericValue(einvoice.sgst) - numericValue(books.sgst),
        'E-Invoice Total Tax': totalTaxValue(einvoice),
        'Books Total Tax': totalTaxValue(books),
        'Total Tax Difference': totalTaxValue(einvoice) - totalTaxValue(books),
        'E-Invoice Value': numericValue(einvoice.invoice_value),
        'Books Invoice Value': numericValue(books.invoice_value),
      };
    });

    const missingInEinvoiceRows = (data.missingInEinvoice || []).map((item) => ({
      'Invoice No': item.invoice_number || '',
      'Books Date': formatShortDate(item.book_date || item.invoice_date),
      'Return Period': item.return_period || '',
      'Customer GSTIN': item.customer_gstin || '',
      'Customer Name': item.customer_name || '',
      'E-Invoice Status': 'Not in E-Invoice',
      Action: getActionChipProps(item).label,
      'Days Since Invoice': item.days_since_invoice ?? '',
      'Days Left': item.days_remaining ?? '',
      'Reason Code': item.exception_code || item.action_bucket || '',
      'Reason / Validation': formatValidationErrors(item),
      'Books Taxable': numericValue(item.taxable_value),
      'Books IGST': numericValue(item.igst),
      'Books CGST': numericValue(item.cgst),
      'Books SGST': numericValue(item.sgst),
      'Books Cess': numericValue(item.cess),
      'Books Total Tax': totalTaxValue(item),
      'Books Invoice Value': numericValue(item.invoice_value),
    }));

    const missingInBooksRows = (data.missingInBooks || []).map((item) => ({
      'Invoice No': item.invoice_number || item.note_number || '',
      'E-Invoice Date': formatShortDate(item.invoice_date || item.note_date),
      'Return Period': item.return_period || '',
      'Party GSTIN': item.party_gstin || item.receiver_gstin || '',
      'Party Name': item.receiver_name || '',
      'Document Type': item.document_type || item.invoice_type || '',
      'E-Invoice Status': getEinvoiceStatusText(item),
      IRN: item.irn || '',
      Issue: 'Not in Books',
      'E-Invoice Taxable': numericValue(item.taxable_value),
      'E-Invoice IGST': numericValue(item.igst),
      'E-Invoice CGST': numericValue(item.cgst),
      'E-Invoice SGST': numericValue(item.sgst),
      'E-Invoice Cess': numericValue(item.cess),
      'E-Invoice Total Tax': totalTaxValue(item),
      'E-Invoice Value': numericValue(item.invoice_value),
    }));

    const totalRows = matchedRows.length + mismatchedRows.length + missingInEinvoiceRows.length + missingInBooksRows.length;
    if (totalRows === 0) {
      toast.error('No reconciliation rows to export');
      return;
    }

    const workbook = XLSX.utils.book_new();
    appendWorksheet(workbook, 'Matched', matchedRows);
    appendWorksheet(workbook, 'Mismatched', mismatchedRows);
    appendWorksheet(workbook, 'Missing in E-Invoice', missingInEinvoiceRows);
    appendWorksheet(workbook, 'Missing in Books', missingInBooksRows);

    const clientName = String(selectedClient?.name || 'client').trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'client';
    const fyLabel = String(selectedFinancialYear?.year_name || selectedFinancialYear?.name || selectedFinancialYear?.year || 'FY')
      .trim()
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'FY';
    const periodLabel = String(periodKey || 'period').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'period';
    XLSX.writeFile(workbook, `${clientName}_sales_vs_einvoice_${fyLabel}_${periodLabel}.xlsx`);
    toast.success('E-Invoice reconciliation workbook exported');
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
            <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">Sales vs E-Invoice</Typography>
          </Box>
          <ClientSelector />
        </Box>
        <Alert severity="info" sx={{ borderRadius: 3, background: 'linear-gradient(135deg, #3b82f610 0%, #6366f110 100%)', border: '1px solid #6366f130' }}>Please select a client to get started.</Alert>
      </Box>
    );
  }

  if (!einvoiceApplicable) {
    return (
      <Box sx={{ p: 2 }} className="fade-in">
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <SalesIcon sx={{ color: '#3b82f6', fontSize: 28 }} />
            <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">Sales vs E-Invoice</Typography>
          </Box>
          <ClientSelector />
        </Box>
        <Alert severity="warning" sx={{ borderRadius: 3 }}>
          E-Invoice is not applicable for the selected GSTIN. Enable it in GSTIN Master to use this reconciliation.
        </Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2 }} className="fade-in">
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <SalesIcon sx={{ color: '#3b82f6', fontSize: 28 }} />
          <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">
            Sales vs E-Invoice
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
        Compare E-Invoice (Filed Returns) with Books Sales to identify mismatches and missing invoices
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
          {/* Summary Cards - All same size */}
          <Grid container spacing={2} sx={{ mb: 3 }}>
            <Grid item xs={12} sm={6} md={2}>
              <Card>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="text.secondary" variant="body2">E-Invoice Invoices</Typography>
                  <Typography variant="h4" fontWeight="bold">{data.summary.totalEinvoice}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={2}>
              <Card>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="text.secondary" variant="body2">Books Invoices</Typography>
                  <Typography variant="h4" fontWeight="bold">{data.summary.totalBooks}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={2}>
              <Card sx={{ bgcolor: 'success.light' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="success.dark" variant="body2">Matched</Typography>
                  <Typography variant="h4" fontWeight="bold" color="success.dark">{data.summary.matched}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={2}>
              <Card sx={{ bgcolor: 'warning.light' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="warning.dark" variant="body2">Mismatched</Typography>
                  <Typography variant="h4" fontWeight="bold" color="warning.dark">{data.summary.mismatched}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={2}>
              <Card sx={{ bgcolor: 'error.light' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="error.dark" variant="body2">Missing in E-Invoice</Typography>
                  <Typography variant="h4" fontWeight="bold" color="error.dark">{data.summary.missingInEinvoice}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={2}>
              <Card sx={{ bgcolor: 'info.light' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="info.dark" variant="body2">Missing in Books</Typography>
                  <Typography variant="h4" fontWeight="bold" color="info.dark">{data.summary.missingInBooks}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={2}>
              <Card sx={{ bgcolor: 'warning.light' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="warning.dark" variant="body2">Can Create</Typography>
                  <Typography variant="h4" fontWeight="bold" color="warning.dark">{data.summary.canCreateEinvoice || 0}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={2}>
              <Card sx={{ bgcolor: 'error.light' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="error.dark" variant="body2">Creation Expired</Typography>
                  <Typography variant="h4" fontWeight="bold" color="error.dark">{data.summary.einvoiceCreationExpired || 0}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={2}>
              <Card sx={{ bgcolor: 'error.light' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="error.dark" variant="body2">Expiring Soon</Typography>
                  <Typography variant="h4" fontWeight="bold" color="error.dark">{data.summary.expiringSoonEinvoice || 0}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={2}>
              <Card sx={{ bgcolor: 'warning.light' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="warning.dark" variant="body2">Invalid Data</Typography>
                  <Typography variant="h4" fontWeight="bold" color="warning.dark">{data.summary.invalidB2bEinvoiceData || 0}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={2}>
              <Card>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="text.secondary" variant="body2">Excluded Books</Typography>
                  <Typography variant="h4" fontWeight="bold">{data.summary.nonApplicableBooksExcluded || 0}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={2}>
              <Card sx={{ bgcolor: data.summary.duplicateWarnings ? 'warning.light' : 'background.paper' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color={data.summary.duplicateWarnings ? 'warning.dark' : 'text.secondary'} variant="body2">Duplicates</Typography>
                  <Typography variant="h4" fontWeight="bold" color={data.summary.duplicateWarnings ? 'warning.dark' : 'inherit'}>{data.summary.duplicateWarnings || 0}</Typography>
                </CardContent>
              </Card>
            </Grid>
          </Grid>

          <Paper sx={{ p: 2, mb: 3 }}>
            <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1 }}>GSTIN Period Dashboard</Typography>
            <Grid container spacing={2}>
              {[
                ['Books B2B', data.summary.periodDashboard?.booksB2bCount || 0],
                ['E-Invoice Count', data.summary.periodDashboard?.einvoiceCount || 0],
                ['Generated %', `${data.summary.periodDashboard?.generatedPercent || 0}%`],
                ['Missing', data.summary.periodDashboard?.missingCount || 0],
                ['Can Create', data.summary.periodDashboard?.canCreateCount || 0],
                ['Expired', data.summary.periodDashboard?.expiredCount || 0],
              ].map(([label, value]) => (
                <Grid item xs={6} sm={4} md={2} key={label}>
                  <Typography variant="caption" color="text.secondary">{label}</Typography>
                  <Typography variant="h6" fontWeight="bold">{value}</Typography>
                </Grid>
              ))}
            </Grid>
          </Paper>

          {/* Value Summary */}
          <Paper sx={{ p: 2, mb: 3 }}>
            <Grid container spacing={3}>
              <Grid item xs={12} md={4}>
                <Typography variant="subtitle2" color="text.secondary">E-Invoice Taxable Value</Typography>
                <Typography variant="h6" fontWeight="bold">{formatCurrency(data.summary.einvoiceTaxableValue)}</Typography>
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
                sx={{ flex: 1, minWidth: 0 }}
              >
                <Tab label={`Matched (${data.matched.length})`} icon={<MatchIcon color="success" />} iconPosition="start" />
                <Tab label={`Mismatched (${data.mismatched.length})`} icon={<MismatchIcon color="warning" />} iconPosition="start" />
                <Tab label={`Missing in E-Invoice (${data.missingInEinvoice.length})`} icon={<MissingIcon color="error" />} iconPosition="start" />
                <Tab label={`Missing in Books (${data.missingInBooks.length})`} icon={<MissingIcon color="info" />} iconPosition="start" />
                <Tab label={`Action Queue (${data.einvoiceActionQueue?.length || 0})`} icon={<MismatchIcon color="warning" />} iconPosition="start" />
                <Tab label={`Excluded Books (${data.excludedBooks?.length || 0})`} icon={<MissingIcon color="disabled" />} iconPosition="start" />
                <Tab label={`Duplicates (${data.duplicateWarnings?.length || 0})`} icon={<MismatchIcon color="warning" />} iconPosition="start" />
              </Tabs>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0, pr: 1 }}>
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
                <Button
                  size="small"
                  variant="outlined"
                  color="success"
                  startIcon={<WorkbookIcon fontSize="small" />}
                  onClick={handleExportWorkbook}
                  disabled={!data || !selectedFinancialYear}
                  aria-label="Export reconciliation workbook"
                  sx={{ whiteSpace: 'nowrap', minWidth: 120 }}
                >
                  Export Excel
                </Button>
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
                        <TableCell>E-Invoice Status</TableCell>
                        <TableCell align="center">Status</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.matched.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={11} align="center" sx={{ py: 4 }}>
                            <Typography color="text.secondary">No matched invoices found</Typography>
                          </TableCell>
                        </TableRow>
                      ) : (
                        data.matched.map((item, idx) => (
                          <TableRow key={idx} hover>
                            <TableCell>{item.einvoice.invoice_number}</TableCell>
                            <TableCell>{formatShortDate(item.einvoice.invoice_date)}</TableCell>
                            <TableCell>
                              {item.einvoice.return_period ? <Chip label={formatReturnPeriodMMMYY(item.einvoice.return_period)} size="small" variant="outlined" sx={{ fontSize: '0.65rem' }} /> : '-'}
                            </TableCell>
                            <TableCell>{item.einvoice.party_gstin || item.einvoice.receiver_gstin || '-'}</TableCell>
                            <TableCell>{item.einvoice.receiver_name || item.books?.customer_name || '-'}</TableCell>
                            <TableCell align="right">{formatCurrency(item.einvoice.taxable_value)}</TableCell>
                            <TableCell align="right">{formatCurrency(item.einvoice.igst)}</TableCell>
                            <TableCell align="right">{formatCurrency(item.einvoice.cgst)}</TableCell>
                            <TableCell align="right">{formatCurrency(item.einvoice.sgst)}</TableCell>
                            <TableCell>{renderEinvoiceStatusChip(getEinvoiceStatusText(item.einvoice))}</TableCell>
                            <TableCell align="center">
                              {item.dateMismatch ? (
                                <Tooltip
                                  arrow
                                  placement="top"
                                  title={
                                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                                      <Typography variant="caption" fontWeight={600}>Date mismatch</Typography>
                                      <Typography variant="caption">
                                        Date as per E-Invoice: {formatShortDate(item.dateMismatch.gstrDate)}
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
              )}

              {/* Mismatched Tab */}
              {activeTab === 1 && (
                <Box>
                  {data.mismatched.length === 0 ? (
                    <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
                      No mismatched invoices found
                    </Typography>
                  ) : (
                    data.mismatched.map((item, idx) => (
                      <Accordion key={idx} sx={{ mb: 1 }}>
                        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, width: '100%' }}>
                            <MismatchIcon color="warning" />
                            <Typography fontWeight="bold">{item.einvoice.invoice_number}</Typography>
                            <Typography color="text.secondary" variant="body2">
                              {formatShortDate(item.einvoice.invoice_date)}
                            </Typography>
                            {renderEinvoiceStatusChip(getEinvoiceStatusText(item.einvoice))}
                            <Chip
                              label={`${(item.differences || []).length} difference(s)`}
                              color="warning" 
                              size="small" 
                              sx={{ ml: 'auto', mr: 2 }}
                            />
                          </Box>
                        </AccordionSummary>
                        <AccordionDetails>
                          <Box sx={{ mb: 1.5 }}>
                            <Typography variant="caption" color="text.secondary" display="block">
                              Mismatch Comment
                            </Typography>
                            <Typography variant="body2">
                              {buildMismatchComment(item.differences)}
                            </Typography>
                          </Box>
                          <TableContainer>
                            <Table size="small">
                              <TableHead>
                                <TableRow>
                                  <TableCell>Field</TableCell>
                                  <TableCell align="right">E-Invoice Value</TableCell>
                                  <TableCell align="right">Books Value</TableCell>
                                  <TableCell align="right">Difference</TableCell>
                                </TableRow>
                              </TableHead>
                              <TableBody>
                                {(item.differences || []).map((diff, dIdx) => (
                                  <TableRow key={dIdx}>
                                    <TableCell>{diff.field}</TableCell>
                                    <TableCell align="right">
                                      {typeof diff.einvoice === 'number' ? formatCurrency(diff.einvoice) : diff.einvoice}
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

              {/* Missing in E-Invoice Tab */}
              {activeTab === 2 && (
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
                        <TableCell>E-Invoice Status</TableCell>
                        <TableCell>Issue</TableCell>
                        <TableCell>Days Left</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.missingInEinvoice.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={9} align="center" sx={{ py: 4 }}>
                            <Typography color="text.secondary">All Books invoices are present in E-Invoice</Typography>
                          </TableCell>
                        </TableRow>
                      ) : (
                        data.missingInEinvoice.map((item, idx) => (
                          <TableRow key={idx} hover sx={{ bgcolor: item.action_bucket === 'can_create_einvoice' ? 'warning.light' : 'error.light' }}>
                            <TableCell>{item.invoice_number}</TableCell>
                            <TableCell>{formatShortDate(item.invoice_date)}</TableCell>
                            <TableCell>{item.customer_gstin || '-'}</TableCell>
                            <TableCell>{item.customer_name || '-'}</TableCell>
                            <TableCell align="right">{formatCurrency(item.taxable_value)}</TableCell>
                            <TableCell align="right">
                              {formatCurrency(parseFloat(item.igst || 0) + parseFloat(item.cgst || 0) + parseFloat(item.sgst || 0) + parseFloat(item.cess || 0))}
                            </TableCell>
                            <TableCell>{renderEinvoiceStatusChip('Not in E-Invoice')}</TableCell>
                            <TableCell>
                              {(() => {
                                const chip = getActionChipProps(item);
                                return <Chip label={chip.label} color={chip.color} size="small" />;
                              })()}
                            </TableCell>
                            <TableCell>
                              {item.days_remaining == null ? '-' : item.days_remaining}
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}

              {/* Missing in Books Tab */}
              {activeTab === 3 && (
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
                        <TableCell>E-Invoice Status</TableCell>
                        <TableCell>Issue</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.missingInBooks.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={10} align="center" sx={{ py: 4 }}>
                            <Typography color="text.secondary">All E-Invoice invoices are present in Books</Typography>
                          </TableCell>
                        </TableRow>
                      ) : (
                        data.missingInBooks.map((item, idx) => (
                          <TableRow key={idx} hover sx={{ bgcolor: 'info.light' }}>
                            <TableCell>{item.invoice_number}</TableCell>
                            <TableCell>{formatShortDate(item.invoice_date)}</TableCell>
                            <TableCell>
                              {item.return_period ? <Chip label={formatReturnPeriodMMMYY(item.return_period)} size="small" variant="outlined" sx={{ fontSize: '0.65rem' }} /> : '-'}
                            </TableCell>
                            <TableCell>{item.party_gstin || item.receiver_gstin || '-'}</TableCell>
                            <TableCell>{item.receiver_name || '-'}</TableCell>
                            <TableCell>{item.invoice_type}</TableCell>
                            <TableCell align="right">{formatCurrency(item.taxable_value)}</TableCell>
                            <TableCell align="right">
                              {formatCurrency(parseFloat(item.igst || 0) + parseFloat(item.cgst || 0) + parseFloat(item.sgst || 0) + parseFloat(item.cess || 0))}
                            </TableCell>
                            <TableCell>{renderEinvoiceStatusChip(getEinvoiceStatusText(item))}</TableCell>
                            <TableCell>
                              <Chip label="Not in Books" color="info" size="small" />
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}

              {[4, 5, 6].includes(activeTab) && fullScreenConfig && (
                <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                  <Table stickyHeader size="small" sx={{ ...compactTableSx, ...tableSx }}>
                    <TableHead>
                      <TableRow>
                        {fullScreenConfig.columns.map((col) => (
                          <TableCell key={col.id} align={col.align || 'left'}>{col.label}</TableCell>
                        ))}
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {fullScreenConfig.rows.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={fullScreenConfig.columns.length} align="center" sx={{ py: 4 }}>
                            <Typography color="text.secondary">No records found</Typography>
                          </TableCell>
                        </TableRow>
                      ) : (
                        fullScreenConfig.rows.map((row, idx) => (
                          <TableRow key={idx} hover>
                            {fullScreenConfig.columns.map((col) => {
                              let content = row[col.id];
                              if (col.format === 'currency') content = formatCurrency(row[col.id]);
                              if (col.format === 'date') content = formatShortDate(row[col.id]);
                              if (col.format === 'einvoice-action') {
                                const chip = getActionChipProps(row);
                                content = <Chip label={chip.label} color={chip.color} size="small" />;
                              }
                              if (col.format === 'einvoice-status') {
                                content = renderEinvoiceStatusChip(row[col.id]);
                              }
                              return (
                                <TableCell key={`${idx}-${col.id}`} align={col.align || 'left'}>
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
              )}
            </Box>
          </Paper>
        </>
      )}

      {!data && !loading && (
        <Paper sx={{ p: 6, textAlign: 'center' }}>
          <ReconcileIcon sx={{ fontSize: 80, color: 'text.secondary', mb: 2 }} />
          <Typography variant="h6" color="text.secondary">
            Select a return period or range and click "Run Reconciliation" to compare E-Invoice with Books Sales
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
                                      Date as per E-Invoice: {formatShortDate(row.dateMismatch?.gstrDate)}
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
                            content = <Chip label="Mismatch" color="warning" size="small" icon={<MismatchIcon />} />;
                          }
                          if (col.format === 'missing') {
                            content = <Chip label="Missing in E-Invoice" color="error" size="small" />;
                          }
                          if (col.format === 'einvoice-action') {
                            const chip = getActionChipProps(row);
                            content = <Chip label={chip.label} color={chip.color} size="small" />;
                          }
                          if (col.format === 'einvoice-status') {
                            content = renderEinvoiceStatusChip(row[col.id]);
                          }
                          if (col.format === 'missing-info') {
                            content = <Chip label="Missing in Books" color="info" size="small" />;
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

      {/* Tagging Modal */}
        <TaggingModal
          open={taggingModalOpen}
          onClose={() => setTaggingModalOpen(false)}
          clientId={selectedClient?.id}
          gstinId={selectedGstin?.id}
          financialYearId={selectedFinancialYear?.id}
          type="einvoice"
          returnPeriod={selectedReturnPeriod}
          returnPeriodRange={selectedReturnPeriodRange}
          onTaggingComplete={() => autoRunReconciliation()}
        />
    </Box>
  );
};

export default EInvoiceReconciliation;
