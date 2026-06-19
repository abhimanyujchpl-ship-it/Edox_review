import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { CircleUserRound, LogOut, Mail, Menu, Phone, ShieldCheck, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import api from "../lib/api";
import { getNavigationMatch } from "../config/navigationRegistry";
import LicenseStatusBanner from "./LicenseStatusBanner";
import EdoxPageHeader from "./EdoxPageHeader";
import SearchableSelect from "./SearchableSelect";
import { type AccessibleLicense, useAuth } from "../contexts/AuthContext";
import { canAccessModule } from "../lib/permissions";
import { cn } from "../lib/utils";
import NotificationBell from "./NotificationBell";

type Company = {
  id: number;
  display_name: string;
  tally_company_name: string;
  is_active: boolean;
};

type EntityGstin = {
  id: number;
  entity_id: number;
  gstin: string;
  state_code: string | null;
  state_name: string | null;
  e_invoice_applicable: boolean;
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
  showGstinSelector?: boolean;
  preserveSearchParams?: boolean;
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_ENTITY_GSTIN_KEY = "selected_entity_gstin_id";
const SELECTED_ENTITY_GSTIN_COMPANY_KEY = "selected_entity_gstin_company_id";
const SELECTED_ENTITY_GSTIN_VALIDATION_KEY = "selected_entity_gstin_validated";
const SELECTED_ENTITY_GSTIN_META_KEY = "selected_entity_gstin_meta";
const SELECTED_ENTITY_GSTIN_EVENT = "selected-entity-gstin-id-change";
const SELECTED_COMPANY_NAME_KEY = "selected_company_name";
const SELECTED_ENTITY_NAME_KEY = "selected_entity_name";
const SELECTED_COMPANY_NAME_CAMEL_KEY = "selectedCompanyName";
const SELECTED_ENTITY_NAME_CAMEL_KEY = "selectedEntityName";
const SELECTED_BOOK_KEY = "selected_book_id";
const SELECTED_BOOK_EVENT = "selected-book-id-change";
const ENTITIES_UPDATED_EVENT = "entities-updated";
const SECONDARY_NAV_MODE_PREFIX = "secondary-nav-mode";

function parseStoredPositiveInt(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getStoredCompanyId(): number | null {
  return parseStoredPositiveInt(localStorage.getItem(SELECTED_COMPANY_KEY));
}

function entityGstinScopedKey(companyId: number) {
  return `${SELECTED_ENTITY_GSTIN_KEY}:${companyId}`;
}

function entityGstinValidationValue(companyId: number, gstinId: number) {
  return `${companyId}:${gstinId}`;
}

function clearCurrentEntityGstinStorage() {
  localStorage.removeItem(SELECTED_ENTITY_GSTIN_KEY);
  localStorage.removeItem(SELECTED_ENTITY_GSTIN_COMPANY_KEY);
  localStorage.removeItem(SELECTED_ENTITY_GSTIN_VALIDATION_KEY);
  localStorage.removeItem(SELECTED_ENTITY_GSTIN_META_KEY);
}

function getStoredEntityGstinId(companyId: number | null): number | null {
  if (companyId) {
    const scoped = parseStoredPositiveInt(localStorage.getItem(entityGstinScopedKey(companyId)));
    if (scoped) return scoped;

    const selectedCompanyId = parseStoredPositiveInt(localStorage.getItem(SELECTED_ENTITY_GSTIN_COMPANY_KEY));
    if (selectedCompanyId !== companyId) return null;
  }
  return parseStoredPositiveInt(localStorage.getItem(SELECTED_ENTITY_GSTIN_KEY));
}

function getStoredBookId(): number | null {
  return parseStoredPositiveInt(localStorage.getItem(SELECTED_BOOK_KEY));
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

function getBestMatchingSecondary(pathname: string, primaryItems: PrimaryNavItem[]): SecondaryNavLinkItem | null {
  let bestSecondary: SecondaryNavLinkItem | null = null;
  let bestScore = -1;

  function visit(items: SecondaryNavItem[]) {
    for (const item of items) {
      if (item.type === "divider") continue;
      if (item.type === "group") {
        visit(item.children);
        continue;
      }
      const matches = item.matchChildren ? pathMatches(pathname, item.to) : pathEquals(pathname, item.to);
      if (matches && item.to.length > bestScore) {
        bestSecondary = item;
        bestScore = item.to.length;
      }
      if (item.children?.length) {
        visit(item.children);
      }
    }
  }

  for (const primary of primaryItems) {
    visit(primary.items);
  }

  return bestSecondary;
}

function secondaryNavModeKey(userId?: number) {
  return `${SECONDARY_NAV_MODE_PREFIX}:${userId ?? "anonymous"}`;
}

function readSecondaryPinnedPreference(userId?: number) {
  const stored = localStorage.getItem(secondaryNavModeKey(userId));
  if (stored === "hover") return false;
  return true;
}

function gstinStateCode(row: EntityGstin): string {
  const explicit = String(row.state_code || "").trim();
  if (explicit) return explicit;
  return String(row.gstin || "").trim().slice(0, 2);
}

function formatGstinLabel(company: Company | null, row: EntityGstin): string {
  const companyName = String(company?.display_name || company?.tally_company_name || "").trim();
  const stateCode = gstinStateCode(row);
  const gstin = String(row.gstin || "").trim().toUpperCase();
  const prefix = companyName ? `${companyName}${stateCode ? ` (${stateCode})` : ""}` : stateCode ? `GSTIN (${stateCode})` : "GSTIN";
  return `${prefix} - ${gstin}`;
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
  showGstinSelector = false,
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
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [loadingCompanies, setLoadingCompanies] = useState(true);
  const [loadingBooks, setLoadingBooks] = useState(false);
  const [loadingGstins, setLoadingGstins] = useState(false);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [entityGstins, setEntityGstins] = useState<EntityGstin[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(getStoredCompanyId());
  const [selectedEntityGstinId, setSelectedEntityGstinId] = useState<number | null>(() => getStoredEntityGstinId(getStoredCompanyId()));
  const [selectedBookId, setSelectedBookId] = useState<number | null>(getStoredBookId());
  const isGstPortalRoute = location.pathname.startsWith("/module/gst-portal");
  const isGstComplianceRoute = location.pathname.startsWith("/module/compliance/gst");
  const isTdsComplianceRoute = location.pathname.startsWith("/module/compliance/tds");
  const shouldShowBookSelector = showCompanySelector && showBookSelector;
  const shouldShowGstinSelector =
    showCompanySelector && showGstinSelector && (isGstPortalRoute || isGstComplianceRoute);

  const moduleMenuRef = useRef<HTMLDivElement | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const primaryPanelRef = useRef<HTMLDivElement | null>(null);

  const activePrimary = useMemo(
    () => primaryItems.find((item) => item.key === activePrimaryKey) || primaryItems[0],
    [activePrimaryKey, primaryItems]
  );

  const activeSecondary = useMemo(
    () => getBestMatchingSecondary(location.pathname, primaryItems),
    [location.pathname, primaryItems]
  );

  const hoverPrimary = useMemo(
    () => primaryItems.find((item) => item.key === hoverPrimaryKey) || null,
    [hoverPrimaryKey, primaryItems]
  );

  const selectedCompanyIsAvailable = useMemo(
    () => !selectedCompanyId || companies.some((company) => company.id === selectedCompanyId),
    [companies, selectedCompanyId]
  );
  const selectedCompany = useMemo(
    () => companies.find((company) => company.id === selectedCompanyId) || null,
    [companies, selectedCompanyId]
  );
  const selectedBook = useMemo(
    () => books.find((book) => book.id === selectedBookId) || null,
    [books, selectedBookId]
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
  const activeEntityGstins = useMemo(
    () => entityGstins.filter((gstin) => gstin.is_active !== false),
    [entityGstins]
  );
  const selectedEntityGstin = useMemo(
    () => activeEntityGstins.find((gstin) => gstin.id === selectedEntityGstinId) || null,
    [activeEntityGstins, selectedEntityGstinId]
  );
  const shouldRenderGstinSelector =
    shouldShowGstinSelector && (loadingGstins || activeEntityGstins.length !== 1);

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
  const isMasterAdminUser = (user?.role || "").toUpperCase() === "MASTER_ADMIN";
  const navigationMatch = useMemo(() => getNavigationMatch(location.pathname), [location.pathname]);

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
    setMobileNavOpen(false);
  }, [location.pathname]);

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

  async function loadEntityGstins(entityId: number | null) {
    if (!shouldShowGstinSelector) return;
    if (!entityId || !selectedCompanyIsAvailable) {
      setEntityGstins([]);
      setSelectedEntityGstinId(null);
      clearCurrentEntityGstinStorage();
      return;
    }

    const storedGstinId = getStoredEntityGstinId(entityId);
    setLoadingGstins(true);
    setEntityGstins([]);
    setSelectedEntityGstinId(null);
    clearCurrentEntityGstinStorage();

    try {
      const response = await api.get<EntityGstin[]>(`/companies/${entityId}/gstins`);
      const rows = Array.isArray(response.data) ? response.data : [];
      setEntityGstins(rows);
      const activeRows = rows.filter((row) => row.is_active !== false && parseStoredPositiveInt(row.entity_id) === entityId);
      const storedGstinIsAvailable = Boolean(storedGstinId && activeRows.some((row) => row.id === storedGstinId));
      if (storedGstinId && !storedGstinIsAvailable) {
        localStorage.removeItem(entityGstinScopedKey(entityId));
      }
      const nextGstinId =
        storedGstinId && storedGstinIsAvailable
          ? storedGstinId
          : activeRows[0]?.id || null;
      setSelectedEntityGstinId(nextGstinId);
    } catch {
      setEntityGstins([]);
      setSelectedEntityGstinId(null);
      clearCurrentEntityGstinStorage();
    } finally {
      setLoadingGstins(false);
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
    if (!shouldShowGstinSelector) return;
    if (loadingCompanies) return;
    if (!selectedCompanyIsAvailable) {
      setEntityGstins([]);
      setSelectedEntityGstinId(null);
      return;
    }
    loadEntityGstins(selectedCompanyId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCompanyId, shouldShowGstinSelector, loadingCompanies, selectedCompanyIsAvailable]);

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
    if (!shouldShowGstinSelector) return;
    const selectedEntityGstin = activeEntityGstins.find(
      (gstin) =>
        parseStoredPositiveInt(gstin.id) === selectedEntityGstinId &&
        parseStoredPositiveInt(gstin.entity_id) === selectedCompanyId
    );
    if (selectedCompanyId && selectedEntityGstinId && selectedEntityGstin) {
      localStorage.setItem(SELECTED_ENTITY_GSTIN_KEY, String(selectedEntityGstinId));
      localStorage.setItem(SELECTED_ENTITY_GSTIN_COMPANY_KEY, String(selectedCompanyId));
      localStorage.setItem(entityGstinScopedKey(selectedCompanyId), String(selectedEntityGstinId));
      localStorage.setItem(SELECTED_ENTITY_GSTIN_VALIDATION_KEY, entityGstinValidationValue(selectedCompanyId, selectedEntityGstinId));
      localStorage.setItem(SELECTED_ENTITY_GSTIN_META_KEY, JSON.stringify(selectedEntityGstin));
      window.dispatchEvent(
        new CustomEvent(SELECTED_ENTITY_GSTIN_EVENT, {
          detail: { companyId: selectedCompanyId, entityGstinId: selectedEntityGstinId, entityGstin: selectedEntityGstin },
        })
      );
      return;
    }
    clearCurrentEntityGstinStorage();
    window.dispatchEvent(
      new CustomEvent(SELECTED_ENTITY_GSTIN_EVENT, {
        detail: { companyId: selectedCompanyId, entityGstinId: null, entityGstin: null },
      })
    );
  }, [activeEntityGstins, selectedCompanyId, selectedEntityGstinId, shouldShowGstinSelector]);

  useEffect(() => {
    if (!showCompanySelector) return;
    if (selectedCompanyId) {
      localStorage.setItem(SELECTED_COMPANY_KEY, String(selectedCompanyId));
      const selectedCompanyName = String(
        selectedCompany?.display_name
        || selectedCompany?.tally_company_name
        || `Entity ${selectedCompanyId}`,
      ).trim();
      localStorage.setItem(SELECTED_COMPANY_NAME_KEY, selectedCompanyName);
      localStorage.setItem(SELECTED_ENTITY_NAME_KEY, selectedCompanyName);
      localStorage.setItem(SELECTED_COMPANY_NAME_CAMEL_KEY, selectedCompanyName);
      localStorage.setItem(SELECTED_ENTITY_NAME_CAMEL_KEY, selectedCompanyName);
      window.dispatchEvent(
        new CustomEvent(SELECTED_COMPANY_EVENT, {
          detail: {
            companyId: selectedCompanyId,
            companyName: selectedCompanyName || null,
            entityName: selectedCompanyName || null,
          },
        }),
      );
      return;
    }
    localStorage.removeItem(SELECTED_COMPANY_KEY);
    localStorage.removeItem(SELECTED_COMPANY_NAME_KEY);
    localStorage.removeItem(SELECTED_ENTITY_NAME_KEY);
    localStorage.removeItem(SELECTED_COMPANY_NAME_CAMEL_KEY);
    localStorage.removeItem(SELECTED_ENTITY_NAME_CAMEL_KEY);
    window.dispatchEvent(new CustomEvent(SELECTED_COMPANY_EVENT, { detail: { companyId: null, companyName: null, entityName: null } }));
  }, [selectedCompanyId, selectedCompany, showCompanySelector]);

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
              <span className={cn("edox-nav-label text-xs font-medium whitespace-nowrap", compact && "text-[11px]")}>{item.label}</span>
            </div>
          </NavLink>
          {showChildren ? renderSecondaryNav(item.children || [], compact, level + 1) : null}
        </div>
      );
    });
  }

  function renderMobileNavItems(items: SecondaryNavItem[], level = 0) {
    return items.map((item) => {
      if (item.type === "divider") {
        return <div key={item.key} role="separator" className="my-2 border-t border-slate-200" />;
      }

      if (item.type === "group") {
        return (
          <div key={item.key} className={level > 0 ? "ml-4" : ""}>
            <div className="mb-1 mt-2 px-2.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{item.label}</div>
            {renderMobileNavItems(item.children, level + 1)}
          </div>
        );
      }

      const isActive = item.matchChildren ? pathMatches(location.pathname, item.to) : pathEquals(location.pathname, item.to);
      const showChildren = Array.isArray(item.children) && item.children.length > 0 && pathMatches(location.pathname, item.to);
      const targetTo = mergeSearchIntoPath(item.to);
      return (
        <div key={item.to}>
          <NavLink to={targetTo} onClick={() => setMobileNavOpen(false)}>
            <div
              className={cn(
                "mb-1 flex min-h-10 items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors",
                level > 0 && "ml-4",
                isActive ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              )}
              title={item.label}
            >
              <item.icon className="h-4 w-4 shrink-0" />
              <span className="min-w-0 truncate">{item.label}</span>
            </div>
          </NavLink>
          {showChildren ? renderMobileNavItems(item.children || [], level + 1) : null}
        </div>
      );
    });
  }

  const showSecondaryAside = secondaryNavMode !== "hidden" && secondaryPinned;
  const showHoverFlyout = secondaryNavMode !== "hidden" && !secondaryPinned && !!hoverPrimary;

  return (
    <div className="edox-shell flex h-screen overflow-hidden bg-slate-100">
      {mobileNavOpen ? (
        <div className="fixed inset-0 z-[70] md:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-slate-900/35"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation"
          />
          <aside className="relative flex h-full w-[min(20rem,calc(100vw-2rem))] flex-col border-r border-slate-200 bg-white shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-slate-100 px-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-900">{moduleLabel}</p>
                <p className="truncate text-[10px] text-slate-500">{activePrimary?.label || appSubtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
                title="Close navigation"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3">
              {primaryItems.map((item) => (
                <section key={item.key} className="mb-3">
                  <button
                    type="button"
                    onClick={() => {
                      handlePrimaryClick(item);
                      setMobileNavOpen(false);
                    }}
                    className={cn(
                      "mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors",
                      activePrimary?.key === item.key ? "bg-slate-100 text-slate-900" : "text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                    )}
                    title={item.label}
                  >
                    <item.icon className="h-4 w-4 shrink-0" />
                    <span className="min-w-0 truncate">{item.label}</span>
                  </button>
                  {renderMobileNavItems(item.items)}
                </section>
              ))}
            </nav>
            <div className="border-t border-slate-100 p-3">
              <button
                onClick={() => {
                  logout();
                  navigate("/login");
                }}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-lg text-xs font-medium text-slate-600 transition-colors hover:bg-red-50 hover:text-red-600"
                title="Sign Out"
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      ) : null}
      <aside
        ref={primaryPanelRef}
        className="edox-primary-sidebar relative hidden w-[64px] flex-col border-r border-slate-200 bg-white md:flex"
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
            className="absolute left-[calc(100%+8px)] w-64 bg-slate-50 border border-slate-200 rounded-xl shadow-xl z-40 p-3 max-h-[70vh] overflow-y-auto"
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
        <aside className="edox-secondary-sidebar hidden w-60 flex-col border-r border-slate-200 bg-white md:flex">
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
        <header className="edox-topbar min-h-14 border-b border-slate-200 bg-white px-3 py-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 md:hidden"
            title="Open navigation"
          >
            <Menu className="h-4 w-4" />
          </button>

          <div className="min-w-0 flex flex-1 items-center text-xs text-slate-500 sm:flex-none">
            <span className="leading-none">{baseAppTitle}</span>
            {topModuleTitle ? (
              <>
                <span className="inline-flex h-3 w-3 items-center justify-center leading-none text-slate-400">&middot;</span>
                <span className="leading-none">{topModuleTitle}</span>
              </>
            ) : null}
          </div>

          <div className="edox-topbar-controls ml-auto flex w-full min-w-0 flex-wrap items-center justify-end gap-2 sm:w-auto">
            {headerAddon}

            {shouldShowBookSelector && books.length > 1 && (
              <SearchableSelect
                options={books}
                value={selectedBookId ?? ""}
                onChange={(nextValue) => setSelectedBookId(nextValue ? Number(nextValue) : null)}
                getValue={(book) => book.id}
                getLabel={(book) => book.book_name}
                getSubLabel={(book) => book.tally_company_name || ""}
                getSearchText={(book) => [book.book_name, book.tally_company_name, book.id].filter(Boolean).join(" ")}
                placeholder={loadingBooks ? "Loading books..." : "Select book"}
                searchPlaceholder="Search books..."
                disabled={!selectedCompanyId || loadingBooks}
                className="min-w-[280px] max-w-[340px]"
                triggerClassName="h-8"
              />
            )}

            {showCompanySelector && (
              <SearchableSelect
                options={companies}
                value={selectedCompanyId ?? ""}
                onChange={(nextValue) => {
                  const nextCompanyId = nextValue ? Number(nextValue) : null;
                  if (nextCompanyId !== selectedCompanyId) {
                    setEntityGstins([]);
                    setSelectedEntityGstinId(null);
                    clearCurrentEntityGstinStorage();
                  }
                  setSelectedCompanyId(nextCompanyId);
                }}
                getValue={(company) => company.id}
                getLabel={(company) => company.display_name || company.tally_company_name || `Entity ${company.id}`}
                getSubLabel={(company) =>
                  company.tally_company_name && company.tally_company_name !== company.display_name
                    ? company.tally_company_name
                    : ""
                }
                getSearchText={(company) => [company.display_name, company.tally_company_name, company.id].filter(Boolean).join(" ")}
                placeholder={loadingCompanies ? "Loading entities..." : companies.length === 0 ? "No entities" : "Select entity"}
                searchPlaceholder="Search entities..."
                loading={loadingCompanies}
                disabled={loadingCompanies || companies.length === 0}
                className="min-w-[280px] max-w-[340px]"
                triggerClassName="h-8"
              />
            )}

            {shouldRenderGstinSelector && (
              <select
                value={selectedEntityGstinId ?? ""}
                onChange={(event) => setSelectedEntityGstinId(event.target.value ? Number(event.target.value) : null)}
                className="h-8 min-w-[320px] max-w-[420px] px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                disabled={!selectedCompanyId || loadingGstins || activeEntityGstins.length === 0}
                title={selectedEntityGstin ? formatGstinLabel(selectedCompany, selectedEntityGstin) : ""}
              >
                {activeEntityGstins.length === 0 ? (
                  <option value="">{loadingGstins ? "Loading GSTINs..." : "No active GSTINs"}</option>
                ) : (
                  activeEntityGstins.map((gstin) => (
                    <option key={gstin.id} value={gstin.id}>
                      {formatGstinLabel(selectedCompany, gstin)}
                    </option>
                  ))
                )}
              </select>
            )}

            <NotificationBell />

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
                  {isMasterAdminUser ? (
                    <button
                      onClick={() => {
                        setModuleMenuOpen(false);
                        navigate("/master-admin/dashboard");
                      }}
                      className="w-full rounded-lg px-2.5 py-2 text-left text-xs text-slate-600 hover:bg-slate-100 flex items-center gap-2"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Master Admin
                    </button>
                  ) : null}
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
                        <SearchableSelect
                          options={accessibleLicenses}
                          value={selectedLicense?.id ?? ""}
                          onChange={(nextValue) => setSelectedLicenseId(nextValue ? Number(nextValue) : null)}
                          getValue={(license) => license.id}
                          getLabel={(license) => license.license_name}
                          getSubLabel={(license) => license.owner_username || ""}
                          getSearchText={(license) => [license.license_name, license.owner_username, license.id].filter(Boolean).join(" ")}
                          placeholder="Select license"
                          searchPlaceholder="Search licenses..."
                          className="w-full"
                          triggerClassName="h-8"
                        />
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
            "edox-main flex-1 min-w-0 overflow-auto p-4 scrollbar-light",
            isTdsComplianceRoute
              ? "bg-[linear-gradient(270deg,#ecfdf5_0%,#eff6ff_45%,#fff7ed_100%)]"
              : ""
          )}
        >
          <EdoxPageHeader
            moduleKey={navigationMatch.module?.key}
            moduleLabel={moduleLabel}
            moduleDashboardPath={navigationMatch.module?.dashboardPath}
            currentPageLabel={activeSecondary?.label || navigationMatch.route?.label || activePrimary?.label || moduleLabel}
            subtitle={activePrimary?.label && activePrimary.label !== moduleLabel ? activePrimary.label : appSubtitle}
          />
          <LicenseStatusBanner />
          <div className="module-page-outlet w-full min-w-0 animate-fade-up">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
