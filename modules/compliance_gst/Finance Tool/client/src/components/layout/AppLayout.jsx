import { useState, useMemo, useCallback, useEffect } from 'react';
import { useNavigate, useLocation, Outlet } from 'react-router-dom';
import {
  AppBar,
  Box,
  Toolbar,
  IconButton,
  Typography,
  Menu,
  MenuItem,
  Avatar,
  Divider,
  ListItemIcon,
  ListItemText,
  Button,
  Tooltip,
  Drawer,
  List,
  ListItemButton,
  Collapse,
  Chip,
  LinearProgress,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import {
  AccountBalance as GSTIcon,
  Logout as LogoutIcon,
  Settings as SettingsIcon,
  Business as WorkspaceIcon,
  Add as AddIcon,
  KeyboardArrowDown,
  Check as CheckIcon,
  Dashboard as DashboardIcon,
  People as ClientsIcon,
  Receipt as GSTR1Icon,
  ReceiptLong as GSTR2BIcon,
  Description as GSTR3BIcon,
  TrendingUp as SalesIcon,
  ShoppingCart as PurchasesIcon,
  ExpandLess,
  ExpandMore,
  Book as BooksIcon,
  Menu as MenuIcon,
  CompareArrows as ReconcileIcon,
  Assessment as ReportIcon,
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  Keyboard as KeyboardIcon,
  CalendarMonth as CalendarIcon,
  Badge as GstinIcon,
  DataUsage as DataIcon,
  FactCheck as FilingIcon,
} from '@mui/icons-material';
import { useAuth } from '../../context/AuthContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import AddWorkspaceModal from '../modals/AddWorkspaceModal';
import KeyboardShortcutsDialog from '../common/KeyboardShortcutsDialog';
import { useKeyboardShortcuts } from '../../hooks';
import { reportsAPI } from '../../services/api';
import { getReturnPeriodRangeParams } from '../../utils/returnPeriodRange';

const drawerWidthExpanded = 220;
const drawerWidthCollapsed = 62;

const STATE_CODE_MAP = {
  '01': 'JK', '02': 'HP', '03': 'PB', '04': 'CH', '05': 'UK',
  '06': 'HR', '07': 'DL', '08': 'RJ', '09': 'UP', '10': 'BR',
  '11': 'SK', '12': 'AR', '13': 'NL', '14': 'MN', '15': 'MZ',
  '16': 'TR', '17': 'ML', '18': 'AS', '19': 'WB', '20': 'JH',
  '21': 'OR', '22': 'CG', '23': 'MP', '24': 'GJ', '26': 'DN',
  '27': 'MH', '28': 'AP', '29': 'KA', '30': 'GA', '31': 'LD',
  '32': 'KL', '33': 'TN', '34': 'PY', '35': 'AN', '36': 'TS', '37': 'AP',
};

const MONTH_LABELS = {
  '01': 'JAN', '02': 'FEB', '03': 'MAR', '04': 'APR', '05': 'MAY', '06': 'JUN',
  '07': 'JUL', '08': 'AUG', '09': 'SEP', '10': 'OCT', '11': 'NOV', '12': 'DEC',
};

const toTitleCase = (value) =>
  value
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());

const formatClientName = (name) => {
  if (!name) return '';
  const trimmed = name.trim();
  if (!trimmed) return '';
  const isAllUpper = trimmed === trimmed.toUpperCase();
  const isAllLower = trimmed === trimmed.toLowerCase();
  return isAllUpper || isAllLower ? toTitleCase(trimmed) : trimmed;
};

const formatFinancialYear = (name) => {
  if (!name) return '';
  const trimmed = String(name).trim();
  if (!trimmed) return '';
  const hasFy = /^fy\b/i.test(trimmed);
  const value = hasFy ? trimmed : `FY ${trimmed}`;
  return value.toUpperCase();
};

const formatReturnPeriod = (value, includeYear = false) => {
  if (!value) return '';
  const monthNum = String(value).substring(0, 2);
  const year = String(value).substring(2);
  const label = MONTH_LABELS[monthNum];
  if (!label) return String(value).toUpperCase();
  return includeYear ? `${label} ${year}` : label;
};

