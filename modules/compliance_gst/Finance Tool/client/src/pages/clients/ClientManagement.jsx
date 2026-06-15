import { useState, useEffect, Fragment } from 'react';
import {
  Box, Paper, Typography, Button, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, IconButton, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, Chip, Tooltip, CircularProgress, Alert, FormControl, Collapse,
  Select, MenuItem, InputLabel, Switch, FormControlLabel,
} from '@mui/material';
import {
  Add as AddIcon, Edit as EditIcon, Delete as DeleteIcon,
  Business as BusinessIcon, CheckCircle as CheckCircleIcon,
  Error as ErrorIcon, Star as StarIcon, StarBorder as StarBorderIcon,
  ExpandMore as ExpandMoreIcon, ExpandLess as ExpandLessIcon,
} from '@mui/icons-material';
import { useForm } from 'react-hook-form';
import toast from 'react-hot-toast';
import { clientAPI } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';

const STATE_CODE_MAP = {
  '01': 'JK', '02': 'HP', '03': 'PB', '04': 'CH', '05': 'UK',
  '06': 'HR', '07': 'DL', '08': 'RJ', '09': 'UP', '10': 'BR',
  '11': 'SK', '12': 'AR', '13': 'NL', '14': 'MN', '15': 'MZ',
  '16': 'TR', '17': 'ML', '18': 'AS', '19': 'WB', '20': 'JH',
  '21': 'OR', '22': 'CG', '23': 'MP', '24': 'GJ', '26': 'DN',
  '27': 'MH', '28': 'AP', '29': 'KA', '30': 'GA', '31': 'LD',
  '32': 'KL', '33': 'TN', '34': 'PY', '35': 'AN', '36': 'TS', '37': 'AP',
};

const STATE_NAME_MAP = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab',
  '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
  '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh',
  '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram',
  '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam',
  '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha',
  '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat',
  '26': 'Dadra & Nagar Haveli', '27': 'Maharashtra',
  '28': 'Andhra Pradesh', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu',
  '34': 'Puducherry', '35': 'Andaman & Nicobar', '36': 'Telangana', '37': 'Andhra Pradesh (New)',
};

const gstinRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

const getStateFromGstin = (gstin) => {
  const code = gstin?.substring(0, 2);
  return STATE_NAME_MAP[code] || 'Unknown';
};

const getStateCodeAlpha = (gstin) => {
  const code = gstin?.substring(0, 2);
  return STATE_CODE_MAP[code] || code || '';
};

const getPrimaryGstin = (client, clientGstins = []) => {
  const list = Array.isArray(client?.gstins_list)
    ? client.gstins_list
    : (() => {
      try { return JSON.parse(client?.gstins_list || '[]'); } catch { return []; }
    })();
  return (
    list.find(g => g.is_primary)?.gstin ||
    client?.gstin ||
    clientGstins[0]?.gstin ||
    ''
  );
};

