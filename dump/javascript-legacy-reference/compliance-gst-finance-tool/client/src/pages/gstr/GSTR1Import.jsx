import { Fragment, useState, useEffect, useMemo, useRef, useCallback } from 'react';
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
  IconButton,
  Chip,
  Tooltip,
  CircularProgress,
  Alert,
  Card,
  CardContent,
  Grid,
  Tabs,
  Tab,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Collapse,
  Checkbox,
} from '@mui/material';
import {
  CloudUpload as UploadIcon,
  Delete as DeleteIcon,
  Visibility as ViewIcon,
  Download as DownloadIcon,
  Receipt as ReceiptIcon,
  History as HistoryIcon,
  CloudDownload as PortalImportIcon,
  ExpandMore as ExpandMoreIcon,
  ExpandLess as ExpandLessIcon,
  Refresh as RefreshIcon,
  Close as CloseIcon,
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import { gstr1API } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';
import FinancialYearSelector from '../../components/common/FinancialYearSelector';
import ClientSelector from '../../components/common/ClientSelector';
import ColumnVisibilityMenu from '../../components/common/ColumnVisibilityMenu';
import UploadsDrawer from '../../components/common/UploadsDrawer';
import PortalImportDialog from '../../components/modals/PortalImportDialog';
import { PageSkeleton } from '../../components/common/Skeletons';
import { getReturnPeriodRangeParams } from '../../utils/returnPeriodRange';
import { formatDisplayDate } from '../../utils/formatDate';
import { buildColumnVisibilityStyles, getVisibleColumns } from '../../utils/columnVisibility';
import { downloadCsv } from '../../utils/csv';
import { useScorecardCollapse, useKeyboardShortcuts, useBulkSelection } from '../../hooks';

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

const GSTR1Import = () => {
  const {
    selectedClient,
    selectedGstin,
    selectedFinancialYear,
    selectFinancialYear,
    selectedReturnPeriod,
    selectReturnPeriod,
    selectedReturnPeriodRange,
  } = useWorkspace();
  const fileInputRef = useRef(null);
  const rangeParams = getReturnPeriodRangeParams(selectedReturnPeriodRange);
  const hasRange = !!rangeParams;
  
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [activeTab, setActiveTab] = useState(0);
  const [uploadsDrawerOpen, setUploadsDrawerOpen] = useState(false);
  const [portalImportOpen, setPortalImportOpen] = useState(false);
  const [scorecardCollapsed, toggleScorecardCollapse] = useScorecardCollapse('gstr1');
  
  // Bulk selection for table rows
  const bulkSelection = useBulkSelection(data, 'id');
  
  const [summary, setSummary] = useState({
    totalInvoices: 0,
    totalTaxableValue: 0,
    totalIgst: 0,
    totalCgst: 0,
    totalSgst: 0,
    totalCess: 0,
  });
  const [viewDialogOpen, setViewDialogOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [gstr1ViewOpen, setGstr1ViewOpen] = useState(false);
  const [selectedGstr1ViewSection, setSelectedGstr1ViewSection] = useState('b2b');
  const [expandedViewGroup, setExpandedViewGroup] = useState(null);

  // Pagination state
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(100);

  // Get paginated data for the active tab
  const getPaginatedData = (dataArray) => {
    return dataArray.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage);
  };

  const fetchData = useCallback(async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id) return;
    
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
      const response = await gstr1API.getByClient(selectedClient.id, params);
      const records = response.data?.data?.records || response.data?.records || [];
      setData(records);
      calculateSummary(records);
    } catch (error) {
      console.error('Error fetching GSTR-1 data:', error);
      toast.error('Failed to fetch GSTR-1 data');
    } finally {
      setLoading(false);
    }
  }, [selectedClient, selectedGstin?.id, selectedFinancialYear, selectedReturnPeriod, rangeParams]);

  useEffect(() => {
    if (selectedClient?.id && selectedFinancialYear?.id && (selectedReturnPeriod || hasRange)) {
      fetchData();
    }
  }, [fetchData, selectedClient, selectedFinancialYear, selectedReturnPeriod, hasRange]);

  // Reset pagination when tab changes only
  useEffect(() => {
    setPage(0);
  }, [activeTab]);

  const calculateSummary = (records) => {
    const summary = records.reduce(
      (acc, record) => ({
        totalInvoices: acc.totalInvoices + 1,
        totalTaxableValue: acc.totalTaxableValue + parseFloat(record.taxable_value || 0),
        totalIgst: acc.totalIgst + parseFloat(record.igst || 0),
        totalCgst: acc.totalCgst + parseFloat(record.cgst || 0),
        totalSgst: acc.totalSgst + parseFloat(record.sgst || 0),
        totalCess: acc.totalCess + parseFloat(record.cess || 0),
      }),
      { totalInvoices: 0, totalTaxableValue: 0, totalIgst: 0, totalCgst: 0, totalSgst: 0, totalCess: 0 }
    );
    setSummary(summary);
  };

  const handleFileUpload = async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    if (!selectedClient?.id) {
      toast.error('Please select a client first');
      return;
    }
    if (!selectedFinancialYear?.id) {
      toast.error('Please select a financial year first');
      return;
    }

    const isJson = file.name.toLowerCase().endsWith('.json');
    
    // For Excel files, return period is required
    if (!isJson && !selectedReturnPeriod) {
      toast.error('Please select a return period first');
      return;
    }

    try {
      setUploading(true);
        const response = await gstr1API.import(
          selectedClient.id,
          selectedFinancialYear.id,
          selectedReturnPeriod, // Can be empty for JSON - will be extracted from file
          file,
          selectedGstin?.id
        );
      
      const result = response.data?.data || response.data;
      let message = response.data?.message || `Records imported successfully`;
      
      // If JSON import detected return period from file, update the selector
      if (result?.returnPeriod && result?.source === 'json') {
        selectReturnPeriod(result.returnPeriod);
        message = `Imported ${result.imported} records for period ${result.returnPeriod}`;
      }
      
      toast.success(message);
      fetchData();
    } catch (error) {
      console.error('Error uploading file:', error);
      toast.error(error.response?.data?.message || 'Failed to import file');
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleDeleteRecord = async (id) => {
    if (!window.confirm('Are you sure you want to delete this record?')) return;
    try {
      await gstr1API.delete(id);
      toast.success('Record deleted');
      fetchData();
    } catch (error) {
      toast.error('Failed to delete record');
    }
  };

  const handleDeleteAll = async () => {
    if (!window.confirm('Are you sure you want to delete all GSTR-1 data for this period?')) return;
    try {
      await gstr1API.deleteByPeriod(selectedClient.id, selectedFinancialYear.id, selectedReturnPeriod, selectedGstin?.id);
      toast.success('All records deleted');
      fetchData();
    } catch (error) {
      toast.error('Failed to delete records');
    }
  };

  const formatCurrency = (value) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
    }).format(value || 0);
  };

  const formatDate = (value) => formatDisplayDate(value);
  const hasAmendmentHistory = (row) => Boolean(
    row?.is_amended ||
    Number(row?.amendment_count || 0) > 0 ||
    (Array.isArray(row?.amendment_history) && row.amendment_history.length > 0)
  );

  const openAmendmentHistory = (row) => {
    setSelectedRecord(row);
    setViewDialogOpen(true);
  };

  const renderAmendmentAction = (row) => {
    if (!hasAmendmentHistory(row)) return null;
    return (
      <Tooltip title="View amendment history">
        <IconButton size="small" color="warning" onClick={() => openAmendmentHistory(row)}>
          <HistoryIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    );
  };

  const renderTransactionSummary = (record, label, key = '') => {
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
            <Typography variant="body2">{record.invoice_date ? formatDate(record.invoice_date) : '-'}</Typography>
          </Grid>
          <Grid item xs={6}>
            <Typography variant="caption" color="text.secondary">Return Period</Typography>
            <Typography variant="body2">{record.return_period || '-'}</Typography>
          </Grid>
          <Grid item xs={6}>
            <Typography variant="caption" color="text.secondary">Taxable</Typography>
            <Typography variant="body2" fontWeight={700}>{formatCurrency(record.taxable_value)}</Typography>
          </Grid>
        </Grid>
      </Paper>
    );
  };

  const normType = useCallback(
    (t) => (t || '').toString().toUpperCase().replace(/\s+/g, ' ').trim(),
    []
  );

  const normGstin = (g) => (g || '').toString().trim().toUpperCase();
  const hasGstin = (row) => Boolean(normGstin(row.receiver_gstin || row.party_gstin));
  const normNoteType = (n) => normType(n || '');
  const isNoteRow = useCallback((row) => {
    const t = normType(row.invoice_type);
    return t.includes('CDNR') || t.includes('CDNUR') ||
      normNoteType(row.note_type).includes('CREDIT') ||
      normNoteType(row.note_type).includes('DEBIT');
  }, [normType]);

  // Filter data by invoice type for tabs
  const b2bData = data.filter(
    (d) => normType(d.invoice_type).startsWith('B2B') && !isNoteRow(d)
  );
  const b2clData = data.filter((d) => normType(d.invoice_type).startsWith('B2CL') && !isNoteRow(d));
  const b2csData = data.filter((d) => {
    const t = normType(d.invoice_type);
    return (t === 'B2C' || t.startsWith('B2CS')) && !isNoteRow(d);
  });
  const b2cData = data.filter(
    (d) => ['B2C', 'B2CS', 'B2CL'].includes(normType(d.invoice_type)) && !isNoteRow(d)
  );
  const cdnrData = data.filter((d) => isNoteRow(d) && hasGstin(d));
  const cdnurData = data.filter((d) => isNoteRow(d) && !hasGstin(d));
  const expGenericData = data.filter((d) => ['EXP', 'EXP-A', 'EXPA'].includes(normType(d.invoice_type)));
  const expIgstData = data.filter((d) => {
    const t = normType(d.invoice_type);
    return t.includes('EXPORT') && t.includes('WITH IGST');
  });
  const expWithoutIgstData = data.filter((d) => {
    const t = normType(d.invoice_type);
    return t.includes('EXPORT') && t.includes('WITHOUT IGST');
  });
  const expData = [...expIgstData, ...expWithoutIgstData, ...expGenericData];
  const sezWithPaymentData = data.filter((d) => {
    const t = normType(d.invoice_type);
    return t === 'SEZWP' || t.includes('SEZ') && t.includes('WITH PAYMENT');
  });
  const sezWithoutPaymentData = data.filter((d) => {
    const t = normType(d.invoice_type);
    return t === 'SEZWOP' || t.includes('SEZ') && t.includes('WITHOUT PAYMENT');
  });
  const exemptedData = data.filter((d) => ['EXEMPTED', 'EXEMPT', 'EXEMP'].includes(normType(d.invoice_type)));
  const nilData = data.filter((d) => {
    const t = normType(d.invoice_type);
    return t === 'NIL' || t === 'NIL RATED';
  });
  const atData = data.filter((d) => ['AT', 'ATADJ'].includes(normType(d.invoice_type)));
  const hsnData = data.filter((d) => normType(d.invoice_type) === 'HSN');

  const toNumber = (value) => {
    const parsed = parseFloat(value || 0);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const buildRowSummary = (rows = []) => rows.reduce(
    (acc, row) => ({
      count: acc.count + 1,
      taxable: acc.taxable + toNumber(row.taxable_value),
      igst: acc.igst + toNumber(row.igst),
      cgst: acc.cgst + toNumber(row.cgst),
      sgst: acc.sgst + toNumber(row.sgst),
      cess: acc.cess + toNumber(row.cess),
      value: acc.value + toNumber(row.invoice_value || row.taxable_value),
    }),
    { count: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, value: 0 }
  );

  const getRowGstin = (row) => normGstin(row.receiver_gstin || row.party_gstin || row.customer_gstin);
  const getRowPartyName = (row) =>
    row.receiver_name || row.receiver_name_fallback || row.customer_name || row.party_name || getRowGstin(row) || 'Unregistered';

  const buildDocumentSummaryRows = (rows = []) => {
    const noteRows = rows.filter(isNoteRow);
    const invoiceRows = rows.filter((row) => {
      const t = normType(row.invoice_type);
      return !isNoteRow(row) && !['HSN', 'NIL', 'NIL RATED', 'EXEMPTED', 'EXEMPT', 'EXEMP', 'AT', 'ATADJ'].includes(t);
    });
    const makeDocRow = (label, docRows) => {
      const numbers = docRows.map((row) => row.invoice_number).filter(Boolean).sort();
      if (!numbers.length) return null;
      return {
        doc_type: label,
        from: numbers[0],
        to: numbers[numbers.length - 1],
        total: numbers.length,
        cancelled: 0,
      };
    };
    return [
      makeDocRow('Invoices', invoiceRows),
      makeDocRow('Credit/Debit Notes', noteRows),
    ].filter(Boolean);
  };

  const documentSummaryRows = buildDocumentSummaryRows(data);
  const sezData = [...sezWithPaymentData, ...sezWithoutPaymentData];
  const nilExemptData = [...nilData, ...exemptedData];
  const totalTax = summary.totalIgst + summary.totalCgst + summary.totalSgst + summary.totalCess;

  const gstr1ViewSections = [
    { key: 'b2b', code: 'B2B', title: '4A, 4B, 4C, 6B, 6C', rows: b2bData, groupByGstin: true },
    { key: 'b2cl', code: 'B2CL', title: 'Large B2C invoices', rows: b2clData, groupByGstin: true },
    { key: 'b2cs', code: 'B2CS', title: 'Small B2C supplies', rows: b2csData, groupByGstin: true },
    { key: 'cdnr', code: 'CDNR', title: 'Registered credit/debit notes', rows: cdnrData, groupByGstin: true },
    { key: 'cdnur', code: 'CDNUR', title: 'Unregistered credit/debit notes', rows: cdnurData, groupByGstin: true },
    { key: 'exp', code: 'EXP', title: 'Exports', rows: expData, groupByGstin: true },
    { key: 'sez', code: 'SEZ', title: 'SEZ with/without payment', rows: sezData, groupByGstin: true },
    { key: 'at', code: 'AT / TXPD', title: 'Advances and adjustments', rows: atData, groupByGstin: true },
    { key: 'nil', code: 'NIL', title: 'Nil, exempt, non-GST', rows: nilExemptData, groupByGstin: true },
    { key: 'hsn', code: 'HSN', title: 'HSN summary', rows: hsnData, type: 'hsn' },
    { key: 'docs', code: 'DOCS', title: 'Document summary', rows: documentSummaryRows, type: 'docs' },
  ].map((section) => ({
    ...section,
    summary: section.type === 'docs'
      ? { count: section.rows.reduce((sum, row) => sum + toNumber(row.total), 0), taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, value: 0 }
      : buildRowSummary(section.rows),
  }));

  const activeGstr1ViewSection =
    gstr1ViewSections.find((section) => section.key === selectedGstr1ViewSection) || gstr1ViewSections[0];
  const gstr1ViewPeriodLabel = hasRange
    ? `${selectedReturnPeriodRange?.from || '-'} - ${selectedReturnPeriodRange?.to || '-'}`
    : (selectedReturnPeriod || '-');

  const handleSelectGstr1ViewSection = (sectionKey) => {
    setSelectedGstr1ViewSection(sectionKey);
    setExpandedViewGroup(null);
  };

  const handleOpenGstr1View = () => {
    const firstPopulatedSection = gstr1ViewSections.find((section) => section.summary.count > 0) || gstr1ViewSections[0];
    setSelectedGstr1ViewSection(firstPopulatedSection.key);
    setExpandedViewGroup(null);
    setGstr1ViewOpen(true);
  };

  const buildViewGroups = (rows = []) => {
    const groups = new Map();
    rows.forEach((row) => {
      const gstin = getRowGstin(row);
      const place = row.place_of_supply || 'Unregistered';
      const key = gstin || `UNREGISTERED-${place}`;
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          gstin: gstin || 'Unregistered',
          partyName: gstin ? getRowPartyName(row) : place,
          rows: [],
          summary: { count: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, value: 0 },
        });
      }
      const group = groups.get(key);
      group.rows.push(row);
      group.summary = buildRowSummary(group.rows);
    });
    return Array.from(groups.values()).sort((a, b) => {
      if (a.gstin === 'Unregistered' && b.gstin !== 'Unregistered') return 1;
      if (a.gstin !== 'Unregistered' && b.gstin === 'Unregistered') return -1;
      return a.gstin.localeCompare(b.gstin);
    });
  };

  const tabTableConfigs = useMemo(() => ([
    {
      key: 'all',
      label: 'All',
      rows: data,
      columns: [
        { id: 'invoice_type', label: 'Type', exportValue: (row) => row.invoice_type || '' },
        { id: 'note_type', label: 'Note Type', exportValue: (row) => row.note_type || row.invoice_type || '' },
        { id: 'return_period', label: 'Return Period', exportValue: (row) => row.return_period || '' },
        { id: 'gstin', label: 'GSTIN', exportValue: (row) => row.receiver_gstin || row.party_gstin || '' },
        { id: 'invoice_number', label: 'Invoice No', exportValue: (row) => row.invoice_number || '' },
        { id: 'invoice_date', label: 'Invoice Date', exportValue: (row) => formatDate(row.invoice_date) },
        { id: 'place_of_supply', label: 'Place of Supply', exportValue: (row) => row.place_of_supply || '' },
        { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
        { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
        { id: 'cgst', label: 'CGST', exportValue: (row) => row.cgst || 0 },
        { id: 'sgst', label: 'SGST', exportValue: (row) => row.sgst || 0 },
        { id: 'actions', label: 'Actions', hideable: false, export: false },
      ],
    },
    {
      key: 'b2b',
      label: 'B2B',
      rows: b2bData,
      columns: [
        { id: 'return_period', label: 'Return Period', exportValue: (row) => row.return_period || '' },
        { id: 'gstin', label: 'GSTIN', exportValue: (row) => row.receiver_gstin || row.party_gstin || '' },
        { id: 'invoice_number', label: 'Invoice No', exportValue: (row) => row.invoice_number || '' },
        { id: 'invoice_date', label: 'Invoice Date', exportValue: (row) => formatDate(row.invoice_date) },
        { id: 'note_type', label: 'Note Type', exportValue: (row) => row.note_type || row.invoice_type },
        { id: 'place_of_supply', label: 'Place of Supply', exportValue: (row) => row.place_of_supply || '' },
        { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
        { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
        { id: 'cgst', label: 'CGST', exportValue: (row) => row.cgst || 0 },
        { id: 'sgst', label: 'SGST', exportValue: (row) => row.sgst || 0 },
        { id: 'actions', label: 'Actions', hideable: false, export: false },
      ],
    },
    {
      key: 'b2c',
      label: 'B2C',
      rows: b2cData,
      columns: [
        { id: 'return_period', label: 'Return Period', exportValue: (row) => row.return_period || '' },
        { id: 'invoice_type', label: 'Type', exportValue: (row) => row.invoice_type || '' },
        { id: 'invoice_number', label: 'Invoice No', exportValue: (row) => row.invoice_number || '' },
        { id: 'note_type', label: 'Note Type', exportValue: (row) => row.note_type || row.invoice_type },
        { id: 'place_of_supply', label: 'Place of Supply', exportValue: (row) => row.place_of_supply || '' },
        { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
        { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
        { id: 'cgst', label: 'CGST', exportValue: (row) => row.cgst || 0 },
        { id: 'sgst', label: 'SGST', exportValue: (row) => row.sgst || 0 },
        { id: 'actions', label: 'Actions', hideable: false, export: false },
      ],
    },
    {
      key: 'cdnr',
      label: 'CDNR',
      rows: cdnrData,
      columns: [
        { id: 'return_period', label: 'Return Period', exportValue: (row) => row.return_period || '' },
        { id: 'gstin', label: 'GSTIN', exportValue: (row) => row.receiver_gstin || '' },
        { id: 'note_number', label: 'Note No', exportValue: (row) => row.invoice_number || '' },
        { id: 'note_date', label: 'Note Date', exportValue: (row) => formatDate(row.invoice_date) },
        { id: 'note_type', label: 'Note Type', exportValue: (row) => row.invoice_type?.includes('-D') ? 'Debit Note' : 'Credit Note' },
        { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
        { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
        { id: 'cgst', label: 'CGST', exportValue: (row) => row.cgst || 0 },
        { id: 'sgst', label: 'SGST', exportValue: (row) => row.sgst || 0 },
        { id: 'actions', label: 'Actions', hideable: false, export: false },
      ],
    },
    {
      key: 'cdnur',
      label: 'CDNUR',
      rows: cdnurData,
      columns: [
        { id: 'return_period', label: 'Return Period', exportValue: (row) => row.return_period || '' },
        { id: 'note_type', label: 'Note Type', exportValue: (row) => row.invoice_type?.includes('-D') ? 'Debit Note' : 'Credit Note' },
        { id: 'note_number', label: 'Note No', exportValue: (row) => row.invoice_number || '' },
        { id: 'note_date', label: 'Note Date', exportValue: (row) => formatDate(row.invoice_date) },
        { id: 'place_of_supply', label: 'Place of Supply', exportValue: (row) => row.place_of_supply || '' },
        { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
        { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
        { id: 'actions', label: 'Actions', hideable: false, export: false },
      ],
    },
    {
      key: 'exp_igst',
      label: 'Export (IGST)',
      rows: expIgstData,
      columns: [
        { id: 'return_period', label: 'Return Period', exportValue: (row) => row.return_period || '' },
        { id: 'invoice_number', label: 'Invoice No', exportValue: (row) => row.invoice_number || '' },
        { id: 'invoice_date', label: 'Invoice Date', exportValue: (row) => formatDate(row.invoice_date) },
        { id: 'export_type', label: 'Export Type', exportValue: (row) => row.invoice_type || 'Export with IGST' },
        { id: 'invoice_value', label: 'Invoice Value', exportValue: (row) => row.invoice_value || 0 },
        { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
        { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
        { id: 'actions', label: 'Actions', hideable: false, export: false },
      ],
    },
    {
      key: 'exp_noigst',
      label: 'Export (No IGST)',
      rows: expWithoutIgstData,
      columns: [
        { id: 'return_period', label: 'Return Period', exportValue: (row) => row.return_period || '' },
        { id: 'invoice_number', label: 'Invoice No', exportValue: (row) => row.invoice_number || '' },
        { id: 'invoice_date', label: 'Invoice Date', exportValue: (row) => formatDate(row.invoice_date) },
        { id: 'export_type', label: 'Export Type', exportValue: (row) => row.invoice_type || 'Export without IGST' },
        { id: 'invoice_value', label: 'Invoice Value', exportValue: (row) => row.invoice_value || 0 },
        { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
        { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
        { id: 'actions', label: 'Actions', hideable: false, export: false },
      ],
    },
    {
      key: 'sezwp',
      label: 'SEZ w/ Pay',
      rows: sezWithPaymentData,
      columns: [
        { id: 'return_period', label: 'Return Period', exportValue: (row) => row.return_period || '' },
        { id: 'invoice_number', label: 'Invoice No', exportValue: (row) => row.invoice_number || '' },
        { id: 'invoice_date', label: 'Invoice Date', exportValue: (row) => formatDate(row.invoice_date) },
        { id: 'invoice_type', label: 'Type', exportValue: (row) => row.invoice_type || 'SEZWP' },
        { id: 'invoice_value', label: 'Invoice Value', exportValue: (row) => row.invoice_value || 0 },
        { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
        { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
        { id: 'actions', label: 'Actions', hideable: false, export: false },
      ],
    },
    {
      key: 'sezwop',
      label: 'SEZ w/o Pay',
      rows: sezWithoutPaymentData,
      columns: [
        { id: 'return_period', label: 'Return Period', exportValue: (row) => row.return_period || '' },
        { id: 'invoice_number', label: 'Invoice No', exportValue: (row) => row.invoice_number || '' },
        { id: 'invoice_date', label: 'Invoice Date', exportValue: (row) => formatDate(row.invoice_date) },
        { id: 'invoice_type', label: 'Type', exportValue: (row) => row.invoice_type || 'SEZWOP' },
        { id: 'invoice_value', label: 'Invoice Value', exportValue: (row) => row.invoice_value || 0 },
        { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
        { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
        { id: 'actions', label: 'Actions', hideable: false, export: false },
      ],
    },
    {
      key: 'exempted',
      label: 'Exempted',
      rows: exemptedData,
      columns: [
        { id: 'return_period', label: 'Return Period', exportValue: (row) => row.return_period || '' },
        { id: 'invoice_number', label: 'Invoice No', exportValue: (row) => row.invoice_number || '' },
        { id: 'invoice_date', label: 'Invoice Date', exportValue: (row) => formatDate(row.invoice_date) },
        { id: 'note_type', label: 'Note Type', exportValue: (row) => row.note_type || '' },
        { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
        { id: 'actions', label: 'Actions', hideable: false, export: false },
      ],
    },
    {
      key: 'at',
      label: 'AT',
      rows: atData,
      columns: [
        { id: 'return_period', label: 'Return Period', exportValue: (row) => row.return_period || '' },
        { id: 'type', label: 'Type', exportValue: (row) => row.invoice_type === 'AT' ? 'Advance' : 'Adjustment' },
        { id: 'place_of_supply', label: 'Place of Supply', exportValue: (row) => row.place_of_supply || '' },
        { id: 'advance_amount', label: 'Advance Amount', exportValue: (row) => row.taxable_value || 0 },
        { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
        { id: 'cgst', label: 'CGST', exportValue: (row) => row.cgst || 0 },
        { id: 'sgst', label: 'SGST', exportValue: (row) => row.sgst || 0 },
        { id: 'actions', label: 'Actions', hideable: false, export: false },
      ],
    },
    {
      key: 'nil',
      label: 'NIL',
      rows: nilData,
      columns: [
        { id: 'return_period', label: 'Return Period', exportValue: (row) => row.return_period || '' },
        { id: 'description', label: 'Description', exportValue: (row) => row.description || 'Nil/Exempt Supply' },
        { id: 'nil_rated', label: 'Nil Rated', exportValue: (row) => row.nil_rated || 0 },
        { id: 'exempted', label: 'Exempted', exportValue: (row) => row.exempted || 0 },
        { id: 'non_gst', label: 'Non-GST', exportValue: (row) => row.non_gst || 0 },
        { id: 'actions', label: 'Actions', hideable: false, export: false },
      ],
    },
    {
      key: 'exp_misc',
      label: 'EXP (Other)',
      rows: expGenericData,
      columns: [
        { id: 'invoice_number', label: 'Invoice No', exportValue: (row) => row.invoice_number || '' },
        { id: 'invoice_date', label: 'Invoice Date', exportValue: (row) => formatDate(row.invoice_date) },
        { id: 'export_type', label: 'Export Type', exportValue: (row) => row.invoice_type || 'Export' },
        { id: 'invoice_value', label: 'Invoice Value', exportValue: (row) => row.invoice_value || 0 },
        { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
        { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
        { id: 'actions', label: 'Actions', hideable: false, export: false },
      ],
    },
    {
      key: 'hsn',
      label: 'HSN',
      rows: hsnData,
      columns: [
        { id: 'return_period', label: 'Return Period', exportValue: (row) => row.return_period || '' },
        { id: 'hsn_code', label: 'HSN Code', exportValue: (row) => row.hsn_code || '' },
        { id: 'description', label: 'Description', exportValue: (row) => row.description || '' },
        { id: 'uqc', label: 'UQC', exportValue: (row) => row.uqc || '' },
        { id: 'quantity', label: 'Quantity', exportValue: (row) => row.quantity || 0 },
        { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
        { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
        { id: 'cgst', label: 'CGST', exportValue: (row) => row.cgst || 0 },
        { id: 'sgst', label: 'SGST', exportValue: (row) => row.sgst || 0 },
        { id: 'actions', label: 'Actions', hideable: false, export: false },
      ],
    },
  ]), [
    b2bData,
    b2cData,
    cdnrData,
    cdnurData,
    expIgstData,
    expWithoutIgstData,
    sezWithPaymentData,
    sezWithoutPaymentData,
    exemptedData,
    expGenericData,
    atData,
    nilData,
    hsnData,
    formatDate,
  ]);

  const [visibleColumnsMap, setVisibleColumnsMap] = useState({});

  useEffect(() => {
    if (!tabTableConfigs.length) return;
    setVisibleColumnsMap((prev) => {
      const next = { ...prev };
      tabTableConfigs.forEach((cfg) => {
        if (!next[cfg.key]) {
          next[cfg.key] = cfg.columns.map((col) => col.id);
        }
      });
      return next;
    });
  }, [tabTableConfigs]);

  const activeTableConfig = tabTableConfigs[activeTab];
  const visibleColumns = activeTableConfig
    ? (visibleColumnsMap[activeTableConfig.key] || activeTableConfig.columns.map((col) => col.id))
    : [];

  const handleVisibleColumnsChange = (next) => {
    if (!activeTableConfig) return;
    setVisibleColumnsMap((prev) => ({ ...prev, [activeTableConfig.key]: next }));
  };

  const numericColumns = new Set([
    'taxable_value',
    'igst',
    'cgst',
    'sgst',
    'cess',
    'invoice_value',
    'advance_amount',
    'eligible_itc',
    'nil_rated',
    'exempted',
    'non_gst',
  ]);

  const renderCellValue = (col, row) => {
    const id = col.id;
    if (id === 'actions') return null;

    if (id === 'invoice_date' || id === 'note_date') {
      return row[id] ? formatDate(row[id]) : '-';
    }
    if (id === 'return_period') {
      return row.return_period || '-';
    }
    if (id === 'note_type') {
      const label = row.note_type || row.invoice_type || '-';
      const u = label.toUpperCase();
      const isDebit = u.includes('DEBIT') || u.includes('-D');
      const isCredit = u.includes('CREDIT') || u.includes('-C');
      return (
        <Chip
          label={label}
          size="small"
          color={isDebit ? 'warning' : isCredit ? 'info' : 'default'}
          sx={{ height: 22, fontSize: '0.75rem' }}
        />
      );
    }
    if (id === 'invoice_type') {
      return <Chip label={row.invoice_type || '-'} size="small" />;
    }
    if (numericColumns.has(id)) {
      return formatCurrency(row[id]);
    }
    return row[id] || '-';
  };

  const tableSx = useMemo(
    () => (activeTableConfig ? buildColumnVisibilityStyles(activeTableConfig.columns, visibleColumns) : {}),
    [activeTableConfig, visibleColumns]
  );

  const handleExportCsv = () => {
    if (!activeTableConfig || !activeTableConfig.rows.length) {
      toast.error('No data to export');
      return;
    }
    const exportColumns = getVisibleColumns(
      activeTableConfig.columns.filter((col) => col.export !== false),
      visibleColumns
    );
    const fyName = selectedFinancialYear?.year_name || 'FY';
    downloadCsv(`gstr1_${activeTableConfig.key}_${fyName}.csv`, activeTableConfig.rows, exportColumns);
  };

  // Keyboard shortcuts
  useKeyboardShortcuts({
    'ctrl+e': handleExportCsv,
    'ctrl+r': () => fetchData(),
    'ctrl+h': () => setUploadsDrawerOpen(true),
    'escape': () => {
      setViewDialogOpen(false);
      setGstr1ViewOpen(false);
      setUploadsDrawerOpen(false);
      bulkSelection.deselectAll();
    },
  }, !!selectedClient);

  // Handle bulk delete for selected items
  const handleBulkDelete = async () => {
    if (!bulkSelection.hasSelection) return;
    if (!window.confirm(`Delete ${bulkSelection.selectionCount} selected records?`)) return;
    
    try {
      await Promise.all(bulkSelection.selectedItems.map(item => gstr1API.delete(item.id)));
      toast.success(`${bulkSelection.selectionCount} records deleted`);
      bulkSelection.deselectAll();
      fetchData();
    } catch (error) {
      toast.error('Failed to delete some records');
    }
  };

  const renderGstr1ViewTransactionTable = (rows = []) => (
    <TableContainer sx={{ maxHeight: 360 }}>
      <Table size="small" stickyHeader sx={compactTableSx}>
        <TableHead>
          <TableRow>
            <TableCell>Type</TableCell>
            <TableCell>GSTIN</TableCell>
            <TableCell>Party</TableCell>
            <TableCell>Invoice / Note No</TableCell>
            <TableCell>Date</TableCell>
            <TableCell>POS</TableCell>
            <TableCell align="right">Taxable</TableCell>
            <TableCell align="right">IGST</TableCell>
            <TableCell align="right">CGST</TableCell>
            <TableCell align="right">SGST</TableCell>
            <TableCell align="right">CESS</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={11} align="center" sx={{ py: 4 }}>
                <Typography color="text.secondary">No transactions found</Typography>
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row, index) => (
              <TableRow key={row.id || `${row.invoice_number}-${index}`} hover>
                <TableCell>{row.invoice_type || '-'}</TableCell>
                <TableCell sx={{ fontFamily: 'monospace' }}>{getRowGstin(row) || '-'}</TableCell>
                <TableCell>{getRowPartyName(row)}</TableCell>
                <TableCell sx={{ fontFamily: 'monospace' }}>{row.invoice_number || '-'}</TableCell>
                <TableCell>{row.invoice_date ? formatDate(row.invoice_date) : '-'}</TableCell>
                <TableCell>{row.place_of_supply || '-'}</TableCell>
                <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                <TableCell align="right">{formatCurrency(row.cgst)}</TableCell>
                <TableCell align="right">{formatCurrency(row.sgst)}</TableCell>
                <TableCell align="right">{formatCurrency(row.cess)}</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </TableContainer>
  );

  const renderGstr1ViewGroups = (section) => {
    const groups = buildViewGroups(section.rows);
    return (
      <TableContainer sx={{ maxHeight: 460 }}>
        <Table size="small" stickyHeader sx={compactTableSx}>
          <TableHead>
            <TableRow>
              <TableCell width={48}></TableCell>
              <TableCell>GSTIN / Group</TableCell>
              <TableCell>Name / POS</TableCell>
              <TableCell align="right">Transactions</TableCell>
              <TableCell align="right">Taxable</TableCell>
              <TableCell align="right">IGST</TableCell>
              <TableCell align="right">CGST</TableCell>
              <TableCell align="right">SGST</TableCell>
              <TableCell align="right">CESS</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {groups.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} align="center" sx={{ py: 4 }}>
                  <Typography color="text.secondary">No records found</Typography>
                </TableCell>
              </TableRow>
            ) : (
              groups.map((group) => (
                <Fragment key={group.key}>
                  <TableRow
                    hover
                    sx={{ cursor: 'pointer' }}
                    onClick={() => setExpandedViewGroup(expandedViewGroup === group.key ? null : group.key)}
                  >
                    <TableCell>
                      <IconButton size="small">
                        {expandedViewGroup === group.key ? <ExpandLessIcon /> : <ExpandMoreIcon />}
                      </IconButton>
                    </TableCell>
                    <TableCell>
                      <Chip
                        label={group.gstin}
                        size="small"
                        variant="outlined"
                        sx={{ fontFamily: group.gstin === 'Unregistered' ? 'inherit' : 'monospace' }}
                      />
                    </TableCell>
                    <TableCell>{group.partyName || '-'}</TableCell>
                    <TableCell align="right">{group.summary.count}</TableCell>
                    <TableCell align="right">{formatCurrency(group.summary.taxable)}</TableCell>
                    <TableCell align="right">{formatCurrency(group.summary.igst)}</TableCell>
                    <TableCell align="right">{formatCurrency(group.summary.cgst)}</TableCell>
                    <TableCell align="right">{formatCurrency(group.summary.sgst)}</TableCell>
                    <TableCell align="right">{formatCurrency(group.summary.cess)}</TableCell>
                  </TableRow>
                  {expandedViewGroup === group.key && (
                    <TableRow>
                      <TableCell colSpan={9} sx={{ p: 0, bgcolor: '#fafafa' }}>
                        <Box sx={{ p: 1.5 }}>
                          {renderGstr1ViewTransactionTable(group.rows)}
                        </Box>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>
    );
  };

  const renderHsnViewTable = (rows = []) => (
    <TableContainer sx={{ maxHeight: 420 }}>
      <Table size="small" stickyHeader sx={compactTableSx}>
        <TableHead>
          <TableRow>
            <TableCell>HSN Code</TableCell>
            <TableCell>Description</TableCell>
            <TableCell>UQC</TableCell>
            <TableCell align="right">Qty</TableCell>
            <TableCell align="right">Rate</TableCell>
            <TableCell align="right">Taxable</TableCell>
            <TableCell align="right">IGST</TableCell>
            <TableCell align="right">CGST</TableCell>
            <TableCell align="right">SGST</TableCell>
            <TableCell align="right">CESS</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={10} align="center" sx={{ py: 4 }}>
                <Typography color="text.secondary">No HSN records found</Typography>
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row, index) => (
              <TableRow key={row.id || `${row.hsn_code}-${index}`} hover>
                <TableCell>{row.hsn_code || '-'}</TableCell>
                <TableCell>{row.description || '-'}</TableCell>
                <TableCell>{row.uqc || '-'}</TableCell>
                <TableCell align="right">{row.quantity || '-'}</TableCell>
                <TableCell align="right">{row.rate || row.tax_rate || '-'}</TableCell>
                <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                <TableCell align="right">{formatCurrency(row.cgst)}</TableCell>
                <TableCell align="right">{formatCurrency(row.sgst)}</TableCell>
                <TableCell align="right">{formatCurrency(row.cess)}</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </TableContainer>
  );

  const renderDocumentSummaryViewTable = (rows = []) => (
    <TableContainer sx={{ maxHeight: 320 }}>
      <Table size="small" stickyHeader sx={compactTableSx}>
        <TableHead>
          <TableRow>
            <TableCell>Document Type</TableCell>
            <TableCell>From</TableCell>
            <TableCell>To</TableCell>
            <TableCell align="right">Total</TableCell>
            <TableCell align="right">Cancelled</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5} align="center" sx={{ py: 4 }}>
                <Typography color="text.secondary">No document summary found</Typography>
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row, index) => (
              <TableRow key={`${row.doc_type}-${index}`} hover>
                <TableCell>{row.doc_type}</TableCell>
                <TableCell sx={{ fontFamily: 'monospace' }}>{row.from}</TableCell>
                <TableCell sx={{ fontFamily: 'monospace' }}>{row.to}</TableCell>
                <TableCell align="right">{row.total}</TableCell>
                <TableCell align="right">{row.cancelled}</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </TableContainer>
  );

  const renderGstr1ViewDetail = () => {
    if (!activeGstr1ViewSection) return null;
    const section = activeGstr1ViewSection;
    return (
      <Paper variant="outlined" sx={{ borderRadius: 1, overflow: 'hidden' }}>
        <Box
          sx={{
            p: 1.5,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 2,
            bgcolor: '#f8fafc',
            borderBottom: '1px solid',
            borderColor: 'divider',
          }}
        >
          <Box>
            <Typography variant="subtitle1" fontWeight={800}>{section.code}</Typography>
            <Typography variant="caption" color="text.secondary">{section.title}</Typography>
          </Box>
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <Typography variant="body2"><strong>{section.summary.count}</strong> records</Typography>
            <Typography variant="body2"><strong>{formatCurrency(section.summary.taxable)}</strong> taxable</Typography>
            <Typography variant="body2"><strong>{formatCurrency(section.summary.igst + section.summary.cgst + section.summary.sgst + section.summary.cess)}</strong> tax</Typography>
          </Box>
        </Box>
        <Box sx={{ p: 1.5 }}>
          {section.type === 'hsn'
            ? renderHsnViewTable(section.rows)
            : section.type === 'docs'
              ? renderDocumentSummaryViewTable(section.rows)
              : renderGstr1ViewGroups(section)}
        </Box>
      </Paper>
    );
  };

  // Show skeleton while initial loading
  if (loading && data.length === 0) {
    return <PageSkeleton showScorecard={true} tableColumns={8} />;
  }

  if (!selectedClient) {
    return (
      <Box sx={{ p: 2 }} className="fade-in">
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
          <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">GSTR-1 Import</Typography>
          <ClientSelector />
        </Box>
        <Alert severity="info" sx={{ borderRadius: 3, background: 'linear-gradient(135deg, #3b82f610 0%, #6366f110 100%)', border: '1px solid #6366f130' }}>Please select a client to get started.</Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2 }} className="fade-in">
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">
          GSTR-1 Import
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
          <ClientSelector />
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileUpload}
            accept=".json,.xlsx,.xls,.csv"
            style={{ display: 'none' }}
          />
          <Tooltip title="Import JSON/Excel" arrow>
            <span>
              <IconButton
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                sx={{
                  background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
                  color: 'white',
                  '&:hover': { background: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)' },
                  '&.Mui-disabled': { background: 'grey.300', color: 'grey.500' },
                }}
              >
                {uploading ? <CircularProgress size={20} color="inherit" /> : <UploadIcon />}
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title="Upload History" arrow>
            <IconButton
              onClick={() => setUploadsDrawerOpen(true)}
              sx={{ border: '1px solid', borderColor: 'divider' }}
            >
              <HistoryIcon />
            </IconButton>
          </Tooltip>
          <Tooltip title="Import from GST Portal downloads" arrow>
            <span>
              <IconButton
                onClick={() => setPortalImportOpen(true)}
                disabled={!selectedFinancialYear?.id}
                sx={{ border: '1px solid', borderColor: 'divider' }}
              >
                <PortalImportIcon />
              </IconButton>
            </span>
          </Tooltip>
          <Button
            variant="outlined"
            size="small"
            startIcon={<ViewIcon />}
            onClick={handleOpenGstr1View}
            disabled={!selectedFinancialYear?.id}
            sx={{ textTransform: 'none', borderRadius: 1, minHeight: 36, fontWeight: 700 }}
          >
            GSTR 1 View
          </Button>
          <Tooltip title="Export CSV" arrow>
            <span>
              <IconButton
                onClick={handleExportCsv}
                disabled={!activeTableConfig || activeTableConfig.rows.length === 0}
                sx={{ border: '1px solid', borderColor: 'divider' }}
              >
                <DownloadIcon />
              </IconButton>
            </span>
          </Tooltip>
          <ColumnVisibilityMenu
            columns={activeTableConfig?.columns || []}
            visibleColumns={visibleColumns}
            onChange={handleVisibleColumnsChange}
          />
          {data.length > 0 && (
            <Tooltip title="Delete All" arrow>
              <IconButton
                color="error"
                onClick={handleDeleteAll}
                sx={{ border: '1px solid', borderColor: 'error.main' }}
              >
                <DeleteIcon />
              </IconButton>
            </Tooltip>
          )}
        </Box>
      </Box>

      {/* Client & Financial Year Selector */}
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

      {/* Summary Cards */}
      {data.length > 0 && (
        <Box sx={{ mb: 2 }}>
          <Box 
            sx={{ 
              display: 'flex', 
              alignItems: 'center', 
              mb: scorecardCollapsed ? 0 : 1,
              cursor: 'pointer',
              '&:hover': { opacity: 0.8 },
            }}
            onClick={toggleScorecardCollapse}
          >
            <IconButton size="small" sx={{ mr: 0.5, p: 0.25 }}>
              {scorecardCollapsed ? <ExpandMoreIcon fontSize="small" /> : <ExpandLessIcon fontSize="small" />}
            </IconButton>
            <Typography variant="body2" color="text.secondary" fontWeight={500}>
              Summary {scorecardCollapsed ? '(Click to expand)' : ''}
            </Typography>
          </Box>
          <Collapse in={!scorecardCollapsed} timeout={300}>
            <Grid container spacing={2}>
              <Grid item xs={12} sm={6} md={2}>
                <Card>
                  <CardContent>
                    <Typography color="text.secondary" variant="body2">Total Invoices</Typography>
                    <Typography variant="h5" fontWeight="bold">{summary.totalInvoices}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card>
                  <CardContent>
                    <Typography color="text.secondary" variant="body2">Taxable Value</Typography>
                    <Typography variant="h6" fontWeight="bold">{formatCurrency(summary.totalTaxableValue)}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card>
                  <CardContent>
                    <Typography color="text.secondary" variant="body2">IGST</Typography>
                    <Typography variant="h6" fontWeight="bold">{formatCurrency(summary.totalIgst)}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card>
                  <CardContent>
                    <Typography color="text.secondary" variant="body2">CGST</Typography>
                    <Typography variant="h6" fontWeight="bold">{formatCurrency(summary.totalCgst)}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card>
                  <CardContent>
                    <Typography color="text.secondary" variant="body2">SGST</Typography>
                    <Typography variant="h6" fontWeight="bold">{formatCurrency(summary.totalSgst)}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card>
                  <CardContent>
                    <Typography color="text.secondary" variant="body2">CESS</Typography>
                    <Typography variant="h6" fontWeight="bold">{formatCurrency(summary.totalCess)}</Typography>
                  </CardContent>
                </Card>
              </Grid>
            </Grid>
          </Collapse>
        </Box>
      )}

      {/* Data Tabs */}
      <Paper sx={{ width: '100%' }}>
        <Tabs 
          value={activeTab} 
          onChange={(e, v) => setActiveTab(v)} 
          sx={{ borderBottom: 1, borderColor: 'divider' }}
          variant="scrollable"
          scrollButtons="auto"
        >
          <Tab label={`All (${data.length})`} />
          <Tab label={`B2B (${b2bData.length})`} />
          <Tab label={`B2C (${b2cData.length})`} />
          <Tab label={`CDNR (${cdnrData.length})`} />
          <Tab label={`CDNUR (${cdnurData.length})`} />
          <Tab label={`Export IGST (${expIgstData.length})`} />
          <Tab label={`Export No IGST (${expWithoutIgstData.length})`} />
          <Tab label={`SEZ w/ Pay (${sezWithPaymentData.length})`} />
          <Tab label={`SEZ w/o Pay (${sezWithoutPaymentData.length})`} />
          <Tab label={`Exempted (${exemptedData.length})`} />
          <Tab label={`AT (${atData.length})`} />
          <Tab label={`NIL (${nilData.length})`} />
          <Tab label={`HSN (${hsnData.length})`} />
        </Tabs>

        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
            <CircularProgress />
          </Box>
        ) : (
          <>
            {/* All Tab */}
            {activeTab === 0 && (
              <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                <Table size="small" stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Type</TableCell>
                      <TableCell>Note Type</TableCell>
                      <TableCell>Return Period</TableCell>
                      <TableCell>GSTIN</TableCell>
                      <TableCell>Invoice No</TableCell>
                      <TableCell>Invoice Date</TableCell>
                      <TableCell>Place of Supply</TableCell>
                      <TableCell align="right">Taxable Value</TableCell>
                      <TableCell align="right">IGST</TableCell>
                      <TableCell align="right">CGST</TableCell>
                      <TableCell align="right">SGST</TableCell>
                      <TableCell align="center">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={12} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">No records found</Typography>
                        </TableCell>
                      </TableRow>
                    ) : (
                      getPaginatedData(data).map((row) => (
                        <TableRow key={row.id} hover>
                          <TableCell>{row.invoice_type || '-'}</TableCell>
                          <TableCell>{row.note_type || '-'}</TableCell>
                          <TableCell>{row.return_period || '-'}</TableCell>
                          <TableCell>{row.receiver_gstin || row.party_gstin || '-'}</TableCell>
                          <TableCell>{row.invoice_number || '-'}</TableCell>
                          <TableCell>{row.invoice_date ? formatDate(row.invoice_date) : '-'}</TableCell>
                          <TableCell>{row.place_of_supply || '-'}</TableCell>
                          <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.cgst)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.sgst)}</TableCell>
                          <TableCell align="center">
                            {renderAmendmentAction(row)}
                            <Tooltip title="View">
                              <IconButton size="small" onClick={() => { setSelectedRecord(row); setViewDialogOpen(true); }}>
                                <ViewIcon />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete">
                              <IconButton size="small" color="error" onClick={() => handleDeleteRecord(row.id)}>
                                <DeleteIcon />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {/* B2B Tab */}
            {activeTab === 1 && (
              <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                <Table size="small" stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Return Period</TableCell>
                      <TableCell>GSTIN</TableCell>
                      <TableCell>Invoice No</TableCell>
                      <TableCell>Invoice Date</TableCell>
                      <TableCell>Note Type</TableCell>
                      <TableCell>Place of Supply</TableCell>
                      <TableCell align="right">Taxable Value</TableCell>
                      <TableCell align="right">IGST</TableCell>
                      <TableCell align="right">CGST</TableCell>
                      <TableCell align="right">SGST</TableCell>
                      <TableCell align="center">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {b2bData.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={11} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">No B2B data found</Typography>
                        </TableCell>
                      </TableRow>
                    ) : (
                      getPaginatedData(b2bData).map((row) => (
                        <TableRow key={row.id} hover>
                          <TableCell>{row.return_period || '-'}</TableCell>
                          <TableCell>{row.receiver_gstin || row.party_gstin || '-'}</TableCell>
                          <TableCell>{row.invoice_number}</TableCell>
                          <TableCell>{row.invoice_date ? formatDate(row.invoice_date) : '-'}</TableCell>
                          <TableCell>{row.note_type || row.invoice_type || '-'}</TableCell>
                          <TableCell>{row.place_of_supply}</TableCell>
                          <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.cgst)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.sgst)}</TableCell>
                          <TableCell align="center">
                            {renderAmendmentAction(row)}
                            <Tooltip title="View">
                              <IconButton size="small" onClick={() => { setSelectedRecord(row); setViewDialogOpen(true); }}>
                                <ViewIcon />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete">
                              <IconButton size="small" color="error" onClick={() => handleDeleteRecord(row.id)}>
                                <DeleteIcon />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {/* B2C Tab */}
            {activeTab === 2 && (
              <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                <Table size="small" stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Return Period</TableCell>
                      <TableCell>Type</TableCell>
                      <TableCell>Invoice No</TableCell>
                      <TableCell>Note Type</TableCell>
                      <TableCell>Place of Supply</TableCell>
                      <TableCell align="right">Taxable Value</TableCell>
                      <TableCell align="right">IGST</TableCell>
                      <TableCell align="right">CGST</TableCell>
                      <TableCell align="right">SGST</TableCell>
                      <TableCell align="center">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {b2cData.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={10} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">No B2C data found</Typography>
                        </TableCell>
                      </TableRow>
                    ) : (
                      getPaginatedData(b2cData).map((row) => (
                        <TableRow key={row.id} hover>
                          <TableCell>{row.return_period || '-'}</TableCell>
                          <TableCell>
                            <Chip 
                              label={row.invoice_type} 
                              size="small" 
                              color={row.invoice_type === 'B2CL' ? 'primary' : 'default'}
                            />
                          </TableCell>
                          <TableCell>{row.invoice_number || '-'}</TableCell>
                          <TableCell>{row.note_type || row.invoice_type || '-'}</TableCell>
                          <TableCell>{row.place_of_supply}</TableCell>
                          <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.cgst)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.sgst)}</TableCell>
                          <TableCell align="center">
                            {renderAmendmentAction(row)}
                            <Tooltip title="View">
                              <IconButton size="small" onClick={() => { setSelectedRecord(row); setViewDialogOpen(true); }}>
                                <ViewIcon />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete">
                              <IconButton size="small" color="error" onClick={() => handleDeleteRecord(row.id)}>
                                <DeleteIcon />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {/* CDNR Tab */}
            {activeTab === 3 && (
              <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                <Table size="small" stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Return Period</TableCell>
                      <TableCell>GSTIN</TableCell>
                      <TableCell>Note No</TableCell>
                      <TableCell>Note Date</TableCell>
                      <TableCell>Note Type</TableCell>
                      <TableCell align="right">Taxable Value</TableCell>
                      <TableCell align="right">IGST</TableCell>
                      <TableCell align="right">CGST</TableCell>
                      <TableCell align="right">SGST</TableCell>
                      <TableCell align="center">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {cdnrData.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={10} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">No CDNR data found</Typography>
                        </TableCell>
                      </TableRow>
                    ) : (
                      getPaginatedData(cdnrData).map((row) => (
                        <TableRow key={row.id} hover>
                          <TableCell>{row.return_period || '-'}</TableCell>
                          <TableCell>{row.receiver_gstin || '-'}</TableCell>
                          <TableCell>{row.invoice_number}</TableCell>
                          <TableCell>{row.invoice_date ? formatDate(row.invoice_date) : '-'}</TableCell>
                          <TableCell>
                            <Chip
                              label={row.invoice_type?.includes('-D') ? 'Debit Note' : 'Credit Note'}
                              size="small"
                              color={row.invoice_type?.includes('-D') ? 'warning' : 'info'}
                            />
                          </TableCell>
                          <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.cgst)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.sgst)}</TableCell>
                          <TableCell align="center">
                            {renderAmendmentAction(row)}
                            <Tooltip title="View">
                              <IconButton size="small" onClick={() => { setSelectedRecord(row); setViewDialogOpen(true); }}>
                                <ViewIcon />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete">
                              <IconButton size="small" color="error" onClick={() => handleDeleteRecord(row.id)}>
                                <DeleteIcon />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {/* CDNUR Tab */}
            {activeTab === 4 && (
              <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                <Table size="small" stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Return Period</TableCell>
                      <TableCell>Note Type</TableCell>
                      <TableCell>Note No</TableCell>
                      <TableCell>Note Date</TableCell>
                      <TableCell>Place of Supply</TableCell>
                      <TableCell align="right">Taxable Value</TableCell>
                      <TableCell align="right">IGST</TableCell>
                      <TableCell align="center">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {cdnurData.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">No CDNUR data found</Typography>
                        </TableCell>
                      </TableRow>
                    ) : (
                      getPaginatedData(cdnurData).map((row) => (
                        <TableRow key={row.id} hover>
                          <TableCell>{row.return_period || '-'}</TableCell>
                          <TableCell>
                            <Chip
                              label={row.invoice_type?.includes('-D') ? 'Debit Note' : 'Credit Note'}
                              size="small"
                              color={row.invoice_type?.includes('-D') ? 'warning' : 'info'}
                            />
                          </TableCell>
                          <TableCell>{row.invoice_number}</TableCell>
                          <TableCell>{row.invoice_date ? formatDate(row.invoice_date) : '-'}</TableCell>
                          <TableCell>{row.place_of_supply}</TableCell>
                          <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                          <TableCell align="center">
                            {renderAmendmentAction(row)}
                            <Tooltip title="View">
                              <IconButton size="small" onClick={() => { setSelectedRecord(row); setViewDialogOpen(true); }}>
                                <ViewIcon />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete">
                              <IconButton size="small" color="error" onClick={() => handleDeleteRecord(row.id)}>
                                <DeleteIcon />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {/* Export IGST Tab */}
            {activeTab === 5 && (
              <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                <Table size="small" stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Return Period</TableCell>
                      <TableCell>Invoice No</TableCell>
                      <TableCell>Invoice Date</TableCell>
                      <TableCell>Note Type</TableCell>
                      <TableCell>Export Type</TableCell>
                      <TableCell align="right">Invoice Value</TableCell>
                      <TableCell align="right">Taxable Value</TableCell>
                      <TableCell align="right">IGST</TableCell>
                      <TableCell align="center">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {expIgstData.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={9} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">No Export IGST data found</Typography>
                        </TableCell>
                      </TableRow>
                    ) : (
                      getPaginatedData(expIgstData).map((row) => (
                        <TableRow key={row.id} hover>
                          <TableCell>{row.return_period || '-'}</TableCell>
                          <TableCell>{row.invoice_number}</TableCell>
                          <TableCell>{row.invoice_date ? formatDate(row.invoice_date) : '-'}</TableCell>
                          <TableCell>{row.note_type || '-'}</TableCell>
                          <TableCell>{row.invoice_type || 'Export with IGST'}</TableCell>
                          <TableCell align="right">{formatCurrency(row.invoice_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                          <TableCell align="center">
                            <Tooltip title="View">
                              <IconButton size="small" onClick={() => { setSelectedRecord(row); setViewDialogOpen(true); }}>
                                <ViewIcon />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete">
                              <IconButton size="small" color="error" onClick={() => handleDeleteRecord(row.id)}>
                                <DeleteIcon />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {/* Export without IGST Tab */}
            {activeTab === 6 && (
              <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                <Table size="small" stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Return Period</TableCell>
                      <TableCell>Invoice No</TableCell>
                      <TableCell>Invoice Date</TableCell>
                      <TableCell>Note Type</TableCell>
                      <TableCell>Export Type</TableCell>
                      <TableCell align="right">Invoice Value</TableCell>
                      <TableCell align="right">Taxable Value</TableCell>
                      <TableCell align="right">IGST</TableCell>
                      <TableCell align="center">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {expWithoutIgstData.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={9} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">No Export (without IGST) data found</Typography>
                        </TableCell>
                      </TableRow>
                    ) : (
                      getPaginatedData(expWithoutIgstData).map((row) => (
                        <TableRow key={row.id} hover>
                          <TableCell>{row.return_period || '-'}</TableCell>
                          <TableCell>{row.invoice_number}</TableCell>
                          <TableCell>{row.invoice_date ? formatDate(row.invoice_date) : '-'}</TableCell>
                          <TableCell>{row.note_type || '-'}</TableCell>
                          <TableCell>{row.invoice_type || 'Export without IGST'}</TableCell>
                          <TableCell align="right">{formatCurrency(row.invoice_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                          <TableCell align="center">
                            <Tooltip title="View">
                              <IconButton size="small" onClick={() => { setSelectedRecord(row); setViewDialogOpen(true); }}>
                                <ViewIcon />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete">
                              <IconButton size="small" color="error" onClick={() => handleDeleteRecord(row.id)}>
                                <DeleteIcon />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {/* SEZ with Payment Tab */}
            {activeTab === 12 && (
              <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                <Table size="small" stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Invoice No</TableCell>
                      <TableCell>Invoice Date</TableCell>
                      <TableCell>Type</TableCell>
                      <TableCell align="right">Invoice Value</TableCell>
                      <TableCell align="right">Taxable Value</TableCell>
                      <TableCell align="right">IGST</TableCell>
                      <TableCell align="center">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {sezWithPaymentData.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">No SEZ w/ Payment data found</Typography>
                        </TableCell>
                      </TableRow>
                    ) : (
                      getPaginatedData(sezWithPaymentData).map((row) => (
                        <TableRow key={row.id} hover>
                          <TableCell>{row.invoice_number}</TableCell>
                          <TableCell>{row.invoice_date ? formatDate(row.invoice_date) : '-'}</TableCell>
                          <TableCell>{row.invoice_type || 'SEZWP'}</TableCell>
                          <TableCell align="right">{formatCurrency(row.invoice_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                          <TableCell align="center">
                            <Tooltip title="View">
                              <IconButton size="small" onClick={() => { setSelectedRecord(row); setViewDialogOpen(true); }}>
                                <ViewIcon />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete">
                              <IconButton size="small" color="error" onClick={() => handleDeleteRecord(row.id)}>
                                <DeleteIcon />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {/* SEZ without Payment Tab */}
            {activeTab === 7 && (
              <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                <Table size="small" stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Invoice No</TableCell>
                      <TableCell>Invoice Date</TableCell>
                      <TableCell>Type</TableCell>
                      <TableCell align="right">Invoice Value</TableCell>
                      <TableCell align="right">Taxable Value</TableCell>
                      <TableCell align="right">IGST</TableCell>
                      <TableCell align="center">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {sezWithoutPaymentData.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">No SEZ w/o Payment data found</Typography>
                        </TableCell>
                      </TableRow>
                    ) : (
                      getPaginatedData(sezWithoutPaymentData).map((row) => (
                        <TableRow key={row.id} hover>
                          <TableCell>{row.invoice_number}</TableCell>
                          <TableCell>{row.invoice_date ? formatDate(row.invoice_date) : '-'}</TableCell>
                          <TableCell>{row.invoice_type || 'SEZWOP'}</TableCell>
                          <TableCell align="right">{formatCurrency(row.invoice_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                          <TableCell align="center">
                            <Tooltip title="View">
                              <IconButton size="small" onClick={() => { setSelectedRecord(row); setViewDialogOpen(true); }}>
                                <ViewIcon />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete">
                              <IconButton size="small" color="error" onClick={() => handleDeleteRecord(row.id)}>
                                <DeleteIcon />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {/* Exempted Tab */}
            {activeTab === 8 && (
              <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                <Table size="small" stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Invoice No</TableCell>
                      <TableCell>Invoice Date</TableCell>
                      <TableCell>Note Type</TableCell>
                      <TableCell align="right">Taxable Value</TableCell>
                      <TableCell align="center">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {exemptedData.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">No Exempted data found</Typography>
                        </TableCell>
                      </TableRow>
                    ) : (
                      getPaginatedData(exemptedData).map((row) => (
                        <TableRow key={row.id} hover>
                          <TableCell>{row.invoice_number}</TableCell>
                          <TableCell>{row.invoice_date ? formatDate(row.invoice_date) : '-'}</TableCell>
                          <TableCell>{row.note_type || '-'}</TableCell>
                          <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                          <TableCell align="center">
                            <Tooltip title="View">
                              <IconButton size="small" onClick={() => { setSelectedRecord(row); setViewDialogOpen(true); }}>
                                <ViewIcon />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete">
                              <IconButton size="small" color="error" onClick={() => handleDeleteRecord(row.id)}>
                                <DeleteIcon />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {/* AT (Advances) Tab */}
            {activeTab === 9 && (
              <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                <Table size="small" stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Type</TableCell>
                      <TableCell>Place of Supply</TableCell>
                      <TableCell align="right">Advance Amount</TableCell>
                      <TableCell align="right">IGST</TableCell>
                      <TableCell align="right">CGST</TableCell>
                      <TableCell align="right">SGST</TableCell>
                      <TableCell align="center">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {atData.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">No Advance Tax data found</Typography>
                        </TableCell>
                      </TableRow>
                    ) : (
                      getPaginatedData(atData).map((row) => (
                        <TableRow key={row.id} hover>
                          <TableCell>
                            <Chip 
                              label={row.invoice_type === 'AT' ? 'Advance' : 'Adjustment'} 
                              size="small" 
                              color={row.invoice_type === 'AT' ? 'primary' : 'secondary'}
                            />
                          </TableCell>
                          <TableCell>{row.place_of_supply}</TableCell>
                          <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.cgst)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.sgst)}</TableCell>
                          <TableCell align="center">
                            <Tooltip title="View">
                              <IconButton size="small" onClick={() => { setSelectedRecord(row); setViewDialogOpen(true); }}>
                                <ViewIcon />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete">
                              <IconButton size="small" color="error" onClick={() => handleDeleteRecord(row.id)}>
                                <DeleteIcon />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {/* NIL Tab */}
            {activeTab === 10 && (
              <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                <Table size="small" stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Description</TableCell>
                      <TableCell align="right">Nil Rated</TableCell>
                      <TableCell align="right">Exempted</TableCell>
                      <TableCell align="right">Non-GST</TableCell>
                      <TableCell align="center">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {nilData.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">No Nil Rated/Exempted data found</Typography>
                        </TableCell>
                      </TableRow>
                    ) : (
                      getPaginatedData(nilData).map((row) => (
                        <TableRow key={row.id} hover>
                          <TableCell>{row.description || 'Nil/Exempt Supply'}</TableCell>
                          <TableCell align="right">{formatCurrency(row.nil_rated || 0)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.exempted || 0)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.non_gst || 0)}</TableCell>
                          <TableCell align="center">
                            <Tooltip title="View">
                              <IconButton size="small" onClick={() => { setSelectedRecord(row); setViewDialogOpen(true); }}>
                                <ViewIcon />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete">
                              <IconButton size="small" color="error" onClick={() => handleDeleteRecord(row.id)}>
                                <DeleteIcon />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {/* HSN Tab */}
            {activeTab === 11 && (
              <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
                <Table size="small" stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>HSN Code</TableCell>
                      <TableCell>Description</TableCell>
                      <TableCell>UQC</TableCell>
                      <TableCell align="right">Quantity</TableCell>
                      <TableCell align="right">Taxable Value</TableCell>
                      <TableCell align="right">IGST</TableCell>
                      <TableCell align="right">CGST</TableCell>
                      <TableCell align="right">SGST</TableCell>
                      <TableCell align="center">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {hsnData.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={9} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">No HSN Summary data found</Typography>
                        </TableCell>
                      </TableRow>
                    ) : (
                      getPaginatedData(hsnData).map((row) => (
                        <TableRow key={row.id} hover>
                          <TableCell>{row.hsn_code}</TableCell>
                          <TableCell>{row.description || '-'}</TableCell>
                          <TableCell>{row.uqc || '-'}</TableCell>
                          <TableCell align="right">{row.quantity || '-'}</TableCell>
                          <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.cgst)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.sgst)}</TableCell>
                          <TableCell align="center">
                            <Tooltip title="View">
                              <IconButton size="small" onClick={() => { setSelectedRecord(row); setViewDialogOpen(true); }}>
                                <ViewIcon />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete">
                              <IconButton size="small" color="error" onClick={() => handleDeleteRecord(row.id)}>
                                <DeleteIcon />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </>
        )}
        {/* Pagination for all tabs */}
        {!loading && data.length > 0 && (
          <TablePagination
            component="div"
            count={activeTableConfig?.rows.length || 0}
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
      </Paper>

      {/* GSTR-1 View Dialog */}
      <Dialog
        open={gstr1ViewOpen}
        onClose={() => setGstr1ViewOpen(false)}
        maxWidth="xl"
        fullWidth
        PaperProps={{ sx: { borderRadius: 1, height: { xs: '92vh', md: '88vh' } } }}
      >
        <DialogTitle
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 2,
            borderBottom: '1px solid',
            borderColor: 'divider',
            bgcolor: '#f8fafc',
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
            <ViewIcon color="primary" />
            <Box sx={{ minWidth: 0 }}>
              <Typography fontWeight={800}>GSTR 1 View</Typography>
              <Typography variant="caption" color="text.secondary" noWrap>
                {selectedClient?.name || '-'} | {gstr1ViewPeriodLabel}
              </Typography>
            </Box>
          </Box>
          <IconButton onClick={() => setGstr1ViewOpen(false)} size="small">
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent sx={{ p: 2, bgcolor: '#ffffff' }}>
          <Grid container spacing={1.5} sx={{ mb: 2 }}>
            {[
              { label: 'Records', value: summary.totalInvoices },
              { label: 'Taxable Value', value: formatCurrency(summary.totalTaxableValue) },
              { label: 'Total Tax', value: formatCurrency(totalTax) },
              { label: 'Active Sections', value: gstr1ViewSections.filter((section) => section.summary.count > 0).length },
            ].map((item) => (
              <Grid item xs={12} sm={6} md={3} key={item.label}>
                <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 1, height: '100%' }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={700}>{item.label}</Typography>
                  <Typography variant="h6" fontWeight={800} sx={{ mt: 0.25 }}>{item.value}</Typography>
                </Paper>
              </Grid>
            ))}
          </Grid>

          <Grid container spacing={1.5} sx={{ mb: 2 }}>
            {gstr1ViewSections.map((section) => {
              const selected = activeGstr1ViewSection?.key === section.key;
              const sectionTax = section.summary.igst + section.summary.cgst + section.summary.sgst + section.summary.cess;
              return (
                <Grid item xs={12} sm={6} md={4} lg={3} key={section.key}>
                  <Box
                    component="button"
                    type="button"
                    onClick={() => handleSelectGstr1ViewSection(section.key)}
                    sx={{
                      width: '100%',
                      minHeight: 126,
                      p: 1.5,
                      textAlign: 'left',
                      borderRadius: 1,
                      border: '1px solid',
                      borderColor: selected ? 'primary.main' : 'divider',
                      bgcolor: selected ? 'rgba(25, 118, 210, 0.06)' : 'background.paper',
                      cursor: 'pointer',
                      font: 'inherit',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      '&:hover': {
                        borderColor: 'primary.main',
                        bgcolor: selected ? 'rgba(25, 118, 210, 0.08)' : '#f8fafc',
                      },
                    }}
                  >
                    <Box>
                      <Typography variant="subtitle2" fontWeight={900}>{section.code}</Typography>
                      <Typography variant="caption" color="text.secondary">{section.title}</Typography>
                    </Box>
                    <Box sx={{ mt: 1 }}>
                      <Typography variant="h6" fontWeight={900}>{section.summary.count}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {formatCurrency(section.summary.taxable)} taxable
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                        {formatCurrency(sectionTax)} tax
                      </Typography>
                    </Box>
                  </Box>
                </Grid>
              );
            })}
          </Grid>

          {renderGstr1ViewDetail()}
        </DialogContent>
        <DialogActions sx={{ borderTop: '1px solid', borderColor: 'divider', p: 1.5 }}>
          <Button onClick={() => setGstr1ViewOpen(false)} sx={{ textTransform: 'none', borderRadius: 1 }}>
            Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* View Record Dialog */}
      <Dialog open={viewDialogOpen} onClose={() => setViewDialogOpen(false)} maxWidth="sm" fullWidth
        PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pb: 1, background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)' }}>
          <ReceiptIcon sx={{ color: '#6366f1' }} />
          <Typography fontWeight={700}>GSTR-1 Invoice Details</Typography>
        </DialogTitle>
        <DialogContent sx={{ pt: 2 }}>
          {selectedRecord && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, mt: 1 }}>
              <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, mb: 1 }}>
                <Grid container spacing={1.5}>
                  <Grid item xs={6}>
                    <Typography variant="caption" color="text.secondary">Invoice Type</Typography>
                    <Typography variant="body2" fontWeight={600}>
                      <Chip label={selectedRecord.invoice_type} size="small" sx={{ height: 22, fontSize: '0.7rem', fontWeight: 700, bgcolor: '#6366f115', color: '#6366f1' }} />
                    </Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="caption" color="text.secondary">Invoice Number</Typography>
                    <Typography variant="body2" fontWeight={700} sx={{ fontFamily: 'monospace' }}>{selectedRecord.invoice_number}</Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="caption" color="text.secondary">Invoice Date</Typography>
                    <Typography variant="body2" fontWeight={600}>{formatDate(selectedRecord.invoice_date)}</Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="caption" color="text.secondary">Place of Supply</Typography>
                    <Typography variant="body2" fontWeight={600}>{selectedRecord.place_of_supply || '-'}</Typography>
                  </Grid>
                  {(selectedRecord.receiver_gstin || selectedRecord.party_gstin) && (
                    <Grid item xs={12}>
                      <Typography variant="caption" color="text.secondary">Party GSTIN</Typography>
                      <Typography variant="body2" fontWeight={600} sx={{ fontFamily: 'monospace' }}>{selectedRecord.receiver_gstin || selectedRecord.party_gstin}</Typography>
                    </Grid>
                  )}
                </Grid>
              </Paper>
              <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
                <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ mb: 1, display: 'block' }}>TAX BREAKUP</Typography>
                <Grid container spacing={1.5}>
                  <Grid item xs={6}>
                    <Typography variant="caption" color="text.secondary">Taxable Value</Typography>
                    <Typography variant="body2" fontWeight={700} color="primary.main">{formatCurrency(selectedRecord.taxable_value)}</Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="caption" color="text.secondary">Tax Rate</Typography>
                    <Typography variant="body2" fontWeight={600}>{selectedRecord.tax_rate || selectedRecord.rate || '-'}%</Typography>
                  </Grid>
                  <Grid item xs={4}>
                    <Typography variant="caption" color="text.secondary">IGST</Typography>
                    <Typography variant="body2" fontWeight={600}>{formatCurrency(selectedRecord.igst)}</Typography>
                  </Grid>
                  <Grid item xs={4}>
                    <Typography variant="caption" color="text.secondary">CGST</Typography>
                    <Typography variant="body2" fontWeight={600}>{formatCurrency(selectedRecord.cgst)}</Typography>
                  </Grid>
                  <Grid item xs={4}>
                    <Typography variant="caption" color="text.secondary">SGST</Typography>
                    <Typography variant="body2" fontWeight={600}>{formatCurrency(selectedRecord.sgst)}</Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="caption" color="text.secondary">CESS</Typography>
                    <Typography variant="body2" fontWeight={600}>{formatCurrency(selectedRecord.cess)}</Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="caption" color="text.secondary">Invoice Value</Typography>
                    <Typography variant="h6" fontWeight={700} color="success.main">{formatCurrency(selectedRecord.invoice_value)}</Typography>
                  </Grid>
                </Grid>
              </Paper>
              {hasAmendmentHistory(selectedRecord) && (
                <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                    <HistoryIcon color="warning" fontSize="small" />
                    <Typography variant="caption" fontWeight={700} color="text.secondary">
                      AMENDMENT HISTORY
                    </Typography>
                  </Box>
                  {renderTransactionSummary(selectedRecord.original_transaction, 'First transaction')}
                  {(selectedRecord.amendment_history || [])
                    .filter((record) => record.version_type === 'amendment')
                    .map((record, index) => renderTransactionSummary(record, `Amendment ${index + 1}`, `amendment-${record.id || index}`))}
                  {!selectedRecord.original_transaction && (
                    <Typography variant="caption" color="text.secondary">
                      Original transaction is not available in the selected data. Showing amendment record from the imported GSTR-1.
                    </Typography>
                  )}
                </Paper>
              )}
            </Box>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setViewDialogOpen(false)} sx={{ textTransform: 'none', borderRadius: 2 }}>Close</Button>
        </DialogActions>
      </Dialog>

      <PortalImportDialog
        open={portalImportOpen}
        onClose={() => setPortalImportOpen(false)}
        returnType="GSTR1"
        onSuccess={fetchData}
      />

      {/* Uploads History Drawer */}
      <UploadsDrawer
        open={uploadsDrawerOpen}
        onClose={() => setUploadsDrawerOpen(false)}
        clientId={selectedClient?.id}
        financialYearId={selectedFinancialYear?.id}
        uploadType="gstr1"
        returnPeriod={selectedReturnPeriod}
      />
    </Box>
  );
};

export default GSTR1Import;