const menuItems = [
  {
    title: 'Setup',
    icon: <SettingsIcon sx={{ fontSize: 20 }} />,
    color: '#64748b',
    subItems: [
      { title: 'Clients', path: '/clients', icon: <ClientsIcon sx={{ fontSize: 18 }} /> },
    ],
  },
  {
    title: 'Portal Data',
    icon: <GSTIcon sx={{ fontSize: 20 }} />,
    color: '#3b82f6',
    subItems: [
      { title: 'GSTR-1', path: '/gstr1', icon: <GSTR1Icon sx={{ fontSize: 18 }} /> },
      { title: 'E-Invoice', path: '/einvoice', icon: <GSTR1Icon sx={{ fontSize: 18 }} /> },
      { title: 'GSTR-2B', path: '/gstr2b', icon: <GSTR2BIcon sx={{ fontSize: 18 }} /> },
      { title: 'IMS / ITC Actions', path: '/ims', icon: <ReconcileIcon sx={{ fontSize: 18 }} /> },
      { title: 'GSTR-3B', path: '/gstr3b', icon: <GSTR3BIcon sx={{ fontSize: 18 }} /> },
      { title: 'Ledgers', path: '/ledgers', icon: <ReconcileIcon sx={{ fontSize: 18 }} /> },
    ],
  },
  {
    title: 'Books Data',
    icon: <BooksIcon sx={{ fontSize: 20 }} />,
    color: '#10b981',
    subItems: [
      { title: 'Sales', path: '/books/sales', icon: <SalesIcon sx={{ fontSize: 18 }} /> },
      { title: 'Purchases', path: '/books/purchases', icon: <PurchasesIcon sx={{ fontSize: 18 }} /> },
      { title: 'Uploaded Files', path: '/uploads', icon: <GSTR1Icon sx={{ fontSize: 18 }} /> },
    ],
  },
  {
    title: 'Reconciliation',
    icon: <ReconcileIcon sx={{ fontSize: 20 }} />,
    color: '#f59e0b',
    subItems: [
      { title: 'Sales vs GSTR-1', path: '/reconciliation/sales', icon: <SalesIcon sx={{ fontSize: 18 }} /> },
      { title: 'Sales vs E-Invoice', path: '/reconciliation/einvoice', icon: <SalesIcon sx={{ fontSize: 18 }} /> },
      { title: 'Books ITC vs 2B', path: '/reconciliation/purchases', icon: <PurchasesIcon sx={{ fontSize: 18 }} /> },
      { title: 'GSTR-3B Analysis', path: '/reconciliation/gstr3b', icon: <ReportIcon sx={{ fontSize: 18 }} /> },
      { title: 'Tagging Rules', path: '/tagging', icon: <ReconcileIcon sx={{ fontSize: 18 }} /> },
    ],
  },
  {
    title: 'Filing & Close',
    icon: <FilingIcon sx={{ fontSize: 20 }} />,
    color: '#ef4444',
    subItems: [
      { title: 'Month Close', path: '/month-close', icon: <DashboardIcon sx={{ fontSize: 18 }} /> },
      { title: 'Compliance Calendar', path: '/reports/compliance', icon: <GSTR3BIcon sx={{ fontSize: 18 }} /> },
      { title: 'GSTR-1 Filing', path: '/reports/filing/gstr1', icon: <GSTR1Icon sx={{ fontSize: 18 }} /> },
      { title: 'GSTR-3B Filing', path: '/reports/filing/gstr3b', icon: <GSTR3BIcon sx={{ fontSize: 18 }} /> },
    ],
  },
  {
    title: 'Reports',
    icon: <ReportIcon sx={{ fontSize: 20 }} />,
    color: '#ec4899',
    subItems: [
      { title: 'Reports Dashboard', path: '/reports', icon: <DashboardIcon sx={{ fontSize: 18 }} /> },
      { title: 'GST Reports', path: '/reports/gst', icon: <GSTIcon sx={{ fontSize: 18 }} /> },
      { title: 'Advanced Reports', path: '/reports/advanced', icon: <ReportIcon sx={{ fontSize: 18 }} /> },
    ],
  },
  {
    title: 'Admin',
    icon: <SettingsIcon sx={{ fontSize: 20 }} />,
    color: '#14b8a6',
    subItems: [
      { title: 'Settings', path: '/settings', icon: <SettingsIcon sx={{ fontSize: 18 }} /> },
    ],
  },
];

