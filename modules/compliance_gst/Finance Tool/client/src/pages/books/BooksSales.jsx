import { useMemo, useState, useEffect, useRef } from 'react';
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
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  Collapse,
  Checkbox,
  FormControlLabel,
} from '@mui/material';
import {
  CloudUpload as UploadIcon,
  Download as DownloadIcon,
  Delete as DeleteIcon,
  Edit as EditIcon,
  Add as AddIcon,
  Receipt as ReceiptIcon,
  TrendingUp as SalesIcon,
  WarningAmber as WarningIcon,
  AutoFixHigh as SmartImportIcon,
  History as HistoryIcon,
  ExpandMore as ExpandMoreIcon,
  ExpandLess as ExpandLessIcon,
} from '@mui/icons-material';
import { useForm, Controller } from 'react-hook-form';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import { booksAPI, booksImportAPI } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';
import FinancialYearSelector from '../../components/common/FinancialYearSelector';
import ClientSelector from '../../components/common/ClientSelector';
import ColumnVisibilityMenu from '../../components/common/ColumnVisibilityMenu';
import { getReturnPeriodRangeParams } from '../../utils/returnPeriodRange';
import { formatDisplayDate } from '../../utils/formatDate';
import { buildColumnVisibilityStyles, getVisibleColumns } from '../../utils/columnVisibility';
import { downloadCsv } from '../../utils/csv';
import BooksImportWizard from '../../components/modals/BooksImportWizard';
import UploadsDrawer from '../../components/common/UploadsDrawer';
import { useScorecardCollapse } from '../../hooks/useScorecardCollapse';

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

