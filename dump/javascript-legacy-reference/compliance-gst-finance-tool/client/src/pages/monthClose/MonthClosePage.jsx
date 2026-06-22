import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  Divider,
  FormControl,
  Grid,
  InputLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Select,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import {
  AccountBalanceWallet,
  AssignmentTurnedIn,
  CheckCircle,
  Download,
  FactCheck,
  Lock,
  LockOpen,
  PendingActions,
  Print,
  Refresh,
  Rule,
  UploadFile,
  WarningAmber,
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import ClientSelector from '../../components/common/ClientSelector';
import FinancialYearSelector from '../../components/common/FinancialYearSelector';
import { monthCloseAPI } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';
import { formatReturnPeriodShort, getSuggestedReturnPeriod } from '../../utils/dateUtils';

const GSTR1A_STATUSES = [
  { value: 'NOT_REVIEWED', label: 'Not Reviewed' },
  { value: 'REQUIRED', label: 'Required' },
  { value: 'IN_PROGRESS', label: 'In Progress' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'NOT_REQUIRED', label: 'Not Required' },
];

const REGISTRATION_TYPES = [
  { value: 'regular', label: 'Regular' },
  { value: 'qrmp', label: 'QRMP' },
  { value: 'composition', label: 'Composition' },
  { value: 'isd', label: 'ISD' },
  { value: 'tds_tcs', label: 'TDS/TCS' },
];

const PMT06_STATUSES = [
  { value: 'NOT_REQUIRED', label: 'Not Required' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'PREPARED', label: 'Prepared' },
  { value: 'PAID', label: 'Paid' },
  { value: 'FAILED', label: 'Failed' },
];

const emptyProfile = {
  registrationType: 'regular',
  filingFrequency: 'monthly',
  qrmpEnabled: false,
  iffEnabled: false,
  iffMonths: [1, 2],
  pmt06Required: false,
  notes: '',
};

const emptyPmt06 = {
  challanStatus: 'PENDING',
  challanDate: '',
  challanRef: '',
  amount: 0,
  notes: '',
};

const formatCurrency = (value) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(value || 0));

const downloadBlob = (blob, filename) => {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
};

const openBlob = (blob) => {
  const url = window.URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener,noreferrer');
  setTimeout(() => window.URL.revokeObjectURL(url), 30000);
};

const chipColor = (status) => {
  const normalized = String(status || '').toUpperCase();
  if (['READY_FOR_REVIEW', 'APPROVED', 'FILED', 'FROZEN', 'COMPLETED', 'PAID', 'NOT_REQUIRED'].includes(normalized)) return 'success';
  if (['BLOCKED', 'FAILED', 'REQUIRED'].includes(normalized)) return 'error';
  if (['PENDING', 'IN_PROGRESS', 'NOT_REVIEWED', 'REOPENED'].includes(normalized)) return 'warning';
  return 'default';
};

const severityColor = (severity) => {
  if (severity === 'error') return 'error';
  if (severity === 'warning') return 'warning';
  if (severity === 'success') return 'success';
  return 'info';
};

const buildFyForSuggestion = (fy) => {
  if (!fy) return null;
  const startDate = fy.year_start || fy.start_date;
  const endDate = fy.year_end || fy.end_date;
  if (!startDate || !endDate) return null;
  return {
    startYear: new Date(startDate).getFullYear(),
    endYear: new Date(endDate).getFullYear(),
  };
};

const SummaryCard = ({ icon, label, value, helper, color = 'primary', progress }) => (
  <Card sx={{ height: '100%', borderRadius: 2 }}>
    <CardContent>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Box sx={{ color: color === 'default' ? 'text.secondary' : `${color}.main`, display: 'flex' }}>{icon}</Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" fontWeight={700}>
            {label}
          </Typography>
          <Typography variant="h6" fontWeight={800} noWrap>
            {value}
          </Typography>
        </Box>
      </Stack>
      {progress !== undefined && (
        <LinearProgress
          variant="determinate"
          value={Number(progress || 0)}
          color={color === 'default' ? 'primary' : color}
          sx={{ mt: 1.5, height: 7, borderRadius: 4 }}
        />
      )}
      {helper && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {helper}
        </Typography>
      )}
    </CardContent>
  </Card>
);