const AppLayout = () => {
  const theme = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();
  const {
    workspaces,
    currentWorkspace,
    selectWorkspace,
    currentClient,
    selectedGstin,
    selectedFinancialYear,
    selectedReturnPeriod,
    selectedReturnPeriodRange,
  } = useWorkspace();

  const [profileAnchor, setProfileAnchor] = useState(null);
  const [workspaceModalOpen, setWorkspaceModalOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('sidebarCollapsed') === 'true';
    } catch {
      return false;
    }
  });

  const [openSubMenus, setOpenSubMenus] = useState({
    Setup: true,
    'Portal Data': true,
    'Books Data': true,
    Reconciliation: true,
    'Filing & Close': true,
    Reports: true,
    Admin: true,
  });
  const [contextMeta, setContextMeta] = useState({
    filingFrequency: 'monthly',
    completenessLabel: 'Setup pending',
    completenessColor: 'default',
    completenessValue: 0,
  });

  // Collapsed-mode submenu popup (so ALL submenu icons are still accessible in collapsed mode)
  const [subMenuAnchorEl, setSubMenuAnchorEl] = useState(null);
  const [subMenuTitle, setSubMenuTitle] = useState('');
  const [subMenuColor, setSubMenuColor] = useState('#6366f1');
  const [subMenuItems, setSubMenuItems] = useState([]);

  // Global keyboard shortcut for showing shortcuts dialog
  const handleShowShortcuts = useCallback(() => setShortcutsOpen(true), []);
  useKeyboardShortcuts([
    { key: '?', handler: handleShowShortcuts, allowInInputs: false },
  ]);

  const drawerWidth = collapsed ? drawerWidthCollapsed : drawerWidthExpanded;

  const handleDrawerToggle = () => setMobileOpen((p) => !p);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('sidebarCollapsed', String(next));
      } catch {
        // ignore
      }
      // Close any open popup menu when toggling
      setSubMenuAnchorEl(null);
      return next;
    });
  };

  const handleSubMenuToggle = (title) => {
    setOpenSubMenus((prev) => ({ ...prev, [title]: !prev[title] }));
  };

  const openCollapsedSubMenu = (event, item) => {
    setSubMenuAnchorEl(event.currentTarget);
    setSubMenuTitle(item.title);
    setSubMenuColor(item.color || '#6366f1');
    setSubMenuItems(item.subItems || []);
  };

  const closeCollapsedSubMenu = () => {
    setSubMenuAnchorEl(null);
    setSubMenuTitle('');
    setSubMenuItems([]);
  };

  const isActive = (path) =>
    location.pathname === path || (path && location.pathname.startsWith(path + '/'));

  const isParentActive = (subItems) =>
    subItems?.some((item) => isActive(item.path));

  const filteredMenuItems = useMemo(() => {
    const hideEinvoice = selectedGstin?.e_invoice_applicable === false;
    if (!hideEinvoice) return menuItems;
    const hiddenPaths = new Set(['/einvoice', '/reconciliation/einvoice']);
    return menuItems
      .map((item) => item.subItems
        ? { ...item, subItems: item.subItems.filter((subItem) => !hiddenPaths.has(subItem.path)) }
        : item
      )
      .filter((item) => !item.subItems || item.subItems.length > 0);
  }, [selectedGstin?.e_invoice_applicable]);

  const breadcrumb = useMemo(() => {
    const parts = [];
    if (currentClient?.name) {
      parts.push(formatClientName(currentClient.name));
      const gstin = currentClient.gstin;
      if (gstin) {
        const stateNum = gstin.substring(0, 2);
        const alphaCode = STATE_CODE_MAP[stateNum];
        if (alphaCode) parts.push(alphaCode.toUpperCase());
      }
    }
    if (selectedFinancialYear?.name) {
      parts.push(formatFinancialYear(selectedFinancialYear.name));
    }
    if (selectedReturnPeriodRange?.from && selectedReturnPeriodRange?.to) {
      const fromLabel = formatReturnPeriod(selectedReturnPeriodRange.from, true);
      const toLabel = formatReturnPeriod(selectedReturnPeriodRange.to, true);
      if (fromLabel && toLabel) parts.push(`${fromLabel} - ${toLabel}`);
    } else if (selectedReturnPeriod) {
      const label = formatReturnPeriod(selectedReturnPeriod, false);
      if (label) parts.push(label.toUpperCase());
    }
    return parts.length > 0 ? parts.join(' - ') : '';
  }, [currentClient, selectedFinancialYear, selectedReturnPeriod, selectedReturnPeriodRange?.from, selectedReturnPeriodRange?.to]);

  const contextPeriodLabel = useMemo(() => {
    if (selectedReturnPeriodRange?.from && selectedReturnPeriodRange?.to) {
      const fromLabel = formatReturnPeriod(selectedReturnPeriodRange.from, true);
      const toLabel = formatReturnPeriod(selectedReturnPeriodRange.to, true);
      return fromLabel && toLabel ? `${fromLabel} - ${toLabel}` : 'Period range';
    }
    return selectedReturnPeriod ? formatReturnPeriod(selectedReturnPeriod, true) : 'All periods';
  }, [selectedReturnPeriod, selectedReturnPeriodRange?.from, selectedReturnPeriodRange?.to]);

  useEffect(() => {
    let mounted = true;

    const loadContextMeta = async () => {
      if (!currentClient?.id) {
        if (mounted) {
          setContextMeta({
            filingFrequency: 'monthly',
            completenessLabel: 'Setup pending',
            completenessColor: 'default',
            completenessValue: 0,
          });
        }
        return;
      }

      const rangeParams = getReturnPeriodRangeParams(selectedReturnPeriodRange);
      const summaryParams = {};
      if (selectedFinancialYear?.id) summaryParams.financialYearId = selectedFinancialYear.id;
      if (rangeParams) {
        Object.assign(summaryParams, rangeParams);
      } else if (selectedReturnPeriod) {
        summaryParams.returnPeriod = selectedReturnPeriod;
      }

      try {
        const [settingsRes, summaryRes] = await Promise.all([
          reportsAPI.getComplianceSettings(currentClient.id).catch(() => null),
          selectedFinancialYear?.id
            ? reportsAPI.getDashboardSummary(currentClient.id, summaryParams).catch(() => null)
            : Promise.resolve(null),
        ]);

        if (!mounted) return;

        const settings = settingsRes?.data?.data || settingsRes?.data || {};
        const raw = summaryRes?.data?.data || summaryRes?.data || {};
        const sourceChecks = [
          Number(raw.gstr1?.count || 0) > 0,
          Number(raw.gstr2b?.count || 0) > 0,
          Number(raw.booksSales?.count || 0) > 0,
          Number(raw.booksPurchases?.count || 0) > 0,
          Number(raw.gstr3b?.monthsFiled || 0) > 0,
        ];
        const readyCount = selectedFinancialYear?.id ? sourceChecks.filter(Boolean).length : 0;
        const totalChecks = selectedFinancialYear?.id ? sourceChecks.length : 0;
        const completenessValue = totalChecks ? Math.round((readyCount / totalChecks) * 100) : 0;

        setContextMeta({
          filingFrequency: settings.filingFrequency || 'monthly',
          completenessLabel: totalChecks ? `${readyCount}/${totalChecks} sources` : 'FY needed',
          completenessColor: readyCount >= 4 ? 'success' : readyCount >= 2 ? 'warning' : totalChecks ? 'error' : 'default',
          completenessValue,
        });
      } catch {
        if (mounted) {
          setContextMeta((prev) => ({
            ...prev,
            completenessLabel: selectedFinancialYear?.id ? 'Status unavailable' : 'FY needed',
            completenessColor: 'default',
            completenessValue: 0,
          }));
        }
      }
    };

    loadContextMeta();
    return () => {
      mounted = false;
    };
  }, [
    currentClient?.id,
    selectedFinancialYear?.id,
    selectedReturnPeriod,
    selectedReturnPeriodRange?.from,
    selectedReturnPeriodRange?.to,
  ]);

  const contextBarItems = useMemo(() => {
    const clientLabel = currentClient?.name ? formatClientName(currentClient.name) : 'No client selected';
    const gstinLabel = selectedGstin?.gstin || currentClient?.gstin || 'All GSTINs';
    const fyLabel = selectedFinancialYear?.name
      ? formatFinancialYear(selectedFinancialYear.name)
      : selectedFinancialYear?.year_name
        ? formatFinancialYear(selectedFinancialYear.year_name)
        : 'No FY selected';
    const frequencyLabel = contextMeta.filingFrequency === 'quarterly' ? 'Quarterly / QRMP' : 'Monthly';

    return [
      { key: 'client', icon: <ClientsIcon />, label: clientLabel, color: currentClient ? 'primary' : 'default' },
      { key: 'gstin', icon: <GstinIcon />, label: gstinLabel, color: selectedGstin || currentClient?.gstin ? 'success' : 'default' },
      { key: 'fy', icon: <CalendarIcon />, label: fyLabel, color: selectedFinancialYear ? 'info' : 'default' },
      { key: 'period', icon: <CalendarIcon />, label: contextPeriodLabel, color: selectedReturnPeriod || selectedReturnPeriodRange ? 'info' : 'default' },
      { key: 'frequency', icon: <FilingIcon />, label: frequencyLabel, color: 'secondary' },
      { key: 'completeness', icon: <DataIcon />, label: `Data: ${contextMeta.completenessLabel}`, color: contextMeta.completenessColor },
    ];
  }, [currentClient, selectedGstin, selectedFinancialYear, selectedReturnPeriod, selectedReturnPeriodRange, contextPeriodLabel, contextMeta]);

  const handleProfileClick = (event) => setProfileAnchor(event.currentTarget);
  const handleProfileClose = () => setProfileAnchor(null);

  const handleLogout = () => {
    handleProfileClose();
    logout();
    navigate('/login');
  };

  const handleWorkspaceSelect = (workspace) => {
    selectWorkspace(workspace);
    handleProfileClose();
  };

  const drawer = (
    <Box
      sx={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background:
          theme.palette.mode === 'dark'
            ? `linear-gradient(180deg, ${alpha('#0b1220', 0.96)} 0%, ${alpha('#0b1220', 0.9)} 100%)`
            : 'linear-gradient(180deg, #f8fafc 0%, #f1f5f9 100%)',
      }}
    >
      <Toolbar />

      {/* NAV AREA (scroll) */}
      <Box
        sx={{
          overflow: 'auto',
          flexGrow: 1,
          py: 0.5,
          // compact + nice scrollbar
          '&::-webkit-scrollbar': { width: 8 },
          '&::-webkit-scrollbar-thumb': {
            background: alpha(theme.palette.text.primary, theme.palette.mode === 'dark' ? 0.18 : 0.12),
            borderRadius: 10,
          },
          '&::-webkit-scrollbar-thumb:hover': {
            background: alpha(theme.palette.text.primary, theme.palette.mode === 'dark' ? 0.26 : 0.16),
          },
        }}
      >
        <List sx={{ px: collapsed ? 0.25 : 0.5 }}>
          {filteredMenuItems.map((item) => {
            const parentActive = item.subItems ? isParentActive(item.subItems) : false;
            const selfActive = item.path ? isActive(item.path) : false;

            return (
              <Box key={item.title} sx={{ mb: 0.25 }}>
                {item.subItems ? (
                  <>
                    <Tooltip title={collapsed ? item.title : ''} placement="right" arrow enterDelay={350}>
                      <ListItemButton
                        onClick={(e) => {
                          if (collapsed) {
                            openCollapsedSubMenu(e, item); // ✅ collapsed: show submenu popup (icons included)
                          } else {
                            handleSubMenuToggle(item.title);
                          }
                        }}
                        sx={{
                          mx: 0.5,
                          borderRadius: 2,
                          py: 0.75,
                          minHeight: 42,
                          justifyContent: collapsed ? 'center' : 'flex-start',
                          px: collapsed ? 1 : undefined,
                          transition: 'all 0.18s ease',
                          position: 'relative',
                          bgcolor: parentActive ? `${item.color}15` : 'transparent',
                          '&:hover': {
                            bgcolor: `${item.color}12`,
                            transform: collapsed ? 'none' : 'translateX(3px)',
                          },
                          '&::before': {
                            content: '""',
                            position: 'absolute',
                            left: 0,
                            top: 8,
                            bottom: 8,
                            width: 3,
                            borderRadius: 10,
                            background: parentActive ? item.color : 'transparent',
                            opacity: parentActive ? 1 : 0,
                            transition: 'opacity 120ms ease',
                          },
                        }}
                      >
                        <ListItemIcon
                          sx={{
                            minWidth: collapsed ? 0 : 32,
                            mr: collapsed ? 0 : undefined,
                            color: item.color,
                          }}
                        >
                          {item.icon}
                        </ListItemIcon>

                        {!collapsed && (
                          <ListItemText
                            primary={item.title}
                            primaryTypographyProps={{
                              fontSize: '0.82rem',
                              fontWeight: parentActive ? 700 : 600,
                              color: parentActive ? item.color : 'text.primary',
                              noWrap: true,
                            }}
                          />
                        )}

                        {!collapsed &&
                          (openSubMenus[item.title] ? (
                            <ExpandLess sx={{ fontSize: 18, color: 'text.secondary' }} />
                          ) : (
                            <ExpandMore sx={{ fontSize: 18, color: 'text.secondary' }} />
                          ))}
                      </ListItemButton>
                    </Tooltip>

                    {/* Expanded mode: show nested list */}
                    {!collapsed && (
                      <Collapse in={openSubMenus[item.title]} timeout="auto" unmountOnExit>
                        <List component="div" disablePadding>
                          {item.subItems.map((subItem) => (
                            <ListItemButton
                              key={subItem.path}
                              onClick={() => navigate(subItem.path)}
                              sx={{
                                pl: 3.5,
                                mx: 0.5,
                                borderRadius: 2,
                                py: 0.5,
                                minHeight: 36,
                                transition: 'all 0.18s ease',
                                bgcolor: isActive(subItem.path) ? item.color : 'transparent',
                                color: isActive(subItem.path) ? 'white' : 'text.secondary',
                                '&:hover': {
                                  bgcolor: isActive(subItem.path) ? item.color : `${item.color}12`,
                                  transform: 'translateX(3px)',
                                },
                              }}
                            >
                              <ListItemIcon
                                sx={{
                                  minWidth: 28,
                                  color: isActive(subItem.path) ? 'white' : item.color,
                                }}
                              >
                                {subItem.icon}
                              </ListItemIcon>
                              <ListItemText
                                primary={subItem.title}
                                primaryTypographyProps={{
                                  fontSize: '0.77rem',
                                  fontWeight: isActive(subItem.path) ? 700 : 500,
                                  noWrap: true,
                                }}
                              />
                            </ListItemButton>
                          ))}
                        </List>
                      </Collapse>
                    )}
                  </>
                ) : (
                  <Tooltip title={collapsed ? item.title : ''} placement="right" arrow enterDelay={350}>
                    <ListItemButton
                      onClick={() => navigate(item.path)}
                      sx={{
                        mx: 0.5,
                        borderRadius: 2,
                        py: 0.75,
                        minHeight: 42,
                        justifyContent: collapsed ? 'center' : 'flex-start',
                        px: collapsed ? 1 : undefined,
                        transition: 'all 0.18s ease',
                        position: 'relative',
                        bgcolor: selfActive ? item.color : 'transparent',
                        color: selfActive ? 'white' : 'text.primary',
                        '&:hover': {
                          bgcolor: selfActive ? item.color : `${item.color}12`,
                          transform: collapsed ? 'none' : 'translateX(3px)',
                        },
                        '&::before': {
                          content: '""',
                          position: 'absolute',
                          left: 0,
                          top: 8,
                          bottom: 8,
                          width: 3,
                          borderRadius: 10,
                          background: selfActive ? item.color : 'transparent',
                          opacity: selfActive ? 1 : 0,
                        },
                      }}
                    >
                      <ListItemIcon
                        sx={{
                          minWidth: collapsed ? 0 : 32,
                          mr: collapsed ? 0 : undefined,
                          color: selfActive ? 'white' : item.color,
                        }}
                      >
                        {item.icon}
                      </ListItemIcon>
                      {!collapsed && (
                        <ListItemText
                          primary={item.title}
                          primaryTypographyProps={{
                            fontSize: '0.82rem',
                            fontWeight: selfActive ? 700 : 600,
                            noWrap: true,
                          }}
                        />
                      )}
                    </ListItemButton>
                  </Tooltip>
                )}
              </Box>
            );
          })}
        </List>
      </Box>

      {/* COLLAPSE TOGGLE (compact) — removed GST Recon v1.0 box completely */}
      <Box
        sx={{
          p: 0.75,
          borderTop: '1px solid',
          borderColor: 'divider',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background:
            theme.palette.mode === 'dark'
              ? alpha('#ffffff', 0.03)
              : 'linear-gradient(135deg, #6366f108 0%, #8b5cf608 100%)',
        }}
      >
        <Tooltip title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} placement="right" arrow>
          <IconButton
            onClick={toggleCollapsed}
            size="small"
            sx={{
              width: 32,
              height: 32,
              bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.12 : 0.08),
              '&:hover': {
                bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.18 : 0.12),
              },
            }}
          >
            {collapsed ? <ChevronRightIcon sx={{ fontSize: 18 }} /> : <ChevronLeftIcon sx={{ fontSize: 18 }} />}
          </IconButton>
        </Tooltip>
      </Box>

      {/* Collapsed-mode submenu popup */}
      <Menu
        anchorEl={subMenuAnchorEl}
        open={Boolean(subMenuAnchorEl)}
        onClose={closeCollapsedSubMenu}
        PaperProps={{
          sx: {
            width: 260,
            mt: 0.5,
            borderRadius: 3,
            overflow: 'hidden',
            border: `1px solid ${alpha(theme.palette.divider, 0.8)}`,
            boxShadow: `0 16px 50px ${alpha('#000', theme.palette.mode === 'dark' ? 0.55 : 0.18)}`,
          },
        }}
        transformOrigin={{ horizontal: 'left', vertical: 'top' }}
        anchorOrigin={{ horizontal: 'right', vertical: 'top' }}
      >
        <Box
          sx={{
            px: 2,
            py: 1.25,
            background: `linear-gradient(135deg, ${alpha(subMenuColor, 0.18)} 0%, ${alpha(subMenuColor, 0.06)} 100%)`,
            borderBottom: `1px solid ${alpha(theme.palette.divider, 0.7)}`,
          }}
        >
          <Typography fontWeight={800} fontSize="0.9rem" sx={{ color: subMenuColor }}>
            {subMenuTitle}
          </Typography>
          <Typography variant="caption" color="text.secondary" fontWeight={600}>
            Select a section
          </Typography>
        </Box>

        {subMenuItems.map((si) => (
          <MenuItem
            key={si.path}
            selected={isActive(si.path)}
            onClick={() => {
              navigate(si.path);
              closeCollapsedSubMenu();
            }}
            sx={{
              py: 1,
              '&.Mui-selected': {
                bgcolor: alpha(subMenuColor, 0.10),
              },
              '&.Mui-selected:hover': {
                bgcolor: alpha(subMenuColor, 0.14),
              },
            }}
          >
            <ListItemIcon sx={{ color: subMenuColor, minWidth: 32 }}>
              {si.icon}
            </ListItemIcon>
            <ListItemText
              primary={si.title}
              primaryTypographyProps={{ fontSize: '0.86rem', fontWeight: isActive(si.path) ? 800 : 650 }}
            />
          </MenuItem>
        ))}
      </Menu>
    </Box>
  );

  return (
    <Box sx={{ display: 'flex' }}>
      {/* App Bar */}
      <AppBar
        position="fixed"
        elevation={0}
        sx={{
          background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 50%, #a855f7 100%)',
          color: 'white',
          zIndex: (t) => t.zIndex.drawer + 1,
          backdropFilter: 'blur(10px)',
        }}
      >
        <Toolbar sx={{ justifyContent: 'space-between', minHeight: '56px !important' }}>
          {/* Mobile menu button */}
          <IconButton
            color="inherit"
            edge="start"
            onClick={handleDrawerToggle}
            sx={{ mr: 1.5, display: { sm: 'none' } }}
          >
            <MenuIcon />
          </IconButton>

          {/* Logo */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Box
              sx={{
                display: 'grid',
                placeItems: 'center',
                width: 36,
                height: 36,
                borderRadius: '10px',
                bgcolor: 'rgba(255,255,255,0.2)',
                backdropFilter: 'blur(10px)',
              }}
            >
              <GSTIcon sx={{ color: 'white', fontSize: 22 }} />
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column' }}>
              <Typography
                variant="h6"
                fontWeight="bold"
                sx={{
                  display: { xs: 'none', sm: 'block' },
                  background: 'linear-gradient(90deg, #fff 0%, #e0e7ff 100%)',
                  WebkitBackgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                }}
              >
                GST Recon
              </Typography>

              {breadcrumb && (
                <Typography
                  variant="caption"
                  sx={{
                    display: { xs: 'none', sm: 'block' },
                    color: 'rgba(255,255,255,0.7)',
                    fontSize: '0.65rem',
                    letterSpacing: 0.3,
                    lineHeight: 1,
                    mt: -0.25,
                    fontWeight: 600,
                  }}
                >
                  {breadcrumb}
                </Typography>
              )}
            </Box>
          </Box>

          <Box sx={{ flexGrow: 1 }} />

          {/* Right Side - Shortcuts & Profile */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Tooltip title="Keyboard Shortcuts (?)">
              <IconButton
                color="inherit"
                onClick={() => setShortcutsOpen(true)}
                sx={{
                  bgcolor: 'rgba(255,255,255,0.08)',
                  '&:hover': { bgcolor: 'rgba(255,255,255,0.15)' },
                }}
              >
                <KeyboardIcon fontSize="small" />
              </IconButton>
            </Tooltip>

            <Tooltip title="Account & Workspace">
              <Button
                onClick={handleProfileClick}
                sx={{
                  textTransform: 'none',
                  color: 'white',
                  borderRadius: 2,
                  px: 1.25,
                  py: 0.5,
                  bgcolor: 'rgba(255,255,255,0.10)',
                  '&:hover': { bgcolor: 'rgba(255,255,255,0.18)' },
                }}
                endIcon={<KeyboardArrowDown sx={{ fontSize: 18 }} />}
              >
                <Avatar
                  src={user?.avatar}
                  sx={{
                    width: 28,
                    height: 28,
                    mr: 1,
                    border: '2px solid rgba(255,255,255,0.25)',
                  }}
                >
                  {user?.name?.charAt(0) || 'U'}
                </Avatar>

                <Box sx={{ textAlign: 'left', display: { xs: 'none', md: 'block' } }}>
                  <Typography variant="body2" fontWeight={600} lineHeight={1.2} fontSize="0.8rem">
                    {user?.name}
                  </Typography>
                  <Typography variant="caption" sx={{ opacity: 0.85 }} lineHeight={1} fontSize="0.65rem">
                    {currentWorkspace?.name || 'No Workspace'}
                  </Typography>
                </Box>
              </Button>
            </Tooltip>

            <Menu
              anchorEl={profileAnchor}
              open={Boolean(profileAnchor)}
              onClose={handleProfileClose}
              PaperProps={{
                sx: { width: 280, mt: 1, borderRadius: 3, overflow: 'hidden' },
              }}
              transformOrigin={{ horizontal: 'right', vertical: 'top' }}
              anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
            >
              <Box sx={{ px: 2, py: 1.5 }}>
                <Typography variant="subtitle1" fontWeight={700}>
                  {user?.name}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {user?.email}
                </Typography>
              </Box>
              <Divider />

              <Box sx={{ px: 2, py: 1 }}>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  fontWeight={800}
                  sx={{ textTransform: 'uppercase', letterSpacing: 0.5 }}
                >
                  Workspaces
                </Typography>
              </Box>

              {workspaces.map((workspace) => (
                <MenuItem
                  key={workspace.id}
                  onClick={() => handleWorkspaceSelect(workspace)}
                  selected={currentWorkspace?.id === workspace.id}
                >
                  <ListItemIcon>
                    <WorkspaceIcon fontSize="small" />
                  </ListItemIcon>
                  <ListItemText>{workspace.name}</ListItemText>
                  {currentWorkspace?.id === workspace.id && <CheckIcon fontSize="small" color="primary" />}
                </MenuItem>
              ))}

              <MenuItem
                onClick={() => {
                  handleProfileClose();
                  setWorkspaceModalOpen(true);
                }}
              >
                <ListItemIcon>
                  <AddIcon fontSize="small" color="primary" />
                </ListItemIcon>
                <ListItemText>
                  <Typography color="primary" fontWeight={700}>
                    Create Workspace
                  </Typography>
                </ListItemText>
              </MenuItem>

              <Divider sx={{ my: 1 }} />

              <MenuItem
                onClick={() => {
                  handleProfileClose();
                  navigate('/settings');
                }}
              >
                <ListItemIcon>
                  <SettingsIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>Settings</ListItemText>
              </MenuItem>

              <MenuItem onClick={handleLogout} sx={{ color: 'error.main' }}>
                <ListItemIcon>
                  <LogoutIcon fontSize="small" color="error" />
                </ListItemIcon>
                <ListItemText>Logout</ListItemText>
              </MenuItem>
            </Menu>
          </Box>
        </Toolbar>
      </AppBar>

      {/* Sidebar Drawer */}
      <Box component="nav" sx={{ width: { sm: drawerWidth }, flexShrink: { sm: 0 }, transition: 'width 0.2s ease', position: 'relative' }}>
        <Drawer
          variant="temporary"
          open={mobileOpen}
          onClose={handleDrawerToggle}
          ModalProps={{ keepMounted: true }}
          sx={{
            display: { xs: 'block', sm: 'none' },
            '& .MuiDrawer-paper': { boxSizing: 'border-box', width: drawerWidthExpanded },
          }}
        >
          {drawer}
        </Drawer>

        <Drawer
          variant="permanent"
          sx={{
            display: { xs: 'none', sm: 'block' },
            '& .MuiDrawer-paper': {
              boxSizing: 'border-box',
              width: drawerWidth,
              borderRight: '1px solid',
              borderColor: 'divider',
              transition: 'width 0.2s ease',
              overflowX: 'hidden',
            },
          }}
          open
        >
          {drawer}
        </Drawer>

        {/* Edge Collapse Toggle Button - Fixed position on sidebar edge */}
        <Tooltip title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} placement="right" arrow>
          <IconButton
            onClick={toggleCollapsed}
            size="small"
            sx={{
              display: { xs: 'none', sm: 'flex' },
              position: 'fixed',
              left: drawerWidth - 12,
              top: '50%',
              transform: 'translateY(-50%)',
              width: 24,
              height: 40,
              borderRadius: '0 6px 6px 0',
              bgcolor: theme.palette.mode === 'dark' ? alpha('#6366f1', 0.15) : alpha('#6366f1', 0.08),
              border: `1px solid ${alpha(theme.palette.divider, 0.5)}`,
              borderLeft: 'none',
              zIndex: (t) => t.zIndex.drawer + 1,
              transition: 'all 0.2s ease',
              '&:hover': {
                bgcolor: theme.palette.mode === 'dark' ? alpha('#6366f1', 0.25) : alpha('#6366f1', 0.15),
                width: 28,
              },
            }}
          >
            {collapsed ? (
              <ChevronRightIcon sx={{ fontSize: 16, color: theme.palette.primary.main }} />
            ) : (
              <ChevronLeftIcon sx={{ fontSize: 16, color: theme.palette.primary.main }} />
            )}
          </IconButton>
        </Tooltip>
      </Box>

      {/* Main Content */}
      <Box
        component="main"
        sx={{
          flexGrow: 1,
          width: { sm: `calc(100% - ${drawerWidth}px)` },
          bgcolor: 'background.default',
          minHeight: '100vh',
          transition: 'width 0.2s ease',
        }}
      >
        <Toolbar />
        <Box
          sx={{
            position: 'sticky',
            top: 56,
            zIndex: (t) => t.zIndex.appBar - 1,
            borderBottom: '1px solid',
            borderColor: 'divider',
            bgcolor: (t) => alpha(t.palette.background.paper, t.palette.mode === 'dark' ? 0.9 : 0.96),
            backdropFilter: 'blur(10px)',
            px: { xs: 1, sm: 2 },
            py: 0.75,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
            {contextBarItems.map((item) => (
              <Chip
                key={item.key}
                size="small"
                icon={item.icon}
                label={item.label}
                color={item.color === 'default' ? undefined : item.color}
                variant={item.color === 'default' ? 'outlined' : 'filled'}
                sx={{
                  maxWidth: { xs: item.key === 'client' ? 220 : 180, md: item.key === 'client' ? 280 : 220 },
                  height: 26,
                  borderRadius: 1.5,
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  '& .MuiChip-label': {
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  },
                  '& .MuiChip-icon': {
                    fontSize: 16,
                  },
                }}
              />
            ))}
            <Box sx={{ width: 96, display: { xs: 'none', md: 'block' }, ml: 0.25 }}>
              <LinearProgress
                variant="determinate"
                value={contextMeta.completenessValue}
                color={contextMeta.completenessColor === 'default' ? 'inherit' : contextMeta.completenessColor}
                sx={{ height: 6, borderRadius: 4, bgcolor: alpha(theme.palette.text.primary, 0.08) }}
              />
            </Box>
          </Box>
        </Box>
        <Outlet />
      </Box>

      <AddWorkspaceModal open={workspaceModalOpen} onClose={() => setWorkspaceModalOpen(false)} />
      <KeyboardShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </Box>
  );
};

export default AppLayout;
