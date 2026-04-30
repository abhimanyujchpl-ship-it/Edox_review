import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const DEFAULT_ROW_HEIGHT = 36;
const DEFAULT_OVERSCAN = 6;

export const useVirtualRows = (rows, options = {}) => {
  const rowHeight = options.rowHeight || DEFAULT_ROW_HEIGHT;
  const overscan = options.overscan || DEFAULT_OVERSCAN;
  const containerRef = useRef(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [containerHeight, setContainerHeight] = useState(options.containerHeight || 480);

  const onScroll = useCallback((event) => {
    setScrollTop(event.currentTarget.scrollTop || 0);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;

    const updateHeight = () => {
      setContainerHeight(el.clientHeight || options.containerHeight || 480);
    };

    updateHeight();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateHeight);
      observer.observe(el);
      return () => observer.disconnect();
    }

    const handleResize = () => updateHeight();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [options.containerHeight]);

  const virtualState = useMemo(() => {
    const total = rows.length;
    if (!total) {
      return {
        startIndex: 0,
        endIndex: 0,
        topSpacerHeight: 0,
        bottomSpacerHeight: 0,
        visibleRows: [],
      };
    }

    const startIndex = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
    const visibleCount = Math.ceil(containerHeight / rowHeight) + overscan * 2;
    const endIndex = Math.min(total, startIndex + visibleCount);
    const topSpacerHeight = startIndex * rowHeight;
    const bottomSpacerHeight = Math.max(0, (total - endIndex) * rowHeight);

    return {
      startIndex,
      endIndex,
      topSpacerHeight,
      bottomSpacerHeight,
      visibleRows: rows.slice(startIndex, endIndex),
    };
  }, [rows, scrollTop, containerHeight, rowHeight, overscan]);

  return {
    containerRef,
    onScroll,
    ...virtualState,
  };
};
