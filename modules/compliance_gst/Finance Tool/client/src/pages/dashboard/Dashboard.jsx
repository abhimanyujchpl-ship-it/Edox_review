import { useState, useEffect } from 'react';
import {
  Box, Grid, Card, CardContent, Typography, Button, Chip, Divider,
  LinearProgress, CircularProgress, Alert, Paper, Tabs, Tab, Table,
  TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip,
} from '@mui/material';
import {
  TrendingUp, Receipt, ShoppingCart, AccountBalance, Description,
  ArrowForward, CalendarToday, Dashboard as DashboardIcon, CompareArrows,
  People as PeopleIcon, CheckCircle, Warning,
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { useWorkspace } from '../../context/WorkspaceContext';
import { reportsAPI, financialYearAPI } from '../../services/api';
import ClientSelector from '../../components/common/ClientSelector';
import { formatDisplayDate } from '../../utils/formatDate';

const STATE_CODE_MAP = {
  '01': 'JK', '02': 'HP', '03': 'PB', '04': 'CH', '05': 'UK',
  '06': 'HR', '07': 'DL', '08': 'RJ', '09': 'UP', '10': 'BR',
  '11': 'SK', '12': 'AR', '13': 'NL', '14': 'MN', '15': 'MZ',
  '16': 'TR', '17': 'ML', '18': 'AS', '19': 'WB', '20': 'JH',
  '21': 'OR', '22': 'CG', '23': 'MP', '24': 'GJ', '26': 'DN',
  '27': 'MH', '28': 'AP', '29': 'KA', '30': 'GA', '31': 'LD',
  '32': 'KL', '33': 'TN', '34': 'PY', '35': 'AN', '36': 'TS', '37': 'AP',
};

const Dashboard = () => {
  const navigate = useNavigate();
  const { currentClient, selectedClient, clients, currentWorkspace } = useWorkspace();
  const [dashTab, setDashTab] = useState(0);

  // Client tab state
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [financialYears, setFinancialYears] = useState([]);
  const [activeYear, setActiveYear] = useState(null);
  const [complianceLoading, setComplianceLoading] = useState(false);
  const [complianceReport, setComplianceReport] = useState(null);
  const [complianceError, setComplianceError] = useState('');

  // Overall tab state
  const [overallLoading, setOverallLoading] = useState(false);
  const [overallData, setOverallData] = useState(null);

  const client = selectedClient || currentClient;

  // --- Client tab data ---
  useEffect(() => {
    if (client?.id && dashTab === 0) {
      fetchFinancialYears();
    }
  }, [client?.id, dashTab]);

  useEffect(() => {
    if (client?.id && activeYear?.id && dashTab === 0) {
      fetchDashboardData();
    }
  }, [client?.id, activeYear?.id]);

  useEffect(() => {
    if (client?.id && activeYear?.id && dashTab === 0) {
      fetchComplianceReport();
    }
  }, [client?.id, activeYear?.id, dashTab]);

  const fetchFinancialYears = async () => {
    try {
      setActiveYear(null);
      setData(null);
      setComplianceReport(null);
      const response = await financialYearAPI.getByClient(client.id);
      const years = response.data?.data?.financialYears || response.data?.financialYears || [];
      const activeYears = years.filter((fy) => fy.is_active !== false);
      setFinancialYears(activeYears);

      if (activeYears.length > 0) {
        const saved = localStorage.getItem(`selectedFinancialYear:${client.id}`);
        if (saved) {
          try {
            const parsed = JSON.parse(saved);
            const found = activeYears.find(f => f.id === parsed.id);
            if (found) { setActiveYear(found); return; }
          } catch (e) { /* ignore */ }
        }
      }
    } catch (error) {
      console.error('Failed to fetch financial years:', error);
    }
  };

  const fetchDashboardData = async () => {
    try {
      setLoading(true);
      const response = await reportsAPI.getDashboardSummary(client.id, { financialYearId: activeYear.id });
      const raw = response.data?.data || response.data || {};
      setData({
        gstr1: { count: 0, total: 0, tax: 0, ...raw.gstr1 },
        gstr2b: { count: 0, total: 0, itcAvailable: 0, ...raw.gstr2b },
        booksSales: { count: 0, total: 0, ...raw.booksSales },
        booksPurchases: { count: 0, total: 0, ...raw.booksPurchases },
        gstr3b: { monthsFiled: 0, taxPayable: 0, ...raw.gstr3b },
        reconciliation: { salesMatched: 0, salesTotal: 0, purchasesMatched: 0, purchasesTotal: 0, ...raw.reconciliation },
      });
    } catch (error) {
      console.error('Dashboard fetch error:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchComplianceReport = async () => {
    try {
      setComplianceLoading(true);
      setComplianceError('');
      setComplianceReport(null);
      const response = await reportsAPI.getComplianceReport(client.id, { financialYearId: activeYear.id });
      const raw = response.data?.data || response.data || {};
      setComplianceReport({
        complianceStatus: raw.complianceStatus || [],
        summary: raw.summary || {},
      });
    } catch (error) {
      console.error('Compliance fetch error:', error);
      setComplianceReport(null);
      setComplianceError('Failed to load compliance data');
    } finally {
      setComplianceLoading(false);
    }
  };

  const handleYearClick = (fy) => {
    setActiveYear(fy);
    if (client?.id) {
      localStorage.setItem(`selectedFinancialYear:${client.id}`, JSON.stringify(fy));
      localStorage.removeItem('selectedFinancialYear');
    }
  };

  // --- Overall tab data ---
  useEffect(() => {
    if (dashTab === 1 && currentWorkspace?.id) {
      fetchOverallData();
    }
  }, [dashTab, currentWorkspace?.id]);

  const fetchOverallData = async () => {
    try {
      setOverallLoading(true);
      const response = await reportsAPI.getOverallDashboard(currentWorkspace.id);
      const raw = response.data?.data || response.data || {};
      // Ensure the data structure is valid
      setOverallData({
        totalClients: raw.totalClients || 0,
        activeClients: raw.activeClients || 0,
        clients: raw.clients || [],
      });
    } catch (error) {
      console.error('Overall dashboard error:', error);
      setOverallData(null);
    } finally {
      setOverallLoading(false);
    }
  };

  const formatCurrency = (value) => {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(value || 0);
  };

  const formatReturnPeriod = (period) => {
    if (!period || period.length < 6) return period || '-';
    const monthNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const month = parseInt(period.substring(0, 2), 10);
    const year = period.substring(4); // Last 2 digits
    if (month < 1 || month > 12) return period;
    return `${monthNames[month - 1]}${year}`;
  };

  const formatDate = (value) => formatDisplayDate(value);

  const isLate = (filedDate, dueDate) => {
    if (!filedDate || !dueDate) return false;
    const filed = new Date(filedDate);
    const due = new Date(dueDate);
    if (Number.isNaN(filed.getTime()) || Number.isNaN(due.getTime())) return false;
    return filed > due;
  };

  const isOverdue = (status, filedDate, dueDate) => {
    if (!dueDate || status === 'Filed' || filedDate) return false;
    const due = new Date(dueDate);
    if (Number.isNaN(due.getTime())) return false;
    const endOfDue = new Date(due);
    endOfDue.setHours(23, 59, 59, 999);
    return endOfDue.getTime() < Date.now();
  };

  const getDelayLabel = (status, filedDate, dueDate) => {
    if (isLate(filedDate, dueDate)) return 'Late';
    if (isOverdue(status, filedDate, dueDate)) return 'Overdue';
    return '';
  };

  const getStatusChipStyles = (status) => {
    const map = {
      Filed: { bg: '#ecfdf5', color: '#10b981', border: '#10b98130' },
      Pending: { bg: '#fff7ed', color: '#f59e0b', border: '#f59e0b30' },
      Available: { bg: '#ecfdf3', color: '#16a34a', border: '#16a34a30' },
      'Not Available': { bg: '#f1f5f9', color: '#64748b', border: '#94a3b830' },
      Updated: { bg: '#eff6ff', color: '#3b82f6', border: '#3b82f630' },
    };
    return map[status] || map['Not Available'];
  };

  const getDelayChipStyles = (label) => {
    if (label === 'Overdue') {
      return { bg: '#fee2e2', color: '#b91c1c', border: '#fecaca' };
    }
    return { bg: '#fff7ed', color: '#c2410c', border: '#fed7aa' };
  };

  const getMatchPercent = (matched, total) => {
    if (!total) return 0;
    return Math.round((matched / total) * 100);
  };

  const getHealthColor = (score) => {
    if (score >= 80) return '#10b981';
    if (score >= 50) return '#f59e0b';
    return '#ef4444';
  };

  const complianceRows = complianceReport?.complianceStatus || [];
  const statusRowDefs = [
    { key: 'gstr1', label: 'GSTR-1', getStatus: (row) => row?.gstr1?.status || 'Pending' },
    { key: 'gstr3b', label: 'GSTR-3B', getStatus: (row) => row?.gstr3b?.status || 'Pending' },
    { key: 'gstr2b', label: 'GSTR-2B', getStatus: (row) => row?.gstr2b?.status || 'Not Available' },
    { key: 'sales', label: 'Sales (Books)', getStatus: (row) => (row?.booksData?.salesCount > 0 ? 'Updated' : 'Pending') },
    { key: 'purchases', label: 'Purchases (Books)', getStatus: (row) => (row?.booksData?.purchasesCount > 0 ? 'Updated' : 'Pending') },
  ];
  const dateRowDefs = [
    {
      key: 'gstr1',
      label: 'GSTR-1',
      getFiled: (row) => row?.gstr1?.filedDate,
      getDue: (row) => row?.dueDate?.gstr1,
      getStatus: (row) => row?.gstr1?.status,
    },
    {
      key: 'gstr3b',
      label: 'GSTR-3B',
      getFiled: (row) => row?.gstr3b?.filedDate,
      getDue: (row) => row?.dueDate?.gstr3b,
      getStatus: (row) => row?.gstr3b?.status,
    },
  ];

  const getMonthCloseChecks = (row) => {
    const gstr1Status = row?.gstr1?.status || 'Pending';
    const gstr2bStatus = row?.gstr2b?.status || 'Not Available';
    const gstr3bStatus = row?.gstr3b?.status || 'Pending';
    return [
      { key: 'gstr1', label: 'GSTR-1', ready: gstr1Status === 'Filed' || gstr1Status === 'Available', status: gstr1Status },
      { key: 'gstr2b', label: 'GSTR-2B', ready: gstr2bStatus === 'Available', status: gstr2bStatus },
      { key: 'sales', label: 'Sales Books', ready: Number(row?.booksData?.salesCount || 0) > 0, status: Number(row?.booksData?.salesCount || 0) > 0 ? 'Updated' : 'Pending' },
      { key: 'purchases', label: 'Purchase Books', ready: Number(row?.booksData?.purchasesCount || 0) > 0, status: Number(row?.booksData?.purchasesCount || 0) > 0 ? 'Updated' : 'Pending' },
      { key: 'gstr3b', label: 'GSTR-3B', ready: gstr3bStatus === 'Filed', status: gstr3bStatus },
    ];
  };

  const getMonthClosePercent = (row) => {
    const checks = getMonthCloseChecks(row);
    return Math.round((checks.filter((check) => check.ready).length / checks.length) * 100);
  };

  const getMonthCloseLabel = (percent) => {
    if (percent >= 100) return 'Closed';
    if (percent >= 80) return 'Review';
    if (percent >= 40) return 'In progress';
    return 'Open';
  };

  const getMonthCloseColor = (percent) => {
    if (percent >= 100) return 'success';
    if (percent >= 80) return 'info';
    if (percent >= 40) return 'warning';
    return 'error';
  };

  const monthCloseRows = [...complianceRows]
    .sort((a, b) => String(b.returnPeriod || '').localeCompare(String(a.returnPeriod || '')))
    .slice(0, 6);
  const activeCloseRow = monthCloseRows[0] || null;
  const activeCloseChecks = activeCloseRow ? getMonthCloseChecks(activeCloseRow) : [];
  const activeClosePercent = activeCloseRow ? getMonthClosePercent(activeCloseRow) : 0;
  const activePendingCount = activeCloseChecks.filter((check) => !check.ready).length;
  const activeOverdueCount = activeCloseRow
    ? [
        isOverdue(activeCloseRow?.gstr1?.status, activeCloseRow?.gstr1?.filedDate, activeCloseRow?.dueDate?.gstr1),
        isOverdue(activeCloseRow?.gstr3b?.status, activeCloseRow?.gstr3b?.filedDate, activeCloseRow?.dueDate?.gstr3b),
      ].filter(Boolean).length
    : 0;

  // Welcome screen
  if (!client && clients.length === 0) {
    return (
      <Box sx={{ p: 2 }} className="fade-in">
        <Card sx={{ textAlign: 'center', py: 6, background: 'linear-gradient(135deg, #6366f108 0%, #8b5cf608 100%)', border: '1px dashed', borderColor: 'primary.main', borderRadius: 3 }}>
          <CardContent>
            <Box sx={{ width: 80, height: 80, borderRadius: '50%', background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', mx: 'auto', mb: 2 }}>
              <AccountBalance sx={{ fontSize: 40, color: 'white' }} />
            </Box>
            <Typography variant="h5" gutterBottom fontWeight={700} className="gradient-text">Welcome to GST Recon!</Typography>
            <Typography variant="body2" color="text.secondary" mb={3}>Get started by adding your first client.</Typography>
            <Button variant="contained" size="large" onClick={() => navigate('/clients')}
              sx={{ background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', borderRadius: 2, textTransform: 'none', px: 4 }}>
              Add Your First Client
            </Button>
          </CardContent>
        </Card>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2 }} className="fade-in">
      {/* Header */}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box sx={{ width: 36, height: 36, borderRadius: 2, background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <DashboardIcon sx={{ color: 'white', fontSize: 20 }} />
          </Box>
          <Typography variant="h5" fontWeight={700} className="gradient-text">Dashboard</Typography>
        </Box>
        {dashTab === 0 && <ClientSelector />}
      </Box>

      {/* Tabs */}
      <Paper sx={{ mb: 2, borderRadius: 3, overflow: 'hidden' }} className="card-hover">
        <Tabs value={dashTab} onChange={(_, v) => setDashTab(v)} sx={{
          px: 2, '& .MuiTab-root': { textTransform: 'none', fontWeight: 600, fontSize: '0.85rem' },
          '& .Mui-selected': { color: '#6366f1' }, '& .MuiTabs-indicator': { backgroundColor: '#6366f1' },
        }}>
          <Tab icon={<Receipt sx={{ fontSize: 18 }} />} iconPosition="start" label="Client Dashboard" />
          <Tab icon={<PeopleIcon sx={{ fontSize: 18 }} />} iconPosition="start" label="Overall Analysis" />
        </Tabs>
      </Paper>

      {/* ====== TAB 0: CLIENT DASHBOARD ====== */}
      {dashTab === 0 && (
        !client ? (
          <Alert severity="info" sx={{ borderRadius: 3, background: 'linear-gradient(135deg, #3b82f610 0%, #6366f110 100%)', border: '1px solid #6366f130' }}>
            Please select a client to view the dashboard.
          </Alert>
        ) : (
          <>
            {/* FY Chips */}
            {financialYears.length > 0 && (
              <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }} className="card-hover">
                <Typography variant="body2" fontWeight={600} color="text.secondary" fontSize="0.8rem">FY:</Typography>
                {financialYears.map((fy) => (
                  <Chip key={fy.id} label={fy.name || fy.year_name} size="small" onClick={() => handleYearClick(fy)}
                    sx={{ height: 26, fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer',
                      ...(activeYear?.id === fy.id ? { background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', color: 'white' } : { bgcolor: '#f1f5f9', color: '#64748b' }) }} />
                ))}
              </Paper>
            )}
            {financialYears.length === 0 && (
              <Alert severity="warning" sx={{ mb: 2, borderRadius: 3 }}>
                No active financial year selected. Activate a financial year from GST Financial Year settings, then select it here.
              </Alert>
            )}
            {financialYears.length > 0 && !activeYear && !loading && (
              <Alert severity="info" sx={{ mb: 2, borderRadius: 3 }}>
                Select a financial year to view GST dashboard data.
              </Alert>
            )}
            {loading && <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}><CircularProgress size={36} sx={{ color: '#6366f1' }} /></Box>}
            {data && !loading && (
              <>
                <Paper sx={{ borderRadius: 3, overflow: 'hidden', mb: 2.5, border: '1px solid #e2e8f0' }} className="card-hover">
                  <Box sx={{ p: 2, borderBottom: '1px solid #e2e8f0', bgcolor: '#f8fafc' }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1.5, flexWrap: 'wrap' }}>
                      <Box>
                        <Typography variant="h6" fontWeight={800} sx={{ color: '#0f172a', lineHeight: 1.2 }}>
                          Month Close Dashboard
                        </Typography>
                        <Typography variant="caption" color="text.secondary" fontWeight={600}>
                          {activeCloseRow ? `${formatReturnPeriod(activeCloseRow.returnPeriod)} close status` : 'No close period available'}
                        </Typography>
                      </Box>
                      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                        {[
                          { label: 'GSTR-1', path: '/gstr1', icon: <Receipt sx={{ fontSize: 16 }} /> },
                          { label: 'GSTR-2B', path: '/gstr2b', icon: <ShoppingCart sx={{ fontSize: 16 }} /> },
                          { label: 'IMS', path: '/ims', icon: <CompareArrows sx={{ fontSize: 16 }} /> },
                          { label: 'Books', path: '/books/purchases', icon: <Description sx={{ fontSize: 16 }} /> },
                          { label: 'Reconcile', path: '/reconciliation/purchases', icon: <CompareArrows sx={{ fontSize: 16 }} /> },
                          { label: 'File 3B', path: '/gstr3b', icon: <CalendarToday sx={{ fontSize: 16 }} /> },
                        ].map((action) => (
                          <Button
                            key={action.label}
                            variant={action.label === 'Reconcile' ? 'contained' : 'outlined'}
                            size="small"
                            startIcon={action.icon}
                            onClick={() => navigate(action.path)}
                            sx={{
                              borderRadius: 2,
                              textTransform: 'none',
                              fontWeight: 700,
                              fontSize: '0.75rem',
                              ...(action.label === 'Reconcile'
                                ? { background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)' }
                                : { borderColor: '#cbd5e1', color: '#334155' }),
                            }}
                          >
                            {action.label}
                          </Button>
                        ))}
                      </Box>
                    </Box>
                  </Box>

                  {activeCloseRow ? (
                    <>
                      <Grid container spacing={0} sx={{ borderBottom: '1px solid #e2e8f0' }}>
                        {[
                          { label: 'Period', value: formatReturnPeriod(activeCloseRow.returnPeriod), color: '#6366f1' },
                          { label: 'Readiness', value: `${activeClosePercent}%`, color: getHealthColor(activeClosePercent) },
                          { label: 'Pending Items', value: activePendingCount, color: activePendingCount ? '#f59e0b' : '#10b981' },
                          { label: 'Overdue Returns', value: activeOverdueCount, color: activeOverdueCount ? '#ef4444' : '#10b981' },
                        ].map((item, idx) => (
                          <Grid item xs={6} md={3} key={item.label} sx={{ borderRight: { md: idx < 3 ? '1px solid #e2e8f0' : 'none' }, borderBottom: { xs: idx < 2 ? '1px solid #e2e8f0' : 'none', md: 'none' } }}>
                            <Box sx={{ p: 2 }}>
                              <Typography variant="caption" color="text.secondary" fontWeight={700}>{item.label}</Typography>
                              <Typography variant="h5" fontWeight={800} sx={{ color: item.color, lineHeight: 1.2 }}>{item.value}</Typography>
                            </Box>
                          </Grid>
                        ))}
                      </Grid>

                      <Box sx={{ p: 2 }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                          <Chip
                            label={getMonthCloseLabel(activeClosePercent)}
                            color={getMonthCloseColor(activeClosePercent)}
                            size="small"
                            sx={{ fontWeight: 800, borderRadius: 1.5 }}
                          />
                          <LinearProgress
                            variant="determinate"
                            value={activeClosePercent}
                            color={getMonthCloseColor(activeClosePercent)}
                            sx={{ flex: 1, height: 8, borderRadius: 5, bgcolor: '#e2e8f0' }}
                          />
                        </Box>
                        <Grid container spacing={1.25} sx={{ mb: 2 }}>
                          {activeCloseChecks.map((check) => {
                            const styles = getStatusChipStyles(check.status);
                            return (
                              <Grid item xs={6} sm={4} md={2} key={check.key} sx={{ flexGrow: { md: 1 } }}>
                                <Box sx={{ border: '1px solid #e2e8f0', borderRadius: 2, p: 1.25, minHeight: 70 }}>
                                  <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, alignItems: 'center' }}>
                                    <Typography variant="caption" fontWeight={800} sx={{ color: '#334155' }}>{check.label}</Typography>
                                    {check.ready ? <CheckCircle sx={{ fontSize: 16, color: '#10b981' }} /> : <Warning sx={{ fontSize: 16, color: '#f59e0b' }} />}
                                  </Box>
                                  <Chip
                                    label={check.status}
                                    size="small"
                                    sx={{
                                      mt: 0.75,
                                      height: 20,
                                      fontSize: '0.62rem',
                                      fontWeight: 800,
                                      bgcolor: styles.bg,
                                      color: styles.color,
                                      border: `1px solid ${styles.border}`,
                                    }}
                                  />
                                </Box>
                              </Grid>
                            );
                          })}
                        </Grid>

                        <TableContainer sx={{ border: '1px solid #e2e8f0', borderRadius: 2 }}>
                          <Table size="small">
                            <TableHead>
                              <TableRow sx={{ bgcolor: '#f8fafc' }}>
                                <TableCell sx={{ fontWeight: 800, fontSize: '0.72rem' }}>Period</TableCell>
                                <TableCell sx={{ fontWeight: 800, fontSize: '0.72rem' }}>Portal</TableCell>
                                <TableCell sx={{ fontWeight: 800, fontSize: '0.72rem' }}>Books</TableCell>
                                <TableCell sx={{ fontWeight: 800, fontSize: '0.72rem' }}>Filing</TableCell>
                                <TableCell align="right" sx={{ fontWeight: 800, fontSize: '0.72rem' }}>Close</TableCell>
                              </TableRow>
                            </TableHead>
                            <TableBody>
                              {monthCloseRows.map((row) => {
                                const percent = getMonthClosePercent(row);
                                const checks = getMonthCloseChecks(row);
                                const portalReady = checks.filter((check) => ['gstr1', 'gstr2b'].includes(check.key) && check.ready).length;
                                const booksReady = checks.filter((check) => ['sales', 'purchases'].includes(check.key) && check.ready).length;
                                return (
                                  <TableRow key={row.returnPeriod} hover>
                                    <TableCell sx={{ fontWeight: 800 }}>{formatReturnPeriod(row.returnPeriod)}</TableCell>
                                    <TableCell><Chip label={`${portalReady}/2 ready`} size="small" color={portalReady === 2 ? 'success' : 'warning'} variant="outlined" /></TableCell>
                                    <TableCell><Chip label={`${booksReady}/2 ready`} size="small" color={booksReady === 2 ? 'success' : 'warning'} variant="outlined" /></TableCell>
                                    <TableCell><Chip label={row?.gstr3b?.status || 'Pending'} size="small" color={row?.gstr3b?.status === 'Filed' ? 'success' : 'warning'} variant="outlined" /></TableCell>
                                    <TableCell align="right">
                                      <Chip label={`${percent}% ${getMonthCloseLabel(percent)}`} size="small" color={getMonthCloseColor(percent)} sx={{ fontWeight: 800 }} />
                                    </TableCell>
                                  </TableRow>
                                );
                              })}
                            </TableBody>
                          </Table>
                        </TableContainer>
                      </Box>
                    </>
                  ) : (
                    <Alert severity="info" sx={{ m: 2, borderRadius: 2 }}>
                      No compliance periods are available for this financial year.
                    </Alert>
                  )}
                </Paper>

                {/* Compliance Tables */}
                <Box sx={{ mb: 2.5 }}>
                  <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1, color: '#475569' }}>Compliance Status</Typography>
                  {complianceLoading && <LinearProgress sx={{ mb: 1.5, borderRadius: 2 }} />}
                  {complianceError && (
                    <Alert severity="warning" sx={{ mb: 1.5, borderRadius: 3 }}>{complianceError}</Alert>
                  )}
                  {complianceRows.length > 0 ? (
                    <>
                      <Paper sx={{ borderRadius: 3, overflow: 'hidden', mb: 2 }} className="card-hover">
                        <TableContainer sx={{ overflowX: 'auto' }}>
                          <Table size="small" sx={{ minWidth: 120 + (complianceRows.length * 95) }}>
                            <TableHead>
                              <TableRow sx={{ background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)' }}>
                                <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5, minWidth: 140 }}>Particulars</TableCell>
                                {complianceRows.map((row, idx) => (
                                  <TableCell key={row.returnPeriod || row.month || idx} align="center" sx={{ fontWeight: 700, fontSize: '0.7rem', py: 1.5, whiteSpace: 'nowrap' }}>
                                    {formatReturnPeriod(row.returnPeriod) || row.month || '-'}
                                  </TableCell>
                                ))}
                              </TableRow>
                            </TableHead>
                            <TableBody>
                              {statusRowDefs.map((def) => (
                                <TableRow key={def.key} hover>
                                  <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1 }}>{def.label}</TableCell>
                                  {complianceRows.map((row, idx) => {
                                    const status = def.getStatus(row);
                                    const styles = getStatusChipStyles(status);
                                    return (
                                      <TableCell key={`${def.key}-${row.returnPeriod || row.month || idx}`} align="center" sx={{ py: 1 }}>
                                        <Chip
                                          label={status}
                                          size="small"
                                          sx={{
                                            height: 20,
                                            fontSize: '0.62rem',
                                            fontWeight: 700,
                                            bgcolor: styles.bg,
                                            color: styles.color,
                                            border: `1px solid ${styles.border}`,
                                          }}
                                        />
                                      </TableCell>
                                    );
                                  })}
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </TableContainer>
                      </Paper>

                      <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1, color: '#475569' }}>Filing Dates</Typography>
                      <Paper sx={{ borderRadius: 3, overflow: 'hidden' }} className="card-hover">
                        <TableContainer sx={{ overflowX: 'auto' }}>
                          <Table size="small" sx={{ minWidth: 120 + (complianceRows.length * 95) }}>
                            <TableHead>
                              <TableRow sx={{ background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)' }}>
                                <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5, minWidth: 140 }}>Particulars</TableCell>
                                {complianceRows.map((row, idx) => (
                                  <TableCell key={row.returnPeriod || row.month || idx} align="center" sx={{ fontWeight: 700, fontSize: '0.7rem', py: 1.5, whiteSpace: 'nowrap' }}>
                                    {formatReturnPeriod(row.returnPeriod) || row.month || '-'}
                                  </TableCell>
                                ))}
                              </TableRow>
                            </TableHead>
                            <TableBody>
                              {dateRowDefs.map((def) => (
                                <TableRow key={def.key} hover>
                                  <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1 }}>{def.label}</TableCell>
                                  {complianceRows.map((row, idx) => {
                                    const filedDate = def.getFiled(row);
                                    const dueDate = def.getDue(row);
                                    const status = def.getStatus(row);
                                    const delayLabel = getDelayLabel(status, filedDate, dueDate);
                                    const delayStyles = delayLabel ? getDelayChipStyles(delayLabel) : null;
                                    const dateLabel = filedDate ? formatDate(filedDate) : '-';
                                    const dueLabel = dueDate ? formatDate(dueDate) : '-';
                                    return (
                                      <TableCell key={`${def.key}-date-${row.returnPeriod || row.month || idx}`} align="center" sx={{ py: 1 }}>
                                        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.25 }}>
                                          <Typography variant="caption" fontWeight={700}>{dateLabel}</Typography>
                                          {delayLabel && (
                                            <Tooltip title={`Due: ${dueLabel}`}>
                                              <Chip
                                                label={delayLabel}
                                                size="small"
                                                icon={<Warning sx={{ fontSize: 12 }} />}
                                                sx={{
                                                  height: 18,
                                                  fontSize: '0.55rem',
                                                  fontWeight: 700,
                                                  bgcolor: delayStyles.bg,
                                                  color: delayStyles.color,
                                                  border: `1px solid ${delayStyles.border}`,
                                                  '& .MuiChip-icon': { color: delayStyles.color },
                                                }}
                                              />
                                            </Tooltip>
                                          )}
                                        </Box>
                                      </TableCell>
                                    );
                                  })}
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </TableContainer>
                      </Paper>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
                        Late = filed after statutory due date. Overdue = due date passed and not filed.
                      </Typography>
                    </>
                  ) : (
                    !complianceLoading && !complianceError && (
                      <Alert severity="info" sx={{ borderRadius: 3 }}>
                        No compliance data available for this financial year.
                      </Alert>
                    )
                  )}
                </Box>
                <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1, color: '#475569' }}>Data Overview</Typography>
                <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
                  {[
                    { title: 'GSTR-1', value: data.gstr1.count, sub: formatCurrency(data.gstr1.total), subLabel: 'Taxable Value', icon: Receipt, gradient: 'linear-gradient(135deg, #3b82f6 0%, #6366f1 100%)', color: '#3b82f6' },
                    { title: 'GSTR-2B', value: data.gstr2b.count, sub: formatCurrency(data.gstr2b.itcAvailable), subLabel: 'ITC Available', icon: ShoppingCart, gradient: 'linear-gradient(135deg, #8b5cf6 0%, #a855f7 100%)', color: '#8b5cf6' },
                    { title: 'Books Sales', value: data.booksSales.count, sub: formatCurrency(data.booksSales.total), subLabel: 'Taxable Value', icon: TrendingUp, gradient: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)', color: '#10b981' },
                    { title: 'Books Purchases', value: data.booksPurchases.count, sub: formatCurrency(data.booksPurchases.total), subLabel: 'Taxable Value', icon: ShoppingCart, gradient: 'linear-gradient(135deg, #f59e0b 0%, #f97316 100%)', color: '#f59e0b' },
                  ].map((stat, i) => (
                    <Grid item xs={6} md={3} key={i}>
                      <Card className="card-hover" sx={{ height: '100%', borderRadius: 3 }}>
                        <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                            <Box sx={{ width: 32, height: 32, borderRadius: 2, background: stat.gradient, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <stat.icon sx={{ color: 'white', fontSize: 18 }} />
                            </Box>
                            <Typography variant="body2" fontWeight="bold">{stat.title}</Typography>
                          </Box>
                          <Typography variant="h5" fontWeight={700}>{stat.value}</Typography>
                          <Typography variant="caption" color="text.secondary">Invoices</Typography>
                          <Divider sx={{ my: 1 }} />
                          <Typography variant="body2" fontWeight="bold" sx={{ color: stat.color }}>{stat.sub}</Typography>
                          <Typography variant="caption" color="text.secondary">{stat.subLabel}</Typography>
                        </CardContent>
                      </Card>
                    </Grid>
                  ))}
                </Grid>
                {/* Bottom Row */}
                <Grid container spacing={1.5}>
                  <Grid item xs={12} md={4}>
                    <Card className="card-hover" sx={{ height: '100%', borderRadius: 3 }}>
                      <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                          <Box sx={{ width: 32, height: 32, borderRadius: 2, background: 'linear-gradient(135deg, #ef4444 0%, #f43f5e 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <Description sx={{ color: 'white', fontSize: 18 }} />
                          </Box>
                          <Typography variant="body2" fontWeight="bold">GSTR-3B & Tax</Typography>
                        </Box>
                        <Grid container spacing={1}>
                          <Grid item xs={6}><Typography variant="h5" fontWeight={700}>{data.gstr3b.monthsFiled}</Typography><Typography variant="caption" color="text.secondary">Months Filed</Typography></Grid>
                          <Grid item xs={6}><Typography variant="h6" fontWeight={700} sx={{ color: '#ef4444' }}>{formatCurrency(data.gstr3b.taxPayable)}</Typography><Typography variant="caption" color="text.secondary">Tax Payable</Typography></Grid>
                        </Grid>
                        <Divider sx={{ my: 1.5 }} />
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                          <Typography variant="caption" color="text.secondary">Outward Tax</Typography>
                          <Typography variant="caption" fontWeight={600}>{formatCurrency(data.gstr1.tax)}</Typography>
                        </Box>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                          <Typography variant="caption" color="text.secondary">Less: ITC</Typography>
                          <Typography variant="caption" fontWeight={600} sx={{ color: '#10b981' }}>-{formatCurrency(data.gstr2b.itcAvailable)}</Typography>
                        </Box>
                      </CardContent>
                    </Card>
                  </Grid>
                  <Grid item xs={12} md={4}>
                    <Card className="card-hover" sx={{ height: '100%', borderRadius: 3 }}>
                      <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                          <Box sx={{ width: 32, height: 32, borderRadius: 2, background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <CompareArrows sx={{ color: 'white', fontSize: 18 }} />
                          </Box>
                          <Typography variant="body2" fontWeight="bold">Reconciliation</Typography>
                        </Box>
                        {[{ label: 'Sales (GSTR-1 vs Books)', m: data.reconciliation.salesMatched, t: data.reconciliation.salesTotal },
                          { label: 'Purchases (2B vs Books)', m: data.reconciliation.purchasesMatched, t: data.reconciliation.purchasesTotal }].map((r, i) => {
                          const pct = getMatchPercent(r.m, r.t);
                          return (
                            <Box key={i} sx={{ mb: i === 0 ? 1.5 : 0 }}>
                              <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                                <Typography variant="caption" fontWeight={600}>{r.label}</Typography>
                                <Chip label={`${pct}%`} size="small" sx={{ height: 20, fontSize: '0.65rem', fontWeight: 700, background: pct >= 90 ? 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)' : 'linear-gradient(135deg, #f59e0b 0%, #f97316 100%)', color: 'white' }} />
                              </Box>
                              <LinearProgress variant="determinate" value={pct} sx={{ height: 6, borderRadius: 3, bgcolor: 'grey.100', '& .MuiLinearProgress-bar': { background: pct >= 90 ? 'linear-gradient(90deg, #10b981, #14b8a6)' : 'linear-gradient(90deg, #f59e0b, #f97316)', borderRadius: 3 } }} />
                              <Typography variant="caption" color="text.secondary">{r.m}/{r.t} matched</Typography>
                            </Box>
                          );
                        })}
                      </CardContent>
                    </Card>
                  </Grid>
                  <Grid item xs={12} md={4}>
                    <Card sx={{ height: '100%', borderRadius: 3 }} className="card-hover">
                      <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                        <Typography variant="body2" fontWeight={700} gutterBottom>⚡ Quick Actions</Typography>
                        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75, mt: 1 }}>
                          {[
                            { label: 'Import GSTR-1', icon: <Receipt />, path: '/gstr1' },
                            { label: 'Import GSTR-2B', icon: <ShoppingCart />, path: '/gstr2b' },
                            { label: 'Upload Books', icon: <Description />, path: '/books/sales' },
                            { label: 'Enter GSTR-3B', icon: <CalendarToday />, path: '/gstr3b' },
                          ].map((a) => (
                            <Button key={a.label} variant="outlined" fullWidth size="small" startIcon={a.icon} endIcon={<ArrowForward sx={{ fontSize: 14 }} />}
                              sx={{ justifyContent: 'space-between', py: 0.75, borderRadius: 2, textTransform: 'none', fontSize: '0.78rem', borderColor: '#e2e8f0', color: '#475569', '&:hover': { borderColor: '#6366f1', color: '#6366f1', bgcolor: '#6366f108' } }}
                              onClick={() => navigate(a.path)}>
                              {a.label}
                            </Button>
                          ))}
                          <Button variant="contained" fullWidth size="small" startIcon={<CompareArrows />} endIcon={<ArrowForward sx={{ fontSize: 14 }} />}
                            sx={{ justifyContent: 'space-between', py: 0.75, mt: 0.25, borderRadius: 2, textTransform: 'none', fontSize: '0.78rem', background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)' }}
                            onClick={() => navigate('/reconciliation/sales')}>
                            Run Reconciliation
                          </Button>
                        </Box>
                      </CardContent>
                    </Card>
                  </Grid>
                </Grid>
              </>
            )}
            {!data && !loading && activeYear && (
              <Paper sx={{ p: 4, textAlign: 'center', borderRadius: 3 }}>
                <Box sx={{ width: 64, height: 64, borderRadius: '50%', background: 'linear-gradient(135deg, #6366f130 0%, #8b5cf630 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', mx: 'auto', mb: 2 }}>
                  <DashboardIcon sx={{ fontSize: 32, color: '#6366f1' }} />
                </Box>
                <Typography variant="body1" color="text.secondary" fontWeight={500}>No data available for the selected financial year</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Start by importing GSTR-1, GSTR-2B or uploading books data.</Typography>
              </Paper>
            )}
          </>
        )
      )}

      {/* ====== TAB 1: OVERALL ANALYSIS ====== */}
      {dashTab === 1 && (
        <>
          {overallLoading && <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}><CircularProgress size={36} sx={{ color: '#6366f1' }} /></Box>}
          {overallData && !overallLoading && (
            <>
              {/* Summary Cards */}
              <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
                {[
                  { title: 'Total Clients', value: overallData.totalClients, icon: PeopleIcon, gradient: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', color: '#6366f1' },
                  { title: 'Active Clients', value: overallData.activeClients, icon: CheckCircle, gradient: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)', color: '#10b981' },
                  { title: 'Pending Setup', value: overallData.totalClients - overallData.activeClients, icon: Warning, gradient: 'linear-gradient(135deg, #f59e0b 0%, #f97316 100%)', color: '#f59e0b' },
                ].map((card, i) => (
                  <Grid item xs={4} key={i}>
                    <Card className="card-hover" sx={{ borderRadius: 3 }}>
                      <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                          <Box sx={{ width: 32, height: 32, borderRadius: 2, background: card.gradient, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <card.icon sx={{ color: 'white', fontSize: 18 }} />
                          </Box>
                          <Typography variant="caption" fontWeight={600} color="text.secondary">{card.title}</Typography>
                        </Box>
                        <Typography variant="h4" fontWeight={700} sx={{ color: card.color }}>{card.value}</Typography>
                      </CardContent>
                    </Card>
                  </Grid>
                ))}
              </Grid>

              {/* Client Health Cards */}
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1, color: '#475569' }}>Client Health Overview</Typography>
              <Paper sx={{ borderRadius: 3, overflow: 'hidden', mb: 2 }} className="card-hover">
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow sx={{ background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)' }}>
                        <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5 }}>Client</TableCell>
                        <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5 }}>GSTIN</TableCell>
                        <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5 }}>FY</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5 }}>GSTR-1</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5 }}>GSTR-2B</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5 }}>Sales</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5 }}>Purchases</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5 }}>3B</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700, fontSize: '0.75rem', py: 1.5 }}>Health</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {overallData.clients?.map((c) => (
                        <TableRow key={c.id} hover sx={{ cursor: 'pointer', '&:hover': { bgcolor: '#f8fafc' } }}>
                          <TableCell sx={{ py: 1 }}>
                            <Typography fontWeight={600} fontSize="0.8rem">{c.name}</Typography>
                            {c.stateCode && <Chip label={STATE_CODE_MAP[c.stateCode] || c.stateCode} size="small" sx={{ height: 18, fontSize: '0.6rem', fontWeight: 700, bgcolor: '#6366f115', color: '#6366f1', ml: 0.5 }} />}
                          </TableCell>
                          <TableCell sx={{ py: 1 }}>
                            {c.gstin ? <Chip label={c.gstin} size="small" sx={{ height: 20, fontSize: '0.65rem', fontWeight: 600, background: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)', color: 'white' }} /> : '-'}
                          </TableCell>
                          <TableCell sx={{ py: 1 }}><Typography fontSize="0.75rem">{c.financialYear}</Typography></TableCell>
                          <TableCell align="center" sx={{ py: 1 }}>
                            <Chip label={c.gstr1.count} size="small" sx={{ height: 20, fontSize: '0.7rem', fontWeight: 700, bgcolor: c.gstr1.count > 0 ? '#3b82f615' : '#f1f5f9', color: c.gstr1.count > 0 ? '#3b82f6' : '#94a3b8' }} />
                          </TableCell>
                          <TableCell align="center" sx={{ py: 1 }}>
                            <Chip label={c.gstr2b.count} size="small" sx={{ height: 20, fontSize: '0.7rem', fontWeight: 700, bgcolor: c.gstr2b.count > 0 ? '#8b5cf615' : '#f1f5f9', color: c.gstr2b.count > 0 ? '#8b5cf6' : '#94a3b8' }} />
                          </TableCell>
                          <TableCell align="center" sx={{ py: 1 }}>
                            <Chip label={c.booksSales} size="small" sx={{ height: 20, fontSize: '0.7rem', fontWeight: 700, bgcolor: c.booksSales > 0 ? '#10b98115' : '#f1f5f9', color: c.booksSales > 0 ? '#10b981' : '#94a3b8' }} />
                          </TableCell>
                          <TableCell align="center" sx={{ py: 1 }}>
                            <Chip label={c.booksPurchases} size="small" sx={{ height: 20, fontSize: '0.7rem', fontWeight: 700, bgcolor: c.booksPurchases > 0 ? '#f59e0b15' : '#f1f5f9', color: c.booksPurchases > 0 ? '#f59e0b' : '#94a3b8' }} />
                          </TableCell>
                          <TableCell align="center" sx={{ py: 1 }}>
                            <Chip label={`${c.gstr3bMonths}m`} size="small" sx={{ height: 20, fontSize: '0.7rem', fontWeight: 700, bgcolor: c.gstr3bMonths > 0 ? '#ef444415' : '#f1f5f9', color: c.gstr3bMonths > 0 ? '#ef4444' : '#94a3b8' }} />
                          </TableCell>
                          <TableCell align="center" sx={{ py: 1 }}>
                            <Tooltip title={`${c.healthScore}% data completeness`}>
                              <Box sx={{ position: 'relative', display: 'inline-flex' }}>
                                <CircularProgress variant="determinate" value={c.healthScore} size={32}
                                  sx={{ color: getHealthColor(c.healthScore), '& .MuiCircularProgress-circle': { strokeLinecap: 'round' } }} />
                                <Box sx={{ position: 'absolute', top: 0, left: 0, bottom: 0, right: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <Typography variant="caption" fontWeight={700} fontSize="0.55rem" sx={{ color: getHealthColor(c.healthScore) }}>{c.healthScore}</Typography>
                                </Box>
                              </Box>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Paper>

              {/* Filing Details */}
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1, color: '#475569' }}>Client-wise Filing Summary</Typography>
              <Grid container spacing={1.5}>
                {overallData.clients?.filter(c => c.hasData).map((c) => (
                  <Grid item xs={12} sm={6} md={4} key={c.id}>
                    <Card sx={{ borderRadius: 3 }} className="card-hover">
                      <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                          <Typography variant="body2" fontWeight={700}>{c.name}</Typography>
                          <Chip label={`${c.healthScore}%`} size="small" sx={{ height: 20, fontSize: '0.65rem', fontWeight: 700, bgcolor: `${getHealthColor(c.healthScore)}15`, color: getHealthColor(c.healthScore) }} />
                        </Box>
                        <Divider sx={{ mb: 1 }} />
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                          <Typography variant="caption" color="text.secondary">GSTR-1</Typography>
                          <Typography variant="caption" fontWeight={600}>{c.gstr1.count} inv · {formatCurrency(c.gstr1.total)}</Typography>
                        </Box>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                          <Typography variant="caption" color="text.secondary">GSTR-2B</Typography>
                          <Typography variant="caption" fontWeight={600}>{c.gstr2b.count} inv · {formatCurrency(c.gstr2b.total)}</Typography>
                        </Box>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                          <Typography variant="caption" color="text.secondary">Books</Typography>
                          <Typography variant="caption" fontWeight={600}>S:{c.booksSales} P:{c.booksPurchases}</Typography>
                        </Box>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                          <Typography variant="caption" color="text.secondary">3B Filed</Typography>
                          <Typography variant="caption" fontWeight={600}>{c.gstr3bMonths} months</Typography>
                        </Box>
                      </CardContent>
                    </Card>
                  </Grid>
                ))}
              </Grid>
            </>
          )}
          {!overallData && !overallLoading && (
            <Alert severity="info" sx={{ borderRadius: 3 }}>No clients found. Add clients and import data first.</Alert>
          )}
          {overallData && !overallLoading && overallData.clients?.length === 0 && (
            <Alert severity="info" sx={{ borderRadius: 3 }}>No clients found in this workspace. Add clients to see the overall analysis.</Alert>
          )}
        </>
      )}
    </Box>
  );
};

export default Dashboard;
