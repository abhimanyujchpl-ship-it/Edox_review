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
  ShoppingCart as PurchaseIcon,
  Verified as ItcIcon,
  Schedule as ScheduleIcon,
  Refresh as RefreshIcon,
  Download as DownloadIcon,
  OpenInFull as OpenInFullIcon,
  Close as CloseIcon,
  FilterAlt as FilterAltIcon,
  LocalOffer as TagIcon,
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

const STORAGE_KEY = 'lastRecon_purchases';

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

const PurchaseReconciliation = () => {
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

  const normalizeItcAvailability = (value) => {
    const normalized = String(value || '').trim().toLowerCase();
    if (['y', 'yes', 'available', 'avail', 'true'].includes(normalized)) return 'Available';
    return 'Not Available';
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
        const gstrDate = dateDiff.gstr2b || item.gstr2b?.invoice_date || null;
        const booksDate = dateDiff.books || item.books?.invoice_date || null;
        const varianceDays = diffDays(toDateOnly(gstrDate), toDateOnly(booksDate));
        promoted.push({
          gstr2b: item.gstr2b,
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
      autoRunReconciliation();
    }
  }, [selectedClient?.id, selectedFinancialYear?.id, selectedReturnPeriod, selectedReturnPeriodRange?.from, selectedReturnPeriodRange?.to]);

  // Reset page when tab or data changes
  useEffect(() => {
    setPage(0);
  }, [activeTab, data]);

  const normalizeResult = (raw) => {
    const base = {
      summary: {
        ...raw.summary,
        missingInGstr2b: raw.summary?.missingIn2B ?? raw.summary?.missingInGstr2b ?? 0,
        taxableValueDifference: raw.summary?.taxableValueDifference ??
          ((raw.summary?.gstr2bTaxableValue || 0) - (raw.summary?.booksTaxableValue || 0)),
        totalItcAvailable: raw.summary?.totalItcAvailable ?? raw.summary?.gstr2bItcAvailable ?? 0,
      },
      matched: raw.matched || [],
      mismatched: raw.mismatched || [],
      missingInGstr2b: raw.missingIn2B || raw.missingInGstr2b || [],
      missingInBooks: raw.missingInBooks || [],
      itcMismatches: raw.itcMismatches || [],
    };
    const { promoted, remaining } = splitDateOnlyMismatches(base.mismatched);
    const mergedMatched = [
      ...base.matched,
      ...promoted,
    ];
    if (typeof base.summary.matched === 'number' && typeof base.summary.mismatched === 'number') {
      base.summary.matched += promoted.length;
      base.summary.mismatched = Math.max(0, base.summary.mismatched - promoted.length);
    }
    return {
      ...base,
      matched: mergedMatched,
      mismatched: remaining,
    };
  };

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
      const response = await reconciliationAPI.getPurchaseReconciliation(selectedClient.id, params);
      const raw = response.data?.data || response.data;
      const result = normalizeResult(raw);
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
      const response = await reconciliationAPI.getPurchaseReconciliation(selectedClient.id, params);
      const raw = response.data?.data || response.data;
      const result = normalizeResult(raw);
      setData(result);
      const now = new Date();
      setLastReconTime(now);
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        clientId: selectedClient.id, fyId: selectedFinancialYear.id,
        period: periodKey, data: result, timestamp: now.toISOString(),
      }));
      toast.success('Purchase Reconciliation completed!');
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
        supplier_gstin: item.gstr2b?.supplier_gstin || '',
        supplier_name: item.gstr2b?.supplier_name || item.books?.supplier_name || '',
        invoice_number: item.gstr2b?.invoice_number || '',
        invoice_date: item.gstr2b?.invoice_date || '',
        taxable_value: item.gstr2b?.taxable_value || 0,
        igst: item.gstr2b?.igst || 0,
        cgst: item.gstr2b?.cgst || 0,
        sgst: item.gstr2b?.sgst || 0,
        itc_availability: item.gstr2b?.itc_availability || '',
        status: item.dateMismatch ? 'Date mismatch' : 'Matched',
        dateMismatch: item.dateMismatch || null,
      }));
      const optionSets = {
        supplier_gstin: getUniqueOptions(rows, 'supplier_gstin'),
        supplier_name: getUniqueOptions(rows, 'supplier_name'),
        invoice_number: getUniqueOptions(rows, 'invoice_number'),
      };
      const columns = [
        { id: 'supplier_gstin', label: 'Supplier GSTIN', type: 'string', filter: 'select', filterOptions: optionSets.supplier_gstin },
        { id: 'supplier_name', label: 'Supplier Name', type: 'string', filter: 'select', filterOptions: optionSets.supplier_name },
        { id: 'invoice_number', label: 'Invoice No', type: 'string', filter: 'select', filterOptions: optionSets.invoice_number },
        { id: 'invoice_date', label: 'Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'taxable_value', label: 'Taxable Value', type: 'number', format: 'currency' },
        { id: 'igst', label: 'IGST', type: 'number', format: 'currency' },
        { id: 'cgst', label: 'CGST', type: 'number', format: 'currency' },
        { id: 'sgst', label: 'SGST', type: 'number', format: 'currency' },
        { id: 'itc_availability', label: 'ITC Available', type: 'string', format: 'itc', filter: 'select', filterOptions: ['Available', 'Not Available'], filterValue: (row) => normalizeItcAvailability(row.itc_availability) },
        { id: 'status', label: 'Status', type: 'string', format: 'status', filter: 'select', filterOptions: ['Matched', 'Date mismatch'] },
      ];
      return { title: 'Matched', rows, columns };
    }

    if (activeTab === 1) {
      const rows = (data.mismatched || []).map((item) => ({
        // GSTR-2B details
        supplier_gstin: item.gstr2b?.supplier_gstin || item.supplier_gstin || '',
        supplier_name: item.gstr2b?.supplier_name || item.supplier_name || '',
        invoice_number: item.gstr2b?.invoice_number || item.invoice_number || '',
        invoice_date: item.gstr2b?.invoice_date || item.invoice_date || '',
        gstr2b_taxable: parseFloat(item.gstr2b?.taxable_value || item.gstr2b_taxable || 0),
        gstr2b_igst: parseFloat(item.gstr2b?.igst || item.gstr2b_igst || 0),
        gstr2b_cgst: parseFloat(item.gstr2b?.cgst || item.gstr2b_cgst || 0),
        gstr2b_sgst: parseFloat(item.gstr2b?.sgst || item.gstr2b_sgst || 0),
        // Books details - show multiple invoices if linked
        multiple_books: item.multiple_books || false,
        books_count: item.books_count || 1,
        books_invoice: item.books?.invoice_number || '',
        books_date: item.books?.invoice_date || item.books_date || '',
        books_name: item.books?.supplier_name || '',
        books_taxable: parseFloat(item.books?.taxable_value || item.books_taxable || 0),
        books_igst: parseFloat(item.books?.igst || item.books_igst || 0),
        books_cgst: parseFloat(item.books?.cgst || item.books_cgst || 0),
        books_sgst: parseFloat(item.books?.sgst || item.books_sgst || 0),
        // Differences
        diff_taxable: parseFloat(item.gstr2b?.taxable_value || item.gstr2b_taxable || 0) - parseFloat(item.books?.taxable_value || item.books_taxable || 0),
        diff_igst: parseFloat(item.gstr2b?.igst || item.gstr2b_igst || 0) - parseFloat(item.books?.igst || item.books_igst || 0),
        diff_cgst: parseFloat(item.gstr2b?.cgst || item.gstr2b_cgst || 0) - parseFloat(item.books?.cgst || item.books_cgst || 0),
        diff_sgst: parseFloat(item.gstr2b?.sgst || item.gstr2b_sgst || 0) - parseFloat(item.books?.sgst || item.books_sgst || 0),
        difference_count: item.differences?.length || 0,
        differences: (item.differences || []).map((diff) => diff.field).join(', '),
        status: item.multiple_books ? `Mismatch (${item.books_count} invoices)` : 'Mismatch',
      }));
      const optionSets = {
        supplier_gstin: getUniqueOptions(rows, 'supplier_gstin'),
        supplier_name: getUniqueOptions(rows, 'supplier_name'),
        invoice_number: getUniqueOptions(rows, 'invoice_number'),
      };
      const columns = [
        { id: 'supplier_gstin', label: 'Supplier GSTIN', type: 'string', filter: 'select', filterOptions: optionSets.supplier_gstin },
        { id: 'supplier_name', label: 'Supplier Name', type: 'string', filter: 'select', filterOptions: optionSets.supplier_name },
        { id: 'invoice_number', label: 'Invoice No', type: 'string', filter: 'select', filterOptions: optionSets.invoice_number },
        { id: 'invoice_date', label: 'GSTR-2B Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'gstr2b_taxable', label: '2B Taxable', type: 'number', format: 'currency' },
        { id: 'books_invoice', label: 'Books Invoice(s)', type: 'string' },
        { id: 'books_taxable', label: 'Books Taxable', type: 'number', format: 'currency' },
        { id: 'diff_taxable', label: 'Diff Taxable', type: 'number', format: 'currency', color: 'error' },
        { id: 'gstr2b_igst', label: '2B IGST', type: 'number', format: 'currency' },
        { id: 'books_igst', label: 'Books IGST', type: 'number', format: 'currency' },
        { id: 'diff_igst', label: 'Diff IGST', type: 'number', format: 'currency', color: 'error' },
        { id: 'gstr2b_cgst', label: '2B CGST', type: 'number', format: 'currency' },
        { id: 'books_cgst', label: 'Books CGST', type: 'number', format: 'currency' },
        { id: 'diff_cgst', label: 'Diff CGST', type: 'number', format: 'currency', color: 'error' },
        { id: 'gstr2b_sgst', label: '2B SGST', type: 'number', format: 'currency' },
        { id: 'books_sgst', label: 'Books SGST', type: 'number', format: 'currency' },
        { id: 'diff_sgst', label: 'Diff SGST', type: 'number', format: 'currency', color: 'error' },
        { id: 'differences', label: 'Mismatch Fields', type: 'string' },
        { id: 'status', label: 'Status', type: 'string', format: 'mismatch', filter: 'select', filterOptions: ['Mismatch'] },
      ];
      return { title: 'Mismatched', rows, columns };
    }

    if (activeTab === 2) {
      const rows = (data.missingInGstr2b || []).map((item) => ({
        supplier_gstin: item.supplier_gstin || '',
        supplier_name: item.supplier_name || '',
        invoice_number: item.invoice_number || '',
        invoice_date: item.invoice_date || '',
        taxable_value: item.taxable_value || 0,
        total_tax: parseFloat(item.igst || 0) + parseFloat(item.cgst || 0) + parseFloat(item.sgst || 0),
        itc_eligible: item.itc_eligible ? 'Yes' : 'No',
      }));
      const optionSets = {
        supplier_gstin: getUniqueOptions(rows, 'supplier_gstin'),
        supplier_name: getUniqueOptions(rows, 'supplier_name'),
        invoice_number: getUniqueOptions(rows, 'invoice_number'),
      };
      const columns = [
        { id: 'supplier_gstin', label: 'Supplier GSTIN', type: 'string', filter: 'select', filterOptions: optionSets.supplier_gstin },
        { id: 'supplier_name', label: 'Supplier Name', type: 'string', filter: 'select', filterOptions: optionSets.supplier_name },
        { id: 'invoice_number', label: 'Invoice No', type: 'string', filter: 'select', filterOptions: optionSets.invoice_number },
        { id: 'invoice_date', label: 'Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'taxable_value', label: 'Taxable Value', type: 'number', format: 'currency' },
        { id: 'total_tax', label: 'Total Tax', type: 'number', format: 'currency' },
        { id: 'itc_eligible', label: 'ITC Eligible', type: 'string', filter: 'select', filterOptions: ['Yes', 'No'] },
      ];
      return { title: 'Missing in 2B', rows, columns };
    }

    if (activeTab === 3) {
      const rows = (data.missingInBooks || []).map((item) => ({
        supplier_gstin: item.supplier_gstin || '',
        supplier_name: item.supplier_name || '',
        invoice_number: item.invoice_number || '',
        invoice_date: item.invoice_date || '',
        document_type: item.document_type || '',
        taxable_value: item.taxable_value || 0,
        total_tax: parseFloat(item.igst || 0) + parseFloat(item.cgst || 0) + parseFloat(item.sgst || 0),
        itc_availability: item.itc_availability || '',
      }));
      const optionSets = {
        supplier_gstin: getUniqueOptions(rows, 'supplier_gstin'),
        supplier_name: getUniqueOptions(rows, 'supplier_name'),
        invoice_number: getUniqueOptions(rows, 'invoice_number'),
      };
      const columns = [
        { id: 'supplier_gstin', label: 'Supplier GSTIN', type: 'string', filter: 'select', filterOptions: optionSets.supplier_gstin },
        { id: 'supplier_name', label: 'Supplier Name', type: 'string', filter: 'select', filterOptions: optionSets.supplier_name },
        { id: 'invoice_number', label: 'Invoice No', type: 'string', filter: 'select', filterOptions: optionSets.invoice_number },
        { id: 'invoice_date', label: 'Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'document_type', label: 'Type', type: 'string' },
        { id: 'taxable_value', label: 'Taxable Value', type: 'number', format: 'currency' },
        { id: 'total_tax', label: 'Total Tax', type: 'number', format: 'currency' },
        { id: 'itc_availability', label: 'ITC Available', type: 'string', format: 'itc', filter: 'select', filterOptions: ['Available', 'Not Available'], filterValue: (row) => normalizeItcAvailability(row.itc_availability) },
      ];
      return { title: 'Missing in Books', rows, columns };
    }

    if (activeTab === 4) {
      const rows = (data.itcMismatches || []).map((item) => ({
        supplier_gstin: item.supplierGstin || '',
        invoice_number: item.invoiceNumber || '',
        invoice_date: item.invoiceDate || '',
        total_tax: item.totalTax || 0,
        gstr2b_itc: item.gstr2bItc || '',
        books_itc: item.booksItc ? 'Eligible' : 'Not Eligible',
        issue: item.issue || '',
      }));
      const optionSets = {
        supplier_gstin: getUniqueOptions(rows, 'supplier_gstin'),
        invoice_number: getUniqueOptions(rows, 'invoice_number'),
      };
      const columns = [
        { id: 'supplier_gstin', label: 'Supplier GSTIN', type: 'string', filter: 'select', filterOptions: optionSets.supplier_gstin },
        { id: 'invoice_number', label: 'Invoice No', type: 'string', filter: 'select', filterOptions: optionSets.invoice_number },
        { id: 'invoice_date', label: 'Date', type: 'date', format: 'date', filter: 'dateRange' },
        { id: 'total_tax', label: 'Total Tax', type: 'number', format: 'currency' },
        { id: 'gstr2b_itc', label: '2B ITC Status', type: 'string' },
        { id: 'books_itc', label: 'Books ITC Status', type: 'string' },
        { id: 'issue', label: 'Issue', type: 'string' },
      ];
      return { title: 'ITC Issues', rows, columns };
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
    downloadCsv(`gstr2b_vs_books_${safeLabel}${suffix}.csv`, rows, exportColumns);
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
            <PurchaseIcon sx={{ color: '#8b5cf6', fontSize: 28 }} />
            <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">Books ITC vs 2B</Typography>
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
          <PurchaseIcon sx={{ color: '#8b5cf6', fontSize: 28 }} />
          <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">
            Books ITC vs 2B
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
        Compare GSTR-2B (Input Tax Credit) with Books Purchases to identify mismatches, missing invoices, and ITC eligibility issues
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
                  <Typography color="text.secondary" variant="body2">GSTR-2B Invoices</Typography>
                  <Typography variant="h4" fontWeight="bold">{data.summary.totalGstr2b}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={2}>
              <Card>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="text.secondary" variant="body2">Books Purchases</Typography>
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
                  <Typography color="error.dark" variant="body2">Missing in 2B</Typography>
                  <Typography variant="h4" fontWeight="bold" color="error.dark">{data.summary.missingInGstr2b}</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={12} sm={6} md={2}>
              <Card sx={{ bgcolor: 'secondary.light' }}>
                <CardContent sx={{ textAlign: 'center', py: 1.5 }}>
                  <Typography color="secondary.dark" variant="body2">ITC Mismatch</Typography>
                  <Typography variant="h4" fontWeight="bold" color="secondary.dark">{data.summary.itcMismatches}</Typography>
                </CardContent>
              </Card>
            </Grid>
          </Grid>

          {/* Value Summary */}
          <Paper sx={{ p: 2, mb: 3 }}>
            <Grid container spacing={3}>
              <Grid item xs={12} md={3}>
                <Typography variant="subtitle2" color="text.secondary">GSTR-2B Taxable Value</Typography>
                <Typography variant="h6" fontWeight="bold">{formatCurrency(data.summary.gstr2bTaxableValue)}</Typography>
              </Grid>
              <Grid item xs={12} md={3}>
                <Typography variant="subtitle2" color="text.secondary">Books Taxable Value</Typography>
                <Typography variant="h6" fontWeight="bold">{formatCurrency(data.summary.booksTaxableValue)}</Typography>
              </Grid>
              <Grid item xs={12} md={3}>
                <Typography variant="subtitle2" color="text.secondary">Difference</Typography>
                <Typography 
                  variant="h6" 
                  fontWeight="bold"
                  color={data.summary.taxableValueDifference === 0 ? 'success.main' : 'error.main'}
                >
                  {formatCurrency(data.summary.taxableValueDifference)}
                </Typography>
              </Grid>
              <Grid item xs={12} md={3}>
                <Typography variant="subtitle2" color="text.secondary">ITC Available (2B)</Typography>
                <Typography variant="h6" fontWeight="bold" color="primary.main">
                  {formatCurrency(data.summary.totalItcAvailable)}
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
                sx={{ flex: 1 }}
                variant="scrollable"
                scrollButtons="auto"
              >
                <Tab label={`Matched (${data.matched.length})`} icon={<MatchIcon color="success" />} iconPosition="start" />
                <Tab label={`Mismatched (${data.mismatched.length})`} icon={<MismatchIcon color="warning" />} iconPosition="start" />
                <Tab label={`Missing in 2B (${data.missingInGstr2b.length})`} icon={<MissingIcon color="error" />} iconPosition="start" />
                <Tab label={`Missing in Books (${data.missingInBooks.length})`} icon={<MissingIcon color="info" />} iconPosition="start" />
                <Tab label={`ITC Issues (${data.itcMismatches.length})`} icon={<ItcIcon color="secondary" />} iconPosition="start" />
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
                        <TableCell>Supplier GSTIN</TableCell>
                        <TableCell>Supplier Name</TableCell>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>Return Period</TableCell>
                        <TableCell align="right">Taxable Value</TableCell>
                        <TableCell align="right">IGST</TableCell>
                        <TableCell align="right">CGST</TableCell>
                        <TableCell align="right">SGST</TableCell>
                        <TableCell>ITC Available</TableCell>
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
                        data.matched
                          .slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage)
                          .map((item, idx) => (
                          <TableRow key={idx} hover>
                            <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.85rem' }}>
                              {item.gstr2b.supplier_gstin}
                            </TableCell>
                            <TableCell>{item.gstr2b.supplier_name || item.books?.supplier_name || '-'}</TableCell>
                            <TableCell>{item.gstr2b.invoice_number}</TableCell>
                            <TableCell>{formatShortDate(item.gstr2b.invoice_date)}</TableCell>
                            <TableCell>
                              {item.gstr2b.return_period ? <Chip label={formatReturnPeriodMMMYY(item.gstr2b.return_period)} size="small" variant="outlined" sx={{ fontSize: '0.65rem' }} /> : '-'}
                            </TableCell>
                            <TableCell align="right">{formatCurrency(item.gstr2b.taxable_value)}</TableCell>
                            <TableCell align="right">{formatCurrency(item.gstr2b.igst)}</TableCell>
                            <TableCell align="right">{formatCurrency(item.gstr2b.cgst)}</TableCell>
                            <TableCell align="right">{formatCurrency(item.gstr2b.sgst)}</TableCell>
                            <TableCell>
                              <Chip 
                                label={['Y', 'Yes', 'Available'].includes(item.gstr2b.itc_availability) ? 'Yes' : 'No'} 
                                color={['Y', 'Yes', 'Available'].includes(item.gstr2b.itc_availability) ? 'success' : 'error'} 
                                size="small" 
                              />
                            </TableCell>
                            <TableCell align="center">
                              {item.dateMismatch ? (
                                <Tooltip
                                  arrow
                                  placement="top"
                                  title={
                                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                                      <Typography variant="caption" fontWeight={600}>Date mismatch</Typography>
                                      <Typography variant="caption">
                                        Date as per GSTR-2B: {formatShortDate(item.dateMismatch.gstrDate)}
                                      </Typography>
                                      <Typography variant="caption">
                                        Date as per ITC: {formatShortDate(item.dateMismatch.booksDate)}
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
                            <Typography fontWeight="bold" sx={{ fontFamily: 'monospace' }}>
                              {item.gstr2b.supplier_gstin}
                            </Typography>
                            <Typography variant="body2">{item.gstr2b.invoice_number}</Typography>
                            <Typography color="text.secondary" variant="body2">
                              {formatShortDate(item.gstr2b.invoice_date)}
                            </Typography>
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
                                  <TableCell align="right">GSTR-2B Value</TableCell>
                                  <TableCell align="right">Books Value</TableCell>
                                  <TableCell align="right">Difference</TableCell>
                                </TableRow>
                              </TableHead>
                              <TableBody>
                                {item.differences.map((diff, dIdx) => (
                                  <TableRow key={dIdx}>
                                    <TableCell>{diff.field}</TableCell>
                                    <TableCell align="right">
                                      {typeof diff.gstr2b === 'number' ? formatCurrency(diff.gstr2b) : diff.gstr2b}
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

              {/* Missing in GSTR-2B Tab */}
              {activeTab === 2 && (
                <Box>
                  <Alert severity="warning" sx={{ mb: 2 }}>
                    These invoices are in your Books but NOT appearing in GSTR-2B. ITC may not be available for these purchases.
                  </Alert>
                  <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                    <Table stickyHeader size="small" sx={{ ...compactTableSx, ...tableSx }}>
                      <TableHead>
                        <TableRow>
                          <TableCell>Supplier GSTIN</TableCell>
                          <TableCell>Supplier Name</TableCell>
                          <TableCell>Invoice No</TableCell>
                          <TableCell>Date</TableCell>
                          <TableCell align="right">Taxable Value</TableCell>
                          <TableCell align="right">Total Tax</TableCell>
                          <TableCell>ITC Eligible (Books)</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {data.missingInGstr2b.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={7} align="center" sx={{ py: 4 }}>
                              <Typography color="text.secondary">All Books purchases are present in GSTR-2B</Typography>
                            </TableCell>
                          </TableRow>
                        ) : (
                          data.missingInGstr2b
                            .slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage)
                            .map((item, idx) => (
                            <TableRow key={idx} hover sx={{ bgcolor: 'error.light' }}>
                              <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.85rem' }}>
                                {item.supplier_gstin || '-'}
                              </TableCell>
                              <TableCell>{item.supplier_name || '-'}</TableCell>
                              <TableCell>{item.invoice_number}</TableCell>
                              <TableCell>{formatShortDate(item.invoice_date)}</TableCell>
                              <TableCell align="right">{formatCurrency(item.taxable_value)}</TableCell>
                              <TableCell align="right">
                                {formatCurrency(parseFloat(item.igst || 0) + parseFloat(item.cgst || 0) + parseFloat(item.sgst || 0))}
                              </TableCell>
                              <TableCell>
                                <Chip 
                                  label={item.itc_eligible ? 'Yes' : 'No'} 
                                  color={item.itc_eligible ? 'success' : 'default'} 
                                  size="small" 
                                />
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </TableContainer>
                  <TablePagination
                    component="div"
                    count={data.missingInGstr2b.length}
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
                </Box>
              )}

              {/* Missing in Books Tab */}
              {activeTab === 3 && (
                <Box>
                  <Alert severity="info" sx={{ mb: 2 }}>
                    These invoices appear in GSTR-2B but are NOT recorded in your Books. You may be entitled to claim ITC.
                  </Alert>
                  <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                    <Table stickyHeader size="small" sx={{ ...compactTableSx, ...tableSx }}>
                      <TableHead>
                      <TableRow>
                        <TableCell>Supplier GSTIN</TableCell>
                        <TableCell>Supplier Name</TableCell>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>Return Period</TableCell>
                        <TableCell>Type</TableCell>
                        <TableCell align="right">Taxable Value</TableCell>
                        <TableCell align="right">Total Tax</TableCell>
                        <TableCell>ITC Available</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.missingInBooks.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={9} align="center" sx={{ py: 4 }}>
                            <Typography color="text.secondary">All GSTR-2B invoices are present in Books</Typography>
                          </TableCell>
                        </TableRow>
                      ) : (
                        data.missingInBooks
                          .slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage)
                          .map((item, idx) => (
                          <TableRow key={idx} hover sx={{ bgcolor: 'info.light' }}>
                            <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.85rem' }}>
                              {item.supplier_gstin}
                            </TableCell>
                            <TableCell>{item.supplier_name || '-'}</TableCell>
                            <TableCell>{item.invoice_number}</TableCell>
                            <TableCell>{formatShortDate(item.invoice_date)}</TableCell>
                            <TableCell>
                              {item.return_period ? <Chip label={formatReturnPeriodMMMYY(item.return_period)} size="small" variant="outlined" sx={{ fontSize: '0.65rem' }} /> : '-'}
                            </TableCell>
                            <TableCell>{item.document_type}</TableCell>
                              <TableCell align="right">{formatCurrency(item.taxable_value)}</TableCell>
                              <TableCell align="right">
                                {formatCurrency(parseFloat(item.igst || 0) + parseFloat(item.cgst || 0) + parseFloat(item.sgst || 0))}
                              </TableCell>
                              <TableCell>
                                <Chip 
                                  label={['Y', 'Yes', 'Available'].includes(item.itc_availability) ? 'Available' : 'Not Available'} 
                                  color={['Y', 'Yes', 'Available'].includes(item.itc_availability) ? 'success' : 'error'} 
                                  size="small" 
                                />
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </TableContainer>
                  <TablePagination
                    component="div"
                    count={data.missingInBooks.length}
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
                </Box>
              )}

              {/* ITC Mismatch Tab */}
              {activeTab === 4 && (
                <Box>
                  <Alert severity="warning" sx={{ mb: 2 }}>
                    ITC eligibility in Books does not match ITC availability in GSTR-2B. Review these entries carefully.
                  </Alert>
                  <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                    <Table stickyHeader size="small" sx={{ ...compactTableSx, ...tableSx }}>
                      <TableHead>
                        <TableRow>
                          <TableCell>Supplier GSTIN</TableCell>
                          <TableCell>Invoice No</TableCell>
                          <TableCell>Date</TableCell>
                          <TableCell align="right">Total Tax</TableCell>
                          <TableCell>2B ITC Status</TableCell>
                          <TableCell>Books ITC Status</TableCell>
                          <TableCell>Issue</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {data.itcMismatches.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={7} align="center" sx={{ py: 4 }}>
                              <Typography color="text.secondary">No ITC eligibility mismatches found</Typography>
                            </TableCell>
                          </TableRow>
                        ) : (
                          data.itcMismatches
                            .slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage)
                            .map((item, idx) => (
                            <TableRow key={idx} hover sx={{ bgcolor: 'secondary.light' }}>
                              <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.85rem' }}>
                                {item.supplierGstin}
                              </TableCell>
                              <TableCell>{item.invoiceNumber}</TableCell>
                              <TableCell>{formatShortDate(item.invoiceDate)}</TableCell>
                              <TableCell align="right">{formatCurrency(item.totalTax)}</TableCell>
                              <TableCell>
                                <Chip 
                                  label={item.gstr2bItc} 
                                  color={item.gstr2bItc === 'Yes' ? 'success' : 'error'} 
                                  size="small" 
                                />
                              </TableCell>
                              <TableCell>
                                <Chip 
                                  label={item.booksItc ? 'Eligible' : 'Not Eligible'} 
                                  color={item.booksItc ? 'success' : 'error'} 
                                  size="small" 
                                />
                              </TableCell>
                              <TableCell>
                                <Chip 
                                  label={item.issue} 
                                  color="warning" 
                                  size="small" 
                                  variant="outlined"
                                />
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </TableContainer>
                  <TablePagination
                    component="div"
                    count={data.itcMismatches.length}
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
                </Box>
              )}
            </Box>
          </Paper>
        </>
      )}

      {!data && !loading && (
        <Paper sx={{ p: 6, textAlign: 'center' }}>
          <ReconcileIcon sx={{ fontSize: 80, color: 'text.secondary', mb: 2 }} />
          <Typography variant="h6" color="text.secondary">
            Select a return period or range and click "Run Reconciliation" to compare GSTR-2B with Books Purchases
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
                                      Date as per GSTR-2B: {formatShortDate(row.dateMismatch?.gstrDate)}
                                    </Typography>
                                    <Typography variant="caption">
                                      Date as per ITC: {formatShortDate(row.dateMismatch?.booksDate)}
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
                          if (col.format === 'missing-2b') {
                            content = <Chip label="Missing in 2B" color="error" size="small" />;
                          }
                          if (col.format === 'missing-books') {
                            content = <Chip label="Missing in Books" color="info" size="small" />;
                          }
                          if (col.format === 'itc') {
                            if (col.id === 'itc_availability') {
                              content = ['Y', 'Yes', 'Available'].includes(String(row[col.id] || ''))
                                ? <Chip label="Available" color="success" size="small" />
                                : <Chip label="Not Available" color="error" size="small" />;
                            } else {
                              content = <Chip label="ITC Issue" color="secondary" size="small" />;
                            }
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
          financialYearId={selectedFinancialYear?.id}
          type="purchases"
          returnPeriod={selectedReturnPeriod}
          returnPeriodRange={selectedReturnPeriodRange}
          onTaggingComplete={() => autoRunReconciliation()}
        />
    </Box>
  );
};

export default PurchaseReconciliation;
