// @ts-nocheck
import { useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useCompany } from '../contexts/CompanyContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import {
  LayoutDashboard,
  BookOpen,
  RefreshCw,
  Users,
  Building2,
  LogOut,
  Menu,
  X,
  Package,
  Database,
  Plus,
  UserCircle2,
  Search,
  ChevronRight,
  ChevronDown,
  LayoutList,
  Scale,
  Activity,
  Calculator,
  GitCompare,
  Map as MapIcon,
  CheckSquare,
  ShieldCheck,
  FolderOpen,
  PieChart,
  Table,
  Layers,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { type AppTab, useTabs } from '../contexts/TabContext';

type NavItem = {
  to: string;
  label: string;
  icon: any;
  roles: string;
  iBg: string;
  iFg: string;
};

type NavSection = {
  key: string;
  label: string;
  items: NavItem[];
};

type SearchNavItem = NavItem & {
  sectionLabel: string;
};

const COLLAPSED_SECTIONS_KEY_PREFIX = 'sidebar_collapsed_sections_user_';
const RECENT_PAGES_KEY_PREFIX = 'sidebar_recent_pages_user_';
const MAX_RECENT_PAGES = 6;

const DEFAULT_COLLAPSED_SECTIONS: Record<string, boolean> = {
  books: false,
  reports: false,
  financials: false,
  settings: false,
};

function getCollapsedSectionsKey(userId: number): string {
  return `${COLLAPSED_SECTIONS_KEY_PREFIX}${userId}`;
}

function getRecentPagesKey(userId: number): string {
  return `${RECENT_PAGES_KEY_PREFIX}${userId}`;
}

function parseCollapsedSections(raw: string | null): Record<string, boolean> {
  if (!raw) return { ...DEFAULT_COLLAPSED_SECTIONS };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      books: typeof parsed.books === 'boolean' ? parsed.books : DEFAULT_COLLAPSED_SECTIONS.books,
      reports: typeof parsed.reports === 'boolean' ? parsed.reports : DEFAULT_COLLAPSED_SECTIONS.reports,
      financials: typeof parsed.financials === 'boolean' ? parsed.financials : DEFAULT_COLLAPSED_SECTIONS.financials,
      settings: typeof parsed.settings === 'boolean' ? parsed.settings : DEFAULT_COLLAPSED_SECTIONS.settings,
    };
  } catch {
    return { ...DEFAULT_COLLAPSED_SECTIONS };
  }
}

function parseRecentPaths(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v) => typeof v === 'string' && v.trim().length > 0)
      .slice(0, MAX_RECENT_PAGES);
  } catch {
    return [];
  }
}

const dashboardItem: NavItem = {
  to: '/',
  label: 'Dashboard',
  icon: LayoutDashboard,
  roles: '*',
  iBg: 'bg-sky-100',
  iFg: 'text-sky-700',
};

