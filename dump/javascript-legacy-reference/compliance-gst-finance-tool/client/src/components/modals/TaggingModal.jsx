import React, { useState, useEffect, useCallback, useMemo, memo } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  Box,
  Typography,
  Button,
  CircularProgress,
  Tabs,
  Tab,
  Badge,
  IconButton,
  Chip,
  Tooltip,
  TextField,
  InputAdornment,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  TableContainer,
  TablePagination,
  LinearProgress,
  Alert,
  Fade,
  Collapse,
  Checkbox,
  TableSortLabel,
  Card,
  CardContent,
  Grid,
  Divider,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  Paper,
} from '@mui/material';
import {
  Close as CloseIcon,
  LocalOffer as TagIcon,
  Autorenew as AutoTagIcon,
  CheckCircle as MatchedIcon,
  Warning as MismatchedIcon,
  Help as UntaggedIcon,
  Link as LinkIcon,
  Search as SearchIcon,
  Clear as ClearIcon,
  Done as DoneIcon,
  Refresh as RefreshIcon,
  OpenInFull as OpenInFullIcon,
  CloseFullscreen as CloseFullscreenIcon,
  TrendingUp as TrendingUpIcon,
  LinkOff as UnlinkIcon,
  PendingActions as PendingIcon,
  CallMissedOutgoing as MissingOutIcon,
  CallMissed as MissingInIcon,
  ExpandMore as ExpandMoreIcon,
  ExpandLess as ExpandLessIcon,
  Download as DownloadIcon,
  ListAlt as AllTransactionsIcon,
  ShoppingCart as B2cIcon,
  FilterList as FilterIcon,
} from '@mui/icons-material';
import { toast } from 'react-hot-toast';
import { taggingAPI, reconciliationAPI } from '../../services/api';
import { buildSectionedCsv, downloadCsvFromString } from '../../utils/csv';
import { getReturnPeriodRangeParams } from '../../utils/returnPeriodRange';

// ========================
// Utility Functions
// ========================

const formatCurrency = (value) => {
  const num = parseFloat(value);
  if (value === null || value === undefined || isNaN(num)) return '₹0';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(num);
};

const formatTax = (value) => {
  const num = parseFloat(value);
  if (value === null || value === undefined || isNaN(num)) return '₹0';
  return formatCurrency(num);
};

const formatDate = (date) => {
  if (!date) return '-';
  try {
    return new Date(date).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: '2-digit',
    });
  } catch {
    return '-';
  }
};

// Format return period as MMM-YYYY (e.g., Apr-2024)

// Helper to parse date for comparison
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

