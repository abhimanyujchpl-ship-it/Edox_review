import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Box,
  Paper,
  Typography,
  Button,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Stepper,
  Step,
  StepLabel,
  Grid,
  Card,
  CardContent,
  Tabs,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TablePagination,
  Checkbox,
  Chip,
  Tooltip,
  TextField,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  FormControlLabel,
  Switch,
  Radio,
  RadioGroup,
  CircularProgress,
  LinearProgress,
  Alert,
  AlertTitle,
  Collapse,
  Divider,
  Badge,
  Avatar,
  Menu,
  ListItemIcon,
  ListItemText,
  alpha,
  useTheme,
} from '@mui/material';
import {
  CloudUpload as UploadIcon,
  Close as CloseIcon,
  CheckCircle as MatchedIcon,
  Warning as ConflictIcon,
  HelpOutline as MissingIcon,
  AddCircle as NewIcon,
  NavigateNext as NextIcon,
  NavigateBefore as BackIcon,
  PlayArrow as ApplyIcon,
  Refresh as RefreshIcon,
  Download as ExportIcon,
  FilterList as FilterIcon,
  Search as SearchIcon,
  Visibility as ViewIcon,
  Compare as CompareIcon,
  Done as AcceptIcon,
  Clear as RejectIcon,
  Flag as FlagIcon,
  MoreVert as MoreIcon,
  CheckBox as SelectAllIcon,
  IndeterminateCheckBox as DeselectIcon,
  Info as InfoIcon,
  Error as ErrorIcon,
  TrendingUp as SalesIcon,
  ShoppingCart as PurchasesIcon,
  CalendarMonth as CalendarIcon,
  DateRange as RangeIcon,
  Speed as SpeedIcon,
  Tune as TuneIcon,
  Preview as PreviewIcon,
  Undo as UndoIcon,
  History as HistoryIcon,
} from '@mui/icons-material';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFns';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { booksImportAPI } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';
import { formatDisplayDate } from '../../utils/formatDate';

// Format currency
const formatCurrency = (value) => {
  const num = parseFloat(value) || 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
};

// Format number with Indian format
const formatNumber = (value) => {
  const num = parseFloat(value) || 0;
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
};

// Category icons and colors
const categoryConfig = {
  matched: {
    label: 'Matched',
    shortLabel: 'Match',
    icon: MatchedIcon,
    color: 'success',
    bgColor: '#e8f5e9',
    description: 'Already exists and matches the uploaded row',
  },
  conflict: {
    label: 'Conflicts',
    shortLabel: 'Conflict',
    icon: ConflictIcon,
    color: 'warning',
    bgColor: '#fff3e0',
    description: 'Exists but has differences - review required',
  },
  missing_in_upload: {
    label: 'Missing in Upload',
    shortLabel: 'Missing',
    icon: MissingIcon,
    color: 'info',
    bgColor: '#e3f2fd',
    description: 'Exists in app but not in uploaded file',
  },
  new: {
    label: 'New Records',
    shortLabel: 'New',
    icon: NewIcon,
    color: 'primary',
    bgColor: '#e8eaf6',
    description: 'Ready to be imported',
  },
};

// Decision options by category
const decisionOptions = {
  matched: [
    { value: 'pending', label: 'No Action Needed', color: 'default' },
  ],
  conflict: [
    { value: 'pending', label: 'Pending Review', color: 'default' },
    { value: 'accept_uploaded', label: 'Accept Uploaded', color: 'success', icon: AcceptIcon },
    { value: 'keep_existing', label: 'Keep Existing', color: 'info', icon: RejectIcon },
    { value: 'mark_duplicate', label: 'Mark as Duplicate', color: 'warning' },
    { value: 'hold', label: 'Hold for Review', color: 'secondary', icon: FlagIcon },
  ],
  new: [
    { value: 'import', label: 'Import', color: 'success', icon: AcceptIcon },
    { value: 'skip', label: 'Skip', color: 'default' },
    { value: 'hold', label: 'Hold', color: 'warning', icon: FlagIcon },
  ],
  missing_in_upload: [
    { value: 'pending', label: 'Pending', color: 'default' },
    { value: 'keep', label: 'Keep As-Is', color: 'success' },
    { value: 'mark_cancelled', label: 'Mark Cancelled', color: 'warning' },
    { value: 'pending_verification', label: 'Pending Verify', color: 'info' },
    { value: 'flag_audit', label: 'Flag for Audit', color: 'error', icon: FlagIcon },
  ],
};

// Step labels
const steps = ['Import Setup', 'File Upload', 'Review & Decide', 'Apply Import'];

