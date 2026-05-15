import { useState, useEffect } from 'react';
import {
  Drawer,
  Box,
  Typography,
  IconButton,
  List,
  ListItem,
  ListItemText,
  ListItemIcon,
  Chip,
  CircularProgress,
  Divider,
  Tooltip,
  Alert,
  Button,
} from '@mui/material';
import {
  Close as CloseIcon,
  CloudUpload as UploadIcon,
  CheckCircle as SuccessIcon,
  Error as ErrorIcon,
  Schedule as PendingIcon,
  Description as FileIcon,
  Refresh as RefreshIcon,
  Delete as DeleteIcon,
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import { uploadsAPI } from '../../services/api';
import { formatDisplayDate } from '../../utils/formatDate';
import { formatReturnPeriodMMMYY } from '../../utils/dateUtils';

const uploadTypeLabels = {
  gstr1: 'GSTR-1',
  gstr2b: 'GSTR-2B',
  gstr3b: 'GSTR-3B',
  einvoice: 'E-Invoice',
  books_sales: 'Books Sales',
  books_purchases: 'Books Purchases',
  sales: 'Sales',
  purchases: 'Purchases',
};

const statusConfig = {
  processed: { label: 'Processed', color: 'success', icon: SuccessIcon },
  completed: { label: 'Completed', color: 'success', icon: SuccessIcon },
  success: { label: 'Success', color: 'success', icon: SuccessIcon },
  imported: { label: 'Imported', color: 'success', icon: SuccessIcon },
  error: { label: 'Error', color: 'error', icon: ErrorIcon },
  failed: { label: 'Failed', color: 'error', icon: ErrorIcon },
  rejected: { label: 'Rejected', color: 'error', icon: ErrorIcon },
  processing: { label: 'Processing', color: 'warning', icon: PendingIcon },
  pending: { label: 'Pending', color: 'warning', icon: PendingIcon },
  partial: { label: 'Partial', color: 'warning', icon: PendingIcon },
};

const UploadsDrawer = ({ 
  open, 
  onClose, 
  clientId, 
  financialYearId, 
  uploadType,
  returnPeriod,
}) => {
  const [uploads, setUploads] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (open && clientId) {
      fetchUploads();
    }
  }, [open, clientId, financialYearId, uploadType]);

  const fetchUploads = async () => {
    try {
      setLoading(true);
      setError(null);
      const params = {};
      if (financialYearId) params.financialYearId = financialYearId;
      if (uploadType) params.uploadType = uploadType;
      // Don't filter by returnPeriod - show all uploads for this type
      params.pageSize = 50;
      
      const response = await uploadsAPI.getByClient(clientId, params);
      setUploads(response.data?.data?.uploads || response.data?.uploads || []);
    } catch (err) {
      console.error('Error fetching uploads:', err);
      setError('Failed to load upload history');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (uploadId, e) => {
    e.stopPropagation();
    if (!window.confirm('Are you sure you want to delete this upload record?')) return;
    try {
      await uploadsAPI.delete(uploadId);
      toast.success('Upload record deleted');
      fetchUploads();
    } catch (err) {
      toast.error('Failed to delete upload');
    }
  };

  const getStatusConfig = (status) => {
    const normalizedStatus = (status || '').toLowerCase();
    return statusConfig[normalizedStatus] || { label: status || 'Unknown', color: 'default', icon: FileIcon };
  };

  const formatFileSize = (bytes) => {
    if (!bytes) return '-';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      PaperProps={{
        sx: { width: { xs: '100%', sm: 400 }, p: 0 }
      }}
    >
      <Box sx={{ 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'space-between',
        p: 2,
        borderBottom: '1px solid',
        borderColor: 'divider',
        background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
        color: 'white',
      }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <UploadIcon />
          <Typography variant="h6" fontWeight={600}>
            Upload History
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 0.5 }}>
          <Tooltip title="Refresh">
            <IconButton size="small" onClick={fetchUploads} sx={{ color: 'white' }}>
              <RefreshIcon />
            </IconButton>
          </Tooltip>
          <IconButton size="small" onClick={onClose} sx={{ color: 'white' }}>
            <CloseIcon />
          </IconButton>
        </Box>
      </Box>

      {uploadType && (
        <Box sx={{ px: 2, py: 1, bgcolor: 'grey.100' }}>
          <Typography variant="body2" color="text.secondary">
            Showing: <strong>{uploadTypeLabels[uploadType] || uploadType}</strong>
            {returnPeriod && ` • ${returnPeriod}`}
          </Typography>
        </Box>
      )}

      <Box sx={{ flex: 1, overflow: 'auto' }}>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
            <CircularProgress />
          </Box>
        ) : error ? (
          <Alert severity="error" sx={{ m: 2 }}>{error}</Alert>
        ) : uploads.length === 0 ? (
          <Box sx={{ p: 4, textAlign: 'center' }}>
            <UploadIcon sx={{ fontSize: 48, color: 'grey.400', mb: 2 }} />
            <Typography color="text.secondary">No uploads found</Typography>
          </Box>
        ) : (
          <List sx={{ p: 0 }}>
            {uploads.map((upload, index) => {
              const config = getStatusConfig(upload.status);
              const StatusIcon = config.icon;
              
              return (
                <Box key={upload.id}>
                  {index > 0 && <Divider />}
                  <ListItem
                    sx={{ 
                      py: 1.5,
                      '&:hover': { bgcolor: 'action.hover' },
                    }}
                    secondaryAction={
                      <Tooltip title="Delete">
                        <IconButton 
                          size="small" 
                          color="error"
                          onClick={(e) => handleDelete(upload.id, e)}
                        >
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    }
                  >
                    <ListItemIcon sx={{ minWidth: 36 }}>
                      <StatusIcon color={config.color} fontSize="small" />
                    </ListItemIcon>
                    <ListItemText
                      primary={
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                          <Typography variant="body2" fontWeight={500} sx={{ 
                            maxWidth: 180,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}>
                            {upload.original_filename || upload.file_name || 'Unknown file'}
                          </Typography>
                          <Chip 
                            label={config.label} 
                            size="small" 
                            color={config.color}
                            sx={{ height: 20, fontSize: '0.7rem' }}
                          />
                        </Box>
                      }
                      secondary={
                        <Box sx={{ mt: 0.5 }}>
                          <Typography variant="caption" color="text.secondary" component="div">
                            {uploadTypeLabels[upload.upload_type] || upload.upload_type}
                            {upload.return_period && ` • ${formatReturnPeriodMMMYY(upload.return_period)}`}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" component="div">
                            {formatDisplayDate(upload.created_at)}
                            {upload.file_size && ` • ${formatFileSize(upload.file_size)}`}
                          </Typography>
                          {(upload.records_imported > 0 || upload.records_failed > 0) && (
                            <Box sx={{ display: 'flex', gap: 1, mt: 0.5 }}>
                              {upload.records_imported > 0 && (
                                <Chip 
                                  label={`${upload.records_imported} imported`} 
                                  size="small" 
                                  color="success"
                                  variant="outlined"
                                  sx={{ height: 18, fontSize: '0.65rem' }}
                                />
                              )}
                              {upload.records_failed > 0 && (
                                <Chip 
                                  label={`${upload.records_failed} failed`} 
                                  size="small" 
                                  color="error"
                                  variant="outlined"
                                  sx={{ height: 18, fontSize: '0.65rem' }}
                                />
                              )}
                            </Box>
                          )}
                        </Box>
                      }
                    />
                  </ListItem>
                </Box>
              );
            })}
          </List>
        )}
      </Box>
    </Drawer>
  );
};

export default UploadsDrawer;