const navSections: NavSection[] = [
  {
    key: 'books',
    label: 'Books',
    items: [
      { to: '/books', label: 'Books', icon: BookOpen, roles: '*', iBg: 'bg-violet-100', iFg: 'text-violet-700' },
      { to: '/books/data', label: 'Data', icon: Database, roles: '*', iBg: 'bg-slate-200', iFg: 'text-slate-700' },
    ],
  },
  {
    key: 'reports',
    label: 'Reports',
    items: [
      { to: '/reports/books-summary', label: 'Books Summary', icon: LayoutList, roles: '*', iBg: 'bg-green-100', iFg: 'text-green-700' },
      { to: '/reports/financials', label: 'Financials', icon: Scale, roles: '*', iBg: 'bg-emerald-100', iFg: 'text-emerald-700' },
      { to: '/books-review', label: 'Books Review', icon: Activity, roles: '*', iBg: 'bg-amber-100', iFg: 'text-amber-700' },
      { to: '/reports/ledgers', label: 'Ledgers', icon: Database, roles: '*', iBg: 'bg-cyan-100', iFg: 'text-cyan-700' },
      { to: '/reports/stock', label: 'Stock Items', icon: Package, roles: '*', iBg: 'bg-lime-100', iFg: 'text-lime-700' },
      { to: '/sync', label: 'Sync', icon: RefreshCw, roles: 'super_admin,admin,operator', iBg: 'bg-indigo-100', iFg: 'text-indigo-700' },
    ],
  },
  {
    key: 'financials-tools',
    label: 'Financial Tools',
    items: [
      { to: '/financials/trial-balance', label: 'Trial Balance', icon: Calculator, roles: '*', iBg: 'bg-teal-100', iFg: 'text-teal-700' },
      { to: '/financials/adjustments', label: 'Adjustments', icon: GitCompare, roles: 'super_admin,admin,operator', iBg: 'bg-orange-100', iFg: 'text-orange-700' },
      { to: '/financials/mapping', label: 'Mapping Engine', icon: MapIcon, roles: 'super_admin,admin', iBg: 'bg-purple-100', iFg: 'text-purple-700' },
      { to: '/financials/schedules', label: 'Schedules', icon: Table, roles: '*', iBg: 'bg-blue-100', iFg: 'text-blue-700' },
      { to: '/financials/disclosures', label: 'Disclosures', icon: CheckSquare, roles: '*', iBg: 'bg-rose-100', iFg: 'text-rose-700' },
      { to: '/financials/validation', label: 'Validation', icon: ShieldCheck, roles: 'super_admin,admin,operator', iBg: 'bg-red-100', iFg: 'text-red-700' },
      { to: '/documents', label: 'Documents', icon: FolderOpen, roles: '*', iBg: 'bg-amber-100', iFg: 'text-amber-700' },
      { to: '/analytics', label: 'Analytics', icon: PieChart, roles: '*', iBg: 'bg-fuchsia-100', iFg: 'text-fuchsia-700' },
      { to: '/search', label: 'Search', icon: Search, roles: '*', iBg: 'bg-slate-100', iFg: 'text-slate-700' },
    ],
  },
  {
    key: 'settings',
    label: 'Settings',
    items: [
      { to: '/companies', label: 'Companies', icon: Building2, roles: 'super_admin,admin', iBg: 'bg-pink-100', iFg: 'text-pink-700' },
      { to: '/users', label: 'Users', icon: Users, roles: 'super_admin,admin', iBg: 'bg-yellow-100', iFg: 'text-yellow-700' },
      { to: '/settings/masters', label: 'Masters', icon: Layers, roles: 'super_admin,admin', iBg: 'bg-cyan-100', iFg: 'text-cyan-700' },
    ],
  },
];

// ── Application-level tab helpers ────────────────────────────────────────────

/** Static lookup: route path → tab display metadata */
const ROUTE_TO_META: Record<string, { label: string; iBg: string; iFg: string }> = (() => {
  const m: Record<string, { label: string; iBg: string; iFg: string }> = {
    '/': { label: dashboardItem.label, iBg: dashboardItem.iBg, iFg: dashboardItem.iFg },
  };
  for (const sec of navSections) {
    for (const item of sec.items) {
      m[item.to] = { label: item.label, iBg: item.iBg, iFg: item.iFg };
    }
  }
  return m;
})();

/** Full Tailwind class names required for PurgeCSS / Tailwind JIT */
const TAB_DOT_CLS: Record<string, string> = {
  'bg-sky-100': 'bg-sky-400',
  'bg-violet-100': 'bg-violet-500',
  'bg-slate-200': 'bg-slate-400',
  'bg-green-100': 'bg-green-500',
  'bg-emerald-100': 'bg-emerald-500',
  'bg-amber-100': 'bg-amber-500',
  'bg-cyan-100': 'bg-cyan-500',
  'bg-lime-100': 'bg-lime-500',
  'bg-indigo-100': 'bg-indigo-500',
  'bg-teal-100': 'bg-teal-500',
  'bg-orange-100': 'bg-orange-500',
  'bg-purple-100': 'bg-purple-500',
  'bg-blue-100': 'bg-blue-500',
  'bg-rose-100': 'bg-rose-500',
  'bg-red-100': 'bg-red-500',
  'bg-fuchsia-100': 'bg-fuchsia-500',
  'bg-slate-100': 'bg-slate-400',
  'bg-pink-100': 'bg-pink-500',
  'bg-yellow-100': 'bg-yellow-500',
};

