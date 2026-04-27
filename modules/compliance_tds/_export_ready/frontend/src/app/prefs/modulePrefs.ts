import { useCallback, useMemo, useState } from "react";

const FAVORITES_KEY = "moduleFavorites.v1";
const COLLAPSE_KEY = "sidebarCollapsed.v1";

function loadStringArray(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(String);
  } catch {
    return [];
  }
}

export function useModulePrefs() {
  const [favorites, setFavorites] = useState<string[]>(() => loadStringArray(FAVORITES_KEY));
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === "1";
    } catch {
      return false;
    }
  });

  const favoritesSet = useMemo(() => new Set(favorites), [favorites]);

  const toggleFavorite = useCallback((moduleId: string) => {
    setFavorites((prev) => {
      const next = prev.includes(moduleId) ? prev.filter((id) => id !== moduleId) : [moduleId, ...prev];
      try {
        localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  return { favorites, favoritesSet, toggleFavorite, sidebarCollapsed, toggleSidebarCollapsed };
}

