import { useState, useCallback, useMemo } from 'react';

/**
 * Hook for managing bulk selection in tables
 * @param {Array} items - Array of items that can be selected
 * @param {string} idKey - Key to use as unique identifier (default: 'id')
 * @returns {Object} - Selection state and handlers
 */
export const useBulkSelection = (items = [], idKey = 'id') => {
  const [selectedIds, setSelectedIds] = useState(new Set());

  // Check if an item is selected
  const isSelected = useCallback((item) => {
    return selectedIds.has(item[idKey]);
  }, [selectedIds, idKey]);

  // Toggle single item selection
  const toggleSelect = useCallback((item) => {
    setSelectedIds(prev => {
      const newSet = new Set(prev);
      const id = item[idKey];
      if (newSet.has(id)) {
        newSet.delete(id);
      } else {
        newSet.add(id);
      }
      return newSet;
    });
  }, [idKey]);

  // Select all items
  const selectAll = useCallback(() => {
    setSelectedIds(new Set(items.map(item => item[idKey])));
  }, [items, idKey]);

  // Deselect all items
  const deselectAll = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  // Toggle all selection (if all selected -> deselect, else select all)
  const toggleSelectAll = useCallback(() => {
    if (selectedIds.size === items.length && items.length > 0) {
      deselectAll();
    } else {
      selectAll();
    }
  }, [selectedIds.size, items.length, selectAll, deselectAll]);

  // Select range (for shift-click functionality)
  const selectRange = useCallback((fromItem, toItem) => {
    const fromIndex = items.findIndex(i => i[idKey] === fromItem[idKey]);
    const toIndex = items.findIndex(i => i[idKey] === toItem[idKey]);
    
    if (fromIndex === -1 || toIndex === -1) return;
    
    const start = Math.min(fromIndex, toIndex);
    const end = Math.max(fromIndex, toIndex);
    
    setSelectedIds(prev => {
      const newSet = new Set(prev);
      for (let i = start; i <= end; i++) {
        newSet.add(items[i][idKey]);
      }
      return newSet;
    });
  }, [items, idKey]);

  // Get selected items
  const selectedItems = useMemo(() => {
    return items.filter(item => selectedIds.has(item[idKey]));
  }, [items, selectedIds, idKey]);

  // Selection state
  const hasSelection = selectedIds.size > 0;
  const allSelected = items.length > 0 && selectedIds.size === items.length;
  const someSelected = selectedIds.size > 0 && selectedIds.size < items.length;
  const selectionCount = selectedIds.size;

  return {
    selectedIds,
    selectedItems,
    isSelected,
    toggleSelect,
    selectAll,
    deselectAll,
    toggleSelectAll,
    selectRange,
    hasSelection,
    allSelected,
    someSelected,
    selectionCount,
  };
};

export default useBulkSelection;