const BooksSales = () => {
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
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [smartImportOpen, setSmartImportOpen] = useState(false);
  const [uploadsDrawerOpen, setUploadsDrawerOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  // Import preview state
  const [previewData, setPreviewData] = useState([]);
  const [selectedPreviewRows, setSelectedPreviewRows] = useState(new Set());
  const [showPreview, setShowPreview] = useState(false);
  const [summary, setSummary] = useState({
    totalInvoices: 0,
    totalTaxableValue: 0,
    totalIgst: 0,
    totalCgst: 0,
    totalSgst: 0,
    totalCess: 0,
  });
  const [scorecardCollapsed, toggleScorecardCollapse] = useScorecardCollapse('books_sales');
  
  // Pagination state
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(100);

  const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/i;
  const B2CL_THRESHOLD = 250000;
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
    '01': 'JAMMU & KASHMIR', '02': 'HIMACHAL PRADESH', '03': 'PUNJAB', '04': 'CHANDIGARH', '05': 'UTTARAKHAND',
    '06': 'HARYANA', '07': 'DELHI', '08': 'RAJASTHAN', '09': 'UTTAR PRADESH', '10': 'BIHAR',
    '11': 'SIKKIM', '12': 'ARUNACHAL PRADESH', '13': 'NAGALAND', '14': 'MANIPUR', '15': 'MIZORAM',
    '16': 'TRIPURA', '17': 'MEGHALAYA', '18': 'ASSAM', '19': 'WEST BENGAL', '20': 'JHARKHAND',
    '21': 'ODISHA', '22': 'CHHATTISGARH', '23': 'MADHYA PRADESH', '24': 'GUJARAT', '26': 'DADRA & NAGAR HAVELI',
    '27': 'MAHARASHTRA', '28': 'ANDHRA PRADESH', '29': 'KARNATAKA', '30': 'GOA', '31': 'LAKSHADWEEP',
    '32': 'KERALA', '33': 'TAMIL NADU', '34': 'PUDUCHERRY', '35': 'ANDAMAN & NICOBAR', '36': 'TELANGANA',
    '37': 'ANDHRA PRADESH',
  };
  const STATE_NAME_TO_CODE = Object.entries(STATE_NAMES).reduce((acc, [code, name]) => {
    acc[name] = STATE_CODE_MAP[code] || code;
    return acc;
  }, {});

  const normalizeStateCode = (value) => {
    if (!value) return '';
    const raw = String(value).trim().toUpperCase();
    if (!raw) return '';
    if (raw.length >= 2 && /^\d{2}/.test(raw)) {
      const code = raw.slice(0, 2);
      return STATE_CODE_MAP[code] || code;
    }
    if (/^[A-Z]{2}$/.test(raw)) return raw;
    if (STATE_NAME_TO_CODE[raw]) return STATE_NAME_TO_CODE[raw];
    const nameKey = Object.keys(STATE_NAME_TO_CODE).find((name) => raw.includes(name));
    if (nameKey) return STATE_NAME_TO_CODE[nameKey];
    const digitMatch = raw.match(/\b\d{2}\b/);
    if (digitMatch) {
      const code = digitMatch[0];
      return STATE_CODE_MAP[code] || code;
    }
    const alphaMatch = raw.match(/\b[A-Z]{2}\b/);
    if (alphaMatch) return alphaMatch[0];
    return '';
  };

  const getSupplierStateCode = () => {
    const gstin = selectedGstin?.gstin || selectedClient?.gstin || '';
    return normalizeStateCode(gstin);
  };

  const isYes = (value) => String(value || '').trim().toLowerCase() === 'yes';

  const getSalesValidationRemarks = (row) => {
    const remarks = [];
    const invoiceType = String(row.invoice_type || '').trim().toLowerCase();
    const noteType = String(row.note_type || '').trim().toLowerCase();
    const buyerGstin = String(row.customer_gstin || '').trim();
    const hasBuyerGstin = buyerGstin.length > 0;
    const buyerGstinValid = hasBuyerGstin ? GSTIN_REGEX.test(buyerGstin) : false;
    const posState = normalizeStateCode(row.place_of_supply);
    const supplierState = getSupplierStateCode();
    const interState = supplierState && posState ? supplierState !== posState : null;
    const invoiceValue = Number(row.invoice_value || row.taxable_value || 0);
    const taxTotal = (Number(row.igst) || 0) + (Number(row.cgst) || 0) + (Number(row.sgst) || 0) + (Number(row.cess) || 0);
    const hasTax = taxTotal > 0.01;

    if (hasBuyerGstin && !buyerGstinValid) {
      remarks.push('Invalid buyer GSTIN format.');
    }
    if (!row.place_of_supply) {
      remarks.push('Place of supply missing.');
    }

    const isType = (needle) => invoiceType.includes(needle);
    const isNilExemptNonGst = isType('nil rated') || isType('exempted') || isType('non-gst');
    const isNote = noteType.includes('credit') || noteType.includes('debit');

    if (!invoiceType) {
      remarks.push('Invoice type missing.');
    }

    if (isType('regular b2b')) {
      if (!hasBuyerGstin || !buyerGstinValid) remarks.push('B2B requires valid buyer GSTIN.');
      if (!posState) remarks.push('B2B requires valid POS.');
      if (!hasTax && !isNilExemptNonGst) remarks.push('B2B usually taxable; tax is 0.');
      if (interState === true && (Number(row.igst) || 0) <= 0) remarks.push('Inter-state B2B should have IGST.');
      if (interState === false && (Number(row.igst) || 0) > 0) remarks.push('Intra-state B2B should not have IGST.');
    }

    if (isType('regular b2cl')) {
      if (hasBuyerGstin) remarks.push('B2CL should not have buyer GSTIN.');
      if (interState === false) remarks.push('B2CL must be inter-state.');
      if (interState === null) remarks.push('POS required to verify inter-state.');
      if (invoiceValue <= B2CL_THRESHOLD) remarks.push(`Invoice value <= INR ${B2CL_THRESHOLD.toLocaleString('en-IN')} (use B2CS).`);
      if (!hasTax) remarks.push('B2CL should be taxable; tax is 0.');
    }

    if (isType('regular b2cs')) {
      if (hasBuyerGstin) remarks.push('B2CS should not have buyer GSTIN.');
      if (!hasTax) remarks.push('B2CS should be taxable; tax is 0.');
      if (interState === true && invoiceValue > B2CL_THRESHOLD) {
        remarks.push('Inter-state invoice above threshold should be B2CL.');
      }
    }

    if (isType('exports - wp')) {
      if ((Number(row.igst) || 0) <= 0) remarks.push('Exports - WP should have IGST > 0.');
      if (hasBuyerGstin) remarks.push('Exports should not have buyer GSTIN.');
    }

    if (isType('exports - wop')) {
      if ((Number(row.igst) || 0) > 0) remarks.push('Exports - WOP should have IGST = 0.');
      if (hasBuyerGstin) remarks.push('Exports should not have buyer GSTIN.');
    }

    if (isType('deemed exports')) {
      if (!hasBuyerGstin) remarks.push('Deemed exports usually require recipient GSTIN.');
    }

    if (isType('supplies attracting reverse charge')) {
      if (!isYes(row.reverse_charge)) remarks.push('RCM invoice type requires Reverse Charge = Yes.');
      if (!hasBuyerGstin) remarks.push('RCM outward should have buyer GSTIN.');
      if (hasTax) remarks.push('RCM outward usually has 0 output tax.');
    }

    if (isNilExemptNonGst) {
      if (hasTax) remarks.push('Nil/Exempt/Non-GST should not have tax amounts.');
      if ((Number(row.rate) || 0) > 0) remarks.push('Nil/Exempt/Non-GST should not have GST rate.');
    }

    if (isNote) {
      const withPayment = isType('supplies with payment of tax');
      const withoutPayment = isType('supplies without payment of tax');
      if (!withPayment && !withoutPayment) {
        remarks.push('Credit/Debit note should use Supplies with/without payment type.');
      }
      if (withPayment && !hasBuyerGstin) {
        remarks.push('CDNR requires buyer GSTIN (Supplies with payment).');
      }
      if (withoutPayment && hasBuyerGstin) {
        remarks.push('CDNUR should not have buyer GSTIN (Supplies without payment).');
      }
    }

    return remarks;
  };

  const validationRemarksById = useMemo(() => {
    const map = new Map();
    data.forEach((row) => {
      map.set(row.id, getSalesValidationRemarks(row));
    });
    return map;
  }, [data, selectedClient, selectedGstin]);

  const { control, handleSubmit, reset, setValue } = useForm({
    defaultValues: {
      invoiceNumber: '',
      invoiceDate: '',
      bookDate: '',
      partyGstin: '',
      partyName: '',
      placeOfSupply: '',
      invoiceType: 'Regular B2B',
      noteType: 'Invoice',
      reverseCharge: 'No',
      applicableTaxRatePct: '',
      ecommerceGstin: '',
      otherAmount: 0,
      salesLedgerName: '',
      vchType: '',
      voucherReference: '',
      taxableValue: 0,
      taxRate: 18,
      igst: 0,
      cgst: 0,
      sgst: 0,
      cess: 0,
      invoiceValue: 0,
    },
  });

  const invoiceTypeOptions = [
    'Regular B2B',
    'Regular B2CL',
    'Regular B2CS',
    'Supplies with payment of tax',
    'Supplies without payment of tax',
    'Deemed Exports',
    'Supplies attracting reverse charge',
    'Exports - WP',
    'Exports - WOP',
    'Nil rated',
    'Exempted',
    'Non-GST supplies',
  ];

  const noteTypeOptions = ['Invoice', 'Debit note', 'Credit note'];

  const salesTemplateHeaders = [
    'Invoice Number',
    'Invoice Date',
    'Book Date',
    'Customer Name',
    'Customer GSTIN',
    'Place of Supply',
    'Invoice Type',
    'Note Type',
    'Reverse Charge - Yes/No',
    'Applicable % of Tax Rate (only for leasing business)',
    'E-Commerce GSTIN',
    'Sales Ledger Name',
    'Voucher Reference',
    'Voucher Type',
    'Other Amount',
    'Invoice Value',
    'Taxable Value',
    'IGST',
    'CGST',
    'SGST',
    'Cess',
    'Rate',
    'HSN Code',
    'Description',
  ];

  const salesTemplateSample = {
    'Invoice Number': 'INV-001',
    'Invoice Date': '2025-04-01',
    'Book Date': '2025-04-02',
    'Customer Name': 'ABC Traders',
    'Customer GSTIN': '29ABCDE1234F1Z5',
    'Place of Supply': 'KA',
    'Invoice Type': 'Regular B2B',
    'Note Type': 'Invoice',
    'Reverse Charge - Yes/No': 'No',
    'Applicable % of Tax Rate (only for leasing business)': 100,
    'E-Commerce GSTIN': '',
    'Sales Ledger Name': 'Sales',
    'Voucher Reference': 'VCH-1001',
    'Voucher Type': 'Sales',
    'Other Amount': 0,
    'Invoice Value': 118000,
    'Taxable Value': 100000,
    'IGST': 0,
    'CGST': 9000,
    'SGST': 9000,
    'Cess': 0,
    'Rate': 18,
    'HSN Code': '9983',
    'Description': 'Consulting Services',
  };

  useEffect(() => {
    if (selectedClient?.id && selectedFinancialYear?.id && (selectedReturnPeriod || hasRange)) {
      fetchData();
    }
  }, [selectedClient, selectedGstin?.id, selectedFinancialYear, selectedReturnPeriod, selectedReturnPeriodRange?.from, selectedReturnPeriodRange?.to]);

  // Reset pagination when data changes
  useEffect(() => {
    setPage(0);
  }, [data.length]);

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
      const response = await booksAPI.getSalesByClient(selectedClient.id, params);
      const records = response.data?.data?.records || response.data?.records || [];
      setData(records);
      calculateSummary(records);
    } catch (error) {
      console.error('Error fetching sales data:', error);
      toast.error('Failed to fetch sales data');
    } finally {
      setLoading(false);
    }
  };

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

  const handleOpenImportDialog = () => {
    setImportDialogOpen(true);
  };

  const handleCloseImportDialog = () => {
    setImportDialogOpen(false);
    setSelectedFile(null);
    setPreviewData([]);
    setSelectedPreviewRows(new Set());
    setShowPreview(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleFileSelect = async (event) => {
    const file = event.target.files?.[0];
    if (file) {
      setSelectedFile(file);
      // Parse file for preview
      try {
        const reader = new FileReader();
        reader.onload = (e) => {
          const data = new Uint8Array(e.target.result);
          const workbook = XLSX.read(data, { type: 'array' });
          const sheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[sheetName];
          const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1 });
          
          if (jsonData.length > 1) {
            const headers = jsonData[0];
            const rows = jsonData.slice(1).map((row, idx) => {
              const obj = { _rowIndex: idx };
              headers.forEach((h, i) => {
                obj[h] = row[i];
              });
              return obj;
            }).filter(row => Object.values(row).some(v => v !== undefined && v !== null && v !== ''));
            
            setPreviewData(rows);
            // Select all rows by default
            setSelectedPreviewRows(new Set(rows.map(r => r._rowIndex)));
            setShowPreview(true);
          }
        };
        reader.readAsArrayBuffer(file);
      } catch (error) {
        console.error('Error parsing file:', error);
        setPreviewData([]);
        setShowPreview(false);
      }
    }
  };

  const handleSelectAllPreview = (checked) => {
    if (checked) {
      setSelectedPreviewRows(new Set(previewData.map(r => r._rowIndex)));
    } else {
      setSelectedPreviewRows(new Set());
    }
  };

  const handleSelectPreviewRow = (rowIndex, checked) => {
    const newSet = new Set(selectedPreviewRows);
    if (checked) {
      newSet.add(rowIndex);
    } else {
      newSet.delete(rowIndex);
    }
    setSelectedPreviewRows(newSet);
  };

  const downloadTemplate = () => {
    // Create worksheet with sample data
    const worksheet = XLSX.utils.json_to_sheet([salesTemplateSample]);
    
    // Define dropdown options
    const placeOfSupplyOptions = [
      '01-AN', '02-AP', '03-AR', '04-AS', '05-BR', '06-CH', '07-CT', '08-DN', '09-DD',
      '10-GA', '11-GJ', '12-HP', '13-HR', '14-JK', '15-JH', '16-KA', '17-KL', '18-LA',
      '19-LD', '20-MH', '21-MN', '22-ML', '23-MZ', '24-NL', '25-OD', '26-PY', '27-PB',
      '28-RJ', '29-SK', '30-TN', '31-TS', '32-TR', '33-UK', '34-UP', '35-WB', '37-AA', '38-TG', '96-OC', '97-OT'
    ];
    const noteTypeOptions = ['Invoice', 'Credit Note', 'Debit Note'];
    const invoiceTypeOptions = ['Regular B2B', 'Regular B2CL', 'Regular B2CS', 'SEZWP', 'SEZWOP', 'Export with IGST', 'Export without IGST', 'Deemed Export', 'Nil Rated', 'Exempt'];
    const reverseChargeOptions = ['Yes', 'No'];
    
    // Get column letters for each field
    const headers = Object.keys(salesTemplateSample);
    const getColLetter = (headerName) => {
      const idx = headers.indexOf(headerName);
      if (idx === -1) return null;
      return XLSX.utils.encode_col(idx);
    };
    
    const placeOfSupplyCol = getColLetter('Place of Supply');
    const noteTypeCol = getColLetter('Note Type');
    const invoiceTypeCol = getColLetter('Invoice Type');
    const reverseChargeCol = getColLetter('Reverse Charge - Yes/No');
    
    // Add data validations for 1000 rows
    if (!worksheet['!dataValidations']) {
      worksheet['!dataValidations'] = [];
    }
    
    if (placeOfSupplyCol) {
      worksheet['!dataValidations'].push({
        sqref: `${placeOfSupplyCol}2:${placeOfSupplyCol}1000`,
        type: 'list',
        formula1: `"${placeOfSupplyOptions.join(',')}"`,
        showDropDown: false,
        showErrorMessage: true,
        error: 'Please select a valid Place of Supply from the dropdown',
        errorTitle: 'Invalid Selection'
      });
    }
    
    if (noteTypeCol) {
      worksheet['!dataValidations'].push({
        sqref: `${noteTypeCol}2:${noteTypeCol}1000`,
        type: 'list',
        formula1: `"${noteTypeOptions.join(',')}"`,
        showDropDown: false,
        showErrorMessage: true,
        error: 'Please select Invoice, Credit Note, or Debit Note',
        errorTitle: 'Invalid Selection'
      });
    }
    
    if (invoiceTypeCol) {
      worksheet['!dataValidations'].push({
        sqref: `${invoiceTypeCol}2:${invoiceTypeCol}1000`,
        type: 'list',
        formula1: `"${invoiceTypeOptions.join(',')}"`,
        showDropDown: false,
        showErrorMessage: true,
        error: 'Please select a valid Invoice Type from the dropdown',
        errorTitle: 'Invalid Selection'
      });
    }
    
    if (reverseChargeCol) {
      worksheet['!dataValidations'].push({
        sqref: `${reverseChargeCol}2:${reverseChargeCol}1000`,
        type: 'list',
        formula1: `"${reverseChargeOptions.join(',')}"`,
        showDropDown: false,
        showErrorMessage: true,
        error: 'Please select Yes or No',
        errorTitle: 'Invalid Selection'
      });
    }
    
    // Set column widths for better readability
    worksheet['!cols'] = headers.map((h) => ({ wch: Math.max(h.length + 2, 15) }));
    
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Sales');
    XLSX.writeFile(workbook, 'Sales Details.xlsx');
  };

  const uploadFile = async (file) => {
    if (!file) {
      toast.error('Please choose a file to upload');
      return;
    }

    if (!selectedClient?.id || !selectedFinancialYear?.id || !selectedReturnPeriod) {
      toast.error('Please select client, financial year, and return period first');
      return;
    }

    try {
      setUploading(true);
      const response = await booksAPI.importSales(
        selectedClient.id,
        selectedFinancialYear.id,
        selectedReturnPeriod,
        file,
        selectedGstin?.id
      );
      toast.success(response.data?.message || 'Records imported successfully');
      fetchData();
      handleCloseImportDialog();
    } catch (error) {
      console.error('Error uploading file:', error);
      toast.error(error.response?.data?.message || 'Failed to import file');
    } finally {
      setUploading(false);
    }
  };

  const handleUploadSelectedFile = async () => {
    // If preview is showing, filter the file to only include selected rows
    if (showPreview && previewData.length > 0 && selectedPreviewRows.size > 0) {
      const selectedRows = previewData.filter(row => selectedPreviewRows.has(row._rowIndex));
      
      // Remove _rowIndex and create a new Excel file with only selected rows
      const cleanRows = selectedRows.map(({ _rowIndex, ...rest }) => rest);
      
      // Create a new workbook with selected data
      const ws = XLSX.utils.json_to_sheet(cleanRows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Selected');
      
      // Convert to blob
      const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const newFile = new File([blob], selectedFile.name, { type: selectedFile.type });
      
      await uploadFile(newFile);
    } else {
      await uploadFile(selectedFile);
    }
  };

  const handleOpenDialog = (record = null) => {
    setSelectedRecord(record);
    if (record) {
      setValue('invoiceNumber', record.invoice_number);
      setValue('invoiceDate', record.invoice_date?.split('T')[0] || '');
      setValue('bookDate', record.book_date?.split('T')[0] || '');
      setValue('partyGstin', record.customer_gstin || record.party_gstin || '');
      setValue('partyName', record.customer_name || record.party_name || '');
      setValue('placeOfSupply', record.place_of_supply || '');
      setValue('invoiceType', record.invoice_type || 'Regular B2B');
      setValue('noteType', record.note_type || 'Invoice');
      setValue('reverseCharge', record.reverse_charge || 'No');
      setValue('applicableTaxRatePct', record.applicable_tax_rate_pct ?? '');
      setValue('ecommerceGstin', record.ecommerce_gstin || '');
      setValue('otherAmount', record.other_amount || 0);
      setValue('salesLedgerName', record.sales_ledger_name || '');
      setValue('vchType', record.vch_type || '');
      setValue('voucherReference', record.voucher_reference || '');
      setValue('taxableValue', record.taxable_value || 0);
      setValue('taxRate', record.tax_rate || 18);
      setValue('igst', record.igst || 0);
      setValue('cgst', record.cgst || 0);
      setValue('sgst', record.sgst || 0);
      setValue('cess', record.cess || 0);
      setValue('invoiceValue', record.invoice_value || 0);
    } else {
      reset();
    }
    setDialogOpen(true);
  };

  const handleCloseDialog = () => {
    setDialogOpen(false);
    setSelectedRecord(null);
    reset();
  };

  const onSubmit = async (formData) => {
    try {
      setSubmitting(true);
      const data = {
        client_id: selectedClient.id,
        financial_year_id: selectedFinancialYear.id,
        return_period: selectedReturnPeriod,
        gstin_id: selectedGstin?.id || null,
        invoice_number: formData.invoiceNumber,
        invoice_date: formData.invoiceDate || null,
        book_date: formData.bookDate || null,
        customer_name: formData.partyName,
        customer_gstin: formData.partyGstin,
        place_of_supply: formData.placeOfSupply,
        invoice_type: formData.invoiceType,
        note_type: formData.noteType,
        reverse_charge: formData.reverseCharge,
        applicable_tax_rate_pct: formData.applicableTaxRatePct === '' ? null : formData.applicableTaxRatePct,
        ecommerce_gstin: formData.ecommerceGstin,
        other_amount: formData.otherAmount,
        sales_ledger_name: formData.salesLedgerName,
        vch_type: formData.vchType,
        voucher_reference: formData.voucherReference,
        taxable_value: formData.taxableValue,
        rate: formData.taxRate,
        igst: formData.igst,
        cgst: formData.cgst,
        sgst: formData.sgst,
        cess: formData.cess,
        invoice_value: formData.invoiceValue,
      };

      if (selectedRecord) {
        await booksAPI.updateSales(selectedRecord.id, data);
        toast.success('Sales record updated');
      } else {
        await booksAPI.createSales(data);
        toast.success('Sales record created');
      }
      handleCloseDialog();
      fetchData();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to save record');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to delete this record?')) return;
    try {
      await booksAPI.deleteSales(id);
      toast.success('Record deleted');
      setData((prev) => prev.filter((row) => row.id !== id));
    } catch (error) {
      const msg = error.response?.data?.message || 'Failed to delete record';
      toast.error(msg);
    }
  };

  const handleDeleteAll = async () => {
    if (!window.confirm('Are you sure you want to delete all sales data for this period?')) return;
    try {
      if (hasRange) {
        await booksAPI.deleteSalesByRange(
          selectedClient.id,
          selectedFinancialYear.id,
          rangeParams.start_date,
          rangeParams.end_date
        );
      } else {
        await booksAPI.deleteSalesByPeriod(selectedClient.id, selectedFinancialYear.id, selectedReturnPeriod);
      }
      toast.success('All records deleted');
      setData([]);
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

  const salesColumns = useMemo(() => ([
    { id: 'invoice_number', label: 'Invoice No', exportValue: (row) => row.invoice_number || '' },
    { id: 'invoice_date', label: 'Invoice Date', exportValue: (row) => formatDate(row.invoice_date) },
    { id: 'book_date', label: 'Book Date', exportValue: (row) => formatDate(row.book_date || row.invoice_date) },
    { id: 'party_gstin', label: 'Party GSTIN', exportValue: (row) => row.customer_gstin || row.party_gstin || '' },
    { id: 'party_name', label: 'Party Name', exportValue: (row) => row.customer_name || row.party_name || '' },
    { id: 'invoice_type', label: 'Invoice Type', exportValue: (row) => row.invoice_type || '' },
    { id: 'note_type', label: 'Note Type', exportValue: (row) => row.note_type || '' },
    { id: 'reverse_charge', label: 'Reverse Charge', exportValue: (row) => row.reverse_charge || '' },
    { id: 'ecommerce_gstin', label: 'E-Comm GSTIN', exportValue: (row) => row.ecommerce_gstin || '' },
    { id: 'applicable_tax_rate_pct', label: 'Applicable %', exportValue: (row) => row.applicable_tax_rate_pct != null ? row.applicable_tax_rate_pct : '' },
    { id: 'other_amount', label: 'Other Amount', exportValue: (row) => row.other_amount || 0 },
    { id: 'sales_ledger_name', label: 'Sales Ledger', exportValue: (row) => row.sales_ledger_name || '' },
    { id: 'voucher_reference', label: 'Voucher Ref', exportValue: (row) => row.voucher_reference || '' },
    { id: 'vch_type', label: 'Voucher Type', exportValue: (row) => row.vch_type || '' },
    { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
    { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
    { id: 'cgst', label: 'CGST', exportValue: (row) => row.cgst || 0 },
    { id: 'sgst', label: 'SGST', exportValue: (row) => row.sgst || 0 },
    { id: 'validation_remarks', label: 'Validation Remarks', exportValue: (row) => (validationRemarksById.get(row.id) || []).join(' | ') },
    { id: 'actions', label: 'Actions', hideable: false, export: false },
  ]), [formatDate, validationRemarksById]);

  const [visibleColumns, setVisibleColumns] = useState(() => salesColumns.map((c) => c.id));

  const tableSx = useMemo(
    () => buildColumnVisibilityStyles(salesColumns, visibleColumns),
    [salesColumns, visibleColumns]
  );

  const renderValidationRemarks = (remarks = []) => {
    if (!remarks.length) {
      return <Chip label="OK" size="small" color="success" />;
    }
    const extra = remarks.length > 1 ? ` (+${remarks.length - 1})` : '';
    return (
      <Tooltip
        arrow
        placement="top"
        title={
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            {remarks.map((remark, idx) => (
              <Typography key={idx} variant="caption">{remark}</Typography>
            ))}
          </Box>
        }
      >
        <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
          <WarningIcon fontSize="small" color="warning" />
          <Typography variant="caption" color="warning.main" sx={{ whiteSpace: 'normal' }}>
            Review{extra}
          </Typography>
        </Box>
      </Tooltip>
    );
  };

  const handleExportCsv = () => {
    if (!data.length) {
      toast.error('No data to export');
      return;
    }
    const exportColumns = getVisibleColumns(
      salesColumns.filter((col) => col.export !== false),
      visibleColumns
    );
    const fyName = selectedFinancialYear?.year_name || 'FY';
    const period = selectedReturnPeriod || (selectedReturnPeriodRange ? 'range' : 'period');
    downloadCsv(`books_sales_${fyName}_${period}.csv`, data, exportColumns);
  };

  if (!selectedClient) {
    return (
      <Box sx={{ p: 2 }} className="fade-in">
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <SalesIcon sx={{ color: '#10b981', fontSize: 28 }} />
            <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">Books - Sales</Typography>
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
          <SalesIcon sx={{ color: '#10b981', fontSize: 28 }} />
          <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">
            Books - Sales
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
          <ClientSelector />
          <Tooltip title="Add Entry" arrow>
            <span>
              <IconButton
                color="primary"
                onClick={() => handleOpenDialog()}
                disabled={!selectedReturnPeriod}
                sx={{ border: '1px solid', borderColor: 'divider' }}
              >
                <AddIcon />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title="Smart Import" arrow>
            <IconButton
              onClick={() => setSmartImportOpen(true)}
              sx={{
                background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
                color: 'white',
                '&:hover': {
                  background: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)',
                },
              }}
            >
              <SmartImportIcon />
            </IconButton>
          </Tooltip>
          <Tooltip title="Export CSV" arrow>
            <span>
              <IconButton
                onClick={handleExportCsv}
                disabled={data.length === 0}
                sx={{ border: '1px solid', borderColor: 'divider' }}
              >
                <DownloadIcon />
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
          <ColumnVisibilityMenu
            columns={salesColumns}
            visibleColumns={visibleColumns}
            onChange={setVisibleColumns}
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
                    <Typography color="text.secondary" variant="body2">Total Tax</Typography>
                    <Typography variant="h6" fontWeight="bold" color="primary">
                      {formatCurrency(summary.totalIgst + summary.totalCgst + summary.totalSgst + summary.totalCess)}
                    </Typography>
                  </CardContent>
                </Card>
              </Grid>
            </Grid>
          </Collapse>
        </Box>
      )}

      {/* Data Table */}
      <Paper sx={{ width: '100%', overflow: 'hidden' }}>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
            <CircularProgress />
          </Box>
        ) : !selectedReturnPeriod && !hasRange ? (
          <Box sx={{ p: 4, textAlign: 'center' }}>
            <Typography color="text.secondary">Select a return period or range to view sales data</Typography>
          </Box>
        ) : data.length === 0 ? (
          <Box sx={{ p: 4, textAlign: 'center' }}>
            <SalesIcon sx={{ fontSize: 64, color: 'text.secondary', mb: 2 }} />
            <Typography variant="h6" color="text.secondary">No sales data found</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Import Excel or add entries manually
            </Typography>
          </Box>
        ) : (
          <>
            <TableContainer sx={{ maxHeight: 'calc(100vh - 420px)' }}>
              <Table
                size="small"
                stickyHeader
                sx={{
                  ...tableSx,
                  ...compactTableSx,
                }}
              >
                <TableHead>
                  <TableRow>
                    <TableCell>Invoice No</TableCell>
                    <TableCell>Invoice Date</TableCell>
                    <TableCell>Book Date</TableCell>
                    <TableCell>Party GSTIN</TableCell>
                    <TableCell>Party Name</TableCell>
                    <TableCell>Invoice Type</TableCell>
                    <TableCell>Note Type</TableCell>
                    <TableCell>Reverse Charge</TableCell>
                    <TableCell>E-Comm GSTIN</TableCell>
                    <TableCell align="right">Applicable %</TableCell>
                    <TableCell align="right">Other Amount</TableCell>
                    <TableCell>Sales Ledger</TableCell>
                    <TableCell>Voucher Ref</TableCell>
                    <TableCell>Voucher Type</TableCell>
                    <TableCell align="right">Taxable Value</TableCell>
                    <TableCell align="right">IGST</TableCell>
                    <TableCell align="right">CGST</TableCell>
                    <TableCell align="right">SGST</TableCell>
                    <TableCell>Validation Remarks</TableCell>
                    <TableCell align="center">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data
                    .slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage)
                    .map((row) => (
                    <TableRow key={row.id} hover>
                      <TableCell>{row.invoice_number}</TableCell>
                      <TableCell>{formatDate(row.invoice_date)}</TableCell>
                      <TableCell>{formatDate(row.book_date || row.invoice_date)}</TableCell>
                    <TableCell>{row.customer_gstin || row.party_gstin || '-'}</TableCell>
                    <TableCell>{row.customer_name || row.party_name || '-'}</TableCell>
                    <TableCell>
                      <Chip label={row.invoice_type} size="small" />
                    </TableCell>
                    <TableCell>{row.note_type || '-'}</TableCell>
                    <TableCell>{row.reverse_charge || '-'}</TableCell>
                    <TableCell>{row.ecommerce_gstin || '-'}</TableCell>
                    <TableCell align="right">{row.applicable_tax_rate_pct != null ? `${row.applicable_tax_rate_pct}%` : '-'}</TableCell>
                    <TableCell align="right">{formatCurrency(row.other_amount)}</TableCell>
                    <TableCell>{row.sales_ledger_name || '-'}</TableCell>
                    <TableCell>{row.voucher_reference || '-'}</TableCell>
                    <TableCell>{row.vch_type || '-'}</TableCell>
                    <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                    <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                    <TableCell align="right">{formatCurrency(row.cgst)}</TableCell>
                      <TableCell align="right">{formatCurrency(row.sgst)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'normal', minWidth: 180, maxWidth: 280 }}>
                        {renderValidationRemarks(validationRemarksById.get(row.id) || [])}
                      </TableCell>
                      <TableCell align="center">
                        <Tooltip title="Edit">
                          <IconButton size="small" onClick={() => handleOpenDialog(row)}>
                            <EditIcon />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Delete">
                          <IconButton
                            size="small"
                            color="error"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDelete(row.id);
                            }}
                          >
                            <DeleteIcon />
                          </IconButton>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            <TablePagination
              component="div"
              count={data.length}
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
      </Paper>

      {/* Import Dialog */}
      <Dialog open={importDialogOpen} onClose={handleCloseImportDialog} maxWidth="xl" fullWidth>
        <DialogTitle>Import Sales Excel</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <Typography variant="subtitle2">Select Financial Year & Month</Typography>
              <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
                <FinancialYearSelector
                  clientId={selectedClient?.id}
                  selectedFinancialYear={selectedFinancialYear}
                  onFinancialYearChange={selectFinancialYear}
                  selectedReturnPeriod={selectedReturnPeriod}
                  onReturnPeriodChange={selectReturnPeriod}
                  showFilingFrequency={true}
                />
              </Box>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <Typography variant="body2" color="text.secondary">
                Use the template format below. Download the Excel template if needed.
              </Typography>
              <Button variant="outlined" size="small" startIcon={<DownloadIcon />} onClick={downloadTemplate}>
                Download Template
              </Button>
            </Box>

            {!showPreview && (
              <TableContainer component={Paper} variant="outlined">
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      {salesTemplateHeaders.map((header) => (
                        <TableCell key={header}>{header}</TableCell>
                      ))}
                    </TableRow>
                  </TableHead>
                </Table>
              </TableContainer>
            )}

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
              <Button
                variant="outlined"
                onClick={() => fileInputRef.current?.click()}
                disabled={!selectedFinancialYear || !selectedReturnPeriod}
              >
                Choose File
              </Button>
              <Typography variant="body2" color="text.secondary">
                {selectedFile?.name || 'No file selected'}
              </Typography>
              {(!selectedFinancialYear || !selectedReturnPeriod) && (
                <Alert severity="warning" sx={{ py: 0.5 }}>
                  Select financial year and return period before uploading.
                </Alert>
              )}
            </Box>

            {/* Preview Section with Select All */}
            {showPreview && previewData.length > 0 && (
              <Box sx={{ mt: 2 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                  <Typography variant="subtitle2">
                    Preview: {previewData.length} records found, {selectedPreviewRows.size} selected
                  </Typography>
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={selectedPreviewRows.size === previewData.length && previewData.length > 0}
                        indeterminate={selectedPreviewRows.size > 0 && selectedPreviewRows.size < previewData.length}
                        onChange={(e) => handleSelectAllPreview(e.target.checked)}
                      />
                    }
                    label="Select All"
                  />
                </Box>
                <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 400 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell padding="checkbox" sx={{ bgcolor: 'grey.100' }}>
                          <Checkbox
                            size="small"
                            checked={selectedPreviewRows.size === previewData.length && previewData.length > 0}
                            indeterminate={selectedPreviewRows.size > 0 && selectedPreviewRows.size < previewData.length}
                            onChange={(e) => handleSelectAllPreview(e.target.checked)}
                          />
                        </TableCell>
                        {Object.keys(previewData[0] || {}).filter(k => k !== '_rowIndex').slice(0, 8).map((header) => (
                          <TableCell key={header} sx={{ bgcolor: 'grey.100', whiteSpace: 'nowrap' }}>{header}</TableCell>
                        ))}
                        {Object.keys(previewData[0] || {}).filter(k => k !== '_rowIndex').length > 8 && (
                          <TableCell sx={{ bgcolor: 'grey.100' }}>...</TableCell>
                        )}
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {previewData.map((row) => (
                        <TableRow 
                          key={row._rowIndex} 
                          hover
                          selected={selectedPreviewRows.has(row._rowIndex)}
                          onClick={() => handleSelectPreviewRow(row._rowIndex, !selectedPreviewRows.has(row._rowIndex))}
                          sx={{ cursor: 'pointer' }}
                        >
                          <TableCell padding="checkbox">
                            <Checkbox
                              size="small"
                              checked={selectedPreviewRows.has(row._rowIndex)}
                              onChange={(e) => handleSelectPreviewRow(row._rowIndex, e.target.checked)}
                              onClick={(e) => e.stopPropagation()}
                            />
                          </TableCell>
                          {Object.entries(row).filter(([k]) => k !== '_rowIndex').slice(0, 8).map(([key, value], idx) => (
                            <TableCell key={idx} sx={{ whiteSpace: 'nowrap', maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {value || '-'}
                            </TableCell>
                          ))}
                          {Object.entries(row).filter(([k]) => k !== '_rowIndex').length > 8 && (
                            <TableCell>...</TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Box>
            )}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCloseImportDialog}>Close</Button>
          <Button
            variant="contained"
            onClick={handleUploadSelectedFile}
            disabled={!selectedFile || uploading || !selectedFinancialYear || !selectedReturnPeriod || (showPreview && selectedPreviewRows.size === 0)}
          >
            {uploading ? <CircularProgress size={20} color="inherit" /> : showPreview ? `Import ${selectedPreviewRows.size} Records` : 'Upload'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Add/Edit Dialog */}
      <Dialog open={dialogOpen} onClose={handleCloseDialog} maxWidth="md" fullWidth>
        <form onSubmit={handleSubmit(onSubmit)}>
          <DialogTitle>{selectedRecord ? 'Edit Sales Entry' : 'Add Sales Entry'}</DialogTitle>
          <DialogContent>
            <Grid container spacing={2} sx={{ mt: 1 }}>
              <Grid item xs={12} sm={6}>
                <Controller
                  name="invoiceNumber"
                  control={control}
                  rules={{ required: 'Invoice number is required' }}
                  render={({ field, fieldState }) => (
                    <TextField
                      {...field}
                      fullWidth
                      label="Invoice Number"
                      error={!!fieldState.error}
                      helperText={fieldState.error?.message}
                    />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <Controller
                  name="invoiceDate"
                  control={control}
                  rules={{ required: 'Invoice date is required' }}
                  render={({ field, fieldState }) => (
                    <TextField
                      {...field}
                      fullWidth
                      type="date"
                      label="Invoice Date"
                      InputLabelProps={{ shrink: true }}
                      error={!!fieldState.error}
                      helperText={fieldState.error?.message}
                    />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <Controller
                  name="partyGstin"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} fullWidth label="Party GSTIN" />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <Controller
                  name="partyName"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} fullWidth label="Party Name" />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <Controller
                  name="placeOfSupply"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} fullWidth label="Place of Supply" />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="invoiceType"
                  control={control}
                  render={({ field }) => (
                    <FormControl fullWidth>
                      <InputLabel>Invoice Type</InputLabel>
                      <Select {...field} label="Invoice Type">
                        {invoiceTypeOptions.map((opt) => (
                          <MenuItem key={opt} value={opt}>{opt}</MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <Controller
                  name="bookDate"
                  control={control}
                  rules={{ required: 'Book date is required' }}
                  render={({ field, fieldState }) => (
                    <TextField
                      {...field}
                      fullWidth
                      type="date"
                      label="Book Date"
                      InputLabelProps={{ shrink: true }}
                      error={!!fieldState.error}
                      helperText={fieldState.error?.message}
                    />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="noteType"
                  control={control}
                  render={({ field }) => (
                    <FormControl fullWidth>
                      <InputLabel>Note Type</InputLabel>
                      <Select {...field} label="Note Type">
                        {noteTypeOptions.map((opt) => (
                          <MenuItem key={opt} value={opt}>{opt}</MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="reverseCharge"
                  control={control}
                  render={({ field }) => (
                    <FormControl fullWidth>
                      <InputLabel>Reverse Charge</InputLabel>
                      <Select {...field} label="Reverse Charge">
                        <MenuItem value="Yes">Yes</MenuItem>
                        <MenuItem value="No">No</MenuItem>
                      </Select>
                    </FormControl>
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="applicableTaxRatePct"
                  control={control}
                  render={({ field }) => (
                    <TextField
                      {...field}
                      fullWidth
                      type="number"
                      label="Applicable % of Tax Rate"
                      inputProps={{ step: '0.01' }}
                      onChange={(e) => field.onChange(e.target.value === '' ? '' : parseFloat(e.target.value))}
                    />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="ecommerceGstin"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} fullWidth label="E-Commerce GSTIN" />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="salesLedgerName"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} fullWidth label="Sales Ledger Name" />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="vchType"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} fullWidth label="Voucher Type" />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="voucherReference"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} fullWidth label="Voucher Reference" />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="otherAmount"
                  control={control}
                  render={({ field }) => (
                    <TextField
                      {...field}
                      fullWidth
                      type="number"
                      label="Other Amount"
                      inputProps={{ step: '0.01' }}
                      onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                    />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="taxableValue"
                  control={control}
                  render={({ field }) => (
                    <TextField
                      {...field}
                      fullWidth
                      type="number"
                      label="Taxable Value"
                      inputProps={{ step: '0.01' }}
                      onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                    />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="taxRate"
                  control={control}
                  render={({ field }) => (
                    <FormControl fullWidth>
                      <InputLabel>Tax Rate</InputLabel>
                      <Select {...field} label="Tax Rate">
                        <MenuItem value={0}>0%</MenuItem>
                        <MenuItem value={5}>5%</MenuItem>
                        <MenuItem value={12}>12%</MenuItem>
                        <MenuItem value={18}>18%</MenuItem>
                        <MenuItem value={28}>28%</MenuItem>
                      </Select>
                    </FormControl>
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="igst"
                  control={control}
                  render={({ field }) => (
                    <TextField
                      {...field}
                      fullWidth
                      type="number"
                      label="IGST"
                      inputProps={{ step: '0.01' }}
                      onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                    />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="cgst"
                  control={control}
                  render={({ field }) => (
                    <TextField
                      {...field}
                      fullWidth
                      type="number"
                      label="CGST"
                      inputProps={{ step: '0.01' }}
                      onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                    />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="sgst"
                  control={control}
                  render={({ field }) => (
                    <TextField
                      {...field}
                      fullWidth
                      type="number"
                      label="SGST"
                      inputProps={{ step: '0.01' }}
                      onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                    />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="cess"
                  control={control}
                  render={({ field }) => (
                    <TextField
                      {...field}
                      fullWidth
                      type="number"
                      label="Cess"
                      inputProps={{ step: '0.01' }}
                      onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                    />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="invoiceValue"
                  control={control}
                  render={({ field }) => (
                    <TextField
                      {...field}
                      fullWidth
                      type="number"
                      label="Invoice Value"
                      inputProps={{ step: '0.01' }}
                      onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                    />
                  )}
                />
              </Grid>
            </Grid>
          </DialogContent>
          <DialogActions>
            <Button onClick={handleCloseDialog} disabled={submitting}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={submitting}>
              {submitting ? <CircularProgress size={24} /> : selectedRecord ? 'Update' : 'Create'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* Smart Import Wizard */}
      <BooksImportWizard
        open={smartImportOpen}
        onClose={() => setSmartImportOpen(false)}
        module="sales"
        onSuccess={() => {
          setSmartImportOpen(false);
          fetchData();
        }}
      />

      {/* Uploads History Drawer */}
      <UploadsDrawer
        open={uploadsDrawerOpen}
        onClose={() => setUploadsDrawerOpen(false)}
        clientId={selectedClient?.id}
        financialYearId={selectedFinancialYear?.id}
        uploadType="books_sales"
        returnPeriod={selectedReturnPeriod}
      />
    </Box>
  );
};

export default BooksSales;
