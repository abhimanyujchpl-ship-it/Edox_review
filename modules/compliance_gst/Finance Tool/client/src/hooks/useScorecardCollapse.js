import { useState, useEffect, useCallback } from 'react';

const STORAGE_KEY = 'finance_tool_scorecard_collapse';

/**
 * Hook to manage scorecard collapse state with localStorage persistence
 * @param {string} pageKey - Unique key for the page (e.g., 'gstr1', 'einvoice', 'sales')
 * @returns {[boolean, () => void]} - [isCollapsed, toggleCollapse]
 */
export const useScorecardCollapse = (pageKey) => {
  const [isCollapsed, setIsCollapsed] = useState(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        return parsed[pageKey] ?? false;
      }
    } catch (e) {
      console.warn('Error reading scorecard collapse state:', e);
    }
    return false;
  });

  const toggleCollapse = useCallback(() => {
    setIsCollapsed(prev => {
      const newValue = !prev;
      try {
        const stored = localStorage.getItem(STORAGE_KEY);
        const current = stored ? JSON.parse(stored) : {};
        current[pageKey] = newValue;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
      } catch (e) {
        console.warn('Error saving scorecard collapse state:', e);
      }
      return newValue;
    });
  }, [pageKey]);

  return [isCollapsed, toggleCollapse];
};

export default useScorecardCollapse;
