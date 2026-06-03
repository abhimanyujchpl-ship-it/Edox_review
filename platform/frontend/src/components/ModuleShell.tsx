import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { CircleUserRound, LogOut, Mail, Menu, Phone } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import api from "../lib/api";
import LicenseStatusBanner from "./LicenseStatusBanner";
import { type AccessibleLicense, useAuth } from "../contexts/AuthContext";
import { canAccessModule } from "../lib/permissions";
import { cn } from "../lib/utils";

type Company = {
  id: number;
  display_name: string;
  tally_company_name: string;
  is_active: boolean;
};

type Book = {
  id: number;
  entity_id: number;
  book_name: string;
  tally_company_name: string | null;
  is_primary: boolean;
  is_active: boolean;
};

export type SecondaryNavLinkItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  type?: "link";
  matchChildren?: boolean;
  children?: SecondaryNavItem[];
};

export type SecondaryNavDividerItem = {
  type: "divider";
  key: string;
};

export type SecondaryNavGroupItem = {
  type: "group";
  key: string;
  label: string;
  children: SecondaryNavItem[];
};

export type SecondaryNavItem = SecondaryNavLinkItem | SecondaryNavDividerItem | SecondaryNavGroupItem;

export type PrimaryNavItem = {
  key: string;
  label: string;
  icon: LucideIcon;
  compactLabel?: string | null;
  items: SecondaryNavItem[];
};

export type ModuleOption = {
  key: string;
  label: string;
  to: string;
  icon: LucideIcon;
};

