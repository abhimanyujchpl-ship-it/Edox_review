import { useState, useEffect, memo, useCallback, useMemo } from 'react';
import {
  Box,
  Paper,
  Typography,
  Button,
  TextField,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Chip,
  CircularProgress,
  Alert,
  IconButton,
  List,
  ListItem,
  ListItemText,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Collapse,
  Grid,
  Divider,
  Tabs,
  Tab,
  Tooltip,
} from '@mui/material';
import {
  Save as SaveIcon,
  Delete as DeleteIcon,
  Edit as EditIcon,
  History as HistoryIcon,
  Upload as UploadIcon,
  Lock as LockIcon,
  LockOpen as LockOpenIcon,
  ExpandMore as ExpandMoreIcon,
  ExpandLess as ExpandLessIcon,
  Description as DescriptionIcon,
  CheckCircle as CheckCircleIcon,
  Download as DownloadIcon,
  CalendarMonth as CalendarMonthIcon,
  TableChart as TableChartIcon,
  CloudDownload as PortalImportIcon,
} from '@mui/icons-material';
import { useForm, Controller, useWatch } from 'react-hook-form';
import toast from 'react-hot-toast';
import { gstr3bAPI } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';
import UploadsDrawer from '../../components/common/UploadsDrawer';
import PortalImportDialog from '../../components/modals/PortalImportDialog';
import FinancialYearSelector from '../../components/common/FinancialYearSelector';
import ClientSelector from '../../components/common/ClientSelector';
import { getReturnPeriodRangeParams } from '../../utils/returnPeriodRange';
import { formatDisplayDate } from '../../utils/formatDate';
import { downloadCsvFromString } from '../../utils/csv';
import * as XLSX from 'xlsx';

// Memoized NumberField component - defined outside to prevent recreation
const NumberField = memo(({ name, control, disabled }) => (
  <Controller
    name={name}
    control={control}
    render={({ field }) => (
      <TextField
        {...field}
        type="number"
        size="small"
        fullWidth
        disabled={disabled}
        inputProps={{ step: '0.01', min: 0, style: { textAlign: 'right', fontSize: '0.8rem', padding: '6px 8px' } }}
        onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
        sx={{
          '& .MuiOutlinedInput-root': { 
            borderRadius: 1,
            bgcolor: 'white',
          },
          '& .Mui-disabled': { bgcolor: '#f1f5f9' },
        }}
      />
    )}
  />
));

// Memoized SectionHeader component
const SectionHeader = memo(({ title, isCollapsed, onToggle, color = '#1e3a5f', icon: Icon }) => (
  <Box
    onClick={onToggle}
    sx={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      p: 1.5,
      background: `linear-gradient(135deg, ${color} 0%, ${color}dd 100%)`,
      color: 'white',
      cursor: 'pointer',
      borderRadius: isCollapsed ? 2 : '8px 8px 0 0',
      transition: 'all 0.2s',
      boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
      '&:hover': { opacity: 0.95 },
    }}
  >
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
      {Icon && <Icon fontSize="small" />}
      <Typography fontWeight={700} fontSize="0.9rem">{title}</Typography>
    </Box>
    <IconButton size="small" sx={{ color: 'white' }}>
      {isCollapsed ? <ExpandMoreIcon /> : <ExpandLessIcon />}
    </IconButton>
  </Box>
));

// Memoized StyledTableCell component
const StyledTableCell = memo((props) => (
  <TableCell 
    sx={{ 
      fontWeight: 700, 
      fontSize: '0.7rem', 
      textTransform: 'uppercase', 
      color: '#475569',
      py: 1,
      borderBottom: '2px solid #e2e8f0',
      ...props.sx 
    }}
    {...props}
  />
));

