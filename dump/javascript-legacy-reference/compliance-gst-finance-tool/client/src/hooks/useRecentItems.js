import { useState, useEffect, useCallback } from 'react';

const STORAGE_KEY = 'finance_tool_recent_items';
const MAX_RECENT_ITEMS = 5;

/**
 * Hook to manage recent items with localStorage persistence
 * @param {string} category - Category of items (e.g., 'clients', 'financialYears')
 * @returns {[Array, Function, Function]} - [recentItems, addRecentItem, clearRecent]
 */
export const useRecentItems = (category) => {
  const [recentItems, setRecentItems] = useState([]);

  // Load from localStorage on mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        setRecentItems(parsed[category] || []);
      }
    } catch (e) {
      console.warn('Error loading recent items:', e);
    }
  }, [category]);

  // Add item to recent list
  const addRecentItem = useCallback((item) => {
    if (!item || !item.id) return;
    
    setRecentItems(prev => {
      // Remove if already exists, then add to front
      const filtered = prev.filter(i => i.id !== item.id);
      const newList = [{ 
        id: item.id, 
        name: item.name || item.label,
        timestamp: Date.now(),
        ...item 
      }, ...filtered].slice(0, MAX_RECENT_ITEMS);

      // Persist to localStorage
      try {
        const stored = localStorage.getItem(STORAGE_KEY);
        const current = stored ? JSON.parse(stored) : {};
        current[category] = newList;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
      } catch (e) {
        console.warn('Error saving recent items:', e);
      }

      return newList;
    });
  }, [category]);

  // Clear recent items
  const clearRecent = useCallback(() => {
    setRecentItems([]);
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      const current = stored ? JSON.parse(stored) : {};
      delete current[category];
      localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
    } catch (e) {
      console.warn('Error clearing recent items:', e);
    }
  }, [category]);

  return [recentItems, addRecentItem, clearRecent];
};

/**
 * Get all recent items across categories
 */
export const getAllRecentItems = () => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? JSON.parse(stored) : {};
  } catch (e) {
    return {};
  }
};

export default useRecentItems;
