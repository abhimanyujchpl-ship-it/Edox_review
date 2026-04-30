import { useEffect, useCallback, useRef } from 'react';

/**
 * Global keyboard shortcuts handler
 * @param {Object} shortcuts - Object mapping shortcut keys to handlers
 * @param {boolean} enabled - Whether shortcuts are enabled
 * 
 * Usage:
 * useKeyboardShortcuts({
 *   'ctrl+s': () => handleSave(),
 *   'ctrl+e': () => handleExport(),
 *   'ctrl+d': () => handleDelete(),
 *   'escape': () => handleClose(),
 * });
 */
export const useKeyboardShortcuts = (shortcuts, enabled = true) => {
  const shortcutsRef = useRef(shortcuts);
  shortcutsRef.current = shortcuts;

  const handleKeyDown = useCallback((event) => {
    if (!enabled) return;
    
    // Don't trigger shortcuts when typing in inputs
    const target = event.target;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
      // Only allow Escape in inputs
      if (event.key !== 'Escape') return;
    }

    const key = [];
    if (event.ctrlKey || event.metaKey) key.push('ctrl');
    if (event.shiftKey) key.push('shift');
    if (event.altKey) key.push('alt');
    key.push(event.key.toLowerCase());
    
    const shortcutKey = key.join('+');
    const handler = shortcutsRef.current[shortcutKey];
    
    if (handler) {
      event.preventDefault();
      handler(event);
    }
  }, [enabled]);

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);
};

/**
 * Common shortcuts configuration
 */
export const COMMON_SHORTCUTS = {
  SAVE: 'ctrl+s',
  EXPORT: 'ctrl+e',
  DELETE: 'ctrl+d',
  REFRESH: 'ctrl+r',
  SEARCH: 'ctrl+f',
  NEW: 'ctrl+n',
  CLOSE: 'escape',
  HELP: 'ctrl+/',
};

/**
 * Shortcut display helper - converts shortcut string to display format
 */
export const formatShortcut = (shortcut) => {
  if (!shortcut) return '';
  return shortcut
    .split('+')
    .map(key => {
      switch (key) {
        case 'ctrl': return 'Ctrl';
        case 'shift': return 'Shift';
        case 'alt': return 'Alt';
        case 'escape': return 'Esc';
        case 'enter': return 'Enter';
        case 'arrowup': return '↑';
        case 'arrowdown': return '↓';
        case 'arrowleft': return '←';
        case 'arrowright': return '→';
        default: return key.toUpperCase();
      }
    })
    .join(' + ');
};

export default useKeyboardShortcuts;
