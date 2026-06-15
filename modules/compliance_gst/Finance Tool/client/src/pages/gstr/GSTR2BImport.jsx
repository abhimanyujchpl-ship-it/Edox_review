import { useState, useEffect, useMemo, useRef } from 'react';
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
  Accordion,
  AccordionSummary,
  AccordionDetails,
  Collapse,
} from '@mui/material';
import {
  CloudUpload as UploadIcon,
  Delete as DeleteIcon,
  Visibility as ViewIcon,
  Download as DownloadIcon,
  ExpandMore as ExpandMoreIcon,
  ExpandLess as ExpandLessIcon,
  Receipt as ReceiptIcon,
  CheckCircle as CheckIcon,
  Cancel as CancelIcon,
  History as HistoryIcon,
  CloudDownload as PortalImportIcon,
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import { gstr2bAPI } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';
import FinancialYearSelector from '../../components/common/FinancialYearSelector';
import ClientSelector from '../../components/common/ClientSelector';
import ColumnVisibilityMenu from '../../components/common/ColumnVisibilityMenu';
import { getReturnPeriodRangeParams } from '../../utils/returnPeriodRange';
import { formatDisplayDate } from '../../utils/formatDate';
import { formatReturnPeriodMMMYY } from '../../utils/dateUtils';
import { buildColumnVisibilityStyles, getVisibleColumns } from '../../utils/columnVisibility';
import { downloadCsv } from '../../utils/csv';
import UploadsDrawer from '../../components/common/UploadsDrawer';
import PortalImportDialog from '../../components/modals/PortalImportDialog';
import { useScorecardCollapse } from '../../hooks/useScorecardCollapse';

// Define all document types with their display names
const DOCUMENT_TYPES = [
  { key: 'B2B', label: 'B2B', rejected: false, description: 'Business to Business' },
  { key: 'B2BA', label: 'B2BA', rejected: false, description: 'B2B Amendments' },
  { key: 'CDNR', label: 'B2B-CDNR', rejected: false, description: 'Credit/Debit Notes Registered' },
  { key: 'CDNRA', label: 'B2B-CDNRA', rejected: false, description: 'CDNR Amendments' },
  { key: 'ECO', label: 'ECO', rejected: false, description: 'E-Commerce Operator' },
  { key: 'ECOA', label: 'ECOA', rejected: false, description: 'ECO Amendments' },
  { key: 'ISD', label: 'ISD', rejected: false, description: 'Input Service Distributor' },
  { key: 'ISDA', label: 'ISDA', rejected: false, description: 'ISD Amendments' },
  { key: 'IMPG', label: 'IMPG', rejected: false, description: 'Import of Goods' },
  { key: 'IMPGA', label: 'IMPGA', rejected: false, description: 'IMPG Amendments' },
  { key: 'IMPGSEZ', label: 'IMPGSEZ', rejected: false, description: 'Import from SEZ' },
  { key: 'IMPGSEZA', label: 'IMPGSEZA', rejected: false, description: 'IMPGSEZ Amendments' },
  { key: 'B2B-ITCR', label: 'B2B (ITC Reversal)', rejected: false, description: 'B2B ITC Reversal' },
  { key: 'B2BA-ITCR', label: 'B2BA (ITC Reversal)', rejected: false, description: 'B2BA ITC Reversal' },
  { key: 'DNR', label: 'B2B-DNR', rejected: false, description: 'Debit Notes Registered' },
  { key: 'DNRA', label: 'B2B-DNRA', rejected: false, description: 'DNR Amendments' },
  { key: 'B2B_REJ', label: 'B2B(Rejected)', rejected: true, docType: 'B2B', description: 'B2B Rejected' },
  { key: 'B2BA_REJ', label: 'B2BA(Rejected)', rejected: true, docType: 'B2BA', description: 'B2BA Rejected' },
  { key: 'CDNR_REJ', label: 'B2B-CDNR(Rejected)', rejected: true, docType: 'CDNR', description: 'CDNR Rejected' },
  { key: 'CDNRA_REJ', label: 'B2B-CDNRA(Rejected)', rejected: true, docType: 'CDNRA', description: 'CDNRA Rejected' },
  { key: 'ECO_REJ', label: 'ECO(Rejected)', rejected: true, docType: 'ECO', description: 'ECO Rejected' },
  { key: 'ECOA_REJ', label: 'ECOA(Rejected)', rejected: true, docType: 'ECOA', description: 'ECOA Rejected' },
  { key: 'ISD_REJ', label: 'ISD(Rejected)', rejected: true, docType: 'ISD', description: 'ISD Rejected' },
  { key: 'ISDA_REJ', label: 'ISDA(Rejected)', rejected: true, docType: 'ISDA', description: 'ISDA Rejected' },
];

const DOCUMENT_TYPE_BY_KEY = DOCUMENT_TYPES.reduce((acc, item) => {
  acc[item.key] = item;
  return acc;
}, {});

const DOCUMENT_GROUPS = [
  {
    key: 'invoices',
    label: 'Invoices',
    description: 'B2B invoices and ITC reversal rows',
    representativeKey: 'B2B',
    typeKeys: ['B2B', 'B2BA', 'B2B-ITCR', 'B2BA-ITCR'],
  },
  {
    key: 'notes',
    label: 'Notes',
    description: 'Credit and debit notes',
    representativeKey: 'CDNR',
    typeKeys: ['CDNR', 'CDNRA', 'DNR', 'DNRA'],
  },
  {
    key: 'imports',
    label: 'Imports',
    description: 'Import and SEZ bill of entry rows',
    representativeKey: 'IMPG',
    typeKeys: ['IMPG', 'IMPGA', 'IMPGSEZ', 'IMPGSEZA'],
  },
  {
    key: 'isd',
    label: 'ISD',
    description: 'Input service distributor rows',
    representativeKey: 'ISD',
    typeKeys: ['ISD', 'ISDA'],
  },
  {
    key: 'eco',
    label: 'ECO',
    description: 'E-commerce operator rows',
    representativeKey: 'ECO',
    typeKeys: ['ECO', 'ECOA'],
  },
  {
    key: 'rejected',
    label: 'Rejected',
    description: 'Supplier rejected ITC rows',
    representativeKey: 'B2B_REJ',
    typeKeys: ['B2B_REJ', 'B2BA_REJ', 'CDNR_REJ', 'CDNRA_REJ', 'ECO_REJ', 'ECOA_REJ', 'ISD_REJ', 'ISDA_REJ'],
  },
];

const getDocumentTypesForGroup = (group) =>
  (group?.typeKeys || []).map((key) => DOCUMENT_TYPE_BY_KEY[key]).filter(Boolean);

const getRepresentativeDocType = (group) =>
  DOCUMENT_TYPE_BY_KEY[group?.representativeKey] || getDocumentTypesForGroup(group)[0] || null;

const matchesDocumentType = (record, docTypeConfig) => {
  if (!docTypeConfig) return false;
  const docType = docTypeConfig.docType || docTypeConfig.key.replace('_REJ', '');
  return docTypeConfig.rejected
    ? record.document_type === docType && record.is_rejected === true
    : record.document_type === docTypeConfig.key && !record.is_rejected;
};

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

const GSTR2BImport = () => {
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
  const [supplierSummary, setSupplierSummary] = useState([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [activeTab, setActiveTab] = useState(0);
  const [activeDocFilter, setActiveDocFilter] = useState('ALL');
  const [portalImportOpen, setPortalImportOpen] = useState(false);
  const [summary, setSummary] = useState({
    totalInvoices: 0,
    totalTaxableValue: 0,
    totalIgst: 0,
    totalCgst: 0,
    totalSgst: 0,
    totalCess: 0,
    itcAvailable: 0,
    itcRejected: 0,
  });
  const [docTypeCounts, setDocTypeCounts] = useState({});
  const [viewDialogOpen, setViewDialogOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [uploadsDrawerOpen, setUploadsDrawerOpen] = useState(false);
  const [scorecardCollapsed, toggleScorecardCollapse] = useScorecardCollapse('gstr2b');

  // Pagination state
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(100);

  useEffect(() => {
    if (selectedClient?.id && selectedFinancialYear?.id && (selectedReturnPeriod || hasRange)) {
      fetchData();
    }
  }, [selectedClient, selectedFinancialYear, selectedGstin?.id, selectedReturnPeriod, selectedReturnPeriodRange?.from, selectedReturnPeriodRange?.to]);

  useEffect(() => {
    setActiveDocFilter('ALL');
  }, [activeTab]);

  // Reset pagination when tab, document filter or data changes
  useEffect(() => {
    setPage(0);
  }, [activeTab, activeDocFilter, data.length]);

  const fetchData = async () => {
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
      const [dataResponse, summaryResponse] = await Promise.all([
        gstr2bAPI.getByClient(selectedClient.id, params),
        gstr2bAPI.getSupplierSummary(selectedClient.id, params),
      ]);
      const records = dataResponse.data?.data?.records || dataResponse.data?.records || [];
      setData(records);
      setSupplierSummary(summaryResponse.data?.data?.suppliers || summaryResponse.data?.summary || []);
      calculateSummary(records);
      calculateDocTypeCounts(records);
    } catch (error) {
      console.error('Error fetching GSTR-2B data:', error);
      toast.error('Failed to fetch GSTR-2B data');
    } finally {
      setLoading(false);
    }
  };

  const calculateSummary = (records) => {
    const summary = records.reduce(
      (acc, record) => {
        const taxableValue = parseFloat(record.taxable_value || 0);
        const igst = parseFloat(record.igst || 0);
        const cgst = parseFloat(record.cgst || 0);
        const sgst = parseFloat(record.sgst || 0);
        const totalTax = igst + cgst + sgst;

        return {
          totalInvoices: acc.totalInvoices + 1,
          totalTaxableValue: acc.totalTaxableValue + taxableValue,
          totalIgst: acc.totalIgst + igst,
          totalCgst: acc.totalCgst + cgst,
          totalSgst: acc.totalSgst + sgst,
          totalCess: acc.totalCess + parseFloat(record.cess || 0),
          itcAvailable: !record.is_rejected ? acc.itcAvailable + totalTax : acc.itcAvailable,
          itcRejected: record.is_rejected ? acc.itcRejected + totalTax : acc.itcRejected,
        };
      },
      { totalInvoices: 0, totalTaxableValue: 0, totalIgst: 0, totalCgst: 0, totalSgst: 0, totalCess: 0, itcAvailable: 0, itcRejected: 0 }
    );
    setSummary(summary);
  };

  const calculateDocTypeCounts = (records) => {
    const counts = {};
    
    // Initialize counts for all document types
    DOCUMENT_TYPES.forEach(dt => {
      counts[dt.key] = 0;
    });
    
    // Count records by document type and rejected status
    records.forEach(record => {
      const docType = record.document_type || 'B2B';
      const isRejected = record.is_rejected;
      
      if (isRejected) {
        const rejKey = `${docType}_REJ`;
        if (counts[rejKey] !== undefined) {
          counts[rejKey]++;
        }
      } else {
        if (counts[docType] !== undefined) {
          counts[docType]++;
        }
      }
    });
    
    setDocTypeCounts(counts);
  };

  const getFilteredData = (docTypeConfig) => {
    return data.filter((record) => matchesDocumentType(record, docTypeConfig));
  };

  const getGroupFilteredData = (group, filterKey = 'ALL') => {
    const groupDocTypes = getDocumentTypesForGroup(group);
    const docTypes = filterKey === 'ALL'
      ? groupDocTypes
      : groupDocTypes.filter((cfg) => cfg.key === filterKey);
    return data.filter((record) => docTypes.some((cfg) => matchesDocumentType(record, cfg)));
  };

  const getGroupCount = (group) => {
    return getDocumentTypesForGroup(group).reduce((total, cfg) => total + (docTypeCounts[cfg.key] || 0), 0);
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
      toast.error('Please select a return period first (required for Excel imports)');
      return;
    }

    try {
      setUploading(true);
      const response = await gstr2bAPI.import(
        selectedClient.id,
        selectedFinancialYear.id,
        selectedReturnPeriod,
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
      await gstr2bAPI.delete(id);
      toast.success('Record deleted');
      fetchData();
    } catch (error) {
      toast.error('Failed to delete record');
    }
  };

  const handleDeleteAll = async () => {
    const scopeLabel = hasRange
      ? `the selected period range (${selectedReturnPeriodRange.from} to ${selectedReturnPeriodRange.to})`
      : `period ${selectedReturnPeriod}`;
    if (!window.confirm(`Are you sure you want to delete all GSTR-2B data for ${scopeLabel}?`)) return;
    try {
      if (rangeParams) {
        await gstr2bAPI.deleteByRange(
          selectedClient.id,
          selectedFinancialYear.id,
          rangeParams.start_date,
          rangeParams.end_date,
          selectedGstin?.id
        );
      } else {
        await gstr2bAPI.deleteByPeriod(selectedClient.id, selectedFinancialYear.id, selectedReturnPeriod, selectedGstin?.id);
      }
      toast.success('All records deleted');
      fetchData();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to delete records');
    }
  };

  const formatCurrency = (value) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
    }).format(value || 0);
  };

  const formatDate = (dateStr) => {
    return formatDisplayDate(dateStr);
  };

  const visibleTabs = DOCUMENT_GROUPS;

  const buildColumnsForDocType = (docTypeConfig) => {
    if (!docTypeConfig) return [];
    const isRejected = docTypeConfig.rejected;
    const docType = docTypeConfig.docType || docTypeConfig.key.replace('_REJ', '');
    const isImport = ['IMPG', 'IMPGA', 'IMPGSEZ', 'IMPGSEZA'].includes(docType);
    const isISD = ['ISD', 'ISDA'].includes(docType);
    const isCDNR = ['CDNR', 'CDNRA', 'DNR', 'DNRA'].includes(docType);

    const baseCols = [];
    if (isImport) {
      baseCols.push(
        { id: 'port_code', label: 'Port Code', exportValue: (row) => row.port_code || '' },
        { id: 'boe_number', label: 'BOE Number', exportValue: (row) => row.boe_number || row.invoice_number || '' },
        { id: 'boe_date', label: 'BOE Date', exportValue: (row) => formatDate(row.boe_date || row.invoice_date) }
      );
    } else if (isISD) {
      baseCols.push(
        { id: 'supplier_gstin', label: 'Supplier GSTIN', exportValue: (row) => row.supplier_gstin || '' },
        { id: 'isd_doc_type', label: 'Doc Type', exportValue: (row) => row.isd_doc_type || '' },
        { id: 'isd_doc_number', label: 'Doc Number', exportValue: (row) => row.isd_doc_number || row.invoice_number || '' },
        { id: 'isd_doc_date', label: 'Doc Date', exportValue: (row) => formatDate(row.isd_doc_date || row.invoice_date) }
      );
    } else {
      baseCols.push(
        { id: 'supplier_gstin', label: 'Supplier GSTIN', exportValue: (row) => row.supplier_gstin || '' },
        { id: 'trade_name', label: 'Trade Name', exportValue: (row) => row.trade_name || row.supplier_name || '' }
      );
      if (isCDNR) {
        baseCols.push(
          { id: 'note_number', label: 'Note Number', exportValue: (row) => row.note_number || row.invoice_number || '' },
          { id: 'note_date', label: 'Note Date', exportValue: (row) => formatDate(row.note_date || row.invoice_date) },
          { id: 'note_type', label: 'Note Type', exportValue: (row) => row.note_type || 'Credit Note' }
        );
      } else {
        baseCols.push(
          { id: 'invoice_number', label: 'Invoice No', exportValue: (row) => row.invoice_number || '' },
          { id: 'invoice_date', label: 'Invoice Date', exportValue: (row) => formatDate(row.invoice_date) }
        );
      }
    }

    baseCols.push(
      { id: 'return_period', label: 'Return Period', exportValue: (row) => formatReturnPeriodMMMYY(row.return_period) },
      { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
      { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
      { id: 'cgst', label: 'CGST', exportValue: (row) => row.cgst || 0 },
      { id: 'sgst', label: 'SGST', exportValue: (row) => row.sgst || 0 }
    );

    if (isRejected) {
      baseCols.push({ id: 'status', label: 'Status', exportValue: () => 'Rejected' });
    }

    baseCols.push({ id: 'actions', label: 'Actions', hideable: false, export: false });
    return baseCols;
  };

  const [visibleColumnsMap, setVisibleColumnsMap] = useState({});
  const activeGroup = visibleTabs[activeTab] || visibleTabs[0];
  const activeGroupDocTypes = useMemo(() => getDocumentTypesForGroup(activeGroup), [activeGroup]);
  const activeDocTypeConfig = useMemo(() => {
    if (!activeGroup) return null;
    if (activeDocFilter !== 'ALL') {
      return activeGroupDocTypes.find((cfg) => cfg.key === activeDocFilter) || activeGroupDocTypes[0] || null;
    }
    return getRepresentativeDocType(activeGroup);
  }, [activeGroup, activeGroupDocTypes, activeDocFilter]);
  const activeColumnKey = activeGroup
    ? (activeDocFilter === 'ALL' ? `group_${activeGroup.key}` : activeDocTypeConfig?.key)
    : null;
  const activeColumns = useMemo(() => buildColumnsForDocType(activeDocTypeConfig), [activeDocTypeConfig]);

  useEffect(() => {
    if (!visibleTabs.length) return;
    setVisibleColumnsMap((prev) => {
      const next = { ...prev };
      visibleTabs.forEach((group) => {
        const representative = getRepresentativeDocType(group);
        const groupKey = `group_${group.key}`;
        if (representative && !next[groupKey]) {
          next[groupKey] = buildColumnsForDocType(representative).map((col) => col.id);
        }
        getDocumentTypesForGroup(group).forEach((cfg) => {
          if (!next[cfg.key]) {
            next[cfg.key] = buildColumnsForDocType(cfg).map((col) => col.id);
          }
        });
      });
      return next;
    });
  }, [visibleTabs]);

  const visibleColumns = activeColumnKey
    ? (visibleColumnsMap[activeColumnKey] || activeColumns.map((col) => col.id))
    : [];

  const handleVisibleColumnsChange = (next) => {
    if (!activeColumnKey) return;
    setVisibleColumnsMap((prev) => ({ ...prev, [activeColumnKey]: next }));
  };

  const handleExportCsv = () => {
    if (!activeDocTypeConfig || !activeGroup) return;
    const rows = activeDocFilter === 'ALL'
      ? getGroupFilteredData(activeGroup)
      : getFilteredData(activeDocTypeConfig);
    if (!rows.length) {
      toast.error('No data to export');
      return;
    }
    const exportColumns = getVisibleColumns(
      activeColumns.filter((col) => col.export !== false),
      visibleColumns
    );
    const fyName = selectedFinancialYear?.year_name || 'FY';
    const scope = activeDocFilter === 'ALL' ? activeGroup.key : activeDocTypeConfig.key;
    downloadCsv(`gstr2b_${scope}_${fyName}.csv`, rows, exportColumns);
  };

  if (!selectedClient) {
    return (
      <Box sx={{ p: 2 }} className="fade-in">
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
          <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">GSTR-2B Import</Typography>
          <ClientSelector />
        </Box>
        <Alert severity="info" sx={{ borderRadius: 3, background: 'linear-gradient(135deg, #3b82f610 0%, #6366f110 100%)', border: '1px solid #6366f130' }}>Please select a client to get started.</Alert>
      </Box>
    );
  }

  const renderDataTable = (tabIndex) => {
    if (tabIndex >= visibleTabs.length) return null;
    
    const group = visibleTabs[tabIndex];
    const docTypeConfig = activeDocTypeConfig || getRepresentativeDocType(group);
    const filteredData = activeDocFilter === 'ALL'
      ? getGroupFilteredData(group)
      : getFilteredData(docTypeConfig);
    const isRejected = group?.key === 'rejected' || docTypeConfig.rejected;
    const docType = docTypeConfig.docType || docTypeConfig.key.replace('_REJ', '');
    
    // Different columns based on document type
    const isImport = ['IMPG', 'IMPGA', 'IMPGSEZ', 'IMPGSEZA'].includes(docType);
    const isISD = ['ISD', 'ISDA'].includes(docType);
    const isCDNR = ['CDNR', 'CDNRA', 'DNR', 'DNRA'].includes(docType);
    const columns = activeColumns.length ? activeColumns : buildColumnsForDocType(docTypeConfig);
    const visibleCols = activeColumnKey
      ? (visibleColumnsMap[activeColumnKey] || columns.map((col) => col.id))
      : columns.map((col) => col.id);
    const tableSx = buildColumnVisibilityStyles(columns, visibleCols);
    
    return (
      <>
      <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
        <Table size="small" stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
          <TableHead>
            <TableRow>
              {isImport ? (
                <>
                  <TableCell>Port Code</TableCell>
                  <TableCell>BOE Number</TableCell>
                  <TableCell>BOE Date</TableCell>
                </>
              ) : isISD ? (
                <>
                  <TableCell>Supplier GSTIN</TableCell>
                  <TableCell>Doc Type</TableCell>
                  <TableCell>Doc Number</TableCell>
                  <TableCell>Doc Date</TableCell>
                </>
              ) : (
                <>
                  <TableCell>Supplier GSTIN</TableCell>
                  <TableCell>Trade Name</TableCell>
                  {isCDNR ? (
                    <>
                      <TableCell>Note Number</TableCell>
                      <TableCell>Note Date</TableCell>
                      <TableCell>Note Type</TableCell>
                    </>
                  ) : (
                    <>
                      <TableCell>Invoice No</TableCell>
                      <TableCell>Invoice Date</TableCell>
                    </>
                  )}
                </>
              )}
              <TableCell>Return Period</TableCell>
              <TableCell align="right">Taxable Value</TableCell>
              <TableCell align="right">IGST</TableCell>
              <TableCell align="right">CGST</TableCell>
              <TableCell align="right">SGST</TableCell>
              {isRejected && <TableCell>Status</TableCell>}
              <TableCell align="center">Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {filteredData.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columns.length} align="center" sx={{ py: 4 }}>
                  <Typography color="text.secondary">No {activeDocFilter === 'ALL' ? group.label : docTypeConfig.label} data found</Typography>
                </TableCell>
              </TableRow>
            ) : (
              filteredData
                .slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage)
                .map((row) => (
                <TableRow key={row.id} hover>
                  {isImport ? (
                    <>
                      <TableCell>{row.port_code || '-'}</TableCell>
                      <TableCell>{row.boe_number || row.invoice_number || '-'}</TableCell>
                      <TableCell>{formatDate(row.boe_date || row.invoice_date)}</TableCell>
                    </>
                  ) : isISD ? (
                    <>
                      <TableCell>{row.supplier_gstin}</TableCell>
                      <TableCell>{row.isd_doc_type || '-'}</TableCell>
                      <TableCell>{row.isd_doc_number || row.invoice_number || '-'}</TableCell>
                      <TableCell>{formatDate(row.isd_doc_date || row.invoice_date)}</TableCell>
                    </>
                  ) : (
                    <>
                      <TableCell>{row.supplier_gstin}</TableCell>
                      <TableCell>{row.trade_name || row.supplier_name || '-'}</TableCell>
                      {isCDNR ? (
                        <>
                          <TableCell>{row.note_number || row.invoice_number || '-'}</TableCell>
                          <TableCell>{formatDate(row.note_date || row.invoice_date)}</TableCell>
                          <TableCell>
                            <Chip 
                              label={row.note_type || 'Credit Note'} 
                              size="small" 
                              color={row.note_type?.includes('Debit') ? 'warning' : 'info'}
                            />
                          </TableCell>
                        </>
                      ) : (
                        <>
                          <TableCell>{row.invoice_number}</TableCell>
                          <TableCell>{formatDate(row.invoice_date)}</TableCell>
                        </>
                      )}
                    </>
                  )}
                  <TableCell>
                    <Chip label={formatReturnPeriodMMMYY(row.return_period)} size="small" variant="outlined" sx={{ fontSize: '0.65rem' }} />
                  </TableCell>
                  <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                  <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                  <TableCell align="right">{formatCurrency(row.cgst)}</TableCell>
                  <TableCell align="right">{formatCurrency(row.sgst)}</TableCell>
                  {isRejected && (
                    <TableCell>
                      <Chip label={`Rejected ${row.document_type || ''}`.trim()} size="small" color="error" />
                    </TableCell>
                  )}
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
      </>
    );
  };

  return (
    <Box sx={{ p: 2 }} className="fade-in">
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">
          GSTR-2B Import
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <ClientSelector />
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileUpload}
            accept=".json,.xlsx,.xls,.csv"
            style={{ display: 'none' }}
          />
          <Tooltip title="Import JSON/Excel" arrow>
            <IconButton
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              sx={{
                background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
                color: 'white',
                '&:hover': {
                  background: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)',
                },
                '&.Mui-disabled': {
                  background: 'grey.300',
                  color: 'grey.500',
                },
              }}
            >
              {uploading ? <CircularProgress size={20} color="inherit" /> : <UploadIcon />}
            </IconButton>
          </Tooltip>
          <Tooltip title="Upload History" arrow>
            <IconButton onClick={() => setUploadsDrawerOpen(true)}>
              <HistoryIcon />
            </IconButton>
          </Tooltip>
          <Tooltip title="Import from GST Portal downloads" arrow>
            <span>
              <IconButton
                onClick={() => setPortalImportOpen(true)}
                disabled={!selectedFinancialYear?.id}
              >
                <PortalImportIcon />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title="Export CSV" arrow>
            <span>
              <IconButton
                onClick={handleExportCsv}
                disabled={!activeDocTypeConfig}
              >
                <DownloadIcon />
              </IconButton>
            </span>
          </Tooltip>
          <ColumnVisibilityMenu
            columns={activeColumns || []}
            visibleColumns={visibleColumns}
            onChange={handleVisibleColumnsChange}
          />
          {data.length > 0 && (
            <Tooltip title="Delete All" arrow>
              <IconButton
                color="error"
                onClick={handleDeleteAll}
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
                <Card sx={{ bgcolor: 'success.light' }}>
                  <CardContent>
                    <Typography color="success.dark" variant="body2">ITC Available</Typography>
                    <Typography variant="h6" fontWeight="bold" color="success.dark">
                      {formatCurrency(summary.itcAvailable)}
                    </Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card sx={{ bgcolor: 'error.light' }}>
                  <CardContent>
                    <Typography color="error.dark" variant="body2">ITC Rejected</Typography>
                    <Typography variant="h6" fontWeight="bold" color="error.dark">
                      {formatCurrency(summary.itcRejected)}
                    </Typography>
                  </CardContent>
                </Card>
              </Grid>
            </Grid>
          </Collapse>
        </Box>
      )}

      {/* Supplier Summary Accordion */}
      {supplierSummary.length > 0 && (
        <Accordion sx={{ mb: 3 }}>
          <AccordionSummary expandIcon={<ExpandMoreIcon />}>
            <Typography fontWeight="bold">Supplier-wise Summary ({supplierSummary.length} suppliers)</Typography>
          </AccordionSummary>
          <AccordionDetails>
            <TableContainer sx={{ maxHeight: 400 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell>Supplier GSTIN</TableCell>
                    <TableCell>Supplier Name</TableCell>
                    <TableCell align="right">Invoice Count</TableCell>
                    <TableCell align="right">Taxable Value</TableCell>
                    <TableCell align="right">Total Tax</TableCell>
                    <TableCell align="right">Eligible ITC</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {supplierSummary.map((supplier, idx) => (
                    <TableRow key={idx} hover>
                      <TableCell>{supplier.supplier_gstin}</TableCell>
                      <TableCell>{supplier.supplier_name || '-'}</TableCell>
                      <TableCell align="right">{supplier.invoice_count}</TableCell>
                      <TableCell align="right">{formatCurrency(supplier.total_taxable)}</TableCell>
                      <TableCell align="right">{formatCurrency(supplier.total_tax)}</TableCell>
                      <TableCell align="right" sx={{ color: 'success.main', fontWeight: 'bold' }}>
                        {formatCurrency(supplier.eligible_itc)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </AccordionDetails>
        </Accordion>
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
          {visibleTabs.map((group, idx) => (
            <Tab 
              key={group.key}
              label={`${group.label} (${getGroupCount(group)})`}
              sx={{ 
                color: group.key === 'rejected' ? 'error.main' : 'inherit',
                '&.Mui-selected': { color: group.key === 'rejected' ? 'error.main' : 'primary.main' }
              }}
            />
          ))}
        </Tabs>
        {activeGroup && (
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.75,
              flexWrap: 'wrap',
              p: 1,
              borderBottom: 1,
              borderColor: 'divider',
              bgcolor: 'grey.50',
            }}
          >
            <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ mr: 0.5 }}>
              Document type
            </Typography>
            <Chip
              size="small"
              label={`All ${activeGroup.label} (${getGroupCount(activeGroup)})`}
              color={activeDocFilter === 'ALL' ? 'primary' : 'default'}
              variant={activeDocFilter === 'ALL' ? 'filled' : 'outlined'}
              onClick={() => setActiveDocFilter('ALL')}
              sx={{ borderRadius: 1.5, fontWeight: 700 }}
            />
            {activeGroupDocTypes.map((cfg) => (
              <Chip
                key={cfg.key}
                size="small"
                label={`${cfg.label} (${docTypeCounts[cfg.key] || 0})`}
                color={activeDocFilter === cfg.key ? (cfg.rejected ? 'error' : 'primary') : 'default'}
                variant={activeDocFilter === cfg.key ? 'filled' : 'outlined'}
                onClick={() => setActiveDocFilter(cfg.key)}
                sx={{ borderRadius: 1.5, fontWeight: 700 }}
              />
            ))}
          </Box>
        )}

        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
            <CircularProgress />
          </Box>
        ) : (
          renderDataTable(activeTab)
        )}
      </Paper>

      {/* View Record Dialog */}
      <Dialog open={viewDialogOpen} onClose={() => setViewDialogOpen(false)} maxWidth="md" fullWidth
        PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pb: 1, background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)' }}>
          <ReceiptIcon sx={{ color: '#6366f1' }} />
          <Typography fontWeight={700}>GSTR-2B Invoice Details</Typography>
        </DialogTitle>
        <DialogContent dividers>
          {selectedRecord && (
            <Grid container spacing={2}>
              <Grid item xs={12} sm={6}>
                <Typography variant="caption" color="text.secondary">Document Type</Typography>
                <Typography fontWeight="medium">
                  {selectedRecord.document_type}
                  {selectedRecord.is_rejected && <Chip label="Rejected" size="small" color="error" sx={{ ml: 1 }} />}
                </Typography>
              </Grid>
              <Grid item xs={12} sm={6}>
                <Typography variant="caption" color="text.secondary">Supplier GSTIN</Typography>
                <Typography fontWeight="medium">{selectedRecord.supplier_gstin || '-'}</Typography>
              </Grid>
              <Grid item xs={12} sm={6}>
                <Typography variant="caption" color="text.secondary">Trade Name</Typography>
                <Typography fontWeight="medium">{selectedRecord.trade_name || selectedRecord.supplier_name || '-'}</Typography>
              </Grid>
              <Grid item xs={12} sm={6}>
                <Typography variant="caption" color="text.secondary">Invoice Number</Typography>
                <Typography fontWeight="medium">{selectedRecord.invoice_number || '-'}</Typography>
              </Grid>
              <Grid item xs={12} sm={6}>
                <Typography variant="caption" color="text.secondary">Invoice Date</Typography>
                <Typography fontWeight="medium">{formatDate(selectedRecord.invoice_date)}</Typography>
              </Grid>
              <Grid item xs={12} sm={6}>
                <Typography variant="caption" color="text.secondary">Invoice Value</Typography>
                <Typography fontWeight="medium">{formatCurrency(selectedRecord.invoice_value)}</Typography>
              </Grid>
              <Grid item xs={12} sm={6}>
                <Typography variant="caption" color="text.secondary">Place of Supply</Typography>
                <Typography fontWeight="medium">{selectedRecord.place_of_supply || '-'}</Typography>
              </Grid>
              <Grid item xs={12} sm={6}>
                <Typography variant="caption" color="text.secondary">Reverse Charge</Typography>
                <Typography fontWeight="medium">{selectedRecord.reverse_charge || 'N'}</Typography>
              </Grid>
              <Grid item xs={12}>
                <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>Tax Details</Typography>
              </Grid>
              <Grid item xs={6} sm={3}>
                <Typography variant="caption" color="text.secondary">Taxable Value</Typography>
                <Typography fontWeight="medium">{formatCurrency(selectedRecord.taxable_value)}</Typography>
              </Grid>
              <Grid item xs={6} sm={3}>
                <Typography variant="caption" color="text.secondary">IGST</Typography>
                <Typography fontWeight="medium">{formatCurrency(selectedRecord.igst)}</Typography>
              </Grid>
              <Grid item xs={6} sm={3}>
                <Typography variant="caption" color="text.secondary">CGST</Typography>
                <Typography fontWeight="medium">{formatCurrency(selectedRecord.cgst)}</Typography>
              </Grid>
              <Grid item xs={6} sm={3}>
                <Typography variant="caption" color="text.secondary">SGST</Typography>
                <Typography fontWeight="medium">{formatCurrency(selectedRecord.sgst)}</Typography>
              </Grid>
              {selectedRecord.irn && (
                <>
                  <Grid item xs={12}>
                    <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>E-Invoice Details</Typography>
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <Typography variant="caption" color="text.secondary">IRN</Typography>
                    <Typography fontWeight="medium" sx={{ wordBreak: 'break-all' }}>{selectedRecord.irn}</Typography>
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <Typography variant="caption" color="text.secondary">IRN Date</Typography>
                    <Typography fontWeight="medium">{formatDate(selectedRecord.irn_date)}</Typography>
                  </Grid>
                </>
              )}
              {selectedRecord.supplier_filing_period && (
                <>
                  <Grid item xs={12}>
                    <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>Filing Details</Typography>
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <Typography variant="caption" color="text.secondary">Supplier Filing Period</Typography>
                    <Typography fontWeight="medium">{selectedRecord.supplier_filing_period}</Typography>
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <Typography variant="caption" color="text.secondary">Supplier Filing Date</Typography>
                    <Typography fontWeight="medium">{formatDate(selectedRecord.supplier_filing_date)}</Typography>
                  </Grid>
                </>
              )}
            </Grid>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setViewDialogOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>

      <PortalImportDialog
        open={portalImportOpen}
        onClose={() => setPortalImportOpen(false)}
        returnType="GSTR2B"
        onSuccess={fetchData}
      />

      <UploadsDrawer
        open={uploadsDrawerOpen}
        onClose={() => setUploadsDrawerOpen(false)}
        clientId={selectedClient?.id}
        financialYearId={selectedFinancialYear?.id}
        uploadType="gstr2b"
        returnPeriod={selectedReturnPeriod}
      />
    </Box>
  );
};

export default GSTR2BImport;
