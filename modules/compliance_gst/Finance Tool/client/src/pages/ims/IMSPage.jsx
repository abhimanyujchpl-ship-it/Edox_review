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
  MenuItem,
  Paper,
  Select,
  Stack,
  Tab,
  Tabs,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import {
  CheckCircle as AcceptIcon,
  CloudUpload as PushIcon,
  Clear as ClearIcon,
  Download as DownloadIcon,
  HourglassEmpty as PendingIcon,
  Refresh as RefreshIcon,
  ThumbDown as RejectIcon,
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import { imsAPI, reportsAPI } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';
import { getReturnPeriodRangeParams } from '../../utils/returnPeriodRange';
import { formatDisplayDate } from '../../utils/formatDate';

const STATUS_OPTIONS = [
  { value: 'ALL', label: 'All' },
  { value: 'ACCEPTED', label: 'Accepted' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'NO_ACTION', label: 'No Action' },
  { value: 'DEEMED_ACCEPTED', label: 'Deemed Accepted' },
];

const ACTIONS = [
  { status: 'ACCEPTED', label: 'Accept', icon: <AcceptIcon />, color: 'success' },
  { status: 'REJECTED', label: 'Reject', icon: <RejectIcon />, color: 'error' },
  { status: 'PENDING', label: 'Pending', icon: <PendingIcon />, color: 'warning' },
  { status: 'NO_ACTION', label: 'Clear', icon: <ClearIcon />, color: 'inherit' },
];

const statusColor = (status) => {
  switch (status) {
    case 'ACCEPTED':
    case 'DEEMED_ACCEPTED':
      return 'success';
    case 'REJECTED':
      return 'error';
    case 'PENDING':
      return 'warning';
    default:
      return 'default';
  }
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

const IMSPage = () => {
  const {
    selectedClient,
    selectedGstin,
    selectedFinancialYear,
    selectedReturnPeriod,
    selectedReturnPeriodRange,
  } = useWorkspace();

  const rangeParams = getReturnPeriodRangeParams(selectedReturnPeriodRange);
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(50);
  const [summary, setSummary] = useState(null);
  const [records, setRecords] = useState([]);
  const [total, setTotal] = useState(0);
  const [selectedIds, setSelectedIds] = useState([]);
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [actioning, setActioning] = useState(false);
  const [activeTab, setActiveTab] = useState(0);
  const [approvalStatus, setApprovalStatus] = useState('PENDING');
  const [approvals, setApprovals] = useState([]);
  const [approvalsTotal, setApprovalsTotal] = useState(0);
  const [approvalsLoading, setApprovalsLoading] = useState(false);
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [evidenceRows, setEvidenceRows] = useState([]);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [pushMessage, setPushMessage] = useState('');

  const baseParams = useMemo(() => {
    if (!selectedFinancialYear?.id) return null;
    const params = {
      financialYearId: selectedFinancialYear.id,
      status,
    };
    if (rangeParams) {
      Object.assign(params, rangeParams);
    } else if (selectedReturnPeriod) {
      params.returnPeriod = selectedReturnPeriod;
    }
    if (selectedGstin?.id) {
      params.gstin_id = selectedGstin.id;
    }
    return params;
  }, [
    selectedFinancialYear?.id,
    selectedGstin?.id,
    status,
    rangeParams?.start_date,
    rangeParams?.end_date,
    selectedReturnPeriod,
  ]);

  const loadData = useCallback(async () => {
    if (!selectedClient?.id || !baseParams) return;
    setLoading(true);
    try {
      const [summaryRes, recordsRes] = await Promise.all([
        imsAPI.getSummary(selectedClient.id, baseParams),
        imsAPI.getRecords(selectedClient.id, {
          ...baseParams,
          page: page + 1,
          limit: rowsPerPage,
        }),
      ]);
      setSummary(summaryRes.data?.data || null);
      setRecords(recordsRes.data?.data?.records || []);
      setTotal(recordsRes.data?.data?.total || 0);
      setSelectedIds([]);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to load IMS records');
    } finally {
      setLoading(false);
    }
  }, [selectedClient?.id, baseParams, page, rowsPerPage]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const loadApprovals = useCallback(async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id) return;
    setApprovalsLoading(true);
    try {
      const res = await imsAPI.getApprovals(selectedClient.id, {
        financialYearId: selectedFinancialYear.id,
        gstin_id: selectedGstin?.id || undefined,
        status: approvalStatus,
        page: 1,
        limit: 50,
      });
      setApprovals(res.data?.data?.rows || []);
      setApprovalsTotal(res.data?.data?.total || 0);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to load IMS approval queue');
    } finally {
      setApprovalsLoading(false);
    }
  }, [selectedClient?.id, selectedGstin?.id, selectedFinancialYear?.id, approvalStatus]);

  const loadEvidence = useCallback(async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id) return;
    setEvidenceLoading(true);
    try {
      const res = await reportsAPI.getAuditEvents(selectedClient.id, {
        financialYearId: selectedFinancialYear.id,
        limit: 200,
      });
      const rows = res.data?.data?.rows || [];
      setEvidenceRows(rows.filter((row) => row.module_key === 'ims'));
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to load IMS evidence log');
    } finally {
      setEvidenceLoading(false);
    }
  }, [selectedClient?.id, selectedFinancialYear?.id]);

  useEffect(() => {
    if (activeTab === 1) loadApprovals();
    if (activeTab === 2) loadEvidence();
  }, [activeTab, loadApprovals, loadEvidence]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allVisibleSelected = records.length > 0 && records.every((row) => selectedSet.has(row.id));

  const toggleAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !records.some((row) => row.id === id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...records.map((row) => row.id)])));
    }
  };

  const toggleRow = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const applyAction = async (actionStatus) => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || selectedIds.length === 0) return;
    setActioning(true);
    try {
      const res = await imsAPI.updateActions(selectedClient.id, {
        financialYearId: selectedFinancialYear.id,
        gstin_id: selectedGstin?.id || undefined,
        actionStatus,
        recordIds: selectedIds,
        notes,
      });
      toast.success(res.data?.message || 'IMS action updated');
      setNotes('');
      await loadData();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update IMS action');
    } finally {
      setActioning(false);
    }
  };

  const exportRecords = async () => {
    if (!selectedClient?.id || !baseParams) return;
    try {
      const res = await imsAPI.exportRecords(selectedClient.id, { ...baseParams, format: 'xlsx' });
      downloadBlob(res.data, `ims_${selectedFinancialYear?.year_name || selectedFinancialYear?.name || 'fy'}.xlsx`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to export IMS records');
    }
  };

  const decideApproval = async (approvalId, decision) => {
    if (!selectedClient?.id) return;
    setActioning(true);
    try {
      const res = await imsAPI.decideApproval(selectedClient.id, approvalId, {
        decision,
        gstin_id: selectedGstin?.id || undefined,
        reviewerNotes,
      });
      toast.success(res.data?.message || 'IMS approval updated');
      setReviewerNotes('');
      await Promise.all([loadApprovals(), loadData(), loadEvidence()]);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update approval request');
    } finally {
      setActioning(false);
    }
  };

  const pushSelectedToPortal = async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || selectedIds.length === 0 || !baseParams) return;
    setPushing(true);
    setPushMessage('');
    try {
      const res = await imsAPI.pushPortalInteractive(selectedClient.id, {
        financialYearId: selectedFinancialYear.id,
        gstin_id: selectedGstin?.id || undefined,
        recordIds: selectedIds,
        applyAllFiltered: false,
        filters: {
          returnPeriod: baseParams.returnPeriod,
          start_date: baseParams.start_date,
          end_date: baseParams.end_date,
        },
        status: baseParams.status,
        notes,
      });
      const message = res.data?.message || 'IMS actions pushed to portal';
      setPushMessage(message);
      toast.success(message);
      await Promise.all([loadData(), loadEvidence()]);
    } catch (error) {
      const message = error.response?.data?.message || 'Failed to push IMS actions to portal';
      setPushMessage(message);
      toast.error(message);
    } finally {
      setPushing(false);
    }
  };

  if (!selectedClient || !selectedFinancialYear) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="info">Please select a client and financial year to review IMS.</Alert>
      </Box>
    );
  }

  const totalSummary = summary?.summary || {};
  const statusBreakdown = summary?.statusBreakdown || [];

  return (
    <Box sx={{ p: 3 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} justifyContent="space-between" sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h4" fontWeight={800}>IMS / ITC Actions</Typography>
          <Typography variant="body2" color="text.secondary">
            Review GSTR-2B IMS status and apply local accept, reject, pending, or no-action decisions.
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center">
          <Button variant="outlined" startIcon={<RefreshIcon />} onClick={loadData} disabled={loading}>
            Refresh
          </Button>
          <Button variant="outlined" startIcon={<DownloadIcon />} onClick={exportRecords}>
            Export
          </Button>
        </Stack>
      </Stack>

      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid item xs={12} md={4}>
          <Card>
            <CardContent>
              <Typography variant="caption" color="text.secondary">Total IMS Records</Typography>
              <Typography variant="h5" fontWeight={800}>{totalSummary.total_records || 0}</Typography>
              <Typography variant="body2" color="text.secondary">
                Taxable {formatCurrency(totalSummary.total_taxable_value)} | Tax {formatCurrency(totalSummary.total_tax)}
              </Typography>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} md={8}>
          <Card>
            <CardContent>
              <Typography variant="caption" color="text.secondary">Status Breakdown</Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                {statusBreakdown.length === 0 ? (
                  <Chip label="No IMS data" size="small" />
                ) : (
                  statusBreakdown.map((item) => (
                    <Chip
                      key={item.status}
                      label={`${item.status}: ${item.count}`}
                      color={statusColor(item.status)}
                      size="small"
                    />
                  ))
                )}
              </Stack>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <Paper sx={{ borderRadius: 2, overflow: 'hidden' }}>
        <Tabs
          value={activeTab}
          onChange={(_, next) => setActiveTab(next)}
          variant="scrollable"
          scrollButtons="auto"
          sx={{ borderBottom: 1, borderColor: 'divider' }}
        >
          <Tab label="Recipient Actions" />
          <Tab label={`Approval Queue (${approvalsTotal || 0})`} />
          <Tab label="Evidence Log" />
        </Tabs>

        {activeTab === 0 && (
          <>
            {pushMessage && (
              <Alert severity={pushMessage.toLowerCase().includes('failed') ? 'error' : 'info'} sx={{ m: 2, mb: 0 }}>
                {pushMessage}
              </Alert>
            )}
            <Box sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}>
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
                <FormControl size="small" sx={{ minWidth: 180 }}>
                  <InputLabel>Status</InputLabel>
                  <Select
                    label="Status"
                    value={status}
                    onChange={(event) => {
                      setStatus(event.target.value);
                      setPage(0);
                    }}
                  >
                    {STATUS_OPTIONS.map((option) => (
                      <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>
                    ))}
                  </Select>
                </FormControl>
                <TextField
                  size="small"
                  label="Action notes"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  sx={{ minWidth: { md: 320 }, flex: 1 }}
                />
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  {ACTIONS.map((action) => (
                    <Button
                      key={action.status}
                      size="small"
                      variant="contained"
                      color={action.color}
                      startIcon={action.icon}
                      disabled={selectedIds.length === 0 || actioning}
                      onClick={() => applyAction(action.status)}
                    >
                      {action.label}
                    </Button>
                  ))}
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<PushIcon />}
                    disabled={selectedIds.length === 0 || pushing}
                    onClick={pushSelectedToPortal}
                  >
                    Push Selected
                  </Button>
                </Stack>
              </Stack>
            </Box>

            {loading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
                <CircularProgress />
              </Box>
            ) : (
              <>
                <TableContainer sx={{ maxHeight: 'calc(100vh - 430px)' }}>
                  <Table stickyHeader size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell padding="checkbox">
                          <Checkbox checked={allVisibleSelected} indeterminate={!allVisibleSelected && selectedIds.length > 0} onChange={toggleAllVisible} />
                        </TableCell>
                        <TableCell>Status</TableCell>
                        <TableCell>Period</TableCell>
                        <TableCell>Supplier</TableCell>
                        <TableCell>Invoice</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>Doc Type</TableCell>
                        <TableCell align="right">Taxable</TableCell>
                        <TableCell align="right">Tax</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {records.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={9} align="center">No IMS records found.</TableCell>
                        </TableRow>
                      ) : (
                        records.map((row) => {
                          const tax = Number(row.igst || 0) + Number(row.cgst || 0) + Number(row.sgst || 0) + Number(row.cess || 0);
                          return (
                            <TableRow key={row.id} hover selected={selectedSet.has(row.id)}>
                              <TableCell padding="checkbox">
                                <Checkbox checked={selectedSet.has(row.id)} onChange={() => toggleRow(row.id)} />
                              </TableCell>
                              <TableCell>
                                <Chip
                                  label={row.effective_status || 'NO_ACTION'}
                                  color={statusColor(row.effective_status)}
                                  size="small"
                                />
                              </TableCell>
                              <TableCell>{row.return_period}</TableCell>
                              <TableCell>
                                <Typography variant="body2">{row.supplier_name || row.trade_name || '-'}</Typography>
                                <Typography variant="caption" color="text.secondary">{row.supplier_gstin || '-'}</Typography>
                              </TableCell>
                              <TableCell>{row.invoice_number || row.note_number || row.boe_number || '-'}</TableCell>
                              <TableCell>{formatDisplayDate(row.invoice_date || row.note_date || row.boe_date)}</TableCell>
                              <TableCell>{row.document_type || '-'}</TableCell>
                              <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                              <TableCell align="right">{formatCurrency(tax)}</TableCell>
                            </TableRow>
                          );
                        })
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
                <TablePagination
                  component="div"
                  count={total}
                  page={page}
                  onPageChange={(_, nextPage) => setPage(nextPage)}
                  rowsPerPage={rowsPerPage}
                  onRowsPerPageChange={(event) => {
                    setRowsPerPage(parseInt(event.target.value, 10));
                    setPage(0);
                  }}
                  rowsPerPageOptions={[25, 50, 100, 250]}
                />
              </>
            )}
          </>
        )}

        {activeTab === 1 && (
          <Box sx={{ p: 2 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
              <FormControl size="small" sx={{ minWidth: 180 }}>
                <InputLabel>Approval Status</InputLabel>
                <Select
                  label="Approval Status"
                  value={approvalStatus}
                  onChange={(event) => setApprovalStatus(event.target.value)}
                >
                  <MenuItem value="PENDING">Pending</MenuItem>
                  <MenuItem value="APPROVED">Approved</MenuItem>
                  <MenuItem value="REJECTED">Rejected</MenuItem>
                  <MenuItem value="ALL">All</MenuItem>
                </Select>
              </FormControl>
              <TextField
                size="small"
                label="Reviewer notes"
                value={reviewerNotes}
                onChange={(event) => setReviewerNotes(event.target.value)}
                sx={{ minWidth: { md: 360 }, flex: 1 }}
              />
              <Button variant="outlined" startIcon={<RefreshIcon />} onClick={loadApprovals} disabled={approvalsLoading}>
                Refresh
              </Button>
            </Stack>
            {approvalsLoading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}>
                <CircularProgress />
              </Box>
            ) : (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Request</TableCell>
                      <TableCell>Action</TableCell>
                      <TableCell>Periods</TableCell>
                      <TableCell align="right">Records</TableCell>
                      <TableCell>Status</TableCell>
                      <TableCell>Decision</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {approvals.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} align="center">No approval requests found.</TableCell>
                      </TableRow>
                    ) : (
                      approvals.map((row) => (
                        <TableRow key={row.id} hover>
                          <TableCell>
                            <Typography variant="body2" fontWeight={700}>#{row.id}</Typography>
                            <Typography variant="caption" color="text.secondary">{row.request_notes || '-'}</Typography>
                          </TableCell>
                          <TableCell>{row.action_status}</TableCell>
                          <TableCell>{(row.periods || []).join(', ') || '-'}</TableCell>
                          <TableCell align="right">{row.record_count || row.record_ids?.length || 0}</TableCell>
                          <TableCell>
                            <Chip size="small" label={row.approval_status} color={statusColor(row.approval_status)} />
                          </TableCell>
                          <TableCell>
                            <Stack direction="row" spacing={1}>
                              <Button
                                size="small"
                                variant="contained"
                                color="success"
                                disabled={row.approval_status !== 'PENDING' || actioning}
                                onClick={() => decideApproval(row.id, 'APPROVE')}
                              >
                                Approve
                              </Button>
                              <Button
                                size="small"
                                variant="outlined"
                                color="error"
                                disabled={row.approval_status !== 'PENDING' || actioning}
                                onClick={() => decideApproval(row.id, 'REJECT')}
                              >
                                Reject
                              </Button>
                            </Stack>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Box>
        )}

        {activeTab === 2 && (
          <Box sx={{ p: 2 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
              <Box>
                <Typography variant="h6" fontWeight={800}>IMS Evidence Log</Typography>
                <Typography variant="body2" color="text.secondary">
                  Local action history, approval decisions, and portal push evidence from the GST audit stream.
                </Typography>
              </Box>
              <Button variant="outlined" startIcon={<RefreshIcon />} onClick={loadEvidence} disabled={evidenceLoading}>
                Refresh
              </Button>
            </Stack>
            {evidenceLoading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}>
                <CircularProgress />
              </Box>
            ) : evidenceRows.length === 0 ? (
              <Alert severity="info">No IMS evidence events found for this financial year.</Alert>
            ) : (
              <Stack spacing={1.25}>
                {evidenceRows.map((row) => (
                  <Paper key={`${row.source}-${row.id}`} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
                    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} justifyContent="space-between">
                      <Box>
                        <Typography variant="body2" fontWeight={800}>{row.action_type}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {formatDisplayDate(row.created_at)} | {row.actor_name || 'System'}
                        </Typography>
                      </Box>
                      <Chip label={row.severity || 'info'} color={statusColor(row.severity)} size="small" />
                    </Stack>
                    {row.details && (
                      <>
                        <Divider sx={{ my: 1 }} />
                        <Typography variant="caption" component="pre" sx={{ whiteSpace: 'pre-wrap', m: 0 }}>
                          {JSON.stringify(row.details, null, 2)}
                        </Typography>
                      </>
                    )}
                  </Paper>
                ))}
              </Stack>
            )}
          </Box>
        )}
      </Paper>
    </Box>
  );
};

export default IMSPage;