const MonthClosePage = () => {
  const {
    selectedClient,
    selectedFinancialYear,
    selectFinancialYear,
    selectedReturnPeriod,
    selectReturnPeriod,
  } = useWorkspace();

  const [tab, setTab] = useState(0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [profileForm, setProfileForm] = useState(emptyProfile);
  const [gstr1aForm, setGstr1aForm] = useState({
    status: 'NOT_REVIEWED',
    notes: '',
    requiredOverride: '',
  });
  const [pmt06Form, setPmt06Form] = useState(emptyPmt06);
  const [approvalNotes, setApprovalNotes] = useState('');
  const [freezeNotes, setFreezeNotes] = useState('');

  const period = selectedReturnPeriod;

  useEffect(() => {
    if (!selectedReturnPeriod && selectedFinancialYear) {
      const suggested = getSuggestedReturnPeriod(buildFyForSuggestion(selectedFinancialYear));
      if (suggested) selectReturnPeriod(suggested);
    }
  }, [selectedFinancialYear, selectedReturnPeriod, selectReturnPeriod]);

  const loadData = useCallback(async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || !period) return;
    setLoading(true);
    try {
      const res = await monthCloseAPI.getPeriod(selectedClient.id, period, {
        financialYearId: selectedFinancialYear.id,
      });
      const nextData = res.data?.data || null;
      setData(nextData);
      setProfileForm({ ...emptyProfile, ...(nextData?.profile || {}) });
      setGstr1aForm({
        status: nextData?.gstr1a?.status || 'NOT_REVIEWED',
        notes: nextData?.gstr1a?.notes || '',
        requiredOverride:
          typeof nextData?.status?.gstr1aRequiredOverride === 'boolean'
            ? String(nextData.status.gstr1aRequiredOverride)
            : '',
      });
      setPmt06Form({
        ...emptyPmt06,
        ...(nextData?.pmt06?.challan || {}),
        challanDate: nextData?.pmt06?.challan?.challanDate || '',
      });
      setApprovalNotes(nextData?.status?.approvalNotes || '');
      setFreezeNotes(nextData?.status?.freezeNotes || '');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to load month close');
    } finally {
      setLoading(false);
    }
  }, [selectedClient?.id, selectedFinancialYear?.id, period]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const saveProfile = async () => {
    if (!selectedClient?.id) return;
    setSaving(true);
    try {
      await monthCloseAPI.saveProfile(selectedClient.id, profileForm);
      toast.success('GST profile saved');
      await loadData();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to save GST profile');
    } finally {
      setSaving(false);
    }
  };

  const saveGstr1a = async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || !period) return;
    setSaving(true);
    try {
      await monthCloseAPI.updateGstr1a(selectedClient.id, period, {
        financialYearId: selectedFinancialYear.id,
        status: gstr1aForm.status,
        notes: gstr1aForm.notes,
        requiredOverride: gstr1aForm.requiredOverride === '' ? null : gstr1aForm.requiredOverride === 'true',
      });
      toast.success('GSTR-1A status saved');
      await loadData();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to save GSTR-1A status');
    } finally {
      setSaving(false);
    }
  };

  const savePmt06 = async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || !period) return;
    setSaving(true);
    try {
      await monthCloseAPI.updatePmt06(selectedClient.id, period, {
        financialYearId: selectedFinancialYear.id,
        ...pmt06Form,
      });
      toast.success('PMT-06 tracking saved');
      await loadData();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to save PMT-06');
    } finally {
      setSaving(false);
    }
  };

  const updateApproval = async (action) => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || !period) return;
    setSaving(true);
    try {
      await monthCloseAPI.updateApproval(selectedClient.id, period, {
        financialYearId: selectedFinancialYear.id,
        action,
        notes: approvalNotes,
      });
      toast.success(action === 'APPROVE' ? 'Month close approved' : 'Month close reopened');
      await loadData();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update approval');
    } finally {
      setSaving(false);
    }
  };

  const updateFreeze = async (freeze) => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || !period) return;
    setSaving(true);
    try {
      await monthCloseAPI.updateFreeze(selectedClient.id, period, {
        financialYearId: selectedFinancialYear.id,
        freeze,
        notes: freezeNotes,
      });
      toast.success(freeze ? 'Month close frozen' : 'Month close unfrozen');
      await loadData();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update freeze status');
    } finally {
      setSaving(false);
    }
  };

  const requestRollback = async (upload) => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || !period) return;
    setSaving(true);
    try {
      await monthCloseAPI.requestUploadRollback(selectedClient.id, upload.id, {
        financialYearId: selectedFinancialYear.id,
        returnPeriod: period,
        reason: 'Rollback requested from month close upload health.',
      });
      toast.success('Rollback requested');
      await loadData();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to request rollback');
    } finally {
      setSaving(false);
    }
  };

  const exportExcel = async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || !period) return;
    try {
      const res = await monthCloseAPI.exportReviewPack(selectedClient.id, period, {
        financialYearId: selectedFinancialYear.id,
      });
      downloadBlob(res.data, `gst-review-pack-${period}.xlsx`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to export review pack');
    }
  };

  const exportPrint = async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || !period) return;
    try {
      const res = await monthCloseAPI.exportReviewPackHtml(selectedClient.id, period, {
        financialYearId: selectedFinancialYear.id,
      });
      openBlob(res.data);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to open print review pack');
    }
  };

  const readiness = data?.readiness || {};
  const periodLabel = period ? formatReturnPeriodShort(period) : 'Period';
  const pendingCount = data?.pendingActions?.reduce((sum, item) => sum + Number(item.count || 1), 0) || 0;

  const dataCards = useMemo(() => {
    const counts = data?.dataCounts || {};
    return [
      counts.gstr1,
      counts.gstr2b,
      counts.booksSales,
      counts.booksPurchases,
      counts.gstr3b,
    ].filter(Boolean);
  }, [data]);

  if (!selectedClient) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="info">Select a client to open GST month close.</Alert>
        <Box sx={{ mt: 2 }}>
          <ClientSelector />
        </Box>
      </Box>
    );
  }

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={2} sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h4" fontWeight={850}>GST Month Close</Typography>
          <Typography variant="body2" color="text.secondary">
            {selectedClient?.name || 'Client'} | {periodLabel}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Button variant="outlined" startIcon={<Refresh />} onClick={loadData} disabled={loading}>
            Refresh
          </Button>
          <Button variant="outlined" startIcon={<Download />} onClick={exportExcel} disabled={!data}>
            Excel Pack
          </Button>
          <Button variant="outlined" startIcon={<Print />} onClick={exportPrint} disabled={!data}>
            Print/PDF
          </Button>
        </Stack>
      </Stack>

      <Paper sx={{ p: 2, mb: 2, borderRadius: 2 }}>
        <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} alignItems={{ lg: 'center' }}>
          <ClientSelector />
          <FinancialYearSelector
            clientId={selectedClient.id}
            selectedFinancialYear={selectedFinancialYear}
            onFinancialYearChange={selectFinancialYear}
            selectedReturnPeriod={selectedReturnPeriod}
            onReturnPeriodChange={selectReturnPeriod}
            showReturnPeriod
          />
          {data?.profile && (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Chip label={data.profile.registrationType?.toUpperCase()} color="primary" size="small" />
              <Chip label={data.profile.filingFrequency === 'quarterly' ? 'QRMP / Quarterly' : 'Monthly'} color="secondary" size="small" />
              <Chip label={`Data ${data.uploadHealth?.completeness?.ready || 0}/${data.uploadHealth?.completeness?.total || 0}`} size="small" />
            </Stack>
          )}
        </Stack>
      </Paper>

      {!selectedFinancialYear || !period ? (
        <Alert severity="info">Select a financial year and return period to load month close.</Alert>
      ) : loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
          <CircularProgress />
        </Box>
      ) : !data ? (
        <Alert severity="warning">Month close data is not available.</Alert>
      ) : (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid item xs={12} md={3}>
              <SummaryCard
                icon={<FactCheck />}
                label="Filing Readiness"
                value={readiness.status || 'Blocked'}
                helper={`${readiness.blockers?.length || 0} blocker(s)`}
                color={chipColor(readiness.status)}
                progress={readiness.score || 0}
              />
            </Grid>
            <Grid item xs={12} md={3}>
              <SummaryCard
                icon={<PendingActions />}
                label="Pending Actions"
                value={pendingCount}
                helper="Across uploads, recon, IMS, 3B, ledgers, notices"
                color={pendingCount ? 'warning' : 'success'}
              />
            </Grid>
            <Grid item xs={12} md={3}>
              <SummaryCard
                icon={<Rule />}
                label="GSTR-1A Check"
                value={data.gstr1a.required ? data.gstr1a.status : 'Not Required'}
                helper={data.gstr1a.required ? 'Same-period amendment review applies' : 'No amendment blocker detected'}
                color={chipColor(data.gstr1a.required ? data.gstr1a.status : 'NOT_REQUIRED')}
              />
            </Grid>
            <Grid item xs={12} md={3}>
              <SummaryCard
                icon={<AccountBalanceWallet />}
                label="PMT-06 / IFF"
                value={data.pmt06.pmt06Required ? data.pmt06.challan.challanStatus : 'Not Required'}
                helper={data.pmt06.iffApplicable ? 'IFF month enabled' : 'IFF not applicable'}
                color={chipColor(data.pmt06.challan.challanStatus)}
              />
            </Grid>
          </Grid>

          <Grid container spacing={2} sx={{ mb: 2 }}>
            {dataCards.map((item) => (
              <Grid item xs={6} md={2.4} key={item.label}>
                <Paper sx={{ p: 1.5, borderRadius: 2 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={700}>
                    {item.label}
                  </Typography>
                  <Typography variant="h6" fontWeight={800}>{item.count || 0}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {formatCurrency(item.taxableValue)}
                  </Typography>
                </Paper>
              </Grid>
            ))}
          </Grid>

          <Paper sx={{ borderRadius: 2, overflow: 'hidden' }}>
            <Tabs
              value={tab}
              onChange={(_, next) => setTab(next)}
              variant="scrollable"
              scrollButtons="auto"
              sx={{ borderBottom: 1, borderColor: 'divider' }}
            >
              <Tab label="Close Dashboard" />
              <Tab label="Pending Actions" />
              <Tab label="GST Profile" />
              <Tab label="Upload Health" />
              <Tab label="Reconciliation" />
              <Tab label="Review Pack" />
            </Tabs>

            <Box sx={{ p: 2 }}>
              {tab === 0 && (
                <Grid container spacing={2}>
                  <Grid item xs={12} lg={7}>
                    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                        <Typography variant="h6" fontWeight={800}>Filing Readiness</Typography>
                        <Chip label={readiness.status} color={chipColor(readiness.status)} />
                      </Stack>
                      <LinearProgress
                        variant="determinate"
                        value={readiness.score || 0}
                        color={chipColor(readiness.status) === 'default' ? 'primary' : chipColor(readiness.status)}
                        sx={{ height: 10, borderRadius: 5, mb: 2 }}
                      />
                      <Stack spacing={1}>
                        {(readiness.blockers || []).length === 0 ? (
                          <Alert severity="success">No filing blockers detected for this period.</Alert>
                        ) : (
                          readiness.blockers.map((item, index) => (
                            <Alert key={`${item.module}-${index}`} severity={severityColor(item.severity)}>
                              {item.title || item.details}
                            </Alert>
                          ))
                        )}
                      </Stack>
                    </Paper>
                  </Grid>
                  <Grid item xs={12} lg={5}>
                    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                      <Typography variant="h6" fontWeight={800} sx={{ mb: 1.5 }}>Approval & Freeze</Typography>
                      <Stack spacing={1.5}>
                        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                          <Chip label={`Approval: ${data.status.approvalStatus}`} color={chipColor(data.status.approvalStatus)} />
                          <Chip label={data.status.isFrozen ? 'Frozen' : 'Open'} color={data.status.isFrozen ? 'success' : 'default'} />
                          <Chip label={`GSTR-3B: ${data.filing.filingStatus}`} color={data.filing.filed ? 'success' : 'warning'} />
                        </Stack>
                        <TextField
                          label="Approval notes"
                          value={approvalNotes}
                          onChange={(event) => setApprovalNotes(event.target.value)}
                          multiline
                          minRows={2}
                          size="small"
                        />
                        <Stack direction="row" spacing={1}>
                          <Button
                            variant="contained"
                            startIcon={<AssignmentTurnedIn />}
                            disabled={saving}
                            onClick={() => updateApproval('APPROVE')}
                          >
                            Approve
                          </Button>
                          <Button
                            variant="outlined"
                            disabled={saving}
                            onClick={() => updateApproval('REOPEN')}
                          >
                            Reopen
                          </Button>
                        </Stack>
                        <Divider />
                        <TextField
                          label="Freeze notes"
                          value={freezeNotes}
                          onChange={(event) => setFreezeNotes(event.target.value)}
                          size="small"
                        />
                        <Stack direction="row" spacing={1}>
                          <Button
                            variant="contained"
                            color="success"
                            startIcon={<Lock />}
                            disabled={saving || data.status.isFrozen}
                            onClick={() => updateFreeze(true)}
                          >
                            Freeze
                          </Button>
                          <Button
                            variant="outlined"
                            startIcon={<LockOpen />}
                            disabled={saving || !data.status.isFrozen}
                            onClick={() => updateFreeze(false)}
                          >
                            Unfreeze
                          </Button>
                        </Stack>
                      </Stack>
                    </Paper>
                  </Grid>
                </Grid>
              )}

              {tab === 1 && (
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Module</TableCell>
                        <TableCell>Severity</TableCell>
                        <TableCell>Action</TableCell>
                        <TableCell>Details</TableCell>
                        <TableCell align="right">Count</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.pendingActions.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={5} align="center">No pending actions.</TableCell>
                        </TableRow>
                      ) : (
                        data.pendingActions.map((item, index) => (
                          <TableRow key={`${item.module}-${index}`} hover>
                            <TableCell>{item.module}</TableCell>
                            <TableCell>
                              <Chip size="small" label={item.severity} color={severityColor(item.severity)} />
                            </TableCell>
                            <TableCell>{item.title}</TableCell>
                            <TableCell>{item.details}</TableCell>
                            <TableCell align="right">{item.count || 1}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}

              {tab === 2 && (
                <Grid container spacing={2}>
                  <Grid item xs={12} lg={6}>
                    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                      <Typography variant="h6" fontWeight={800} sx={{ mb: 2 }}>Client GST Profile</Typography>
                      <Grid container spacing={2}>
                        <Grid item xs={12} md={6}>
                          <FormControl fullWidth size="small">
                            <InputLabel>Registration Type</InputLabel>
                            <Select
                              label="Registration Type"
                              value={profileForm.registrationType}
                              onChange={(event) => {
                                const value = event.target.value;
                                setProfileForm((prev) => ({
                                  ...prev,
                                  registrationType: value,
                                  qrmpEnabled: value === 'qrmp' || prev.qrmpEnabled,
                                  filingFrequency: value === 'qrmp' ? 'quarterly' : prev.filingFrequency,
                                  pmt06Required: value === 'qrmp' || prev.pmt06Required,
                                }));
                              }}
                            >
                              {REGISTRATION_TYPES.map((item) => (
                                <MenuItem key={item.value} value={item.value}>{item.label}</MenuItem>
                              ))}
                            </Select>
                          </FormControl>
                        </Grid>
                        <Grid item xs={12} md={6}>
                          <FormControl fullWidth size="small">
                            <InputLabel>Filing Frequency</InputLabel>
                            <Select
                              label="Filing Frequency"
                              value={profileForm.filingFrequency}
                              onChange={(event) => setProfileForm((prev) => ({ ...prev, filingFrequency: event.target.value }))}
                            >
                              <MenuItem value="monthly">Monthly</MenuItem>
                              <MenuItem value="quarterly">Quarterly / QRMP</MenuItem>
                            </Select>
                          </FormControl>
                        </Grid>
                        <Grid item xs={12}>
                          <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
                            <Chip
                              icon={profileForm.qrmpEnabled ? <CheckCircle /> : undefined}
                              clickable
                              color={profileForm.qrmpEnabled ? 'primary' : 'default'}
                              label="QRMP"
                              onClick={() => setProfileForm((prev) => ({
                                ...prev,
                                qrmpEnabled: !prev.qrmpEnabled,
                                filingFrequency: !prev.qrmpEnabled ? 'quarterly' : 'monthly',
                                pmt06Required: !prev.qrmpEnabled || prev.pmt06Required,
                              }))}
                            />
                            <Chip
                              icon={profileForm.iffEnabled ? <CheckCircle /> : undefined}
                              clickable
                              color={profileForm.iffEnabled ? 'secondary' : 'default'}
                              label="IFF Enabled"
                              onClick={() => setProfileForm((prev) => ({ ...prev, iffEnabled: !prev.iffEnabled }))}
                            />
                            <Chip
                              icon={profileForm.pmt06Required ? <CheckCircle /> : undefined}
                              clickable
                              color={profileForm.pmt06Required ? 'warning' : 'default'}
                              label="PMT-06 Required"
                              onClick={() => setProfileForm((prev) => ({ ...prev, pmt06Required: !prev.pmt06Required }))}
                            />
                          </Stack>
                        </Grid>
                        <Grid item xs={12}>
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Typography variant="body2" color="text.secondary">IFF Months</Typography>
                            {[1, 2].map((month) => (
                              <Chip
                                key={month}
                                label={`Month ${month}`}
                                clickable
                                color={profileForm.iffMonths?.includes(month) ? 'primary' : 'default'}
                                onClick={() => setProfileForm((prev) => {
                                  const current = new Set(prev.iffMonths || []);
                                  if (current.has(month)) current.delete(month); else current.add(month);
                                  return { ...prev, iffMonths: Array.from(current).sort() };
                                })}
                              />
                            ))}
                          </Stack>
                        </Grid>
                        <Grid item xs={12}>
                          <TextField
                            label="Profile notes"
                            value={profileForm.notes || ''}
                            onChange={(event) => setProfileForm((prev) => ({ ...prev, notes: event.target.value }))}
                            fullWidth
                            multiline
                            minRows={2}
                            size="small"
                          />
                        </Grid>
                        <Grid item xs={12}>
                          <Button variant="contained" onClick={saveProfile} disabled={saving}>
                            Save Profile
                          </Button>
                        </Grid>
                      </Grid>
                    </Paper>
                  </Grid>
                  <Grid item xs={12} lg={6}>
                    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                      <Typography variant="h6" fontWeight={800} sx={{ mb: 2 }}>GSTR-1A / PMT-06</Typography>
                      <Stack spacing={2}>
                        <Grid container spacing={1.5}>
                          <Grid item xs={12} md={5}>
                            <FormControl fullWidth size="small">
                              <InputLabel>GSTR-1A Status</InputLabel>
                              <Select
                                label="GSTR-1A Status"
                                value={gstr1aForm.status}
                                onChange={(event) => setGstr1aForm((prev) => ({ ...prev, status: event.target.value }))}
                              >
                                {GSTR1A_STATUSES.map((item) => (
                                  <MenuItem key={item.value} value={item.value}>{item.label}</MenuItem>
                                ))}
                              </Select>
                            </FormControl>
                          </Grid>
                          <Grid item xs={12} md={4}>
                            <FormControl fullWidth size="small">
                              <InputLabel>Required Override</InputLabel>
                              <Select
                                label="Required Override"
                                value={gstr1aForm.requiredOverride}
                                onChange={(event) => setGstr1aForm((prev) => ({ ...prev, requiredOverride: event.target.value }))}
                              >
                                <MenuItem value="">Auto</MenuItem>
                                <MenuItem value="true">Required</MenuItem>
                                <MenuItem value="false">Not Required</MenuItem>
                              </Select>
                            </FormControl>
                          </Grid>
                          <Grid item xs={12} md={3}>
                            <Button fullWidth variant="outlined" onClick={saveGstr1a} disabled={saving}>
                              Save
                            </Button>
                          </Grid>
                          <Grid item xs={12}>
                            <TextField
                              fullWidth
                              size="small"
                              label="GSTR-1A notes"
                              value={gstr1aForm.notes}
                              onChange={(event) => setGstr1aForm((prev) => ({ ...prev, notes: event.target.value }))}
                            />
                          </Grid>
                        </Grid>
                        <Divider />
                        <Grid container spacing={1.5}>
                          <Grid item xs={12} md={4}>
                            <FormControl fullWidth size="small">
                              <InputLabel>PMT-06 Status</InputLabel>
                              <Select
                                label="PMT-06 Status"
                                value={pmt06Form.challanStatus}
                                onChange={(event) => setPmt06Form((prev) => ({ ...prev, challanStatus: event.target.value }))}
                              >
                                {PMT06_STATUSES.map((item) => (
                                  <MenuItem key={item.value} value={item.value}>{item.label}</MenuItem>
                                ))}
                              </Select>
                            </FormControl>
                          </Grid>
                          <Grid item xs={12} md={4}>
                            <TextField
                              fullWidth
                              type="date"
                              size="small"
                              label="Challan Date"
                              value={pmt06Form.challanDate || ''}
                              onChange={(event) => setPmt06Form((prev) => ({ ...prev, challanDate: event.target.value }))}
                              InputLabelProps={{ shrink: true }}
                            />
                          </Grid>
                          <Grid item xs={12} md={4}>
                            <TextField
                              fullWidth
                              size="small"
                              label="Challan Ref"
                              value={pmt06Form.challanRef || ''}
                              onChange={(event) => setPmt06Form((prev) => ({ ...prev, challanRef: event.target.value }))}
                            />
                          </Grid>
                          <Grid item xs={12} md={4}>
                            <TextField
                              fullWidth
                              type="number"
                              size="small"
                              label="Amount"
                              value={pmt06Form.amount || 0}
                              onChange={(event) => setPmt06Form((prev) => ({ ...prev, amount: event.target.value }))}
                            />
                          </Grid>
                          <Grid item xs={12} md={8}>
                            <TextField
                              fullWidth
                              size="small"
                              label="PMT-06 notes"
                              value={pmt06Form.notes || ''}
                              onChange={(event) => setPmt06Form((prev) => ({ ...prev, notes: event.target.value }))}
                            />
                          </Grid>
                          <Grid item xs={12}>
                            <Button variant="contained" onClick={savePmt06} disabled={saving}>
                              Save PMT-06
                            </Button>
                          </Grid>
                        </Grid>
                      </Stack>
                    </Paper>
                  </Grid>
                </Grid>
              )}

              {tab === 3 && (
                <Grid container spacing={2}>
                  <Grid item xs={12} md={4}>
                    <Alert severity={data.uploadHealth.missingPeriods.length ? 'warning' : 'success'} icon={<UploadFile />}>
                      {data.uploadHealth.completeness.ready}/{data.uploadHealth.completeness.total} source groups loaded.
                    </Alert>
                    <Stack spacing={1} sx={{ mt: 2 }}>
                      {data.uploadHealth.missingPeriods.map((item) => (
                        <Chip key={item.key} label={`${item.label} missing`} color="warning" variant="outlined" />
                      ))}
                      {data.uploadHealth.duplicateUploads.map((item) => (
                        <Chip key={`${item.upload_type}-${item.filename}`} label={`Duplicate: ${item.upload_type}`} color="warning" variant="outlined" />
                      ))}
                    </Stack>
                  </Grid>
                  <Grid item xs={12} md={8}>
                    <TableContainer>
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>Upload</TableCell>
                            <TableCell>Status</TableCell>
                            <TableCell align="right">Success</TableCell>
                            <TableCell align="right">Failed</TableCell>
                            <TableCell>Action</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {data.uploads.rows.length === 0 ? (
                            <TableRow>
                              <TableCell colSpan={5} align="center">No uploads found for this period.</TableCell>
                            </TableRow>
                          ) : (
                            data.uploads.rows.map((upload) => (
                              <TableRow key={upload.id} hover>
                                <TableCell>
                                  <Typography variant="body2">{upload.original_filename || upload.file_name}</Typography>
                                  <Typography variant="caption" color="text.secondary">{upload.upload_type}</Typography>
                                </TableCell>
                                <TableCell>
                                  <Chip size="small" label={upload.status} color={chipColor(upload.status)} />
                                </TableCell>
                                <TableCell align="right">{upload.records_success || 0}</TableCell>
                                <TableCell align="right">{upload.records_failed || 0}</TableCell>
                                <TableCell>
                                  <Button size="small" onClick={() => requestRollback(upload)} disabled={saving || upload.status === 'rollback_requested'}>
                                    Rollback Request
                                  </Button>
                                </TableCell>
                              </TableRow>
                            ))
                          )}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  </Grid>
                </Grid>
              )}

              {tab === 4 && (
                <Stack spacing={2}>
                  {data.reconciliation.streams.map((stream) => (
                    <Paper key={stream.key} variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1} sx={{ mb: 1 }}>
                        <Box>
                          <Typography variant="h6" fontWeight={800}>{stream.label}</Typography>
                          <Typography variant="body2" color="text.secondary">
                            Tolerance {formatCurrency(stream.tolerance)} | Avg score {Math.round(stream.summary.averageScore || 0)}
                          </Typography>
                        </Box>
                        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                          <Chip size="small" label={`Exact ${stream.summary.exact}`} color="success" />
                          <Chip size="small" label={`Fuzzy ${stream.summary.fuzzy}`} color="warning" />
                          <Chip size="small" label={`Manual ${stream.summary.manual}`} color="info" />
                          <Chip size="small" label={`Pending ${stream.summary.pending}`} color={stream.summary.pending ? 'warning' : 'success'} />
                        </Stack>
                      </Stack>
                      <TableContainer>
                        <Table size="small">
                          <TableHead>
                            <TableRow>
                              <TableCell>Document</TableCell>
                              <TableCell>Match</TableCell>
                              <TableCell align="right">Score</TableCell>
                              <TableCell>Explanation</TableCell>
                              <TableCell>Confirmed</TableCell>
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {stream.explanations.length === 0 ? (
                              <TableRow>
                                <TableCell colSpan={5} align="center">No match explanation rows available.</TableCell>
                              </TableRow>
                            ) : (
                              stream.explanations.map((item) => (
                                <TableRow key={item.id} hover>
                                  <TableCell>{item.documentNumber}</TableCell>
                                  <TableCell>{item.matchType}</TableCell>
                                  <TableCell align="right">{Math.round(item.matchScore || 0)}</TableCell>
                                  <TableCell>{item.reason}</TableCell>
                                  <TableCell>
                                    <Chip size="small" label={item.isConfirmed ? 'Yes' : 'No'} color={item.isConfirmed ? 'success' : 'warning'} />
                                  </TableCell>
                                </TableRow>
                              ))
                            )}
                          </TableBody>
                        </Table>
                      </TableContainer>
                    </Paper>
                  ))}
                </Stack>
              )}

              {tab === 5 && (
                <Grid container spacing={2}>
                  <Grid item xs={12} md={6}>
                    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                      <Typography variant="h6" fontWeight={800} sx={{ mb: 1 }}>CA Review Pack</Typography>
                      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                        Includes source health, reconciliation summary, exceptions, IMS status, PMT-06, and sign-off sheet.
                      </Typography>
                      <Stack direction="row" spacing={1}>
                        <Button variant="contained" startIcon={<Download />} onClick={exportExcel}>
                          Export Excel
                        </Button>
                        <Button variant="outlined" startIcon={<Print />} onClick={exportPrint}>
                          Print/PDF
                        </Button>
                      </Stack>
                    </Paper>
                  </Grid>
                  <Grid item xs={12} md={6}>
                    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                      <Typography variant="h6" fontWeight={800} sx={{ mb: 1 }}>Evidence Log</Typography>
                      <Stack spacing={1}>
                        {data.events.length === 0 ? (
                          <Typography variant="body2" color="text.secondary">No month-close events yet.</Typography>
                        ) : (
                          data.events.slice(0, 8).map((event) => (
                            <Alert key={event.id} severity={severityColor(event.severity)} icon={<WarningAmber />}>
                              {event.event_type} | {event.actor_name || 'System'}
                            </Alert>
                          ))
                        )}
                      </Stack>
                    </Paper>
                  </Grid>
                </Grid>
              )}
            </Box>
          </Paper>
        </>
      )}
    </Box>
  );
};

export default MonthClosePage;