const ClientManagement = () => {
  const { currentWorkspace, refreshClients } = useWorkspace();
  const [clients, setClients] = useState([]);
  const [gstins, setGstins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [gstinDialogOpen, setGstinDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteType, setDeleteType] = useState('client');
  const [selectedClient, setSelectedClient] = useState(null);
  const [selectedGstin, setSelectedGstin] = useState(null);
  const [gstinClientId, setGstinClientId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [expandedClients, setExpandedClients] = useState(new Set());

  const { register, handleSubmit, reset, watch, formState: { errors }, setValue } = useForm();
  const { register: regGstin, handleSubmit: handleGstinSubmit, reset: resetGstin, watch: watchGstin, formState: { errors: gstinErrors }, setValue: setGstinValue } = useForm();

  const watchClientGstin = watch('gstin', '');
  const watchNewGstin = watchGstin('gstin', '');
  const watchEInvoiceApplicable = watchGstin('eInvoiceApplicable', true);

  useEffect(() => {
    if (currentWorkspace?.id) {
      fetchClients();
    }
  }, [currentWorkspace]);

  const fetchClients = async () => {
    try {
      setLoading(true);
      const response = await clientAPI.getByWorkspace(currentWorkspace.id);
      const clientsList = response.data?.data?.clients || response.data?.clients || [];
      setClients(clientsList);
      // Fetch all GSTINs
      const allGstins = [];
      for (const c of clientsList) {
        try {
          const gRes = await clientAPI.getGstins(c.id);
          const cGstins = (gRes.data?.data?.gstins || []).map(g => ({ ...g, clientName: c.name }));
          allGstins.push(...cGstins);
        } catch (e) { /* ignore */ }
      }
      setGstins(allGstins);
    } catch (error) {
      console.error('Error fetching clients:', error);
      toast.error('Failed to fetch clients');
    } finally {
      setLoading(false);
    }
  };

  // ---- Client CRUD ----
  const handleOpenDialog = (client = null) => {
    setSelectedClient(client);
    if (client) {
      setValue('name', client.name);
      setValue('gstin', client.gstin || '');
      setValue('tradeName', client.trade_name || '');
      setValue('address', client.address || '');
      setValue('email', client.email || '');
      setValue('phone', client.phone || '');
    } else {
      reset({ name: '', gstin: '', tradeName: '', address: '', email: '', phone: '' });
    }
    setDialogOpen(true);
  };

  const onSubmit = async (data) => {
    try {
      setSubmitting(true);
      const clientData = {
        name: data.name, gstin: data.gstin?.toUpperCase(), trade_name: data.tradeName,
        address: data.address, email: data.email, phone: data.phone, workspace_id: currentWorkspace.id,
      };
      if (selectedClient) {
        await clientAPI.update(selectedClient.id, clientData);
        toast.success('Client updated');
      } else {
        await clientAPI.create(clientData);
        toast.success('Client created');
      }
      setDialogOpen(false); setSelectedClient(null); reset();
      fetchClients(); refreshClients();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to save client');
    } finally {
      setSubmitting(false);
    }
  };

  // ---- GSTIN CRUD ----
  const handleOpenGstinDialog = (gstin = null, clientId = '') => {
    setSelectedGstin(gstin);
    if (gstin) {
      setGstinClientId(gstin.client_id);
      setGstinValue('gstin', gstin.gstin);
      setGstinValue('tradeName', gstin.trade_name || '');
      setGstinValue('legalName', gstin.legal_name || '');
      setGstinValue('gstnUsername', gstin.gstn_username || '');
      setGstinValue('addressLine1', gstin.address_line1 || '');
      setGstinValue('addressLine2', gstin.address_line2 || '');
      setGstinValue('city', gstin.city || '');
      setGstinValue('district', gstin.district || '');
      setGstinValue('pincode', gstin.pincode || '');
      setGstinValue('registrationType', gstin.registration_type || 'Regular');
      setGstinValue('registrationDate', gstin.registration_date ? gstin.registration_date.substring(0, 10) : '');
      setGstinValue('gstinStatus', gstin.gstin_status || 'Active');
      setGstinValue('isPrimary', gstin.is_primary || false);
      setGstinValue('eInvoiceApplicable', gstin.e_invoice_applicable !== false);
    } else {
      resetGstin({ gstin: '', tradeName: '', legalName: '', gstnUsername: '', addressLine1: '', addressLine2: '', city: '', district: '', pincode: '', registrationType: 'Regular', registrationDate: '', gstinStatus: 'Active', isPrimary: false, eInvoiceApplicable: true });
      setGstinClientId(clientId || '');
    }
    setGstinDialogOpen(true);
  };

  const toggleClientExpand = (clientId) => {
    setExpandedClients((prev) => {
      const next = new Set(prev);
      if (next.has(clientId)) {
        next.delete(clientId);
      } else {
        next.add(clientId);
      }
      return next;
    });
  };

  const onGstinSubmit = async (data) => {
    try {
      setSubmitting(true);
      const stateNum = data.gstin?.substring(0, 2);
      const gstinData = {
        gstin: data.gstin?.toUpperCase(),
        trade_name: data.tradeName,
        legal_name: data.legalName || '',
        gstn_username: data.gstnUsername || '',
        state: STATE_NAME_MAP[stateNum] || '',
        state_code: stateNum,
        address_line1: data.addressLine1 || '',
        address_line2: data.addressLine2 || '',
        city: data.city || '',
        district: data.district || '',
        pincode: data.pincode || '',
        registration_type: data.registrationType || 'Regular',
        registration_date: data.registrationDate || null,
        gstin_status: data.gstinStatus || 'Active',
        is_primary: data.isPrimary || false,
        e_invoice_applicable: data.eInvoiceApplicable !== false,
      };
      if (selectedGstin) {
        await clientAPI.updateGstin(selectedGstin.id, gstinData);
        toast.success('GSTIN updated');
      } else {
        if (!gstinClientId) { toast.error('Select a client'); return; }
        await clientAPI.addGstin(gstinClientId, gstinData);
        toast.success('GSTIN added');
      }
      setGstinDialogOpen(false); setSelectedGstin(null); resetGstin();
      fetchClients(); refreshClients();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to save GSTIN');
    } finally {
      setSubmitting(false);
    }
  };

  // ---- Delete ----
  const handleDelete = async () => {
    try {
      setSubmitting(true);
      if (deleteType === 'client') {
        await clientAPI.delete(deleteTarget.id);
        toast.success('Client deleted');
      } else {
        await clientAPI.deleteGstin(deleteTarget.id);
        toast.success('GSTIN deleted');
      }
      setDeleteDialogOpen(false); setDeleteTarget(null);
      fetchClients(); refreshClients();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to delete');
    } finally {
      setSubmitting(false);
    }
  };

  if (!currentWorkspace) {
    return (
      <Box sx={{ p: 2 }} className="fade-in">
        <Alert severity="info" sx={{ borderRadius: 3, background: 'linear-gradient(135deg, #3b82f610 0%, #6366f110 100%)', border: '1px solid #6366f130' }}>
          Please select a workspace to manage clients.
        </Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2 }} className="fade-in">
      {/* Header */}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box sx={{ width: 36, height: 36, borderRadius: 2, background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <BusinessIcon sx={{ color: 'white', fontSize: 20 }} />
          </Box>
          <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">
            Client Management
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button
            variant="contained" size="small" startIcon={<AddIcon />}
            onClick={() => handleOpenDialog()}
            sx={{ background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', borderRadius: 2, textTransform: 'none', px: 2 }}
          >
            Add Client
          </Button>
          <Button
            variant="contained" size="small" startIcon={<AddIcon />}
            onClick={() => handleOpenGstinDialog()}
            sx={{ background: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)', borderRadius: 2, textTransform: 'none', px: 2 }}
          >
            Add GSTIN
          </Button>
        </Box>
      </Box>

      {/* Combined Clients + GSTINs */}
      <Paper sx={{ borderRadius: 3, overflow: 'hidden', mb: 0 }} className="card-hover">
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
            <CircularProgress size={36} sx={{ color: '#6366f1' }} />
          </Box>
        ) : (
          <>
            {/* ---- CLIENTS ---- */}
            <Box sx={{ px: 2, py: 1.5, borderBottom: '1px solid #e2e8f0', background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)' }}>
              <Typography fontWeight={700} fontSize="0.9rem">Clients ({clients.length})</Typography>
            </Box>
            {clients.length === 0 ? (
              <Box sx={{ p: 4, textAlign: 'center' }}>
                <Box sx={{ width: 64, height: 64, borderRadius: '50%', background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', mx: 'auto', mb: 2 }}>
                  <BusinessIcon sx={{ fontSize: 32, color: 'white' }} />
                </Box>
                <Typography variant="h6" color="text.secondary" fontWeight={600}>No clients found</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Add your first client to get started</Typography>
                <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={() => handleOpenDialog()}
                  sx={{ background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', borderRadius: 2, textTransform: 'none' }}>
                  Add Client
                </Button>
              </Box>
            ) : (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={{ background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)' }}>
                      <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1.5 }}>Name</TableCell>
                      <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1.5 }}>GSTIN</TableCell>
                      <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1.5 }}>Trade Name</TableCell>
                      <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1.5 }}>State</TableCell>
                      <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1.5 }}>GSTINs</TableCell>
                      <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1.5 }}>Email</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1.5 }}>Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {clients.map((client) => {
                      const clientGstins = gstins.filter(g => g.client_id === client.id);
                      const gstinCount = client.gstin_count || clientGstins.length;
                      const primaryGstin = getPrimaryGstin(client, clientGstins);
                      const isExpanded = expandedClients.has(client.id);
                      return (
                        <Fragment key={client.id}>
                          <TableRow hover sx={{ '&:hover': { bgcolor: '#f8fafc' } }}>
                            <TableCell sx={{ py: 1 }}>
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                                <Tooltip title={isExpanded ? 'Collapse GSTINs' : 'Expand GSTINs'}>
                                  <IconButton
                                    size="small"
                                    onClick={() => toggleClientExpand(client.id)}
                                    sx={{ color: '#64748b' }}
                                  >
                                    {isExpanded ? <ExpandLessIcon sx={{ fontSize: 18 }} /> : <ExpandMoreIcon sx={{ fontSize: 18 }} />}
                                  </IconButton>
                                </Tooltip>
                                <Typography fontWeight="medium" fontSize="0.8rem">{client.name}</Typography>
                              </Box>
                            </TableCell>
                            <TableCell sx={{ py: 1 }}>
                              {primaryGstin ? (
                                <Chip label={primaryGstin} size="small"
                                  sx={{ height: 22, fontSize: '0.7rem', fontWeight: 600,
                                    background: gstinRegex.test(primaryGstin) ? 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)' : 'linear-gradient(135deg, #ef4444 0%, #f43f5e 100%)',
                                    color: 'white' }} />
                              ) : '-'}
                            </TableCell>
                            <TableCell sx={{ py: 1, fontSize: '0.8rem' }}>{client.trade_name || '-'}</TableCell>
                            <TableCell sx={{ py: 1 }}>
                              {primaryGstin ? (
                                <Chip label={getStateCodeAlpha(primaryGstin)} size="small"
                                  sx={{ height: 20, fontSize: '0.7rem', fontWeight: 700, bgcolor: '#6366f115', color: '#6366f1', border: '1px solid #6366f130' }} />
                              ) : '-'}
                            </TableCell>
                            <TableCell sx={{ py: 1 }}>
                              <Chip label={gstinCount} size="small"
                                sx={{ height: 20, fontSize: '0.7rem', fontWeight: 700, bgcolor: gstinCount > 1 ? '#f59e0b15' : '#10b98115', color: gstinCount > 1 ? '#f59e0b' : '#10b981' }} />
                            </TableCell>
                            <TableCell sx={{ py: 1, fontSize: '0.8rem' }}>{client.email || '-'}</TableCell>
                            <TableCell align="right" sx={{ py: 1 }}>
                              <Tooltip title="Edit"><IconButton size="small" onClick={() => handleOpenDialog(client)} sx={{ color: '#6366f1' }}><EditIcon sx={{ fontSize: 18 }} /></IconButton></Tooltip>
                              <Tooltip title="Delete"><IconButton size="small" onClick={() => { setDeleteTarget(client); setDeleteType('client'); setDeleteDialogOpen(true); }} sx={{ color: '#ef4444' }}><DeleteIcon sx={{ fontSize: 18 }} /></IconButton></Tooltip>
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell colSpan={7} sx={{ p: 0, bgcolor: '#f8fafc' }}>
                              <Collapse in={isExpanded} timeout="auto" unmountOnExit>
                                <Box sx={{ px: 2, py: 1.5 }}>
                                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                                    <Typography fontWeight={700} fontSize="0.8rem">GSTINs ({clientGstins.length})</Typography>
                                    <Button
                                      variant="contained" size="small" startIcon={<AddIcon />}
                                      onClick={() => handleOpenGstinDialog(null, client.id)}
                                      sx={{ background: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)', borderRadius: 2, textTransform: 'none', px: 1.5 }}
                                    >
                                      Add GSTIN
                                    </Button>
                                  </Box>
                                  {clientGstins.length === 0 ? (
                                    <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
                                      No GSTINs for this client.
                                    </Typography>
                                  ) : (
                                    <Table size="small">
                                      <TableHead>
                                        <TableRow sx={{ background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)' }}>
                                          <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1 }}>GSTIN</TableCell>
                                          <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1 }}>Trade / Legal Name</TableCell>
                                          <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1 }}>State</TableCell>
                                          <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1 }}>City</TableCell>
                                        <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1 }}>Type</TableCell>
                                        <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1 }}>Status</TableCell>
                                        <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1 }}>E-Invoice</TableCell>
                                        <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1 }}>Primary</TableCell>
                                        <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1 }}>GSTR-1</TableCell>
                                        <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1 }}>GSTR-2B</TableCell>
                                        <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1 }}>Sales</TableCell>
                                        <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1 }}>Purchases</TableCell>
                                        <TableCell align="right" sx={{ fontWeight: 600, fontSize: '0.75rem', py: 1 }}>Actions</TableCell>
                                      </TableRow>
                                    </TableHead>
                                    <TableBody>
                                        {clientGstins.map((g) => (
                                          <TableRow key={g.id} hover sx={{ '&:hover': { bgcolor: '#f8fafc' } }}>
                                            <TableCell sx={{ py: 1 }}>
                                              <Chip label={g.gstin} size="small"
                                                sx={{ height: 22, fontSize: '0.7rem', fontWeight: 600,
                                                  background: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)', color: 'white' }} />
                                            </TableCell>
                                            <TableCell sx={{ py: 1 }}>
                                              <Typography fontSize="0.8rem" fontWeight="medium">{g.trade_name || '-'}</Typography>
                                              {g.legal_name && <Typography variant="caption" display="block" color="text.secondary" fontSize="0.65rem">{g.legal_name}</Typography>}
                                            </TableCell>
                                            <TableCell sx={{ py: 1 }}>
                                              <Chip label={getStateCodeAlpha(g.gstin)} size="small"
                                                sx={{ height: 20, fontSize: '0.7rem', fontWeight: 700, bgcolor: '#6366f115', color: '#6366f1', border: '1px solid #6366f130' }} />
                                              <Typography variant="caption" display="block" color="text.secondary" fontSize="0.65rem">{getStateFromGstin(g.gstin)}</Typography>
                                            </TableCell>
                                            <TableCell sx={{ py: 1, fontSize: '0.8rem' }}>{g.city || '-'}</TableCell>
                                            <TableCell sx={{ py: 1 }}>
                                              <Chip label={g.registration_type || 'Regular'} size="small"
                                                sx={{ height: 20, fontSize: '0.65rem', fontWeight: 600, bgcolor: '#3b82f610', color: '#3b82f6', border: '1px solid #3b82f630' }} />
                                            </TableCell>
                                            <TableCell sx={{ py: 1 }}>
                                              <Chip label={g.gstin_status || 'Active'} size="small"
                                                sx={{ height: 20, fontSize: '0.65rem', fontWeight: 600,
                                                  bgcolor: (g.gstin_status || 'Active') === 'Active' ? '#10b98115' : '#ef444415',
                                                  color: (g.gstin_status || 'Active') === 'Active' ? '#10b981' : '#ef4444',
                                                  border: `1px solid ${(g.gstin_status || 'Active') === 'Active' ? '#10b98130' : '#ef444430'}` }} />
                                            </TableCell>
                                            <TableCell sx={{ py: 1 }}>
                                              <Chip
                                                label={g.e_invoice_applicable === false ? 'No' : 'Yes'}
                                                size="small"
                                                sx={{
                                                  height: 20,
                                                  fontSize: '0.65rem',
                                                  fontWeight: 600,
                                                  bgcolor: g.e_invoice_applicable === false ? '#64748b15' : '#10b98115',
                                                  color: g.e_invoice_applicable === false ? '#64748b' : '#10b981',
                                                  border: `1px solid ${g.e_invoice_applicable === false ? '#64748b30' : '#10b98130'}`,
                                                }}
                                              />
                                            </TableCell>
                                          <TableCell sx={{ py: 1 }}>
                                            {g.is_primary ? <StarIcon sx={{ color: '#f59e0b', fontSize: 20 }} /> : <StarBorderIcon sx={{ color: '#94a3b8', fontSize: 20 }} />}
                                          </TableCell>
                                          <TableCell sx={{ py: 1, fontSize: '0.8rem' }}>{g.gstr1_count ?? 0}</TableCell>
                                          <TableCell sx={{ py: 1, fontSize: '0.8rem' }}>{g.gstr2b_count ?? 0}</TableCell>
                                          <TableCell sx={{ py: 1, fontSize: '0.8rem' }}>{g.sales_count ?? 0}</TableCell>
                                          <TableCell sx={{ py: 1, fontSize: '0.8rem' }}>{g.purchases_count ?? 0}</TableCell>
                                          <TableCell align="right" sx={{ py: 1 }}>
                                            <Tooltip title="Edit"><IconButton size="small" onClick={() => handleOpenGstinDialog(g)} sx={{ color: '#6366f1' }}><EditIcon sx={{ fontSize: 18 }} /></IconButton></Tooltip>
                                            {!g.is_primary && (
                                                <Tooltip title="Delete"><IconButton size="small" onClick={() => { setDeleteTarget(g); setDeleteType('gstin'); setDeleteDialogOpen(true); }} sx={{ color: '#ef4444' }}><DeleteIcon sx={{ fontSize: 18 }} /></IconButton></Tooltip>
                                              )}
                                            </TableCell>
                                          </TableRow>
                                        ))}
                                      </TableBody>
                                    </Table>
                                  )}
                                </Box>
                              </Collapse>
                            </TableCell>
                          </TableRow>
                        </Fragment>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </>
        )}
      </Paper>

      {/* Add/Edit Client Dialog */}
      <Dialog open={dialogOpen} onClose={() => { setDialogOpen(false); setSelectedClient(null); reset(); }} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <form onSubmit={handleSubmit(onSubmit)}>
          <DialogTitle sx={{ background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', color: 'white', fontWeight: 600 }}>
            {selectedClient ? '✏️ Edit Client' : '➕ Add New Client'}
          </DialogTitle>
          <DialogContent>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mt: 2 }}>
              <TextField label="Client Name" fullWidth size="small" {...register('name', { required: 'Required' })} error={!!errors.name} helperText={errors.name?.message} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
              <TextField label="GSTIN" fullWidth size="small"
                {...register('gstin', { pattern: { value: gstinRegex, message: 'Invalid GSTIN' } })}
                error={!!errors.gstin} helperText={errors.gstin?.message}
                InputProps={{ endAdornment: watchClientGstin && (gstinRegex.test(watchClientGstin) ? <CheckCircleIcon sx={{ color: '#10b981' }} /> : <ErrorIcon sx={{ color: '#ef4444' }} />) }}
                inputProps={{ style: { textTransform: 'uppercase' } }}
                sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
              {watchClientGstin && gstinRegex.test(watchClientGstin) && (
                <Alert severity="info" icon={false} sx={{ py: 0.5, borderRadius: 2, background: 'linear-gradient(135deg, #3b82f610 0%, #6366f110 100%)', border: '1px solid #6366f130' }}>
                  <Typography variant="body2" fontSize="0.8rem">📍 State: {getStateFromGstin(watchClientGstin)} ({getStateCodeAlpha(watchClientGstin)})</Typography>
                </Alert>
              )}
              <TextField label="Trade Name" fullWidth size="small" {...register('tradeName')} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
              <TextField label="Address" fullWidth size="small" multiline rows={2} {...register('address')} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
              <TextField label="Email" fullWidth size="small" type="email" {...register('email', { pattern: { value: /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i, message: 'Invalid email' } })} error={!!errors.email} helperText={errors.email?.message} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
              <TextField label="Phone" fullWidth size="small" {...register('phone', { pattern: { value: /^[0-9]{10}$/, message: '10 digits required' } })} error={!!errors.phone} helperText={errors.phone?.message} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
            </Box>
          </DialogContent>
          <DialogActions sx={{ p: 2 }}>
            <Button onClick={() => { setDialogOpen(false); setSelectedClient(null); reset(); }} disabled={submitting} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={submitting} sx={{ borderRadius: 2, textTransform: 'none', background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)' }}>
              {submitting ? <CircularProgress size={20} /> : selectedClient ? 'Update' : 'Create'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* Add/Edit GSTIN Dialog */}
      <Dialog open={gstinDialogOpen} onClose={() => { setGstinDialogOpen(false); setSelectedGstin(null); resetGstin(); }} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <form onSubmit={handleGstinSubmit(onGstinSubmit)}>
          <DialogTitle sx={{ background: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)', color: 'white', fontWeight: 600 }}>
            {selectedGstin ? '✏️ Edit GSTIN' : '➕ Add GSTIN'}
          </DialogTitle>
          <DialogContent>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mt: 2 }}>
              {!selectedGstin && (
                <FormControl fullWidth size="small">
                  <InputLabel>Select Client</InputLabel>
                  <Select value={gstinClientId} onChange={(e) => setGstinClientId(e.target.value)} label="Select Client" sx={{ borderRadius: 2 }}>
                    {clients.map(c => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
                  </Select>
                </FormControl>
              )}
              {selectedGstin && (
                <Alert severity="info" icon={false} sx={{ py: 0.5, borderRadius: 2 }}>
                  <Typography variant="body2" fontSize="0.8rem">Client: <strong>{selectedGstin.clientName}</strong></Typography>
                </Alert>
              )}

              {/* GSTIN & Names */}
              <Typography variant="subtitle2" fontWeight={700} color="#6366f1" sx={{ mt: 1 }}>GSTIN Details</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
                <TextField label="GSTIN *" fullWidth size="small"
                  {...regGstin('gstin', { required: 'Required', pattern: { value: gstinRegex, message: 'Invalid GSTIN' } })}
                  error={!!gstinErrors.gstin} helperText={gstinErrors.gstin?.message}
                  InputProps={{ endAdornment: watchNewGstin && (gstinRegex.test(watchNewGstin) ? <CheckCircleIcon sx={{ color: '#10b981' }} /> : <ErrorIcon sx={{ color: '#ef4444' }} />) }}
                  inputProps={{ style: { textTransform: 'uppercase' } }}
                  sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
                <TextField label="Trade Name" fullWidth size="small" {...regGstin('tradeName')} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
              </Box>
              <TextField label="GSTN Login ID" fullWidth size="small" {...regGstin('gstnUsername')} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
              {watchNewGstin && gstinRegex.test(watchNewGstin) && (
                <Alert severity="info" icon={false} sx={{ py: 0.5, borderRadius: 2, background: 'linear-gradient(135deg, #3b82f610 0%, #6366f110 100%)', border: '1px solid #6366f130' }}>
                  <Typography variant="body2" fontSize="0.8rem">📍 State: {getStateFromGstin(watchNewGstin)} ({getStateCodeAlpha(watchNewGstin)})</Typography>
                </Alert>
              )}
              <TextField label="Legal Name" fullWidth size="small" {...regGstin('legalName')} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />

              {/* Address */}
              <Typography variant="subtitle2" fontWeight={700} color="#6366f1" sx={{ mt: 1 }}>Address</Typography>
              <TextField label="Address Line 1" fullWidth size="small" {...regGstin('addressLine1')} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
              <TextField label="Address Line 2" fullWidth size="small" {...regGstin('addressLine2')} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 1.5 }}>
                <TextField label="City" fullWidth size="small" {...regGstin('city')} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
                <TextField label="District" fullWidth size="small" {...regGstin('district')} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
                <TextField label="Pincode" fullWidth size="small"
                  {...regGstin('pincode', { pattern: { value: /^[0-9]{6}$/, message: '6 digits' } })}
                  error={!!gstinErrors.pincode} helperText={gstinErrors.pincode?.message}
                  sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
              </Box>

              {/* Registration Details */}
              <Typography variant="subtitle2" fontWeight={700} color="#6366f1" sx={{ mt: 1 }}>Registration</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 1.5 }}>
                <FormControl fullWidth size="small">
                  <InputLabel>Registration Type</InputLabel>
                  <Select {...regGstin('registrationType')} defaultValue="Regular" label="Registration Type" sx={{ borderRadius: 2 }}>
                    <MenuItem value="Regular">Regular</MenuItem>
                    <MenuItem value="Composition">Composition</MenuItem>
                    <MenuItem value="ISD">Input Service Distributor</MenuItem>
                    <MenuItem value="SEZ">SEZ Unit / Developer</MenuItem>
                    <MenuItem value="Non-Resident">Non-Resident</MenuItem>
                    <MenuItem value="Casual">Casual Taxable Person</MenuItem>
                  </Select>
                </FormControl>
                <FormControl fullWidth size="small">
                  <InputLabel>GSTIN Status</InputLabel>
                  <Select {...regGstin('gstinStatus')} defaultValue="Active" label="GSTIN Status" sx={{ borderRadius: 2 }}>
                    <MenuItem value="Active">Active</MenuItem>
                    <MenuItem value="Cancelled">Cancelled</MenuItem>
                    <MenuItem value="Suspended">Suspended</MenuItem>
                    <MenuItem value="Inactive">Inactive</MenuItem>
                  </Select>
                </FormControl>
                <TextField label="Registration Date" fullWidth size="small" type="date"
                  {...regGstin('registrationDate')}
                  InputLabelProps={{ shrink: true }}
                  sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }} />
              </Box>

              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
                <FormControlLabel control={<Switch {...regGstin('isPrimary')} color="primary" />} label="Primary GSTIN" />
                <FormControlLabel
                  control={
                    <Switch
                      {...regGstin('eInvoiceApplicable')}
                      checked={watchEInvoiceApplicable !== false}
                      onChange={(event) => setGstinValue('eInvoiceApplicable', event.target.checked)}
                      color="success"
                    />
                  }
                  label="E-Invoice applicable"
                />
              </Box>
            </Box>
          </DialogContent>
          <DialogActions sx={{ p: 2 }}>
            <Button onClick={() => { setGstinDialogOpen(false); setSelectedGstin(null); resetGstin(); }} disabled={submitting} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={submitting} sx={{ borderRadius: 2, textTransform: 'none', background: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)' }}>
              {submitting ? <CircularProgress size={20} /> : selectedGstin ? 'Update' : 'Add GSTIN'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteDialogOpen} onClose={() => setDeleteDialogOpen(false)} PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={{ background: 'linear-gradient(135deg, #ef4444 0%, #f43f5e 100%)', color: 'white', fontWeight: 600 }}>⚠️ Confirm Delete</DialogTitle>
        <DialogContent sx={{ mt: 2 }}>
          <Typography fontSize="0.9rem">
            {deleteType === 'client'
              ? <>Are you sure you want to delete client "<strong>{deleteTarget?.name}</strong>"? All associated data will be deleted.</>
              : <>Are you sure you want to delete GSTIN "<strong>{deleteTarget?.gstin}</strong>"?</>}
          </Typography>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setDeleteDialogOpen(false)} disabled={submitting} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button>
          <Button onClick={handleDelete} variant="contained" disabled={submitting}
            sx={{ borderRadius: 2, textTransform: 'none', background: 'linear-gradient(135deg, #ef4444 0%, #f43f5e 100%)' }}>
            {submitting ? <CircularProgress size={20} /> : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default ClientManagement;
