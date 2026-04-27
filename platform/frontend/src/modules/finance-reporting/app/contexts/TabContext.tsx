// @ts-nocheck
import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';

// â”€â”€ Public types â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export interface AppTab {  path: string;
  label: string;
  /** Tailwind bg class, e.g. "bg-sky-100" */
  iBg: string;
  /** Tailwind text class, e.g. "text-sky-700" */
  iFg: string;
  /** Pinned tabs (Dashboard) cannot be closed */
  pinned: boolean;
}

interface TabContextType {
  tabs: AppTab[];
  /** Open (or focus if already open) a tab */
  openTab: (tab: Omit<AppTab, 'pinned'> & { pinned?: boolean }) => void;
  /** Close a tab; if it is the active tab, navigates to the nearest sibling */
  closeTab: (path: string) => void;
}

// â”€â”€ Context internals â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const TabCtx = createContext<TabContextType | null>(null);

const STORAGE_PREFIX = 'app_tabs_user_';
const MAX_TABS = 14;

// eslint-disable-next-line react-refresh/only-export-components
export function useTabs(): TabContextType {
  const ctx = useContext(TabCtx);
  if (!ctx) throw new Error('useTabs must be used within TabProvider');
  return ctx;
}

// â”€â”€ Persistence helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function loadSavedTabs(userId: number): AppTab[] {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as unknown[]).filter(
      (t): t is AppTab =>
        typeof t === 'object' &&
        t !== null &&
        typeof (t as AppTab).path === 'string' &&
        typeof (t as AppTab).label === 'string' &&
        typeof (t as AppTab).iBg === 'string' &&
        typeof (t as AppTab).iFg === 'string'
    );
  } catch {
    return [];
  }
}

// â”€â”€ Provider â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export function TabProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // Keep a ref to current pathname so closeTabs callback is stable
  const locationRef = useRef(location.pathname);
  useEffect(() => {
    locationRef.current = location.pathname;
  }, [location.pathname]);

  const [trackedUserId, setTrackedUserId] = useState(user?.id);
  const [tabs, setTabs] = useState<AppTab[]>(() =>
    user?.id ? loadSavedTabs(user.id) : []
  );

  // React-recommended pattern for resetting state when a dependency changes
  // (synchronous render-time update avoids the setState-in-effect anti-pattern)
  if (user?.id !== trackedUserId) {
    setTrackedUserId(user?.id);
    setTabs(user?.id ? loadSavedTabs(user.id) : []);
  }

  // Persist tabs to localStorage whenever they change
  useEffect(() => {
    if (!user?.id) return;
    localStorage.setItem(`${STORAGE_PREFIX}${user.id}`, JSON.stringify(tabs));
  }, [tabs, user?.id]);

  const openTab = useCallback(
    (tab: Omit<AppTab, 'pinned'> & { pinned?: boolean }) => {
      setTabs((prev) => {
        // Already open â†’ do nothing (caller handles navigation)
        if (prev.some((t) => t.path === tab.path)) return prev;
        const entry: AppTab = { ...tab, pinned: tab.pinned ?? false };
        const next = [...prev, entry];
        // If over limit, drop the oldest non-pinned tab
        if (next.length > MAX_TABS) {
          const dropIdx = next.findIndex((t) => !t.pinned);
          if (dropIdx !== -1) next.splice(dropIdx, 1);
        }
        return next;
      });
    },
    []
  );

  const closeTab = useCallback(
    (path: string) => {
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.path === path);
        if (idx === -1) return prev;
        const next = prev.filter((t) => t.path !== path);
        // If we closed the active tab, navigate to the nearest sibling
        if (path === locationRef.current) {
          const target = next[Math.max(0, idx - 1)];
          setTimeout(() => navigate(target ? target.path : '/'), 0);
        }
        return next;
      });
    },
    [navigate]
  );

  return (
    <TabCtx.Provider value={{ tabs, openTab, closeTab }}>
      {children}
    </TabCtx.Provider>
  );
}