function getTabDot(iBg: string): string {
  return TAB_DOT_CLS[iBg] ?? 'bg-primary-400';
}

// ── AppTabBar component ───────────────────────────────────────────────────────
function AppTabBar({
  tabs,
  activePath,
  onSelect,
  onClose,
}: {
  tabs: AppTab[];
  activePath: string;
  onSelect: (path: string) => void;
  onClose: (path: string) => void;
}) {
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const snapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const alignToNearestTabEdge = (behavior: ScrollBehavior = 'smooth') => {
    const el = scrollRef.current;
    if (!el) return;

    const tabsEls = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-app-tab="1"]'));
    if (tabsEls.length === 0) return;

    const currentLeft = el.scrollLeft;
    let targetLeft = tabsEls[0].offsetLeft;
    let minDistance = Math.abs(targetLeft - currentLeft);

    for (let i = 1; i < tabsEls.length; i += 1) {
      const candidate = tabsEls[i].offsetLeft;
      const distance = Math.abs(candidate - currentLeft);
      if (distance < minDistance) {
        minDistance = distance;
        targetLeft = candidate;
      }
    }

    if (Math.abs(targetLeft - currentLeft) > 1) {
      el.scrollTo({ left: targetLeft, behavior });
    }
  };

  const queueSnapAlignment = (behavior: ScrollBehavior = 'smooth', delay = 120) => {
    if (snapTimerRef.current) clearTimeout(snapTimerRef.current);
    snapTimerRef.current = setTimeout(() => alignToNearestTabEdge(behavior), delay);
  };

  // Scroll active tab into view when active path changes
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    queueSnapAlignment('smooth', 160);
  }, [activePath, tabs.length]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const onScroll = () => queueSnapAlignment('smooth', 130);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (snapTimerRef.current) clearTimeout(snapTimerRef.current);
    };
  }, []);

  useEffect(() => {
    queueSnapAlignment('auto', 0);
  }, [tabs.length]);

  if (tabs.length === 0) return null;

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollWidth <= el.clientWidth + 1) return;

    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!delta) return;
    e.preventDefault();
    el.scrollBy({ left: delta, behavior: 'auto' });
  };

  return (
    <div className="relative h-[37px] bg-slate-100 border-b border-slate-200 flex-shrink-0">
      <div
        ref={scrollRef}
        onWheel={onWheel}
        className="flex items-end gap-px h-[37px] overflow-x-auto overflow-y-hidden scrollbar-thin scroll-smooth snap-x snap-mandatory px-1"
      >
      {tabs.map((tab) => {
        const isActive = tab.path === activePath;
        const dotCls = getTabDot(tab.iBg);

        return (
          <button
            key={tab.path}
            data-app-tab="1"
            ref={isActive ? activeRef : undefined}
            onClick={() => onSelect(tab.path)}
            title={tab.label}
            className={cn(
              'group relative flex items-center gap-1.5 h-[32px] px-2.5 whitespace-nowrap rounded-t-lg flex-shrink-0 snap-start',
              'min-w-[88px] max-w-[180px] border border-b-0 transition-all duration-100 select-none',
              isActive
                ? 'bg-white border-slate-200 text-slate-800 shadow-[0_-1px_4px_rgba(0,0,0,0.06)] z-10'
                : 'bg-slate-200/70 border-transparent text-slate-500 hover:bg-white/80 hover:text-slate-700'
            )}
          >
            {/* Top colour stripe for active tab */}
            {isActive && (
              <div className={cn('absolute top-0 left-3 right-3 h-[2.5px] rounded-full', dotCls)} />
            )}

            {/* Colour dot */}
            <div className={cn('w-2 h-2 rounded-full flex-shrink-0 transition-transform group-hover:scale-110', dotCls)} />

            {/* Label */}
            <span className="text-[11px] font-medium truncate flex-1 text-left leading-none">
              {tab.label}
            </span>

            {/* Close button — hidden for pinned tabs */}
            {!tab.pinned && (
              <span
                role="button"
                aria-label={`Close ${tab.label}`}
                tabIndex={-1}
                onClick={(e) => { e.stopPropagation(); onClose(tab.path); }}
                className={cn(
                  'flex-shrink-0 w-3.5 h-3.5 rounded flex items-center justify-center transition-all',
                  'opacity-0 group-hover:opacity-60 hover:!opacity-100 hover:bg-red-100 hover:text-red-500'
                )}
              >
                <X className="w-2.5 h-2.5" />
              </span>
            )}
          </button>
        );
      })}
      </div>
    </div>
  );
}

