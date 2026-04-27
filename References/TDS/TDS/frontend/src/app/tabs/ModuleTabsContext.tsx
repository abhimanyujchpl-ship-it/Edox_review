import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AppModule, findModuleById, findModuleByPath } from "../modules";

export type ModuleTab = {
  id: string;
  title: string;
  basePath: string;
  lastPath: string;
};

type Ctx = {
  tabs: ModuleTab[];
  activeTabId: string | null;
  openModule: (moduleId: string) => void;
  closeTab: (tabId: string) => void;
  closeOthers: (tabId: string) => void;
  setActiveByPath: (pathname: string) => void;
};

const ModuleTabsContext = createContext<Ctx | null>(null);

const STORAGE_KEY = "moduleTabs.v1";

function toTab(m: AppModule): ModuleTab {
  return { id: m.id, title: m.title, basePath: m.basePath, lastPath: m.basePath };
}

export function ModuleTabsProvider({ children }: { children: React.ReactNode }) {
  const nav = useNavigate();
  const location = useLocation();

  const [tabs, setTabs] = useState<ModuleTab[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as ModuleTab[];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((t) => typeof t?.id === "string" && typeof t?.basePath === "string");
    } catch {
      return [];
    }
  });
  const [activeTabId, setActiveTabId] = useState<string | null>(() => {
    try {
      const raw = localStorage.getItem(`${STORAGE_KEY}.active`);
      return raw ? String(raw) : null;
    } catch {
      return null;
    }
  });

  const persist = useCallback((nextTabs: ModuleTab[], nextActive: string | null) => {
    setTabs(nextTabs);
    setActiveTabId(nextActive);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextTabs));
      if (nextActive) localStorage.setItem(`${STORAGE_KEY}.active`, nextActive);
      else localStorage.removeItem(`${STORAGE_KEY}.active`);
    } catch {
      // ignore
    }
  }, []);

  const setActiveByPath = useCallback(
    (pathname: string) => {
      const mod = findModuleByPath(pathname);
      if (!mod) return;
      const moduleId = mod.id;
      const exists = tabs.find((t) => t.id === moduleId);
      const nextTabs = exists
        ? tabs.map((t) => (t.id === moduleId ? { ...t, lastPath: pathname } : t))
        : [...tabs, { ...toTab(mod), lastPath: pathname }];
      persist(nextTabs, moduleId);
    },
    [persist, tabs]
  );

  useEffect(() => {
    setActiveByPath(location.pathname);
  }, [location.pathname, setActiveByPath]);

  const openModule = useCallback(
    (moduleId: string) => {
      const m = findModuleById(moduleId);
      if (!m) return;
      const existing = tabs.find((t) => t.id === moduleId);
      const nextTabs = existing ? tabs : [...tabs, toTab(m)];
      persist(nextTabs, moduleId);
      nav(existing?.lastPath ?? m.basePath);
    },
    [nav, persist, tabs]
  );

  const closeTab = useCallback(
    (tabId: string) => {
      const idx = tabs.findIndex((t) => t.id === tabId);
      if (idx === -1) return;
      const nextTabs = tabs.filter((t) => t.id !== tabId);
      let nextActive = activeTabId;
      if (activeTabId === tabId) {
        nextActive = nextTabs[idx - 1]?.id ?? nextTabs[0]?.id ?? null;
      }
      persist(nextTabs, nextActive);
      if (activeTabId === tabId) {
        if (nextActive) {
          const target = nextTabs.find((t) => t.id === nextActive);
          nav(target?.lastPath ?? "/modules");
        } else {
          nav("/modules");
        }
      }
    },
    [activeTabId, nav, persist, tabs]
  );

  const closeOthers = useCallback(
    (tabId: string) => {
      const keep = tabs.find((t) => t.id === tabId);
      if (!keep) return;
      persist([keep], tabId);
      nav(keep.lastPath ?? keep.basePath);
    },
    [nav, persist, tabs]
  );

  const value = useMemo<Ctx>(
    () => ({
      tabs,
      activeTabId,
      openModule,
      closeTab,
      closeOthers,
      setActiveByPath
    }),
    [activeTabId, closeOthers, closeTab, openModule, setActiveByPath, tabs]
  );

  return <ModuleTabsContext.Provider value={value}>{children}</ModuleTabsContext.Provider>;
}

export function useModuleTabs() {
  const ctx = useContext(ModuleTabsContext);
  if (!ctx) throw new Error("ModuleTabsProvider missing");
  return ctx;
}

