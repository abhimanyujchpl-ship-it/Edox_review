import { useCallback, useEffect, useMemo, useState } from 'react';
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
  CircularProgress,
  Alert,
  Card,
  CardContent,
  Grid,
  LinearProgress,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Divider,
  IconButton,
  Tooltip,
  Drawer,
  Stack,
  TextField,
  InputAdornment,
  ToggleButtonGroup,
  ToggleButton,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Badge,
} from '@mui/material';
import {
  Assignment as ComplianceIcon,
  CheckCircle as FiledIcon,
  Warning as PendingIcon,
  Schedule as DueIcon,
  Error as OverdueIcon,
  Download as DownloadIcon,
  Print as PrintIcon,
  CalendarMonth as CalendarIcon,
  Shield as ShieldIcon,
  Tune as SettingsIcon,
  Search as SearchIcon,
  FilterAlt as FilterIcon,
  OpenInNew as OpenIcon,
  FactCheck as VerifyIcon,
  Description as DetailsIcon,
  TrendingUp as TrendingUpIcon,
  InfoOutlined as InfoIcon,
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { useNavigate } from 'react-router-dom';
import { reportsAPI, gstr1API } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';
import FinancialYearSelector from '../../components/common/FinancialYearSelector';
import ClientSelector from '../../components/common/ClientSelector';
import { formatDisplayDate } from '../../utils/formatDate';

const DEFAULT_SETTINGS = {
  timezone: 'Asia/Kolkata',
  filingFrequency: 'monthly', // monthly | quarterly
  statutory: {
    gstr1DueDay: 11,
    gstr3bDueDay: 20,
    gstr2bExpectedDay: 14, // 2B availability expectation (not a filing due date)
    quarterlyGstr1DueDay: 13,
    quarterlyGstr3bDueDay: 22, // QRMP 3B can be 22/24 by state; keep client-configurable.
  },
  internal: {
    gstr1TargetDay: 9,
    gstr3bTargetDay: 18,
    gstr2bTargetDay: 14,
    quarterlyGstr1TargetDay: 11,
    quarterlyGstr3bTargetDay: 20,
  },
  graceDays: 0,
};

function mergeComplianceSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    ...DEFAULT_SETTINGS,
    ...src,
    statutory: { ...DEFAULT_SETTINGS.statutory, ...(src.statutory || {}) },
    internal: { ...DEFAULT_SETTINGS.internal, ...(src.internal || {}) },
  };
}

const monthMap = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function safeNum(n, fallback = 0) {
  const v = Number(n);
  return Number.isFinite(v) ? v : fallback;
}

function formatDate(dateString) {
  return formatDisplayDate(dateString);
}

function parseReturnPeriodToYearMonth(statusObj) {
  // Prefer returnPeriod if it resembles YYYY-MM (common)
  const rp = (statusObj?.returnPeriod || '').trim();

  const yymm = rp.match(/^(\d{4})-(\d{2})$/);
  if (yymm) return { year: Number(yymm[1]), month: Number(yymm[2]) }; // month: 1-12

  // Try month label like "Apr" + year in returnPeriod e.g. "Apr 2025"
  const m1 = rp.match(/^([A-Za-z]{3,9})\s+(\d{4})$/);
  if (m1) {
    const m = monthMap[m1[1].toLowerCase()];
    if (m) return { year: Number(m1[2]), month: m };
  }

  // Fallback to `month` field e.g. "April" / "Apr" and infer year from FY context not available here.
  // If API doesn't provide year, we only sort by month order in list.
  const m2 = (statusObj?.month || '').toString().trim();
  const m2m = monthMap[m2.toLowerCase()];
  if (m2m) return { year: 0, month: m2m };

  return null;
}

function periodKey(statusObj) {
  const ym = parseReturnPeriodToYearMonth(statusObj);
  if (!ym) return 999999;
  if (ym.year === 0) return ym.month; // weak but stable
  return ym.year * 12 + ym.month;
}

function endOfDay(date) {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}

function isOverdue(dueDateString, now = new Date()) {
  if (!dueDateString) return false;
  const d = new Date(dueDateString);
  if (Number.isNaN(d.getTime())) return false;
  return endOfDay(d) < now;
}

function buildDueDatesForReturnPeriod(ym, settings) {
  // returns due dates for next month days (statutory + internal)
  // ym: {year, month} month is 1-12 for the period (e.g. 2025-04 means April 2025)
  if (!ym?.year || !ym?.month) return { statutory: {}, internal: {}, expected: {}, applicability: {} };

  const nextMonthIndex0 = ym.month; // JS: 0=Jan, so next month for month(1-12) is month index = ym.month
  const yearForNext = ym.month === 12 ? ym.year + 1 : ym.year;
  const monthIndexForNext = ym.month === 12 ? 0 : ym.month; // 0-11

  const s = settings?.statutory || DEFAULT_SETTINGS.statutory;
  const i = settings?.internal || DEFAULT_SETTINGS.internal;
  const isQuarterly = settings?.filingFrequency === 'quarterly';
  const isQuarterEnd = [3, 6, 9, 12].includes(ym.month);
  const gstrReturnsApplicable = !isQuarterly || isQuarterEnd;
  const gstr1DueDay = isQuarterly ? safeNum(s.quarterlyGstr1DueDay, 13) : safeNum(s.gstr1DueDay, 11);
  const gstr3bDueDay = isQuarterly ? safeNum(s.quarterlyGstr3bDueDay, 22) : safeNum(s.gstr3bDueDay, 20);
  const gstr1TargetDay = isQuarterly ? safeNum(i.quarterlyGstr1TargetDay, 11) : safeNum(i.gstr1TargetDay, 9);
  const gstr3bTargetDay = isQuarterly ? safeNum(i.quarterlyGstr3bTargetDay, 20) : safeNum(i.gstr3bTargetDay, 18);

  const gstr1Stat = gstrReturnsApplicable ? new Date(yearForNext, monthIndexForNext, gstr1DueDay) : null;
  const gstr3bStat = gstrReturnsApplicable ? new Date(yearForNext, monthIndexForNext, gstr3bDueDay) : null;
  const gstr2bExp = new Date(yearForNext, monthIndexForNext, safeNum(s.gstr2bExpectedDay, 14));

  const gstr1Int = gstrReturnsApplicable ? new Date(yearForNext, monthIndexForNext, gstr1TargetDay) : null;
  const gstr3bInt = gstrReturnsApplicable ? new Date(yearForNext, monthIndexForNext, gstr3bTargetDay) : null;
  const gstr2bInt = new Date(yearForNext, monthIndexForNext, safeNum(i.gstr2bTargetDay, 14));

  return {
    statutory: {
      gstr1: gstr1Stat?.toISOString() || null,
      gstr3b: gstr3bStat?.toISOString() || null,
    },
    internal: {
      gstr1: gstr1Int?.toISOString() || null,
      gstr3b: gstr3bInt?.toISOString() || null,
      gstr2b: gstr2bInt.toISOString(),
    },
    expected: {
      gstr2b: gstr2bExp.toISOString(),
    },
    applicability: {
      gstr1: gstrReturnsApplicable,
      gstr3b: gstrReturnsApplicable,
    },
  };
}

function normalizeStatusLabel(type, rawStatus) {
  const s = (rawStatus || '').toString().trim();

  // Normalize common variants
  const filedSet = new Set(['filed', 'submitted', 'done']);
  const pendingSet = new Set(['pending', 'not filed', 'notfiled', 'due', 'overdue']);
  const availableSet = new Set(['available', 'generated', 'ready', 'updated']);
  const notAvailSet = new Set(['not available', 'notavailable', 'na', 'n/a', 'missing']);

  const low = s.toLowerCase();

  if (type === 'gstr2b') {
    if (availableSet.has(low)) return low === 'updated' ? 'Updated' : 'Available';
    if (notAvailSet.has(low)) return 'Not Available';
    return s || 'Not Available';
  }

  if (type === 'books') {
    if (availableSet.has(low)) return low === 'updated' ? 'Updated' : 'Uploaded';
    if (notAvailSet.has(low)) return 'Not Uploaded';
    return s || 'Not Uploaded';
  }

  // gstr1 / gstr3b
  if (filedSet.has(low)) return 'Filed';
  if (pendingSet.has(low)) return 'Pending';
  if (notAvailSet.has(low)) return 'Not Available';
  return s || 'Not Available';
}

function getStatusChipMeta(type, status) {
  const s = (status || '').toString();

  // chip styles by type
  const base = {
    height: 22,
    fontSize: '0.68rem',
    fontWeight: 700,
    color: 'white',
    '& .MuiChip-icon': { color: 'white' },
  };

  const map = {
    Filed: { bg: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)', icon: <FiledIcon sx={{ fontSize: 14 }} /> },
    Pending: { bg: 'linear-gradient(135deg, #f59e0b 0%, #f97316 100%)', icon: <PendingIcon sx={{ fontSize: 14 }} /> },
    Available: { bg: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)', icon: <FiledIcon sx={{ fontSize: 14 }} /> },
    Updated: { bg: 'linear-gradient(135deg, #3b82f6 0%, #6366f1 100%)', icon: <TrendingUpIcon sx={{ fontSize: 14, color: 'white' }} /> },
    Uploaded: { bg: 'linear-gradient(135deg, #3b82f6 0%, #6366f1 100%)', icon: <TrendingUpIcon sx={{ fontSize: 14, color: 'white' }} /> },
    'Not Uploaded': { bg: '#94a3b8', icon: <DueIcon sx={{ fontSize: 14 }} /> },
    'Not Available': { bg: '#94a3b8', icon: <DueIcon sx={{ fontSize: 14 }} /> },
    'Not Applicable': { bg: 'linear-gradient(135deg, #64748b 0%, #475569 100%)', icon: <InfoIcon sx={{ fontSize: 14, color: 'white' }} /> },
  };

  const cfg = map[s] || map['Not Available'];

  // Slightly distinguish 2B "Available" vs "Updated"
  if (type === 'gstr2b' && s === 'Available') cfg.bg = 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)';

  return { ...cfg, sx: base };
}