type ModuleShellProps = {
  appTitle: string;
  appSubtitle: string;
  moduleLabel: string;
  appIcon: LucideIcon;
  primaryItems: PrimaryNavItem[];
  moduleOptions: ModuleOption[];
  showCompanySelector?: boolean;
  headerAddon?: ReactNode;
  secondaryNavMode?: "default" | "hidden";
  showBookSelector?: boolean;
  preserveSearchParams?: boolean;
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_BOOK_EVENT = "selected-book-id-change";
const ENTITIES_UPDATED_EVENT = "entities-updated";
const SECONDARY_NAV_MODE_PREFIX = "secondary-nav-mode";

function getStoredCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getStoredBookId(): number | null {
  const raw = localStorage.getItem(SELECTED_BOOK_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function pathMatches(pathname: string, to: string) {
  return pathname === to || pathname.startsWith(`${to}/`);
}

function pathEquals(pathname: string, to: string) {
  const norm = (value: string) => (value.length > 1 ? value.replace(/\/+$/, "") : value);
  return norm(pathname) === norm(to);
}

function forEachSecondaryLink(items: SecondaryNavItem[], iteratee: (item: SecondaryNavLinkItem) => void) {
  for (const item of items) {
    if (item.type === "divider") continue;
    if (item.type === "group") {
      forEachSecondaryLink(item.children, iteratee);
      continue;
    }
    iteratee(item);
    if (item.children?.length) {
      forEachSecondaryLink(item.children, iteratee);
    }
  }
}

function findFirstSecondaryLink(items: SecondaryNavItem[]): SecondaryNavLinkItem | null {
  let first: SecondaryNavLinkItem | null = null;
  forEachSecondaryLink(items, (item) => {
    if (!first) first = item;
  });
  return first;
}

function getBestMatchingPrimary(pathname: string, primaryItems: PrimaryNavItem[]): PrimaryNavItem | null {
  let bestPrimary: PrimaryNavItem | null = null;
  let bestScore = -1;

  for (const primary of primaryItems) {
    forEachSecondaryLink(primary.items, (item) => {
      if (!pathMatches(pathname, item.to)) return;
      const score = item.to.length;
      if (score > bestScore) {
        bestScore = score;
        bestPrimary = primary;
      }
    });
  }

  return bestPrimary;
}

function secondaryNavModeKey(userId?: number) {
  return `${SECONDARY_NAV_MODE_PREFIX}:${userId ?? "anonymous"}`;
}

function readSecondaryPinnedPreference(userId?: number) {
  const stored = localStorage.getItem(secondaryNavModeKey(userId));
  if (stored === "hover") return false;
  return true;
}

export default function ModuleShell({
  appTitle,
  appSubtitle,
  moduleLabel,
  appIcon: AppIcon,
  primaryItems,
  moduleOptions,
  showCompanySelector = false,
  headerAddon = null,
  secondaryNavMode = "default",
  showBookSelector = false,
  preserveSearchParams = false,
}: ModuleShellProps) {
  const { user, logout, selectedLicenseId, setSelectedLicenseId } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [activePrimaryKey, setActivePrimaryKey] = useState(primaryItems[0]?.key || "");
  const [secondaryPinned, setSecondaryPinned] = useState(true);
  const [hoverPrimaryKey, setHoverPrimaryKey] = useState<string | null>(null);
  const [hoverFlyoutTop, setHoverFlyoutTop] = useState(64);
  const [hoverFlyoutArrowTop, setHoverFlyoutArrowTop] = useState(26);

  const [moduleMenuOpen, setModuleMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const [loadingCompanies, setLoadingCompanies] = useState(true);
  const [loadingBooks, setLoadingBooks] = useState(false);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(getStoredCompanyId());
  const [selectedBookId, setSelectedBookId] = useState<number | null>(getStoredBookId());
  const isGstComplianceRoute = location.pathname.startsWith("/module/compliance/gst");
  const isTdsComplianceRoute = location.pathname.startsWith("/module/compliance/tds");
  const shouldShowBookSelector = showCompanySelector && showBookSelector;

  const moduleMenuRef = useRef<HTMLDivElement | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const primaryPanelRef = useRef<HTMLDivElement | null>(null);

  const activePrimary = useMemo(
    () => primaryItems.find((item) => item.key === activePrimaryKey) || primaryItems[0],
    [activePrimaryKey, primaryItems]
  );

  const hoverPrimary = useMemo(
    () => primaryItems.find((item) => item.key === hoverPrimaryKey) || null,
    [hoverPrimaryKey, primaryItems]
  );

  const selectedCompany = useMemo(
    () => companies.find((company) => company.id === selectedCompanyId) || null,
    [companies, selectedCompanyId]
  );
  const selectedCompanyIsAvailable = useMemo(
    () => !selectedCompanyId || companies.some((company) => company.id === selectedCompanyId),
    [companies, selectedCompanyId]
  );
  const selectedBook = useMemo(
    () => books.find((book) => book.id === selectedBookId) || null,
    [books, selectedBookId]
  );

  const accessibleLicenses = useMemo<AccessibleLicense[]>(
    () => user?.accessible_licenses || [],
    [user?.accessible_licenses]
  );

  const selectedLicense = useMemo(() => {
    if (accessibleLicenses.length === 0) return null;
    if (selectedLicenseId) {
      return accessibleLicenses.find((item) => item.id === selectedLicenseId) || accessibleLicenses[0];
    }
    return accessibleLicenses[0];
  }, [accessibleLicenses, selectedLicenseId]);

  const licenseName = selectedLicense?.license_name || user?.primary_license_name || "-";
  const baseAppTitle = useMemo(() => String(appTitle || "").trim(), [appTitle]);
  const topModuleTitle = useMemo(() => String(moduleLabel || "").trim(), [moduleLabel]);
  const contextualAppTitle = useMemo(() => {
    if (!topModuleTitle) return baseAppTitle;
    return `${baseAppTitle} - ${topModuleTitle}`;
  }, [baseAppTitle, topModuleTitle]);

  const visibleModuleOptions = useMemo(
    () => moduleOptions.filter((option) => canAccessModule(user, option.key)),
    [moduleOptions, user]
  );

  function mergeSearchIntoPath(path: string) {
    if (!preserveSearchParams || !location.search) return path;
    const [pathWithQuery, hash = ""] = path.split("#");
    const [pathname, query = ""] = pathWithQuery.split("?");
    const currentParams = new URLSearchParams(location.search);
    const nextParams = new URLSearchParams(query);
    currentParams.forEach((value, key) => {
      if (!nextParams.has(key)) {
        nextParams.set(key, value);
      }
    });
    const mergedQuery = nextParams.toString();
    const resolvedPath = `${pathname}${mergedQuery ? `?${mergedQuery}` : ""}`;
    return hash ? `${resolvedPath}#${hash}` : resolvedPath;
  }

  useEffect(() => {
    setSecondaryPinned(readSecondaryPinnedPreference(user?.id));
  }, [user?.id]);

  useEffect(() => {
    document.title = contextualAppTitle;
    return () => {
      document.title = appTitle;
    };
  }, [appTitle, contextualAppTitle]);

  useEffect(() => {
    localStorage.setItem(secondaryNavModeKey(user?.id), secondaryPinned ? "pinned" : "hover");
  }, [secondaryPinned, user?.id]);

  useEffect(() => {
    const matched = getBestMatchingPrimary(location.pathname, primaryItems);
    if (matched && matched.key !== activePrimaryKey) {
      setActivePrimaryKey(matched.key);
    }
  }, [activePrimaryKey, location.pathname, primaryItems]);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (moduleMenuRef.current && !moduleMenuRef.current.contains(event.target as Node)) {
        setModuleMenuOpen(false);
      }
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    }
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, []);

  async function loadGstEntitiesFallback(currentSelection: number | null): Promise<boolean> {
    try {
      const response = await api.get("/compliance/gst/platform/entities");
      const rawEntities = response?.data?.data?.entities;
      const mapped: Company[] = Array.isArray(rawEntities)
        ? rawEntities
            .map((entity: Record<string, unknown>) => {
              const id = Number(entity?.id);
              if (!Number.isInteger(id) || id <= 0) return null;
              const name =
                String(entity?.name || entity?.display_name || entity?.trade_name || entity?.gstin || "").trim() ||
                `Entity ${id}`;
              return {
                id,
                display_name: name,
                tally_company_name: name,
                is_active: entity?.is_active !== false,
              } as Company;
            })
            .filter((item): item is Company => Boolean(item))
        : [];

      if (mapped.length === 0) {
        return false;
      }

      setCompanies(mapped);
      const exists = currentSelection ? mapped.some((company) => company.id === currentSelection) : false;
      if (!exists) {
        const active = mapped.find((company) => company.is_active);
        const fallback = active?.id || mapped[0]?.id || null;
        setSelectedCompanyId(fallback);
      }
      return true;
    } catch {
      return false;
    }
  }

  async function loadCompanies() {
    if (!showCompanySelector) return;
    setLoadingCompanies(true);
    try {
      const response = await api.get<Company[]>("/companies");
      const list = response.data || [];
      if (list.length === 0 && isGstComplianceRoute) {
        const fallbackLoaded = await loadGstEntitiesFallback(selectedCompanyId);
        if (fallbackLoaded) {
          return;
        }
      }

      setCompanies(list);

      const current = selectedCompanyId;
      const exists = current ? list.some((company) => company.id === current) : false;
      if (!exists) {
        const active = list.find((company) => company.is_active);
        const fallback = active?.id || list[0]?.id || null;
        setSelectedCompanyId(fallback);
      }
    } catch {
      if (isGstComplianceRoute) {
        const fallbackLoaded = await loadGstEntitiesFallback(selectedCompanyId);
        if (fallbackLoaded) {
          return;
        }
      }
      setCompanies([]);
      setSelectedCompanyId(null);
    } finally {
      setLoadingCompanies(false);
    }
  }

  async function loadBooks(entityId: number | null) {
    if (!shouldShowBookSelector) return;
    if (!entityId) {
      setBooks([]);
      setSelectedBookId(null);
      return;
    }
    setLoadingBooks(true);
    try {
      const response = await api.get<Book[]>(`/companies/${entityId}/books`);
      const list = (response.data || []).filter((book) => book.is_active);
      setBooks(list);
      const storedBookId = getStoredBookId();
      const fallbackBookId = list.find((book) => book.is_primary)?.id || list[0]?.id || null;
      const nextBookId = storedBookId && list.some((book) => book.id === storedBookId) ? storedBookId : fallbackBookId;
      setSelectedBookId(nextBookId);
    } catch {
      setBooks([]);
      setSelectedBookId(null);
    } finally {
      setLoadingBooks(false);
    }
  }

  useEffect(() => {
    loadCompanies();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showCompanySelector, selectedLicenseId, isGstComplianceRoute]);

  useEffect(() => {
    if (!showCompanySelector) return;
    function onEntitiesUpdated() {
      loadCompanies();
    }
    window.addEventListener(ENTITIES_UPDATED_EVENT, onEntitiesUpdated);
    return () => window.removeEventListener(ENTITIES_UPDATED_EVENT, onEntitiesUpdated);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showCompanySelector]);

  useEffect(() => {
    if (!showCompanySelector) return;
    const syncFromStorage = () => {
      setSelectedCompanyId(getStoredCompanyId());
      if (shouldShowBookSelector) {
        setSelectedBookId(getStoredBookId());
      }
    };
    const onSelectedCompanyChange = (event: Event) => {
      const payload = (event as CustomEvent<{ companyId?: number | null }>).detail;
      if (payload && typeof payload.companyId === "number") {
        setSelectedCompanyId(payload.companyId);
        return;
      }
      if (payload && payload.companyId === null) {
        setSelectedCompanyId(null);
        return;
      }
      syncFromStorage();
    };
    const onSelectedBookChange = (event: Event) => {
      if (!shouldShowBookSelector) return;
      const payload = (event as CustomEvent<{ bookId?: number | null }>).detail;
      if (payload && typeof payload.bookId === "number") {
        setSelectedBookId(payload.bookId);
        return;
      }
      if (payload && payload.bookId === null) {
        setSelectedBookId(null);
        return;
      }
      syncFromStorage();
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChange as EventListener);
    window.addEventListener("storage", syncFromStorage);
    window.addEventListener("focus", syncFromStorage);
    if (shouldShowBookSelector) {
      window.addEventListener(SELECTED_BOOK_EVENT, onSelectedBookChange as EventListener);
    }
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChange as EventListener);
      window.removeEventListener("storage", syncFromStorage);
      window.removeEventListener("focus", syncFromStorage);
      if (shouldShowBookSelector) {
        window.removeEventListener(SELECTED_BOOK_EVENT, onSelectedBookChange as EventListener);
      }
    };
  }, [showCompanySelector, shouldShowBookSelector]);

  useEffect(() => {
    if (!shouldShowBookSelector) return;
    if (loadingCompanies) return;
    if (!selectedCompanyIsAvailable) {
      setBooks([]);
      setSelectedBookId(null);
      return;
    }
    loadBooks(selectedCompanyId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCompanyId, shouldShowBookSelector, loadingCompanies, selectedCompanyIsAvailable]);

  useEffect(() => {
    if (!shouldShowBookSelector) return;
    if (selectedBookId) {
      localStorage.setItem(SELECTED_BOOK_KEY, String(selectedBookId));
      window.dispatchEvent(new CustomEvent(SELECTED_BOOK_EVENT, { detail: { bookId: selectedBookId } }));
      return;
    }
    localStorage.removeItem(SELECTED_BOOK_KEY);
    window.dispatchEvent(new CustomEvent(SELECTED_BOOK_EVENT, { detail: { bookId: null } }));
  }, [selectedBookId, shouldShowBookSelector]);

  useEffect(() => {
    if (!showCompanySelector) return;
    if (selectedCompanyId) {
      localStorage.setItem(SELECTED_COMPANY_KEY, String(selectedCompanyId));
      window.dispatchEvent(new CustomEvent(SELECTED_COMPANY_EVENT, { detail: { companyId: selectedCompanyId } }));
      return;
    }
    localStorage.removeItem(SELECTED_COMPANY_KEY);
    window.dispatchEvent(new CustomEvent(SELECTED_COMPANY_EVENT, { detail: { companyId: null } }));
  }, [selectedCompanyId, showCompanySelector]);

  function handlePrimaryClick(item: PrimaryNavItem) {
    setActivePrimaryKey(item.key);
    let currentInPrimary = false;
    forEachSecondaryLink(item.items, (sub) => {
      if (currentInPrimary) return;
      if (pathMatches(location.pathname, sub.to)) {
        currentInPrimary = true;
      }
    });
    const firstNavigable = findFirstSecondaryLink(item.items);
    if (!currentInPrimary && firstNavigable) {
      navigate(mergeSearchIntoPath(firstNavigable.to));
    }
  }

  function handlePrimaryHover(itemKey: string, target: HTMLButtonElement) {
    if (secondaryPinned || secondaryNavMode === "hidden") return;
    setHoverPrimaryKey(itemKey);
    if (!primaryPanelRef.current) return;
    const panelRect = primaryPanelRef.current.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const nextTop = Math.max(56, targetRect.top - panelRect.top - 10);
    const targetCenter = targetRect.top - panelRect.top + targetRect.height / 2;
    setHoverFlyoutTop(nextTop);
    setHoverFlyoutArrowTop(Math.max(16, targetCenter - nextTop - 7));
  }

  function renderSecondaryNav(items: SecondaryNavItem[], compact = false, level = 0) {
    return items.map((item) => {
      if (item.type === "divider") {
        return (
          <div
            key={item.key}
            role="separator"
            className={cn(
              "my-2 border-t border-slate-200/80",
              compact ? "mx-2.5" : "mx-1.5",
              level > 0 && (compact ? "ml-6" : "ml-6")
            )}
          />
        );
      }

      if (item.type === "group") {
        return (
          <div key={item.key} className={level > 0 ? (compact ? "ml-3" : "ml-4") : ""}>
            <div
              className={cn(
                "mb-1 mt-1 px-2.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400",
                compact && "px-2 text-[9px]"
              )}
            >
              {item.label}
            </div>
            {renderSecondaryNav(item.children, compact, level + 1)}
          </div>
        );
      }

      const isActive = item.matchChildren ? pathMatches(location.pathname, item.to) : pathEquals(location.pathname, item.to);
      const showChildren = Array.isArray(item.children) && item.children.length > 0 && pathMatches(location.pathname, item.to);
      const targetTo = mergeSearchIntoPath(item.to);
      return (
        <div key={item.to}>
          <NavLink to={targetTo} onClick={() => setHoverPrimaryKey(null)}>
            <div
              className={cn(
                "mb-1.5 transition-colors flex items-center",
                compact ? "h-8 px-2.5 gap-2 rounded-full" : "h-9 px-2.5 gap-2.5 rounded-lg",
                level > 0 && (compact ? "ml-3" : "ml-4"),
                compact && isActive && "bg-slate-200 text-slate-900",
                compact && !isActive && "text-slate-700 hover:bg-slate-200/70 hover:text-slate-900",
                !compact && isActive && "bg-slate-900 text-white",
                !compact && !isActive && "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              )}
              title={item.label}
            >
              <item.icon className="w-4 h-4 flex-shrink-0" />
              <span className={cn("text-xs font-medium whitespace-nowrap", compact && "text-[11px]")}>{item.label}</span>
            </div>
          </NavLink>
          {showChildren ? renderSecondaryNav(item.children || [], compact, level + 1) : null}
        </div>
      );
    });
  }

  const showSecondaryAside = secondaryNavMode !== "hidden" && secondaryPinned;
  const showHoverFlyout = secondaryNavMode !== "hidden" && !secondaryPinned && !!hoverPrimary;

  return (
    <div className="flex h-screen overflow-hidden bg-slate-100">
      <aside
        ref={primaryPanelRef}
        className="w-[64px] border-r border-slate-200 bg-white flex flex-col relative"
        onMouseLeave={() => !secondaryPinned && setHoverPrimaryKey(null)}
      >
        <div className="h-14 border-b border-slate-100 px-1 flex items-center justify-center">
          {secondaryNavMode === "hidden" ? (
            <div className="h-8 w-8" />
          ) : (
            <button
              onClick={() => setSecondaryPinned((pin) => !pin)}
              className="h-8 w-8 rounded-lg text-slate-500 hover:bg-slate-100"
              title={secondaryPinned ? "Switch to Hover Expand" : "Switch to Always Expand"}
            >
              <Menu className="w-4 h-4 mx-auto" />
            </button>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto p-1.5">
          {primaryItems.map((item) => {
            const compactLabel = item.compactLabel === undefined ? item.label : item.compactLabel;
            return (
              <button
                key={item.key}
                onClick={() => handlePrimaryClick(item)}
                onMouseEnter={(event) => handlePrimaryHover(item.key, event.currentTarget)}
                className={cn(
                  "w-full mb-1.5 h-12 rounded-lg px-1 flex flex-col items-center justify-center transition-colors text-center",
                  compactLabel ? "gap-0.5" : "gap-0",
                  activePrimary?.key === item.key
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                )}
                title={item.label}
              >
                <item.icon className="w-3.5 h-3.5 flex-shrink-0" />
                {compactLabel ? (
                  <span className="text-[9px] font-medium leading-none max-w-[52px] truncate">{compactLabel}</span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="p-1.5 border-t border-slate-100">
          <button
            onClick={() => {
              logout();
              navigate("/login");
            }}
            className="w-full h-11 rounded-lg px-1 text-slate-600 hover:bg-red-50 hover:text-red-600 transition-colors flex flex-col items-center justify-center gap-0.5 text-center"
            title="Sign Out"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="text-[9px] font-medium">Sign Out</span>
          </button>
        </div>

        {showHoverFlyout && hoverPrimary && (
          <div
            className="absolute left-[calc(100%+8px)] w-64 bg-slate-50 border border-slate-200 rounded-3xl shadow-xl z-40 p-3 max-h-[70vh] overflow-y-auto"
            style={{ top: hoverFlyoutTop }}
            onMouseEnter={() => setHoverPrimaryKey(hoverPrimary.key)}
            onMouseLeave={() => setHoverPrimaryKey(null)}
          >
            <div
              className="absolute -left-[7px] w-3.5 h-3.5 rotate-45 bg-slate-50 border-l border-t border-slate-200"
              style={{ top: hoverFlyoutArrowTop }}
            />
            <p className="px-1 py-1 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
              {hoverPrimary.label}
            </p>
            <div className="mt-1.5">{renderSecondaryNav(hoverPrimary.items, true)}</div>
          </div>
        )}
      </aside>

      {showSecondaryAside && (
        <aside className="w-60 border-r border-slate-200 bg-white flex flex-col">
          <div className="h-14 border-b border-slate-100 px-3 flex items-center">
            <div>
              <p className="text-sm font-bold text-slate-900 whitespace-nowrap">{moduleLabel}</p>
              <p className="text-[10px] text-slate-500 whitespace-nowrap">{activePrimary?.label || appSubtitle}</p>
            </div>
          </div>
          <nav className="flex-1 overflow-y-auto p-2">{renderSecondaryNav(activePrimary?.items || [])}</nav>
        </aside>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 border-b border-slate-200 bg-white px-3 flex items-center gap-2">
          <div className="text-xs text-slate-500 flex items-center">
            <span className="leading-none">{baseAppTitle}</span>
            {topModuleTitle ? (
              <>
                <span className="inline-flex h-3 w-3 items-center justify-center leading-none text-slate-400">&middot;</span>
                <span className="leading-none">{topModuleTitle}</span>
              </>
            ) : null}
          </div>

          <div className="ml-auto flex items-center gap-2">
            {headerAddon}

            {shouldShowBookSelector && books.length > 1 && (
              <select
                value={selectedBookId ?? ""}
                onChange={(event) => setSelectedBookId(event.target.value ? Number(event.target.value) : null)}
                className="h-8 min-w-[280px] px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                disabled={!selectedCompanyId || loadingBooks}
                title={selectedBook?.book_name || selectedBook?.tally_company_name || ""}
              >
                {books.map((book) => (
                  <option key={book.id} value={book.id}>
                    {book.book_name}
                    {book.tally_company_name ? ` (${book.tally_company_name})` : ""}
                  </option>
                ))}
              </select>
            )}

            {showCompanySelector && (
              <select
                value={selectedCompanyId ?? ""}
                onChange={(event) => setSelectedCompanyId(event.target.value ? Number(event.target.value) : null)}
                className="h-8 min-w-[280px] px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                disabled={loadingCompanies || companies.length === 0}
                title={selectedCompany?.display_name || selectedCompany?.tally_company_name}
              >
                {companies.length === 0 ? (
                  <option value="">{loadingCompanies ? "Loading entities..." : "No entities"}</option>
                ) : (
                  companies.map((company) => (
                    <option key={company.id} value={company.id}>
                      {company.display_name || company.tally_company_name}
                    </option>
                  ))
                )}
              </select>
            )}

            <div className="relative" ref={moduleMenuRef}>
              <button
                onClick={() => {
                  setModuleMenuOpen((open) => !open);
                  setProfileMenuOpen(false);
                }}
                className="h-8 px-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center gap-2"
                title="Top-Level Modules"
              >
                <AppIcon className="w-4 h-4" />
              </button>
              {moduleMenuOpen && (
                <div className="absolute z-50 right-0 mt-2 w-56 bg-white border border-slate-200 rounded-xl shadow-lg p-1.5">
                  <button
                    onClick={() => {
                      setModuleMenuOpen(false);
                      navigate("/");
                    }}
                    className="w-full rounded-lg px-2.5 py-2 text-left text-xs text-slate-600 hover:bg-slate-100"
                  >
                    Top-Level Modules
                  </button>
                  {visibleModuleOptions.map((option) => (
                    <button
                      key={option.key}
                      onClick={() => {
                        setModuleMenuOpen(false);
                        navigate(option.to);
                      }}
                      className="w-full rounded-lg px-2.5 py-2 text-left text-xs text-slate-600 hover:bg-slate-100 flex items-center gap-2"
                    >
                      <option.icon className="w-3.5 h-3.5" />
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="relative" ref={profileMenuRef}>
              <button
                onClick={() => {
                  setProfileMenuOpen((open) => !open);
                  setModuleMenuOpen(false);
                }}
                className="h-8 w-8 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center justify-center"
                title="Profile"
              >
                <CircleUserRound className="w-4 h-4" />
              </button>
              {profileMenuOpen && (
                <div className="absolute z-50 right-0 mt-2 w-72 bg-white border border-slate-200 rounded-xl shadow-lg p-3">
                  <p className="text-xs font-semibold text-slate-800">{user?.full_name || user?.username || "User"}</p>
                  <div className="mt-2 space-y-1.5 text-[11px] text-slate-600">
                    <p className="flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5" />
                      {user?.email || "-"}
                    </p>
                    <p className="flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5" />
                      {user?.phone || "Not set"}
                    </p>
                    {accessibleLicenses.length > 1 ? (
                      <div className="space-y-1">
                        <p className="text-[10px] uppercase tracking-wide text-slate-400">Current License</p>
                        <select
                          value={selectedLicense?.id ?? ""}
                          onChange={(event) => setSelectedLicenseId(event.target.value ? Number(event.target.value) : null)}
                          className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                        >
                          {accessibleLicenses.map((license) => (
                            <option key={license.id} value={license.id}>
                              {license.license_name}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <p>License: {licenseName || "-"}</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main
          className={cn(
            "flex-1 min-w-0 overflow-auto p-4 scrollbar-light",
            isTdsComplianceRoute
              ? "bg-[linear-gradient(270deg,#ecfdf5_0%,#eff6ff_45%,#fff7ed_100%)]"
              : ""
          )}
        >
          <LicenseStatusBanner />
          <div className="module-page-outlet w-full min-w-0 animate-fade-up">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