export default function Layout() {
  const { user, logout } = useAuth();
  const {
    selectedCompanyId,
    reportingEntities,
    selectedReportingEntityId,
    setSelectedReportingEntityId,
    selectedReportingEntity,
    selectedBranchCompanyId,
    setSelectedBranchCompanyId,
    loading: companyLoading,
  } = useCompany();
  const { workspaces, selectedWorkspaceId, setSelectedWorkspaceId, createWorkspace, loading: workspaceLoading } = useWorkspace();
  const navigate = useNavigate();
  const location = useLocation();

  const quickInputRef = useRef<HTMLInputElement | null>(null);

  const [sideOpen, setSideOpen] = useState(true);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({ ...DEFAULT_COLLAPSED_SECTIONS });
  const [quickQuery, setQuickQuery] = useState('');
  const [recentPaths, setRecentPaths] = useState<string[]>([]);

  const entityViewKey = `ws-${selectedWorkspaceId ?? 'none'}-entity-${selectedReportingEntityId ?? selectedCompanyId ?? 'none'}`;
  const canManageWorkspaces = user?.role === 'super_admin' || user?.role === 'admin';
  const initials = user?.full_name?.charAt(0).toUpperCase() || 'U';
  const showBranchFilter =
    location.pathname.startsWith('/reports') ||
    location.pathname.startsWith('/books') ||
    location.pathname.startsWith('/vouchers') ||
    location.pathname.startsWith('/books-review');
  const shouldShowBranchDropdown =
    showBranchFilter && !!selectedReportingEntity && (selectedReportingEntity.company_count || 0) > 1;

  // ── Application-level tab system ──────────────────────────────────────────
  const { tabs, openTab, closeTab } = useTabs();

  // Auto-open (or focus) a tab whenever the active route changes
  useEffect(() => {
    const path = location.pathname;
    const meta = ROUTE_TO_META[path];
    if (meta) {
      openTab({ path, label: meta.label, iBg: meta.iBg, iFg: meta.iFg, pinned: path === '/' });
      return;
    }
    // Dynamic routes (e.g. /vouchers/123) → derive from parent path
    const parts = path.split('/').filter(Boolean);
    if (parts.length >= 2) {
      const parentPath = '/' + parts.slice(0, -1).join('/');
      const parentMeta = ROUTE_TO_META[parentPath];
      if (parentMeta) {
        openTab({ path, label: parentMeta.label, iBg: parentMeta.iBg, iFg: parentMeta.iFg, pinned: false });
      }
    }
  }, [location.pathname, openTab]);

  const isAllowed = (roles: string) => roles === '*' || roles.split(',').includes(user?.role || '');
  const showDashboard = isAllowed(dashboardItem.roles);

  const visibleSections = useMemo(() => {
    return navSections
      .map((section) => ({ ...section, items: section.items.filter((i) => isAllowed(i.roles)) }))
      .filter((section) => section.items.length > 0);
  }, [user?.role]);

  const allNavItems = useMemo<SearchNavItem[]>(() => {
    const all: SearchNavItem[] = [];
    if (showDashboard) {
      all.push({ ...dashboardItem, sectionLabel: 'General' });
    }
    for (const section of visibleSections) {
      for (const item of section.items) {
        all.push({ ...item, sectionLabel: section.label });
      }
    }
    return all;
  }, [showDashboard, visibleSections]);

  const quickItems = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    if (!q) return allNavItems;

    const recentRank = new Map(recentPaths.map((to, index) => [to, index]));

    return allNavItems
      .filter((i) => i.label.toLowerCase().includes(q) || i.sectionLabel.toLowerCase().includes(q))
      .sort((a, b) => {
        const aRecent = recentRank.has(a.to) ? recentRank.get(a.to)! : 999;
        const bRecent = recentRank.has(b.to) ? recentRank.get(b.to)! : 999;
        if (aRecent !== bRecent) return aRecent - bRecent;
        return a.label.localeCompare(b.label);
      });
  }, [allNavItems, quickQuery, recentPaths]);

  useEffect(() => {
    if (!user?.id) {
      setCollapsedSections({ ...DEFAULT_COLLAPSED_SECTIONS });
      setRecentPaths([]);
      return;
    }

    const savedCollapsed = localStorage.getItem(getCollapsedSectionsKey(user.id));
    setCollapsedSections(parseCollapsedSections(savedCollapsed));

    const savedRecent = localStorage.getItem(getRecentPagesKey(user.id));
    setRecentPaths(parseRecentPaths(savedRecent));
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    localStorage.setItem(getCollapsedSectionsKey(user.id), JSON.stringify(collapsedSections));
  }, [collapsedSections, user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    localStorage.setItem(getRecentPagesKey(user.id), JSON.stringify(recentPaths));
  }, [recentPaths, user?.id]);

  useEffect(() => {
    if (!user?.id || allNavItems.length === 0) return;

    const fullPath = `${location.pathname}${location.search}`;
    let matched = allNavItems.find((i) => i.to === fullPath);

    if (!matched && location.pathname === '/vouchers') {
      const params = new URLSearchParams(location.search);
      const type = (params.get('type') || '').trim();
      matched = type
        ? allNavItems.find((i) => i.to === `/vouchers?type=${type}`)
        : allNavItems.find((i) => i.to === '/vouchers');
    }

    if (!matched) {
      matched = allNavItems.find((i) => i.to === location.pathname);
    }

    if (!matched) return;

    setRecentPaths((prev) => {
      if (prev[0] === matched.to) return prev;
      const next = [matched.to, ...prev.filter((p) => p !== matched.to)];
      return next.slice(0, MAX_RECENT_PAGES);
    });
  }, [allNavItems, location.pathname, location.search, user?.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!sideOpen) setSideOpen(true);
        setTimeout(() => {
          quickInputRef.current?.focus();
          quickInputRef.current?.select();
        }, 0);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sideOpen]);

  const toggleSection = (key: string) => {
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const onCreateWorkspace = async () => {
    if (!canManageWorkspaces) return;
    const name = window.prompt('Enter workspace name');
    if (!name || !name.trim()) return;
    try {
      await createWorkspace(name.trim());
    } catch (e: any) {
      alert(e?.response?.data?.detail || e?.message || 'Failed to create workspace');
    }
  };

  const onLogout = () => {
    logout();
    navigate('/login');
  };

  const onQuickKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && quickItems.length > 0) {
      navigate(quickItems[0].to);
      setQuickQuery('');
    }
  };

  const dividerClass = 'bg-slate-200';
  const titleClass = 'text-slate-900';
  const subtitleClass = 'text-slate-500';
  const sectionLabelClass = 'text-slate-400';
  const navActiveClass = 'bg-slate-900 text-white shadow-sm';
  const navInactiveClass = 'text-slate-600 hover:bg-slate-100 hover:text-slate-900';
  const signOutClass = 'text-slate-600 hover:text-red-600 hover:bg-red-50';

  const renderNavItem = (
    item: SearchNavItem | NavItem,
    showSectionHint = false,
    sectionHint = '',
    keyPrefix = ''
  ) => (
    <NavLink key={`${keyPrefix}${item.to}-${showSectionHint ? sectionHint : ''}`} to={item.to} end={item.to === '/'}>
      {({ isActive }) => (
        <div
          className={cn(
            'group flex items-center gap-2 px-2 py-[6px] rounded-xl text-[12px] font-medium transition-all duration-150 mb-px relative',
            isActive ? navActiveClass : navInactiveClass
          )}
        >
          {isActive && (
            <div
              className={cn(
                'absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full',
                'bg-sky-300'
              )}
            />
          )}
          <div
            className={cn(
              'w-6 h-6 rounded-lg flex items-center justify-center flex-shrink-0 transition-transform group-hover:scale-105 shadow-sm',
              item.iBg,
              item.iFg
            )}
          >
            <item.icon className="w-3 h-3" />
          </div>
          {sideOpen && (
            <div className="min-w-0 flex-1">
              <div className="truncate">{item.label}</div>
              {showSectionHint && sectionHint && (
                <div className="text-[9px] truncate text-slate-400">
                  {sectionHint}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </NavLink>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-slate-100">
      <aside
        className={cn(
          'group/sb flex flex-col relative z-20 transition-all duration-200 ease-in-out flex-shrink-0 bg-white border-r border-slate-200/80 shadow-[1px_0_0_rgba(0,0,0,0.03)]',
          sideOpen ? 'w-[238px]' : 'w-[66px]'
        )}
      >
        <div className="relative flex items-center gap-2.5 px-3.5 h-14 flex-shrink-0">
          <div
            className="w-8 h-8 rounded-xl border flex items-center justify-center flex-shrink-0 bg-slate-900 border-slate-800 shadow-sm shadow-slate-300/60"
          >
            <Database className="w-4 h-4 text-white" />
          </div>
          {sideOpen && (
            <div className="min-w-0">
              <span className={cn('font-extrabold text-[13px] tracking-tight block truncate', titleClass)}>Tally Extractor</span>
              <span className={cn('text-[9px] font-medium', subtitleClass)}>Workspace Navigation</span>
            </div>
          )}
        </div>

        <div className={cn('relative mx-3 h-px', dividerClass)} />

        {sideOpen ? (
          <div className="relative px-2.5 py-2">
            <div>
              <label className={cn('block text-[9px] uppercase tracking-wider mb-1 font-bold', sectionLabelClass)}>
                Quick Jump (Ctrl+K)
              </label>
              <div className="h-8 rounded-lg border border-slate-200 bg-slate-50 flex items-center gap-1.5 px-2">
                <Search className="w-3.5 h-3.5 text-slate-500" />
                <input
                  ref={quickInputRef}
                  value={quickQuery}
                  onChange={(e) => setQuickQuery(e.target.value)}
                  onKeyDown={onQuickKeyDown}
                  placeholder="Type and Enter"
                  className="flex-1 bg-transparent text-[11px] outline-none placeholder:text-[10px] text-slate-700 placeholder:text-slate-400"
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="relative px-2 py-2">
            <button
              onClick={() => {
                setSideOpen(true);
                setTimeout(() => {
                  quickInputRef.current?.focus();
                  quickInputRef.current?.select();
                }, 0);
              }}
              className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 flex items-center justify-center"
              title="Open quick jump"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className={cn('relative mx-3 h-px', dividerClass)} />

        <nav className="relative flex-1 overflow-y-auto py-1.5 px-2 scrollbar-thin">
          {quickQuery.trim() ? (
            <>
              {sideOpen && (
                <p className={cn('px-2 py-1 text-[10px] uppercase tracking-[0.12em] font-semibold', sectionLabelClass)}>
                  Quick Results ({quickItems.length})
                </p>
              )}
              {quickItems.length === 0 ? (
                <div className="px-2 py-3 text-[11px] text-slate-500">No matching pages</div>
              ) : (
                quickItems.map((item) => renderNavItem(item, true, item.sectionLabel, 'quick-'))
              )}
            </>
          ) : (
            <>
              {showDashboard && <div className="mb-1.5">{renderNavItem(dashboardItem, false, '', 'dash-')}</div>}

              {visibleSections.map((section) => {
                const collapsed = !!collapsedSections[section.key];
                return (
                  <div key={section.key} className="mb-2">
                    {sideOpen && (
                      <button
                        onClick={() => toggleSection(section.key)}
                        className={cn(
                          'w-full px-2 py-1 flex items-center justify-between text-[10px] uppercase tracking-[0.12em] font-semibold rounded-md',
                          sectionLabelClass,
                          'hover:bg-slate-100'
                        )}
                      >
                        <span>{section.label}</span>
                        {collapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>
                    )}
                    {!collapsed && section.items.map((item) => renderNavItem(item, false, '', `${section.key}-`))}
                  </div>
                );
              })}
            </>
          )}
        </nav>

        <div className={cn('relative mx-3 h-px', dividerClass)} />
        <div className="relative px-2 py-2">
          <button
            onClick={onLogout}
            className={cn(
              'flex items-center gap-2 w-full px-2 py-[6px] rounded-xl transition-all text-[12px] font-medium',
              signOutClass,
              !sideOpen && 'justify-center'
            )}
          >
            <div className="w-6 h-6 rounded-lg flex items-center justify-center flex-shrink-0 bg-slate-200">
              <LogOut className="w-3 h-3" />
            </div>
            {sideOpen && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col overflow-hidden">
        <header className="h-[52px] bg-white border-b border-slate-200/80 flex items-center px-3 gap-2 flex-shrink-0 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
          <button onClick={() => setSideOpen(!sideOpen)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 transition-colors">
            {sideOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>

          <div className="flex-1" />

          <div className="flex items-center gap-2">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">WS</span>
            <select
              value={selectedWorkspaceId ?? ''}
              onChange={(e) => setSelectedWorkspaceId(e.target.value ? Number(e.target.value) : null)}
              className="h-7 min-w-[140px] px-2 rounded-md border border-slate-200 text-[11px] bg-slate-50 focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-400 transition"
              disabled={workspaceLoading || workspaces.length === 0}
            >
              {workspaces.length === 0 ? (
                <option value="">{workspaceLoading ? 'Loading...' : 'No workspaces'}</option>
              ) : workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            {canManageWorkspaces && (
              <button
                onClick={onCreateWorkspace}
                className="h-7 w-7 rounded-md bg-primary-600 text-white hover:bg-primary-700 transition flex items-center justify-center shadow-sm"
                title="New Workspace"
              >
                <Plus className="w-3 h-3" />
              </button>
            )}

            <div className="w-px h-5 bg-slate-200" />

            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Entity</span>
            <select
              value={selectedReportingEntityId ?? ''}
              onChange={(e) => setSelectedReportingEntityId(e.target.value ? Number(e.target.value) : null)}
              className="h-7 min-w-[160px] px-2 rounded-md border border-slate-200 text-[11px] bg-slate-50 focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-400 transition"
              disabled={companyLoading || reportingEntities.length === 0}
            >
              {reportingEntities.length === 0 ? (
                <option value="">{companyLoading ? 'Loading...' : 'No entities'}</option>
              ) : reportingEntities.map((entity) => (
                <option key={entity.id} value={entity.id}>
                  {entity.name}
                  {entity.company_count > 1 ? ` (${entity.company_count} branches)` : ''}
                </option>
              ))}
            </select>

            {shouldShowBranchDropdown && (
              <>
                <div className="w-px h-5 bg-slate-200" />
                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Branch</span>
                <select
                  value={selectedBranchCompanyId ?? ''}
                  onChange={(e) => setSelectedBranchCompanyId(e.target.value ? Number(e.target.value) : null)}
                  className="h-7 min-w-[160px] px-2 rounded-md border border-slate-200 text-[11px] bg-slate-50 focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-400 transition"
                >
                  <option value="">All branches</option>
                  {selectedReportingEntity.members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {(member.branch_name || member.display_name || member.tally_company_name) + (member.branch_code ? ` (${member.branch_code})` : '')}
                    </option>
                  ))}
                </select>
              </>
            )}

            <div className="w-px h-5 bg-slate-200" />

            <div className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200">
              <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              <span className="text-[9px] font-semibold text-emerald-700">Connected to PostgreSQL</span>
            </div>

            <div className="h-7 px-2 rounded-md bg-slate-50 border border-slate-200 text-[11px] text-slate-600 flex items-center gap-1.5">
              <UserCircle2 className="w-3.5 h-3.5 text-slate-500" />
              <div className="w-5 h-5 rounded-full bg-primary-600 text-white flex items-center justify-center text-[8px] font-bold">{initials}</div>
              <span className="max-w-[70px] truncate font-medium">{user?.full_name}</span>
            </div>
          </div>
        </header>

        <AppTabBar
          tabs={tabs}
          activePath={location.pathname}
          onSelect={(p) => navigate(p)}
          onClose={closeTab}
        />

        <main className="flex-1 overflow-auto p-4 scrollbar-light">
          <div key={entityViewKey} className="animate-fade-up">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}

