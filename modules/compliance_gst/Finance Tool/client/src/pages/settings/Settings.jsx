import { useState, useEffect } from 'react';
import {
  Box, Paper, Typography, Button, Chip, Divider, Grid, Card, CardContent,
  IconButton, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Alert, Tooltip,
  CircularProgress, Switch, FormControlLabel, Select, MenuItem, FormControl, InputLabel,
  Avatar,
} from '@mui/material';
import {
  Settings as SettingsIcon,
  CalendarToday as CalendarIcon,
  Add as AddIcon,
  Delete as DeleteIcon,
  Edit as EditIcon,
  Business as WorkspaceIcon,
  Person as PersonIcon,
  CheckCircle as ActiveIcon,
  Cancel as InactiveIcon,
  Group as TeamIcon,
  PersonAdd as PersonAddIcon,
  Shield as ShieldIcon,
  AdminPanelSettings as AdminIcon,
  Visibility as ViewerIcon,
  Edit as EditorIcon,
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import { financialYearAPI, clientAPI, workspaceAPI } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';
import { formatDisplayDate } from '../../utils/formatDate';

// Predefined financial years (2017-2027)
const PREDEFINED_FY_YEARS = [];
for (let startYear = 2017; startYear <= 2027; startYear++) {
  const endYear = startYear + 1;
  PREDEFINED_FY_YEARS.push({
    name: `${startYear}-${String(endYear).slice(-2)}`,
    year_start: `${startYear}-04-01`,
    year_end: `${endYear}-03-31`,
    startYear: startYear,
  });
}

const Settings = () => {
  const { currentWorkspace, clients } = useWorkspace();
  const [loading, setLoading] = useState(false);
  const [financialYears, setFinancialYears] = useState([]);
  const [fyDialogOpen, setFyDialogOpen] = useState(false);
  const [editingFY, setEditingFY] = useState(null);
  const [fyForm, setFyForm] = useState({ name: '', year_start: '', year_end: '', client_id: '' });

  // Team state
  const [teamMembers, setTeamMembers] = useState([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState({ email: '', role: 'viewer' });
  const [inviting, setInviting] = useState(false);
  const [removingId, setRemovingId] = useState(null);

  useEffect(() => {
    if (clients.length > 0) {
      fetchAllFinancialYears();
    }
  }, [clients]);

  useEffect(() => {
    if (currentWorkspace?.id) {
      fetchTeamMembers();
    }
  }, [currentWorkspace]);

  const fetchTeamMembers = async () => {
    try {
      setTeamLoading(true);
      const response = await workspaceAPI.getMembers(currentWorkspace.id);
      setTeamMembers(response.data?.data?.members || []);
    } catch (error) {
      console.error('Error fetching team:', error);
    } finally {
      setTeamLoading(false);
    }
  };

  const handleInviteMember = async () => {
    if (!inviteForm.email) { toast.error('Email is required'); return; }
    try {
      setInviting(true);
      await workspaceAPI.addMember(currentWorkspace.id, inviteForm);
      toast.success('Team member added!');
      setInviteDialogOpen(false);
      setInviteForm({ email: '', role: 'viewer' });
      fetchTeamMembers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to add member');
    } finally {
      setInviting(false);
    }
  };

  const handleUpdateRole = async (member, newRole) => {
    try {
      await workspaceAPI.updateMemberRole(currentWorkspace.id, member.id, { role: newRole });
      toast.success('Role updated');
      fetchTeamMembers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update role');
    }
  };

  const handleRemoveMember = async (member) => {
    if (!window.confirm(`Remove ${member.name || member.email} from the workspace?`)) return;
    try {
      setRemovingId(member.id);
      await workspaceAPI.removeMember(currentWorkspace.id, member.id);
      toast.success('Member removed');
      fetchTeamMembers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to remove member');
    } finally {
      setRemovingId(null);
    }
  };

  const ROLE_CONFIG = {
    owner: { label: 'Owner', color: '#f59e0b', bg: '#f59e0b15', icon: <ShieldIcon sx={{ fontSize: 14 }} /> },
    admin: { label: 'Admin', color: '#ef4444', bg: '#ef444415', icon: <AdminIcon sx={{ fontSize: 14 }} /> },
    editor: { label: 'Editor', color: '#3b82f6', bg: '#3b82f615', icon: <EditorIcon sx={{ fontSize: 14 }} /> },
    viewer: { label: 'Viewer', color: '#6b7280', bg: '#6b728015', icon: <ViewerIcon sx={{ fontSize: 14 }} /> },
    member: { label: 'Member', color: '#8b5cf6', bg: '#8b5cf615', icon: <PersonIcon sx={{ fontSize: 14 }} /> },
  };

  const fetchAllFinancialYears = async () => {
    try {
      setLoading(true);
      const allFYs = [];
      for (const client of clients) {
        try {
          const response = await financialYearAPI.getByClient(client.id);
          const years = response.data?.data?.financialYears || response.data?.financialYears || [];
          years.forEach(fy => {
            allFYs.push({ ...fy, clientName: client.name, clientGstin: client.gstin });
          });
        } catch (e) { /* skip */ }
      }
      setFinancialYears(allFYs);
    } catch (error) {
      console.error('Error fetching FYs:', error);
    } finally {
      setLoading(false);
    }
  };

  const openCreateDialog = () => {
    setEditingFY(null);
    setFyForm({ name: '', year_start: '', year_end: '', client_id: clients[0]?.id || '' });
    setFyDialogOpen(true);
  };

  const openEditDialog = (fy) => {
    setEditingFY(fy);
    setFyForm({
      name: fy.name,
      year_start: fy.year_start?.split('T')[0] || '',
      year_end: fy.year_end?.split('T')[0] || '',
      client_id: fy.client_id,
    });
    setFyDialogOpen(true);
  };

  const handleFYSave = async () => {
    if (!fyForm.name || !fyForm.year_start || !fyForm.year_end || !fyForm.client_id) {
      toast.error('All fields are required');
      return;
    }
    try {
      if (editingFY) {
        await financialYearAPI.update(editingFY.id, { name: fyForm.name, is_active: editingFY.is_active });
        toast.success('Financial year updated');
      } else {
        await financialYearAPI.create({
          client_id: fyForm.client_id,
          year_start: fyForm.year_start,
          year_end: fyForm.year_end,
          name: fyForm.name,
        });
        toast.success('Financial year created');
      }
      setFyDialogOpen(false);
      fetchAllFinancialYears();
    } catch (error) {
      console.error('Error saving FY:', error);
      toast.error(error.response?.data?.message || 'Failed to save');
    }
  };

  const handleFYDelete = async (fy) => {
    if (!fy.id) return; // Can't delete FY that doesn't exist in DB
    if (!window.confirm(`Delete "${fy.name}" for ${fy.clientName}? This will remove all associated data.`)) return;
    try {
      await financialYearAPI.delete(fy.id);
      toast.success('Financial year deleted');
      fetchAllFinancialYears();
    } catch (error) {
      toast.error('Failed to delete financial year');
    }
  };

  const handleToggleActive = async (fy) => {
    try {
      if (!fy.exists_in_db) {
        // Create the FY first
        await financialYearAPI.create({
          client_id: fy.client_id,
          year_start: fy.year_start,
          year_end: fy.year_end,
          name: fy.name,
          is_active: true,
        });
        toast.success(`Financial year ${fy.name} activated`);
      } else {
        await financialYearAPI.update(fy.id, { is_active: !fy.is_active });
        toast.success(`Financial year ${!fy.is_active ? 'activated' : 'deactivated'}`);
      }
      fetchAllFinancialYears();
    } catch (error) {
      toast.error('Failed to update status');
    }
  };

  const suggestFYName = () => {
    if (fyForm.year_start) {
      const start = new Date(fyForm.year_start);
      const startYear = start.getFullYear();
      const endYear = startYear + 1;
      const name = `FY ${startYear}-${endYear.toString().slice(-2)}`;
      const end = `${endYear}-03-31`;
      setFyForm(prev => ({
        ...prev,
        name: name,
        year_end: prev.year_end || end,
      }));
    }
  };

  // Group FYs by client and merge with predefined years
  const fyByClient = {};
  clients.forEach(client => {
    const key = client.id;
    fyByClient[key] = { clientName: client.name, gstin: client.gstin, years: [] };
    
    // For each predefined FY, check if it exists in db
    PREDEFINED_FY_YEARS.forEach(predefined => {
      const dbFy = financialYears.find(fy => 
        fy.client_id === client.id && fy.name === predefined.name
      );
      fyByClient[key].years.push({
        ...predefined,
        id: dbFy?.id || null,
        client_id: client.id,
        is_active: dbFy?.is_active ?? false,
        exists_in_db: !!dbFy,
      });
    });
  });

  return (
    <Box sx={{ p: 2 }} className="fade-in">
      {/* Header */}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box sx={{ width: 36, height: 36, borderRadius: 2, background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <SettingsIcon sx={{ color: 'white', fontSize: 20 }} />
          </Box>
          <Typography variant="h5" fontWeight={700} className="gradient-text">Settings</Typography>
        </Box>
      </Box>

      {/* Workspace Info */}
      <Paper sx={{ p: 2, mb: 2.5, borderRadius: 3 }} className="card-hover">
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
          <WorkspaceIcon sx={{ color: '#6366f1' }} />
          <Typography variant="subtitle1" fontWeight={700}>Workspace</Typography>
        </Box>
        <Grid container spacing={2}>
          <Grid item xs={12} sm={4}>
            <Typography variant="caption" color="text.secondary">Name</Typography>
            <Typography variant="body1" fontWeight={600}>{currentWorkspace?.name || '-'}</Typography>
          </Grid>
          <Grid item xs={12} sm={4}>
            <Typography variant="caption" color="text.secondary">Total Clients</Typography>
            <Typography variant="body1" fontWeight={600}>{clients.length}</Typography>
          </Grid>
          <Grid item xs={12} sm={4}>
            <Typography variant="caption" color="text.secondary">Total Financial Years</Typography>
            <Typography variant="body1" fontWeight={600}>{financialYears.length}</Typography>
          </Grid>
        </Grid>
      </Paper>

      {/* Financial Years Management */}
      <Paper sx={{ borderRadius: 3, overflow: 'hidden' }} className="card-hover">
        <Box sx={{ p: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <CalendarIcon sx={{ color: '#6366f1' }} />
            <Typography variant="subtitle1" fontWeight={700}>Financial Years</Typography>
            <Chip label={`${financialYears.filter(fy => fy.is_active).length} active`} size="small" sx={{ height: 22, fontSize: '0.7rem', fontWeight: 600, bgcolor: '#10b98115', color: '#10b981' }} />
            <Chip label={`${PREDEFINED_FY_YEARS.length} total`} size="small" sx={{ height: 22, fontSize: '0.7rem', fontWeight: 600, bgcolor: '#6366f115', color: '#6366f1' }} />
          </Box>
        </Box>
        <Divider />

        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}><CircularProgress size={32} sx={{ color: '#6366f1' }} /></Box>
        ) : clients.length === 0 ? (
          <Alert severity="info" sx={{ m: 2, borderRadius: 2 }}>No clients found. Add clients first to manage financial years.</Alert>
        ) : (
          <>
            {Object.entries(fyByClient).map(([clientId, group]) => (
              <Box key={clientId}>
                <Box sx={{ px: 2, py: 1, bgcolor: '#f8fafc', display: 'flex', alignItems: 'center', gap: 1 }}>
                  <PersonIcon sx={{ fontSize: 18, color: '#8b5cf6' }} />
                  <Typography variant="body2" fontWeight={700} color="#475569">{group.clientName}</Typography>
                  {group.gstin && <Chip label={group.gstin} size="small" sx={{ height: 18, fontSize: '0.6rem', fontWeight: 600, bgcolor: '#10b98115', color: '#10b981' }} />}
                  <Chip label={`${group.years.filter(y => y.is_active).length} active`} size="small" sx={{ height: 18, fontSize: '0.6rem', fontWeight: 600, bgcolor: '#3b82f615', color: '#3b82f6' }} />
                </Box>
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1, width: 120 }}>Financial Year</TableCell>
                        <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1 }}>Start Date</TableCell>
                        <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1 }}>End Date</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1, width: 120 }}>Status</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {group.years.map((fy, idx) => (
                        <TableRow key={fy.name} hover sx={{ bgcolor: fy.is_active ? '#f0fdf415' : 'inherit' }}>
                          <TableCell sx={{ py: 0.75 }}>
                            <Typography variant="body2" fontWeight={fy.is_active ? 700 : 500} color={fy.is_active ? '#10b981' : 'text.secondary'}>
                              {fy.name}
                            </Typography>
                          </TableCell>
                          <TableCell sx={{ py: 0.75 }}>
                            <Typography variant="body2" color={fy.is_active ? 'text.primary' : 'text.secondary'}>
                              {formatDisplayDate(fy.year_start)}
                            </Typography>
                          </TableCell>
                          <TableCell sx={{ py: 0.75 }}>
                            <Typography variant="body2" color={fy.is_active ? 'text.primary' : 'text.secondary'}>
                              {formatDisplayDate(fy.year_end)}
                            </Typography>
                          </TableCell>
                          <TableCell align="center" sx={{ py: 0.75 }}>
                            <Chip
                              icon={fy.is_active ? <ActiveIcon sx={{ fontSize: 14 }} /> : <InactiveIcon sx={{ fontSize: 14 }} />}
                              label={fy.is_active ? 'Active' : 'Inactive'}
                              size="small"
                              onClick={() => handleToggleActive(fy)}
                              sx={{
                                height: 22, fontSize: '0.65rem', fontWeight: 600, cursor: 'pointer',
                                bgcolor: fy.is_active ? '#10b98115' : '#94a3b815',
                                color: fy.is_active ? '#10b981' : '#94a3b8',
                                '& .MuiChip-icon': { color: fy.is_active ? '#10b981' : '#94a3b8' },
                                '&:hover': { 
                                  bgcolor: fy.is_active ? '#10b98125' : '#94a3b825',
                                },
                              }}
                            />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Box>
            ))}
          </>
        )}
      </Paper>

      {/* Team Management */}
      <Paper sx={{ borderRadius: 3, overflow: 'hidden', mt: 2.5 }} className="card-hover">
        <Box sx={{ p: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <TeamIcon sx={{ color: '#8b5cf6' }} />
            <Typography variant="subtitle1" fontWeight={700}>Team Management</Typography>
            <Chip label={`${teamMembers.length} member${teamMembers.length !== 1 ? 's' : ''}`} size="small" sx={{ height: 22, fontSize: '0.7rem', fontWeight: 600, bgcolor: '#8b5cf615', color: '#8b5cf6' }} />
          </Box>
          <Button variant="contained" size="small" startIcon={<PersonAddIcon />}
            onClick={() => { setInviteForm({ email: '', role: 'viewer' }); setInviteDialogOpen(true); }}
            sx={{ background: 'linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%)', borderRadius: 2, textTransform: 'none', fontSize: '0.8rem' }}>
            Add Member
          </Button>
        </Box>
        <Divider />

        {teamLoading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}><CircularProgress size={32} sx={{ color: '#8b5cf6' }} /></Box>
        ) : teamMembers.length === 0 ? (
          <Alert severity="info" sx={{ m: 2, borderRadius: 2 }}>No team members found.</Alert>
        ) : (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)' }}>
                  <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5 }}>Member</TableCell>
                  <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5 }}>Email</TableCell>
                  <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5 }}>Role</TableCell>
                  <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5 }}>Joined</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5 }}>Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {teamMembers.map((member) => {
                  const rc = ROLE_CONFIG[member.role] || ROLE_CONFIG.member;
                  return (
                    <TableRow key={member.id} hover sx={{ '&:hover': { bgcolor: '#f8fafc' } }}>
                      <TableCell sx={{ py: 1 }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <Avatar src={member.avatar} sx={{ width: 28, height: 28, fontSize: '0.75rem', bgcolor: '#6366f1' }}>
                            {(member.name || member.email)?.[0]?.toUpperCase()}
                          </Avatar>
                          <Typography fontWeight={600} fontSize="0.8rem">{member.name || 'Unnamed'}</Typography>
                        </Box>
                      </TableCell>
                      <TableCell sx={{ py: 1, fontSize: '0.8rem' }}>{member.email}</TableCell>
                      <TableCell sx={{ py: 1 }}>
                        {member.role === 'owner' ? (
                          <Chip icon={rc.icon} label={rc.label} size="small"
                            sx={{ height: 24, fontSize: '0.7rem', fontWeight: 700, bgcolor: rc.bg, color: rc.color, border: `1px solid ${rc.color}30`, '& .MuiChip-icon': { color: rc.color } }} />
                        ) : (
                          <FormControl size="small" sx={{ minWidth: 110 }}>
                            <Select value={member.role} onChange={(e) => handleUpdateRole(member, e.target.value)}
                              sx={{ height: 28, fontSize: '0.75rem', fontWeight: 600, borderRadius: 2, '& .MuiSelect-select': { py: 0.25 } }}>
                              <MenuItem value="viewer" sx={{ fontSize: '0.8rem' }}>👁️ Viewer</MenuItem>
                              <MenuItem value="editor" sx={{ fontSize: '0.8rem' }}>✏️ Editor</MenuItem>
                              <MenuItem value="admin" sx={{ fontSize: '0.8rem' }}>🛡️ Admin</MenuItem>
                            </Select>
                          </FormControl>
                        )}
                      </TableCell>
                      <TableCell sx={{ py: 1, fontSize: '0.75rem', color: 'text.secondary' }}>
                        {member.created_at ? formatDisplayDate(member.created_at) : '-'}
                      </TableCell>
                      <TableCell align="right" sx={{ py: 1 }}>
                        {member.role !== 'owner' && (
                          <Tooltip title="Remove member">
                            <IconButton size="small" color="error" onClick={() => handleRemoveMember(member)}
                              disabled={removingId === member.id}>
                              {removingId === member.id ? <CircularProgress size={16} /> : <DeleteIcon sx={{ fontSize: 16 }} />}
                            </IconButton>
                          </Tooltip>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Paper>

      {/* Invite Member Dialog */}
      <Dialog open={inviteDialogOpen} onClose={() => setInviteDialogOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pb: 1 }}>
          <PersonAddIcon sx={{ color: '#8b5cf6' }} />
          Add Team Member
        </DialogTitle>
        <Divider />
        <DialogContent sx={{ pt: 2 }}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
            <Alert severity="info" icon={false} sx={{ borderRadius: 2, py: 0.5, background: 'linear-gradient(135deg, #3b82f610 0%, #6366f110 100%)', border: '1px solid #6366f130' }}>
              <Typography variant="body2" fontSize="0.8rem">
                The user must have a registered account. Enter their registered email to add them.
              </Typography>
            </Alert>
            <TextField
              label="Email Address"
              type="email"
              value={inviteForm.email}
              onChange={(e) => setInviteForm(prev => ({ ...prev, email: e.target.value }))}
              fullWidth size="small"
              placeholder="teammate@company.com"
              sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2 } }}
            />
            <FormControl fullWidth size="small">
              <InputLabel>Access Role</InputLabel>
              <Select
                value={inviteForm.role}
                onChange={(e) => setInviteForm(prev => ({ ...prev, role: e.target.value }))}
                label="Access Role"
                sx={{ borderRadius: 2 }}
              >
                <MenuItem value="viewer">
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography fontSize="0.85rem">👁️ Viewer</Typography>
                    <Typography variant="caption" color="text.secondary">— Read-only access</Typography>
                  </Box>
                </MenuItem>
                <MenuItem value="editor">
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography fontSize="0.85rem">✏️ Editor</Typography>
                    <Typography variant="caption" color="text.secondary">— Can edit data</Typography>
                  </Box>
                </MenuItem>
                <MenuItem value="admin">
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography fontSize="0.85rem">🛡️ Admin</Typography>
                    <Typography variant="caption" color="text.secondary">— Full access + manage team</Typography>
                  </Box>
                </MenuItem>
              </Select>
            </FormControl>
          </Box>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setInviteDialogOpen(false)} disabled={inviting} sx={{ textTransform: 'none', borderRadius: 2 }}>Cancel</Button>
          <Button variant="contained" onClick={handleInviteMember} disabled={inviting}
            sx={{ background: 'linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%)', borderRadius: 2, textTransform: 'none' }}>
            {inviting ? <CircularProgress size={20} /> : 'Add Member'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Create/Edit FY Dialog */}
      <Dialog open={fyDialogOpen} onClose={() => setFyDialogOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pb: 1 }}>
          <CalendarIcon sx={{ color: '#6366f1' }} />
          {editingFY ? 'Edit Financial Year' : 'Add Financial Year'}
        </DialogTitle>
        <Divider />
        <DialogContent sx={{ pt: 2 }}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
            {!editingFY && (
              <TextField
                select
                label="Client"
                value={fyForm.client_id}
                onChange={(e) => setFyForm(prev => ({ ...prev, client_id: e.target.value }))}
                SelectProps={{ native: true }}
                fullWidth size="small"
              >
                <option value="">Select Client</option>
                {clients.map(c => (
                  <option key={c.id} value={c.id}>{c.name} {c.gstin ? `(${c.gstin})` : ''}</option>
                ))}
              </TextField>
            )}
            {editingFY && (
              <Alert severity="info" sx={{ borderRadius: 2, py: 0 }}>
                Client: <strong>{editingFY.clientName}</strong>
              </Alert>
            )}
            <TextField
              label="FY Name"
              value={fyForm.name}
              onChange={(e) => setFyForm(prev => ({ ...prev, name: e.target.value }))}
              fullWidth size="small"
              placeholder="e.g., FY 2024-25"
              helperText="Tip: Set start date first to auto-suggest name"
            />
            {!editingFY && (
              <>
                <TextField
                  label="Start Date"
                  type="date"
                  value={fyForm.year_start}
                  onChange={(e) => { setFyForm(prev => ({ ...prev, year_start: e.target.value })); }}
                  onBlur={suggestFYName}
                  fullWidth size="small"
                  InputLabelProps={{ shrink: true }}
                />
                <TextField
                  label="End Date"
                  type="date"
                  value={fyForm.year_end}
                  onChange={(e) => setFyForm(prev => ({ ...prev, year_end: e.target.value }))}
                  fullWidth size="small"
                  InputLabelProps={{ shrink: true }}
                />
              </>
            )}
          </Box>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setFyDialogOpen(false)} sx={{ textTransform: 'none' }}>Cancel</Button>
          <Button variant="contained" onClick={handleFYSave}
            sx={{ background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', borderRadius: 2, textTransform: 'none' }}>
            {editingFY ? 'Update' : 'Create'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default Settings;