// ========== MAIN COMPONENT ==========
const BooksImportWizard = ({ open, onClose, module: initialModule = 'sales', onSuccess }) => {
  const theme = useTheme();
  const {
    selectedClient,
    selectedGstin,
    selectedFinancialYear,
    selectedReturnPeriod,
  } = useWorkspace();
  
  const fileInputRef = useRef(null);
  
  // Wizard state
  const [activeStep, setActiveStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  
  // Step 1: Setup
  const [module, setModule] = useState(initialModule);
  const [importMode, setImportMode] = useState('strict');
  const [periodType, setPeriodType] = useState('month');
  const [returnPeriod, setReturnPeriod] = useState(selectedReturnPeriod || '');
  const [startDate, setStartDate] = useState(null);
  const [endDate, setEndDate] = useState(null);
  const [categorizeValidation, setCategorizeValidation] = useState(true);
  
  // Step 2: Upload
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  
  // Step 3: Review
  const [batchId, setBatchId] = useState(null);
  const [batchData, setBatchData] = useState(null);
  const [columnWarning, setColumnWarning] = useState(null);
  const [activeTab, setActiveTab] = useState(0);
  const [stagedRecords, setStagedRecords] = useState([]);
  const [missingRecords, setMissingRecords] = useState([]);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(25);
  const [totalRecords, setTotalRecords] = useState(0);
  const [searchTerm, setSearchTerm] = useState('');
  const [showOnlyIssues, setShowOnlyIssues] = useState(false);
  const [summaryByCategory, setSummaryByCategory] = useState({});
  
  // Step 4: Apply
  const [dryRunData, setDryRunData] = useState(null);
  const [applying, setApplying] = useState(false);
  const [applyResult, setApplyResult] = useState(null);
  
  // Comparison dialog
  const [compareDialogOpen, setCompareDialogOpen] = useState(false);
  const [compareRecord, setCompareRecord] = useState(null);
  
  // Bulk action menu
  const [bulkMenuAnchor, setBulkMenuAnchor] = useState(null);
  
  // Get category from tab index
  const tabCategories = ['matched', 'conflict', 'missing_in_upload', 'new'];
  const currentCategory = tabCategories[activeTab];
  
  // Reset on close
  useEffect(() => {
    if (!open) {
      setActiveStep(0);
      setBatchId(null);
      setBatchData(null);
      setColumnWarning(null);
      setSelectedFile(null);
      setError(null);
      setApplyResult(null);
      setDryRunData(null);
    }
  }, [open]);
  
  // Update return period when workspace changes
  useEffect(() => {
    if (selectedReturnPeriod) {
      setReturnPeriod(selectedReturnPeriod);
    }
  }, [selectedReturnPeriod]);
  
  // Fetch staged/missing records when tab changes
  useEffect(() => {
    if (batchId && activeStep === 2) {
      if (activeTab === 2) {
        fetchMissingRecords();
      } else {
        fetchStagedRecords();
      }
    }
  }, [batchId, activeTab, activeStep, page, rowsPerPage, searchTerm, showOnlyIssues]);
  
  const fetchStagedRecords = async () => {
    if (!batchId) return;
    
    try {
      setLoading(true);
      const response = await booksImportAPI.getStaged(batchId, {
        category: currentCategory,
        page: page + 1,
        limit: rowsPerPage,
        search: searchTerm || undefined,
        showOnlyIssues: showOnlyIssues || undefined,
      });
      
      const data = response.data?.data || response.data;
      setStagedRecords(data.records || []);
      setTotalRecords(data.total || 0);
      setSummaryByCategory(data.summary || {});
    } catch (err) {
      console.error('Fetch staged error:', err);
      toast.error('Failed to load records');
    } finally {
      setLoading(false);
    }
  };
  
  const fetchMissingRecords = async () => {
    if (!batchId) return;
    
    try {
      setLoading(true);
      const response = await booksImportAPI.getMissing(batchId, {
        page: page + 1,
        limit: rowsPerPage,
        search: searchTerm || undefined,
      });
      
      const data = response.data?.data || response.data;
      setMissingRecords(data.records || []);
      setTotalRecords(data.total || 0);
    } catch (err) {
      console.error('Fetch missing error:', err);
      toast.error('Failed to load missing records');
    } finally {
      setLoading(false);
    }
  };
  
  const fetchBatchData = async () => {
    if (!batchId) return;
    
    try {
      const response = await booksImportAPI.getBatch(batchId);
      setBatchData(response.data?.data || response.data);
    } catch (err) {
      console.error('Fetch batch error:', err);
    }
  };
  
  // File upload handler
  const handleFileSelect = (event) => {
    const file = event.target.files[0];
    if (file) {
      setSelectedFile(file);
      setError(null);
    }
  };

  // Download template Excel (with dropdowns from server)
  const handleDownloadTemplate = async () => {
    try {
      const response = await booksImportAPI.downloadTemplate(module);
      const url = URL.createObjectURL(new Blob([response.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `books_${module}_template.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Template downloaded');
    } catch (err) {
      console.error('Template download error:', err);
      toast.error('Failed to download template');
    }
  };
  
  const handleUpload = async () => {
    if (!selectedFile) {
      toast.error('Please select a file');
      return;
    }
    
    if (!selectedClient?.id || !selectedFinancialYear?.id) {
      toast.error('Please select client and financial year');
      return;
    }
    
    try {
      setUploading(true);
      setError(null);
      
      const response = await booksImportAPI.upload({
        file: selectedFile,
        clientId: selectedClient.id,
        financialYearId: selectedFinancialYear.id,
        module,
        importMode,
        periodType,
        returnPeriod: periodType === 'month' ? returnPeriod : undefined,
        startDate: periodType === 'range' ? startDate?.toISOString().split('T')[0] : undefined,
        endDate: periodType === 'range' ? endDate?.toISOString().split('T')[0] : undefined,
        gstinId: selectedGstin?.id,
      });
      
      const data = response.data?.data || response.data;
      setBatchId(data.batchId);
      setBatchData({
        ...data,
        module,
        import_mode: importMode,
      });

      // Warn if any important columns were not recognised in the uploaded file
      const diag = data.columnDiagnostics;
      if (diag) {
        const importantFields = module === 'sales'
          ? ['invoice_date', 'customer_name', 'taxable_value', 'igst', 'cgst', 'sgst']
          : ['invoice_date', 'supplier_name', 'taxable_value', 'igst', 'cgst', 'sgst'];
        const missedImportant = importantFields.filter(f => !diag.mappedColumns[f]);
        if (missedImportant.length > 0) {
          setColumnWarning({
            missedFields: missedImportant,
            unrecognisedHeaders: diag.unmappedFileColumns || [],
          });
        } else {
          setColumnWarning(null);
        }
      }
      
      toast.success(`File staged: ${data.totalRows} records processed`);
      setActiveStep(2); // Move to review step
      
    } catch (err) {
      console.error('Upload error:', err);
      setError(err.response?.data?.message || 'Upload failed');
      toast.error('Upload failed');
    } finally {
      setUploading(false);
    }
  };
  
  // Decision handlers
  const handleUpdateDecision = async (recordIds, decision, reason = null) => {
    if (!recordIds || recordIds.length === 0) return;
    
    try {
      await booksImportAPI.updateDecision(batchId, {
        recordIds: Array.isArray(recordIds) ? recordIds : [recordIds],
        decision,
        reason,
        isMissing: activeTab === 2,
      });
      
      toast.success(`Updated ${Array.isArray(recordIds) ? recordIds.length : 1} record(s)`);
      
      // Refresh data
      if (activeTab === 2) {
        fetchMissingRecords();
      } else {
        fetchStagedRecords();
      }
      
      setSelectedIds(new Set());
      
    } catch (err) {
      console.error('Update decision error:', err);
      toast.error('Failed to update decision');
    }
  };
  
  const handleBulkDecision = (decision) => {
    if (selectedIds.size === 0) {
      toast.error('No records selected');
      return;
    }
    
    handleUpdateDecision(Array.from(selectedIds), decision);
    setBulkMenuAnchor(null);
  };
  
  // Select handlers
  // Cycle header checkbox: page -> all -> none
  const handleSelectAll = async () => {
    const currentRecords = activeTab === 2 ? missingRecords : stagedRecords;
    const pageIds = currentRecords.map((r) => r.id);
    const total = totalRecords;

    // 1) Nothing selected -> select current page
    if (selectedIds.size === 0) {
      setSelectedIds(new Set(pageIds));
      return;
    }

    // 2) Page selected (or subset) -> if more exist, select all
    const pageSelected = pageIds.length > 0 && selectedIds.size === pageIds.length && total > pageIds.length;
    if (pageSelected) {
      try {
        setLoading(true);
        if (activeTab === 2) {
          const resp = await booksImportAPI.getMissingIds(batchId, {
            search: searchTerm || undefined,
          });
          const ids = resp.data?.data?.ids || [];
          setSelectedIds(new Set(ids));
        } else {
          const resp = await booksImportAPI.getStagedIds(batchId, {
            category: currentCategory,
            search: searchTerm || undefined,
            showOnlyIssues: showOnlyIssues || undefined,
          });
          const ids = resp.data?.data?.ids || [];
          setSelectedIds(new Set(ids));
        }
      } catch (err) {
        console.error('Select all error:', err);
        toast.error('Failed to select all');
      } finally {
        setLoading(false);
      }
      return;
    }

    // 3) Otherwise, clear selection
    setSelectedIds(new Set());
  };
  
  const handleSelectRow = (id) => {
    const newSelected = new Set(selectedIds);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedIds(newSelected);
  };
  
  // Dry run / Apply
  const handleDryRun = async () => {
    try {
      setLoading(true);
      const response = await booksImportAPI.getDryRun(batchId);
      setDryRunData(response.data?.data || response.data);
      setActiveStep(3);
    } catch (err) {
      console.error('Dry run error:', err);
      toast.error('Failed to generate preview');
    } finally {
      setLoading(false);
    }
  };
  
  const handleApply = async () => {
    try {
      setApplying(true);
      const response = await booksImportAPI.applyImport(batchId);
      const result = response.data?.data || response.data;
      setApplyResult(result);
      toast.success('Import applied successfully!');
      
      if (onSuccess) {
        onSuccess(result);
      }
      
    } catch (err) {
      console.error('Apply error:', err);
      toast.error(err.response?.data?.message || 'Failed to apply import');
    } finally {
      setApplying(false);
    }
  };
  
  // Export conflicts
  const handleExportConflicts = async () => {
    try {
      const response = await booksImportAPI.exportConflicts(batchId);
      const blob = new Blob([response.data], { 
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' 
      });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `conflicts_${batchData?.batch_code || batchId}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
      toast.success('Conflicts exported');
    } catch (err) {
      console.error('Export error:', err);
      toast.error('Failed to export conflicts');
    }
  };
  
  // Navigation
  const canProceed = () => {
    switch (activeStep) {
      case 0: // Setup
        if (periodType === 'month' && !returnPeriod) return false;
        if (periodType === 'range' && (!startDate || !endDate)) return false;
        return true;
      case 1: // Upload
        return !!selectedFile;
      case 2: // Review
        return !!batchId;
      default:
        return true;
    }
  };
  
  const handleNext = () => {
    if (activeStep === 1) {
      handleUpload();
    } else if (activeStep === 2) {
      handleDryRun();
    } else {
      setActiveStep((prev) => prev + 1);
    }
  };
  
  const handleBack = () => {
    setActiveStep((prev) => prev - 1);
  };
  
  // ========== RENDER FUNCTIONS ==========
  
  // Step 1: Import Setup
  const renderSetupStep = () => (
    <Box sx={{ p: 3 }}>
      <Grid container spacing={3}>
        {/* Module Selection */}
        <Grid item xs={12}>
          <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
            Select Module
          </Typography>
          <Box sx={{ display: 'flex', gap: 2 }}>
            <Card 
              variant="outlined"
              sx={{ 
                flex: 1, 
                cursor: 'pointer',
                transition: 'all 0.2s',
                border: module === 'sales' ? `2px solid ${theme.palette.primary.main}` : undefined,
                bgcolor: module === 'sales' ? alpha(theme.palette.primary.main, 0.05) : undefined,
                '&:hover': { borderColor: theme.palette.primary.light },
              }}
              onClick={() => setModule('sales')}
            >
              <CardContent sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <Avatar sx={{ bgcolor: module === 'sales' ? 'primary.main' : 'grey.300' }}>
                  <SalesIcon />
                </Avatar>
                <Box>
                  <Typography variant="subtitle1" fontWeight={600}>Sales</Typography>
                  <Typography variant="body2" color="text.secondary">
                    Import Books Sales data
                  </Typography>
                </Box>
                {module === 'sales' && (
                  <Chip label="Selected" color="primary" size="small" sx={{ ml: 'auto' }} />
                )}
              </CardContent>
            </Card>
            
            <Card 
              variant="outlined"
              sx={{ 
                flex: 1, 
                cursor: 'pointer',
                transition: 'all 0.2s',
                border: module === 'purchases' ? `2px solid ${theme.palette.secondary.main}` : undefined,
                bgcolor: module === 'purchases' ? alpha(theme.palette.secondary.main, 0.05) : undefined,
                '&:hover': { borderColor: theme.palette.secondary.light },
              }}
              onClick={() => setModule('purchases')}
            >
              <CardContent sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <Avatar sx={{ bgcolor: module === 'purchases' ? 'secondary.main' : 'grey.300' }}>
                  <PurchasesIcon />
                </Avatar>
                <Box>
                  <Typography variant="subtitle1" fontWeight={600}>Purchases (ITC)</Typography>
                  <Typography variant="body2" color="text.secondary">
                    Import Books Purchases data
                  </Typography>
                </Box>
                {module === 'purchases' && (
                  <Chip label="Selected" color="secondary" size="small" sx={{ ml: 'auto' }} />
                )}
              </CardContent>
            </Card>
          </Box>
        </Grid>
        
        {/* Period Selection */}
        <Grid item xs={12}>
          <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
            Select Period
          </Typography>
          <FormControl component="fieldset">
            <RadioGroup row value={periodType} onChange={(e) => setPeriodType(e.target.value)}>
              <FormControlLabel 
                value="month" 
                control={<Radio />} 
                label={
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <CalendarIcon fontSize="small" />
                    Single Month
                  </Box>
                }
              />
              <FormControlLabel 
                value="range" 
                control={<Radio />} 
                label={
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <RangeIcon fontSize="small" />
                    Date Range
                  </Box>
                }
              />
            </RadioGroup>
          </FormControl>
        </Grid>
        
        {periodType === 'month' ? (
          <Grid item xs={12} md={6}>
            <TextField
              fullWidth
              label="Return Period (MMYYYY)"
              value={returnPeriod}
              onChange={(e) => setReturnPeriod(e.target.value)}
              placeholder="e.g., 012024"
              helperText="Enter month and year (e.g., 012024 for January 2024)"
            />
          </Grid>
        ) : (
          <>
            <Grid item xs={12} md={6}>
              <LocalizationProvider dateAdapter={AdapterDateFns}>
                <DatePicker
                  label="Start Date"
                  value={startDate}
                  onChange={setStartDate}
                  slotProps={{ textField: { fullWidth: true } }}
                />
              </LocalizationProvider>
            </Grid>
            <Grid item xs={12} md={6}>
              <LocalizationProvider dateAdapter={AdapterDateFns}>
                <DatePicker
                  label="End Date"
                  value={endDate}
                  onChange={setEndDate}
                  slotProps={{ textField: { fullWidth: true } }}
                />
              </LocalizationProvider>
            </Grid>
          </>
        )}
        
        {/* Import Mode */}
        <Grid item xs={12}>
          <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
            Import Mode
          </Typography>
          <Box sx={{ display: 'flex', gap: 2 }}>
            <Card 
              variant="outlined"
              sx={{ 
                flex: 1, 
                cursor: 'pointer',
                border: importMode === 'strict' ? `2px solid ${theme.palette.success.main}` : undefined,
                bgcolor: importMode === 'strict' ? alpha(theme.palette.success.main, 0.05) : undefined,
              }}
              onClick={() => setImportMode('strict')}
            >
              <CardContent>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <SpeedIcon color={importMode === 'strict' ? 'success' : 'disabled'} />
                  <Typography variant="subtitle2" fontWeight={600}>Strict Month</Typography>
                </Box>
                <Typography variant="body2" color="text.secondary">
                  Invoice date must fall within selected period
                </Typography>
              </CardContent>
            </Card>
            
            <Card 
              variant="outlined"
              sx={{ 
                flex: 1, 
                cursor: 'pointer',
                border: importMode === 'flexible' ? `2px solid ${theme.palette.info.main}` : undefined,
                bgcolor: importMode === 'flexible' ? alpha(theme.palette.info.main, 0.05) : undefined,
              }}
              onClick={() => setImportMode('flexible')}
            >
              <CardContent>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <TuneIcon color={importMode === 'flexible' ? 'info' : 'disabled'} />
                  <Typography variant="subtitle2" fontWeight={600}>Flexible</Typography>
                </Box>
                <Typography variant="body2" color="text.secondary">
                  Allow out-of-range dates but flag them
                </Typography>
              </CardContent>
            </Card>
          </Box>
        </Grid>
        
        {/* Validation Options */}
        {module === 'sales' && (
          <Grid item xs={12}>
            <FormControlLabel
              control={
                <Switch
                  checked={categorizeValidation}
                  onChange={(e) => setCategorizeValidation(e.target.checked)}
                />
              }
              label={
                <Box>
                  <Typography variant="body2" fontWeight={500}>
                    Categorization Validation
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Validate invoice types (B2B needs GSTIN, B2CL interstate + {'>'}2.5L, etc.)
                  </Typography>
                </Box>
              }
            />
          </Grid>
        )}
      </Grid>
    </Box>
  );
  
  // Step 2: File Upload
  const renderUploadStep = () => (
    <Box sx={{ p: 3 }}>
      <input
        type="file"
        ref={fileInputRef}
        style={{ display: 'none' }}
        accept=".xlsx,.xls,.csv"
        onChange={handleFileSelect}
      />
      
      <Box
        sx={{
          border: '2px dashed',
          borderColor: selectedFile ? 'success.main' : 'grey.300',
          borderRadius: 2,
          p: 4,
          textAlign: 'center',
          cursor: 'pointer',
          transition: 'all 0.2s',
          bgcolor: selectedFile ? alpha(theme.palette.success.main, 0.05) : 'transparent',
          '&:hover': {
            borderColor: 'primary.main',
            bgcolor: alpha(theme.palette.primary.main, 0.05),
          },
        }}
        onClick={() => fileInputRef.current?.click()}
      >
        {selectedFile ? (
          <>
            <CheckCircle sx={{ fontSize: 48, color: 'success.main', mb: 2 }} />
            <Typography variant="h6">{selectedFile.name}</Typography>
            <Typography variant="body2" color="text.secondary">
              {(selectedFile.size / 1024).toFixed(1)} KB
            </Typography>
            <Button 
              variant="outlined" 
              size="small" 
              sx={{ mt: 2 }}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedFile(null);
              }}
            >
              Change File
            </Button>
          </>
        ) : (
          <>
            <UploadIcon sx={{ fontSize: 48, color: 'grey.400', mb: 2 }} />
            <Typography variant="h6">Drop your file here</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              or click to browse
            </Typography>
            <Chip label="Excel (.xlsx, .xls) or CSV" variant="outlined" />
          </>
        )}
      </Box>

      {/* Download Template Link */}
      <Box sx={{ mt: 2, textAlign: 'center' }}>
        <Button
          variant="text"
          size="small"
          startIcon={<ExportIcon />}
          onClick={handleDownloadTemplate}
          sx={{ textTransform: 'none' }}
        >
          Download {module === 'sales' ? 'Sales' : 'Purchases'} Template
        </Button>
      </Box>
      
      {error && (
        <Alert severity="error" sx={{ mt: 2 }}>
          {error}
        </Alert>
      )}
      
      {uploading && (
        <Box sx={{ mt: 3 }}>
          <Typography variant="body2" sx={{ mb: 1 }}>
            Uploading and processing...
          </Typography>
          <LinearProgress />
        </Box>
      )}
      
      {/* Import Settings Summary */}
      <Paper variant="outlined" sx={{ mt: 3, p: 2 }}>
        <Typography variant="subtitle2" sx={{ mb: 1 }}>Import Settings</Typography>
        <Grid container spacing={1}>
          <Grid item xs={4}>
            <Typography variant="caption" color="text.secondary">Module</Typography>
            <Typography variant="body2">{module === 'sales' ? 'Sales' : 'Purchases'}</Typography>
          </Grid>
          <Grid item xs={4}>
            <Typography variant="caption" color="text.secondary">Period</Typography>
            <Typography variant="body2">
              {periodType === 'month' ? returnPeriod : `${startDate?.toLocaleDateString()} - ${endDate?.toLocaleDateString()}`}
            </Typography>
          </Grid>
          <Grid item xs={4}>
            <Typography variant="caption" color="text.secondary">Mode</Typography>
            <Typography variant="body2">{importMode === 'strict' ? 'Strict' : 'Flexible'}</Typography>
          </Grid>
        </Grid>
      </Paper>
    </Box>
  );
  
  // Summary card component
  const SummaryCard = ({ category, count, taxable, variance }) => {
    const config = categoryConfig[category];
    const Icon = config.icon;
    
    return (
      <Card 
        variant="outlined"
        sx={{ 
          bgcolor: config.bgColor,
          cursor: 'pointer',
          transition: 'all 0.2s',
          border: tabCategories[activeTab] === category ? `2px solid` : undefined,
          borderColor: tabCategories[activeTab] === category ? `${config.color}.main` : undefined,
        }}
        onClick={() => setActiveTab(tabCategories.indexOf(category))}
      >
        <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
            <Icon color={config.color} fontSize="small" />
            <Typography variant="subtitle2">{config.label}</Typography>
          </Box>
          <Typography variant="h5" fontWeight={700}>{count || 0}</Typography>
          <Typography variant="caption" color="text.secondary">
            {formatCurrency(taxable || 0)}
          </Typography>
          {variance !== undefined && Math.abs(variance) > 0 && (
            <Chip 
              label={`±${formatCurrency(Math.abs(variance))}`}
              size="small"
              color={config.color}
              variant="outlined"
              sx={{ ml: 1 }}
            />
          )}
        </CardContent>
      </Card>
    );
  };
  
  // Step 3: Review
  const renderReviewStep = () => {
    const currentRecords = activeTab === 2 ? missingRecords : stagedRecords;
    const isSales = batchData?.module === 'sales';
    
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        {/* Column mapping warning — shown when imported file has unrecognised headers */}
        {columnWarning && (
          <Alert
            severity="warning"
            onClose={() => setColumnWarning(null)}
            sx={{ mx: 2, mt: 1, mb: 0, fontSize: '0.78rem' }}
          >
            <strong>Some columns were not recognised</strong> — the values for{' '}
            <strong>{columnWarning.missedFields.join(', ')}</strong> could not be read from your file,
            so those fields may appear blank or zero.
            {columnWarning.unrecognisedHeaders.length > 0 && (
              <> Unrecognised file headers: <em>{columnWarning.unrecognisedHeaders.slice(0, 8).join(', ')}</em>
              {columnWarning.unrecognisedHeaders.length > 8 ? ` …+${columnWarning.unrecognisedHeaders.length - 8} more` : ''}.
              </>
            )}{' '}
            Please check the file headers match the expected format (Invoice No, Invoice Date, Party Name, GSTIN, Taxable Value, IGST, CGST, SGST).
          </Alert>
        )}
        {/* Summary Cards */}
        <Box sx={{ p: 2, bgcolor: 'grey.50' }}>
          <Grid container spacing={2}>
            <Grid item xs={3}>
              <SummaryCard 
                category="matched"
                count={batchData?.matched_count || summaryByCategory.matched?.count}
                taxable={summaryByCategory.matched?.taxable}
              />
            </Grid>
            <Grid item xs={3}>
              <SummaryCard 
                category="conflict"
                count={batchData?.conflict_count || summaryByCategory.conflict?.count}
                taxable={summaryByCategory.conflict?.taxable}
                variance={summaryByCategory.conflict?.variance}
              />
            </Grid>
            <Grid item xs={3}>
              <SummaryCard 
                category="missing_in_upload"
                count={batchData?.missing_count}
                taxable={summaryByCategory.missing_in_upload?.taxable}
              />
            </Grid>
            <Grid item xs={3}>
              <SummaryCard 
                category="new"
                count={batchData?.new_count || summaryByCategory.new?.count}
                taxable={summaryByCategory.new?.taxable}
              />
            </Grid>
          </Grid>
        </Box>
        
        {/* Tabs */}
        <Tabs 
          value={activeTab} 
          onChange={(e, v) => { setActiveTab(v); setPage(0); setSelectedIds(new Set()); }}
          variant="fullWidth"
          sx={{ borderBottom: 1, borderColor: 'divider' }}
        >
          {Object.entries(categoryConfig).map(([key, config], idx) => (
            <Tab 
              key={key}
              label={
                <Badge 
                  badgeContent={
                    key === 'matched' ? batchData?.matched_count :
                    key === 'conflict' ? batchData?.conflict_count :
                    key === 'missing_in_upload' ? batchData?.missing_count :
                    batchData?.new_count
                  }
                  color={config.color}
                  max={9999}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <config.icon fontSize="small" />
                    {config.shortLabel}
                  </Box>
                </Badge>
              }
            />
          ))}
        </Tabs>
        
        {/* Toolbar */}
        <Box sx={{ p: 1, display: 'flex', alignItems: 'center', gap: 1, bgcolor: 'grey.50' }}>
          <TextField
            size="small"
            placeholder="Search..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            InputProps={{
              startAdornment: <SearchIcon fontSize="small" sx={{ mr: 0.5, color: 'grey.500' }} />,
            }}
            sx={{ width: 250 }}
          />
          
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={showOnlyIssues}
                onChange={(e) => setShowOnlyIssues(e.target.checked)}
              />
            }
            label={<Typography variant="body2">Issues Only</Typography>}
          />
          
          <Box sx={{ flex: 1 }} />
          
          {selectedIds.size > 0 && (
            <>
              <Chip 
                label={`${selectedIds.size} selected`}
                size="small"
                onDelete={() => setSelectedIds(new Set())}
              />
              <Button
                size="small"
                variant="contained"
                onClick={(e) => setBulkMenuAnchor(e.currentTarget)}
              >
                Bulk Action
              </Button>
            </>
          )}
          
          {activeTab === 1 && (
            <Button
              size="small"
              startIcon={<ExportIcon />}
              onClick={handleExportConflicts}
            >
              Export Conflicts
            </Button>
          )}
          
          <IconButton size="small" onClick={activeTab === 2 ? fetchMissingRecords : fetchStagedRecords}>
            <RefreshIcon />
          </IconButton>
        </Box>
        
        {/* Table */}
        <TableContainer sx={{ flex: 1, overflow: 'auto' }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox">
                  <Tooltip title="Click: select page → select all → clear">
                    <Checkbox
                      aria-label="Select page, then all, then clear"
                      indeterminate={selectedIds.size > 0 && selectedIds.size < totalRecords}
                      checked={totalRecords > 0 && selectedIds.size === totalRecords}
                      onChange={handleSelectAll}
                    />
                  </Tooltip>
                </TableCell>
                <TableCell>Row</TableCell>
                <TableCell>Invoice No</TableCell>
                <TableCell>{isSales ? 'Customer' : 'Supplier'}</TableCell>
                <TableCell>GSTIN</TableCell>
                <TableCell>Date</TableCell>
                <TableCell align="right">Taxable</TableCell>
                <TableCell align="right">IGST</TableCell>
                <TableCell align="right">CGST</TableCell>
                <TableCell align="right">SGST</TableCell>
                {activeTab === 1 && <TableCell align="right">Variance</TableCell>}
                {activeTab === 1 && <TableCell>Confidence</TableCell>}
                <TableCell>Status</TableCell>
                <TableCell>Decision</TableCell>
                <TableCell>Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={15} align="center" sx={{ py: 4 }}>
                    <CircularProgress size={32} />
                  </TableCell>
                </TableRow>
              ) : currentRecords.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={15} align="center" sx={{ py: 4 }}>
                    <Typography color="text.secondary">No records found</Typography>
                  </TableCell>
                </TableRow>
              ) : currentRecords.map((record) => (
                <TableRow 
                  key={record.id}
                  hover
                  selected={selectedIds.has(record.id)}
                  sx={{
                    bgcolor: record.is_duplicate_in_upload ? alpha(theme.palette.warning.main, 0.1) :
                             !record.is_valid ? alpha(theme.palette.error.main, 0.05) :
                             record.is_out_of_period ? alpha(theme.palette.info.main, 0.05) : undefined,
                  }}
                >
                  <TableCell padding="checkbox">
                    <Checkbox
                      checked={selectedIds.has(record.id)}
                      onChange={() => handleSelectRow(record.id)}
                    />
                  </TableCell>
                  <TableCell>{record.row_number || record.id}</TableCell>
                  <TableCell>
                    <Typography variant="body2" fontWeight={500}>
                      {record.invoice_number}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" noWrap sx={{ maxWidth: 120 }}>
                      {isSales ? record.customer_name : (record.supplier_name || record.party_name)}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="caption" sx={{ fontFamily: 'monospace' }}>
                      {isSales ? record.customer_gstin : (record.supplier_gstin || record.party_gstin)}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    {formatDisplayDate(record.book_date || record.invoice_date)}
                  </TableCell>
                  <TableCell align="right">{formatNumber(record.taxable_value)}</TableCell>
                  <TableCell align="right">{formatNumber(record.igst)}</TableCell>
                  <TableCell align="right">{formatNumber(record.cgst)}</TableCell>
                  <TableCell align="right">{formatNumber(record.sgst)}</TableCell>
                  {activeTab === 1 && (
                    <TableCell align="right">
                      {record.variance_total !== undefined && Math.abs(record.variance_total) > 0.01 && (
                        <Chip
                          label={formatNumber(record.variance_total)}
                          size="small"
                          color={record.variance_total > 0 ? 'error' : 'success'}
                          variant="outlined"
                        />
                      )}
                    </TableCell>
                  )}
                  {activeTab === 1 && (
                    <TableCell>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        <LinearProgress
                          variant="determinate"
                          value={record.match_confidence || 0}
                          sx={{ width: 50, height: 6, borderRadius: 1 }}
                          color={
                            record.match_confidence >= 95 ? 'success' :
                            record.match_confidence >= 80 ? 'warning' : 'error'
                          }
                        />
                        <Typography variant="caption">{record.match_confidence}%</Typography>
                      </Box>
                    </TableCell>
                  )}
                  <TableCell>
                    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                      {record.is_duplicate_in_upload && (
                        <Chip label="Duplicate" size="small" color="warning" variant="outlined" />
                      )}
                      {!record.is_valid && (
                        <Chip label="Invalid" size="small" color="error" variant="outlined" />
                      )}
                      {record.is_out_of_period && (
                        <Chip label="Out of Period" size="small" color="info" variant="outlined" />
                      )}
                    </Box>
                  </TableCell>
                  <TableCell>
                    <FormControl size="small" sx={{ minWidth: 120 }}>
                      <Select
                        value={record.decision || 'pending'}
                        onChange={(e) => handleUpdateDecision(record.id, e.target.value)}
                        size="small"
                      >
                        {(decisionOptions[currentCategory] || decisionOptions.new).map((opt) => (
                          <MenuItem key={opt.value} value={opt.value}>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                              {opt.icon && <opt.icon fontSize="small" />}
                              {opt.label}
                            </Box>
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  </TableCell>
                  <TableCell>
                    {activeTab === 1 && record.matched_existing_id && (
                      <IconButton
                        size="small"
                        onClick={() => {
                          setCompareRecord(record);
                          setCompareDialogOpen(true);
                        }}
                      >
                        <CompareIcon fontSize="small" />
                      </IconButton>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        
        {/* Pagination */}
        <TablePagination
          component="div"
          count={totalRecords}
          page={page}
          onPageChange={(e, p) => setPage(p)}
          rowsPerPage={rowsPerPage}
          onRowsPerPageChange={(e) => {
            setRowsPerPage(parseInt(e.target.value));
            setPage(0);
          }}
          rowsPerPageOptions={[10, 25, 50, 100]}
        />
        
        {/* Bulk Action Menu */}
        <Menu
          anchorEl={bulkMenuAnchor}
          open={Boolean(bulkMenuAnchor)}
          onClose={() => setBulkMenuAnchor(null)}
        >
          {(decisionOptions[currentCategory] || decisionOptions.new).map((opt) => (
            <MenuItem key={opt.value} onClick={() => handleBulkDecision(opt.value)}>
              <ListItemIcon>
                {opt.icon ? <opt.icon fontSize="small" /> : <CheckCircle fontSize="small" />}
              </ListItemIcon>
              <ListItemText>{opt.label}</ListItemText>
            </MenuItem>
          ))}
        </Menu>
      </Box>
    );
  };
  
  // Step 4: Apply
  const renderApplyStep = () => (
    <Box sx={{ p: 3 }}>
      {!applyResult ? (
        <>
          <Alert severity="info" sx={{ mb: 3 }}>
            <AlertTitle>Dry Run Preview</AlertTitle>
            Review what will happen when you apply this import
          </Alert>
          
          {dryRunData && (
            <Grid container spacing={3}>
              <Grid item xs={3}>
                <Card sx={{ bgcolor: alpha(theme.palette.success.main, 0.1) }}>
                  <CardContent>
                    <Typography variant="h4" color="success.main" fontWeight={700}>
                      {dryRunData.preview?.willInsert || 0}
                    </Typography>
                    <Typography variant="subtitle2" color="success.main">
                      Will Insert
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {formatCurrency(dryRunData.preview?.totals?.insert || 0)}
                    </Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={3}>
                <Card sx={{ bgcolor: alpha(theme.palette.warning.main, 0.1) }}>
                  <CardContent>
                    <Typography variant="h4" color="warning.main" fontWeight={700}>
                      {dryRunData.preview?.willUpdate || 0}
                    </Typography>
                    <Typography variant="subtitle2" color="warning.main">
                      Will Update
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {formatCurrency(dryRunData.preview?.totals?.update || 0)}
                    </Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={3}>
                <Card sx={{ bgcolor: alpha(theme.palette.grey[500], 0.1) }}>
                  <CardContent>
                    <Typography variant="h4" color="text.secondary" fontWeight={700}>
                      {dryRunData.preview?.willIgnore || 0}
                    </Typography>
                    <Typography variant="subtitle2" color="text.secondary">
                      Will Ignore
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {formatCurrency(dryRunData.preview?.totals?.ignore || 0)}
                    </Typography>
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={3}>
                <Card sx={{ bgcolor: alpha(theme.palette.secondary.main, 0.1) }}>
                  <CardContent>
                    <Typography variant="h4" color="secondary.main" fontWeight={700}>
                      {dryRunData.preview?.willFlag || 0}
                    </Typography>
                    <Typography variant="subtitle2" color="secondary.main">
                      Will Flag
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      For later review
                    </Typography>
                  </CardContent>
                </Card>
              </Grid>
            </Grid>
          )}
          
          <Divider sx={{ my: 3 }} />
          
          <Box sx={{ display: 'flex', justifyContent: 'center', gap: 2 }}>
            <Button
              variant="outlined"
              startIcon={<BackIcon />}
              onClick={() => setActiveStep(2)}
            >
              Back to Review
            </Button>
            <Button
              variant="contained"
              color="success"
              size="large"
              startIcon={applying ? <CircularProgress size={20} color="inherit" /> : <ApplyIcon />}
              onClick={handleApply}
              disabled={applying}
            >
              {applying ? 'Applying...' : 'Apply Import'}
            </Button>
          </Box>
        </>
      ) : (
        <Box sx={{ textAlign: 'center', py: 4 }}>
          <CheckCircle sx={{ fontSize: 72, color: 'success.main', mb: 2 }} />
          <Typography variant="h5" gutterBottom>Import Completed!</Typography>
          
          <Grid container spacing={2} sx={{ maxWidth: 500, mx: 'auto', mt: 3 }}>
            <Grid item xs={6}>
              <Paper variant="outlined" sx={{ p: 2 }}>
                <Typography variant="h4" color="success.main">{applyResult.inserted}</Typography>
                <Typography variant="body2">Records Inserted</Typography>
              </Paper>
            </Grid>
            <Grid item xs={6}>
              <Paper variant="outlined" sx={{ p: 2 }}>
                <Typography variant="h4" color="warning.main">{applyResult.updated}</Typography>
                <Typography variant="body2">Records Updated</Typography>
              </Paper>
            </Grid>
            <Grid item xs={6}>
              <Paper variant="outlined" sx={{ p: 2 }}>
                <Typography variant="h4" color="text.secondary">{applyResult.ignored}</Typography>
                <Typography variant="body2">Ignored</Typography>
              </Paper>
            </Grid>
            <Grid item xs={6}>
              <Paper variant="outlined" sx={{ p: 2 }}>
                <Typography variant="h4" color="secondary.main">{applyResult.flagged}</Typography>
                <Typography variant="body2">Flagged</Typography>
              </Paper>
            </Grid>
          </Grid>
          
          <Button
            variant="contained"
            sx={{ mt: 4 }}
            onClick={onClose}
          >
            Close
          </Button>
        </Box>
      )}
    </Box>
  );
  
  // Compare dialog for conflicts
  const renderCompareDialog = () => {
    if (!compareRecord) return null;
    
    const existing = compareRecord.existing_record || {};
    const isSales = batchData?.module === 'sales';
    
    const fields = isSales ? [
      { key: 'invoice_number', label: 'Invoice Number' },
      { key: 'customer_name', label: 'Customer Name' },
      { key: 'customer_gstin', label: 'Customer GSTIN' },
      { key: 'invoice_date', label: 'Invoice Date' },
      { key: 'book_date', label: 'Book Date' },
      { key: 'place_of_supply', label: 'Place of Supply' },
      { key: 'invoice_type', label: 'Invoice Type' },
      { key: 'taxable_value', label: 'Taxable Value', format: formatNumber },
      { key: 'igst', label: 'IGST', format: formatNumber },
      { key: 'cgst', label: 'CGST', format: formatNumber },
      { key: 'sgst', label: 'SGST', format: formatNumber },
      { key: 'cess', label: 'Cess', format: formatNumber },
      { key: 'rate', label: 'Tax Rate' },
    ] : [
      { key: 'invoice_number', label: 'Invoice Number' },
      { key: 'supplier_name', label: 'Supplier Name' },
      { key: 'supplier_gstin', label: 'Supplier GSTIN' },
      { key: 'invoice_date', label: 'Invoice Date' },
      { key: 'book_voucher_date', label: 'Voucher Date' },
      { key: 'place_of_supply', label: 'Place of Supply' },
      { key: 'taxable_value', label: 'Taxable Value', format: formatNumber },
      { key: 'igst', label: 'IGST', format: formatNumber },
      { key: 'cgst', label: 'CGST', format: formatNumber },
      { key: 'sgst', label: 'SGST', format: formatNumber },
      { key: 'itc_eligible', label: 'ITC Eligible' },
    ];
    
    return (
      <Dialog open={compareDialogOpen} onClose={() => setCompareDialogOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <CompareIcon color="warning" />
            Compare Records
            <Chip 
              label={`${compareRecord.match_confidence}% match`}
              size="small"
              color={compareRecord.match_confidence >= 90 ? 'success' : 'warning'}
            />
          </Box>
        </DialogTitle>
        <DialogContent dividers>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 600 }}>Field</TableCell>
                  <TableCell sx={{ fontWeight: 600, bgcolor: alpha(theme.palette.primary.main, 0.05) }}>
                    Uploaded
                  </TableCell>
                  <TableCell sx={{ fontWeight: 600, bgcolor: alpha(theme.palette.info.main, 0.05) }}>
                    Existing
                  </TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>Variance</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {fields.map((field) => {
                  const uploadedVal = compareRecord[field.key];
                  const existingVal = existing[field.key];
                  const formatFn = field.format || ((v) => v ?? '-');
                  const isDifferent = String(uploadedVal) !== String(existingVal);
                  
                  let variance = null;
                  if (typeof uploadedVal === 'number' && typeof existingVal === 'number') {
                    variance = uploadedVal - existingVal;
                  }
                  
                  return (
                    <TableRow 
                      key={field.key}
                      sx={{ bgcolor: isDifferent ? alpha(theme.palette.warning.main, 0.05) : undefined }}
                    >
                      <TableCell>{field.label}</TableCell>
                      <TableCell sx={{ fontWeight: isDifferent ? 600 : 400 }}>
                        {formatFn(uploadedVal)}
                      </TableCell>
                      <TableCell>
                        {formatFn(existingVal)}
                      </TableCell>
                      <TableCell>
                        {variance !== null && variance !== 0 && (
                          <Chip
                            label={variance > 0 ? `+${formatNumber(variance)}` : formatNumber(variance)}
                            size="small"
                            color={variance > 0 ? 'error' : 'success'}
                            variant="outlined"
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCompareDialogOpen(false)}>Close</Button>
          <Button 
            variant="contained" 
            color="success"
            onClick={() => {
              handleUpdateDecision(compareRecord.id, 'accept_uploaded');
              setCompareDialogOpen(false);
            }}
          >
            Accept Uploaded
          </Button>
          <Button 
            variant="outlined"
            onClick={() => {
              handleUpdateDecision(compareRecord.id, 'keep_existing');
              setCompareDialogOpen(false);
            }}
          >
            Keep Existing
          </Button>
        </DialogActions>
      </Dialog>
    );
  };
  
  // ========== MAIN RENDER ==========
  return (
    <Dialog 
      open={open} 
      onClose={onClose} 
      maxWidth="xl" 
      fullWidth
      PaperProps={{
        sx: { height: '90vh', maxHeight: 800 }
      }}
    >
      <DialogTitle sx={{ borderBottom: 1, borderColor: 'divider', pb: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <UploadIcon color="primary" />
            <Typography variant="h6">Smart Import - Books {module === 'sales' ? 'Sales' : 'Purchases'}</Typography>
            {batchData?.batch_code && (
              <Chip label={batchData.batch_code} size="small" variant="outlined" />
            )}
          </Box>
          <IconButton onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </Box>
        
        <Stepper activeStep={activeStep} sx={{ mt: 2 }}>
          {steps.map((label, index) => (
            <Step key={label} completed={index < activeStep}>
              <StepLabel>{label}</StepLabel>
            </Step>
          ))}
        </Stepper>
      </DialogTitle>
      
      <DialogContent sx={{ p: 0, display: 'flex', flexDirection: 'column' }}>
        {activeStep === 0 && renderSetupStep()}
        {activeStep === 1 && renderUploadStep()}
        {activeStep === 2 && renderReviewStep()}
        {activeStep === 3 && renderApplyStep()}
      </DialogContent>
      
      {activeStep < 3 && !applyResult && (
        <DialogActions sx={{ borderTop: 1, borderColor: 'divider', p: 2 }}>
          <Button
            onClick={handleBack}
            disabled={activeStep === 0 || uploading}
            startIcon={<BackIcon />}
          >
            Back
          </Button>
          <Box sx={{ flex: 1 }} />
          <Button onClick={onClose} disabled={uploading}>
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={handleNext}
            disabled={!canProceed() || uploading || loading}
            endIcon={
              uploading || loading ? <CircularProgress size={20} color="inherit" /> :
              activeStep === 2 ? <PreviewIcon /> : <NextIcon />
            }
          >
            {activeStep === 1 ? 'Upload & Stage' :
             activeStep === 2 ? 'Preview & Apply' : 'Next'}
          </Button>
        </DialogActions>
      )}
      
      {renderCompareDialog()}
    </Dialog>
  );
};

// Required for DatePicker
const CheckCircle = MatchedIcon;

export default BooksImportWizard;
