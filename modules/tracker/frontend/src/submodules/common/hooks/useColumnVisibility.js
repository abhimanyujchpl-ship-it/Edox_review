import { useEffect, useMemo, useState } from "react";

function normalizeColumns(columns = []) {
  return Array.isArray(columns) ? columns.map((col) => String(col || "").trim()).filter(Boolean) : [];
}

export function useColumnVisibility(moduleKey, allColumns = []) {
  const normalizedColumns = useMemo(() => normalizeColumns(allColumns), [allColumns]);
  const storageKey = useMemo(
    () => `tracker_column_visibility_${String(moduleKey || "").trim().toLowerCase()}`,
    [moduleKey]
  );

  const [visibleColumns, setVisibleColumns] = useState(() => normalizedColumns);

  useEffect(() => {
    if (!storageKey || !normalizedColumns.length) {
      setVisibleColumns(normalizedColumns);
      return;
    }
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) {
        setVisibleColumns(normalizedColumns);
        return;
      }
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        setVisibleColumns(normalizedColumns);
        return;
      }
      const allowed = new Set(normalizedColumns);
      const filtered = parsed.map((col) => String(col || "").trim()).filter((col) => allowed.has(col));
      setVisibleColumns(filtered.length ? filtered : normalizedColumns);
    } catch {
      setVisibleColumns(normalizedColumns);
    }
  }, [storageKey, normalizedColumns]);

  useEffect(() => {
    if (!storageKey || !normalizedColumns.length) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(visibleColumns));
    } catch {
      // ignore storage failures
    }
  }, [storageKey, normalizedColumns, visibleColumns]);

  const toggleColumn = (column) => {
    const col = String(column || "").trim();
    if (!col) return;
    setVisibleColumns((prev) => {
      const exists = prev.includes(col);
      if (exists) {
        return prev.filter((item) => item !== col);
      }
      return [...prev, col];
    });
  };

  return {
    visibleColumns,
    setVisibleColumns,
    toggleColumn
  };
}
