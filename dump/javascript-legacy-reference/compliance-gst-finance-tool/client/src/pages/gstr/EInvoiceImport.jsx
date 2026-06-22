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
  Collapse,
} from '@mui/material';
import {
  CloudUpload as UploadIcon,
  Delete as DeleteIcon,
  Visibility as ViewIcon,
  Download as DownloadIcon,
  Receipt as ReceiptIcon,
  Login as LoginIcon,
  History as HistoryIcon,
  CloudDownload as PortalImportIcon,
  ExpandMore as ExpandMoreIcon,
  ExpandLess as ExpandLessIcon,
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import { einvoiceAPI, clientAPI } from '../../services/api';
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

const GSTN_LOGIN_URL = 'https://services.gst.gov.in/services/login';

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

const EInvoiceImport = () => {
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
  const einvoiceApplicable = selectedGstin?.e_invoice_applicable !== false;

  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [activeTab, setActiveTab] = useState(0);
  const [summary, setSummary] = useState({
    totalInvoices: 0,
    totalTaxableValue: 0,
    totalIgst: 0,
    totalCgst: 0,
    totalSgst: 0,
    totalCess: 0,
    generated: 0,
    cancelled: 0,
    pending: 0,
    failed: 0,
    notGenerated: 0,
    duplicateIrns: 0,
    duplicateInvoices: 0,
  });
  const [viewDialogOpen, setViewDialogOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [uploadsDrawerOpen, setUploadsDrawerOpen] = useState(false);
  const [portalImportOpen, setPortalImportOpen] = useState(false);
  const [scorecardCollapsed, toggleScorecardCollapse] = useScorecardCollapse('einvoice');

  // Pagination state
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  useEffect(() => {
    if (!einvoiceApplicable) {
      setData([]);
      calculateSummary([]);
      return;
    }
    if (selectedClient?.id && selectedFinancialYear?.id && (selectedReturnPeriod || hasRange)) {
      fetchData();
    }
  }, [selectedClient, selectedGstin?.id, einvoiceApplicable, selectedFinancialYear, selectedReturnPeriod, selectedReturnPeriodRange?.from, selectedReturnPeriodRange?.to]);

  // Reset pagination when tab or data changes
  useEffect(() => {
    setPage(0);
  }, [activeTab, data.length]);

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
      const response = await einvoiceAPI.getByClient(selectedClient.id, params);
      const records = response.data?.data?.records || response.data?.records || [];
      setData(records);
      calculateSummary(records);
    } catch (error) {
      console.error('Error fetching E-Invoice data:', error);
      toast.error('Failed to fetch E-Invoice data');
    } finally {
      setLoading(false);
    }
  };

  const normalizeKey = (value) => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  const getIrnStatus = (record) => {
    const status = String(record.einvoice_status || record.irn_status || record.gstr1_autopop_status || '').trim().toUpperCase();
    if (status.includes('CANCEL')) return 'cancelled';
    if (status.includes('FAIL') || status.includes('ERROR') || status.includes('REJECT')) return 'failed';
    if (status.includes('PENDING') || status.includes('PROCESS')) return 'pending';
    if (String(record.irn || '').trim()) return 'generated';
    return 'notGenerated';
  };

  const getEinvoiceStatusLabel = (record) => {
    const importedStatus = String(record?.einvoice_status || '').trim();
    if (importedStatus) return importedStatus;
    const status = getIrnStatus(record);
    if (status === 'cancelled') return 'Cancelled';
    if (status === 'failed') return 'Failed';
    if (status === 'pending') return 'Pending';
    if (status === 'generated') return 'Generated';
    return 'Not Generated';
  };

  const getEinvoiceStatusColor = (record) => {
    const status = getIrnStatus(record);
    if (status === 'cancelled' || status === 'failed') return 'error';
    if (status === 'pending') return 'warning';
    if (status === 'generated') return 'success';
    return 'default';
  };

  const renderEinvoiceStatusChip = (record) => (
    <Chip
      label={getEinvoiceStatusLabel(record)}
      size="small"
      color={getEinvoiceStatusColor(record)}
    />
  );

  const duplicateGroupCount = (records, keyFn) => {
    const counts = new Map();
    records.forEach((record) => {
      const key = keyFn(record);
      if (!key) return;
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    return Array.from(counts.values()).filter((count) => count > 1).length;
  };

  const calculateSummary = (records) => {
    const statusCounts = records.reduce((acc, record) => {
      const status = getIrnStatus(record);
      acc[status] = (acc[status] || 0) + 1;
      return acc;
    }, {});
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
    setSummary({
      ...summary,
      generated: statusCounts.generated || 0,
      cancelled: statusCounts.cancelled || 0,
      pending: statusCounts.pending || 0,
      failed: statusCounts.failed || 0,
      notGenerated: statusCounts.notGenerated || 0,
      duplicateIrns: duplicateGroupCount(records, (record) => normalizeKey(record.irn)),
      duplicateInvoices: duplicateGroupCount(records, (record) => {
        const invoiceKey = normalizeKey(record.invoice_number || record.note_number);
        if (!invoiceKey) return '';
        return [
          normalizeKey(record.document_type || record.invoice_type),
          normalizeKey(record.receiver_gstin),
          invoiceKey,
        ].join('_');
      }),
    });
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
    if (!einvoiceApplicable) {
      toast.error('E-Invoice is not applicable for the selected GSTIN');
      return;
    }

    try {
      setUploading(true);
      const response = await einvoiceAPI.import(
        selectedClient.id,
        selectedFinancialYear.id,
        selectedReturnPeriod,
        file,
        selectedGstin?.id
      );
      const result = response.data?.data || response.data;
      let message = response.data?.message || 'Records imported successfully';
      if (result?.returnPeriod && !selectedReturnPeriod) {
        selectReturnPeriod(result.returnPeriod);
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
      await einvoiceAPI.delete(id);
      toast.success('Record deleted');
      fetchData();
    } catch (error) {
      toast.error('Failed to delete record');
    }
  };

  const handleDeleteAll = async () => {
    if (!window.confirm('Are you sure you want to delete all E-Invoice data for this period?')) return;
    try {
      await einvoiceAPI.deleteByPeriod(selectedClient.id, selectedFinancialYear.id, selectedReturnPeriod, selectedGstin?.id);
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

  const handleGstnLogin = async () => {
    if (!selectedClient?.id) {
      toast.error('Please select a client first');
      return;
    }
    const parseGstinsList = (client) => {
      if (!client) return [];
      if (Array.isArray(client.gstins_list)) return client.gstins_list;
      if (typeof client.gstins_list === 'string') {
        try {
          const parsed = JSON.parse(client.gstins_list);
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      }
      return [];
    };

    const resolveFromClient = () => {
      const gstins = parseGstinsList(selectedClient);
      if (!gstins.length) return '';
      if (selectedGstin?.gstin) {
        const match = gstins.find((g) => g.gstin === selectedGstin.gstin);
        if (match?.gstn_username) return match.gstn_username;
      }
      const primary = gstins.find((g) => g.is_primary) || gstins[0];
      return primary?.gstn_username || '';
    };

    let username = (selectedGstin?.gstn_username || '').trim();
    if (!username) {
      username = (resolveFromClient() || '').trim();
    }

    let loginWindow = null;
    try {
      loginWindow = window.open(GSTN_LOGIN_URL, '_blank', 'noopener,noreferrer');
    } catch (error) {
      // ignore
    }
    if (!loginWindow) {
      toast.error('Popup blocked. Please allow popups for this site.');
    }
    if (!username) {
      try {
        const res = await clientAPI.getGstins(selectedClient.id);
        const gstins = res.data?.data?.gstins || [];
        const match = selectedGstin?.gstin
          ? gstins.find((g) => g.gstin === selectedGstin.gstin)
          : gstins.find((g) => g.is_primary) || gstins[0];
        username = (match?.gstn_username || '').trim();
      } catch (error) {
        // ignore
      }
    }

    if (!username) {
      toast('GST portal opened. No GSTN login ID saved for this GSTIN.');
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(username);
        toast.success('GST portal opened. Username copied to clipboard.');
      } else {
        window.prompt('Copy GSTN Login ID', username);
        toast('GST portal opened. Username ready to copy.');
      }
    } catch (error) {
      window.prompt('Copy GSTN Login ID', username);
      toast('GST portal opened. Username ready to copy.');
    }
    if (loginWindow && !loginWindow.closed) {
      loginWindow.focus();
    }
  };

  const normalizeType = (t) => (t || '').toUpperCase().trim();
  const cdnrData = data.filter((d) => normalizeType(d.document_type) === 'CDNR');
  const cdnurData = data.filter((d) => normalizeType(d.document_type) === 'CDNUR');
  const expData = data.filter((d) => normalizeType(d.document_type) === 'EXP');
  const b2bData = data.filter((d) => {
    const t = normalizeType(d.document_type);
    // Anything that is not an explicit CDNR/CDNUR/EXP falls into B2B bucket
    if (t === 'CDNR' || t === 'CDNUR' || t === 'EXP') return false;
    return true;
  });

  const fullEInvoiceColumns = useMemo(() => ([
    { id: 'id', label: 'ID' },
    { id: 'gstin_id', label: 'GSTIN Scope ID' },
    { id: 'financial_year_id', label: 'FY ID' },
    { id: 'document_type', label: 'Document Type' },
    { id: 'receiver_gstin', label: 'Receiver GSTIN' },
    { id: 'receiver_name', label: 'Receiver Name' },
    { id: 'invoice_number', label: 'Invoice No' },
    { id: 'invoice_date', label: 'Invoice Date', format: 'date' },
    { id: 'return_period', label: 'Return Period', render: (row) => row.return_period ? <Chip label={formatReturnPeriodMMMYY(row.return_period)} size="small" variant="outlined" sx={{ fontSize: '0.65rem' }} /> : '-', exportValue: (row) => row.return_period || '' },
    { id: 'invoice_value', label: 'Invoice Value', format: 'currency', align: 'right' },
    { id: 'place_of_supply', label: 'Place of Supply' },
    { id: 'reverse_charge', label: 'Reverse Charge' },
    { id: 'applicable_tax_rate_pct', label: 'Applicable Tax Rate %', align: 'right' },
    { id: 'invoice_type', label: 'Invoice Type' },
    { id: 'ecommerce_gstin', label: 'E-Commerce GSTIN' },
    { id: 'rate', label: 'Rate', align: 'right' },
    { id: 'taxable_value', label: 'Taxable Value', format: 'currency', align: 'right' },
    { id: 'igst', label: 'IGST', format: 'currency', align: 'right' },
    { id: 'cgst', label: 'CGST', format: 'currency', align: 'right' },
    { id: 'sgst', label: 'SGST', format: 'currency', align: 'right' },
    { id: 'cess', label: 'Cess', format: 'currency', align: 'right' },
    {
      id: 'note_number',
      label: 'Note No',
      render: (row) => row.note_number || '-',
      exportValue: (row) => row.note_number || '',
    },
    { id: 'note_date', label: 'Note Date', format: 'date' },
    { id: 'note_type', label: 'Note Type' },
    { id: 'note_supply_type', label: 'Note Supply Type' },
    { id: 'ur_type', label: 'UR Type' },
    { id: 'export_type', label: 'Export Type' },
    { id: 'port_code', label: 'Port Code' },
    { id: 'shipping_bill_number', label: 'Shipping Bill No' },
    { id: 'shipping_bill_date', label: 'Shipping Bill Date', format: 'date' },
    {
      id: 'irn',
      label: 'IRN',
      render: (row) => row.irn ? (
        <Tooltip title={row.irn}>
          <Chip label="IRN" size="small" color="info" />
        </Tooltip>
      ) : '-',
      exportValue: (row) => row.irn || '',
    },
    { id: 'irn_date', label: 'IRN Date', format: 'date' },
    {
      id: 'einvoice_status',
      label: 'E-Invoice Status',
      render: (row) => renderEinvoiceStatusChip(row),
      exportValue: (row) => getEinvoiceStatusLabel(row),
    },
    { id: 'gstr1_autopop_date', label: 'GSTR-1 Auto-pop Date', format: 'date' },
    { id: 'gstr1_autopop_status', label: 'GSTR-1 Auto-pop Status' },
    { id: 'gstr1_autopop_error', label: 'GSTR-1 Auto-pop Error' },
    { id: 'created_at', label: 'Imported At', format: 'date' },
    {
      id: 'raw_data',
      label: 'Raw Source Data',
      render: (row) => {
        const rawText = row.raw_data ? JSON.stringify(row.raw_data) : '';
        if (!rawText) return '-';
        return (
          <Tooltip title={rawText}>
            <Typography variant="caption" sx={{ display: 'inline-block', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', verticalAlign: 'bottom' }}>
              {rawText}
            </Typography>
          </Tooltip>
        );
      },
      exportValue: (row) => row.raw_data ? JSON.stringify(row.raw_data) : '',
    },
    { id: 'actions', label: 'Actions', hideable: false, export: false },
  ]), []);

  const tabTableConfigs = useMemo(() => ([
    {
      key: 'b2b',
      label: 'B2B/SEZ/DE',
      rows: b2bData,
      columns: fullEInvoiceColumns,
    },
    {
      key: 'cdnr',
      label: 'CDNR',
      rows: cdnrData,
      columns: fullEInvoiceColumns,
    },
    {
      key: 'cdnur',
      label: 'CDNUR',
      rows: cdnurData,
      columns: fullEInvoiceColumns,
    },
    {
      key: 'exp',
      label: 'EXP',
      rows: expData,
      columns: fullEInvoiceColumns,
    },
  ]), [b2bData, cdnrData, cdnurData, expData, fullEInvoiceColumns]);

  const [visibleColumnsMap, setVisibleColumnsMap] = useState({});

  useEffect(() => {
    if (!tabTableConfigs.length) return;
    setVisibleColumnsMap((prev) => {
      const next = { ...prev };
      tabTableConfigs.forEach((cfg) => {
        const columnIds = cfg.columns.map((col) => col.id);
        if (!next[cfg.key]) {
          next[cfg.key] = columnIds;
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
    downloadCsv(`einvoice_${activeTableConfig.key}_${fyName}.csv`, activeTableConfig.rows, exportColumns);
  };

  const renderCellValue = (row, col) => {
    if (col.render) return col.render(row);
    const value = row[col.id];
    if (col.format === 'currency') return formatCurrency(value);
    if (col.format === 'date') return formatDate(value);
    return value || '-';
  };

  if (!selectedClient) {
    return (
      <Box sx={{ p: 2 }} className='fade-in'>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
          <Typography variant='h5' component='h1' fontWeight='bold' className='gradient-text'>E-Invoice Import</Typography>
          <ClientSelector />
        </Box>
        <Alert severity='info' sx={{ borderRadius: 3, background: 'linear-gradient(135deg, #3b82f610 0%, #6366f110 100%)', border: '1px solid #6366f130' }}>Please select a client to get started.</Alert>
      </Box>
    );
  }

  if (!einvoiceApplicable) {
    return (
      <Box sx={{ p: 2 }} className='fade-in'>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
          <Typography variant='h5' component='h1' fontWeight='bold' className='gradient-text'>E-Invoice Import</Typography>
          <ClientSelector />
        </Box>
        <Alert severity='warning' sx={{ borderRadius: 3 }}>
          E-Invoice is not applicable for the selected GSTIN. Enable it in GSTIN Master to use E-Invoice import and reconciliation.
        </Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2 }} className='fade-in'>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Typography variant='h5' component='h1' fontWeight='bold' className='gradient-text'>
          E-Invoice Import
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <ClientSelector />
          <input
            type='file'
            ref={fileInputRef}
            onChange={handleFileUpload}
            accept='.xlsx,.xls,.csv'
            style={{ display: 'none' }}
          />
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            <Tooltip title='Import Excel' arrow>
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
                  {uploading ? <CircularProgress size={20} color='inherit' /> : <UploadIcon />}
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title='Upload History' arrow>
              <IconButton onClick={() => setUploadsDrawerOpen(true)}>
                <HistoryIcon />
              </IconButton>
            </Tooltip>
            <Tooltip title='Import from GST Portal downloads' arrow>
              <span>
                <IconButton
                  onClick={() => setPortalImportOpen(true)}
                  disabled={!selectedFinancialYear?.id}
                >
                  <PortalImportIcon />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title='GSTN Login' arrow>
              <IconButton onClick={handleGstnLogin}>
                <LoginIcon />
              </IconButton>
            </Tooltip>
            <Tooltip title='Export CSV' arrow>
              <span>
                <IconButton
                  onClick={handleExportCsv}
                  disabled={!activeTableConfig || activeTableConfig.rows.length === 0}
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
              <Tooltip title='Delete All' arrow>
                <IconButton color='error' onClick={handleDeleteAll}>
                  <DeleteIcon />
                </IconButton>
              </Tooltip>
            )}
          </Box>
        </Box>
      </Box>

      <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }} className='card-hover'>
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
      {data.length > 0 && (summary.duplicateIrns > 0 || summary.duplicateInvoices > 0) && (
        <Alert severity="warning" sx={{ mb: 2, borderRadius: 3 }}>
          Duplicate warning: {summary.duplicateIrns} duplicate IRN group(s), {summary.duplicateInvoices} duplicate invoice/GSTIN group(s) found in the selected data.
        </Alert>
      )}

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
                    <Typography color='text.secondary' variant='body2'>Total Invoices</Typography>
                    <Typography variant='h5' fontWeight='bold'>{summary.totalInvoices}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card>
                  <CardContent>
                    <Typography color='text.secondary' variant='body2'>Taxable Value</Typography>
                    <Typography variant='h6' fontWeight='bold'>{formatCurrency(summary.totalTaxableValue)}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card>
                  <CardContent>
                    <Typography color='text.secondary' variant='body2'>IGST</Typography>
                    <Typography variant='h6' fontWeight='bold'>{formatCurrency(summary.totalIgst)}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card>
                  <CardContent>
                    <Typography color='text.secondary' variant='body2'>CGST</Typography>
                    <Typography variant='h6' fontWeight='bold'>{formatCurrency(summary.totalCgst)}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card>
                  <CardContent>
                    <Typography color='text.secondary' variant='body2'>SGST</Typography>
                    <Typography variant='h6' fontWeight='bold'>{formatCurrency(summary.totalSgst)}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card>
                  <CardContent>
                    <Typography color='text.secondary' variant='body2'>Cess</Typography>
                    <Typography variant='h6' fontWeight='bold'>{formatCurrency(summary.totalCess)}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card>
                  <CardContent>
                    <Typography color='text.secondary' variant='body2'>Generated</Typography>
                    <Typography variant='h5' fontWeight='bold' color='success.main'>{summary.generated}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card sx={{ bgcolor: summary.cancelled ? 'error.light' : 'background.paper' }}>
                  <CardContent>
                    <Typography color={summary.cancelled ? 'error.dark' : 'text.secondary'} variant='body2'>Cancelled</Typography>
                    <Typography variant='h5' fontWeight='bold' color={summary.cancelled ? 'error.dark' : 'inherit'}>{summary.cancelled}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card sx={{ bgcolor: summary.duplicateIrns ? 'warning.light' : 'background.paper' }}>
                  <CardContent>
                    <Typography color={summary.duplicateIrns ? 'warning.dark' : 'text.secondary'} variant='body2'>Duplicate IRNs</Typography>
                    <Typography variant='h5' fontWeight='bold' color={summary.duplicateIrns ? 'warning.dark' : 'inherit'}>{summary.duplicateIrns}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card sx={{ bgcolor: summary.duplicateInvoices ? 'warning.light' : 'background.paper' }}>
                  <CardContent>
                    <Typography color={summary.duplicateInvoices ? 'warning.dark' : 'text.secondary'} variant='body2'>Duplicate Invoices</Typography>
                    <Typography variant='h5' fontWeight='bold' color={summary.duplicateInvoices ? 'warning.dark' : 'inherit'}>{summary.duplicateInvoices}</Typography>
                  </CardContent>
                </Card>
              </Grid>
            </Grid>
          </Collapse>
        </Box>
      )}

      <Paper sx={{ borderRadius: 3, overflow: 'hidden' }}>
        <Tabs
          value={activeTab}
          onChange={(e, v) => setActiveTab(v)}
          variant='scrollable'
          scrollButtons='auto'
          sx={{ borderBottom: 1, borderColor: 'divider' }}
        >
          {tabTableConfigs.map((tab) => (
            <Tab key={tab.key} label={`${tab.label} (${tab.rows.length})`} />
          ))}
        </Tabs>

        {loading ? (
          <Box sx={{ p: 4, textAlign: 'center' }}>
            <CircularProgress />
          </Box>
        ) : (
          activeTableConfig && (
            <>
            <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
              <Table size='small' stickyHeader sx={{ ...tableSx, ...compactTableSx }}>
                <TableHead>
                  <TableRow>
                    {activeTableConfig.columns.map((col) => (
                      <TableCell key={col.id} align={col.align || 'left'}>{col.label}</TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {activeTableConfig.rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={activeTableConfig.columns.length} align='center' sx={{ py: 4 }}>
                        <Typography color='text.secondary'>No records found</Typography>
                      </TableCell>
                    </TableRow>
                  ) : (
                    activeTableConfig.rows
                      .slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage)
                      .map((row) => (
                      <TableRow key={row.id} hover>
                        {activeTableConfig.columns.map((col) => (
                          <TableCell key={`${row.id}-${col.id}`} align={col.align || 'left'}>
                            {col.id === 'actions' ? (
                              <>
                                <Tooltip title='View'>
                                  <IconButton size='small' onClick={() => { setSelectedRecord(row); setViewDialogOpen(true); }}>
                                    <ViewIcon />
                                  </IconButton>
                                </Tooltip>
                                <Tooltip title='Delete'>
                                  <IconButton size='small' color='error' onClick={() => handleDeleteRecord(row.id)}>
                                    <DeleteIcon />
                                  </IconButton>
                                </Tooltip>
                              </>
                            ) : renderCellValue(row, col)}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          <TablePagination
            component="div"
            count={activeTableConfig ? activeTableConfig.rows.length : 0}
            page={page}
            onPageChange={(e, newPage) => setPage(newPage)}
            rowsPerPage={rowsPerPage}
            onRowsPerPageChange={(e) => {
              setRowsPerPage(parseInt(e.target.value, 10));
              setPage(0);
            }}
            rowsPerPageOptions={[10, 25, 50, 100]}
            sx={{ borderTop: '1px solid #e0e0e0', bgcolor: 'grey.50' }}
          />
        </>
          )
        )}
      </Paper>

      <Dialog open={viewDialogOpen} onClose={() => setViewDialogOpen(false)} maxWidth='sm' fullWidth
        PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pb: 1, background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)' }}>
          <ReceiptIcon sx={{ color: '#6366f1' }} />
          <Typography fontWeight={700}>E-Invoice Details</Typography>
        </DialogTitle>
        <DialogContent sx={{ pt: 2 }}>
          {selectedRecord && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, mt: 1 }}>
              <Paper variant='outlined' sx={{ p: 1.5, borderRadius: 2, mb: 1 }}>
                <Grid container spacing={1.5}>
                  <Grid item xs={6}>
                    <Typography variant='caption' color='text.secondary'>Document Type</Typography>
                    <Typography variant='body2' fontWeight={600}>
                      <Chip label={selectedRecord.document_type} size='small' sx={{ height: 22, fontSize: '0.7rem', fontWeight: 700, bgcolor: '#6366f115', color: '#6366f1' }} />
                    </Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant='caption' color='text.secondary'>Invoice/Note Number</Typography>
                    <Typography variant='body2' fontWeight={700} sx={{ fontFamily: 'monospace' }}>{selectedRecord.invoice_number}</Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant='caption' color='text.secondary'>Invoice/Note Date</Typography>
                    <Typography variant='body2' fontWeight={600}>{formatDate(selectedRecord.invoice_date)}</Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant='caption' color='text.secondary'>Place of Supply</Typography>
                    <Typography variant='body2' fontWeight={600}>{selectedRecord.place_of_supply || '-'}</Typography>
                  </Grid>
                  {selectedRecord.receiver_gstin && (
                    <Grid item xs={12}>
                      <Typography variant='caption' color='text.secondary'>Receiver GSTIN</Typography>
                      <Typography variant='body2' fontWeight={600} sx={{ fontFamily: 'monospace' }}>{selectedRecord.receiver_gstin}</Typography>
                    </Grid>
                  )}
                </Grid>
              </Paper>
              <Paper variant='outlined' sx={{ p: 1.5, borderRadius: 2 }}>
                <Typography variant='caption' fontWeight={700} color='text.secondary' sx={{ mb: 1, display: 'block' }}>TAX BREAKUP</Typography>
                <Grid container spacing={1.5}>
                  <Grid item xs={6}>
                    <Typography variant='caption' color='text.secondary'>Taxable Value</Typography>
                    <Typography variant='body2' fontWeight={700} color='primary.main'>{formatCurrency(selectedRecord.taxable_value)}</Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant='caption' color='text.secondary'>Tax Rate</Typography>
                    <Typography variant='body2' fontWeight={600}>{selectedRecord.rate || '-'}%</Typography>
                  </Grid>
                  <Grid item xs={4}>
                    <Typography variant='caption' color='text.secondary'>IGST</Typography>
                    <Typography variant='body2' fontWeight={600}>{formatCurrency(selectedRecord.igst)}</Typography>
                  </Grid>
                  <Grid item xs={4}>
                    <Typography variant='caption' color='text.secondary'>CGST</Typography>
                    <Typography variant='body2' fontWeight={600}>{formatCurrency(selectedRecord.cgst)}</Typography>
                  </Grid>
                  <Grid item xs={4}>
                    <Typography variant='caption' color='text.secondary'>SGST</Typography>
                    <Typography variant='body2' fontWeight={600}>{formatCurrency(selectedRecord.sgst)}</Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant='caption' color='text.secondary'>CESS</Typography>
                    <Typography variant='body2' fontWeight={600}>{formatCurrency(selectedRecord.cess)}</Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant='caption' color='text.secondary'>Invoice Value</Typography>
                    <Typography variant='h6' fontWeight={700} color='success.main'>{formatCurrency(selectedRecord.invoice_value)}</Typography>
                  </Grid>
                </Grid>
              </Paper>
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
        returnType="EINVOICE"
        onSuccess={fetchData}
      />

      <UploadsDrawer
        open={uploadsDrawerOpen}
        onClose={() => setUploadsDrawerOpen(false)}
        clientId={selectedClient?.id}
        financialYearId={selectedFinancialYear?.id}
        uploadType="einvoice"
        returnPeriod={selectedReturnPeriod}
      />
    </Box>
  );
};

export default EInvoiceImport;
