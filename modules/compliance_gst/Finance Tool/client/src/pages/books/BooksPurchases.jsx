import { useState, useEffect, useRef, useMemo } from 'react';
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
  ShoppingCart as PurchasesIcon,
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
import BooksImportWizard from '../../components/modals/BooksImportWizard';
import UploadsDrawer from '../../components/common/UploadsDrawer';
import { useScorecardCollapse } from '../../hooks/useScorecardCollapse';
import { getReturnPeriodRangeParams } from '../../utils/returnPeriodRange';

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
import { formatDisplayDate } from '../../utils/formatDate';
import { buildColumnVisibilityStyles, getVisibleColumns } from '../../utils/columnVisibility';
import { downloadCsv } from '../../utils/csv';

const BooksPurchases = () => {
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
    eligibleItc: 0,
  });
  const [scorecardCollapsed, toggleScorecardCollapse] = useScorecardCollapse('books_purchases');

  // Pagination state
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(100);

  const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/i;
  const BLOCKED_KEYWORDS = [
    'motor', 'vehicle', 'car', 'food', 'beverage', 'club', 'membership',
    'personal', 'construction', 'works contract', 'gift', 'travel', 'employee',
  ];

  const isYes = (value) => String(value || '').trim().toLowerCase() === 'yes';

  const getPurchaseValidationRemarks = (row) => {
    const remarks = [];
    const supplierGstin = String(row.supplier_gstin || '').trim();
    const supplierGstinValid = supplierGstin ? GSTIN_REGEX.test(supplierGstin) : false;
    const taxTotal = (Number(row.igst) || 0) + (Number(row.cgst) || 0) + (Number(row.sgst) || 0) + (Number(row.cess) || 0);
    const hasTax = taxTotal > 0.01;
    const itcEligible = row.itc_eligible === true || row.itc_eligible === 'Yes' || row.itc_eligible === 'Y' || row.itc_eligible === 1;
    const expenseCategory = String(row.expense_category || '').toLowerCase();
    const hasBlockedCategory = BLOCKED_KEYWORDS.some((k) => expenseCategory.includes(k));

    if (hasTax && (!supplierGstin || !supplierGstinValid)) {
      remarks.push('GST charged but supplier GSTIN is missing/invalid.');
    }
    if (!hasTax && itcEligible) {
      remarks.push('ITC marked Yes but no GST charged (nil/exempt/non-GST).');
    }
    if (hasBlockedCategory && itcEligible) {
      remarks.push('Blocked credit (17(5)) category; mark ITC No.');
    }
    if ((row.boe_number || row.boe_date) && (Number(row.igst) || 0) <= 0) {
      remarks.push('Import (BOE) should have IGST > 0.');
    }
    if (isYes(row.reverse_charge) && itcEligible) {
      remarks.push('RCM purchase: claim ITC only after tax payment.');
    }
    if (hasTax && !itcEligible && !hasBlockedCategory) {
      remarks.push('GST charged but ITC marked No; verify eligibility.');
    }

    return remarks;
  };

  const validationRemarksById = useMemo(() => {
    const map = new Map();
    data.forEach((row) => {
      map.set(row.id, getPurchaseValidationRemarks(row));
    });
    return map;
  }, [data]);

  const { control, handleSubmit, reset, setValue, watch } = useForm({
    defaultValues: {
      invoiceNumber: '',
      invoiceDate: '',
      supplierGstin: '',
      supplierName: '',
      bookVoucherNumber: '',
      bookVoucherDate: '',
      voucherType: '',
      ledgerName: '',
      expenseCategory: '',
      placeOfSupply: '',
      reverseCharge: 'No',
      applicableTaxRatePct: '',
      noteType: 'Invoice',
      otherAmount: 0,
      boeDate: '',
      boeNumber: '',
      taxableValue: 0,
      taxRate: 18,
      igst: 0,
      cgst: 0,
      sgst: 0,
      cess: 0,
      invoiceValue: 0,
      itcEligible: 'Yes',
      itcCategory: 'Inputs',
    },
  });

  const noteTypeOptions = ['Invoice', 'Debit note', 'Credit note'];

  const purchasesTemplateHeaders = [
    'Invoice Number',
    'Invoice Date',
    'Supplier Name',
    'Supplier GSTIN',
    'Book Voucher Number',
    'Voucher Type',
    'Book Voucher Date',
    'Ledger Name',
    'Expense Category',
    'Place of Supply',
    'Reverse Charge - Yes/No',
    'Applicable % of Tax Rate (only for leasing business)',
    'Note Type',
    'GST Rate',
    'Other Amount',
    'Total Invoice Value',
    'Taxable Value',
    'IGST',
    'CGST',
    'SGST',
    'Cess',
    'HSN Code',
    'Description',
    'ITC Eligible',
    'BOE Date',
    'BOE Number',
  ];

  const purchasesTemplateSample = {
    'Invoice Number': 'BILL-001',
    'Invoice Date': '2025-04-01',
    'Supplier Name': 'XYZ Suppliers',
    'Supplier GSTIN': '27ABCDE1234F1Z5',
    'Book Voucher Number': 'BV-2025-001',
    'Voucher Type': 'Purchase',
    'Book Voucher Date': '2025-04-02',
    'Ledger Name': 'Office Supplies',
    'Expense Category': 'Admin',
    'Place of Supply': 'MH',
    'Reverse Charge - Yes/No': 'No',
    'Applicable % of Tax Rate (only for leasing business)': 100,
    'Note Type': 'Invoice',
    'GST Rate': 18,
    'Other Amount': 0,
    'Total Invoice Value': 118000,
    'Taxable Value': 100000,
    'IGST': 0,
    'CGST': 9000,
    'SGST': 9000,
    'Cess': 0,
    'HSN Code': '8471',
    'Description': 'Office Supplies',
    'ITC Eligible': 'Yes',
    'BOE Date': '',
    'BOE Number': '',
  };

  useEffect(() => {
    if (selectedClient?.id && selectedFinancialYear?.id && (selectedReturnPeriod || hasRange)) {
      fetchData();
    }
  }, [selectedClient, selectedFinancialYear, selectedReturnPeriod, selectedReturnPeriodRange?.from, selectedReturnPeriodRange?.to]);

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
      const response = await booksAPI.getPurchasesByClient(selectedClient.id, params);
      const records = response.data?.data?.records || response.data?.records || [];
      setData(records);
      calculateSummary(records);
    } catch (error) {
      console.error('Error fetching purchases data:', error);
      toast.error('Failed to fetch purchases data');
    } finally {
      setLoading(false);
    }
  };

  const calculateSummary = (records) => {
    const summary = records.reduce(
      (acc, record) => {
        const igst = parseFloat(record.igst || 0);
        const cgst = parseFloat(record.cgst || 0);
        const sgst = parseFloat(record.sgst || 0);
        const cess = parseFloat(record.cess || 0);
        const totalTax = igst + cgst + sgst + cess;
        const itcEligible =
          record.itc_eligible === true ||
          record.itc_eligible === 'Yes' ||
          record.itc_eligible === 'Y' ||
          record.itc_eligible === 1;
        
        return {
          totalInvoices: acc.totalInvoices + 1,
          totalTaxableValue: acc.totalTaxableValue + parseFloat(record.taxable_value || 0),
          totalIgst: acc.totalIgst + igst,
          totalCgst: acc.totalCgst + cgst,
          totalSgst: acc.totalSgst + sgst,
          totalCess: acc.totalCess + cess,
          eligibleItc: itcEligible ? acc.eligibleItc + totalTax : acc.eligibleItc,
        };
      },
      { totalInvoices: 0, totalTaxableValue: 0, totalIgst: 0, totalCgst: 0, totalSgst: 0, totalCess: 0, eligibleItc: 0 }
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

  const downloadTemplate = async () => {
    try {
      const response = await booksImportAPI.downloadTemplate('purchases');
      const url = URL.createObjectURL(new Blob([response.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'books_purchases_template.xlsx';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Purchases template downloaded');
    } catch (err) {
      console.error('Template download error:', err);
      toast.error('Failed to download template');
    }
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
      const response = await booksAPI.importPurchases(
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
      setValue('supplierGstin', record.supplier_gstin || '');
      setValue('supplierName', record.supplier_name || '');
      setValue('bookVoucherNumber', record.book_voucher_number || '');
      setValue('bookVoucherDate', record.book_voucher_date?.split('T')[0] || '');
      setValue('voucherType', record.voucher_type || '');
      setValue('ledgerName', record.ledger_name || '');
      setValue('expenseCategory', record.expense_category || '');
      setValue('placeOfSupply', record.place_of_supply || '');
      setValue('reverseCharge', record.reverse_charge || 'No');
      setValue('applicableTaxRatePct', record.applicable_tax_rate_pct ?? '');
      setValue('noteType', record.note_type || 'Invoice');
      setValue('otherAmount', record.other_amount || 0);
      setValue('boeDate', record.boe_date?.split('T')[0] || '');
      setValue('boeNumber', record.boe_number || '');
      setValue('taxableValue', record.taxable_value || 0);
      setValue('taxRate', record.tax_rate || 18);
      setValue('igst', record.igst || 0);
      setValue('cgst', record.cgst || 0);
      setValue('sgst', record.sgst || 0);
      setValue('cess', record.cess || 0);
      setValue('invoiceValue', record.invoice_value || 0);
      setValue('itcEligible', record.itc_eligible || 'Yes');
      setValue('itcCategory', record.itc_category || 'Inputs');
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
        supplier_name: formData.supplierName,
        supplier_gstin: formData.supplierGstin,
        book_voucher_number: formData.bookVoucherNumber,
        book_voucher_date: formData.bookVoucherDate || null,
        voucher_type: formData.voucherType,
        ledger_name: formData.ledgerName,
        expense_category: formData.expenseCategory,
        place_of_supply: formData.placeOfSupply,
        reverse_charge: formData.reverseCharge,
        applicable_tax_rate_pct: formData.applicableTaxRatePct === '' ? null : formData.applicableTaxRatePct,
        note_type: formData.noteType,
        other_amount: formData.otherAmount,
        boe_date: formData.boeDate || null,
        boe_number: formData.boeNumber,
        taxable_value: formData.taxableValue,
        rate: formData.taxRate,
        igst: formData.igst,
        cgst: formData.cgst,
        sgst: formData.sgst,
        cess: formData.cess,
        invoice_value: formData.invoiceValue,
        itc_eligible: formData.itcEligible === 'Yes',
      };

      if (selectedRecord) {
        await booksAPI.updatePurchases(selectedRecord.id, data);
        toast.success('Purchase record updated');
      } else {
        await booksAPI.createPurchases(data);
        toast.success('Purchase record created');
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
      await booksAPI.deletePurchases(id);
      toast.success('Record deleted');
      setData((prev) => prev.filter((row) => row.id !== id));
    } catch (error) {
      const msg = error.response?.data?.message || 'Failed to delete record';
      toast.error(msg);
    }
  };

  const handleDeleteAll = async () => {
    if (!window.confirm('Are you sure you want to delete all purchases data for this period?')) return;
    try {
      if (hasRange) {
        await booksAPI.deletePurchasesByRange(
          selectedClient.id,
          selectedFinancialYear.id,
          rangeParams.start_date,
          rangeParams.end_date
        );
      } else {
        await booksAPI.deletePurchasesByPeriod(selectedClient.id, selectedFinancialYear.id, selectedReturnPeriod);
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

  const purchasesColumns = useMemo(() => ([
    { id: 'invoice_number', label: 'Invoice No', exportValue: (row) => row.invoice_number || '' },
    { id: 'invoice_date', label: 'Date', exportValue: (row) => formatDate(row.invoice_date) },
    { id: 'supplier_gstin', label: 'Supplier GSTIN', exportValue: (row) => row.supplier_gstin || '' },
    { id: 'supplier_name', label: 'Supplier Name', exportValue: (row) => row.supplier_name || '' },
    { id: 'book_voucher_number', label: 'Book Voucher No', exportValue: (row) => row.book_voucher_number || '' },
    { id: 'voucher_type', label: 'Voucher Type', exportValue: (row) => row.voucher_type || '' },
    { id: 'book_voucher_date', label: 'Book Voucher Date', exportValue: (row) => row.book_voucher_date ? formatDate(row.book_voucher_date) : '' },
    { id: 'ledger_name', label: 'Ledger Name', exportValue: (row) => row.ledger_name || '' },
    { id: 'expense_category', label: 'Expense Category', exportValue: (row) => row.expense_category || '' },
    { id: 'reverse_charge', label: 'Reverse Charge', exportValue: (row) => row.reverse_charge || '' },
    { id: 'note_type', label: 'Note Type', exportValue: (row) => row.note_type || '' },
    { id: 'applicable_tax_rate_pct', label: 'Applicable %', exportValue: (row) => row.applicable_tax_rate_pct != null ? row.applicable_tax_rate_pct : '' },
    { id: 'other_amount', label: 'Other Amount', exportValue: (row) => row.other_amount || 0 },
    { id: 'boe_date', label: 'BOE Date', exportValue: (row) => row.boe_date ? formatDate(row.boe_date) : '' },
    { id: 'boe_number', label: 'BOE Number', exportValue: (row) => row.boe_number || '' },
    { id: 'itc_eligible', label: 'ITC', exportValue: (row) => (row.itc_eligible === true || row.itc_eligible === 'Yes' || row.itc_eligible === 'Y' || row.itc_eligible === 1) ? 'Yes' : 'No' },
    { id: 'taxable_value', label: 'Taxable Value', exportValue: (row) => row.taxable_value || 0 },
    { id: 'igst', label: 'IGST', exportValue: (row) => row.igst || 0 },
    { id: 'cgst', label: 'CGST', exportValue: (row) => row.cgst || 0 },
    { id: 'sgst', label: 'SGST', exportValue: (row) => row.sgst || 0 },
    { id: 'validation_remarks', label: 'Validation Remarks', exportValue: (row) => (validationRemarksById.get(row.id) || []).join(' | ') },
    { id: 'actions', label: 'Actions', hideable: false, export: false },
  ]), [formatDate, validationRemarksById]);

  const [visibleColumns, setVisibleColumns] = useState(() => purchasesColumns.map((c) => c.id));

  const tableSx = useMemo(
    () => buildColumnVisibilityStyles(purchasesColumns, visibleColumns),
    [purchasesColumns, visibleColumns]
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
      purchasesColumns.filter((col) => col.export !== false),
      visibleColumns
    );
    const fyName = selectedFinancialYear?.year_name || 'FY';
    const period = selectedReturnPeriod || (selectedReturnPeriodRange ? 'range' : 'period');
    downloadCsv(`books_purchases_${fyName}_${period}.csv`, data, exportColumns);
  };

  if (!selectedClient) {
    return (
      <Box sx={{ p: 2 }} className="fade-in">
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <PurchasesIcon sx={{ color: '#8b5cf6', fontSize: 28 }} />
            <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">Books - Purchases</Typography>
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
          <PurchasesIcon sx={{ color: '#8b5cf6', fontSize: 28 }} />
          <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">
            Books - Purchases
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
            columns={purchasesColumns}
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
                    <Typography color="text.secondary" variant="body2">Total IGST</Typography>
                    <Typography variant="h6" fontWeight="bold">{formatCurrency(summary.totalIgst)}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card>
                  <CardContent>
                    <Typography color="text.secondary" variant="body2">Total CGST</Typography>
                    <Typography variant="h6" fontWeight="bold">{formatCurrency(summary.totalCgst)}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card>
                  <CardContent>
                    <Typography color="text.secondary" variant="body2">Total SGST</Typography>
                    <Typography variant="h6" fontWeight="bold">{formatCurrency(summary.totalSgst)}</Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <Card sx={{ bgcolor: 'success.light' }}>
                  <CardContent>
                    <Typography color="success.dark" variant="body2">Eligible ITC</Typography>
                    <Typography variant="h6" fontWeight="bold" color="success.dark">
                      {formatCurrency(summary.eligibleItc)}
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
            <Typography color="text.secondary">Select a return period or range to view purchases data</Typography>
          </Box>
        ) : data.length === 0 ? (
          <Box sx={{ p: 4, textAlign: 'center' }}>
            <PurchasesIcon sx={{ fontSize: 64, color: 'text.secondary', mb: 2 }} />
            <Typography variant="h6" color="text.secondary">No purchases data found</Typography>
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
                    <TableCell>Date</TableCell>
                    <TableCell>Supplier GSTIN</TableCell>
                    <TableCell>Supplier Name</TableCell>
                    <TableCell>Book Voucher No</TableCell>
                    <TableCell>Voucher Type</TableCell>
                    <TableCell>Book Voucher Date</TableCell>
                    <TableCell>Ledger Name</TableCell>
                    <TableCell>Expense Category</TableCell>
                    <TableCell>Reverse Charge</TableCell>
                    <TableCell>Note Type</TableCell>
                    <TableCell align="right">Applicable %</TableCell>
                    <TableCell align="right">Other Amount</TableCell>
                    <TableCell>BOE Date</TableCell>
                    <TableCell>BOE Number</TableCell>
                    <TableCell>ITC</TableCell>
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
                      <TableCell>{row.supplier_gstin || '-'}</TableCell>
                      <TableCell>{row.supplier_name || '-'}</TableCell>
                      <TableCell>{row.book_voucher_number || '-'}</TableCell>
                      <TableCell>{row.voucher_type || '-'}</TableCell>
                      <TableCell>{row.book_voucher_date ? formatDate(row.book_voucher_date) : '-'}</TableCell>
                      <TableCell>{row.ledger_name || '-'}</TableCell>
                      <TableCell>{row.expense_category || '-'}</TableCell>
                      <TableCell>{row.reverse_charge || '-'}</TableCell>
                      <TableCell>{row.note_type || '-'}</TableCell>
                      <TableCell align="right">{row.applicable_tax_rate_pct != null ? `${row.applicable_tax_rate_pct}%` : '-'}</TableCell>
                      <TableCell align="right">{formatCurrency(row.other_amount)}</TableCell>
                      <TableCell>{row.boe_date ? formatDate(row.boe_date) : '-'}</TableCell>
                      <TableCell>{row.boe_number || '-'}</TableCell>
                      <TableCell>
                        <Chip
                          label={(row.itc_eligible === true || row.itc_eligible === 'Yes' || row.itc_eligible === 'Y' || row.itc_eligible === 1) ? 'Yes' : 'No'}
                          size="small"
                          color={(row.itc_eligible === true || row.itc_eligible === 'Yes' || row.itc_eligible === 'Y' || row.itc_eligible === 1) ? 'success' : 'error'}
                        />
                      </TableCell>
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
        <DialogTitle>Import Purchases Excel</DialogTitle>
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
                      {purchasesTemplateHeaders.map((header) => (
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
          <DialogTitle>{selectedRecord ? 'Edit Purchase Entry' : 'Add Purchase Entry'}</DialogTitle>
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
                  name="supplierGstin"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} fullWidth label="Supplier GSTIN" />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <Controller
                  name="supplierName"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} fullWidth label="Supplier Name" />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <Controller
                  name="bookVoucherNumber"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} fullWidth label="Book Voucher Number" />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <Controller
                  name="bookVoucherDate"
                  control={control}
                  rules={{ required: 'Book voucher date is required' }}
                  render={({ field, fieldState }) => (
                    <TextField
                      {...field}
                      fullWidth
                      type="date"
                      label="Book Voucher Date"
                      InputLabelProps={{ shrink: true }}
                      error={!!fieldState.error}
                      helperText={fieldState.error?.message}
                    />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <Controller
                  name="ledgerName"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} fullWidth label="Ledger Name" />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <Controller
                  name="expenseCategory"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} fullWidth label="Expense Category" />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="voucherType"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} fullWidth label="Voucher Type" />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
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
                  name="boeNumber"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} fullWidth label="BOE Number" />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="boeDate"
                  control={control}
                  render={({ field }) => (
                    <TextField
                      {...field}
                      fullWidth
                      type="date"
                      label="BOE Date"
                      InputLabelProps={{ shrink: true }}
                    />
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="itcEligible"
                  control={control}
                  render={({ field }) => (
                    <FormControl fullWidth>
                      <InputLabel>ITC Eligible</InputLabel>
                      <Select {...field} label="ITC Eligible">
                        <MenuItem value="Yes">Yes</MenuItem>
                        <MenuItem value="No">No</MenuItem>
                      </Select>
                    </FormControl>
                  )}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <Controller
                  name="itcCategory"
                  control={control}
                  render={({ field }) => (
                    <FormControl fullWidth>
                      <InputLabel>ITC Category</InputLabel>
                      <Select {...field} label="ITC Category">
                        <MenuItem value="Inputs">Inputs</MenuItem>
                        <MenuItem value="Capital Goods">Capital Goods</MenuItem>
                        <MenuItem value="Input Services">Input Services</MenuItem>
                      </Select>
                    </FormControl>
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
                      <InputLabel>GST Rate</InputLabel>
                      <Select {...field} label="GST Rate">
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
              <Grid item xs={12} sm={3}>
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
              <Grid item xs={12} sm={3}>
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
              <Grid item xs={12} sm={3}>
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
              <Grid item xs={12} sm={3}>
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
                      label="Total Invoice Value"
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
        module="purchases"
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
        uploadType="books_purchases"
        returnPeriod={selectedReturnPeriod}
      />
    </Box>
  );
};

export default BooksPurchases;