function priorityFromDates({ statutoryDue, internalDue, status }) {
  const now = new Date();
  const overdue = isOverdue(statutoryDue, now) && status === 'Pending';
  const dueSoon =
    statutoryDue &&
    status === 'Pending' &&
    !overdue &&
    (() => {
      const d = new Date(statutoryDue);
      const diff = d.getTime() - now.getTime();
      const days = Math.ceil(diff / (24 * 60 * 60 * 1000));
      return days >= 0 && days <= 3;
    })();

  if (overdue) return 'high';
  if (dueSoon) return 'medium';
  if (status === 'Pending') return 'low';
  return 'low';
}

function getPriorityChip(priority) {
  const colors = { high: '#ef4444', medium: '#f59e0b', low: '#3b82f6' };
  const c = colors[priority] || '#94a3b8';
  return (
    <Chip
      label={priority}
      size="small"
      sx={{
        height: 18,
        fontSize: '0.62rem',
        fontWeight: 800,
        textTransform: 'uppercase',
        bgcolor: `${c}15`,
        color: c,
        border: `1px solid ${c}30`,
        '& .MuiChip-label': { px: 0.75 },
      }}
    />
  );
}

const ComplianceReports = () => {
  const { selectedClient, selectedFinancialYear, selectFinancialYear } = useWorkspace();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  // UI controls
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState('all'); // all | pending | overdue
  const [focusType, setFocusType] = useState('all'); // all | gstr1 | gstr2b | gstr3b | books

  // settings
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState(DEFAULT_SETTINGS);

  // month drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeMonth, setActiveMonth] = useState(null);
  const [gstr1ArnDraft, setGstr1ArnDraft] = useState('');
  const [gstr1ArnSaving, setGstr1ArnSaving] = useState(false);
  const [verifiedPeriods, setVerifiedPeriods] = useState({});

  useEffect(() => {
    if (!selectedClient?.id) return;

    // local settings fallback
    try {
      const ls = localStorage.getItem(`compliance_settings_${selectedClient.id}`);
      if (ls) {
        const parsed = mergeComplianceSettings(JSON.parse(ls));
        setSettings(parsed);
        setSettingsDraft(parsed);
      } else {
        setSettings(DEFAULT_SETTINGS);
        setSettingsDraft(DEFAULT_SETTINGS);
      }
    } catch {
      setSettings(DEFAULT_SETTINGS);
      setSettingsDraft(DEFAULT_SETTINGS);
    }
  }, [selectedClient?.id]);

  useEffect(() => {
    if (selectedClient?.id && selectedFinancialYear?.id) {
      fetchComplianceData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedClient?.id, selectedFinancialYear?.id]);

  const fetchComplianceData = async () => {
    try {
      setLoading(true);
      setError('');

      // Optional API support for settings (won't break if absent)
      try {
        const sRes = await reportsAPI.getComplianceSettings?.(selectedClient.id);
        const sRaw = sRes?.data?.data || sRes?.data;
        if (sRaw) {
          const merged = mergeComplianceSettings(sRaw);
          setSettings(merged);
          setSettingsDraft(merged);
          localStorage.setItem(`compliance_settings_${selectedClient.id}`, JSON.stringify(merged));
        }
      } catch {
        // ignore; localStorage is fallback
      }

      const response = await reportsAPI.getComplianceReport(selectedClient.id, {
        financialYearId: selectedFinancialYear.id,
      });

      const raw = response.data?.data || response.data || {};

      try {
        const verificationRes = await reportsAPI.getComplianceVerifications?.(selectedClient.id, {
          financialYearId: selectedFinancialYear.id,
        });
        const rows = verificationRes?.data?.data?.verifications || [];
        const mapped = {};
        rows.forEach((row) => {
          if (row.returnPeriod) mapped[`${selectedClient.id}_${row.returnPeriod}`] = row;
        });
        setVerifiedPeriods(mapped);
      } catch {
        setVerifiedPeriods({});
      }

      setData({
        complianceStatus: raw.complianceStatus || [],
        pendingActions: raw.pendingActions || [],
        summary: {
          gstr1Filed: 0,
          gstr1Pending: 0,
          gstr3bFiled: 0,
          gstr3bPending: 0,
          totalMonths: 0,
          ...raw.summary,
        },
        meta: raw.meta || {},
      });
    } catch (error) {
      console.error('Compliance report error:', error);
      const message = error.response?.data?.message || 'Failed to load compliance data';
      setError(message);
      toast.error(message);
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  const normalizedRows = useMemo(() => {
    if (!data?.complianceStatus?.length) return [];

    const rows = data.complianceStatus.map((row) => {
      const ym = parseReturnPeriodToYearMonth(row);
      const due = buildDueDatesForReturnPeriod(ym, settings);

      let gstr1Status = normalizeStatusLabel('gstr1', row?.gstr1?.status);
      const gstr2bStatus = normalizeStatusLabel('gstr2b', row?.gstr2b?.status);
      let gstr3bStatus = normalizeStatusLabel('gstr3b', row?.gstr3b?.status);
      const booksStatus = normalizeStatusLabel('books', row?.booksData?.status);
      const apiApplicability = row?.dueDate?.applicability || {};
      const gstr1Applicable = apiApplicability.gstr1 !== undefined ? apiApplicability.gstr1 : due.applicability.gstr1;
      const gstr3bApplicable = apiApplicability.gstr3b !== undefined ? apiApplicability.gstr3b : due.applicability.gstr3b;

      if (!gstr1Applicable && !row?.gstr1?.arn && !row?.gstr1?.filedDate && safeNum(row?.gstr1?.invoices, 0) === 0) {
        gstr1Status = 'Not Applicable';
      }
      if (!gstr3bApplicable && !row?.gstr3b?.arn && !row?.gstr3b?.filedDate && safeNum(row?.gstr3b?.taxPayable, 0) === 0) {
        gstr3bStatus = 'Not Applicable';
      }

      return {
        ...row,
        __key: `${row.returnPeriod || row.month || ''}_${Math.random().toString(16).slice(2)}`,
        __periodKey: periodKey(row),
        __ym: ym,
        gstr1: {
          ...row.gstr1,
          status: gstr1Status,
          invoices: safeNum(row?.gstr1?.invoices, 0),
          taxableValue: safeNum(row?.gstr1?.taxableValue, 0),
          tax: safeNum(row?.gstr1?.tax, 0),
          arn: row?.gstr1?.arn,
          filedDate: row?.gstr1?.filedDate,
        },
        gstr2b: {
          ...row.gstr2b,
          status: gstr2bStatus,
          invoices: safeNum(row?.gstr2b?.invoices, 0),
          eligibleItc: safeNum(row?.gstr2b?.eligibleItc, 0),
          blockedItc: safeNum(row?.gstr2b?.blockedItc, 0),
          generatedDate: row?.gstr2b?.generatedDate,
        },
        gstr3b: {
          ...row.gstr3b,
          status: gstr3bStatus,
          taxPayable: safeNum(row?.gstr3b?.taxPayable, 0),
          itcClaimed: safeNum(row?.gstr3b?.itcClaimed, 0),
          cashPaid: safeNum(row?.gstr3b?.cashPaid, 0),
          arn: row?.gstr3b?.arn,
          filedDate: row?.gstr3b?.filedDate,
          gstin: row?.gstr3b?.gstin,
          legalName: row?.gstr3b?.legalName,
          tradeName: row?.gstr3b?.tradeName,
        },
        booksData: {
          ...row.booksData,
          status: booksStatus,
          salesCount: safeNum(row?.booksData?.salesCount, 0),
          purchasesCount: safeNum(row?.booksData?.purchasesCount, 0),
          lastUploadedAt: row?.booksData?.lastUploadedAt,
          uploadedBy: row?.booksData?.uploadedBy,
        },
        dueDate: {
          // API dueDate wins if present, else derived
          gstr1: row?.dueDate?.gstr1 || due.statutory.gstr1,
          gstr3b: row?.dueDate?.gstr3b || due.statutory.gstr3b,
          // 2B is expected availability (not filing)
          gstr2bExpected: row?.dueDate?.gstr2bExpected || due.expected.gstr2b,
          applicability: {
            gstr1: gstr1Applicable,
            gstr3b: gstr3bApplicable,
          },
          internal: {
            gstr1: row?.dueDate?.internal?.gstr1 || due.internal.gstr1,
            gstr3b: row?.dueDate?.internal?.gstr3b || due.internal.gstr3b,
            gstr2b: row?.dueDate?.internal?.gstr2b || due.internal.gstr2b,
          },
        },
      };
    });

    // Ensure FY chronological order
    return rows.sort((a, b) => a.__periodKey - b.__periodKey);
  }, [data?.complianceStatus, settings]);

  useEffect(() => {
    if (activeMonth?.gstr1) {
      setGstr1ArnDraft(activeMonth.gstr1.arn || '');
    } else {
      setGstr1ArnDraft('');
    }
  }, [activeMonth?.returnPeriod, activeMonth?.gstr1?.arn]);

  useEffect(() => {
    if (!activeMonth) return;
    const match = normalizedRows.find((r) => r.returnPeriod === activeMonth.returnPeriod);
    if (match && match !== activeMonth) {
      setActiveMonth(match);
    }
  }, [normalizedRows, activeMonth]);

  const summaryComputed = useMemo(() => {
    const totalMonths = normalizedRows.length;
    const gstr1Filed = normalizedRows.filter((r) => r.gstr1.status === 'Filed').length;
    const gstr3bFiled = normalizedRows.filter((r) => r.gstr3b.status === 'Filed').length;
    const gstr1Pending = normalizedRows.filter((r) => r.gstr1.status === 'Pending').length;
    const gstr3bPending = normalizedRows.filter((r) => r.gstr3b.status === 'Pending').length;
    const booksUploaded = normalizedRows.filter((r) => r.booksData.status === 'Uploaded' || r.booksData.status === 'Updated').length;

    // Compliance Score (0–100): weighted, CA-friendly
    // 45% GSTR-1, 45% GSTR-3B, 10% Books uploaded
    const score =
      totalMonths === 0
        ? 0
        : Math.round(
            (gstr1Filed / totalMonths) * 45 +
              (gstr3bFiled / totalMonths) * 45 +
              (booksUploaded / totalMonths) * 10
          );

    const overdueCount =
      normalizedRows.filter((r) => isOverdue(r.dueDate.gstr1) && r.gstr1.status === 'Pending').length +
      normalizedRows.filter((r) => isOverdue(r.dueDate.gstr3b) && r.gstr3b.status === 'Pending').length;

    return {
      totalMonths,
      gstr1Filed,
      gstr1Pending,
      gstr3bFiled,
      gstr3bPending,
      booksUploaded,
      score,
      overdueCount,
    };
  }, [normalizedRows]);

  const filteredRows = useMemo(() => {
    const term = search.trim().toLowerCase();

    const matchesSearch = (r) => {
      if (!term) return true;
      const hay = `${r.month || ''} ${r.returnPeriod || ''}`.toLowerCase();
      return hay.includes(term);
    };

    const focusStatus = (r) => {
      const isPending = (st) => st === 'Pending';
      const isOver = (due, st) => isOverdue(due) && st === 'Pending';

      const types = {
        gstr1: { pending: isPending(r.gstr1.status), overdue: isOver(r.dueDate.gstr1, r.gstr1.status) },
        gstr3b: { pending: isPending(r.gstr3b.status), overdue: isOver(r.dueDate.gstr3b, r.gstr3b.status) },
        gstr2b: { pending: r.gstr2b.status !== 'Available' && r.gstr2b.status !== 'Updated', overdue: false },
        books: { pending: r.booksData.status === 'Not Uploaded', overdue: false },
      };

      const scope = focusType === 'all' ? ['gstr1', 'gstr2b', 'gstr3b', 'books'] : [focusType];

      if (viewMode === 'all') return true;
      if (viewMode === 'pending') return scope.some((t) => types[t].pending);
      if (viewMode === 'overdue') return scope.some((t) => types[t].overdue);
      return true;
    };

    return normalizedRows.filter((r) => matchesSearch(r) && focusStatus(r));
  }, [normalizedRows, search, viewMode, focusType]);

  const openMonthDrawer = useCallback((row) => {
    setActiveMonth(row);
    setDrawerOpen(true);
  }, []);

  const saveGstr1Arn = async () => {
    if (!activeMonth?.returnPeriod || !selectedClient?.id) return;
    const arn = gstr1ArnDraft.trim();
    setGstr1ArnSaving(true);
    try {
      const res = await gstr1API.updateFiling(selectedClient.id, activeMonth.returnPeriod, {
        financialYearId: selectedFinancialYear?.id,
        arn: arn || null,
      });
      const updated = res?.data?.updated || 0;
      if (updated > 0) {
        toast.success('GSTR-1 ARN updated');
        await fetchComplianceData();
      } else {
        toast.error(res?.data?.message || 'No GSTR-1 records found for the period.');
      }
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to update GSTR-1 ARN';
      toast.error(msg);
    } finally {
      setGstr1ArnSaving(false);
    }
  };

  const buildDerivedWorklist = useMemo(() => {
    const actions = [];

    // API pending actions (if any)
    const apiActions = (data?.pendingActions || []).map((a, idx) => ({
      id: `api_${idx}`,
      source: 'api',
      action: a.action,
      type: a.type,
      period: a.period,
      dueDate: a.dueDate,
      priority: a.priority || 'low',
      owner: a.owner,
      monthKey: a.monthKey,
    }));

    actions.push(...apiActions);

    // Derived actions from monthly status (ensures worklist never empty)
    normalizedRows.forEach((r) => {
      const rp = r.returnPeriod || r.month || 'Period';
      // GSTR-1 filing
      if (r.gstr1.status === 'Pending') {
        actions.push({
          id: `d_gstr1_${rp}`,
          source: 'derived',
          action: 'File GSTR-1',
          type: 'GSTR-1',
          period: rp,
          dueDate: r.dueDate.gstr1,
          priority: priorityFromDates({ statutoryDue: r.dueDate.gstr1, internalDue: r.dueDate.internal?.gstr1, status: r.gstr1.status }),
          rowRef: r,
        });
      }
      // GSTR-3B filing
      if (r.gstr3b.status === 'Pending') {
        actions.push({
          id: `d_gstr3b_${rp}`,
          source: 'derived',
          action: 'File GSTR-3B',
          type: 'GSTR-3B',
          period: rp,
          dueDate: r.dueDate.gstr3b,
          priority: priorityFromDates({ statutoryDue: r.dueDate.gstr3b, internalDue: r.dueDate.internal?.gstr3b, status: r.gstr3b.status }),
          rowRef: r,
        });
      }
      // Books upload
      if (r.booksData.status === 'Not Uploaded') {
        actions.push({
          id: `d_books_${rp}`,
          source: 'derived',
          action: 'Upload Books Data',
          type: 'Books',
          period: rp,
          dueDate: r.dueDate.internal?.gstr1 || r.dueDate.gstr1, // internal target as proxy
          priority: 'medium',
          rowRef: r,
        });
      }
      // 2B availability check (not filing)
      if (r.gstr2b.status === 'Not Available') {
        actions.push({
          id: `d_2b_${rp}`,
          source: 'derived',
          action: 'Check GSTR-2B Availability',
          type: 'GSTR-2B',
          period: rp,
          dueDate: r.dueDate.gstr2bExpected,
          priority: 'low',
          rowRef: r,
        });
      }
    });

    // De-dup by id
    const uniq = new Map();
    actions.forEach((a) => {
      if (!uniq.has(a.id)) uniq.set(a.id, a);
    });

    // Add computed buckets (today/this week/overdue)
    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);

    const endOfWeek = new Date(now);
    endOfWeek.setDate(endOfWeek.getDate() + (7 - ((endOfWeek.getDay() + 6) % 7))); // end of week (Sun) in a Mon-Sun world
    endOfWeek.setHours(23, 59, 59, 999);

    const withBucket = Array.from(uniq.values()).map((a) => {
      const d = a.dueDate ? new Date(a.dueDate) : null;
      let bucket = 'Upcoming';
      let daysDiff = null;

      if (d && !Number.isNaN(d.getTime())) {
        const diffMs = endOfDay(d).getTime() - now.getTime();
        daysDiff = Math.ceil(diffMs / (24 * 60 * 60 * 1000));

        if (endOfDay(d) < now) bucket = 'Overdue';
        else if (d >= startOfToday && d <= endOfDay(startOfToday)) bucket = 'Due Today';
        else if (d <= endOfWeek) bucket = 'Due This Week';
        else bucket = 'Upcoming';
      }

      return { ...a, bucket, daysDiff };
    });

    // Sort: overdue first, then due today, then due this week, then upcoming, and by due date
    const bucketOrder = { 'Overdue': 0, 'Due Today': 1, 'Due This Week': 2, 'Upcoming': 3 };
    return withBucket.sort((a, b) => {
      const bo = (bucketOrder[a.bucket] ?? 9) - (bucketOrder[b.bucket] ?? 9);
      if (bo !== 0) return bo;
      const da = a.dueDate ? new Date(a.dueDate).getTime() : Infinity;
      const db = b.dueDate ? new Date(b.dueDate).getTime() : Infinity;
      return da - db;
    });
  }, [data?.pendingActions, normalizedRows]);

  const worklistGrouped = useMemo(() => {
    const groups = { 'Overdue': [], 'Due Today': [], 'Due This Week': [], 'Upcoming': [] };
    buildDerivedWorklist.forEach((a) => groups[a.bucket]?.push(a));
    return groups;
  }, [buildDerivedWorklist]);

  const exceptions = useMemo(() => {
    const ex = [];
    normalizedRows.forEach((r) => {
      const rp = r.returnPeriod || r.month || 'Period';
      if (r.gstr1.status === 'Pending') ex.push({ type: 'GSTR-1', period: rp, issue: 'Return not filed', severity: isOverdue(r.dueDate.gstr1) ? 'High' : 'Medium' });
      if (r.gstr3b.status === 'Pending') ex.push({ type: 'GSTR-3B', period: rp, issue: 'Return not filed', severity: isOverdue(r.dueDate.gstr3b) ? 'High' : 'Medium' });
      if (r.booksData.status === 'Not Uploaded') ex.push({ type: 'Books', period: rp, issue: 'Books data not uploaded', severity: 'Medium' });
      if (r.gstr2b.status === 'Not Available') ex.push({ type: 'GSTR-2B', period: rp, issue: '2B not available (expected)', severity: 'Low' });
    });
    return ex;
  }, [normalizedRows]);

  const exportToExcel = useCallback(() => {
    if (!normalizedRows.length) {
      toast.error('No data to export');
      return;
    }

    try {
      const wb = XLSX.utils.book_new();

      // Sheet 1: Summary
      const summarySheetData = [
        { Metric: 'Client', Value: selectedClient?.name || '-' },
        { Metric: 'Financial Year', Value: selectedFinancialYear?.year_name || selectedFinancialYear?.name || '-' },
        { Metric: 'Generated On', Value: `${formatDisplayDate(new Date())} ${new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` },
        { Metric: 'Compliance Score (0-100)', Value: summaryComputed.score },
        { Metric: 'Months', Value: summaryComputed.totalMonths },
        { Metric: 'GSTR-1 Filed', Value: summaryComputed.gstr1Filed },
        { Metric: 'GSTR-1 Pending', Value: summaryComputed.gstr1Pending },
        { Metric: 'GSTR-3B Filed', Value: summaryComputed.gstr3bFiled },
        { Metric: 'GSTR-3B Pending', Value: summaryComputed.gstr3bPending },
        { Metric: 'Books Uploaded', Value: summaryComputed.booksUploaded },
        { Metric: 'Overdue Items', Value: summaryComputed.overdueCount },
      ];
      const wsSummary = XLSX.utils.json_to_sheet(summarySheetData);
      wsSummary['!cols'] = [{ wch: 28 }, { wch: 40 }];
      XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

      // Sheet 2: Monthly Status
      const monthly = normalizedRows.map((r) => ({
        Month: r.month,
        'Return Period': r.returnPeriod,
        'GSTR-1 Status': r.gstr1.status,
        'GSTR-1 Invoices': r.gstr1.invoices,
        'GSTR-1 Filed Date': formatDate(r.gstr1.filedDate),
        'GSTR-1 ARN': r.gstr1.arn || '-',
        'GSTR-2B Status': r.gstr2b.status,
        'GSTR-2B Invoices': r.gstr2b.invoices,
        '2B Generated Date': formatDate(r.gstr2b.generatedDate),
        'Eligible ITC': r.gstr2b.eligibleItc,
        'Blocked ITC': r.gstr2b.blockedItc,
        'GSTR-3B Status': r.gstr3b.status,
        '3B Tax Payable': r.gstr3b.taxPayable,
        '3B ITC Claimed': r.gstr3b.itcClaimed,
        '3B Cash Paid': r.gstr3b.cashPaid,
        '3B Filed Date': formatDate(r.gstr3b.filedDate),
        '3B ARN': r.gstr3b.arn || '-',
        'Books Status': r.booksData.status,
        'Books Sales Count': r.booksData.salesCount,
        'Books Purchase Count': r.booksData.purchasesCount,
        'Books Uploaded At': formatDate(r.booksData.lastUploadedAt),
        'GSTR-1 Statutory Due': formatDate(r.dueDate.gstr1),
        'GSTR-1 Internal Target': formatDate(r.dueDate.internal?.gstr1),
        '3B Statutory Due': formatDate(r.dueDate.gstr3b),
        '3B Internal Target': formatDate(r.dueDate.internal?.gstr3b),
        '2B Expected By': formatDate(r.dueDate.gstr2bExpected),
      }));
      const wsMonthly = XLSX.utils.json_to_sheet(monthly);
      wsMonthly['!cols'] = Object.keys(monthly[0] || {}).map(() => ({ wch: 18 }));
      XLSX.utils.book_append_sheet(wb, wsMonthly, 'Monthly_Status');

      // Sheet 3: Worklist
      const wl = buildDerivedWorklist.map((a) => ({
        Bucket: a.bucket,
        Priority: a.priority,
        Action: a.action,
        Type: a.type,
        Period: a.period,
        'Due Date': formatDate(a.dueDate),
        'Days Left/Overdue': a.daysDiff ?? '',
        Owner: a.owner || '-',
        Source: a.source,
      }));
      const wsWL = XLSX.utils.json_to_sheet(wl);
      wsWL['!cols'] = [{ wch: 16 }, { wch: 10 }, { wch: 26 }, { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 16 }, { wch: 10 }];
      XLSX.utils.book_append_sheet(wb, wsWL, 'Worklist');

      // Sheet 4: Exceptions
      const wsEx = XLSX.utils.json_to_sheet(exceptions.map((e) => ({
        Type: e.type,
        Period: e.period,
        Issue: e.issue,
        Severity: e.severity,
      })));
      wsEx['!cols'] = [{ wch: 12 }, { wch: 14 }, { wch: 34 }, { wch: 10 }];
      XLSX.utils.book_append_sheet(wb, wsEx, 'Exceptions');

      const fileName = `${selectedClient?.name || 'Client'}_Compliance_${selectedFinancialYear?.year_name || 'FY'}_${new Date().toISOString().split('T')[0]}.xlsx`;
      XLSX.writeFile(wb, fileName);
      toast.success('Excel workbook downloaded!');
    } catch (e) {
      console.error(e);
      toast.error('Export failed');
    }
  }, [normalizedRows, selectedClient?.name, selectedFinancialYear?.year_name, selectedFinancialYear?.name, summaryComputed, buildDerivedWorklist, exceptions]);

  const saveSettings = useCallback(async () => {
    const merged = mergeComplianceSettings(settingsDraft);
    setSettings(merged);
    setSettingsOpen(false);

    // Persist local fallback
    try {
      if (selectedClient?.id) localStorage.setItem(`compliance_settings_${selectedClient.id}`, JSON.stringify(merged));
    } catch {
      // ignore
    }

    // Optional API persistence
    try {
      await reportsAPI.saveComplianceSettings?.(selectedClient.id, merged);
      toast.success('Compliance settings saved');
    } catch {
      toast.success('Compliance settings saved (local)');
    }
  }, [settingsDraft, selectedClient?.id]);

  const isPeriodVerified = useCallback(
    (returnPeriod) => Boolean(verifiedPeriods[`${selectedClient?.id}_${returnPeriod}`]?.isVerified),
    [selectedClient?.id, verifiedPeriods]
  );

  const togglePeriodVerification = useCallback(async (returnPeriod) => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || !returnPeriod) return;
    const key = `${selectedClient.id}_${returnPeriod}`;
    const nextVerified = !isPeriodVerified(returnPeriod);
    const optimisticRow = {
      ...(verifiedPeriods[key] || {}),
      returnPeriod,
      isVerified: nextVerified,
      updatedAt: new Date().toISOString(),
    };

    setVerifiedPeriods((prev) => ({ ...prev, [key]: optimisticRow }));
    try {
      const res = await reportsAPI.saveComplianceVerification?.(selectedClient.id, returnPeriod, {
        financialYearId: selectedFinancialYear.id,
        isVerified: nextVerified,
      });
      const saved = res?.data?.data || optimisticRow;
      setVerifiedPeriods((prev) => ({ ...prev, [key]: saved }));
      toast.success(res?.data?.message || (nextVerified ? 'Period marked as verified' : 'Verification removed'));
    } catch (error) {
      setVerifiedPeriods((prev) => ({ ...prev, [key]: verifiedPeriods[key] || { returnPeriod, isVerified: false } }));
      toast.error(error.response?.data?.message || 'Failed to save verification');
    }
  }, [isPeriodVerified, selectedClient?.id, selectedFinancialYear?.id, verifiedPeriods]);

  const header = (
    <Paper
      elevation={0}
      sx={{
        position: 'sticky',
        top: 0,
        zIndex: 20,
        p: 1.25,
        borderRadius: 3,
        mb: 1.5,
        border: '1px solid',
        borderColor: 'divider',
        background: 'rgba(255,255,255,0.9)',
        backdropFilter: 'blur(10px)',
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 260 }}>
          <Box
            sx={{
              width: 34,
              height: 34,
              borderRadius: 2,
              background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <ShieldIcon sx={{ color: 'white', fontSize: 18 }} />
          </Box>

          <Box>
            <Typography variant="subtitle1" fontWeight={900} sx={{ lineHeight: 1.1 }}>
              Compliance Overview
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.2 }}>
              GST filing + 2B availability + books readiness
            </Typography>
          </Box>
        </Box>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <ClientSelector />

          <Tooltip title="Settings (client-wise)">
            <IconButton
              size="small"
              onClick={() => {
                setSettingsDraft(settings);
                setSettingsOpen(true);
              }}
              sx={{ bgcolor: '#f1f5f9', '&:hover': { bgcolor: '#e2e8f0' } }}
            >
              <SettingsIcon fontSize="small" />
            </IconButton>
          </Tooltip>

          <Tooltip title="Export client pack (Excel)">
            <span>
              <IconButton
                onClick={exportToExcel}
                disabled={!normalizedRows.length}
                size="small"
                sx={{ bgcolor: '#f1f5f9', '&:hover': { bgcolor: '#e2e8f0' } }}
              >
                <DownloadIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>

          <Tooltip title="Print summary">
            <span>
              <IconButton
                onClick={() => window.print()}
                disabled={!normalizedRows.length}
                size="small"
                sx={{ bgcolor: '#f1f5f9', '&:hover': { bgcolor: '#e2e8f0' } }}
              >
                <PrintIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        </Box>
      </Box>

      {/* Filters row */}
      <Box sx={{ mt: 1.25, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <Paper variant="outlined" sx={{ p: 0.5, borderRadius: 2.5 }}>
          <ToggleButtonGroup
            size="small"
            value={viewMode}
            exclusive
            onChange={(_, v) => v && setViewMode(v)}
          >
            <ToggleButton value="all" sx={{ px: 1.25, fontSize: '0.72rem', fontWeight: 800 }}>
              All
            </ToggleButton>
            <ToggleButton value="pending" sx={{ px: 1.25, fontSize: '0.72rem', fontWeight: 800 }}>
              Pending
            </ToggleButton>
            <ToggleButton value="overdue" sx={{ px: 1.25, fontSize: '0.72rem', fontWeight: 800 }}>
              Overdue
            </ToggleButton>
          </ToggleButtonGroup>
        </Paper>

        <Paper variant="outlined" sx={{ p: 0.5, borderRadius: 2.5 }}>
          <ToggleButtonGroup
            size="small"
            value={focusType}
            exclusive
            onChange={(_, v) => v && setFocusType(v)}
          >
            <ToggleButton value="all" sx={{ px: 1.0, fontSize: '0.7rem', fontWeight: 800 }}>
              <FilterIcon sx={{ fontSize: 16, mr: 0.5 }} /> All
            </ToggleButton>
            <ToggleButton value="gstr1" sx={{ px: 1.0, fontSize: '0.7rem', fontWeight: 800 }}>
              GSTR-1
            </ToggleButton>
            <ToggleButton value="gstr2b" sx={{ px: 1.0, fontSize: '0.7rem', fontWeight: 800 }}>
              2B
            </ToggleButton>
            <ToggleButton value="gstr3b" sx={{ px: 1.0, fontSize: '0.7rem', fontWeight: 800 }}>
              3B
            </ToggleButton>
            <ToggleButton value="books" sx={{ px: 1.0, fontSize: '0.7rem', fontWeight: 800 }}>
              Books
            </ToggleButton>
          </ToggleButtonGroup>
        </Paper>

        <TextField
          size="small"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search month / return period…"
          sx={{ minWidth: 260, flex: 1, maxWidth: 520 }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
              </InputAdornment>
            ),
          }}
        />

        <Box sx={{ flexGrow: 1 }} />

        <Paper sx={{ p: 1, borderRadius: 2.5 }} variant="outlined">
          <FinancialYearSelector
            clientId={selectedClient?.id}
            selectedFinancialYear={selectedFinancialYear}
            onFinancialYearChange={selectFinancialYear}
            showReturnPeriod={false}
            showFilingFrequency={false}
          />
        </Paper>
      </Box>
    </Paper>
  );

  if (!selectedClient) {
    return (
      <Box sx={{ p: 2 }} className="fade-in">
        {header}
        <Alert
          severity="info"
          sx={{
            borderRadius: 3,
            background: 'linear-gradient(135deg, #3b82f610 0%, #6366f110 100%)',
            border: '1px solid #6366f130',
          }}
        >
          Please select a client to get started.
        </Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2 }} className="fade-in printable-content">
      {header}

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {loading && (
        <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
          <CircularProgress size={36} sx={{ color: '#6366f1' }} />
        </Box>
      )}

      {!loading && selectedFinancialYear && normalizedRows.length === 0 && (
        <Paper sx={{ p: 4, textAlign: 'center', borderRadius: 3 }}>
          <Box
            sx={{
              width: 64,
              height: 64,
              borderRadius: '50%',
              background: 'linear-gradient(135deg, #6366f130 0%, #8b5cf630 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              mx: 'auto',
              mb: 2,
            }}
          >
            <ComplianceIcon sx={{ fontSize: 32, color: '#6366f1' }} />
          </Box>
          <Typography variant="body1" color="text.secondary" fontWeight={600}>
            No compliance data available for the selected financial year
          </Typography>
        </Paper>
      )}

      {!loading && normalizedRows.length > 0 && (
        <>
          {/* KPI Row */}
          <Grid container spacing={1.25} sx={{ mb: 1.5 }}>
            <Grid item xs={12} md={4}>
              <Card sx={{ borderRadius: 3, border: '1px solid', borderColor: 'divider' }} className="card-hover">
                <CardContent sx={{ p: 1.75, '&:last-child': { pb: 1.75 } }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Box
                        sx={{
                          width: 34,
                          height: 34,
                          borderRadius: 2,
                          background: 'linear-gradient(135deg, #0ea5e9 0%, #6366f1 100%)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <TrendingUpIcon sx={{ color: 'white', fontSize: 18 }} />
                      </Box>
                      <Box>
                        <Typography variant="caption" fontWeight={800} color="text.secondary">
                          Compliance Score
                        </Typography>
                        <Typography variant="h4" fontWeight={900} sx={{ lineHeight: 1.1 }}>
                          {summaryComputed.score}
                        </Typography>
                      </Box>
                    </Box>

                    <Box sx={{ textAlign: 'right' }}>
                      <Typography variant="caption" color="text.secondary" fontWeight={700}>
                        Overdue Items
                      </Typography>
                      <Typography variant="h5" fontWeight={900} sx={{ color: summaryComputed.overdueCount ? '#ef4444' : '#10b981' }}>
                        {summaryComputed.overdueCount}
                      </Typography>
                    </Box>
                  </Box>

                  <Box sx={{ mt: 1 }}>
                    <LinearProgress
                      variant="determinate"
                      value={Math.min(100, Math.max(0, summaryComputed.score))}
                      sx={{
                        height: 8,
                        borderRadius: 3,
                        bgcolor: 'grey.100',
                        '& .MuiLinearProgress-bar': {
                          borderRadius: 3,
                          background:
                            summaryComputed.score >= 85
                              ? 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)'
                              : summaryComputed.score >= 60
                              ? 'linear-gradient(135deg, #f59e0b 0%, #f97316 100%)'
                              : 'linear-gradient(135deg, #ef4444 0%, #f43f5e 100%)',
                        },
                      }}
                    />
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                      Weighted: GSTR-1 (45%) + GSTR-3B (45%) + Books readiness (10%)
                    </Typography>
                  </Box>
                </CardContent>
              </Card>
            </Grid>

            {[
              {
                label: 'GSTR-1 Filed',
                value: summaryComputed.gstr1Filed,
                total: summaryComputed.totalMonths,
                gradient: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)',
                color: '#10b981',
              },
              {
                label: 'GSTR-1 Pending',
                value: summaryComputed.gstr1Pending,
                total: summaryComputed.totalMonths,
                gradient: 'linear-gradient(135deg, #f59e0b 0%, #f97316 100%)',
                color: '#f59e0b',
              },
              {
                label: 'GSTR-3B Filed',
                value: summaryComputed.gstr3bFiled,
                total: summaryComputed.totalMonths,
                gradient: 'linear-gradient(135deg, #3b82f6 0%, #6366f1 100%)',
                color: '#3b82f6',
              },
              {
                label: 'GSTR-3B Pending',
                value: summaryComputed.gstr3bPending,
                total: summaryComputed.totalMonths,
                gradient: 'linear-gradient(135deg, #ef4444 0%, #f43f5e 100%)',
                color: '#ef4444',
              },
            ].map((kpi, idx) => (
              <Grid item xs={6} md={2} key={idx}>
                <Card sx={{ borderRadius: 3, border: '1px solid', borderColor: 'divider' }} className="card-hover">
                  <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
                    <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                      {kpi.label}
                    </Typography>
                    <Typography variant="h5" fontWeight={900} sx={{ color: kpi.color, lineHeight: 1.05 }}>
                      {kpi.value}
                    </Typography>
                    <Box sx={{ mt: 0.75 }}>
                      <LinearProgress
                        variant="determinate"
                        value={kpi.total ? Math.round((kpi.value / kpi.total) * 100) : 0}
                        sx={{
                          height: 6,
                          borderRadius: 3,
                          bgcolor: 'grey.100',
                          '& .MuiLinearProgress-bar': { background: kpi.gradient, borderRadius: 3 },
                        }}
                      />
                      <Typography variant="caption" color="text.secondary" sx={{ mt: 0.35, display: 'block' }}>
                        {kpi.value}/{kpi.total}
            </Typography>
                    </Box>
                  </CardContent>
                </Card>
              </Grid>
            ))}
          </Grid>

          <Grid container spacing={1.25}>
            {/* Monthly table */}
            <Grid item xs={12} lg={8}>
              <Paper sx={{ borderRadius: 3, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }} className="card-hover">
                <Box
                  sx={{
                    px: 2,
                    py: 1.25,
                    background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)',
                    borderBottom: '1px solid',
                    borderColor: 'divider',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1,
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <CalendarIcon sx={{ color: '#6366f1', fontSize: 18 }} />
                    <Typography variant="subtitle2" fontWeight={900}>
                      Monthly Status (compact)
                    </Typography>
                    <Chip
                      size="small"
                      label={`${filteredRows.length}/${normalizedRows.length}`}
                      sx={{ height: 20, fontSize: '0.65rem', fontWeight: 900, bgcolor: '#6366f115', border: '1px solid #6366f130' }}
                    />
                  </Box>

                  <Typography variant="caption" color="text.secondary" fontWeight={700}>
                    Tip: Click a row (or Details) for drill-down
                  </Typography>
                </Box>

                <TableContainer sx={{ maxHeight: 520 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        {[
                          { label: 'Month', align: 'left' },
                          { label: 'GSTR-1', align: 'center' },
                          { label: '2B', align: 'center' },
                          { label: '3B', align: 'center' },
                          { label: 'Books', align: 'center' },
                          { label: 'Dates', align: 'left' },
                          { label: '', align: 'right' },
                        ].map((h, i) => (
                          <TableCell
                            key={i}
                            align={h.align}
                            sx={{
                              fontWeight: 900,
                              fontSize: '0.7rem',
                              py: 1,
                              color: '#475569',
                              bgcolor: '#f8fafc',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {h.label}
                          </TableCell>
                        ))}
                      </TableRow>
                    </TableHead>

                    <TableBody>
                      {filteredRows.map((row) => {
                        const g1Over = isOverdue(row.dueDate.gstr1) && row.gstr1.status === 'Pending';
                        const b3Over = isOverdue(row.dueDate.gstr3b) && row.gstr3b.status === 'Pending';
                        const hasOverdue = g1Over || b3Over;

                        return (
                          <TableRow
                            key={row.__key}
                            hover
                            onClick={() => openMonthDrawer(row)}
                            sx={{
                              cursor: 'pointer',
                              '&:hover': { bgcolor: '#f8fafc' },
                              ...(hasOverdue ? { bgcolor: '#fff1f2' } : {}),
                            }}
                          >
                            <TableCell sx={{ py: 1 }}>
                              <Typography fontWeight={900} fontSize="0.8rem" sx={{ lineHeight: 1.1 }}>
                                {row.month}
                              </Typography>
                              <Typography variant="caption" color="text.secondary" fontSize="0.65rem">
                                {row.returnPeriod}
                              </Typography>
                            </TableCell>

                            {[
                              { type: 'gstr1', obj: row.gstr1, helper: row.gstr1.invoices ? `${row.gstr1.invoices} inv.` : '' },
                              { type: 'gstr2b', obj: row.gstr2b, helper: row.gstr2b.invoices ? `${row.gstr2b.invoices} inv.` : '' },
                              { type: 'gstr3b', obj: row.gstr3b, helper: row.gstr3b.taxPayable ? `₹${row.gstr3b.taxPayable.toLocaleString('en-IN')}` : '' },
                              {
                                type: 'books',
                                obj: row.booksData,
                                helper: `S:${row.booksData.salesCount} P:${row.booksData.purchasesCount}`,
                              },
                            ].map((cell, idx) => {
                              const meta = getStatusChipMeta(cell.type, cell.obj.status);
                              return (
                                <TableCell key={idx} align="center" sx={{ py: 1, whiteSpace: 'nowrap' }}>
                                  <Chip
                                    label={cell.obj.status}
                                    size="small"
                                    icon={meta.icon}
                                    sx={{ ...meta.sx, background: meta.bg, '& .MuiChip-label': { px: 0.75 } }}
                                  />
                                  {cell.helper ? (
                                    <Typography variant="caption" display="block" color="text.secondary" fontSize="0.65rem" sx={{ mt: 0.25 }}>
                                      {cell.helper}
                                    </Typography>
                                  ) : null}
                                </TableCell>
                              );
                            })}

                            <TableCell sx={{ py: 1 }}>
                              <Stack spacing={0.25}>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                                  <Typography variant="caption" fontSize="0.65rem" fontWeight={900} sx={{ width: 34, color: '#334155' }}>
                                    1
                                  </Typography>
                                  <Typography variant="caption" fontSize="0.65rem">
                                    {formatDate(row.dueDate.gstr1)}
                                  </Typography>
                                  {g1Over && (
                                    <Chip
                                      label="Overdue"
                                      size="small"
                                      sx={{
                                        height: 18,
                                        fontSize: '0.62rem',
                                        fontWeight: 900,
                                        bgcolor: '#ef4444',
                                        color: 'white',
                                      }}
                                    />
                                  )}
                                </Box>

                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                                  <Typography variant="caption" fontSize="0.65rem" fontWeight={900} sx={{ width: 34, color: '#334155' }}>
                                    3B
                                  </Typography>
                                  <Typography variant="caption" fontSize="0.65rem">
                                    {formatDate(row.dueDate.gstr3b)}
                                  </Typography>
                                  {b3Over && (
                                    <Chip
                                      label="Overdue"
                                      size="small"
                                      sx={{
                                        height: 18,
                                        fontSize: '0.62rem',
                                        fontWeight: 900,
                                        bgcolor: '#ef4444',
                                        color: 'white',
                                      }}
                                    />
                                  )}
                                </Box>

                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                                  <Typography variant="caption" fontSize="0.65rem" fontWeight={900} sx={{ width: 34, color: '#334155' }}>
                                    2B
                                  </Typography>
                                  <Typography variant="caption" fontSize="0.65rem" color="text.secondary">
                                    exp {formatDate(row.dueDate.gstr2bExpected)}
                                  </Typography>
                                </Box>
                              </Stack>
                            </TableCell>

                            <TableCell align="right" sx={{ py: 1, whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                              <Tooltip title="Open details">
                                <IconButton size="small" onClick={() => openMonthDrawer(row)} sx={{ bgcolor: '#f1f5f9', '&:hover': { bgcolor: '#e2e8f0' } }}>
                                  <DetailsIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Paper>
            </Grid>

            {/* Right column */}
            <Grid item xs={12} lg={4}>
              {/* Worklist */}
              <Paper sx={{ borderRadius: 3, overflow: 'hidden', mb: 1.25, border: '1px solid', borderColor: 'divider' }} className="card-hover">
                <Box
                  sx={{
                    px: 2,
                    py: 1.25,
                    background: 'linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)',
                    borderBottom: '1px solid #f59e0b30',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1,
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <PendingIcon sx={{ color: '#d97706', fontSize: 18 }} />
                    <Typography variant="subtitle2" fontWeight={900} sx={{ color: '#92400e' }}>
                      Worklist
                    </Typography>
                  </Box>

                  <Chip
                    label={buildDerivedWorklist.length}
                    size="small"
                    sx={{ height: 22, bgcolor: '#f59e0b', color: 'white', fontWeight: 900, fontSize: '0.7rem' }}
                  />
                </Box>

                <Box sx={{ p: 1.5, maxHeight: 420, overflow: 'auto' }}>
                  {buildDerivedWorklist.length === 0 ? (
                    <Alert severity="success" icon={<FiledIcon />} sx={{ borderRadius: 2, fontSize: '0.8rem' }}>
                      All filings are up to date! 🎉
                    </Alert>
                  ) : (
                    <Stack spacing={1.25}>
                      {Object.entries(worklistGrouped).map(([bucket, items]) => (
                        <Box key={bucket}>
                          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.75 }}>
                            <Typography variant="caption" fontWeight={900} color={bucket === 'Overdue' ? '#ef4444' : 'text.secondary'}>
                              {bucket}
                            </Typography>
                            <Chip
                              size="small"
                              label={items.length}
                              sx={{
                                height: 18,
                                fontSize: '0.62rem',
                                fontWeight: 900,
                                bgcolor: bucket === 'Overdue' ? '#ef444415' : '#64748b15',
                                border: '1px solid',
                                borderColor: bucket === 'Overdue' ? '#ef444430' : '#64748b30',
                              }}
                            />
                          </Box>

                          {items.length === 0 ? (
                            <Typography variant="caption" color="text.secondary">
                              — none —
                            </Typography>
                          ) : (
                            <List dense disablePadding>
                              {items.map((a, idx) => (
                                <Box key={a.id}>
                                  <ListItem
                                    sx={{ px: 0.75, py: 0.85, borderRadius: 2, bgcolor: '#ffffff', border: '1px solid', borderColor: 'divider', cursor: 'pointer', '&:hover': { bgcolor: '#f8fafc' } }}
                                    onClick={() => {
                                      // Navigate to appropriate page based on action type
                                      if (a.type === 'GSTR-1') navigate('/gstr1');
                                      else if (a.type === 'GSTR-3B') navigate('/gstr3b');
                                      else if (a.type === 'GSTR-2B') navigate('/gstr2b');
                                      else if (a.type === 'Books') navigate('/books/sales');
                                      else if (a.rowRef) openMonthDrawer(a.rowRef);
                                    }}
                                    secondaryAction={
                                      <Tooltip title="Open month details">
                                        <IconButton
                                          size="small"
                                          onClick={() => a.rowRef && openMonthDrawer(a.rowRef)}
                                          sx={{ bgcolor: '#f1f5f9', '&:hover': { bgcolor: '#e2e8f0' } }}
                                        >
                                          <OpenIcon fontSize="small" />
                                        </IconButton>
                                      </Tooltip>
                                    }
                                  >
                                    <ListItemIcon sx={{ minWidth: 28 }}>
                                      {a.priority === 'high' ? (
                                        <OverdueIcon sx={{ color: '#ef4444', fontSize: 18 }} />
                                      ) : a.priority === 'medium' ? (
                                        <DueIcon sx={{ color: '#f59e0b', fontSize: 18 }} />
                                      ) : (
                                        <PendingIcon sx={{ color: '#3b82f6', fontSize: 18 }} />
                                      )}
                                    </ListItemIcon>

                                    <ListItemText
                                      primary={
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, pr: 4 }}>
                                          <Typography variant="body2" fontWeight={900} fontSize="0.78rem" sx={{ lineHeight: 1.1 }}>
                                            {a.action}
                                          </Typography>
                                          {getPriorityChip(a.priority)}
                                        </Box>
                                      }
                                      secondary={
                                        <Box sx={{ mt: 0.25 }}>
                                          <Typography variant="caption" color="text.secondary" fontSize="0.68rem">
                                            {a.type} — {a.period}
                                          </Typography>
                                          {a.dueDate && (
                                            <Typography
                                              variant="caption"
                                              display="block"
                                              fontSize="0.68rem"
                                              sx={{
                                                color: a.bucket === 'Overdue' ? '#ef4444' : 'text.secondary',
                                                fontWeight: a.bucket === 'Overdue' ? 800 : 500,
                                              }}
                                            >
                                              Due: {formatDate(a.dueDate)}
                                              {typeof a.daysDiff === 'number' ? ` • ${a.daysDiff < 0 ? `${Math.abs(a.daysDiff)}d overdue` : `${a.daysDiff}d left`}` : ''}
                                            </Typography>
                                          )}
                                        </Box>
                                      }
                                    />
                                  </ListItem>
                                  {idx < items.length - 1 && <Box sx={{ height: 8 }} />}
                                </Box>
                              ))}
                            </List>
                          )}

                          <Divider sx={{ mt: 1.25 }} />
                        </Box>
                      ))}
                    </Stack>
                  )}
                </Box>
              </Paper>

              {/* Due dates reference - now settings-driven */}
              <Paper sx={{ borderRadius: 3, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }} className="card-hover">
                <Box
                  sx={{
                    px: 2,
                    py: 1.25,
                    background: 'linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%)',
                    borderBottom: '1px solid #3b82f630',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1,
                  }}
                >
                  <DueIcon sx={{ color: '#2563eb', fontSize: 18 }} />
                  <Typography variant="subtitle2" fontWeight={900} sx={{ color: '#1e40af' }}>
                    Dates Reference (client-configurable)
                  </Typography>
                </Box>

                <List dense disablePadding sx={{ maxHeight: 220, overflow: 'auto' }}>
                  {[
                    {
                      label: 'GSTR-1 (Statutory)',
                      value: settings.filingFrequency === 'quarterly'
                        ? `${settings.statutory.quarterlyGstr1DueDay}th after quarter-end month`
                        : `${settings.statutory.gstr1DueDay}th of following month`,
                      dot: '#3b82f6',
                    },
                    {
                      label: 'GSTR-1 (Internal)',
                      value: settings.filingFrequency === 'quarterly'
                        ? `${settings.internal.quarterlyGstr1TargetDay}th after quarter-end month`
                        : `${settings.internal.gstr1TargetDay}th of following month`,
                      dot: '#93c5fd',
                    },
                    { label: 'GSTR-2B (Expected)', value: `${settings.statutory.gstr2bExpectedDay}th of following month`, dot: '#8b5cf6' },
                    {
                      label: 'GSTR-3B (Statutory)',
                      value: settings.filingFrequency === 'quarterly'
                        ? `${settings.statutory.quarterlyGstr3bDueDay}th after quarter-end month`
                        : `${settings.statutory.gstr3bDueDay}th of following month`,
                      dot: '#ef4444',
                    },
                    {
                      label: 'GSTR-3B (Internal)',
                      value: settings.filingFrequency === 'quarterly'
                        ? `${settings.internal.quarterlyGstr3bTargetDay}th after quarter-end month`
                        : `${settings.internal.gstr3bTargetDay}th of following month`,
                      dot: '#fecaca',
                    },
                  ].map((item, idx) => (
                    <Box key={idx}>
                      <ListItem sx={{ px: 2, py: 1 }}>
                        <ListItemIcon sx={{ minWidth: 28 }}>
                          <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: item.dot }} />
                        </ListItemIcon>
                        <ListItemText
                          primary={item.label}
                          secondary={item.value}
                          primaryTypographyProps={{ fontSize: '0.78rem', fontWeight: 900 }}
                          secondaryTypographyProps={{ fontSize: '0.68rem' }}
                        />
                      </ListItem>
                      {idx < 4 && <Divider />}
                    </Box>
                  ))}
                </List>

                <Box sx={{ p: 1.5 }}>
                  <Alert severity="info" icon={<InfoIcon />} sx={{ borderRadius: 2, fontSize: '0.78rem' }}>
                    Note: GSTR-2B is <b>not filed</b>; it’s expected to be <b>available</b>.
                  </Alert>
                </Box>
              </Paper>
            </Grid>
          </Grid>
        </>
      )}

      {/* Month details drawer */}
      <Drawer
        anchor="right"
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        PaperProps={{ sx: { width: { xs: '100%', sm: 440 }, p: 2 } }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 1 }}>
          <Box>
            <Typography fontWeight={900} variant="subtitle1">
              {activeMonth?.month || 'Month'} — Details
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {activeMonth?.returnPeriod || '-'}
            </Typography>
          </Box>

          <IconButton size="small" onClick={() => setDrawerOpen(false)} sx={{ bgcolor: '#f1f5f9', '&:hover': { bgcolor: '#e2e8f0' } }}>
            ✕
          </IconButton>
        </Box>

        {!activeMonth ? (
          <Alert severity="info" sx={{ borderRadius: 2 }}>
            Select a month row to view details.
          </Alert>
        ) : (
          <Stack spacing={1.25} sx={{ mt: 1 }}>
            {/* Quick actions */}
            <Paper variant="outlined" sx={{ p: 1.25, borderRadius: 2.5 }}>
              <Typography variant="caption" fontWeight={900} color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                Quick Actions
              </Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                <Button
                  size="small"
                  variant="contained"
                  startIcon={<DetailsIcon />}
                  sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 900 }}
                  onClick={() => {
                    setDrawerOpen(false);
                    navigate('/reconciliation/sales');
                  }}
                >
                  Open Recon
                </Button>
                <Button
                  size="small"
                  variant={isPeriodVerified(activeMonth?.returnPeriod) ? 'contained' : 'outlined'}
                  startIcon={<VerifyIcon />}
                  color={isPeriodVerified(activeMonth?.returnPeriod) ? 'success' : 'primary'}
                  sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 900 }}
                  onClick={() => togglePeriodVerification(activeMonth?.returnPeriod)}
                >
                  {isPeriodVerified(activeMonth?.returnPeriod) ? 'Verified' : 'Mark Verified'}
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<OpenIcon />}
                  sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 900 }}
                  onClick={() => {
                    setDrawerOpen(false);
                    navigate('/gstr1');
                  }}
                >
                  Upload / Import
                </Button>
              </Stack>
            </Paper>

            {/* GSTR-1 */}
            <Paper variant="outlined" sx={{ p: 1.25, borderRadius: 2.5 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.75 }}>
                <Typography fontWeight={900}>GSTR-1</Typography>
                <Chip
                  size="small"
                  label={activeMonth.gstr1.status}
                  icon={getStatusChipMeta('gstr1', activeMonth.gstr1.status).icon}
                  sx={{
                    ...getStatusChipMeta('gstr1', activeMonth.gstr1.status).sx,
                    background: getStatusChipMeta('gstr1', activeMonth.gstr1.status).bg,
                  }}
                />
              </Box>
              <Grid container spacing={1}>
                {[
                  { k: 'Invoices', v: activeMonth.gstr1.invoices },
                  { k: 'Filed Date', v: formatDate(activeMonth.gstr1.filedDate) },
                  { k: 'ARN', v: activeMonth.gstr1.arn || '-' },
                  { k: 'Statutory Due', v: formatDate(activeMonth.dueDate.gstr1) },
                  { k: 'Internal Target', v: formatDate(activeMonth.dueDate.internal?.gstr1) },
                ].map((x, i) => (
                  <Grid item xs={6} key={i}>
                    <Typography variant="caption" color="text.secondary" fontWeight={800}>
                      {x.k}
                    </Typography>
                    <Typography variant="body2" fontWeight={900}>
                      {x.v}
                    </Typography>
                  </Grid>
                ))}
              </Grid>

              <Divider sx={{ my: 1 }} />
              <Stack spacing={0.75}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems="center">
                  <TextField
                    size="small"
                    label="Update ARN"
                    value={gstr1ArnDraft}
                    onChange={(e) => setGstr1ArnDraft(e.target.value)}
                    sx={{ flex: 1 }}
                  />
                  <Button
                    size="small"
                    variant="contained"
                    onClick={saveGstr1Arn}
                    disabled={gstr1ArnSaving || gstr1ArnDraft.trim() === (activeMonth.gstr1.arn || '')}
                    sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 900, minWidth: 110 }}
                  >
                    {gstr1ArnSaving ? 'Saving...' : 'Save ARN'}
                  </Button>
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  Filed date is auto-filled from GST portal JSON (if available).
                </Typography>
              </Stack>
            </Paper>

            {/* GSTR-2B */}
            <Paper variant="outlined" sx={{ p: 1.25, borderRadius: 2.5 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.75 }}>
                <Typography fontWeight={900}>GSTR-2B</Typography>
                <Chip
                  size="small"
                  label={activeMonth.gstr2b.status}
                  icon={getStatusChipMeta('gstr2b', activeMonth.gstr2b.status).icon}
                  sx={{
                    ...getStatusChipMeta('gstr2b', activeMonth.gstr2b.status).sx,
                    background: getStatusChipMeta('gstr2b', activeMonth.gstr2b.status).bg,
                  }}
                />
              </Box>
              <Grid container spacing={1}>
                {[
                  { k: 'Invoices', v: activeMonth.gstr2b.invoices },
                  { k: 'Generated Date', v: formatDate(activeMonth.gstr2b.generatedDate) },
                  { k: 'Eligible ITC', v: `₹${activeMonth.gstr2b.eligibleItc.toLocaleString('en-IN')}` },
                  { k: 'Blocked ITC', v: `₹${activeMonth.gstr2b.blockedItc.toLocaleString('en-IN')}` },
                  { k: 'Expected By', v: formatDate(activeMonth.dueDate.gstr2bExpected) },
                  { k: 'Internal Target', v: formatDate(activeMonth.dueDate.internal?.gstr2b) },
                ].map((x, i) => (
                  <Grid item xs={6} key={i}>
                    <Typography variant="caption" color="text.secondary" fontWeight={800}>
                      {x.k}
                    </Typography>
                    <Typography variant="body2" fontWeight={900}>
                      {x.v}
                    </Typography>
                  </Grid>
                ))}
              </Grid>
            </Paper>

            {/* GSTR-3B */}
            <Paper variant="outlined" sx={{ p: 1.25, borderRadius: 2.5, bgcolor: activeMonth.gstr3b.status === 'Filed' ? '#f0fdf4' : '#fef3c7' }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.75 }}>
                <Typography fontWeight={900}>GSTR-3B</Typography>
                <Chip
                  size="small"
                  label={activeMonth.gstr3b.status}
                  icon={getStatusChipMeta('gstr3b', activeMonth.gstr3b.status).icon}
                  sx={{
                    ...getStatusChipMeta('gstr3b', activeMonth.gstr3b.status).sx,
                    background: getStatusChipMeta('gstr3b', activeMonth.gstr3b.status).bg,
                  }}
                />
              </Box>
              
              {/* ARN Section - Highlighted */}
              {activeMonth.gstr3b.arn && (
                <Box sx={{ 
                  mb: 1.5, 
                  p: 1.25, 
                  borderRadius: 2, 
                  bgcolor: '#dbeafe', 
                  border: '1px solid #3b82f6',
                }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.5 }}>
                    <Typography variant="caption" fontWeight={900} sx={{ color: '#1e40af' }}>ARN (Acknowledgement Reference Number)</Typography>
                  </Box>
                  <Typography fontWeight={900} fontSize="1.1rem" sx={{ color: '#1e40af', letterSpacing: 1 }}>
                    {activeMonth.gstr3b.arn}
                  </Typography>
                  {activeMonth.gstr3b.filedDate && (
                    <Typography variant="caption" sx={{ color: '#3b82f6', display: 'block', mt: 0.5 }}>
                      Filed on: <strong>{formatDate(activeMonth.gstr3b.filedDate)}</strong>
                    </Typography>
                  )}
                </Box>
              )}

              <Grid container spacing={1}>
                {[
                  { k: 'Tax Payable', v: `₹${activeMonth.gstr3b.taxPayable.toLocaleString('en-IN')}`, highlight: true },
                  { k: 'ITC Claimed', v: `₹${activeMonth.gstr3b.itcClaimed.toLocaleString('en-IN')}` },
                  { k: 'Cash Paid', v: `₹${activeMonth.gstr3b.cashPaid.toLocaleString('en-IN')}` },
                  { k: 'Statutory Due', v: formatDate(activeMonth.dueDate.gstr3b) },
                  ...(activeMonth.gstr3b.gstin ? [{ k: 'GSTIN', v: activeMonth.gstr3b.gstin }] : []),
                  ...(activeMonth.gstr3b.legalName ? [{ k: 'Legal Name', v: activeMonth.gstr3b.legalName, fullWidth: true }] : []),
                ].map((x, i) => (
                  <Grid item xs={x.fullWidth ? 12 : 6} key={i}>
                    <Typography variant="caption" color="text.secondary" fontWeight={800}>
                      {x.k}
                    </Typography>
                    <Typography variant="body2" fontWeight={x.highlight ? 900 : 700} sx={{ color: x.highlight ? '#059669' : 'inherit' }}>
                      {x.v}
                    </Typography>
                  </Grid>
                ))}
              </Grid>
            </Paper>

            {/* Books */}
            <Paper variant="outlined" sx={{ p: 1.25, borderRadius: 2.5 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.75 }}>
                <Typography fontWeight={900}>Books</Typography>
                <Chip
                  size="small"
                  label={activeMonth.booksData.status}
                  icon={getStatusChipMeta('books', activeMonth.booksData.status).icon}
                  sx={{
                    ...getStatusChipMeta('books', activeMonth.booksData.status).sx,
                    background: getStatusChipMeta('books', activeMonth.booksData.status).bg,
                  }}
                />
              </Box>
              <Grid container spacing={1}>
                {[
                  { k: 'Sales Count', v: activeMonth.booksData.salesCount },
                  { k: 'Purchase Count', v: activeMonth.booksData.purchasesCount },
                  { k: 'Uploaded At', v: formatDate(activeMonth.booksData.lastUploadedAt) },
                  { k: 'Uploaded By', v: activeMonth.booksData.uploadedBy || '-' },
                ].map((x, i) => (
                  <Grid item xs={6} key={i}>
                    <Typography variant="caption" color="text.secondary" fontWeight={800}>
                      {x.k}
                    </Typography>
                    <Typography variant="body2" fontWeight={900}>
                      {x.v}
                    </Typography>
                  </Grid>
                ))}
              </Grid>
            </Paper>
          </Stack>
        )}
      </Drawer>

      {/* Settings dialog */}
      <Dialog open={settingsOpen} onClose={() => setSettingsOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 900 }}>Client Compliance Settings</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <Alert severity="info" icon={<InfoIcon />} sx={{ borderRadius: 2 }}>
              Configure statutory due dates + internal targets. These apply client-wise.
            </Alert>

            <FormControl fullWidth size="small">
              <InputLabel>Filing Frequency</InputLabel>
              <Select
                label="Filing Frequency"
                value={settingsDraft.filingFrequency || 'monthly'}
                onChange={(e) => setSettingsDraft((p) => ({ ...p, filingFrequency: e.target.value }))}
              >
                <MenuItem value="monthly">Monthly</MenuItem>
                <MenuItem value="quarterly">Quarterly / QRMP</MenuItem>
              </Select>
            </FormControl>

            <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2.5 }}>
              <Typography fontWeight={900} sx={{ mb: 1 }}>
                Statutory
              </Typography>
              <Grid container spacing={1.25}>
                <Grid item xs={4}>
                  <TextField
                    size="small"
                    label="GSTR-1 due day"
                    type="number"
                    value={settingsDraft?.statutory?.gstr1DueDay ?? 11}
                    onChange={(e) =>
                      setSettingsDraft((p) => ({
                        ...p,
                        statutory: { ...(p.statutory || {}), gstr1DueDay: Number(e.target.value) },
                      }))
                    }
                  />
                </Grid>
                <Grid item xs={4}>
                  <TextField
                    size="small"
                    label="2B expected day"
                    type="number"
                    value={settingsDraft?.statutory?.gstr2bExpectedDay ?? 14}
                    onChange={(e) =>
                      setSettingsDraft((p) => ({
                        ...p,
                        statutory: { ...(p.statutory || {}), gstr2bExpectedDay: Number(e.target.value) },
                      }))
                    }
                  />
                </Grid>
                <Grid item xs={4}>
                  <TextField
                    size="small"
                    label="GSTR-3B due day"
                    type="number"
                    value={settingsDraft?.statutory?.gstr3bDueDay ?? 20}
                    onChange={(e) =>
                      setSettingsDraft((p) => ({
                        ...p,
                        statutory: { ...(p.statutory || {}), gstr3bDueDay: Number(e.target.value) },
                      }))
                    }
                  />
                </Grid>
                {settingsDraft.filingFrequency === 'quarterly' && (
                  <>
                    <Grid item xs={6}>
                      <TextField
                        size="small"
                        label="QRMP GSTR-1 due day"
                        type="number"
                        value={settingsDraft?.statutory?.quarterlyGstr1DueDay ?? 13}
                        onChange={(e) =>
                          setSettingsDraft((p) => ({
                            ...p,
                            statutory: { ...(p.statutory || {}), quarterlyGstr1DueDay: Number(e.target.value) },
                          }))
                        }
                      />
                    </Grid>
                    <Grid item xs={6}>
                      <TextField
                        size="small"
                        label="QRMP GSTR-3B due day"
                        type="number"
                        value={settingsDraft?.statutory?.quarterlyGstr3bDueDay ?? 22}
                        onChange={(e) =>
                          setSettingsDraft((p) => ({
                            ...p,
                            statutory: { ...(p.statutory || {}), quarterlyGstr3bDueDay: Number(e.target.value) },
                          }))
                        }
                      />
                    </Grid>
                  </>
                )}
              </Grid>
            </Paper>

            <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2.5 }}>
              <Typography fontWeight={900} sx={{ mb: 1 }}>
                Internal Targets
              </Typography>
              <Grid container spacing={1.25}>
                <Grid item xs={4}>
                  <TextField
                    size="small"
                    label="GSTR-1 target day"
                    type="number"
                    value={settingsDraft?.internal?.gstr1TargetDay ?? 9}
                    onChange={(e) =>
                      setSettingsDraft((p) => ({
                        ...p,
                        internal: { ...(p.internal || {}), gstr1TargetDay: Number(e.target.value) },
                      }))
                    }
                  />
                </Grid>
                <Grid item xs={4}>
                  <TextField
                    size="small"
                    label="2B target day"
                    type="number"
                    value={settingsDraft?.internal?.gstr2bTargetDay ?? 14}
                    onChange={(e) =>
                      setSettingsDraft((p) => ({
                        ...p,
                        internal: { ...(p.internal || {}), gstr2bTargetDay: Number(e.target.value) },
                      }))
                    }
                  />
                </Grid>
                <Grid item xs={4}>
                  <TextField
                    size="small"
                    label="GSTR-3B target day"
                    type="number"
                    value={settingsDraft?.internal?.gstr3bTargetDay ?? 18}
                    onChange={(e) =>
                      setSettingsDraft((p) => ({
                        ...p,
                        internal: { ...(p.internal || {}), gstr3bTargetDay: Number(e.target.value) },
                      }))
                    }
                  />
                </Grid>
                {settingsDraft.filingFrequency === 'quarterly' && (
                  <>
                    <Grid item xs={6}>
                      <TextField
                        size="small"
                        label="QRMP GSTR-1 target"
                        type="number"
                        value={settingsDraft?.internal?.quarterlyGstr1TargetDay ?? 11}
                        onChange={(e) =>
                          setSettingsDraft((p) => ({
                            ...p,
                            internal: { ...(p.internal || {}), quarterlyGstr1TargetDay: Number(e.target.value) },
                          }))
                        }
                      />
                    </Grid>
                    <Grid item xs={6}>
                      <TextField
                        size="small"
                        label="QRMP 3B target"
                        type="number"
                        value={settingsDraft?.internal?.quarterlyGstr3bTargetDay ?? 20}
                        onChange={(e) =>
                          setSettingsDraft((p) => ({
                            ...p,
                            internal: { ...(p.internal || {}), quarterlyGstr3bTargetDay: Number(e.target.value) },
                          }))
                        }
                      />
                    </Grid>
                  </>
                )}
              </Grid>
            </Paper>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSettingsOpen(false)} sx={{ fontWeight: 900, textTransform: 'none' }}>
            Cancel
          </Button>
          <Button onClick={saveSettings} variant="contained" sx={{ fontWeight: 900, textTransform: 'none', borderRadius: 2 }}>
            Save
          </Button>
        </DialogActions>
      </Dialog>

      {/* Print Styles */}
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .printable-content, .printable-content * { visibility: visible; }
          .printable-content { position: absolute; left: 0; top: 0; width: 100%; }
          button, .MuiIconButton-root, .MuiDrawer-root, .MuiDialog-root { display: none !important; }
          .MuiPaper-root { box-shadow: none !important; }
        }
      `}</style>
    </Box>
  );
};

export default ComplianceReports;