const GSTR3BEntry = () => {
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
  const [existingData, setExistingData] = useState(null);
  const [savedReturns, setSavedReturns] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [historyDialogOpen, setHistoryDialogOpen] = useState(false);
  const [isFrozen, setIsFrozen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [portalImportOpen, setPortalImportOpen] = useState(false);
  
  // View mode: 'single' for single month entry, 'monthly' for month-on-month view
  const [viewMode, setViewMode] = useState('single');
  const [monthlyData, setMonthlyData] = useState({ months: [], records: {} });
  const [monthlyLoading, setMonthlyLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [uploadsDrawerOpen, setUploadsDrawerOpen] = useState(false);
  
  // Collapse state for sections
  const [collapsed, setCollapsed] = useState({
    section3_1: false,
    section3_1_1: true,
    section3_2: true,
    section4: false,
    section5: true,
    section6_1: false,
  });

  const toggleSection = (section) => {
    setCollapsed(prev => ({ ...prev, [section]: !prev[section] }));
  };

  const { control, handleSubmit, reset, setValue, watch } = useForm({
    defaultValues: {
      // Table 3.1 - Outward Supplies (matching database columns)
      outward_taxable_value: 0,
      outward_taxable_igst: 0,
      outward_taxable_cgst: 0,
      outward_taxable_sgst: 0,
      outward_taxable_cess: 0,
      outward_zero_rated_value: 0,
      outward_zero_rated_igst: 0,
      outward_nil_rated_value: 0,
      outward_nil_rated_igst: 0,
      outward_nil_rated_cgst: 0,
      outward_nil_rated_sgst: 0,
      outward_nil_rated_cess: 0,
      inward_reverse_charge_value: 0,
      inward_reverse_charge_igst: 0,
      inward_reverse_charge_cgst: 0,
      inward_reverse_charge_sgst: 0,
      inward_reverse_charge_cess: 0,
      non_gst_outward: 0,

      // Table 3.1.1 - Section 9(5) supplies (ECO)
      eco_taxable_value_i: 0,
      eco_igst_i: 0,
      eco_cgst_i: 0,
      eco_sgst_i: 0,
      eco_cess_i: 0,
      eco_taxable_value_ii: 0,
      eco_igst_ii: 0,
      eco_cgst_ii: 0,
      eco_sgst_ii: 0,
      eco_cess_ii: 0,

      // Table 3.2 - Inter-state supplies
      interstate_unreg_taxable: 0,
      interstate_unreg_igst: 0,
      interstate_comp_taxable: 0,
      interstate_comp_igst: 0,
      interstate_uin_taxable: 0,
      interstate_uin_igst: 0,

      // Table 4 - Eligible ITC (Full breakdown)
      // (1) Import of goods
      itc_import_goods_igst: 0,
      itc_import_goods_cgst: 0,
      itc_import_goods_sgst: 0,
      itc_import_goods_cess: 0,
      // (2) Import of services
      itc_import_services_igst: 0,
      itc_import_services_cgst: 0,
      itc_import_services_sgst: 0,
      itc_import_services_cess: 0,
      // (3) Inward supplies liable to RCM
      itc_reverse_charge_igst: 0,
      itc_reverse_charge_cgst: 0,
      itc_reverse_charge_sgst: 0,
      itc_reverse_charge_cess: 0,
      // (4) Inward supplies from ISD
      itc_isd_igst: 0,
      itc_isd_cgst: 0,
      itc_isd_sgst: 0,
      itc_isd_cess: 0,
      // (5) All other ITC
      itc_other_igst: 0,
      itc_other_cgst: 0,
      itc_other_sgst: 0,
      itc_other_cess: 0,
      // (A) ITC Available (total) - itc_igst, itc_cgst, itc_sgst, itc_cess
      itc_igst: 0,
      itc_cgst: 0,
      itc_sgst: 0,
      itc_cess: 0,
      // (B)(1) ITC Reversed - Rules 42 & 43
      itc_reversed_igst: 0,
      itc_reversed_cgst: 0,
      itc_reversed_sgst: 0,
      itc_reversed_cess: 0,
      // (B)(2) ITC Reversed - Others
      itc_reversed_other_igst: 0,
      itc_reversed_other_cgst: 0,
      itc_reversed_other_sgst: 0,
      itc_reversed_other_cess: 0,
      // (C) Net ITC Available
      itc_net_igst: 0,
      itc_net_cgst: 0,
      itc_net_sgst: 0,
      itc_net_cess: 0,
      // (D)(1) Ineligible ITC - section 17(5)
      itc_ineligible_igst: 0,
      itc_ineligible_cgst: 0,
      itc_ineligible_sgst: 0,
      itc_ineligible_cess: 0,
      // (D)(2) Ineligible ITC - Others
      itc_ineligible_other_igst: 0,
      itc_ineligible_other_cgst: 0,
      itc_ineligible_other_sgst: 0,
      itc_ineligible_other_cess: 0,

      // Table 5 - Exempt, nil rated and non-GST
      exempt_inter: 0,
      exempt_intra: 0,
      nil_inter: 0,
      nil_intra: 0,
      non_gst_inter: 0,
      non_gst_intra: 0,

      // Table 6.1 - Tax payable and paid (with cash & credit breakdown)
      tax_payable_igst: 0,
      tax_paid_cash_igst: 0,
      tax_paid_itc_igst: 0,
      tax_payable_cgst: 0,
      tax_paid_cash_cgst: 0,
      tax_paid_itc_cgst: 0,
      tax_payable_sgst: 0,
      tax_paid_cash_sgst: 0,
      tax_paid_itc_sgst: 0,
      tax_payable_cess: 0,
      tax_paid_cash_cess: 0,
      tax_paid_itc_cess: 0,
      tax_payable_rcm_igst: 0,
      tax_payable_rcm_cgst: 0,
      tax_payable_rcm_sgst: 0,
      tax_payable_rcm_cess: 0,
      tax_paid_cash_rcm_igst: 0,
      tax_paid_cash_rcm_cgst: 0,
      tax_paid_cash_rcm_sgst: 0,
      tax_paid_cash_rcm_cess: 0,
      
      // Interest & Late Fee
      interest_igst: 0,
      interest_cgst: 0,
      interest_sgst: 0,
      interest_cess: 0,
      late_fee_cgst: 0,
      late_fee_sgst: 0,
    },
  });

  useEffect(() => {
    if (selectedClient?.id && selectedFinancialYear?.id) {
      fetchSavedReturns();
    }
  }, [selectedClient, selectedGstin?.id, selectedFinancialYear, selectedReturnPeriodRange?.from, selectedReturnPeriodRange?.to]);

  useEffect(() => {
    if (selectedClient?.id && selectedFinancialYear?.id && selectedReturnPeriod) {
      fetchExistingData();
    }
  }, [selectedClient, selectedGstin?.id, selectedFinancialYear, selectedReturnPeriod]);

  const fetchSavedReturns = async () => {
    try {
      const params = { financialYearId: selectedFinancialYear.id };
      if (rangeParams) {
        Object.assign(params, rangeParams);
      }
      if (selectedGstin?.id) {
        params.gstin_id = selectedGstin.id;
      }
      const response = await gstr3bAPI.getByClient(selectedClient.id, params);
      setSavedReturns(response.data?.data?.records || response.data?.records || []);
    } catch (error) {
      console.error('Error fetching saved returns:', error);
    }
  };

  const fetchExistingData = async () => {
    try {
      setLoading(true);
      const response = await gstr3bAPI.getByClient(selectedClient.id, {
        financialYearId: selectedFinancialYear.id,
        returnPeriod: selectedReturnPeriod,
        gstin_id: selectedGstin?.id || undefined,
      });
      const records = response.data?.data?.records || response.data?.records || [];
      if (records.length > 0) {
        const data = records[0];
        setExistingData(data);
        setIsFrozen(data.is_frozen || false);
        // Populate form with existing data
        Object.keys(data).forEach((key) => {
          if (key !== 'id' && key !== 'client_id' && key !== 'financial_year_id' && 
              key !== 'return_period' && key !== 'created_at' && key !== 'updated_at' && key !== 'is_frozen') {
            setValue(key, data[key] || 0);
          }
        });
      } else {
        setExistingData(null);
        setIsFrozen(false);
        reset();
      }
    } catch (error) {
      console.error('Error fetching GSTR-3B data:', error);
      toast.error('Failed to fetch GSTR-3B data');
    } finally {
      setLoading(false);
    }
  };

  const onSubmit = async (data) => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || !selectedReturnPeriod) {
      toast.error('Please select client, financial year, and return period');
      return;
    }

    try {
      setSaving(true);
      const formData = {
        clientId: selectedClient.id,
        financialYearId: selectedFinancialYear.id,
        returnPeriod: selectedReturnPeriod,
        gstin_id: selectedGstin?.id || undefined,
        gstin: selectedGstin?.gstin || undefined,
        ...data,
      };

      if (existingData) {
        await gstr3bAPI.update(existingData.id, formData);
        toast.success('GSTR-3B updated successfully');
      } else {
        await gstr3bAPI.create(formData);
        toast.success('GSTR-3B saved successfully');
      }
      fetchExistingData();
      fetchSavedReturns();
    } catch (error) {
      console.error('Error saving GSTR-3B:', error);
      toast.error(error.response?.data?.message || 'Failed to save GSTR-3B');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!existingData) return;
    if (!window.confirm('Are you sure you want to delete this GSTR-3B return?')) return;
    
    try {
      const returnPeriod = existingData.return_period || selectedReturnPeriod;
      await gstr3bAPI.delete(selectedClient.id, returnPeriod, selectedGstin?.id);
      toast.success('GSTR-3B deleted successfully');
      setExistingData(null);
      setIsFrozen(false);
      reset();
      fetchSavedReturns();
    } catch (error) {
      toast.error('Failed to delete GSTR-3B');
    }
  };

  const handleImport = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    
    if (!selectedClient?.id || !selectedFinancialYear?.id || !selectedReturnPeriod) {
      toast.error('Please select client, financial year, and return period');
      return;
    }

    try {
      setImporting(true);
      await gstr3bAPI.import(
        selectedClient.id,
        selectedFinancialYear.id,
        selectedReturnPeriod,
        file,
        selectedGstin?.id
      );
      toast.success('GSTR-3B imported successfully');
      fetchExistingData();
      fetchSavedReturns();
    } catch (error) {
      console.error('Import error:', error);
      toast.error(error.response?.data?.message || 'Failed to import GSTR-3B PDF');
    } finally {
      setImporting(false);
      event.target.value = '';
    }
  };

  const handleToggleFreeze = async () => {
    if (!existingData) return;
    
    try {
      await gstr3bAPI.toggleFreeze(selectedClient.id, selectedReturnPeriod, selectedGstin?.id);
      setIsFrozen(!isFrozen);
      toast.success(isFrozen ? 'GSTR-3B unfrozen - editing enabled' : 'GSTR-3B frozen');
    } catch (error) {
      toast.error('Failed to toggle freeze status');
    }
  };

  const formatCurrency = (value) => {
    const num = parseFloat(value);
    if (isNaN(num)) return '0.00';
    return new Intl.NumberFormat('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  };

  const workbookToSectionedCsv = (arrayBuffer) => {
    const workbook = XLSX.read(arrayBuffer, { type: 'array' });
    const parts = [];
    workbook.SheetNames.forEach((name, idx) => {
      const csv = XLSX.utils.sheet_to_csv(workbook.Sheets[name]);
      if (name) parts.push(name);
      if (csv) parts.push(csv.trimEnd());
      if (idx < workbook.SheetNames.length - 1) {
        parts.push('');
      }
    });
    return parts.join('\n');
  };

  // Fetch monthly consolidated data for Month-on-Month view
  useEffect(() => {
    if (viewMode === 'monthly' && selectedClient?.id && selectedFinancialYear?.id) {
      fetchMonthlyData();
    }
  }, [viewMode, selectedClient?.id, selectedGstin?.id, selectedFinancialYear?.id, selectedReturnPeriodRange?.from, selectedReturnPeriodRange?.to]);

  const fetchMonthlyData = async () => {
    try {
      setMonthlyLoading(true);
      const params = { financialYearId: selectedFinancialYear.id };
      
      // Add range parameters if available
      if (rangeParams) {
        Object.assign(params, rangeParams);
      }
      if (selectedGstin?.id) {
        params.gstin_id = selectedGstin.id;
      }
      
      const response = await gstr3bAPI.getMonthlyConsolidated(selectedClient.id, params);
      setMonthlyData(response.data?.data || { months: [], records: {} });
    } catch (error) {
      console.error('Error fetching monthly data:', error);
      toast.error('Failed to fetch monthly data');
    } finally {
      setMonthlyLoading(false);
    }
  };

  // Export handlers
  const handleExportSingleMonth = async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || !selectedReturnPeriod) {
      toast.error('Please select client, financial year, and return period');
      return;
    }

    try {
      setExporting(true);
      const response = await gstr3bAPI.exportSingleMonth(selectedClient.id, {
        financialYearId: selectedFinancialYear.id,
        returnPeriod: selectedReturnPeriod,
        gstin_id: selectedGstin?.id || undefined,
      });
      const arrayBuffer = await response.data.arrayBuffer();
      const csvString = workbookToSectionedCsv(arrayBuffer);
      downloadCsvFromString(`GSTR3B_${selectedReturnPeriod}.csv`, csvString);
      
      toast.success('GSTR-3B exported successfully');
    } catch (error) {
      console.error('Export error:', error);
      toast.error('Failed to export GSTR-3B');
    } finally {
      setExporting(false);
    }
  };

  const handleExportMonthly = async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id) {
      toast.error('Please select client and financial year');
      return;
    }

    try {
      setExporting(true);
      const response = await gstr3bAPI.exportMonthly(selectedClient.id, {
        financialYearId: selectedFinancialYear.id,
        gstin_id: selectedGstin?.id || undefined,
      });
      const arrayBuffer = await response.data.arrayBuffer();
      const csvString = workbookToSectionedCsv(arrayBuffer);
      const fyName = selectedFinancialYear.name?.replace(/[^\w-]+/g, '-') || 'FY';
      downloadCsvFromString(`GSTR3B_Monthly_${fyName}.csv`, csvString);
      
      toast.success('Month-on-Month GSTR-3B exported successfully');
    } catch (error) {
      console.error('Export error:', error);
      toast.error('Failed to export monthly GSTR-3B');
    } finally {
      setExporting(false);
    }
  };

  // Get value from monthly data
  const getMonthlyValue = (period, field) => {
    const record = monthlyData.records[period];
    return record ? (parseFloat(record[field]) || 0) : 0;
  };

  // Calculate total for a field across all months
  const getMonthlyTotal = (field) => {
    return monthlyData.months.reduce((sum, m) => sum + getMonthlyValue(m.period, field), 0);
  };

  // Calculate ITC Available (A) = Sum of items 1-5 for a given period and tax type
  const getMonthlyITCAvailable = (period, taxType) => {
    return getMonthlyValue(period, `itc_import_goods_${taxType}`) 
      + getMonthlyValue(period, `itc_import_services_${taxType}`)
      + getMonthlyValue(period, `itc_reverse_charge_${taxType}`)
      + getMonthlyValue(period, `itc_isd_${taxType}`)
      + getMonthlyValue(period, `itc_other_${taxType}`);
  };

  // Calculate ITC Reversed (B) = Sum of reversed items for a given period and tax type
  const getMonthlyITCReversed = (period, taxType) => {
    return getMonthlyValue(period, `itc_reversed_${taxType}`) 
      + getMonthlyValue(period, `itc_reversed_other_${taxType}`);
  };

  // Calculate Net ITC (C) = (A) - (B) for a given period and tax type
  const getMonthlyITCNet = (period, taxType) => {
    return getMonthlyITCAvailable(period, taxType) - getMonthlyITCReversed(period, taxType);
  };

  // Get total ITC Available across all months
  const getMonthlyITCAvailableTotal = (taxType) => {
    return monthlyData.months.reduce((sum, m) => sum + getMonthlyITCAvailable(m.period, taxType), 0);
  };

  // Get total Net ITC across all months
  const getMonthlyITCNetTotal = (taxType) => {
    return monthlyData.months.reduce((sum, m) => sum + getMonthlyITCNet(m.period, taxType), 0);
  };

  // Helper to safely get numeric value - memoize commonly used calculations
  const formValues = useWatch({ control });
  
  const getNum = useCallback((fieldName) => {
    const val = formValues[fieldName];
    const num = parseFloat(val);
    return isNaN(num) ? 0 : num;
  }, [formValues]);

  // Memoized calculated totals
  const itcTotals = useMemo(() => ({
    igst: getNum('itc_import_goods_igst') + getNum('itc_import_services_igst') + getNum('itc_reverse_charge_igst') + getNum('itc_isd_igst') + getNum('itc_other_igst'),
    cgst: getNum('itc_import_goods_cgst') + getNum('itc_import_services_cgst') + getNum('itc_reverse_charge_cgst') + getNum('itc_isd_cgst') + getNum('itc_other_cgst'),
    sgst: getNum('itc_import_goods_sgst') + getNum('itc_import_services_sgst') + getNum('itc_reverse_charge_sgst') + getNum('itc_isd_sgst') + getNum('itc_other_sgst'),
    cess: getNum('itc_import_goods_cess') + getNum('itc_import_services_cess') + getNum('itc_reverse_charge_cess') + getNum('itc_isd_cess') + getNum('itc_other_cess'),
  }), [getNum]);

  const reversedTotals = useMemo(() => ({
    igst: getNum('itc_reversed_igst') + getNum('itc_reversed_other_igst'),
    cgst: getNum('itc_reversed_cgst') + getNum('itc_reversed_other_cgst'),
    sgst: getNum('itc_reversed_sgst') + getNum('itc_reversed_other_sgst'),
    cess: getNum('itc_reversed_cess') + getNum('itc_reversed_other_cess'),
  }), [getNum]);

  const netItcTotals = useMemo(() => ({
    igst: itcTotals.igst - reversedTotals.igst,
    cgst: itcTotals.cgst - reversedTotals.cgst,
    sgst: itcTotals.sgst - reversedTotals.sgst,
    cess: itcTotals.cess - reversedTotals.cess,
  }), [itcTotals, reversedTotals]);

  const taxPayableTotal = useMemo(() => 
    getNum('tax_payable_igst') + getNum('tax_payable_cgst') + getNum('tax_payable_sgst') + getNum('tax_payable_cess'),
  [getNum]);

  if (!selectedClient) {
    return (
      <Box sx={{ p: 2 }} className="fade-in">
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
          <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">GSTR-3B Entry</Typography>
          <ClientSelector />
        </Box>
        <Alert severity="info" sx={{ borderRadius: 3, background: 'linear-gradient(135deg, #3b82f610 0%, #6366f110 100%)', border: '1px solid #6366f130' }}>
          Please select a client to get started.
        </Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2 }} className="fade-in">
      {/* Header */}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">
          GSTR-3B Entry
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <ClientSelector />
          {viewMode === 'single' && (
            <>
              <input
                type="file"
                accept=".pdf"
                id="gstr3b-import"
                style={{ display: 'none' }}
                onChange={handleImport}
                disabled={!selectedReturnPeriod || importing}
              />
              <label htmlFor="gstr3b-import">
                <Tooltip title="Import PDF" arrow>
                  <IconButton
                    component="span"
                    disabled={!selectedReturnPeriod || importing}
                    sx={{
                      background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                      color: 'white',
                      '&:hover': { background: 'linear-gradient(135deg, #059669 0%, #047857 100%)' },
                      '&.Mui-disabled': { background: '#e2e8f0', color: '#94a3b8' },
                    }}
                  >
                    {importing ? <CircularProgress size={20} color="inherit" /> : <UploadIcon />}
                  </IconButton>
                </Tooltip>
              </label>
              <Tooltip title="Import from GST Portal downloads" arrow>
                <span>
                  <IconButton
                    onClick={() => setPortalImportOpen(true)}
                    disabled={!selectedFinancialYear?.id}
                    sx={{
                      background: 'linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%)',
                      color: 'white',
                      '&:hover': { background: 'linear-gradient(135deg, #0284c7 0%, #1d4ed8 100%)' },
                      '&.Mui-disabled': { background: '#e2e8f0', color: '#94a3b8' },
                    }}
                  >
                    <PortalImportIcon />
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip title="Export Single Month" arrow>
                <span>
                  <IconButton
                    onClick={handleExportSingleMonth}
                    disabled={!existingData || exporting}
                    sx={{
                      background: 'linear-gradient(135deg, #3b82f6 0%, #6366f1 100%)',
                      color: 'white',
                      '&:hover': { background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)' },
                      '&.Mui-disabled': { background: '#e2e8f0', color: '#94a3b8' },
                    }}
                  >
                    {exporting ? <CircularProgress size={20} color="inherit" /> : <DownloadIcon />}
                  </IconButton>
                </span>
              </Tooltip>
            </>
          )}
          {viewMode === 'monthly' && (
            <Tooltip title="Export Month-on-Month Report" arrow>
              <span>
                <IconButton
                  onClick={handleExportMonthly}
                  disabled={exporting || monthlyData.months.length === 0}
                  sx={{
                    background: 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)',
                    color: 'white',
                    '&:hover': { background: 'linear-gradient(135deg, #4f46e5 0%, #3730a3 100%)' },
                    '&.Mui-disabled': { background: '#e2e8f0', color: '#94a3b8' },
                  }}
                >
                  {exporting ? <CircularProgress size={20} color="inherit" /> : <DownloadIcon />}
                </IconButton>
              </span>
            </Tooltip>
          )}
          <Tooltip title="Upload History" arrow>
            <IconButton
              onClick={() => setUploadsDrawerOpen(true)}
              sx={{
                background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                color: 'white',
                '&:hover': { background: 'linear-gradient(135deg, #d97706 0%, #b45309 100%)' },
              }}
            >
              <HistoryIcon />
            </IconButton>
          </Tooltip>
          <Tooltip title="View Saved Returns" arrow>
            <IconButton
              onClick={() => setHistoryDialogOpen(true)}
              sx={{
                background: 'linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%)',
                color: 'white',
                '&:hover': { background: 'linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%)' },
              }}
            >
              <DescriptionIcon />
            </IconButton>
          </Tooltip>
        </Box>
      </Box>

      {/* View Mode Tabs */}
      <Paper sx={{ mb: 2, borderRadius: 2 }}>
        <Tabs
          value={viewMode}
          onChange={(e, newValue) => setViewMode(newValue)}
          sx={{
            '& .MuiTab-root': { fontWeight: 600, textTransform: 'none' },
            '& .Mui-selected': { color: '#6366f1' },
            '& .MuiTabs-indicator': { backgroundColor: '#6366f1' },
          }}
        >
          <Tab
            icon={<TableChartIcon sx={{ fontSize: 20 }} />}
            iconPosition="start"
            label="Single Month Entry"
            value="single"
          />
          <Tab
            icon={<CalendarMonthIcon sx={{ fontSize: 20 }} />}
            iconPosition="start"
            label="Month-on-Month View"
            value="monthly"
          />
        </Tabs>
      </Paper>

      {/* Financial Year Selector */}
      <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3, boxShadow: '0 2px 8px rgba(0,0,0,0.08)' }} className="card-hover">
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
          <FinancialYearSelector
            clientId={selectedClient.id}
            selectedFinancialYear={selectedFinancialYear}
            onFinancialYearChange={selectFinancialYear}
            selectedReturnPeriod={selectedReturnPeriod}
            onReturnPeriodChange={selectReturnPeriod}
            showFilingFrequency={true}
          />
          {existingData && (
            <Box sx={{ display: 'flex', gap: 1 }}>
              <Chip 
                icon={<CheckCircleIcon />} 
                label="Data Exists" 
                color="success" 
                variant="filled"
                sx={{ fontWeight: 600 }}
              />
              {existingData.arn && (
                <Chip 
                  icon={<DescriptionIcon />} 
                  label={`ARN: ${existingData.arn}`} 
                  sx={{ 
                    bgcolor: '#dbeafe', 
                    color: '#1e40af',
                    fontWeight: 600,
                  }} 
                />
              )}
              {isFrozen && (
                <Chip icon={<LockIcon />} label="Frozen" color="warning" variant="filled" sx={{ fontWeight: 600 }} />
              )}
            </Box>
          )}
        </Box>
      </Paper>

      {/* ARN & Filing Info Box */}
      {viewMode === 'single' && existingData?.arn && (
        <Paper sx={{ 
          p: 2, 
          mb: 2, 
          borderRadius: 2, 
          background: 'linear-gradient(135deg, #1e40af 0%, #3b82f6 100%)',
          color: 'white',
          boxShadow: '0 4px 12px rgba(30, 64, 175, 0.3)',
        }}>
          <Grid container spacing={2} alignItems="center">
            <Grid item xs={12} sm={4}>
              <Typography variant="caption" sx={{ opacity: 0.8 }}>ARN Reference</Typography>
              <Typography variant="h6" fontWeight={700}>{existingData.arn}</Typography>
            </Grid>
            <Grid item xs={6} sm={2}>
              <Typography variant="caption" sx={{ opacity: 0.8 }}>Filing Date</Typography>
              <Typography fontWeight={600}>
                {existingData.filing_date ? formatDisplayDate(existingData.filing_date) : '-'}
              </Typography>
            </Grid>
            <Grid item xs={6} sm={3}>
              <Typography variant="caption" sx={{ opacity: 0.8 }}>GSTIN</Typography>
              <Typography fontWeight={600}>{existingData.gstin || '-'}</Typography>
            </Grid>
            <Grid item xs={12} sm={3}>
              <Typography variant="caption" sx={{ opacity: 0.8 }}>Legal Name</Typography>
              <Typography fontWeight={600} sx={{ fontSize: '0.85rem' }}>{existingData.legal_name || '-'}</Typography>
            </Grid>
          </Grid>
        </Paper>
      )}

      {/* Month-on-Month View */}
      {viewMode === 'monthly' && (
        <>
          {monthlyLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
              <CircularProgress />
            </Box>
          ) : (
            <Box>
              {/* Section 3.1 - Outward Supplies Month-on-Month */}
              <Paper sx={{ mb: 2, borderRadius: 2, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
                <Box sx={{ p: 1.5, background: 'linear-gradient(135deg, #1565c0 0%, #1565c0dd 100%)', color: 'white' }}>
                  <Typography fontWeight={700} fontSize="0.9rem">3.1 Outward Supplies - Month on Month</Typography>
                </Box>
                <TableContainer sx={{ maxHeight: 500 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 700, minWidth: 200, bgcolor: '#f8fafc', position: 'sticky', left: 0, zIndex: 3 }}>Particulars</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right" sx={{ fontWeight: 600, minWidth: 90, bgcolor: '#f8fafc' }}>{m.label}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, minWidth: 110, bgcolor: '#e0f2fe' }}>Total</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      <TableRow sx={{ bgcolor: '#eff6ff' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#eff6ff' }}>(a) Outward Taxable - Taxable Value</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'outward_taxable_value'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#dbeafe' }}>{formatCurrency(getMonthlyTotal('outward_taxable_value'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'outward_taxable_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#dbeafe' }}>{formatCurrency(getMonthlyTotal('outward_taxable_igst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'outward_taxable_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#dbeafe' }}>{formatCurrency(getMonthlyTotal('outward_taxable_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>SGST/UTGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'outward_taxable_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#dbeafe' }}>{formatCurrency(getMonthlyTotal('outward_taxable_sgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>CESS</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'outward_taxable_cess'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#dbeafe' }}>{formatCurrency(getMonthlyTotal('outward_taxable_cess'))}</TableCell>
                      </TableRow>
                      {/* (b) Outward taxable supplies (zero rated) */}
                      <TableRow sx={{ bgcolor: '#fef3c7' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#fef3c7' }}>(b) Zero Rated Supplies - Taxable Value</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'outward_zero_rated_value'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#fde68a' }}>{formatCurrency(getMonthlyTotal('outward_zero_rated_value'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'outward_zero_rated_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fde68a' }}>{formatCurrency(getMonthlyTotal('outward_zero_rated_igst'))}</TableCell>
                      </TableRow>
                      {/* (c) Other outward supplies (nil rated, exempted) */}
                      <TableRow sx={{ bgcolor: '#e0e7ff' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#e0e7ff' }}>(c) Nil/Exempted Supplies - Taxable Value</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'outward_nil_rated_value'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#c7d2fe' }}>{formatCurrency(getMonthlyTotal('outward_nil_rated_value'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'outward_nil_rated_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#c7d2fe' }}>{formatCurrency(getMonthlyTotal('outward_nil_rated_igst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'outward_nil_rated_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#c7d2fe' }}>{formatCurrency(getMonthlyTotal('outward_nil_rated_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>SGST/UTGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'outward_nil_rated_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#c7d2fe' }}>{formatCurrency(getMonthlyTotal('outward_nil_rated_sgst'))}</TableCell>
                      </TableRow>
                      {/* (d) Inward supplies liable to reverse charge */}
                      <TableRow sx={{ bgcolor: '#f0fdf4' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#f0fdf4' }}>(d) Inward RCM - Taxable Value</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'inward_reverse_charge_value'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#dcfce7' }}>{formatCurrency(getMonthlyTotal('inward_reverse_charge_value'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'inward_reverse_charge_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#dcfce7' }}>{formatCurrency(getMonthlyTotal('inward_reverse_charge_igst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'inward_reverse_charge_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#dcfce7' }}>{formatCurrency(getMonthlyTotal('inward_reverse_charge_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>SGST/UTGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'inward_reverse_charge_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#dcfce7' }}>{formatCurrency(getMonthlyTotal('inward_reverse_charge_sgst'))}</TableCell>
                      </TableRow>
                      {/* (e) Non-GST Outward Supplies */}
                      <TableRow sx={{ bgcolor: '#fce7f3' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#fce7f3' }}>(e) Non-GST Outward Supplies</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'non_gst_outward'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#fbcfe8' }}>{formatCurrency(getMonthlyTotal('non_gst_outward'))}</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </TableContainer>
              </Paper>

              {/* Section 3.1.1 - Supplies made through e-commerce operators */}
              <Paper sx={{ mb: 2, borderRadius: 2, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
                <Box sx={{ p: 1.5, background: 'linear-gradient(135deg, #0ea5e9 0%, #0ea5e9dd 100%)', color: 'white' }}>
                  <Typography fontWeight={700} fontSize="0.9rem">3.1.1 Supplies through e-commerce operators - Month on Month</Typography>
                </Box>
                <TableContainer sx={{ maxHeight: 300 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 700, minWidth: 250, bgcolor: '#f8fafc', position: 'sticky', left: 0, zIndex: 3 }}>Particulars</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right" sx={{ fontWeight: 600, minWidth: 90, bgcolor: '#f8fafc' }}>{m.label}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, minWidth: 110, bgcolor: '#e0f7fa' }}>Total</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      <TableRow sx={{ bgcolor: '#e0f7fa' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#e0f7fa' }}>(i) Taxable supplies - Value</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'eco_taxable_value_i'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#b2ebf2' }}>{formatCurrency(getMonthlyTotal('eco_taxable_value_i'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'eco_igst_i'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#b2ebf2' }}>{formatCurrency(getMonthlyTotal('eco_igst_i'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'eco_cgst_i'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#b2ebf2' }}>{formatCurrency(getMonthlyTotal('eco_cgst_i'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>SGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'eco_sgst_i'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#b2ebf2' }}>{formatCurrency(getMonthlyTotal('eco_sgst_i'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#fff3e0' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#fff3e0' }}>(ii) Supplies u/s 9(5) - Value</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'eco_taxable_value_ii'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#ffe0b2' }}>{formatCurrency(getMonthlyTotal('eco_taxable_value_ii'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'eco_igst_ii'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#ffe0b2' }}>{formatCurrency(getMonthlyTotal('eco_igst_ii'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'eco_cgst_ii'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#ffe0b2' }}>{formatCurrency(getMonthlyTotal('eco_cgst_ii'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>SGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'eco_sgst_ii'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#ffe0b2' }}>{formatCurrency(getMonthlyTotal('eco_sgst_ii'))}</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </TableContainer>
              </Paper>

              {/* Section 3.2 - Inter-State Supplies */}
              <Paper sx={{ mb: 2, borderRadius: 2, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
                <Box sx={{ p: 1.5, background: 'linear-gradient(135deg, #7c3aed 0%, #7c3aeddd 100%)', color: 'white' }}>
                  <Typography fontWeight={700} fontSize="0.9rem">3.2 Inter-State Supplies - Month on Month</Typography>
                </Box>
                <TableContainer sx={{ maxHeight: 300 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 700, minWidth: 280, bgcolor: '#f8fafc', position: 'sticky', left: 0, zIndex: 3 }}>Particulars</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right" sx={{ fontWeight: 600, minWidth: 90, bgcolor: '#f8fafc' }}>{m.label}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, minWidth: 110, bgcolor: '#ede9fe' }}>Total</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      <TableRow sx={{ bgcolor: '#ede9fe' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#ede9fe' }}>Supplies to Unregistered Persons - Taxable</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'interstate_unreg_taxable'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#ddd6fe' }}>{formatCurrency(getMonthlyTotal('interstate_unreg_taxable'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>IGST Amount</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'interstate_unreg_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#ddd6fe' }}>{formatCurrency(getMonthlyTotal('interstate_unreg_igst'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#fce7f3' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#fce7f3' }}>Supplies to Composition Dealers - Taxable</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'interstate_comp_taxable'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#fbcfe8' }}>{formatCurrency(getMonthlyTotal('interstate_comp_taxable'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>IGST Amount</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'interstate_comp_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fbcfe8' }}>{formatCurrency(getMonthlyTotal('interstate_comp_igst'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#fef3c7' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#fef3c7' }}>Supplies to UIN Holders - Taxable</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'interstate_uin_taxable'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#fde68a' }}>{formatCurrency(getMonthlyTotal('interstate_uin_taxable'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 4, position: 'sticky', left: 0, bgcolor: 'white' }}>IGST Amount</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'interstate_uin_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fde68a' }}>{formatCurrency(getMonthlyTotal('interstate_uin_igst'))}</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </TableContainer>
              </Paper>

              {/* Section 4 - ITC Month-on-Month */}
              <Paper sx={{ mb: 2, borderRadius: 2, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
                <Box sx={{ p: 1.5, background: 'linear-gradient(135deg, #059669 0%, #059669dd 100%)', color: 'white' }}>
                  <Typography fontWeight={700} fontSize="0.9rem">4. Eligible ITC - Month on Month</Typography>
                </Box>
                <TableContainer sx={{ maxHeight: 400 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 700, minWidth: 280, bgcolor: '#f8fafc', position: 'sticky', left: 0, zIndex: 3 }}>Particulars</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right" sx={{ fontWeight: 600, minWidth: 90, bgcolor: '#f8fafc' }}>{m.label}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, minWidth: 110, bgcolor: '#dcfce7' }}>Total</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {/* (A) ITC Available */}
                      <TableRow sx={{ bgcolor: '#ecfdf5' }}>
                        <TableCell colSpan={monthlyData.months.length + 2} sx={{ fontWeight: 700, color: '#047857', position: 'sticky', left: 0, bgcolor: '#ecfdf5' }}>
                          (A) ITC Available (whether in full or part)
                        </TableCell>
                      </TableRow>
                      {/* (1) Import of goods */}
                      <TableRow sx={{ bgcolor: '#f0fdf4' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#f0fdf4', pl: 2 }}>(1) Import of goods - IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_import_goods_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('itc_import_goods_igst'))}</TableCell>
                      </TableRow>
                      {/* (2) Import of services */}
                      <TableRow>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: 'white', pl: 2 }}>(2) Import of services - IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_import_services_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('itc_import_services_igst'))}</TableCell>
                      </TableRow>
                      {/* (3) Inward supplies liable to RCM */}
                      <TableRow sx={{ bgcolor: '#f0fdf4' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#f0fdf4', pl: 2 }}>(3) Inward supplies (RCM) - IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_reverse_charge_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('itc_reverse_charge_igst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'white', pl: 4 }}>(3) Inward supplies (RCM) - CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_reverse_charge_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('itc_reverse_charge_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#f0fdf4' }}>
                        <TableCell sx={{ position: 'sticky', left: 0, bgcolor: '#f0fdf4', pl: 4 }}>(3) Inward supplies (RCM) - SGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_reverse_charge_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('itc_reverse_charge_sgst'))}</TableCell>
                      </TableRow>
                      {/* (4) Inward supplies from ISD */}
                      <TableRow>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: 'white', pl: 2 }}>(4) Inward from ISD - IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_isd_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('itc_isd_igst'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#f0fdf4' }}>
                        <TableCell sx={{ position: 'sticky', left: 0, bgcolor: '#f0fdf4', pl: 4 }}>(4) Inward from ISD - CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_isd_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('itc_isd_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'white', pl: 4 }}>(4) Inward from ISD - SGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_isd_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('itc_isd_sgst'))}</TableCell>
                      </TableRow>
                      {/* (5) All other ITC */}
                      <TableRow sx={{ bgcolor: '#f0fdf4' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#f0fdf4', pl: 2 }}>(5) All other ITC - IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_other_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('itc_other_igst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'white', pl: 4 }}>(5) All other ITC - CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_other_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('itc_other_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#f0fdf4' }}>
                        <TableCell sx={{ position: 'sticky', left: 0, bgcolor: '#f0fdf4', pl: 4 }}>(5) All other ITC - SGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_other_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('itc_other_sgst'))}</TableCell>
                      </TableRow>
                      {/* Total ITC Available - Calculated from items 1-5 */}
                      <TableRow sx={{ bgcolor: '#d1fae5' }}>
                        <TableCell sx={{ fontWeight: 700, position: 'sticky', left: 0, bgcolor: '#d1fae5' }}>Total ITC Available (A) - IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right" sx={{ fontWeight: 600 }}>{formatCurrency(getMonthlyITCAvailable(m.period, 'igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#86efac' }}>{formatCurrency(getMonthlyITCAvailableTotal('igst'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#d1fae5' }}>
                        <TableCell sx={{ fontWeight: 700, position: 'sticky', left: 0, bgcolor: '#d1fae5' }}>Total ITC Available (A) - CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right" sx={{ fontWeight: 600 }}>{formatCurrency(getMonthlyITCAvailable(m.period, 'cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#86efac' }}>{formatCurrency(getMonthlyITCAvailableTotal('cgst'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#d1fae5' }}>
                        <TableCell sx={{ fontWeight: 700, position: 'sticky', left: 0, bgcolor: '#d1fae5' }}>Total ITC Available (A) - SGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right" sx={{ fontWeight: 600 }}>{formatCurrency(getMonthlyITCAvailable(m.period, 'sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#86efac' }}>{formatCurrency(getMonthlyITCAvailableTotal('sgst'))}</TableCell>
                      </TableRow>
                      {/* (B) ITC Reversed */}
                      <TableRow sx={{ bgcolor: '#fef2f2' }}>
                        <TableCell colSpan={monthlyData.months.length + 2} sx={{ fontWeight: 700, color: '#b91c1c', position: 'sticky', left: 0, bgcolor: '#fef2f2' }}>
                          (B) ITC Reversed
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'white', pl: 2 }}>(1) Rule 42 & 43 - IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_reversed_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('itc_reversed_igst'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#fef2f2' }}>
                        <TableCell sx={{ position: 'sticky', left: 0, bgcolor: '#fef2f2', pl: 2 }}>(1) Rule 42 & 43 - CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_reversed_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('itc_reversed_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'white', pl: 2 }}>(1) Rule 42 & 43 - SGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_reversed_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('itc_reversed_sgst'))}</TableCell>
                      </TableRow>
                      {/* (C) Net ITC Available - Calculated as (A) - (B) */}
                      <TableRow sx={{ bgcolor: '#dbeafe' }}>
                        <TableCell colSpan={monthlyData.months.length + 2} sx={{ fontWeight: 700, color: '#1e40af', position: 'sticky', left: 0, bgcolor: '#dbeafe' }}>
                          (C) Net ITC Available (A) - (B)
                        </TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#eff6ff' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#eff6ff' }}>Net ITC - IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyITCNet(m.period, 'igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#bfdbfe' }}>{formatCurrency(getMonthlyITCNetTotal('igst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: 'white' }}>Net ITC - CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyITCNet(m.period, 'cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#bfdbfe' }}>{formatCurrency(getMonthlyITCNetTotal('cgst'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#eff6ff' }}>
                        <TableCell sx={{ fontWeight: 600, position: 'sticky', left: 0, bgcolor: '#eff6ff' }}>Net ITC - SGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyITCNet(m.period, 'sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, bgcolor: '#bfdbfe' }}>{formatCurrency(getMonthlyITCNetTotal('sgst'))}</TableCell>
                      </TableRow>
                      {/* (D) Ineligible ITC */}
                      <TableRow sx={{ bgcolor: '#fef3c7' }}>
                        <TableCell colSpan={monthlyData.months.length + 2} sx={{ fontWeight: 700, color: '#92400e', position: 'sticky', left: 0, bgcolor: '#fef3c7' }}>
                          (D) Ineligible ITC
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'white', pl: 2 }}>(1) Section 17(5) - IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_ineligible_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fde68a' }}>{formatCurrency(getMonthlyTotal('itc_ineligible_igst'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#fffbeb' }}>
                        <TableCell sx={{ position: 'sticky', left: 0, bgcolor: '#fffbeb', pl: 2 }}>(1) Section 17(5) - CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_ineligible_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fde68a' }}>{formatCurrency(getMonthlyTotal('itc_ineligible_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'white', pl: 2 }}>(1) Section 17(5) - SGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'itc_ineligible_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fde68a' }}>{formatCurrency(getMonthlyTotal('itc_ineligible_sgst'))}</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </TableContainer>
              </Paper>

              {/* Section 5 - Interest & Late Fee Month-on-Month */}
              <Paper sx={{ mb: 2, borderRadius: 2, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
                <Box sx={{ p: 1.5, background: 'linear-gradient(135deg, #b91c1c 0%, #b91c1cdd 100%)', color: 'white' }}>
                  <Typography fontWeight={700} fontSize="0.9rem">5. Interest & Late Fee - Month on Month</Typography>
                </Box>
                <TableContainer sx={{ maxHeight: 300 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 700, minWidth: 200, bgcolor: '#f8fafc', position: 'sticky', left: 0, zIndex: 3 }}>Particulars</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right" sx={{ fontWeight: 600, minWidth: 90, bgcolor: '#f8fafc' }}>{m.label}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, minWidth: 110, bgcolor: '#fee2e2' }}>Total</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      <TableRow sx={{ bgcolor: '#fef2f2' }}>
                        <TableCell colSpan={monthlyData.months.length + 2} sx={{ fontWeight: 700, color: '#991b1b', position: 'sticky', left: 0, bgcolor: '#fef2f2' }}>
                          5.1 Interest on delayed payment of tax
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'interest_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('interest_igst'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#fef2f2' }}>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: '#fef2f2' }}>CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'interest_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('interest_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>SGST/UTGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'interest_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('interest_sgst'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#fef2f2' }}>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: '#fef2f2' }}>CESS</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'interest_cess'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('interest_cess'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#fce7f3' }}>
                        <TableCell colSpan={monthlyData.months.length + 2} sx={{ fontWeight: 700, color: '#9d174d', position: 'sticky', left: 0, bgcolor: '#fce7f3' }}>
                          5.2 Late Fee
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'late_fee_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fbcfe8' }}>{formatCurrency(getMonthlyTotal('late_fee_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow sx={{ bgcolor: '#fce7f3' }}>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: '#fce7f3' }}>SGST/UTGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'late_fee_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fbcfe8' }}>{formatCurrency(getMonthlyTotal('late_fee_sgst'))}</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </TableContainer>
              </Paper>

              {/* Section 6.1 - Payment of Tax Month-on-Month */}
              <Paper sx={{ mb: 2, borderRadius: 2, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
                <Box sx={{ p: 1.5, background: 'linear-gradient(135deg, #dc2626 0%, #dc2626dd 100%)', color: 'white' }}>
                  <Typography fontWeight={700} fontSize="0.9rem">6.1 Payment of Tax - Month on Month</Typography>
                </Box>
                <TableContainer sx={{ maxHeight: 600 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 700, minWidth: 200, bgcolor: '#f8fafc', position: 'sticky', left: 0, zIndex: 3 }}>Particulars</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right" sx={{ fontWeight: 600, minWidth: 90, bgcolor: '#f8fafc' }}>{m.label}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 700, minWidth: 110, bgcolor: '#fee2e2' }}>Total</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {/* Tax Payable */}
                      <TableRow sx={{ bgcolor: '#fef2f2' }}>
                        <TableCell colSpan={monthlyData.months.length + 2} sx={{ fontWeight: 700, color: '#991b1b', position: 'sticky', left: 0, bgcolor: '#fef2f2' }}>Tax Payable</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'tax_payable_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('tax_payable_igst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'tax_payable_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('tax_payable_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>SGST/UTGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'tax_payable_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('tax_payable_sgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>CESS</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'tax_payable_cess'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('tax_payable_cess'))}</TableCell>
                      </TableRow>
                      
                      {/* Paid through ITC */}
                      <TableRow sx={{ bgcolor: '#f0fdf4' }}>
                        <TableCell colSpan={monthlyData.months.length + 2} sx={{ fontWeight: 700, color: '#166534', position: 'sticky', left: 0, bgcolor: '#f0fdf4' }}>Paid through ITC</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'tax_paid_itc_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('tax_paid_itc_igst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'tax_paid_itc_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('tax_paid_itc_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>SGST/UTGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'tax_paid_itc_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('tax_paid_itc_sgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>CESS</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'tax_paid_itc_cess'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#bbf7d0' }}>{formatCurrency(getMonthlyTotal('tax_paid_itc_cess'))}</TableCell>
                      </TableRow>
                      
                      {/* Paid in Cash */}
                      <TableRow sx={{ bgcolor: '#fffbeb' }}>
                        <TableCell colSpan={monthlyData.months.length + 2} sx={{ fontWeight: 700, color: '#92400e', position: 'sticky', left: 0, bgcolor: '#fffbeb' }}>Paid in Cash</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'tax_paid_cash_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fef3c7' }}>{formatCurrency(getMonthlyTotal('tax_paid_cash_igst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'tax_paid_cash_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fef3c7' }}>{formatCurrency(getMonthlyTotal('tax_paid_cash_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>SGST/UTGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'tax_paid_cash_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fef3c7' }}>{formatCurrency(getMonthlyTotal('tax_paid_cash_sgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>CESS</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'tax_paid_cash_cess'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fef3c7' }}>{formatCurrency(getMonthlyTotal('tax_paid_cash_cess'))}</TableCell>
                      </TableRow>
                      
                      {/* Interest */}
                      <TableRow sx={{ bgcolor: '#fef2f2' }}>
                        <TableCell colSpan={monthlyData.months.length + 2} sx={{ fontWeight: 700, color: '#991b1b', position: 'sticky', left: 0, bgcolor: '#fef2f2' }}>Interest</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>IGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'interest_igst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('interest_igst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'interest_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('interest_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>SGST/UTGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'interest_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('interest_sgst'))}</TableCell>
                      </TableRow>
                      
                      {/* Late Fee */}
                      <TableRow sx={{ bgcolor: '#fef2f2' }}>
                        <TableCell colSpan={monthlyData.months.length + 2} sx={{ fontWeight: 700, color: '#991b1b', position: 'sticky', left: 0, bgcolor: '#fef2f2' }}>Late Fee</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>CGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'late_fee_cgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('late_fee_cgst'))}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ pl: 2, position: 'sticky', left: 0, bgcolor: 'white' }}>SGST/UTGST</TableCell>
                        {monthlyData.months.map(m => (
                          <TableCell key={m.period} align="right">{formatCurrency(getMonthlyValue(m.period, 'late_fee_sgst'))}</TableCell>
                        ))}
                        <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#fecaca' }}>{formatCurrency(getMonthlyTotal('late_fee_sgst'))}</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </TableContainer>
              </Paper>

              {/* Summary Card */}
              <Paper sx={{ p: 2, borderRadius: 2, background: 'linear-gradient(135deg, #1e40af 0%, #3b82f6 100%)', color: 'white' }}>
                <Typography variant="h6" fontWeight={700} sx={{ mb: 2 }}>Annual Summary</Typography>
                <Grid container spacing={3}>
                  <Grid item xs={6} sm={3}>
                    <Typography variant="caption" sx={{ opacity: 0.8 }}>Total Tax Payable</Typography>
                    <Typography variant="h6" fontWeight={700}>
                      ₹ {formatCurrency(getMonthlyTotal('tax_payable_igst') + getMonthlyTotal('tax_payable_cgst') + getMonthlyTotal('tax_payable_sgst') + getMonthlyTotal('tax_payable_cess'))}
                    </Typography>
                  </Grid>
                  <Grid item xs={6} sm={3}>
                    <Typography variant="caption" sx={{ opacity: 0.8 }}>Paid through ITC</Typography>
                    <Typography variant="h6" fontWeight={700}>
                      ₹ {formatCurrency(getMonthlyTotal('tax_paid_itc_igst') + getMonthlyTotal('tax_paid_itc_cgst') + getMonthlyTotal('tax_paid_itc_sgst') + getMonthlyTotal('tax_paid_itc_cess'))}
                    </Typography>
                  </Grid>
                  <Grid item xs={6} sm={3}>
                    <Typography variant="caption" sx={{ opacity: 0.8 }}>Paid in Cash</Typography>
                    <Typography variant="h6" fontWeight={700}>
                      ₹ {formatCurrency(getMonthlyTotal('tax_paid_cash_igst') + getMonthlyTotal('tax_paid_cash_cgst') + getMonthlyTotal('tax_paid_cash_sgst') + getMonthlyTotal('tax_paid_cash_cess'))}
                    </Typography>
                  </Grid>
                  <Grid item xs={6} sm={3}>
                    <Typography variant="caption" sx={{ opacity: 0.8 }}>Total ITC Claimed</Typography>
                    <Typography variant="h6" fontWeight={700}>
                      ₹ {formatCurrency(getMonthlyTotal('itc_net_igst') + getMonthlyTotal('itc_net_cgst') + getMonthlyTotal('itc_net_sgst') + getMonthlyTotal('itc_net_cess'))}
                    </Typography>
                  </Grid>
                </Grid>
              </Paper>
            </Box>
          )}
        </>
      )}

      {/* Single Month View */}
      {viewMode === 'single' && (
        <>
          {loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
              <CircularProgress />
            </Box>
          ) : !selectedReturnPeriod ? (
            <Alert severity="info">Please select a return period to enter GSTR-3B data.</Alert>
          ) : (
            <form onSubmit={handleSubmit(onSubmit)}>
              {isFrozen && (
                <Alert severity="warning" sx={{ mb: 2, borderRadius: 2 }}>
                  This GSTR-3B return is frozen. Click "Edit (Unfreeze)" to make changes.
                </Alert>
              )}

              {/* Table 3.1 - Outward Supplies */}
              <Paper sx={{ mb: 2, borderRadius: 2, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
                <SectionHeader 
                  title="3.1 Details of Outward Supplies and Inward Supplies liable to Reverse Charge" 
                  isCollapsed={collapsed.section3_1}
                  onToggle={() => toggleSection('section3_1')}
                  color="#1565c0"
                />
                <Collapse in={!collapsed.section3_1}>
                  <TableContainer>
                    <Table size="small">
                      <TableHead>
                        <TableRow sx={{ bgcolor: '#f8fafc' }}>
                          <StyledTableCell sx={{ minWidth: 280 }}>Nature of Supplies</StyledTableCell>
                          <StyledTableCell align="center">Taxable Value</StyledTableCell>
                          <StyledTableCell align="center">IGST</StyledTableCell>
                          <StyledTableCell align="center">CGST</StyledTableCell>
                          <StyledTableCell align="center">SGST/UTGST</StyledTableCell>
                          <StyledTableCell align="center">CESS</StyledTableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        <TableRow hover>
                          <TableCell sx={{ fontSize: '0.8rem' }}>(a) Outward taxable supplies (other than zero rated, nil rated and exempted)</TableCell>
                          <TableCell sx={{ minWidth: 100 }}><NumberField name="outward_taxable_value" control={control} disabled={isFrozen} /></TableCell>
                          <TableCell sx={{ minWidth: 90 }}><NumberField name="outward_taxable_igst" control={control} disabled={isFrozen} /></TableCell>
                          <TableCell sx={{ minWidth: 90 }}><NumberField name="outward_taxable_cgst" control={control} disabled={isFrozen} /></TableCell>
                          <TableCell sx={{ minWidth: 90 }}><NumberField name="outward_taxable_sgst" control={control} disabled={isFrozen} /></TableCell>
                          <TableCell sx={{ minWidth: 80 }}><NumberField name="outward_taxable_cess" control={control} disabled={isFrozen} /></TableCell>
                        </TableRow>
                        <TableRow hover>
                          <TableCell sx={{ fontSize: '0.8rem' }}>(b) Outward taxable supplies (zero rated)</TableCell>
                          <TableCell><NumberField name="outward_zero_rated_value" control={control} disabled={isFrozen} /></TableCell>
                          <TableCell><NumberField name="outward_zero_rated_igst" control={control} disabled={isFrozen} /></TableCell>
                          <TableCell sx={{ bgcolor: '#f1f5f9' }}></TableCell>
                          <TableCell sx={{ bgcolor: '#f1f5f9' }}></TableCell>
                          <TableCell sx={{ bgcolor: '#f1f5f9' }}></TableCell>
                        </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem' }}>(c) Other outward supplies (Nil rated, exempted)</TableCell>
                      <TableCell><NumberField name="outward_nil_rated_value" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="outward_nil_rated_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="outward_nil_rated_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="outward_nil_rated_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="outward_nil_rated_cess" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow hover sx={{ bgcolor: '#fffbeb' }}>
                      <TableCell sx={{ fontSize: '0.8rem' }}>(d) Inward supplies (liable to reverse charge)</TableCell>
                      <TableCell><NumberField name="inward_reverse_charge_value" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="inward_reverse_charge_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="inward_reverse_charge_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="inward_reverse_charge_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="inward_reverse_charge_cess" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem' }}>(e) Non-GST outward supplies</TableCell>
                      <TableCell><NumberField name="non_gst_outward" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell sx={{ bgcolor: '#f1f5f9' }}></TableCell>
                      <TableCell sx={{ bgcolor: '#f1f5f9' }}></TableCell>
                      <TableCell sx={{ bgcolor: '#f1f5f9' }}></TableCell>
                      <TableCell sx={{ bgcolor: '#f1f5f9' }}></TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            </Collapse>
          </Paper>

          {/* Table 3.1.1 - Section 9(5) Supplies */}
          <Paper sx={{ mb: 2, borderRadius: 2, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
            <SectionHeader 
              title="3.1.1 Details of Supplies notified under section 9(5) of the CGST Act, 2017" 
              isCollapsed={collapsed.section3_1_1}
              onToggle={() => toggleSection('section3_1_1')}
              color="#7c3aed"
            />
            <Collapse in={!collapsed.section3_1_1}>
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={{ bgcolor: '#f8fafc' }}>
                      <StyledTableCell sx={{ minWidth: 280 }}>Nature of Supplies</StyledTableCell>
                      <StyledTableCell align="center">Taxable Value</StyledTableCell>
                      <StyledTableCell align="center">IGST</StyledTableCell>
                      <StyledTableCell align="center">CGST</StyledTableCell>
                      <StyledTableCell align="center">SGST/UTGST</StyledTableCell>
                      <StyledTableCell align="center">CESS</StyledTableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem' }}>(i) Taxable supplies on which electronic commerce operator pays tax u/s 9(5)</TableCell>
                      <TableCell sx={{ minWidth: 100 }}><NumberField name="eco_taxable_value_i" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell sx={{ minWidth: 90 }}><NumberField name="eco_igst_i" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell sx={{ minWidth: 90 }}><NumberField name="eco_cgst_i" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell sx={{ minWidth: 90 }}><NumberField name="eco_sgst_i" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell sx={{ minWidth: 80 }}><NumberField name="eco_cess_i" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem' }}>(ii) Taxable supplies made by registered person through ECO</TableCell>
                      <TableCell><NumberField name="eco_taxable_value_ii" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="eco_igst_ii" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="eco_cgst_ii" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="eco_sgst_ii" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="eco_cess_ii" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            </Collapse>
          </Paper>

          {/* Table 3.2 - Inter-State Supplies */}
          <Paper sx={{ mb: 2, borderRadius: 2, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
            <SectionHeader 
              title="3.2 Inter-State Supplies to Unregistered Persons, Composition Dealers and UIN holders" 
              isCollapsed={collapsed.section3_2}
              onToggle={() => toggleSection('section3_2')}
              color="#0891b2"
            />
            <Collapse in={!collapsed.section3_2}>
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={{ bgcolor: '#f8fafc' }}>
                      <StyledTableCell sx={{ minWidth: 280 }}>Nature of Supplies</StyledTableCell>
                      <StyledTableCell align="center">Taxable Value</StyledTableCell>
                      <StyledTableCell align="center">IGST</StyledTableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem' }}>Supplies to Unregistered Persons</TableCell>
                      <TableCell sx={{ minWidth: 140 }}><NumberField name="interstate_unreg_taxable" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell sx={{ minWidth: 140 }}><NumberField name="interstate_unreg_igst" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem' }}>Supplies to Composition Dealers</TableCell>
                      <TableCell><NumberField name="interstate_comp_taxable" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="interstate_comp_igst" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem' }}>Supplies to UIN Holders</TableCell>
                      <TableCell><NumberField name="interstate_uin_taxable" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="interstate_uin_igst" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            </Collapse>
          </Paper>

          {/* Table 4 - Eligible ITC (Full) */}
          <Paper sx={{ mb: 2, borderRadius: 2, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
            <SectionHeader 
              title="4. Eligible ITC" 
              isCollapsed={collapsed.section4}
              onToggle={() => toggleSection('section4')}
              color="#059669"
            />
            <Collapse in={!collapsed.section4}>
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={{ bgcolor: '#f8fafc' }}>
                      <StyledTableCell sx={{ minWidth: 320 }}>Details</StyledTableCell>
                      <StyledTableCell align="center">IGST</StyledTableCell>
                      <StyledTableCell align="center">CGST</StyledTableCell>
                      <StyledTableCell align="center">SGST/UTGST</StyledTableCell>
                      <StyledTableCell align="center">CESS</StyledTableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {/* (A) ITC Available header */}
                    <TableRow sx={{ bgcolor: '#dcfce7' }}>
                      <TableCell colSpan={5} sx={{ fontWeight: 700, fontSize: '0.85rem', color: '#166534', py: 1 }}>
                        (A) ITC Available (whether in full or part)
                      </TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem', pl: 4 }}>(1) Import of goods</TableCell>
                      <TableCell sx={{ minWidth: 90 }}><NumberField name="itc_import_goods_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell sx={{ minWidth: 90 }}><NumberField name="itc_import_goods_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell sx={{ minWidth: 90 }}><NumberField name="itc_import_goods_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell sx={{ minWidth: 80 }}><NumberField name="itc_import_goods_cess" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem', pl: 4 }}>(2) Import of services</TableCell>
                      <TableCell><NumberField name="itc_import_services_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_import_services_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_import_services_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_import_services_cess" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem', pl: 4 }}>(3) Inward supplies liable to reverse charge (other than 1 & 2 above)</TableCell>
                      <TableCell><NumberField name="itc_reverse_charge_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_reverse_charge_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_reverse_charge_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_reverse_charge_cess" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem', pl: 4 }}>(4) Inward supplies from ISD</TableCell>
                      <TableCell><NumberField name="itc_isd_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_isd_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_isd_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_isd_cess" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem', pl: 4 }}>(5) All other ITC</TableCell>
                      <TableCell><NumberField name="itc_other_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_other_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_other_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_other_cess" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow sx={{ bgcolor: '#bbf7d0' }}>
                      <TableCell sx={{ fontWeight: 700, fontSize: '0.85rem', color: '#166534' }}>(A) ITC Available (Total of 1 to 5)</TableCell>
                      <TableCell sx={{ fontWeight: 600, textAlign: 'right', pr: 1 }}>
                        {formatCurrency(itcTotals.igst)}
                      </TableCell>
                      <TableCell sx={{ fontWeight: 600, textAlign: 'right', pr: 1 }}>
                        {formatCurrency(itcTotals.cgst)}
                      </TableCell>
                      <TableCell sx={{ fontWeight: 600, textAlign: 'right', pr: 1 }}>
                        {formatCurrency(itcTotals.sgst)}
                      </TableCell>
                      <TableCell sx={{ fontWeight: 600, textAlign: 'right', pr: 1 }}>
                        {formatCurrency(itcTotals.cess)}
                      </TableCell>
                    </TableRow>

                    {/* (B) ITC Reversed header */}
                    <TableRow sx={{ bgcolor: '#fee2e2' }}>
                      <TableCell colSpan={5} sx={{ fontWeight: 700, fontSize: '0.85rem', color: '#991b1b', py: 1 }}>
                        (B) ITC Reversed
                      </TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem', pl: 4 }}>(1) As per rules 42 & 43 of CGST Rules</TableCell>
                      <TableCell><NumberField name="itc_reversed_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_reversed_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_reversed_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_reversed_cess" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem', pl: 4 }}>(2) Others</TableCell>
                      <TableCell><NumberField name="itc_reversed_other_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_reversed_other_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_reversed_other_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_reversed_other_cess" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>

                    {/* (C) Net ITC - Auto calculated: (A) - (B) */}
                    <TableRow sx={{ bgcolor: '#dbeafe' }}>
                      <TableCell sx={{ fontWeight: 700, fontSize: '0.85rem', color: '#1e40af' }}>(C) Net ITC Available (A) - (B)</TableCell>
                      <TableCell sx={{ fontWeight: 600, textAlign: 'right', pr: 1 }}>
                        {formatCurrency(netItcTotals.igst)}
                      </TableCell>
                      <TableCell sx={{ fontWeight: 600, textAlign: 'right', pr: 1 }}>
                        {formatCurrency(netItcTotals.cgst)}
                      </TableCell>
                      <TableCell sx={{ fontWeight: 600, textAlign: 'right', pr: 1 }}>
                        {formatCurrency(netItcTotals.sgst)}
                      </TableCell>
                      <TableCell sx={{ fontWeight: 600, textAlign: 'right', pr: 1 }}>
                        {formatCurrency(netItcTotals.cess)}
                      </TableCell>
                    </TableRow>

                    {/* (D) Ineligible ITC */}
                    <TableRow sx={{ bgcolor: '#fef3c7' }}>
                      <TableCell colSpan={5} sx={{ fontWeight: 700, fontSize: '0.85rem', color: '#92400e', py: 1 }}>
                        (D) Ineligible ITC
                      </TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem', pl: 4 }}>(1) As per section 17(5)</TableCell>
                      <TableCell><NumberField name="itc_ineligible_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_ineligible_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_ineligible_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_ineligible_cess" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem', pl: 4 }}>(2) Others</TableCell>
                      <TableCell><NumberField name="itc_ineligible_other_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_ineligible_other_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_ineligible_other_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="itc_ineligible_other_cess" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            </Collapse>
          </Paper>

          {/* Table 5 - Exempt, Nil, Non-GST */}
          <Paper sx={{ mb: 2, borderRadius: 2, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
            <SectionHeader 
              title="5. Values of Exempt, Nil-Rated and Non-GST Inward Supplies" 
              isCollapsed={collapsed.section5}
              onToggle={() => toggleSection('section5')}
              color="#7c3aed"
            />
            <Collapse in={!collapsed.section5}>
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={{ bgcolor: '#f8fafc' }}>
                      <StyledTableCell sx={{ minWidth: 280 }}>Nature of Supplies</StyledTableCell>
                      <StyledTableCell align="center">Inter-State Supplies</StyledTableCell>
                      <StyledTableCell align="center">Intra-State Supplies</StyledTableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem' }}>From a supplier under composition scheme, Exempt and Nil rated supply</TableCell>
                      <TableCell sx={{ minWidth: 140 }}><NumberField name="exempt_inter" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell sx={{ minWidth: 140 }}><NumberField name="exempt_intra" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.8rem' }}>Non-GST Inward Supplies</TableCell>
                      <TableCell><NumberField name="non_gst_inter" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell><NumberField name="non_gst_intra" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            </Collapse>
          </Paper>

          {/* Table 6.1 - Payment of Tax - Official GSTR-3B PDF Format */}
          <Paper sx={{ mb: 2, borderRadius: 2, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
            <SectionHeader 
              title="6.1 Payment of Tax" 
              isCollapsed={collapsed.section6_1}
              onToggle={() => toggleSection('section6_1')}
              color="#dc2626"
            />
            <Collapse in={!collapsed.section6_1}>
              <TableContainer sx={{ overflowX: 'auto' }}>
                <Table size="small" sx={{ minWidth: 1200, '& td, & th': { border: '1px solid #e2e8f0' } }}>
                  <TableHead>
                    <TableRow sx={{ bgcolor: '#fef3c7' }}>
                      <StyledTableCell rowSpan={2} sx={{ minWidth: 100, bgcolor: '#fef3c7' }}>Description</StyledTableCell>
                      <StyledTableCell rowSpan={2} align="center" sx={{ minWidth: 90, bgcolor: '#fef3c7' }}>Tax Payable</StyledTableCell>
                      <StyledTableCell colSpan={4} align="center" sx={{ bgcolor: '#d1fae5', color: '#166534' }}>
                        Tax paid through ITC
                      </StyledTableCell>
                      <StyledTableCell rowSpan={2} align="center" sx={{ minWidth: 90, bgcolor: '#fef3c7', color: '#92400e' }}>
                        Tax paid in Cash
                      </StyledTableCell>
                      <StyledTableCell rowSpan={2} align="center" sx={{ minWidth: 80, bgcolor: '#fee2e2', color: '#991b1b' }}>
                        Interest
                      </StyledTableCell>
                      <StyledTableCell rowSpan={2} align="center" sx={{ minWidth: 80, bgcolor: '#fee2e2', color: '#991b1b' }}>
                        Late Fee
                      </StyledTableCell>
                    </TableRow>
                    <TableRow sx={{ bgcolor: '#ecfdf5' }}>
                      <StyledTableCell align="center" sx={{ minWidth: 80, bgcolor: '#ecfdf5', fontSize: '0.75rem' }}>IGST</StyledTableCell>
                      <StyledTableCell align="center" sx={{ minWidth: 80, bgcolor: '#ecfdf5', fontSize: '0.75rem' }}>CGST</StyledTableCell>
                      <StyledTableCell align="center" sx={{ minWidth: 80, bgcolor: '#ecfdf5', fontSize: '0.75rem' }}>SGST</StyledTableCell>
                      <StyledTableCell align="center" sx={{ minWidth: 80, bgcolor: '#ecfdf5', fontSize: '0.75rem' }}>Cess</StyledTableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {/* Section Header (A) */}
                    <TableRow sx={{ bgcolor: '#f1f5f9' }}>
                      <TableCell colSpan={9} sx={{ fontWeight: 700, fontSize: '0.85rem', color: '#475569' }}>
                        (A) Other than reverse charge
                      </TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.85rem', fontWeight: 500 }}>Integrated tax</TableCell>
                      <TableCell align="center"><NumberField name="tax_payable_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#fffbeb' }}><NumberField name="tax_paid_cash_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#fef2f2' }}><NumberField name="interest_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f3f4f6' }}>-</TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.85rem', fontWeight: 500 }}>Central tax</TableCell>
                      <TableCell align="center"><NumberField name="tax_payable_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}><NumberField name="tax_paid_itc_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#fffbeb' }}><NumberField name="tax_paid_cash_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#fef2f2' }}><NumberField name="interest_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#fef2f2' }}><NumberField name="late_fee_cgst" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.85rem', fontWeight: 500 }}>State/UT tax</TableCell>
                      <TableCell align="center"><NumberField name="tax_payable_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}><NumberField name="tax_paid_itc_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#fffbeb' }}><NumberField name="tax_paid_cash_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#fef2f2' }}><NumberField name="interest_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#fef2f2' }}><NumberField name="late_fee_sgst" control={control} disabled={isFrozen} /></TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.85rem', fontWeight: 500 }}>Cess</TableCell>
                      <TableCell align="center"><NumberField name="tax_payable_cess" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}><NumberField name="tax_paid_itc_cess" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#fffbeb' }}><NumberField name="tax_paid_cash_cess" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#fef2f2' }}><NumberField name="interest_cess" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f3f4f6' }}>-</TableCell>
                    </TableRow>

                    {/* Section Header (B) */}
                    <TableRow sx={{ bgcolor: '#f1f5f9' }}>
                      <TableCell colSpan={9} sx={{ fontWeight: 700, fontSize: '0.85rem', color: '#475569' }}>
                        (B) Reverse charge and supplies made u/s 9(5)
                      </TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.85rem', fontWeight: 500 }}>Integrated tax</TableCell>
                      <TableCell align="center"><NumberField name="tax_payable_rcm_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#fffbeb' }}><NumberField name="tax_paid_cash_rcm_igst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f3f4f6' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f3f4f6' }}>-</TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.85rem', fontWeight: 500 }}>Central tax</TableCell>
                      <TableCell align="center"><NumberField name="tax_payable_rcm_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#fffbeb' }}><NumberField name="tax_paid_cash_rcm_cgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f3f4f6' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f3f4f6' }}>-</TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.85rem', fontWeight: 500 }}>State/UT tax</TableCell>
                      <TableCell align="center"><NumberField name="tax_payable_rcm_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#fffbeb' }}><NumberField name="tax_paid_cash_rcm_sgst" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f3f4f6' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f3f4f6' }}>-</TableCell>
                    </TableRow>
                    <TableRow hover>
                      <TableCell sx={{ fontSize: '0.85rem', fontWeight: 500 }}>Cess</TableCell>
                      <TableCell align="center"><NumberField name="tax_payable_rcm_cess" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f0fdf4' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#fffbeb' }}><NumberField name="tax_paid_cash_rcm_cess" control={control} disabled={isFrozen} /></TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f3f4f6' }}>-</TableCell>
                      <TableCell align="center" sx={{ bgcolor: '#f3f4f6' }}>-</TableCell>
                    </TableRow>
                    
                    {/* Summary Row */}
                    <TableRow sx={{ bgcolor: '#dbeafe' }}>
                      <TableCell sx={{ fontSize: '0.85rem', fontWeight: 700 }}>Total</TableCell>
                      <TableCell align="center">
                        <Typography fontSize="0.8rem" fontWeight={700}>
                          ₹{formatCurrency(taxPayableTotal)}
                        </Typography>
                      </TableCell>
                      <TableCell align="center">-</TableCell>
                      <TableCell align="center">
                        <Typography fontSize="0.8rem" fontWeight={700} color="success.dark">
                          ₹{formatCurrency(getNum('tax_paid_itc_cgst'))}
                        </Typography>
                      </TableCell>
                      <TableCell align="center">
                        <Typography fontSize="0.8rem" fontWeight={700} color="success.dark">
                          ₹{formatCurrency(getNum('tax_paid_itc_sgst'))}
                        </Typography>
                      </TableCell>
                      <TableCell align="center">
                        <Typography fontSize="0.8rem" fontWeight={700} color="success.dark">
                          ₹{formatCurrency(getNum('tax_paid_itc_cess'))}
                        </Typography>
                      </TableCell>
                      <TableCell align="center">
                        <Typography fontSize="0.8rem" fontWeight={700} color="warning.dark">
                          ₹{formatCurrency(getNum('tax_paid_cash_igst') + getNum('tax_paid_cash_cgst') + getNum('tax_paid_cash_sgst') + getNum('tax_paid_cash_cess'))}
                        </Typography>
                      </TableCell>
                      <TableCell align="center">
                        <Typography fontSize="0.8rem" fontWeight={700} color="error.dark">
                          ₹{formatCurrency(getNum('interest_igst') + getNum('interest_cgst') + getNum('interest_sgst') + getNum('interest_cess'))}
                        </Typography>
                      </TableCell>
                      <TableCell align="center">
                        <Typography fontSize="0.8rem" fontWeight={700} color="error.dark">
                          ₹{formatCurrency(getNum('late_fee_cgst') + getNum('late_fee_sgst'))}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
              
              {/* Summary Cards */}
              <Box sx={{ p: 2, borderTop: '1px solid #e2e8f0', bgcolor: '#f8fafc' }}>
                <Grid container spacing={2}>
                  <Grid item xs={6} sm={3}>
                    <Paper sx={{ p: 1.5, bgcolor: '#dbeafe', borderRadius: 2 }}>
                      <Typography variant="caption" color="text.secondary">Total Tax Payable</Typography>
                      <Typography variant="h6" fontWeight={700} color="primary.dark">
                        ₹{formatCurrency(taxPayableTotal)}
                      </Typography>
                    </Paper>
                  </Grid>
                  <Grid item xs={6} sm={3}>
                    <Paper sx={{ p: 1.5, bgcolor: '#d1fae5', borderRadius: 2 }}>
                      <Typography variant="caption" color="text.secondary">Paid through ITC</Typography>
                      <Typography variant="h6" fontWeight={700} color="success.dark">
                        ₹{formatCurrency(getNum('tax_paid_itc_igst') + getNum('tax_paid_itc_cgst') + getNum('tax_paid_itc_sgst') + getNum('tax_paid_itc_cess'))}
                      </Typography>
                    </Paper>
                  </Grid>
                  <Grid item xs={6} sm={3}>
                    <Paper sx={{ p: 1.5, bgcolor: '#fef3c7', borderRadius: 2 }}>
                      <Typography variant="caption" color="text.secondary">Paid in Cash</Typography>
                      <Typography variant="h6" fontWeight={700} color="warning.dark">
                        ₹{formatCurrency(getNum('tax_paid_cash_igst') + getNum('tax_paid_cash_cgst') + getNum('tax_paid_cash_sgst') + getNum('tax_paid_cash_cess'))}
                      </Typography>
                    </Paper>
                  </Grid>
                  <Grid item xs={6} sm={3}>
                    <Paper sx={{ p: 1.5, bgcolor: '#fee2e2', borderRadius: 2 }}>
                      <Typography variant="caption" color="text.secondary">Interest + Late Fee</Typography>
                      <Typography variant="h6" fontWeight={700} color="error.dark">
                        ₹{formatCurrency(getNum('interest_igst') + getNum('interest_cgst') + getNum('interest_sgst') + getNum('interest_cess') + getNum('late_fee_cgst') + getNum('late_fee_sgst'))}
                      </Typography>
                    </Paper>
                  </Grid>
                </Grid>
              </Box>
            </Collapse>
          </Paper>

          {/* Action Buttons */}
          <Paper sx={{ p: 2, borderRadius: 2, border: '1px solid #e2e8f0', boxShadow: '0 2px 8px rgba(0,0,0,0.08)' }}>
            <Box sx={{ display: 'flex', gap: 2, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              {existingData && (
                <>
                  <Button
                    variant="outlined"
                    color="error"
                    startIcon={<DeleteIcon />}
                    onClick={handleDelete}
                    disabled={isFrozen}
                    sx={{ fontWeight: 700 }}
                  >
                    Delete
                  </Button>
                  <Button
                    variant="outlined"
                    color={isFrozen ? 'primary' : 'warning'}
                    startIcon={isFrozen ? <LockOpenIcon /> : <LockIcon />}
                    onClick={handleToggleFreeze}
                    sx={{ fontWeight: 700 }}
                  >
                    {isFrozen ? 'Unfreeze' : 'Freeze'}
                  </Button>
                </>
              )}
              <Button
                type="submit"
                variant="contained"
                startIcon={saving ? <CircularProgress size={20} color="inherit" /> : <SaveIcon />}
                disabled={saving || isFrozen}
                sx={{ 
                  fontWeight: 700, 
                  minWidth: 160,
                  background: 'linear-gradient(135deg, #3b82f6 0%, #6366f1 100%)',
                  boxShadow: '0 4px 12px rgba(59, 130, 246, 0.4)',
                  '&:hover': {
                    background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)',
                  }
                }}
              >
                {existingData ? 'Update' : 'Save'} GSTR-3B
              </Button>
            </Box>
          </Paper>
        </form>
          )}
        </>
      )}

      {/* History Dialog */}
      <Dialog open={historyDialogOpen} onClose={() => setHistoryDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700, borderBottom: '1px solid #e2e8f0' }}>Saved GSTR-3B Returns</DialogTitle>
        <DialogContent sx={{ pt: 2 }}>
          {savedReturns.length === 0 ? (
            <Typography color="text.secondary" sx={{ py: 2 }}>No saved returns found for this financial year.</Typography>
          ) : (
            <List sx={{ pt: 0 }}>
              {savedReturns.map((record) => (
                <Paper key={record.id} variant="outlined" sx={{ mb: 1, borderRadius: 2 }}>
                  <ListItem
                    secondaryAction={
                      <Button
                        size="small"
                        variant="contained"
                        startIcon={<EditIcon />}
                        onClick={() => {
                          selectReturnPeriod(record.return_period);
                          setHistoryDialogOpen(false);
                        }}
                        sx={{ fontWeight: 700 }}
                      >
                        View
                      </Button>
                    }
                  >
                    <ListItemText
                      primary={
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <Typography fontWeight={700}>{record.return_period}</Typography>
                          {record.is_frozen && <Chip label="Frozen" size="small" sx={{ height: 20 }} />}
                          {record.arn && <Chip label="Filed" size="small" color="success" sx={{ height: 20 }} />}
                        </Box>
                      }
                      secondary={`Updated: ${formatDisplayDate(record.updated_at)}${record.arn ? ` • ARN: ${record.arn}` : ''}`}
                    />
                  </ListItem>
                </Paper>
              ))}
            </List>
          )}
        </DialogContent>
        <DialogActions sx={{ borderTop: '1px solid #e2e8f0', p: 2 }}>
          <Button onClick={() => setHistoryDialogOpen(false)} sx={{ fontWeight: 700 }}>Close</Button>
        </DialogActions>
      </Dialog>

      <PortalImportDialog
        open={portalImportOpen}
        onClose={() => setPortalImportOpen(false)}
        returnType="GSTR3B"
        onSuccess={() => {
          fetchExistingData();
          fetchSavedReturns();
          if (viewMode === 'monthly') fetchMonthlyData();
        }}
      />

      <UploadsDrawer
        open={uploadsDrawerOpen}
        onClose={() => setUploadsDrawerOpen(false)}
        clientId={selectedClient?.id}
        financialYearId={selectedFinancialYear?.id}
        uploadType="gstr3b"
        returnPeriod={selectedReturnPeriod}
      />
    </Box>
  );
};

export default GSTR3BEntry;
