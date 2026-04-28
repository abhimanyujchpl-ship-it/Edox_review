import React, { useState, useEffect } from 'react';
import {
  Box,
  Paper,
  Typography,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Chip,
  IconButton,
  Button,
  TextField,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Alert,
  CircularProgress,
  Tooltip,
  Grid,
  Card,
  CardContent,
  TablePagination,
} from '@mui/material';
import {
  Visibility as ViewIcon,
  Delete as DeleteIcon,
  Download as DownloadIcon,
  CheckCircle as SuccessIcon,
  Error as ErrorIcon,
  Warning as WarningIcon,
  Refresh as RefreshIcon,
  CloudUpload as UploadIcon,
} from '@mui/icons-material';
import { useWorkspace } from '../context/WorkspaceContext';
import api from '../services/api';
import toast from 'react-hot-toast';
import { useVirtualRows } from '../components/common/useVirtualRows';
import { formatDisplayDate } from '../utils/formatDate';

function UploadsList() {
  const { selectedClient } = useWorkspace();
  const [loading, setLoading] = useState(false);
  const [uploads, setUploads] = useState([]);
  const [uploadDetails, setUploadDetails] = useState(null);
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [statusSummary, setStatusSummary] = useState({ total: 0, processed: 0, error: 0, not_processed: 0 });
  const [totalCount, setTotalCount] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [uploadTypeFilter, setUploadTypeFilter] = useState('all');
  const [fileTypeFilter, setFileTypeFilter] = useState('all');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);

  useEffect(() => {
    if (selectedClient?.id) {
      loadUploads();
    }
  }, [selectedClient?.id]);

  useEffect(() => {
    setPage(0);
  }, [selectedClient?.id]);

  useEffect(() => {
    if (!selectedClient?.id) return;
    const t = setTimeout(() => {
      loadUploads();
    }, 300);
    return () => clearTimeout(t);
  }, [selectedClient?.id, search, statusFilter, uploadTypeFilter, fileTypeFilter, page, pageSize]);

  const loadUploads = async () => {
    setLoading(true);
    try {
      const params = {
        page: page + 1,
        pageSize,
        statusCategory: statusFilter !== 'all' ? statusFilter : undefined,
        uploadType: uploadTypeFilter !== 'all' ? uploadTypeFilter : undefined,
        fileType: fileTypeFilter !== 'all' ? fileTypeFilter : undefined,
        search: search.trim() || undefined,
      };
      const res = await api.get(`/uploads/client/${selectedClient.id}`, { params });
      if (res.data.success) {
        setUploads(res.data.data.uploads || []);
        setStatusSummary(res.data.data.summary || { total: 0, processed: 0, error: 0, not_processed: 0 });
        setTotalCount(res.data.data.pagination?.total || 0);
      }
    } catch (error) {
      console.error('Load uploads error:', error);
      toast.error('Failed to load uploads');
    } finally {
      setLoading(false);
    }
  };

  const handleViewDetails = async (uploadId) => {
    try {
      const res = await api.get(`/uploads/${uploadId}`);
      if (res.data.success) {
        setUploadDetails(res.data.data);
      }
    } catch (error) {
      console.error('Load upload details error:', error);
      toast.error('Failed to load upload details');
    }
  };

  const handleDelete = async (uploadId) => {
    try {
      await api.delete(`/uploads/${uploadId}`);
      setDeleteConfirm(null);
      loadUploads();
    } catch (error) {
      console.error('Delete upload error:', error);
      toast.error('Failed to delete upload');
    }
  };

  const getStatusCategory = (status, upload) => {
    const raw = (status || '').toLowerCase();
    if (['error', 'rejected', 'failed'].includes(raw)) return 'error';
    if (['processing', 'pending', 'not_processed'].includes(raw)) return 'not_processed';
    if (['partial', 'overwritten'].includes(raw)) return 'processed';
    if (['processed', 'imported', 'completed', 'success'].includes(raw)) return 'processed';
    if ((upload?.records_failed || upload?.error_count || 0) > 0) return 'processed';
    return 'not_processed';
  };

  const getStatusChip = (upload) => {
    const category = getStatusCategory(upload.status, upload);
    const hasErrors = (upload.records_failed || upload.error_count || 0) > 0;
    const config = {
      processed: { color: hasErrors ? 'warning' : 'success', icon: hasErrors ? <WarningIcon fontSize="small" /> : <SuccessIcon fontSize="small" />, label: 'Processed' },
      error: { color: 'error', icon: <ErrorIcon fontSize="small" />, label: 'Error' },
      not_processed: { color: 'default', icon: null, label: 'Not Processed' },
    };
    const pick = config[category] || config.not_processed;
    return (
      <Chip size="small" color={pick.color} icon={pick.icon} label={pick.label} />
    );
  };

  const getUploadTypeLabel = (dataType) => {
    const labels = {
      gstr1: 'GSTR-1',
      gstr2b: 'GSTR-2B',
      gstr3b: 'GSTR-3B',
      einvoice: 'E-Invoice',
      books_sales: 'Books Sales',
      books_purchases: 'Books Purchases',
    };
    return labels[dataType] || dataType || '-';
  };

  const getFileTypeLabel = (upload) => {
    const extFromName = (name) => {
      const idx = name?.lastIndexOf('.') ?? -1;
      return idx >= 0 ? name.slice(idx + 1).toUpperCase() : '';
    };
    return (upload.file_type || extFromName(upload.original_filename) || extFromName(upload.file_name) || '-').toUpperCase();
  };

  const formatFileSize = (bytes) => {
    if (!bytes || Number.isNaN(bytes)) return '-';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const getReturnPeriodParts = (period) => {
    if (!period) return { month: '-', year: '-' };
    const p = String(period).trim();
    let month = '';
    let year = '';
    if (/^\d{6}$/.test(p)) {
      month = p.slice(0, 2);
      year = p.slice(2);
    } else if (/^\d{4}-\d{2}$/.test(p)) {
      year = p.slice(0, 4);
      month = p.slice(5, 7);
    } else if (/^\d{8}$/.test(p)) {
      year = p.slice(0, 4);
      month = p.slice(4, 6);
    }
    const monthNames = {
      '01': 'Jan', '02': 'Feb', '03': 'Mar', '04': 'Apr', '05': 'May', '06': 'Jun',
      '07': 'Jul', '08': 'Aug', '09': 'Sep', '10': 'Oct', '11': 'Nov', '12': 'Dec',
    };
    return {
      month: monthNames[month] || '-',
      year: year || '-',
    };
  };

  const formatDate = (date) => {
    if (!date) return '-';
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return '-';
    return `${formatDisplayDate(d)} ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
  };

  const handleDownload = async (upload) => {
    try {
      const res = await api.get(`/uploads/${upload.id}/download`, { responseType: 'blob' });
      const blobUrl = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      const fileName = upload.original_filename || upload.file_name || `upload-${upload.id}`;
      link.href = blobUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (error) {
      console.error('Download error:', error);
      toast.error('Download failed');
    }
  };

  const detailUpload = uploadDetails?.upload || null;
  const detailPeriod = getReturnPeriodParts(detailUpload?.return_period);
  const uploadRowHeight = 36;
  const {
    containerRef: uploadsContainerRef,
    onScroll: onUploadsScroll,
    visibleRows: visibleUploads,
    topSpacerHeight: uploadsTopSpacer,
    bottomSpacerHeight: uploadsBottomSpacer,
  } = useVirtualRows(uploads, { rowHeight: uploadRowHeight, overscan: 8 });

  if (!selectedClient) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="warning">
          Please select a client to view upload history.
        </Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 3 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3 }}>
        <Typography variant="h4">Uploaded</Typography>
        <Button
          variant="outlined"
          startIcon={<RefreshIcon />}
          onClick={loadUploads}
        >
          Refresh
        </Button>
      </Box>

      <Paper sx={{ p: 2, mb: 3, borderRadius: 3 }}>
        <Grid container spacing={2} alignItems="center">
          <Grid item xs={12} md={4}>
            <TextField
              fullWidth
              size="small"
              label="Search uploads"
              placeholder="File name, user, type..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
            />
          </Grid>
          <Grid item xs={12} sm={6} md={2}>
            <FormControl fullWidth size="small">
              <InputLabel>Status</InputLabel>
              <Select
                label="Status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(0);
                }}
              >
                <MenuItem value="all">All</MenuItem>
                <MenuItem value="processed">Processed</MenuItem>
                <MenuItem value="error">Error</MenuItem>
                <MenuItem value="not_processed">Not Processed</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={6} md={3}>
            <FormControl fullWidth size="small">
              <InputLabel>Upload Type</InputLabel>
              <Select
                label="Upload Type"
                value={uploadTypeFilter}
                onChange={(e) => {
                  setUploadTypeFilter(e.target.value);
                  setPage(0);
                }}
              >
                <MenuItem value="all">All</MenuItem>
                <MenuItem value="gstr1">GSTR-1</MenuItem>
                <MenuItem value="gstr2b">GSTR-2B</MenuItem>
                <MenuItem value="gstr3b">GSTR-3B</MenuItem>
                <MenuItem value="einvoice">E-Invoice</MenuItem>
                <MenuItem value="books_sales">Books Sales</MenuItem>
                <MenuItem value="books_purchases">Books Purchases</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={6} md={2}>
            <FormControl fullWidth size="small">
              <InputLabel>File Type</InputLabel>
              <Select
                label="File Type"
                value={fileTypeFilter}
                onChange={(e) => {
                  setFileTypeFilter(e.target.value);
                  setPage(0);
                }}
              >
                <MenuItem value="all">All</MenuItem>
                <MenuItem value="xlsx">XLSX</MenuItem>
                <MenuItem value="xls">XLS</MenuItem>
                <MenuItem value="csv">CSV</MenuItem>
                <MenuItem value="json">JSON</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} md={1}>
            <Button
              fullWidth
              variant="outlined"
              onClick={() => {
                setSearch('');
                setStatusFilter('all');
                setUploadTypeFilter('all');
                setFileTypeFilter('all');
                setPage(0);
              }}
            >
              Clear
            </Button>
          </Grid>
        </Grid>
      </Paper>

      {/* Summary Cards */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid item xs={6} md={3}>
          <Card>
            <CardContent sx={{ textAlign: 'center' }}>
              <Typography color="textSecondary" gutterBottom>Total</Typography>
              <Typography variant="h4">{statusSummary.total}</Typography>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={6} md={3}>
          <Card sx={{ bgcolor: 'success.light' }}>
            <CardContent sx={{ textAlign: 'center' }}>
              <Typography color="textSecondary" gutterBottom>Processed</Typography>
              <Typography variant="h4">{statusSummary.processed}</Typography>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={6} md={3}>
          <Card sx={{ bgcolor: 'error.light' }}>
            <CardContent sx={{ textAlign: 'center' }}>
              <Typography color="textSecondary" gutterBottom>Error</Typography>
              <Typography variant="h4">{statusSummary.error}</Typography>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={6} md={3}>
          <Card sx={{ bgcolor: 'info.light' }}>
            <CardContent sx={{ textAlign: 'center' }}>
              <Typography color="textSecondary" gutterBottom>Not Processed</Typography>
              <Typography variant="h4">{statusSummary.not_processed}</Typography>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
          <CircularProgress />
        </Box>
      ) : uploads.length === 0 ? (
        <Paper sx={{ p: 4, textAlign: 'center' }}>
          <UploadIcon sx={{ fontSize: 64, color: 'grey.400', mb: 2 }} />
          <Typography variant="h6" color="textSecondary">
            {search || statusFilter !== 'all' || uploadTypeFilter !== 'all' || fileTypeFilter !== 'all'
              ? 'No uploads match the current filters'
              : 'No uploads yet'}
          </Typography>
          <Typography variant="body2" color="textSecondary">
            {search || statusFilter !== 'all' || uploadTypeFilter !== 'all' || fileTypeFilter !== 'all'
              ? 'Try clearing filters to see more results.'
              : 'Upload Excel files from the Import sections to see them here.'}
          </Typography>
        </Paper>
      ) : (
        <Box>
          <TableContainer
            component={Paper}
            sx={{ maxHeight: 560, overflow: 'auto' }}
            ref={uploadsContainerRef}
            onScroll={onUploadsScroll}
          >
            <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>File Name</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>Client</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>GSTIN</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>FY</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>Month</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>Year</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>Upload Type</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>File Type</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>Uploaded By</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>Uploaded At</TableCell>
                <TableCell align="center" sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>Records</TableCell>
                <TableCell align="center" sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>Errors</TableCell>
                <TableCell align="center" sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>Status</TableCell>
                <TableCell align="center" sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {uploadsTopSpacer > 0 && (
                <TableRow>
                  <TableCell colSpan={14} sx={{ p: 0, height: uploadsTopSpacer, borderBottom: 'none' }} />
                </TableRow>
              )}
              {visibleUploads.map((upload) => (
                <TableRow key={upload.id} hover sx={{ height: uploadRowHeight }}>
                  <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1 }}>
                    <Typography
                      variant="body2"
                      fontWeight="bold"
                      noWrap
                      sx={{ fontSize: '0.75rem' }}
                      title={upload.original_filename || upload.file_name}
                    >
                      {upload.original_filename || upload.file_name}
                    </Typography>
                    <Typography variant="caption" color="textSecondary" noWrap sx={{ fontSize: '0.65rem' }}>
                      {formatFileSize(upload.file_size)}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>{upload.client_name || selectedClient?.name || '-'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>{upload.client_gstin || selectedClient?.gstin || '-'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>{upload.financial_year_name || '-'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>{getReturnPeriodParts(upload.return_period).month}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>{getReturnPeriodParts(upload.return_period).year}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>{getUploadTypeLabel(upload.upload_type || upload.data_type)}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>{getFileTypeLabel(upload)}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>{upload.uploaded_by_name || '-'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1, fontSize: '0.75rem' }}>{formatDate(upload.created_at)}</TableCell>
                  <TableCell align="center" sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1 }}>
                    <Chip
                      size="small"
                      label={upload.records_processed ?? ((upload.records_success || 0) + (upload.records_failed || 0))}
                      color="primary"
                      variant="outlined"
                    />
                  </TableCell>
                  <TableCell align="center" sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1 }}>
                    {(upload.records_failed || upload.error_count || 0) > 0 ? (
                      <Chip
                        size="small"
                        label={upload.records_failed || upload.error_count}
                        color="error"
                      />
                    ) : '-'}
                  </TableCell>
                  <TableCell align="center" sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1 }}>
                    {getStatusChip(upload)}
                  </TableCell>
                  <TableCell align="center" sx={{ whiteSpace: 'nowrap', py: 0.5, px: 1 }}>
                    <Tooltip title="View Details">
                      <IconButton 
                        size="small" 
                        onClick={() => handleViewDetails(upload.id)}
                      >
                        <ViewIcon />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Download">
                      <IconButton
                        size="small"
                        onClick={() => handleDownload(upload)}
                      >
                        <DownloadIcon />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Delete">
                      <IconButton 
                        size="small" 
                        color="error"
                        onClick={() => setDeleteConfirm(upload)}
                      >
                        <DeleteIcon />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
              {uploadsBottomSpacer > 0 && (
                <TableRow>
                  <TableCell colSpan={14} sx={{ p: 0, height: uploadsBottomSpacer, borderBottom: 'none' }} />
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
          <TablePagination
            component="div"
            count={totalCount}
            page={page}
            onPageChange={(event, newPage) => setPage(newPage)}
            rowsPerPage={pageSize}
            onRowsPerPageChange={(event) => {
              setPageSize(parseInt(event.target.value, 10));
              setPage(0);
            }}
            rowsPerPageOptions={[10, 25, 50, 100]}
          />
        </Box>
      )}

      {/* Upload Details Dialog */}
      <Dialog 
        open={!!uploadDetails} 
        onClose={() => {
          setUploadDetails(null);
        }}
        maxWidth="md"
        fullWidth
      >
        <DialogTitle>Upload Details</DialogTitle>
        <DialogContent>
          {uploadDetails && (
            <Box>
              <Grid container spacing={2} sx={{ mb: 3 }}>
                <Grid item xs={12} md={6}>
                  <Typography variant="body2" color="textSecondary">File Name</Typography>
                  <Typography variant="body1" fontWeight="bold">
                    {detailUpload?.original_filename || detailUpload?.file_name}
                  </Typography>
                </Grid>
                <Grid item xs={6} md={3}>
                  <Typography variant="body2" color="textSecondary">File Type</Typography>
                  <Typography variant="body1">{getFileTypeLabel(detailUpload || {})}</Typography>
                </Grid>
                <Grid item xs={6} md={3}>
                  <Typography variant="body2" color="textSecondary">File Size</Typography>
                  <Typography variant="body1">{formatFileSize(detailUpload?.file_size)}</Typography>
                </Grid>

                <Grid item xs={6} md={3}>
                  <Typography variant="body2" color="textSecondary">Client</Typography>
                  <Typography variant="body1">{detailUpload?.client_name || selectedClient?.name || '-'}</Typography>
                </Grid>
                <Grid item xs={6} md={3}>
                  <Typography variant="body2" color="textSecondary">GSTIN</Typography>
                  <Typography variant="body1">{detailUpload?.client_gstin || selectedClient?.gstin || '-'}</Typography>
                </Grid>
                <Grid item xs={6} md={3}>
                  <Typography variant="body2" color="textSecondary">Financial Year</Typography>
                  <Typography variant="body1">{detailUpload?.financial_year_name || '-'}</Typography>
                </Grid>
                <Grid item xs={6} md={3}>
                  <Typography variant="body2" color="textSecondary">Period</Typography>
                  <Typography variant="body1">{detailPeriod.month} {detailPeriod.year}</Typography>
                </Grid>

                <Grid item xs={6} md={3}>
                  <Typography variant="body2" color="textSecondary">Upload Type</Typography>
                  <Typography variant="body1">{getUploadTypeLabel(detailUpload?.upload_type || detailUpload?.data_type)}</Typography>
                </Grid>
                <Grid item xs={6} md={3}>
                  <Typography variant="body2" color="textSecondary">Uploaded By</Typography>
                  <Typography variant="body1">{detailUpload?.uploaded_by_name || '-'}</Typography>
                </Grid>
                <Grid item xs={6} md={3}>
                  <Typography variant="body2" color="textSecondary">Uploaded At</Typography>
                  <Typography variant="body1">{formatDate(detailUpload?.created_at)}</Typography>
                </Grid>
                <Grid item xs={6} md={3}>
                  <Typography variant="body2" color="textSecondary">Status</Typography>
                  {getStatusChip(detailUpload || {})}
                </Grid>

                <Grid item xs={6} md={3}>
                  <Typography variant="body2" color="textSecondary">Records Processed</Typography>
                  <Typography variant="body1">
                    {detailUpload?.records_processed ?? ((detailUpload?.records_success || 0) + (detailUpload?.records_failed || 0))}
                  </Typography>
                </Grid>
                <Grid item xs={6} md={3}>
                  <Typography variant="body2" color="textSecondary">Records Failed</Typography>
                  <Typography variant="body1" color="error">
                    {detailUpload?.records_failed || detailUpload?.error_count || 0}
                  </Typography>
                </Grid>
              </Grid>

              {uploadDetails.validations && uploadDetails.validations.length > 0 && (
                <>
                  <Typography variant="h6" gutterBottom>Validation Errors</Typography>
                  <TableContainer component={Paper} variant="outlined">
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell>Row</TableCell>
                          <TableCell>Field</TableCell>
                          <TableCell>Error</TableCell>
                          <TableCell>Value</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {uploadDetails.validations.map((v, idx) => (
                          <TableRow key={idx}>
                            <TableCell>{v.row_number}</TableCell>
                            <TableCell>{v.field_name}</TableCell>
                            <TableCell>{v.error_message}</TableCell>
                            <TableCell>
                              <Typography 
                                variant="body2" 
                                sx={{ 
                                  maxWidth: 200, 
                                  overflow: 'hidden', 
                                  textOverflow: 'ellipsis' 
                                }}
                              >
                                {v.error_value || '-'}
                              </Typography>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </>
              )}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => {
            setUploadDetails(null);
          }}>
            Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={!!deleteConfirm} onClose={() => setDeleteConfirm(null)}>
        <DialogTitle>Confirm Delete</DialogTitle>
        <DialogContent>
          <Typography>
            Are you sure you want to delete the upload record for "{deleteConfirm?.file_name}"?
          </Typography>
          <Typography variant="body2" color="textSecondary" sx={{ mt: 1 }}>
            Note: This only removes the upload record. Imported data will remain in the system.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteConfirm(null)}>Cancel</Button>
          <Button 
            color="error" 
            variant="contained"
            onClick={() => handleDelete(deleteConfirm?.id)}
          >
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

export default UploadsList;
