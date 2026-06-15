import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  IconButton,
  MenuItem,
  Paper,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  CheckCircle as CheckCircleIcon,
  Close as CloseIcon,
  CloudDownload as CloudDownloadIcon,
  Refresh as RefreshIcon,
  WarningAmber as WarningIcon,
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import { portalImportAPI } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';

const RETURN_TYPE_LABELS = {
  GSTR1: 'GSTR-1',
  GSTR2B: 'GSTR-2B',
  GSTR3B: 'GSTR-3B',
  EINVOICE: 'E-Invoice',
};

const formatBytes = (bytes) => {
  const size = Number(bytes || 0);
  if (!size) return '0 KB';
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

const formatDateTime = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const formatReturnPeriod = (returnPeriod) => {
  const text = String(returnPeriod || '').trim();
  if (!/^\d{6}$/.test(text)) return text || 'Detected from file';
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthIndex = Number(text.slice(0, 2)) - 1;
  return `${monthNames[monthIndex] || text.slice(0, 2)} ${text.slice(2)}`;
};

const formatAmount = (value) => {
  const amount = Number(value || 0);
  return amount.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

const getApiMessage = (error, fallback) =>
  error?.response?.data?.message || error?.message || fallback;

const SummaryTile = ({ label, value, color = 'text.primary' }) => (
  <Paper
    variant="outlined"
    sx={{
      p: 1.25,
      borderRadius: 2,
      minWidth: 120,
      flex: '1 1 120px',
      bgcolor: 'background.paper',
    }}
  >
    <Typography variant="caption" color="text.secondary" display="block">
      {label}
    </Typography>
    <Typography variant="h6" color={color} fontWeight={800} lineHeight={1.2}>
      {value}
    </Typography>
  </Paper>
);

const PortalImportDialog = ({ open, onClose, returnType, title, onSuccess }) => {
  const {
    selectedClient,
    selectedGstin,
    selectedFinancialYear,
    selectedReturnPeriod,
    selectReturnPeriod,
  } = useWorkspace();

  const [files, setFiles] = useState([]);
  const [selectedFilePath, setSelectedFilePath] = useState('');
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [preview, setPreview] = useState(null);
  const [applying, setApplying] = useState(false);
  const [replacePeriod, setReplacePeriod] = useState(false);

  const normalizedReturnType = String(returnType || '').toUpperCase();
  const returnLabel = RETURN_TYPE_LABELS[normalizedReturnType] || title || normalizedReturnType;
  const financialYearLabel = selectedFinancialYear?.name || selectedFinancialYear?.year_name || '-';
  const selectedFile = useMemo(
    () => files.find((file) => file.filePath === selectedFilePath) || null,
    [files, selectedFilePath]
  );
  const summary = preview?.summary || {};
  const canReplace = normalizedReturnType !== 'GSTR3B'
    && (summary.duplicates > 0 || summary.mismatches > 0 || summary.existingOnly > 0);

  const requestPayload = useCallback((filePath) => ({
    clientId: selectedClient?.id,
    financialYearId: selectedFinancialYear?.id,
    gstinId: selectedGstin?.id || selectedGstin?.gstin_id,
    returnType: normalizedReturnType,
    returnPeriod: selectedReturnPeriod || '',
    filePath,
  }), [
    normalizedReturnType,
    selectedClient?.id,
    selectedFinancialYear?.id,
    selectedGstin?.gstin_id,
    selectedGstin?.id,
    selectedReturnPeriod,
  ]);

  const loadFiles = useCallback(async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || !normalizedReturnType) {
      setFiles([]);
      setSelectedFilePath('');
      setPreview(null);
      return;
    }

    try {
      setLoadingFiles(true);
      setPreview(null);
      const response = await portalImportAPI.listFiles({
        clientId: selectedClient.id,
        financialYearId: selectedFinancialYear.id,
        gstinId: selectedGstin?.id || selectedGstin?.gstin_id,
        returnType: normalizedReturnType,
        returnPeriod: selectedReturnPeriod || '',
      });
      const nextFiles = response.data?.data?.files || [];
      const preferred = response.data?.data?.preferred || nextFiles[0] || null;
      setFiles(nextFiles);
      setSelectedFilePath(preferred?.filePath || '');
      setReplacePeriod(false);
    } catch (error) {
      setFiles([]);
      setSelectedFilePath('');
      toast.error(getApiMessage(error, 'Failed to list GST Portal files'));
    } finally {
      setLoadingFiles(false);
    }
  }, [
    normalizedReturnType,
    selectedClient?.id,
    selectedFinancialYear?.id,
    selectedGstin?.gstin_id,
    selectedGstin?.id,
    selectedReturnPeriod,
  ]);

  const previewFile = useCallback(async (filePath) => {
    if (!filePath) {
      setPreview(null);
      return;
    }

    try {
      setPreviewLoading(true);
      setPreview(null);
      const response = await portalImportAPI.preview(requestPayload(filePath));
      setPreview(response.data?.data || null);
      setReplacePeriod(false);
    } catch (error) {
      setPreview(null);
      toast.error(getApiMessage(error, 'Failed to preview GST Portal file'));
    } finally {
      setPreviewLoading(false);
    }
  }, [requestPayload]);

  useEffect(() => {
    if (!open) {
      setFiles([]);
      setSelectedFilePath('');
      setPreview(null);
      setReplacePeriod(false);
      return;
    }
    loadFiles();
  }, [loadFiles, open]);

  useEffect(() => {
    if (open && selectedFilePath) {
      previewFile(selectedFilePath);
    }
  }, [open, previewFile, selectedFilePath]);

  useEffect(() => {
    if (!canReplace) setReplacePeriod(false);
  }, [canReplace]);

  const handleApply = async () => {
    if (!selectedFilePath || !preview?.canApply) return;

    try {
      setApplying(true);
      const response = await portalImportAPI.apply({
        ...requestPayload(selectedFilePath),
        applyMode: replacePeriod ? 'replace_period' : 'merge',
      });
      const result = response.data?.data || {};
      toast.success(response.data?.message || `${returnLabel} imported from GST Portal`);
      if (result.returnPeriod && result.returnPeriod !== selectedReturnPeriod) {
        selectReturnPeriod(result.returnPeriod);
      }
      onSuccess?.(result);
      onClose();
    } catch (error) {
      toast.error(getApiMessage(error, 'Failed to import GST Portal file'));
    } finally {
      setApplying(false);
    }
  };

  const missingContext = !selectedClient?.id || !selectedFinancialYear?.id;
  const importDisabled = applying || previewLoading || !preview?.canApply || !selectedFilePath;
  const totals = summary.totals;

  return (
    <Dialog open={open} onClose={applying ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <CloudDownloadIcon color="primary" />
          <Box>
            <Typography variant="h6" fontWeight={800}>
              Import {returnLabel} from GST Portal
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {selectedClient?.name || 'No client'} · FY {financialYearLabel} · {formatReturnPeriod(selectedReturnPeriod)}
            </Typography>
          </Box>
        </Box>
        <Tooltip title="Close">
          <span>
            <IconButton onClick={onClose} disabled={applying} size="small">
              <CloseIcon />
            </IconButton>
          </span>
        </Tooltip>
      </DialogTitle>

      <DialogContent dividers sx={{ p: 2.5 }}>
        {missingContext ? (
          <Alert severity="info">
            Select a client and financial year before importing downloaded GST Portal data.
          </Alert>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
              <TextField
                select
                fullWidth
                size="small"
                label="Downloaded portal file"
                value={selectedFilePath}
                onChange={(event) => setSelectedFilePath(event.target.value)}
                disabled={loadingFiles || files.length === 0}
                helperText={files.length ? 'Latest matching file is selected by default. Older files can be selected here.' : 'No matching GST Portal download was found.'}
              >
                {files.map((file) => (
                  <MenuItem key={file.filePath} value={file.filePath}>
                    <Box sx={{ minWidth: 0, width: '100%' }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
                        <Typography variant="body2" noWrap sx={{ flex: 1 }}>
                          {file.fileName}
                        </Typography>
                        {file.isPreferred && <Chip size="small" color="primary" label="Preferred" />}
                        {file.isLatestForPeriod && !file.isPreferred && <Chip size="small" label="Latest" />}
                      </Box>
                      <Typography variant="caption" color="text.secondary" noWrap display="block">
                        {formatReturnPeriod(file.inferredReturnPeriod)} · {formatBytes(file.size)} · {formatDateTime(file.modifiedAt)}
                      </Typography>
                    </Box>
                  </MenuItem>
                ))}
              </TextField>
              <Tooltip title="Refresh files">
                <span>
                  <IconButton onClick={loadFiles} disabled={loadingFiles || applying}>
                    {loadingFiles ? <CircularProgress size={20} /> : <RefreshIcon />}
                  </IconButton>
                </span>
              </Tooltip>
            </Box>

            {selectedFile && (
              <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, bgcolor: 'grey.50' }}>
                <Typography variant="subtitle2" fontWeight={800} gutterBottom>
                  Selected File
                </Typography>
                <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>
                  {selectedFile.filePath}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Modified {formatDateTime(selectedFile.modifiedAt)} · {formatBytes(selectedFile.size)}
                </Typography>
              </Paper>
            )}

            {loadingFiles && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 2 }}>
                <CircularProgress size={20} />
                <Typography variant="body2" color="text.secondary">Scanning GST Portal downloads...</Typography>
              </Box>
            )}

            {!loadingFiles && files.length === 0 && (
              <Alert severity="warning">
                No downloaded {returnLabel} files were found for the selected financial year/GSTIN. Fetch the data in the GST Portal module first, then refresh this dialog.
              </Alert>
            )}

            {previewLoading && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 2 }}>
                <CircularProgress size={20} />
                <Typography variant="body2" color="text.secondary">Reading and comparing portal file...</Typography>
              </Box>
            )}

            {preview && !previewLoading && (
              <>
                <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                  <SummaryTile label="Portal Rows" value={summary.totalRecords || 0} />
                  <SummaryTile label="New" value={summary.newRecords || 0} color="success.main" />
                  <SummaryTile label="Duplicates" value={summary.duplicates || 0} color="text.secondary" />
                  <SummaryTile label="Mismatches" value={summary.mismatches || 0} color="warning.main" />
                  <SummaryTile label="Existing Missing" value={summary.existingOnly || 0} color="error.main" />
                </Box>

                <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', mb: 1 }}>
                    <Chip size="small" label={`GSTIN ${preview.detected?.gstin || '-'}`} />
                    <Chip size="small" label={`Period ${preview.detected?.periodLabel || formatReturnPeriod(preview.detected?.returnPeriod)}`} />
                    <Chip size="small" label={preview.detected?.sourceFormat || preview.file?.format || '-'} />
                    {summary.isFrozen && <Chip size="small" color="error" label="Frozen" />}
                  </Box>
                  {totals && (
                    <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
                      <Typography variant="caption" color="text.secondary">Taxable: {formatAmount(totals.taxable)}</Typography>
                      <Typography variant="caption" color="text.secondary">IGST: {formatAmount(totals.igst)}</Typography>
                      <Typography variant="caption" color="text.secondary">CGST: {formatAmount(totals.cgst)}</Typography>
                      <Typography variant="caption" color="text.secondary">SGST: {formatAmount(totals.sgst)}</Typography>
                      <Typography variant="caption" color="text.secondary">Cess: {formatAmount(totals.cess)}</Typography>
                    </Box>
                  )}
                </Paper>

                {preview.warning && (
                  <Alert severity={summary.isFrozen ? 'error' : 'warning'} icon={<WarningIcon />}>
                    {preview.warning}
                  </Alert>
                )}

                {canReplace && (
                  <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, borderColor: replacePeriod ? 'warning.main' : 'divider' }}>
                    <FormControlLabel
                      control={
                        <Checkbox
                          checked={replacePeriod}
                          onChange={(event) => setReplacePeriod(event.target.checked)}
                        />
                      }
                      label="Replace selected period with this portal file"
                    />
                    <Typography variant="caption" color="text.secondary" display="block">
                      Merge imports only new rows and skips mismatches. Replace deletes current rows for this GSTIN/period and imports the selected portal file.
                    </Typography>
                  </Paper>
                )}

                {!summary.isFrozen && !canReplace && (
                  <Alert severity="success" icon={<CheckCircleIcon />}>
                    Merge import is ready. Exact duplicates will be skipped and new rows will be added.
                  </Alert>
                )}
              </>
            )}
          </Box>
        )}
      </DialogContent>

      <DialogActions sx={{ p: 2, gap: 1 }}>
        <Button onClick={onClose} disabled={applying}>
          Cancel
        </Button>
        <Divider orientation="vertical" flexItem />
        <Button
          variant="contained"
          onClick={handleApply}
          disabled={importDisabled || missingContext}
          startIcon={applying ? <CircularProgress size={16} color="inherit" /> : <CloudDownloadIcon />}
          color={replacePeriod ? 'warning' : 'primary'}
        >
          {replacePeriod ? 'Replace Period' : 'Import New Rows'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default PortalImportDialog;