// Split date-only mismatches to promote them to matched (like PurchaseReconciliation does)
const splitDateOnlyMismatches = (mismatched = [], gstKey = 'gstr2b') => {
  const promoted = [];
  const remaining = [];
  const isDateDiff = (diff) => ['Invoice Date', 'Invoice vs Book Date'].includes(diff.field);
  mismatched.forEach((item) => {
    const differences = Array.isArray(item.differences) ? item.differences : [];
    const dateDiff = differences.find((diff) => isDateDiff(diff));
    const otherDiffs = differences.filter((diff) => !isDateDiff(diff));
    if (dateDiff && otherDiffs.length === 0) {
      const gstrDate = dateDiff[gstKey] || item[gstKey]?.invoice_date || null;
      const booksDate = dateDiff.books || item.books?.invoice_date || null;
      const varianceDays = diffDays(toDateOnly(gstrDate), toDateOnly(booksDate));
      promoted.push({
        ...item,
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
const formatReturnPeriod = (period) => {
  if (!period) return '-';
  try {
    const monthNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    // Handle MMYYYY format (e.g., "042024")
    if (/^\d{6}$/.test(period)) {
      const month = parseInt(period.substring(0, 2));
      const year = period.substring(4); // Last 2 digits
      if (month >= 1 && month <= 12) {
        return `${monthNames[month - 1]}${year}`;
      }
    }
    // Handle MM-YYYY or MM/YYYY format
    if (/^\d{2}[-\/]\d{4}$/.test(period)) {
      const parts = period.split(/[-\/]/);
      const month = parseInt(parts[0]);
      const year = parts[1].substring(2); // Last 2 digits
      if (month >= 1 && month <= 12) {
        return `${monthNames[month - 1]}${year}`;
      }
    }
    return period;
  } catch {
    return period || '-';
  }
};

// Check if a record matches (values are equal within tolerance)
const isMatched = (item, type) => {
  if (type === 'sales' && item?.action_bucket) {
    return item.action_bucket === 'matched';
  }
  const prefix = type === 'einvoice' ? 'einvoice' : (type === 'sales' ? 'gstr1' : 'gstr2b');
  
  if (item[`${prefix}_taxable`] !== undefined && item.books_taxable !== undefined) {
    const taxDiff = Math.abs((parseFloat(item[`${prefix}_taxable`]) || 0) - (parseFloat(item.books_taxable) || 0));
    const igstDiff = Math.abs((parseFloat(item[`${prefix}_igst`]) || 0) - (parseFloat(item.books_igst) || 0));
    const cgstDiff = Math.abs((parseFloat(item[`${prefix}_cgst`]) || 0) - (parseFloat(item.books_cgst) || 0));
    const sgstDiff = Math.abs((parseFloat(item[`${prefix}_sgst`]) || 0) - (parseFloat(item.books_sgst) || 0));
    const cessDiff = Math.abs((parseFloat(item[`${prefix}_cess`]) || 0) - (parseFloat(item.books_cess) || 0));
    return (taxDiff + igstDiff + cgstDiff + sgstDiff + cessDiff) <= 1;
  }
  return true;
};

const formatDiffValue = (val1, val2) => {
  const v1 = parseFloat(val1) || 0;
  const v2 = parseFloat(val2) || 0;
  const diff = v1 - v2;
  if (Math.abs(diff) < 0.5) return null;
  const absFormatted = formatCurrency(Math.abs(diff)).replace('₹', '');
  const color = diff > 0 ? '#ef4444' : '#22c55e';
  const symbol = diff > 0 ? '+' : '-';
  return { text: `${symbol}${absFormatted}`, color };
};

const matchesSearch = (record, query) => {
  if (!query) return true;
  const lower = query.toLowerCase();
  const searchFields = [
    record.invoice_number,
    record.gstr1_invoice,
    record.einvoice_invoice,
    record.gstr2b_invoice,
    record.books_invoice,
    record.receiver_gstin,
    record.customer_gstin,
    record.supplier_gstin,
    record.gstr1_gstin,
    record.einvoice_gstin,
    record.gstr2b_gstin,
    record.books_gstin,
    record.receiver_name,
    record.customer_name,
    record.supplier_name,
    record.gstr1_party,
    record.einvoice_party,
    record.gstr2b_party,
    record.books_party,
    String(record.einvoice_taxable || ''),
    String(record.taxable_value || ''),
    record.return_period,
  ];
  return searchFields.some(f => f?.toLowerCase().includes(lower));
};

// Sorting helper
const sortRecords = (records, sortConfig) => {
  if (!sortConfig.key) return records;
  
  return [...records].sort((a, b) => {
    let aVal = a[sortConfig.key];
    let bVal = b[sortConfig.key];
    
    // Handle numeric values
    if (sortConfig.key.includes('taxable') || sortConfig.key.includes('igst') || 
        sortConfig.key.includes('cgst') || sortConfig.key.includes('sgst') ||
        sortConfig.key.includes('value') || sortConfig.key.includes('tax')) {
      aVal = parseFloat(aVal) || 0;
      bVal = parseFloat(bVal) || 0;
    }
    
    // Handle dates
    if (sortConfig.key.includes('date')) {
      aVal = new Date(aVal || 0).getTime();
      bVal = new Date(bVal || 0).getTime();
    }
    
    // Handle strings
    if (typeof aVal === 'string') aVal = aVal.toLowerCase();
    if (typeof bVal === 'string') bVal = bVal.toLowerCase();
    
    if (aVal < bVal) return sortConfig.direction === 'asc' ? -1 : 1;
    if (aVal > bVal) return sortConfig.direction === 'asc' ? 1 : -1;
    return 0;
  });
};

// ========================
// Memoized Components
// ========================

const SummaryCard = memo(({ icon: Icon, title, value, subtitle, color, onClick, active }) => (
  <Box
    onClick={onClick}
    sx={{
      flex: '1 1 140px',
      minWidth: 130,
      maxWidth: 180,
      p: 1.5,
      borderRadius: 2.5,
      background: `linear-gradient(135deg, ${color}15 0%, ${color}08 100%)`,
      border: `2px solid ${active ? color : `${color}30`}`,
      cursor: onClick ? 'pointer' : 'default',
      transition: 'all 0.2s ease',
      transform: active ? 'scale(1.02)' : 'scale(1)',
      boxShadow: active ? `0 4px 12px ${color}25` : 'none',
      '&:hover': onClick ? {
        transform: 'scale(1.02)',
        boxShadow: `0 4px 12px ${color}25`,
        borderColor: color,
      } : {},
    }}
  >
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
      <Box
        sx={{
          p: 0.5,
          borderRadius: 1.5,
          background: `linear-gradient(135deg, ${color} 0%, ${color}dd 100%)`,
          display: 'flex',
          boxShadow: `0 2px 8px ${color}40`,
        }}
      >
        <Icon sx={{ fontSize: 14, color: 'white' }} />
      </Box>
      <Typography fontSize="0.7rem" color="text.secondary" fontWeight={500}>
        {title}
      </Typography>
    </Box>
    <Typography fontSize="1.25rem" fontWeight={700} color={color}>
      {typeof value === 'number' ? value.toLocaleString() : value}
    </Typography>
    {subtitle && (
      <Typography fontSize="0.65rem" color="text.secondary" sx={{ mt: 0.25 }}>
        {subtitle}
      </Typography>
    )}
  </Box>
));

SummaryCard.displayName = 'SummaryCard';

const DiffChip = memo(({ gstValue, booksValue }) => {
  const diff = formatDiffValue(gstValue, booksValue);
  if (!diff) return <Typography fontSize="0.7rem" color="text.disabled">-</Typography>;
  
  return (
    <Chip
      label={diff.text}
      size="small"
      sx={{
        height: 18,
        fontSize: '0.6rem',
        fontWeight: 600,
        bgcolor: `${diff.color}15`,
        color: diff.color,
        border: `1px solid ${diff.color}30`,
      }}
    />
  );
});

DiffChip.displayName = 'DiffChip';

const StatusBadge = memo(({ status, score, isConfirmed }) => {
  const configs = {
    matched: { label: 'Matched', color: '#10b981', icon: MatchedIcon },
    matched_amended: { label: 'Matched - Amended', color: '#0f766e', icon: MatchedIcon },
    mismatched: { label: 'Mismatched', color: '#f59e0b', icon: MismatchedIcon },
    need_amendment: { label: 'Need Amendment', color: '#f59e0b', icon: MismatchedIcon },
    need_further_amendment: { label: 'Need Further Amendment', color: '#f97316', icon: MismatchedIcon },
    classification_issue: { label: 'Classification Issue', color: '#d97706', icon: MismatchedIcon },
    invoice_to_add: { label: 'Invoice to be Added', color: '#ef4444', icon: MissingOutIcon },
    delete_from_gstr1: { label: 'Delete / Amend', color: '#0ea5e9', icon: MissingInIcon },
    review_required: { label: 'Review Required', color: '#64748b', icon: PendingIcon },
    pending: { label: 'Pending', color: '#6366f1', icon: PendingIcon },
    manual: { label: 'Manual', color: '#8b5cf6', icon: LinkIcon },
  };
  
  const config = configs[status] || configs.matched;
  const Icon = config.icon;
  
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
      <Chip
        icon={<Icon sx={{ fontSize: '12px !important' }} />}
        label={
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            <span>{config.label}</span>
            {score && <span style={{ opacity: 0.7 }}>({score}%)</span>}
          </Box>
        }
        size="small"
        sx={{
          height: 22,
          fontSize: '0.65rem',
          fontWeight: 600,
          bgcolor: `${config.color}15`,
          color: config.color,
          border: `1px solid ${config.color}30`,
          '& .MuiChip-icon': { color: config.color },
        }}
      />
      {isConfirmed !== undefined && (
        <Chip
          label={isConfirmed ? 'Confirmed' : 'Unconfirmed'}
          size="small"
          sx={{
            height: 18,
            fontSize: '0.55rem',
            fontWeight: 600,
            bgcolor: isConfirmed ? '#22c55e15' : '#64748b15',
            color: isConfirmed ? '#22c55e' : '#64748b',
          }}
        />
      )}
    </Box>
  );
});

StatusBadge.displayName = 'StatusBadge';

const EmptyState = memo(({ icon: Icon, message, color = '#64748b' }) => (
  <Box 
    sx={{ 
      display: 'flex', 
      flexDirection: 'column', 
      alignItems: 'center', 
      justifyContent: 'center',
      py: 6, 
      px: 3,
    }}
  >
    <Box
      sx={{
        p: 2,
        borderRadius: 3,
        bgcolor: `${color}10`,
        mb: 2,
      }}
    >
      <Icon sx={{ fontSize: 40, color }} />
    </Box>
    <Typography color="text.secondary" fontSize="0.9rem" textAlign="center">
      {message}
    </Typography>
  </Box>
));

EmptyState.displayName = 'EmptyState';

// Sortable Header Cell
const SortableHeaderCell = memo(({ label, sortKey, sortConfig, onSort, align = 'left', sx = {} }) => (
  <TableCell 
    align={align}
    sx={{ 
      fontWeight: 600, 
      fontSize: '0.7rem', 
      bgcolor: '#f8fafc',
      cursor: 'pointer',
      userSelect: 'none',
      ...sx,
    }}
    onClick={() => onSort(sortKey)}
  >
    <TableSortLabel
      active={sortConfig.key === sortKey}
      direction={sortConfig.key === sortKey ? sortConfig.direction : 'asc'}
      sx={{ '& .MuiTableSortLabel-icon': { fontSize: '0.8rem' } }}
    >
      {label}
    </TableSortLabel>
  </TableCell>
));

SortableHeaderCell.displayName = 'SortableHeaderCell';

// ========================
// Main Component
// ========================

const TaggingModal = ({
  open,
  onClose,
  clientId,
  gstinId,
  financialYearId,
  type = 'sales',
  returnPeriod,
  returnPeriodRange,
  onTaggingComplete,
}) => {
  const [activeTab, setActiveTab] = useState(0);
  const [loading, setLoading] = useState(true);
  const [autoTagging, setAutoTagging] = useState(false);
  const [processing, setProcessing] = useState(false);
  
  const [summary, setSummary] = useState(null);
  const [taggedRecords, setTaggedRecords] = useState([]);
  const [untaggedGst, setUntaggedGst] = useState([]);
  const [untaggedBooks, setUntaggedBooks] = useState([]);
  
  const [fullScreen, setFullScreen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchGst, setSearchGst] = useState('');
  const [searchBooks, setSearchBooks] = useState('');
  const [searchManualGlobal, setSearchManualGlobal] = useState('');
  const [expandedSummary, setExpandedSummary] = useState(true);
  
  // Multi-select for manual tagging
  const [selectedGstIds, setSelectedGstIds] = useState([]);
  const [selectedBooksIds, setSelectedBooksIds] = useState([]);
  
  // Sorting state for each tab
  const [sortConfig, setSortConfig] = useState({ key: '', direction: 'asc' });
  
  // All Transactions & B2C state (for sales type only)
  const [allTransactionsData, setAllTransactionsData] = useState([]);
  const [allTransactionsFilter, setAllTransactionsFilter] = useState('all');
  const [allTransactionsSearch, setAllTransactionsSearch] = useState('');
  const [b2cSummary, setB2cSummary] = useState(null);
  const [b2cDetailed, setB2cDetailed] = useState([]);

  const isEinvoice = type === 'einvoice';
  const isSales = type === 'sales' || type === 'einvoice';
  const gstLabel = isEinvoice ? 'E-Invoice' : (isSales ? 'GSTR-1' : 'GSTR-2B');
  const booksLabel = isSales ? 'Sales' : 'Purchases';
  const prefix = isEinvoice ? 'einvoice' : (isSales ? 'gstr1' : 'gstr2b');
  const gstKey = isEinvoice ? 'einvoice' : (isSales ? 'gstr1' : 'gstr2b');
  const missingInGstKey = isEinvoice ? 'missingInEinvoice' : (isSales ? 'missingInGstr1' : 'missingIn2B');
  const totalGstKey = isEinvoice ? 'totalEinvoice' : (isSales ? 'totalGstr1' : 'totalGstr2b');
  
  // Separate tagged records into matched and mismatched
  const { matchedRecords, mismatchedRecords } = useMemo(() => {
    const matched = [];
    const mismatched = [];
    
    taggedRecords.forEach(record => {
      if (isMatched(record, type)) {
        matched.push(record);
      } else {
        mismatched.push(record);
      }
    });
    
    return { matchedRecords: matched, mismatchedRecords: mismatched };
  }, [taggedRecords, type]);
  
  // Filter and sort records
  const filteredMatched = useMemo(() => {
    const filtered = matchedRecords.filter(r => matchesSearch(r, searchQuery));
    return sortRecords(filtered, sortConfig);
  }, [matchedRecords, searchQuery, sortConfig]);
  
  const filteredMismatched = useMemo(() => {
    const filtered = mismatchedRecords.filter(r => matchesSearch(r, searchQuery));
    return sortRecords(filtered, sortConfig);
  }, [mismatchedRecords, searchQuery, sortConfig]);
  
  const filteredUntaggedGst = useMemo(() => {
    let filtered = untaggedGst.filter(r => matchesSearch(r, searchGst));
    if (searchManualGlobal) {
      filtered = filtered.filter(r => matchesSearch(r, searchManualGlobal));
    }
    return sortRecords(filtered, sortConfig);
  }, [untaggedGst, searchGst, searchManualGlobal, sortConfig]);
  
  const filteredUntaggedBooks = useMemo(() => {
    let filtered = untaggedBooks.filter(r => matchesSearch(r, searchBooks));
    if (searchManualGlobal) {
      filtered = filtered.filter(r => matchesSearch(r, searchManualGlobal));
    }
    return sortRecords(filtered, sortConfig);
  }, [untaggedBooks, searchBooks, searchManualGlobal, sortConfig]);

  const stats = useMemo(() => {
    const totalGst = summary?.totalGst || 0;
    const totalBooks = summary?.totalBooks ?? summary?.booksTotal ?? 0;
    const matched = matchedRecords.length;
    const mismatched = mismatchedRecords.length;
    const classificationIssues = taggedRecords.filter((record) => record.action_bucket === 'classification_issue').length;
    const totalTagged = matched + mismatched;
    const missingInGst = untaggedBooks.length;
    const missingInBooks = untaggedGst.length;
    const progressPercent = totalGst > 0 ? Math.round((totalTagged / totalGst) * 100) : 0;
    
    return {
      totalGst,
      totalBooks,
      matched,
      mismatched,
      classificationIssues,
      totalTagged,
      missingInGst,
      missingInBooks,
      progressPercent,
    };
  }, [summary, matchedRecords, mismatchedRecords, taggedRecords, untaggedGst, untaggedBooks]);

  // Build tab configuration - add All Transactions and B2C tabs for sales type
  const tabConfig = useMemo(() => {
    const mismatchLabel = type === 'sales' ? 'Need Amendment' : 'Mismatched';
    const missingGstLabel = type === 'sales' ? 'Invoice to Add' : `Missing in ${gstLabel}`;
    const missingBooksLabel = type === 'sales' ? 'Delete / Amend GSTR-1' : `Missing in ${booksLabel}`;
    const baseTabs = [
      { id: 'matched', label: 'Matched', icon: MatchedIcon, color: '#10b981', count: stats.matched },
      { id: 'mismatched', label: mismatchLabel, icon: MismatchedIcon, color: '#f59e0b', count: stats.mismatched },
      { id: 'missing-gst', label: missingGstLabel, icon: MissingOutIcon, color: '#ef4444', count: stats.missingInGst },
      { id: 'missing-books', label: missingBooksLabel, icon: MissingInIcon, color: '#8b5cf6', count: stats.missingInBooks },
      { id: 'manual', label: 'Manual Tagging', icon: LinkIcon, color: '#6366f1', count: null },
    ];
    
    // Add All Transactions tab for all types
    baseTabs.push({ id: 'all-transactions', label: 'All Transactions', icon: AllTransactionsIcon, color: '#0ea5e9', count: allTransactionsData.length || null });
    
    // Add B2C tab only for sales type (not einvoice)
    if (type === 'sales') {
      baseTabs.push({ id: 'b2c', label: 'B2C Reconciliation', icon: B2cIcon, color: '#ec4899', count: null });
    }
    
    return baseTabs;
  }, [stats, gstLabel, booksLabel, type, allTransactionsData.length]);

  const handleSort = (key) => {
    setSortConfig(prev => ({
      key,
      direction: prev.key === key && prev.direction === 'asc' ? 'desc' : 'asc',
    }));
  };

  // Get selected items for display
  const selectedGstItems = useMemo(() => 
    untaggedGst.filter(item => selectedGstIds.includes(item.id)),
    [untaggedGst, selectedGstIds]
  );
  
  const selectedBooksItems = useMemo(() => 
    untaggedBooks.filter(item => selectedBooksIds.includes(item.id)),
    [untaggedBooks, selectedBooksIds]
  );

  const sumFields = (items, fields) =>
    fields.reduce((acc, f) => acc + items.reduce((s, item) => s + (parseFloat(item[f] || 0) || 0), 0), 0);

  const selectedTotals = useMemo(() => {
    const gstTaxable = sumFields(selectedGstItems, ['taxable_value']);
    const gstTax = sumFields(selectedGstItems, ['igst', 'cgst', 'sgst', 'cess']);
    const gstTotal = sumFields(selectedGstItems, ['invoice_value']) || gstTaxable + gstTax;

    const booksTaxable = sumFields(selectedBooksItems, ['taxable_value']);
    const booksTax = sumFields(selectedBooksItems, ['igst', 'cgst', 'sgst', 'cess']);
    const booksTotal = sumFields(selectedBooksItems, ['invoice_value']) || booksTaxable + booksTax;

    return {
      gst: { taxable: gstTaxable, tax: gstTax, total: gstTotal },
      books: { taxable: booksTaxable, tax: booksTax, total: booksTotal },
      diff: {
        taxable: gstTaxable - booksTaxable,
        tax: gstTax - booksTax,
        total: gstTotal - booksTotal,
      },
    };
  }, [selectedGstItems, selectedBooksItems]);

  const fetchData = useCallback(async () => {
    if (!clientId || !financialYearId) return;
    
    setLoading(true);
    try {
      const params = { financialYearId };
      
      // Add period filtering
      const rangeParams = getReturnPeriodRangeParams(returnPeriodRange);
      if (rangeParams) {
        Object.assign(params, rangeParams);
      } else if (returnPeriod) {
        params.returnPeriod = returnPeriod;
      }
      if (gstinId) {
        params.gstin_id = gstinId;
      }
      
      // Use reconciliation API for consistent counts with the page
      const reconRes = isEinvoice
        ? await reconciliationAPI.getEinvoiceReconciliation(clientId, params)
        : (isSales
          ? await reconciliationAPI.getSalesReconciliation(clientId, params)
          : await reconciliationAPI.getPurchaseReconciliation(clientId, params));
      
      const reconData = reconRes.data.data;
      
      // Transform matched/mismatched records to taggedRecords format
      const booksKey = 'books';
      
      const transformRecord = (item, isMatched) => {
        const gst = item[gstKey];
        const books = item[booksKey];
        return {
          id: gst.id,
          tag_id: item.tag_id,
          [`${prefix}_id`]: gst.id,
          [`books_${isSales ? 'sales' : 'purchases'}_id`]: books.id,
          [`${prefix}_invoice`]: gst.invoice_number,
          [`${prefix}_date`]: gst.invoice_date,
          [`${prefix}_gstin`]: isSales ? (gst.receiver_gstin || gst.party_gstin) : gst.supplier_gstin,
          [`${prefix}_party`]: isSales ? (gst.receiver_name || gst.party_name || gst.customer_name) : gst.supplier_name,
          [`${prefix}_taxable`]: gst.taxable_value,
          [`${prefix}_igst`]: gst.igst,
          [`${prefix}_cgst`]: gst.cgst,
          [`${prefix}_sgst`]: gst.sgst,
          [`${prefix}_cess`]: gst.cess,
          books_invoice: books.invoice_number,
          books_date: books.invoice_date,
          books_gstin: isSales ? books.customer_gstin : books.supplier_gstin,
          books_party: isSales ? books.customer_name : books.supplier_name,
          books_taxable: books.taxable_value,
          books_igst: books.igst,
          books_cgst: books.cgst,
          books_sgst: books.sgst,
          books_cess: books.cess,
          match_type: item.tag_type || (isMatched ? 'exact' : 'value_mismatch'),
          match_score: isMatched ? 100 : 80,
          is_confirmed: !!item.tag_type,
          return_period: gst.return_period,
          dateMismatch: item.dateMismatch,
          differences: item.differences,
          reconciliation_status: item.reconciliation_status,
          action_bucket: item.action_bucket,
          action_label: item.action_label,
          reason_codes: item.reason_codes || [],
          requires_action: item.requires_action,
        };
      };
      
      // Apply date-only mismatch promotion (same as PurchaseReconciliation page)
      const { promoted, remaining } = type === 'sales'
        ? { promoted: [], remaining: reconData.mismatched || [] }
        : splitDateOnlyMismatches(reconData.mismatched || [], gstKey);
      const allMatched = [...(reconData.matched || []), ...promoted];
      
      const matchedRecords = allMatched.map(item => transformRecord(item, true));
      const mismatchedRecords = remaining.map(item => transformRecord(item, false));
      
      setTaggedRecords([...matchedRecords, ...mismatchedRecords]);
      
      // Use missingInBooks as untaggedGst (GST records with no Books match)
      // Use missingIn2B/missingInGstr1 as untaggedBooks (Books records with no GST match)
      const missingInBooksKey = 'missingInBooks';
      
      setUntaggedGst(reconData[missingInBooksKey] || []);
      setUntaggedBooks(reconData[missingInGstKey] || []);
      
      // Set summary from reconciliation data (with date-only mismatch promotion)
      const promotedCount = promoted.length;
      setSummary({
        totalGst: reconData.summary?.[totalGstKey] || 0,
        totalBooks: reconData.summary?.totalBooks || 0,
        matched: (reconData.summary?.matched || 0) + promotedCount,
        mismatched: Math.max(0, (reconData.summary?.mismatched || 0) - promotedCount),
        missingInGst: reconData.summary?.[missingInGstKey] || 0,
        missingInBooks: reconData.summary?.missingInBooks || 0,
      });
      
      // Load All Transactions data
      try {
        const allRes = isSales 
          ? await taggingAPI.getGstr1BooksAll(clientId, params)
          : await taggingAPI.getGstr2bPurchasesAll(clientId, params);
        setAllTransactionsData(allRes.data.data?.records || []);
      } catch (err) {
        console.warn('Failed to load all transactions:', err);
        setAllTransactionsData([]);
      }
      
      // Load B2C data for sales type only
      if (type === 'sales') {
        try {
          const [b2cSummaryRes, b2cDetailedRes] = await Promise.all([
            taggingAPI.getB2cSummary(clientId, params),
            taggingAPI.getB2cDetailed(clientId, params),
          ]);
          setB2cSummary(b2cSummaryRes.data.data);
          setB2cDetailed(b2cDetailedRes.data.data?.records || []);
        } catch (err) {
          console.warn('Failed to load B2C data:', err);
          setB2cSummary(null);
          setB2cDetailed([]);
        }
      }
      
      // Clear selections
      setSelectedGstIds([]);
      setSelectedBooksIds([]);
      
    } catch (error) {
      console.error('Failed to fetch tagging data:', error);
      toast.error('Failed to load tagging data');
    } finally {
      setLoading(false);
    }
  }, [clientId, gstinId, financialYearId, isSales, isEinvoice, returnPeriod, returnPeriodRange, gstKey, prefix, missingInGstKey, totalGstKey]);

  useEffect(() => {
    if (open && clientId && financialYearId) {
      fetchData();
    }
  }, [open, clientId, financialYearId, fetchData]);

  const handleAutoTag = async () => {
    setAutoTagging(true);
    try {
      const data = { financialYearId };
      
      // Add period filtering
      const rangeParams = getReturnPeriodRangeParams(returnPeriodRange);
      if (rangeParams) {
        Object.assign(data, rangeParams);
      } else if (returnPeriod) {
        data.returnPeriod = returnPeriod;
      }
      if (gstinId) {
        data.gstin_id = gstinId;
      }
      const autoTagApi = isEinvoice
        ? taggingAPI.autoTagEinvoiceToBooks
        : (isSales ? taggingAPI.autoTagGstr1ToBooks : taggingAPI.autoTagGstr2bToPurchases);
      const result = await autoTagApi(clientId, data);
      
      const { exactMatches, partialMatches, unmatched } = result.data.data;
      toast.success(
        `Auto-tagged: ${exactMatches} exact, ${partialMatches} partial matches. ${unmatched} unmatched.`,
        { duration: 4000 }
      );
      
      await fetchData();
      onTaggingComplete?.();
    } catch (error) {
      console.error('Auto-tag error:', error);
      toast.error('Auto-tagging failed: ' + (error.response?.data?.message || error.message));
    } finally {
      setAutoTagging(false);
    }
  };

  const handleExportAll = () => {
    const hasData = filteredMatched.length || filteredMismatched.length || filteredUntaggedBooks.length || filteredUntaggedGst.length;
    if (!hasData) {
      toast.error('No data to export');
      return;
    }

    const sanitize = (value) => String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');

    const getStatusLabel = (item) => {
      if (item.action_label) return item.action_label;
      if (item.match_type === 'manual') return 'Manual';
      return isMatched(item, type) ? 'Matched' : 'Mismatched';
    };

    const taggedColumns = [
      { id: 'status', label: 'Status', exportValue: (row) => getStatusLabel(row) },
      { id: 'gst_invoice', label: `${gstLabel} Invoice`, exportValue: (row) => row[`${prefix}_invoice`] || row.invoice_number || '' },
      { id: 'books_invoice', label: `${booksLabel} Invoice`, exportValue: (row) => row.books_invoice || row.invoice_number || '' },
      { id: 'gst_date', label: `${gstLabel} Date`, exportValue: (row) => formatDate(row[`${prefix}_date`]) },
      { id: 'books_date', label: `${booksLabel} Date`, exportValue: (row) => formatDate(row.books_date) },
      { id: 'gst_gstin', label: `${gstLabel} GSTIN`, exportValue: (row) => row[`${prefix}_gstin`] || row.receiver_gstin || row.supplier_gstin || '' },
      { id: 'gst_party', label: `${gstLabel} Party`, exportValue: (row) => row[`${prefix}_party`] || row.receiver_name || row.supplier_name || '' },
      { id: 'gst_taxable', label: `${gstLabel} Taxable`, exportValue: (row) => parseFloat(row[`${prefix}_taxable`]) || 0 },
      { id: 'books_taxable', label: `${booksLabel} Taxable`, exportValue: (row) => parseFloat(row.books_taxable) || 0 },
      { id: 'gst_tax', label: `${gstLabel} Tax`, exportValue: (row) => (parseFloat(row[`${prefix}_igst`]) || 0) + (parseFloat(row[`${prefix}_cgst`]) || 0) + (parseFloat(row[`${prefix}_sgst`]) || 0) + (parseFloat(row[`${prefix}_cess`]) || 0) },
      { id: 'books_tax', label: `${booksLabel} Tax`, exportValue: (row) => (parseFloat(row.books_igst) || 0) + (parseFloat(row.books_cgst) || 0) + (parseFloat(row.books_sgst) || 0) + (parseFloat(row.books_cess) || 0) },
      { id: 'taxable_diff', label: 'Taxable Diff', exportValue: (row) => (parseFloat(row[`${prefix}_taxable`]) || 0) - (parseFloat(row.books_taxable) || 0) },
      { id: 'match_score', label: 'Match %', exportValue: (row) => row.match_score ?? '' },
      { id: 'confirmed', label: 'Confirmed', exportValue: (row) => row.is_confirmed ? 'Yes' : 'No' },
      { id: 'return_period', label: 'Return Period', exportValue: (row) => formatReturnPeriod(row.return_period) },
    ];

    const untaggedColumns = [
      { id: 'invoice_number', label: 'Invoice No', exportValue: (row) => row.invoice_number || '' },
      { id: 'invoice_date', label: 'Date', exportValue: (row) => formatDate(row.invoice_date) },
      { id: 'return_period', label: 'Return Period', exportValue: (row) => formatReturnPeriod(row.return_period) },
      { id: 'gstin', label: 'GSTIN', exportValue: (row) => row.customer_gstin || row.supplier_gstin || row.receiver_gstin || '' },
      { id: 'party', label: 'Party', exportValue: (row) => row.customer_name || row.supplier_name || row.receiver_name || '' },
      { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => parseFloat(row.taxable_value) || 0 },
      { id: 'igst', label: 'IGST', exportValue: (row) => parseFloat(row.igst) || 0 },
      { id: 'cgst', label: 'CGST', exportValue: (row) => parseFloat(row.cgst) || 0 },
      { id: 'sgst', label: 'SGST', exportValue: (row) => parseFloat(row.sgst) || 0 },
      { id: 'total_tax', label: 'Total Tax', exportValue: (row) => (parseFloat(row.igst) || 0) + (parseFloat(row.cgst) || 0) + (parseFloat(row.sgst) || 0) + (parseFloat(row.cess) || 0) },
    ];

    const sections = [
      { title: `${gstLabel} vs ${booksLabel} - Matched`, rows: filteredMatched, columns: taggedColumns },
      { title: `${gstLabel} vs ${booksLabel} - Mismatched`, rows: filteredMismatched, columns: taggedColumns },
      { title: `Missing in ${gstLabel}`, rows: filteredUntaggedBooks, columns: untaggedColumns },
      { title: `Missing in ${booksLabel}`, rows: filteredUntaggedGst, columns: untaggedColumns },
    ];

    const csvString = buildSectionedCsv(sections);
    const periodLabel = returnPeriodRange?.from && returnPeriodRange?.to
      ? `${returnPeriodRange.from}_to_${returnPeriodRange.to}`
      : (returnPeriod || 'all');
    const fileLabel = sanitize(`${gstLabel}_vs_${booksLabel}`);
    const fileName = `tagging_${fileLabel}_${sanitize(periodLabel)}.csv`;
    downloadCsvFromString(fileName, csvString);
  };

  const handleConfirmTag = async (tag) => {
    setProcessing(true);
    try {
      const api = isEinvoice
        ? taggingAPI.confirmEinvoiceBooksTag
        : (isSales ? taggingAPI.confirmGstr1BooksTag : taggingAPI.confirmGstr2bPurchasesTag);
      const tagId = tag.tag_id || tag.id;
      await api(tagId, { confirm: true });
      toast.success('Tag confirmed');
      await fetchData();
      onTaggingComplete?.();
    } catch (error) {
      toast.error('Failed to confirm tag');
    } finally {
      setProcessing(false);
    }
  };

  const handleUntag = async (tag) => {
    setProcessing(true);
    try {
      const api = isEinvoice
        ? taggingAPI.untagEinvoiceBooks
        : (isSales ? taggingAPI.untagGstr1Books : taggingAPI.untagGstr2bPurchases);
      const tagId = tag.tag_id || tag.id;
      if (!tag.tag_id) {
        toast.error('This row is an automatic reconciliation match, not a saved tag.');
        return;
      }
      await api(tagId);
      toast.success('Untagged successfully');
      await fetchData();
      onTaggingComplete?.();
    } catch (error) {
      toast.error('Failed to untag');
    } finally {
      setProcessing(false);
    }
  };

  // Multi-invoice manual tagging
  const handleManualTag = async () => {
    if (selectedGstIds.length === 0 || selectedBooksIds.length === 0) {
      toast.error('Please select at least one transaction from each side');
      return;
    }
    if (isEinvoice && (selectedGstIds.length !== 1 || selectedBooksIds.length !== 1)) {
      toast.error('E-Invoice tagging supports one E-Invoice against one Books transaction only');
      return;
    }

    setProcessing(true);
    try {
      // Create tags for each combination (many-to-many)
      const promises = [];
      
      for (const gstId of selectedGstIds) {
        for (const booksId of selectedBooksIds) {
          const data = {
            clientId,
            financialYearId,
            gstinId,
            ...(isEinvoice
              ? { einvoiceId: gstId, booksSalesId: booksId }
              : (isSales
                ? { gstr1Id: gstId, booksSalesId: booksId }
                : { gstr2bId: gstId, booksPurchasesId: booksId }
              )
            ),
          };
          
          const api = isEinvoice
            ? taggingAPI.manualTagEinvoiceBooks
            : (isSales ? taggingAPI.manualTagGstr1Books : taggingAPI.manualTagGstr2bPurchases);
          promises.push(api(data));
        }
      }
      
      await Promise.all(promises);
      
      const totalLinks = selectedGstIds.length * selectedBooksIds.length;
      toast.success(`${totalLinks} transaction link(s) created successfully`);
      
      setSelectedGstIds([]);
      setSelectedBooksIds([]);
      await fetchData();
      onTaggingComplete?.();
    } catch (error) {
      toast.error('Failed to create tag: ' + (error.response?.data?.message || error.message));
    } finally {
      setProcessing(false);
    }
  };

  // Toggle selection for GST
  const toggleGstSelection = (id) => {
    setSelectedGstIds(prev => 
      prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
    );
  };

  // Toggle selection for Books
  const toggleBooksSelection = (id) => {
    setSelectedBooksIds(prev => 
      prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
    );
  };

  // Clear all selections
  const clearSelections = () => {
    setSelectedGstIds([]);
    setSelectedBooksIds([]);
  };

  if (!open) return null;

  // Render tagged row with full details
  const renderTaggedRow = (item, showDiff = false) => {
    const gstInvoice = item[`${prefix}_invoice`] || item.invoice_number;
    const booksInvoice = item.books_invoice || item.invoice_number;
    const gstGstin = item[`${prefix}_gstin`] || item.receiver_gstin || item.supplier_gstin || '-';
    const booksGstin = item.books_gstin || item.customer_gstin || item.supplier_gstin || '-';
    const gstParty = item[`${prefix}_party`] || item.receiver_name || item.supplier_name || '-';
    const booksParty = item.books_party || item.customer_name || item.supplier_name || '-';
    const gstTaxable = parseFloat(item[`${prefix}_taxable`]) || 0;
    const booksTaxable = parseFloat(item.books_taxable) || 0;
    const gstIgst = parseFloat(item[`${prefix}_igst`]) || 0;
    const gstCgst = parseFloat(item[`${prefix}_cgst`]) || 0;
    const gstSgst = parseFloat(item[`${prefix}_sgst`]) || 0;
    const gstCess = parseFloat(item[`${prefix}_cess`]) || 0;
    const booksIgst = parseFloat(item.books_igst) || 0;
    const booksCgst = parseFloat(item.books_cgst) || 0;
    const booksSgst = parseFloat(item.books_sgst) || 0;
    const booksCess = parseFloat(item.books_cess) || 0;
    
    const matched = isMatched(item, type);
    const status = item.reconciliation_status || (item.match_type === 'manual' ? 'manual' : (matched ? 'matched' : 'mismatched'));

    return (
      <TableRow key={item.id} hover sx={{ '& td': { py: 0.5, whiteSpace: 'nowrap' } }}>
        <TableCell>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            <StatusBadge status={status} score={item.match_score} isConfirmed={item.is_confirmed} />
            {item.action_label && !['matched', 'matched_amended'].includes(status) && (
              <Tooltip title={(item.reason_codes || []).join(', ') || item.action_label}>
                <Chip
                  label={item.action_label}
                  size="small"
                  sx={{
                    height: 20,
                    fontSize: '0.58rem',
                    fontWeight: 700,
                    bgcolor: '#f59e0b15',
                    color: '#b45309',
                    border: '1px solid #f59e0b30',
                    maxWidth: 150,
                  }}
                />
              </Tooltip>
            )}
            {item.dateMismatch && (
              <Tooltip
                arrow
                placement="top"
                title={
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                    <Typography variant="caption" fontWeight={600}>Date mismatch</Typography>
                    <Typography variant="caption">
                      {gstLabel} Date: {formatDate(item.dateMismatch.gstrDate)}
                    </Typography>
                    <Typography variant="caption">
                      {booksLabel} Date: {formatDate(item.dateMismatch.booksDate)}
                    </Typography>
                    <Typography variant="caption">
                      Variance: {item.dateMismatch.varianceDays == null ? '-' : `${Math.abs(item.dateMismatch.varianceDays)} day(s)`}
                    </Typography>
                  </Box>
                }
              >
                <Box sx={{ display: 'inline-flex', alignItems: 'center' }}>
                  <MismatchedIcon color="warning" fontSize="small" />
                </Box>
              </Tooltip>
            )}
          </Box>
        </TableCell>
        <TableCell>
          <Typography fontSize="0.7rem" fontWeight={500} sx={{ fontFamily: 'monospace' }}>{gstInvoice || '-'}</Typography>
        </TableCell>
        <TableCell>
          <Typography fontSize="0.7rem" fontWeight={500} sx={{ fontFamily: 'monospace' }}>{booksInvoice || '-'}</Typography>
        </TableCell>
        <TableCell>
          <Tooltip title={gstGstin}><Typography fontSize="0.65rem" noWrap sx={{ maxWidth: 100, fontFamily: 'monospace' }}>{gstGstin}</Typography></Tooltip>
        </TableCell>
        <TableCell>
          <Tooltip title={gstParty}><Typography fontSize="0.7rem" noWrap sx={{ maxWidth: 120 }}>{gstParty}</Typography></Tooltip>
        </TableCell>
        <TableCell align="right"><Typography fontSize="0.7rem" fontWeight={500}>{formatCurrency(gstTaxable)}</Typography></TableCell>
        <TableCell align="right"><Typography fontSize="0.7rem" fontWeight={500}>{formatCurrency(booksTaxable)}</Typography></TableCell>
        <TableCell align="right"><Typography fontSize="0.65rem">{formatTax(gstIgst + gstCgst + gstSgst + gstCess)}</Typography></TableCell>
        <TableCell align="right"><Typography fontSize="0.65rem">{formatTax(booksIgst + booksCgst + booksSgst + booksCess)}</Typography></TableCell>
        {showDiff && (
          <TableCell align="center"><DiffChip gstValue={gstTaxable} booksValue={booksTaxable} /></TableCell>
        )}
        <TableCell>
          <Box sx={{ display: 'flex', gap: 0.5 }}>
            {item.tag_id && !item.is_confirmed && item.match_type !== 'exact' && (
              <Tooltip title="Confirm">
                <IconButton size="small" onClick={() => handleConfirmTag(item)}
                  sx={{ bgcolor: '#10b98115', color: '#10b981', '&:hover': { bgcolor: '#10b98125' } }}>
                  <DoneIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
            {item.tag_id && (
              <Tooltip title="Untag">
                <IconButton size="small" onClick={() => handleUntag(item)}
                  sx={{ bgcolor: '#ef444415', color: '#ef4444', '&:hover': { bgcolor: '#ef444425' } }}>
                  <UnlinkIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
          </Box>
        </TableCell>
      </TableRow>
    );
  };

  // Render untagged row with return period
  const renderUntaggedRow = (item, showReturnPeriod = false, headerBgColor = '#f8fafc') => {
    const gstin = item.customer_gstin || item.supplier_gstin || item.receiver_gstin || '-';
    const party = item.customer_name || item.supplier_name || item.receiver_name || '-';
    const taxable = parseFloat(item.taxable_value) || 0;
    const igst = parseFloat(item.igst) || 0;
    const cgst = parseFloat(item.cgst) || 0;
    const sgst = parseFloat(item.sgst) || 0;
    const cess = parseFloat(item.cess) || 0;

    return (
      <TableRow key={item.id} hover sx={{ '& td': { py: 0.5, whiteSpace: 'nowrap' } }}>
        <TableCell><Typography fontSize="0.7rem" fontWeight={500} sx={{ fontFamily: 'monospace' }}>{item.invoice_number || '-'}</Typography></TableCell>
        <TableCell><Typography fontSize="0.65rem" color="text.secondary">{formatDate(item.invoice_date)}</Typography></TableCell>
        {showReturnPeriod && (
          <TableCell><Typography fontSize="0.65rem" color="text.secondary">{formatReturnPeriod(item.return_period)}</Typography></TableCell>
        )}
        <TableCell><Tooltip title={gstin}><Typography fontSize="0.65rem" noWrap sx={{ maxWidth: 100, fontFamily: 'monospace' }}>{gstin}</Typography></Tooltip></TableCell>
        <TableCell><Tooltip title={party}><Typography fontSize="0.7rem" noWrap sx={{ maxWidth: 120 }}>{party}</Typography></Tooltip></TableCell>
        <TableCell align="right"><Typography fontSize="0.7rem" fontWeight={500}>{formatCurrency(taxable)}</Typography></TableCell>
        <TableCell align="right"><Typography fontSize="0.65rem">{formatTax(igst)}</Typography></TableCell>
        <TableCell align="right"><Typography fontSize="0.65rem">{formatTax(cgst)}</Typography></TableCell>
        <TableCell align="right"><Typography fontSize="0.65rem">{formatTax(sgst)}</Typography></TableCell>
        <TableCell align="right"><Typography fontSize="0.65rem" fontWeight={500}>{formatTax(igst + cgst + sgst + cess)}</Typography></TableCell>
        {type === 'sales' && (
          <TableCell>
            <StatusBadge status={item.reconciliation_status || 'review_required'} />
          </TableCell>
        )}
      </TableRow>
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth={fullScreen ? false : 'xl'}
      fullWidth={!fullScreen}
      fullScreen={fullScreen}
      TransitionComponent={Fade}
      PaperProps={{
        sx: {
          borderRadius: fullScreen ? 0 : 3,
          height: fullScreen ? '100vh' : '95vh',
          maxHeight: fullScreen ? '100vh' : '95vh',
          overflow: 'hidden',
        },
      }}
    >
      {/* Header */}
      <DialogTitle
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
          color: 'white',
          py: 1.5,
          px: 2,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Box sx={{ p: 1, borderRadius: 2, bgcolor: 'rgba(255,255,255,0.2)', display: 'flex' }}>
            <TagIcon sx={{ fontSize: 24 }} />
          </Box>
          <Box>
            <Typography variant="h6" fontWeight={700} fontSize="1.1rem">Transaction Tagging</Typography>
            <Typography variant="body2" sx={{ opacity: 0.9 }} fontSize="0.75rem">{gstLabel} vs {booksLabel} Reconciliation</Typography>
          </Box>
        </Box>
        
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Button
            variant="contained"
            size="small"
            startIcon={<DownloadIcon />}
            onClick={handleExportAll}
            disabled={loading || processing}
            sx={{
              borderRadius: 2,
              textTransform: 'none',
              fontWeight: 600,
              bgcolor: 'rgba(255,255,255,0.2)',
              backdropFilter: 'blur(10px)',
              '&:hover': { bgcolor: 'rgba(255,255,255,0.3)' },
              '&:disabled': { bgcolor: 'rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.5)' },
            }}
          >
            Export CSV
          </Button>
          <Button
            variant="contained"
            size="small"
            startIcon={autoTagging ? <CircularProgress size={14} color="inherit" /> : <AutoTagIcon />}
            onClick={handleAutoTag}
            disabled={autoTagging || processing}
            sx={{
              borderRadius: 2,
              textTransform: 'none',
              fontWeight: 600,
              bgcolor: 'rgba(255,255,255,0.2)',
              backdropFilter: 'blur(10px)',
              '&:hover': { bgcolor: 'rgba(255,255,255,0.3)' },
              '&:disabled': { bgcolor: 'rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.5)' },
            }}
          >
            {autoTagging ? 'Processing...' : 'Run Auto-Tag'}
          </Button>
          
          <Tooltip title="Refresh Data">
            <IconButton 
              size="small" 
              onClick={fetchData}
              disabled={loading || processing}
              sx={{ color: 'white', '&:hover': { bgcolor: 'rgba(255,255,255,0.1)' } }}
            >
              <RefreshIcon />
            </IconButton>
          </Tooltip>
          
          <Tooltip title={fullScreen ? 'Exit Fullscreen' : 'Fullscreen'}>
            <IconButton 
              size="small" 
              onClick={() => setFullScreen(!fullScreen)}
              sx={{ color: 'white', '&:hover': { bgcolor: 'rgba(255,255,255,0.1)' } }}
            >
              {fullScreen ? <CloseFullscreenIcon /> : <OpenInFullIcon />}
            </IconButton>
          </Tooltip>
          
          <IconButton 
            size="small" 
            onClick={onClose}
            sx={{ color: 'white', '&:hover': { bgcolor: 'rgba(255,255,255,0.1)' } }}
          >
            <CloseIcon />
          </IconButton>
        </Box>
      </DialogTitle>

      <DialogContent sx={{ p: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {loading ? (
          <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <CircularProgress size={40} />
          </Box>
        ) : (
          <>
            {/* Summary Section */}
            <Collapse in={expandedSummary && !fullScreen}>
              <Box sx={{ p: 2, bgcolor: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                <Box sx={{ display: 'flex', gap: 1.5, mb: 2, flexWrap: 'wrap' }}>
                  <SummaryCard icon={TrendingUpIcon} title={`Total ${gstLabel}`} value={stats.totalGst} color="#6366f1" />
                  <SummaryCard icon={MatchedIcon} title="Matched" value={stats.matched} subtitle="Values matching" color="#10b981" onClick={() => setActiveTab(0)} active={activeTab === 0} />
                  <SummaryCard icon={MismatchedIcon} title={type === 'sales' ? 'Need Amendment' : 'Mismatched'} value={stats.mismatched} subtitle={type === 'sales' ? 'Tagged action items' : 'Value differences'} color="#f59e0b" onClick={() => setActiveTab(1)} active={activeTab === 1} />
                  <SummaryCard icon={MissingOutIcon} title={type === 'sales' ? 'Invoice to Add' : `Missing in ${gstLabel}`} value={stats.missingInGst} color="#ef4444" onClick={() => setActiveTab(2)} active={activeTab === 2} />
                  <SummaryCard icon={MissingInIcon} title={type === 'sales' ? 'Delete / Amend' : `Missing in ${booksLabel}`} value={stats.missingInBooks} color="#8b5cf6" onClick={() => setActiveTab(3)} active={activeTab === 3} />
                </Box>
                
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                  <Box sx={{ flex: 1 }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                      <Typography fontSize="0.75rem" fontWeight={600} color="text.secondary">Tagging Progress</Typography>
                      <Typography fontSize="0.75rem" fontWeight={700} color="#6366f1">{stats.progressPercent}% ({stats.totalTagged}/{stats.totalGst})</Typography>
                    </Box>
                    <LinearProgress
                      variant="determinate"
                      value={stats.progressPercent}
                      sx={{
                        height: 8,
                        borderRadius: 4,
                        bgcolor: '#e2e8f0',
                        '& .MuiLinearProgress-bar': {
                          borderRadius: 4,
                          background: 'linear-gradient(90deg, #10b981 0%, #22c55e 100%)',
                        },
                      }}
                    />
                  </Box>
                </Box>
              </Box>
            </Collapse>

            <Box 
              sx={{ display: 'flex', justifyContent: 'center', bgcolor: '#f8fafc', borderBottom: '1px solid #e2e8f0', cursor: 'pointer', py: 0.25, '&:hover': { bgcolor: '#f1f5f9' } }}
              onClick={() => setExpandedSummary(!expandedSummary)}
            >
              {expandedSummary ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
            </Box>

            {/* Tabs */}
            <Box sx={{ borderBottom: '1px solid #e2e8f0', bgcolor: 'white', px: 1 }}>
              <Tabs
                value={activeTab}
                onChange={(e, v) => { setActiveTab(v); setSortConfig({ key: '', direction: 'asc' }); }}
                variant="scrollable"
                scrollButtons="auto"
                sx={{
                  minHeight: 44,
                  '& .MuiTab-root': { textTransform: 'none', fontWeight: 600, minHeight: 44, px: 2, fontSize: '0.8rem' },
                  '& .MuiTabs-indicator': { height: 3, borderRadius: '3px 3px 0 0' },
                }}
              >
                {tabConfig.map((tab, idx) => (
                  <Tab
                    key={tab.id}
                    label={
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <tab.icon sx={{ fontSize: 18, color: activeTab === idx ? tab.color : 'text.secondary' }} />
                        <span style={{ marginRight: tab.count !== null ? 8 : 0 }}>{tab.label}</span>
                        {tab.count !== null && (
                          <Badge
                            badgeContent={tab.count}
                            max={9999}
                            sx={{
                              '& .MuiBadge-badge': {
                                fontSize: '0.65rem',
                                height: 18,
                                minWidth: 22,
                                bgcolor: activeTab === idx ? tab.color : '#e2e8f0',
                                color: activeTab === idx ? 'white' : 'text.secondary',
                                position: 'relative',
                                transform: 'none',
                                ml: 0.5,
                              },
                            }}
                          />
                        )}
                      </Box>
                    }
                  />
                ))}
              </Tabs>
            </Box>

            {/* Tab Content */}
            <Box sx={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
              
              {/* Tab 0: Matched */}
              {activeTab === 0 && (
                <Box sx={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                  <Box sx={{ p: 1, borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: 2 }}>
                    <Alert severity="success" sx={{ flex: 1, py: 0.25 }} icon={<MatchedIcon />}>
                      <strong>{stats.matched}</strong> records where {gstLabel} and {booksLabel} values match.
                    </Alert>
                    <TextField
                      size="small"
                      placeholder="Search..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                      sx={{ width: 200, '& .MuiOutlinedInput-root': { borderRadius: 2, height: 32 } }}
                    />
                  </Box>
                  <Box sx={{ flex: 1, overflow: 'auto' }}>
                    {filteredMatched.length === 0 ? (
                      <EmptyState icon={MatchedIcon} message="No matched transactions found" color="#10b981" />
                    ) : (
                      <TableContainer>
                        <Table size="small" stickyHeader>
                          <TableHead>
                            <TableRow>
                              <TableCell sx={{ fontWeight: 600, fontSize: '0.7rem', bgcolor: '#f8fafc' }}>Status</TableCell>
                              <SortableHeaderCell label={`${gstLabel} Invoice`} sortKey={`${prefix}_invoice`} sortConfig={sortConfig} onSort={handleSort} />
                              <SortableHeaderCell label={`${booksLabel} Invoice`} sortKey="books_invoice" sortConfig={sortConfig} onSort={handleSort} />
                              <SortableHeaderCell label="GSTIN" sortKey={`${prefix}_gstin`} sortConfig={sortConfig} onSort={handleSort} />
                              <SortableHeaderCell label="Party Name" sortKey={`${prefix}_party`} sortConfig={sortConfig} onSort={handleSort} />
                              <SortableHeaderCell label={`${gstLabel} Value`} sortKey={`${prefix}_taxable`} sortConfig={sortConfig} onSort={handleSort} align="right" />
                              <SortableHeaderCell label={`${booksLabel} Value`} sortKey="books_taxable" sortConfig={sortConfig} onSort={handleSort} align="right" />
                              <SortableHeaderCell label={`${gstLabel} Tax`} sortKey={`${prefix}_igst`} sortConfig={sortConfig} onSort={handleSort} align="right" />
                              <SortableHeaderCell label={`${booksLabel} Tax`} sortKey="books_igst" sortConfig={sortConfig} onSort={handleSort} align="right" />
                              <TableCell sx={{ fontWeight: 600, fontSize: '0.7rem', bgcolor: '#f8fafc', width: 80 }}>Actions</TableCell>
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {filteredMatched.map(item => renderTaggedRow(item, false))}
                          </TableBody>
                        </Table>
                      </TableContainer>
                    )}
                  </Box>
                </Box>
              )}

              {/* Tab 1: Mismatched */}
              {activeTab === 1 && (
                <Box sx={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                  <Box sx={{ p: 1, borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: 2 }}>
                    <Alert severity="warning" sx={{ flex: 1, py: 0.25 }} icon={<MismatchedIcon />}>
                      <strong>{stats.mismatched}</strong> {type === 'sales' ? 'tagged records requiring amendment or correction.' : 'tagged records with value differences.'}
                    </Alert>
                    <TextField
                      size="small"
                      placeholder="Search..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                      sx={{ width: 200, '& .MuiOutlinedInput-root': { borderRadius: 2, height: 32 } }}
                    />
                  </Box>
                  <Box sx={{ flex: 1, overflow: 'auto' }}>
                    {filteredMismatched.length === 0 ? (
                      <EmptyState icon={MismatchedIcon} message="No mismatched transactions found" color="#f59e0b" />
                    ) : (
                      <TableContainer>
                        <Table size="small" stickyHeader>
                          <TableHead>
                            <TableRow>
                              <TableCell sx={{ fontWeight: 600, fontSize: '0.7rem', bgcolor: '#f8fafc' }}>Status</TableCell>
                              <SortableHeaderCell label={`${gstLabel} Invoice`} sortKey={`${prefix}_invoice`} sortConfig={sortConfig} onSort={handleSort} />
                              <SortableHeaderCell label={`${booksLabel} Invoice`} sortKey="books_invoice" sortConfig={sortConfig} onSort={handleSort} />
                              <SortableHeaderCell label="GSTIN" sortKey={`${prefix}_gstin`} sortConfig={sortConfig} onSort={handleSort} />
                              <SortableHeaderCell label="Party Name" sortKey={`${prefix}_party`} sortConfig={sortConfig} onSort={handleSort} />
                              <SortableHeaderCell label={`${gstLabel} Value`} sortKey={`${prefix}_taxable`} sortConfig={sortConfig} onSort={handleSort} align="right" />
                              <SortableHeaderCell label={`${booksLabel} Value`} sortKey="books_taxable" sortConfig={sortConfig} onSort={handleSort} align="right" />
                              <SortableHeaderCell label={`${gstLabel} Tax`} sortKey={`${prefix}_igst`} sortConfig={sortConfig} onSort={handleSort} align="right" />
                              <SortableHeaderCell label={`${booksLabel} Tax`} sortKey="books_igst" sortConfig={sortConfig} onSort={handleSort} align="right" />
                              <TableCell align="center" sx={{ fontWeight: 600, fontSize: '0.7rem', bgcolor: '#f8fafc' }}>Difference</TableCell>
                              <TableCell sx={{ fontWeight: 600, fontSize: '0.7rem', bgcolor: '#f8fafc', width: 80 }}>Actions</TableCell>
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {filteredMismatched.map(item => renderTaggedRow(item, true))}
                          </TableBody>
                        </Table>
                      </TableContainer>
                    )}
                  </Box>
                </Box>
              )}

              {/* Tab 2: Missing in GST */}
              {activeTab === 2 && (
                <Box sx={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                  <Box sx={{ p: 1, borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: 2 }}>
                    <Alert severity="error" sx={{ flex: 1, py: 0.25 }} icon={<MissingOutIcon />}>
                      <strong>{stats.missingInGst}</strong> {type === 'sales' ? 'Books records to add into GSTR-1.' : `${booksLabel} records not found in ${gstLabel}.`}
                    </Alert>
                    <TextField
                      size="small"
                      placeholder="Search..."
                      value={searchBooks}
                      onChange={(e) => setSearchBooks(e.target.value)}
                      InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                      sx={{ width: 200, '& .MuiOutlinedInput-root': { borderRadius: 2, height: 32 } }}
                    />
                  </Box>
                  <Box sx={{ flex: 1, overflow: 'auto' }}>
                    {filteredUntaggedBooks.length === 0 ? (
                      <EmptyState icon={MissingOutIcon} message={`No ${booksLabel} records missing in ${gstLabel}`} color="#ef4444" />
                    ) : (
                      <TableContainer>
                        <Table size="small" stickyHeader>
                          <TableHead>
                            <TableRow>
                              <SortableHeaderCell label="Invoice #" sortKey="invoice_number" sortConfig={sortConfig} onSort={handleSort} sx={{ bgcolor: '#fef2f2' }} />
                              <SortableHeaderCell label="Date" sortKey="invoice_date" sortConfig={sortConfig} onSort={handleSort} sx={{ bgcolor: '#fef2f2' }} />
                              <SortableHeaderCell label="Return Period" sortKey="return_period" sortConfig={sortConfig} onSort={handleSort} sx={{ bgcolor: '#fef2f2' }} />
                              <SortableHeaderCell label="GSTIN" sortKey="customer_gstin" sortConfig={sortConfig} onSort={handleSort} sx={{ bgcolor: '#fef2f2' }} />
                              <SortableHeaderCell label="Party Name" sortKey="customer_name" sortConfig={sortConfig} onSort={handleSort} sx={{ bgcolor: '#fef2f2' }} />
                              <SortableHeaderCell label="Taxable Value" sortKey="taxable_value" sortConfig={sortConfig} onSort={handleSort} align="right" sx={{ bgcolor: '#fef2f2' }} />
                              <SortableHeaderCell label="IGST" sortKey="igst" sortConfig={sortConfig} onSort={handleSort} align="right" sx={{ bgcolor: '#fef2f2' }} />
                              <SortableHeaderCell label="CGST" sortKey="cgst" sortConfig={sortConfig} onSort={handleSort} align="right" sx={{ bgcolor: '#fef2f2' }} />
                              <SortableHeaderCell label="SGST" sortKey="sgst" sortConfig={sortConfig} onSort={handleSort} align="right" sx={{ bgcolor: '#fef2f2' }} />
                              <SortableHeaderCell label="Total Tax" sortKey="igst" sortConfig={sortConfig} onSort={handleSort} align="right" sx={{ bgcolor: '#fef2f2' }} />
                              {type === 'sales' && <TableCell sx={{ fontWeight: 600, fontSize: '0.7rem', bgcolor: '#fef2f2' }}>Action</TableCell>}
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {filteredUntaggedBooks.map(item => renderUntaggedRow(item, true, '#fef2f2'))}
                          </TableBody>
                        </Table>
                      </TableContainer>
                    )}
                  </Box>
                </Box>
              )}

              {/* Tab 3: Missing in Books */}
              {activeTab === 3 && (
                <Box sx={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                  <Box sx={{ p: 1, borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: 2 }}>
                    <Alert severity="info" sx={{ flex: 1, py: 0.25, bgcolor: '#f5f3ff', '& .MuiAlert-icon': { color: '#8b5cf6' } }} icon={<MissingInIcon />}>
                      <strong>{stats.missingInBooks}</strong> {type === 'sales' ? 'GSTR-1 records to delete, amend, or verify against Books.' : `${gstLabel} records not found in ${booksLabel}.`}
                    </Alert>
                    <TextField
                      size="small"
                      placeholder="Search..."
                      value={searchGst}
                      onChange={(e) => setSearchGst(e.target.value)}
                      InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                      sx={{ width: 200, '& .MuiOutlinedInput-root': { borderRadius: 2, height: 32 } }}
                    />
                  </Box>
                  <Box sx={{ flex: 1, overflow: 'auto' }}>
                    {filteredUntaggedGst.length === 0 ? (
                      <EmptyState icon={MissingInIcon} message={`No ${gstLabel} records missing in ${booksLabel}`} color="#8b5cf6" />
                    ) : (
                      <TableContainer>
                        <Table size="small" stickyHeader>
                          <TableHead>
                            <TableRow>
                              <SortableHeaderCell label="Invoice #" sortKey="invoice_number" sortConfig={sortConfig} onSort={handleSort} sx={{ bgcolor: '#f5f3ff' }} />
                              <SortableHeaderCell label="Date" sortKey="invoice_date" sortConfig={sortConfig} onSort={handleSort} sx={{ bgcolor: '#f5f3ff' }} />
                              <SortableHeaderCell label="Return Period" sortKey="return_period" sortConfig={sortConfig} onSort={handleSort} sx={{ bgcolor: '#f5f3ff' }} />
                              <SortableHeaderCell label="GSTIN" sortKey="receiver_gstin" sortConfig={sortConfig} onSort={handleSort} sx={{ bgcolor: '#f5f3ff' }} />
                              <SortableHeaderCell label="Party Name" sortKey="receiver_name" sortConfig={sortConfig} onSort={handleSort} sx={{ bgcolor: '#f5f3ff' }} />
                              <SortableHeaderCell label="Taxable Value" sortKey="taxable_value" sortConfig={sortConfig} onSort={handleSort} align="right" sx={{ bgcolor: '#f5f3ff' }} />
                              <SortableHeaderCell label="IGST" sortKey="igst" sortConfig={sortConfig} onSort={handleSort} align="right" sx={{ bgcolor: '#f5f3ff' }} />
                              <SortableHeaderCell label="CGST" sortKey="cgst" sortConfig={sortConfig} onSort={handleSort} align="right" sx={{ bgcolor: '#f5f3ff' }} />
                              <SortableHeaderCell label="SGST" sortKey="sgst" sortConfig={sortConfig} onSort={handleSort} align="right" sx={{ bgcolor: '#f5f3ff' }} />
                              <SortableHeaderCell label="Total Tax" sortKey="igst" sortConfig={sortConfig} onSort={handleSort} align="right" sx={{ bgcolor: '#f5f3ff' }} />
                              {type === 'sales' && <TableCell sx={{ fontWeight: 600, fontSize: '0.7rem', bgcolor: '#f5f3ff' }}>Action</TableCell>}
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {filteredUntaggedGst.map(item => renderUntaggedRow(item, true, '#f5f3ff'))}
                          </TableBody>
                        </Table>
                      </TableContainer>
                    )}
                  </Box>
                </Box>
              )}

              {/* Tab 4: Manual Tagging */}
              {activeTab === 4 && (
                <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                  {/* Global Search & Selection Bar */}
                  <Box sx={{ p: 1.5, borderBottom: '1px solid #e2e8f0', background: 'linear-gradient(135deg, #6366f108 0%, #8b5cf608 100%)' }}>
                    {/* Global Search */}
                    <Box sx={{ mb: 1.5, display: 'flex', alignItems: 'center', gap: 2 }}>
                      <TextField
                        size="small"
                        placeholder="Search both GST and Books tables..."
                        value={searchManualGlobal}
                        onChange={(e) => setSearchManualGlobal(e.target.value)}
                        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                        sx={{ flex: 1, maxWidth: 400, '& .MuiOutlinedInput-root': { borderRadius: 2, height: 32, bgcolor: 'white' } }}
                      />
                      <Typography fontSize="0.75rem" color="text.secondary">
                        Multi-select: Select multiple invoices from each side to create many-to-many links
                      </Typography>
                    </Box>
                    
                    {/* Selection Summary */}
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                      <Box sx={{ flex: 1, p: 1, bgcolor: 'white', borderRadius: 2, border: selectedGstIds.length > 0 ? '2px solid #6366f1' : '2px dashed #cbd5e1', minHeight: 40, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.5 }}>
                        {selectedGstIds.length > 0 ? (
                          <>
                            <Chip label={gstLabel} size="small" sx={{ bgcolor: '#6366f115', color: '#6366f1', fontWeight: 600, height: 22 }} />
                            <Typography fontSize="0.8rem" fontWeight={500}>{selectedGstIds.length} selected</Typography>
                            {selectedGstItems.slice(0, 3).map(item => (
                              <Chip key={item.id} label={item.invoice_number} size="small" variant="outlined" sx={{ height: 20, fontSize: '0.65rem' }} onDelete={() => toggleGstSelection(item.id)} />
                            ))}
                            {selectedGstIds.length > 3 && <Typography fontSize="0.7rem" color="text.secondary">+{selectedGstIds.length - 3} more</Typography>}
                          </>
                        ) : (
                          <Typography fontSize="0.8rem" color="text.secondary">Select {gstLabel} records from below →</Typography>
                        )}
                      </Box>

                      <Box
                        sx={{
                          p: 1,
                          borderRadius: 2,
                          bgcolor: selectedGstIds.length > 0 && selectedBooksIds.length > 0 ? '#10b981' : '#e2e8f0',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 0.6,
                          minWidth: 130,
                          justifyContent: 'center',
                          px: 1.25,
                        }}
                      >
                        <LinkIcon sx={{ color: selectedGstIds.length > 0 && selectedBooksIds.length > 0 ? 'white' : '#64748b' }} />
                        <Box sx={{ display: 'flex', flexDirection: 'column', lineHeight: 1 }}>
                          <Typography
                            variant="caption"
                            sx={{
                              color: selectedGstIds.length > 0 && selectedBooksIds.length > 0 ? 'white' : '#64748b',
                              fontWeight: 700,
                              fontSize: '0.7rem',
                              textTransform: 'uppercase',
                              letterSpacing: 0.3,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {selectedGstIds.length > 0 && selectedBooksIds.length > 0
                              ? `Δ ${formatCurrency(selectedTotals.diff.total)}`
                              : 'GST ↔ BOOK'}
                          </Typography>
                        </Box>
                      </Box>

                      <Box sx={{ flex: 1, p: 1, bgcolor: 'white', borderRadius: 2, border: selectedBooksIds.length > 0 ? '2px solid #10b981' : '2px dashed #cbd5e1', minHeight: 40, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.5 }}>
                        {selectedBooksIds.length > 0 ? (
                          <>
                            <Chip label={booksLabel} size="small" sx={{ bgcolor: '#10b98115', color: '#10b981', fontWeight: 600, height: 22 }} />
                            <Typography fontSize="0.8rem" fontWeight={500}>{selectedBooksIds.length} selected</Typography>
                            {selectedBooksItems.slice(0, 3).map(item => (
                              <Chip key={item.id} label={item.invoice_number} size="small" variant="outlined" sx={{ height: 20, fontSize: '0.65rem' }} onDelete={() => toggleBooksSelection(item.id)} />
                            ))}
                            {selectedBooksIds.length > 3 && <Typography fontSize="0.7rem" color="text.secondary">+{selectedBooksIds.length - 3} more</Typography>}
                          </>
                        ) : (
                          <Typography fontSize="0.8rem" color="text.secondary">← Select {booksLabel} records from below</Typography>
                        )}
                      </Box>

                      <Button
                        variant="outlined"
                        size="small"
                        onClick={clearSelections}
                        disabled={selectedGstIds.length === 0 && selectedBooksIds.length === 0}
                        sx={{ borderRadius: 2, textTransform: 'none', minWidth: 'auto' }}
                      >
                        Clear
                      </Button>

                      <Button
                        variant="contained"
                        onClick={handleManualTag}
                        disabled={selectedGstIds.length === 0 || selectedBooksIds.length === 0 || processing}
                        startIcon={processing ? <CircularProgress size={16} color="inherit" /> : <LinkIcon />}
                        sx={{
                          px: 3,
                          borderRadius: 2,
                          textTransform: 'none',
                          fontWeight: 600,
                          background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                          boxShadow: '0 4px 12px rgba(16, 185, 129, 0.3)',
                          '&:hover': { background: 'linear-gradient(135deg, #059669 0%, #047857 100%)' },
                          '&:disabled': { background: '#e2e8f0', boxShadow: 'none' },
                        }}
                      >
                        Link ({selectedGstIds.length} × {selectedBooksIds.length})
                      </Button>
                    </Box>
                  </Box>

                  {/* Two Column Layout */}
                  <Box sx={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
                    {/* GST Column */}
                    <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', borderRight: '1px solid #e2e8f0' }}>
                      <Box sx={{ p: 1, borderBottom: '1px solid #e2e8f0', bgcolor: '#6366f108' }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <Chip label={`${gstLabel} Untagged`} sx={{ bgcolor: '#6366f1', color: 'white', fontWeight: 600 }} />
                          <Typography fontSize="0.75rem" color="text.secondary">{filteredUntaggedGst.length} records</Typography>
                          <Box sx={{ flex: 1 }} />
                          <TextField
                            size="small"
                            placeholder="Search..."
                            value={searchGst}
                            onChange={(e) => setSearchGst(e.target.value)}
                            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                            sx={{ width: 160, '& .MuiOutlinedInput-root': { borderRadius: 2, height: 28, fontSize: '0.75rem' } }}
                          />
                        </Box>
                      </Box>
                      <Box sx={{ flex: 1, overflow: 'auto' }}>
                        {filteredUntaggedGst.length === 0 ? (
                          <EmptyState icon={UntaggedIcon} message={`No untagged ${gstLabel} records`} color="#6366f1" />
                        ) : (
                          <TableContainer>
                            <Table size="small" stickyHeader>
                              <TableHead>
                                <TableRow>
                                  <TableCell padding="checkbox" sx={{ bgcolor: '#f8fafc' }} />
                                  <SortableHeaderCell label="Invoice" sortKey="invoice_number" sortConfig={sortConfig} onSort={handleSort} />
                                  <SortableHeaderCell label="Date" sortKey="invoice_date" sortConfig={sortConfig} onSort={handleSort} />
                                  <SortableHeaderCell label="GSTIN" sortKey="receiver_gstin" sortConfig={sortConfig} onSort={handleSort} />
                                  <SortableHeaderCell label="Party" sortKey="receiver_name" sortConfig={sortConfig} onSort={handleSort} />
                                  <SortableHeaderCell label="Value" sortKey="taxable_value" sortConfig={sortConfig} onSort={handleSort} align="right" />
                                  <SortableHeaderCell label="Tax" sortKey="igst" sortConfig={sortConfig} onSort={handleSort} align="right" />
                                </TableRow>
                              </TableHead>
                              <TableBody>
                                {filteredUntaggedGst.map((item) => {
                                  const gstin = item.receiver_gstin || item.supplier_gstin || '-';
                                  const party = item.receiver_name || item.supplier_name || '-';
                                  const taxable = parseFloat(item.taxable_value) || 0;
                                  const tax = (parseFloat(item.igst) || 0) + (parseFloat(item.cgst) || 0) + (parseFloat(item.sgst) || 0) + (parseFloat(item.cess) || 0);
                                  const isSelected = selectedGstIds.includes(item.id);
                                  
                                  return (
                                    <TableRow key={item.id} hover selected={isSelected} onClick={() => toggleGstSelection(item.id)}
                                      sx={{ cursor: 'pointer', '& td': { py: 0.5 }, bgcolor: isSelected ? '#6366f108' : 'transparent', '&:hover': { bgcolor: '#f1f5f9' } }}>
                                      <TableCell padding="checkbox">
                                        <Checkbox size="small" checked={isSelected} sx={{ '& .MuiSvgIcon-root': { fontSize: 18 } }} />
                                      </TableCell>
                                      <TableCell><Typography fontSize="0.7rem" fontWeight={500} sx={{ fontFamily: 'monospace' }}>{item.invoice_number || '-'}</Typography></TableCell>
                                      <TableCell><Typography fontSize="0.65rem" color="text.secondary">{formatDate(item.invoice_date)}</Typography></TableCell>
                                      <TableCell><Tooltip title={gstin}><Typography fontSize="0.65rem" noWrap sx={{ maxWidth: 80, fontFamily: 'monospace' }}>{gstin}</Typography></Tooltip></TableCell>
                                      <TableCell><Tooltip title={party}><Typography fontSize="0.7rem" noWrap sx={{ maxWidth: 100 }}>{party}</Typography></Tooltip></TableCell>
                                      <TableCell align="right"><Typography fontSize="0.7rem" fontWeight={500}>{formatCurrency(taxable)}</Typography></TableCell>
                                      <TableCell align="right"><Typography fontSize="0.65rem">{formatTax(tax)}</Typography></TableCell>
                                    </TableRow>
                                  );
                                })}
                              </TableBody>
                            </Table>
                          </TableContainer>
                        )}
                      </Box>
                    </Box>

                    {/* Books Column */}
                    <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                      <Box sx={{ p: 1, borderBottom: '1px solid #e2e8f0', bgcolor: '#10b98108' }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <Chip label={`${booksLabel} Untagged`} sx={{ bgcolor: '#10b981', color: 'white', fontWeight: 600 }} />
                          <Typography fontSize="0.75rem" color="text.secondary">{filteredUntaggedBooks.length} records</Typography>
                          <Box sx={{ flex: 1 }} />
                          <TextField
                            size="small"
                            placeholder="Search..."
                            value={searchBooks}
                            onChange={(e) => setSearchBooks(e.target.value)}
                            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                            sx={{ width: 160, '& .MuiOutlinedInput-root': { borderRadius: 2, height: 28, fontSize: '0.75rem' } }}
                          />
                        </Box>
                      </Box>
                      <Box sx={{ flex: 1, overflow: 'auto' }}>
                        {filteredUntaggedBooks.length === 0 ? (
                          <EmptyState icon={UntaggedIcon} message={`No untagged ${booksLabel} records`} color="#10b981" />
                        ) : (
                          <TableContainer>
                            <Table size="small" stickyHeader>
                              <TableHead>
                                <TableRow>
                                  <TableCell padding="checkbox" sx={{ bgcolor: '#f8fafc' }} />
                                  <SortableHeaderCell label="Invoice" sortKey="invoice_number" sortConfig={sortConfig} onSort={handleSort} />
                                  <SortableHeaderCell label="Date" sortKey="invoice_date" sortConfig={sortConfig} onSort={handleSort} />
                                  <SortableHeaderCell label="GSTIN" sortKey="customer_gstin" sortConfig={sortConfig} onSort={handleSort} />
                                  <SortableHeaderCell label="Party" sortKey="customer_name" sortConfig={sortConfig} onSort={handleSort} />
                                  <SortableHeaderCell label="Value" sortKey="taxable_value" sortConfig={sortConfig} onSort={handleSort} align="right" />
                                  <SortableHeaderCell label="Tax" sortKey="igst" sortConfig={sortConfig} onSort={handleSort} align="right" />
                                </TableRow>
                              </TableHead>
                              <TableBody>
                                {filteredUntaggedBooks.map((item) => {
                                  const gstin = item.customer_gstin || item.supplier_gstin || '-';
                                  const party = item.customer_name || item.supplier_name || '-';
                                  const taxable = parseFloat(item.taxable_value) || 0;
                                  const tax = (parseFloat(item.igst) || 0) + (parseFloat(item.cgst) || 0) + (parseFloat(item.sgst) || 0) + (parseFloat(item.cess) || 0);
                                  const isSelected = selectedBooksIds.includes(item.id);
                                  
                                  return (
                                    <TableRow key={item.id} hover selected={isSelected} onClick={() => toggleBooksSelection(item.id)}
                                      sx={{ cursor: 'pointer', '& td': { py: 0.5 }, bgcolor: isSelected ? '#10b98108' : 'transparent', '&:hover': { bgcolor: '#f1f5f9' } }}>
                                      <TableCell padding="checkbox">
                                        <Checkbox size="small" checked={isSelected} sx={{ '& .MuiSvgIcon-root': { fontSize: 18 } }} />
                                      </TableCell>
                                      <TableCell><Typography fontSize="0.7rem" fontWeight={500} sx={{ fontFamily: 'monospace' }}>{item.invoice_number || '-'}</Typography></TableCell>
                                      <TableCell><Typography fontSize="0.65rem" color="text.secondary">{formatDate(item.invoice_date)}</Typography></TableCell>
                                      <TableCell><Tooltip title={gstin}><Typography fontSize="0.65rem" noWrap sx={{ maxWidth: 80, fontFamily: 'monospace' }}>{gstin}</Typography></Tooltip></TableCell>
                                      <TableCell><Tooltip title={party}><Typography fontSize="0.7rem" noWrap sx={{ maxWidth: 100 }}>{party}</Typography></Tooltip></TableCell>
                                      <TableCell align="right"><Typography fontSize="0.7rem" fontWeight={500}>{formatCurrency(taxable)}</Typography></TableCell>
                                      <TableCell align="right"><Typography fontSize="0.65rem">{formatTax(tax)}</Typography></TableCell>
                                    </TableRow>
                                  );
                                })}
                              </TableBody>
                            </Table>
                          </TableContainer>
                        )}
                      </Box>
                    </Box>
                  </Box>
                </Box>
              )}
              
              {/* Tab 5: All Transactions */}
              {activeTab === 5 && (
                <AllTransactionsTabContent 
                  data={allTransactionsData}
                  filter={allTransactionsFilter}
                  setFilter={setAllTransactionsFilter}
                  search={allTransactionsSearch}
                  setSearch={setAllTransactionsSearch}
                  isSales={isSales}
                  prefix={prefix}
                  gstLabel={gstLabel}
                  booksLabel={booksLabel}
                />
              )}
              
              {/* Tab 6: B2C Reconciliation (Sales only) */}
              {activeTab === 6 && type === 'sales' && (
                <B2cTabContent 
                  summary={b2cSummary}
                  detailed={b2cDetailed}
                />
              )}
            </Box>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

// ========================
// All Transactions Tab Content
// ========================
const AllTransactionsTabContent = memo(({ data, filter, setFilter, search, setSearch, isSales, prefix, gstLabel, booksLabel }) => {
  // Pagination state
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(100);
  
  // Reset page when filter/search changes
  useEffect(() => {
    setPage(0);
  }, [filter, search]);
  
  // Compute status for each row
  const getStatusConfig = (row) => {
    // Check for missing records first
    const gstInvKey = `${prefix}_invoice`;
    const booksInvKey = 'books_invoice';
    if (!row[gstInvKey] && row[booksInvKey]) {
      return { label: `Missing in ${gstLabel}`, color: 'error' };
    }
    if (row[gstInvKey] && !row[booksInvKey]) {
      return { label: `Missing in ${booksLabel}`, color: 'warning' };
    }
    
    // 100% exact match confirmed
    if (row.match_type === 'exact' && row.is_confirmed === true) {
      return { label: 'Matched', color: 'success' };
    }
    
    // Partial match (80%+) - show confirmed/unconfirmed status
    if (row.match_type === 'partial' && row.match_score >= 80) {
      if (row.is_confirmed === true) {
        return { label: `${Math.round(row.match_score)}% Matched - Confirmed`, color: 'success' };
      }
      if (row.is_confirmed === false) {
        return { label: 'Rejected', color: 'error' };
      }
      return { label: `${Math.round(row.match_score)}% Matched - Unconfirmed`, color: 'warning' };
    }
    
    // Manual tag
    if (row.match_type === 'manual') {
      if (row.is_confirmed === true) return { label: 'Manual - Confirmed', color: 'info' };
      return { label: 'Manual Tag', color: 'info' };
    }
    
    // Low match or untagged
    if (row.match_score && row.match_score > 0 && row.match_score < 80) {
      return { label: `${Math.round(row.match_score)}% Match`, color: 'default' };
    }
    
    return { label: 'Untagged', color: 'default' };
  };
  
  // Filter and search data
  const filteredData = useMemo(() => {
    let result = data;
    
    // Filter by status
    if (filter !== 'all') {
      result = data.filter(row => {
        const status = getStatusConfig(row);
        switch (filter) {
          case 'matched': return status.label === 'Matched' || status.label === 'Manual Tag';
          case 'pending': return status.label.includes('Match') && status.color === 'warning';
          case 'missing_gst': return status.label.includes('Missing in');
          case 'missing_books': return status.label.includes('Missing in');
          case 'untagged': return status.label === 'Untagged';
          default: return true;
        }
      });
    }
    
    // Filter by search
    if (search) {
      const searchLower = search.toLowerCase();
      result = result.filter(row => {
        const gstInv = row[`${prefix}_invoice`] || '';
        const booksInv = row.books_invoice || '';
        const gstParty = row[`${prefix}_party`] || '';
        const booksParty = row.books_party || '';
        const gstGstin = row[`${prefix}_gstin`] || '';
        const booksGstin = row.books_gstin || '';
        return (
          gstInv.toLowerCase().includes(searchLower) ||
          booksInv.toLowerCase().includes(searchLower) ||
          gstParty.toLowerCase().includes(searchLower) ||
          booksParty.toLowerCase().includes(searchLower) ||
          gstGstin.toLowerCase().includes(searchLower) ||
          booksGstin.toLowerCase().includes(searchLower)
        );
      });
    }
    
    return result;
  }, [data, filter, search, prefix, gstLabel, booksLabel]);
  
  // Compute summary counts
  const summary = useMemo(() => {
    const counts = { matched: 0, pending: 0, missingGst: 0, missingBooks: 0, untagged: 0, total: data.length };
    data.forEach(row => {
      const status = getStatusConfig(row);
      if (status.label === 'Matched' || status.label === 'Manual Tag') counts.matched++;
      else if (status.label.includes('Match') && status.color === 'warning') counts.pending++;
      else if (status.label.includes(`Missing in ${gstLabel}`)) counts.missingGst++;
      else if (status.label.includes(`Missing in ${booksLabel}`)) counts.missingBooks++;
      else counts.untagged++;
    });
    return counts;
  }, [data, gstLabel, booksLabel]);
  
  return (
    <Box sx={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      {/* Summary Cards */}
      <Box sx={{ p: 1, borderBottom: '1px solid #e2e8f0' }}>
        <Grid container spacing={1}>
          <Grid item xs={12} md={2}>
            <Card sx={{ bgcolor: '#10b98115' }}>
              <CardContent sx={{ p: 1, '&:last-child': { pb: 1 } }}>
                <Typography variant="caption" color="text.secondary">Matched</Typography>
                <Typography variant="h6" color="#10b981">{summary.matched}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={2}>
            <Card sx={{ bgcolor: '#f59e0b15' }}>
              <CardContent sx={{ p: 1, '&:last-child': { pb: 1 } }}>
                <Typography variant="caption" color="text.secondary">Pending</Typography>
                <Typography variant="h6" color="#f59e0b">{summary.pending}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={2}>
            <Card sx={{ bgcolor: '#ef444415' }}>
              <CardContent sx={{ p: 1, '&:last-child': { pb: 1 } }}>
                <Typography variant="caption" color="text.secondary">Missing in {gstLabel}</Typography>
                <Typography variant="h6" color="#ef4444">{summary.missingGst}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={2}>
            <Card sx={{ bgcolor: '#8b5cf615' }}>
              <CardContent sx={{ p: 1, '&:last-child': { pb: 1 } }}>
                <Typography variant="caption" color="text.secondary">Missing in {booksLabel}</Typography>
                <Typography variant="h6" color="#8b5cf6">{summary.missingBooks}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={2}>
            <Card sx={{ bgcolor: '#64748b15' }}>
              <CardContent sx={{ p: 1, '&:last-child': { pb: 1 } }}>
                <Typography variant="caption" color="text.secondary">Total</Typography>
                <Typography variant="h6" color="text.primary">{summary.total}</Typography>
              </CardContent>
            </Card>
          </Grid>
        </Grid>
      </Box>
      
      {/* Filter & Search */}
      <Box sx={{ p: 1, borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: 2 }}>
        <FormControl size="small" sx={{ minWidth: 150 }}>
          <InputLabel>Filter</InputLabel>
          <Select value={filter} onChange={(e) => setFilter(e.target.value)} label="Filter">
            <MenuItem value="all">All Transactions</MenuItem>
            <MenuItem value="matched">Matched</MenuItem>
            <MenuItem value="pending">Pending Review</MenuItem>
            <MenuItem value="missing_gst">Missing in {gstLabel}</MenuItem>
            <MenuItem value="missing_books">Missing in {booksLabel}</MenuItem>
            <MenuItem value="untagged">Untagged</MenuItem>
          </Select>
        </FormControl>
        <TextField
          size="small"
          placeholder="Search invoices, GST, party..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          sx={{ width: 250 }}
        />
        <Typography variant="body2" color="text.secondary" sx={{ ml: 'auto' }}>
          Showing {filteredData.length} of {data.length} transactions
        </Typography>
      </Box>
      
      {/* Table - Comprehensive columns: GST Invoice, Books Invoice, As per GST (GSTIN, Party, Taxable, IGST, CGST, SGST, Cess), As per Books (GSTIN, Party, Taxable, IGST, CGST, SGST, Cess), Difference */}
      <Box sx={{ flex: 1, overflow: 'auto' }}>
        <TableContainer component={Paper} sx={{ maxHeight: 'calc(100vh - 400px)' }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 'bold', bgcolor: 'grey.100', fontSize: '0.7rem', position: 'sticky', top: 0, zIndex: 3 }}>Status</TableCell>
                <TableCell sx={{ fontWeight: 'bold', bgcolor: '#e0f2fe', fontSize: '0.7rem', position: 'sticky', top: 0, zIndex: 3 }}>{gstLabel} Inv</TableCell>
                <TableCell sx={{ fontWeight: 'bold', bgcolor: '#fef3c7', fontSize: '0.7rem', position: 'sticky', top: 0, zIndex: 3 }}>{booksLabel} Inv</TableCell>
                <TableCell colSpan={6} align="center" sx={{ fontWeight: 'bold', bgcolor: '#e0f2fe', fontSize: '0.7rem', borderBottom: '2px solid #0ea5e9', position: 'sticky', top: 0, zIndex: 3 }}>As per {gstLabel}</TableCell>
                <TableCell colSpan={6} align="center" sx={{ fontWeight: 'bold', bgcolor: '#fef3c7', fontSize: '0.7rem', borderBottom: '2px solid #f59e0b', position: 'sticky', top: 0, zIndex: 3 }}>As per {booksLabel}</TableCell>
                <TableCell colSpan={5} align="center" sx={{ fontWeight: 'bold', bgcolor: '#fecaca', fontSize: '0.7rem', borderBottom: '2px solid #ef4444', position: 'sticky', top: 0, zIndex: 3 }}>Difference</TableCell>
              </TableRow>
              <TableRow>
                <TableCell sx={{ bgcolor: 'grey.100', position: 'sticky', top: 37, zIndex: 2 }}></TableCell>
                <TableCell sx={{ bgcolor: '#e0f2fe', position: 'sticky', top: 37, zIndex: 2 }}></TableCell>
                <TableCell sx={{ bgcolor: '#fef3c7', position: 'sticky', top: 37, zIndex: 2 }}></TableCell>
                {/* GST columns */}
                <TableCell sx={{ fontWeight: 600, bgcolor: '#e0f2fe', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>GSTIN</TableCell>
                <TableCell sx={{ fontWeight: 600, bgcolor: '#e0f2fe', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>Party</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#e0f2fe', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>Taxable</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#e0f2fe', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>IGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#e0f2fe', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>CGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#e0f2fe', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>SGST</TableCell>
                {/* Books columns */}
                <TableCell sx={{ fontWeight: 600, bgcolor: '#fef3c7', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>GSTIN</TableCell>
                <TableCell sx={{ fontWeight: 600, bgcolor: '#fef3c7', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>Party</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fef3c7', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>Taxable</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fef3c7', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>IGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fef3c7', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>CGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fef3c7', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>SGST</TableCell>
                {/* Difference columns */}
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>Taxable</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>IGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>CGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>SGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca', fontSize: '0.65rem', position: 'sticky', top: 37, zIndex: 2 }}>Total</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filteredData.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={21} align="center" sx={{ py: 3 }}>
                    <Typography color="text.secondary">No transactions found</Typography>
                  </TableCell>
                </TableRow>
              ) : (
                filteredData
                  .slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage)
                  .map((row, idx) => {
                  const status = getStatusConfig(row);
                  const gstTaxable = parseFloat(row[`${prefix}_taxable`]) || 0;
                  const gstIgst = parseFloat(row[`${prefix}_igst`]) || 0;
                  const gstCgst = parseFloat(row[`${prefix}_cgst`]) || 0;
                  const gstSgst = parseFloat(row[`${prefix}_sgst`]) || 0;
                  const gstCess = parseFloat(row[`${prefix}_cess`]) || 0;
                  const booksTaxable = parseFloat(row.books_taxable) || 0;
                  const booksIgst = parseFloat(row.books_igst) || 0;
                  const booksCgst = parseFloat(row.books_cgst) || 0;
                  const booksSgst = parseFloat(row.books_sgst) || 0;
                  const booksCess = parseFloat(row.books_cess) || 0;
                  const diffTaxable = gstTaxable - booksTaxable;
                  const diffIgst = gstIgst - booksIgst;
                  const diffCgst = gstCgst - booksCgst;
                  const diffSgst = gstSgst - booksSgst;
                  const diffCess = gstCess - booksCess;
                  const diffTotal = diffTaxable + diffIgst + diffCgst + diffSgst + diffCess;
                  
                  return (
                    <TableRow key={idx} hover>
                      <TableCell>
                        <Chip label={status.label} size="small" color={status.color} sx={{ fontSize: '0.65rem', height: 20 }} />
                      </TableCell>
                      <TableCell sx={{ fontSize: '0.7rem', fontFamily: 'monospace' }}>{row[`${prefix}_invoice`] || '-'}</TableCell>
                      <TableCell sx={{ fontSize: '0.7rem', fontFamily: 'monospace' }}>{row.books_invoice || '-'}</TableCell>
                      {/* GST values */}
                      <TableCell sx={{ fontSize: '0.65rem' }}>{row[`${prefix}_gstin`] || '-'}</TableCell>
                      <TableCell sx={{ fontSize: '0.65rem', maxWidth: 100, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{row[`${prefix}_party`] || '-'}</TableCell>
                      <TableCell align="right" sx={{ fontSize: '0.7rem' }}>{formatCurrency(gstTaxable)}</TableCell>
                      <TableCell align="right" sx={{ fontSize: '0.7rem' }}>{formatCurrency(gstIgst)}</TableCell>
                      <TableCell align="right" sx={{ fontSize: '0.7rem' }}>{formatCurrency(gstCgst)}</TableCell>
                      <TableCell align="right" sx={{ fontSize: '0.7rem' }}>{formatCurrency(gstSgst)}</TableCell>
                      {/* Books values */}
                      <TableCell sx={{ fontSize: '0.65rem' }}>{row.books_gstin || '-'}</TableCell>
                      <TableCell sx={{ fontSize: '0.65rem', maxWidth: 100, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{row.books_party || '-'}</TableCell>
                      <TableCell align="right" sx={{ fontSize: '0.7rem' }}>{formatCurrency(booksTaxable)}</TableCell>
                      <TableCell align="right" sx={{ fontSize: '0.7rem' }}>{formatCurrency(booksIgst)}</TableCell>
                      <TableCell align="right" sx={{ fontSize: '0.7rem' }}>{formatCurrency(booksCgst)}</TableCell>
                      <TableCell align="right" sx={{ fontSize: '0.7rem' }}>{formatCurrency(booksSgst)}</TableCell>
                      {/* Difference values */}
                      <TableCell align="right" sx={{ fontSize: '0.7rem', color: Math.abs(diffTaxable) > 1 ? 'error.main' : 'inherit' }}>
                        {Math.abs(diffTaxable) > 0.5 ? formatCurrency(diffTaxable) : '-'}
                      </TableCell>
                      <TableCell align="right" sx={{ fontSize: '0.7rem', color: Math.abs(diffIgst) > 1 ? 'error.main' : 'inherit' }}>
                        {Math.abs(diffIgst) > 0.5 ? formatCurrency(diffIgst) : '-'}
                      </TableCell>
                      <TableCell align="right" sx={{ fontSize: '0.7rem', color: Math.abs(diffCgst) > 1 ? 'error.main' : 'inherit' }}>
                        {Math.abs(diffCgst) > 0.5 ? formatCurrency(diffCgst) : '-'}
                      </TableCell>
                      <TableCell align="right" sx={{ fontSize: '0.7rem', color: Math.abs(diffSgst) > 1 ? 'error.main' : 'inherit' }}>
                        {Math.abs(diffSgst) > 0.5 ? formatCurrency(diffSgst) : '-'}
                      </TableCell>
                      <TableCell align="right" sx={{ fontSize: '0.7rem', fontWeight: 600, color: Math.abs(diffTotal) > 1 ? 'error.main' : 'success.main' }}>
                        {Math.abs(diffTotal) > 0.5 ? formatCurrency(diffTotal) : '-'}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </TableContainer>
        {/* Pagination */}
        {filteredData.length > 0 && (
          <TablePagination
            component="div"
            count={filteredData.length}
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
        )}
      </Box>
    </Box>
  );
});

AllTransactionsTabContent.displayName = 'AllTransactionsTabContent';

// ========================
// B2C Tab Content
// ========================

// State code mapping for normalizing place_of_supply
const STATE_CODE_MAP = {
  '01': 'JK', '02': 'HP', '03': 'PB', '04': 'CH', '05': 'UK',
  '06': 'HR', '07': 'DL', '08': 'RJ', '09': 'UP', '10': 'BR',
  '11': 'SK', '12': 'AR', '13': 'NL', '14': 'MN', '15': 'MZ',
  '16': 'TR', '17': 'ML', '18': 'AS', '19': 'WB', '20': 'JH',
  '21': 'OR', '22': 'CG', '23': 'MP', '24': 'GJ', '26': 'DN',
  '27': 'MH', '28': 'AP', '29': 'KA', '30': 'GA', '31': 'LD',
  '32': 'KL', '33': 'TN', '34': 'PY', '35': 'AN', '36': 'TS',
  '37': 'AP',
};

const STATE_NAMES = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar',
  '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram',
  '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand',
  '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra & Nagar Haveli',
  '27': 'Maharashtra', '28': 'Andhra Pradesh', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep',
  '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar', '36': 'Telangana',
  '37': 'Andhra Pradesh',
};

// Normalize place of supply to "29-KA" format
const normalizePOS = (pos) => {
  if (!pos) return 'Unknown';
  const raw = String(pos).trim();
  // Already in "29-KA" format
  if (/^\d{2}-[A-Z]{2}$/.test(raw)) return raw;
  // Just state code like "29"
  if (/^\d{2}$/.test(raw)) {
    return `${raw}-${STATE_CODE_MAP[raw] || raw}`;
  }
  // "29-Karnataka" format - extract code and convert
  const match = raw.match(/^(\d{2})-?(.*)$/);
  if (match) {
    const code = match[1];
    return `${code}-${STATE_CODE_MAP[code] || code}`;
  }
  // State name like "Karnataka" - find code
  const foundCode = Object.entries(STATE_NAMES).find(([, name]) => 
    name.toUpperCase() === raw.toUpperCase()
  );
  if (foundCode) {
    return `${foundCode[0]}-${STATE_CODE_MAP[foundCode[0]]}`;
  }
  return raw;
};

const B2cTabContent = memo(({ summary, detailed }) => {
  if (!summary) {
    return (
      <Box sx={{ p: 3, display: 'flex', justifyContent: 'center' }}>
        <Alert severity="info">
          No B2C data available. Upload GSTR-1 data with B2C transactions and Books sales data (without GSTIN) to see reconciliation.
        </Alert>
      </Box>
    );
  }
  
  const { b2cs, b2cl, books, variance } = summary;
  
  // Normalize and merge detailed data by normalized POS
  const normalizedDetailed = useMemo(() => {
    if (!detailed || detailed.length === 0) return [];
    
    const posMap = new Map();
    detailed.forEach(row => {
      const normalizedPOS = normalizePOS(row.pos);
      const existing = posMap.get(normalizedPOS);
      if (existing) {
        // Merge values
        existing.gstr1_taxable += parseFloat(row.gstr1_taxable || 0);
        existing.gstr1_igst += parseFloat(row.gstr1_igst || 0);
        existing.gstr1_cgst += parseFloat(row.gstr1_cgst || 0);
        existing.gstr1_sgst += parseFloat(row.gstr1_sgst || 0);
        existing.books_taxable += parseFloat(row.books_taxable || 0);
        existing.books_igst += parseFloat(row.books_igst || 0);
        existing.books_cgst += parseFloat(row.books_cgst || 0);
        existing.books_sgst += parseFloat(row.books_sgst || 0);
      } else {
        posMap.set(normalizedPOS, {
          pos: normalizedPOS,
          gstr1_taxable: parseFloat(row.gstr1_taxable || 0),
          gstr1_igst: parseFloat(row.gstr1_igst || 0),
          gstr1_cgst: parseFloat(row.gstr1_cgst || 0),
          gstr1_sgst: parseFloat(row.gstr1_sgst || 0),
          books_taxable: parseFloat(row.books_taxable || 0),
          books_igst: parseFloat(row.books_igst || 0),
          books_cgst: parseFloat(row.books_cgst || 0),
          books_sgst: parseFloat(row.books_sgst || 0),
        });
      }
    });
    
    // Calculate differences
    return Array.from(posMap.values()).map(r => ({
      ...r,
      diff_taxable: r.gstr1_taxable - r.books_taxable,
      diff_total: (r.gstr1_taxable + r.gstr1_igst + r.gstr1_cgst + r.gstr1_sgst) 
                - (r.books_taxable + r.books_igst + r.books_cgst + r.books_sgst),
      status: Math.abs(r.gstr1_taxable - r.books_taxable) < 1 ? 'matched' : 'variance',
    }));
  }, [detailed]);
  
  return (
    <Box sx={{ flex: 1, overflow: 'auto', p: 2 }}>
      {/* B2C Summary Cards */}
      <Typography variant="h6" gutterBottom>B2C Reconciliation Summary</Typography>
      <Typography variant="body2" color="textSecondary" sx={{ mb: 2 }}>
        Comparing GSTR-1 B2C (B2CS + B2CL) with Books B2C Sales (transactions without GSTIN)
      </Typography>
      
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid item xs={12} md={3}>
          <Card>
            <CardContent>
              <Typography variant="caption" color="textSecondary">GSTR-1 B2CS (Aggregated)</Typography>
              <Typography variant="h6">{formatCurrency(b2cs?.gstr1Total?.taxable || 0)}</Typography>
              <Typography variant="caption" color="textSecondary">Tax: {formatCurrency(b2cs?.gstr1Total?.tax || 0)}</Typography>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} md={3}>
          <Card>
            <CardContent>
              <Typography variant="caption" color="textSecondary">GSTR-1 B2CL (Large)</Typography>
              <Typography variant="h6">{formatCurrency(b2cl?.gstr1Total?.taxable || 0)}</Typography>
              <Typography variant="caption" color="textSecondary">
                Tax: {formatCurrency(b2cl?.gstr1Total?.tax || 0)} | {b2cl?.gstr1?.length || 0} invoices
              </Typography>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} md={3}>
          <Card>
            <CardContent>
              <Typography variant="caption" color="textSecondary">Books B2C Sales</Typography>
              <Typography variant="h6">{formatCurrency(books?.total?.taxable || 0)}</Typography>
              <Typography variant="caption" color="textSecondary">
                Tax: {formatCurrency(books?.total?.tax || 0)} | {books?.total?.invoices || 0} invoices
              </Typography>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} md={3}>
          <Card sx={{ bgcolor: Math.abs(variance?.taxable || 0) < 1 ? 'success.light' : 'warning.light' }}>
            <CardContent>
              <Typography variant="caption" color="textSecondary">Variance (GSTR-1 - Books)</Typography>
              <Typography variant="h6" color={(variance?.taxable || 0) >= 0 ? 'error.main' : 'success.main'}>
                {formatCurrency(variance?.taxable || 0)}
              </Typography>
              <Typography variant="caption" color="textSecondary">Tax Diff: {formatCurrency(variance?.tax || 0)}</Typography>
            </CardContent>
          </Card>
        </Grid>
      </Grid>
      
      <Divider sx={{ my: 3 }} />
      
      {/* Detailed Comparison by POS */}
      <Typography variant="h6" gutterBottom>Comparison by Place of Supply</Typography>
      
      <TableContainer component={Paper} sx={{ maxHeight: 400 }}>
        <Table stickyHeader size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={{ fontWeight: 'bold', bgcolor: 'grey.100' }}>Place of Supply</TableCell>
              <TableCell colSpan={4} align="center" sx={{ fontWeight: 'bold', bgcolor: 'primary.50' }}>GSTR-1</TableCell>
              <TableCell colSpan={4} align="center" sx={{ fontWeight: 'bold', bgcolor: 'secondary.50' }}>Books</TableCell>
              <TableCell colSpan={2} align="center" sx={{ fontWeight: 'bold', bgcolor: 'warning.50' }}>Difference</TableCell>
              <TableCell sx={{ fontWeight: 'bold', bgcolor: 'grey.100' }}>Status</TableCell>
            </TableRow>
            <TableRow>
              <TableCell sx={{ top: 37, bgcolor: 'grey.50' }}></TableCell>
              <TableCell sx={{ top: 37, bgcolor: 'primary.50' }}>Taxable</TableCell>
              <TableCell sx={{ top: 37, bgcolor: 'primary.50' }}>IGST</TableCell>
              <TableCell sx={{ top: 37, bgcolor: 'primary.50' }}>CGST</TableCell>
              <TableCell sx={{ top: 37, bgcolor: 'primary.50' }}>SGST</TableCell>
              <TableCell sx={{ top: 37, bgcolor: 'secondary.50' }}>Taxable</TableCell>
              <TableCell sx={{ top: 37, bgcolor: 'secondary.50' }}>IGST</TableCell>
              <TableCell sx={{ top: 37, bgcolor: 'secondary.50' }}>CGST</TableCell>
              <TableCell sx={{ top: 37, bgcolor: 'secondary.50' }}>SGST</TableCell>
              <TableCell sx={{ top: 37, bgcolor: 'warning.50' }}>Taxable</TableCell>
              <TableCell sx={{ top: 37, bgcolor: 'warning.50' }}>Tax Total</TableCell>
              <TableCell sx={{ top: 37, bgcolor: 'grey.50' }}></TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {normalizedDetailed.length === 0 ? (
              <TableRow>
                <TableCell colSpan={13} align="center">No data available</TableCell>
              </TableRow>
            ) : (
              normalizedDetailed.map((row, idx) => (
                <TableRow key={idx} hover sx={{ bgcolor: row.status === 'matched' ? 'success.50' : 'inherit' }}>
                  <TableCell sx={{ fontWeight: 'medium' }}>{row.pos || 'Unknown'}</TableCell>
                  <TableCell align="right">{formatCurrency(row.gstr1_taxable)}</TableCell>
                  <TableCell align="right">{formatCurrency(row.gstr1_igst)}</TableCell>
                  <TableCell align="right">{formatCurrency(row.gstr1_cgst)}</TableCell>
                  <TableCell align="right">{formatCurrency(row.gstr1_sgst)}</TableCell>
                  <TableCell align="right">{formatCurrency(row.books_taxable)}</TableCell>
                  <TableCell align="right">{formatCurrency(row.books_igst)}</TableCell>
                  <TableCell align="right">{formatCurrency(row.books_cgst)}</TableCell>
                  <TableCell align="right">{formatCurrency(row.books_sgst)}</TableCell>
                  <TableCell align="right" sx={{ color: row.diff_taxable > 0 ? 'error.main' : row.diff_taxable < 0 ? 'success.main' : 'inherit' }}>
                    {formatCurrency(row.diff_taxable)}
                  </TableCell>
                  <TableCell align="right" sx={{ color: row.diff_total > 0 ? 'error.main' : row.diff_total < 0 ? 'success.main' : 'inherit' }}>
                    {formatCurrency(row.diff_total)}
                  </TableCell>
                  <TableCell>
                    <Chip 
                      label={row.status === 'matched' ? 'Matched' : 'Variance'} 
                      size="small" 
                      color={row.status === 'matched' ? 'success' : 'warning'}
                    />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
});

B2cTabContent.displayName = 'B2cTabContent';

export default TaggingModal;
