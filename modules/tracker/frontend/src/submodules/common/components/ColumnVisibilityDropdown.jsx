import { Columns3 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export default function ColumnVisibilityDropdown({
  columns = [],
  visibleColumns = [],
  onToggleColumn,
  onApplyColumns,
  labelFormatter
}) {
  const [open, setOpen] = useState(false);
  const [draftColumns, setDraftColumns] = useState([]);
  const wrapperRef = useRef(null);

  useEffect(() => {
    if (open) {
      setDraftColumns([...visibleColumns]);
    }
  }, [open, visibleColumns]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (!wrapperRef.current) return;
      if (!wrapperRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleToggle = (column) => {
    setDraftColumns((prev) => {
      const exists = prev.includes(column);
      if (exists) {
        return prev.filter((item) => item !== column);
      }
      return [...prev, column];
    });
  };

  const handleApply = () => {
    if (typeof onApplyColumns === "function") {
      onApplyColumns(draftColumns);
      setOpen(false);
      return;
    }
    const columnsToRemove = visibleColumns.filter((col) => !draftColumns.includes(col));
    const columnsToAdd = draftColumns.filter((col) => !visibleColumns.includes(col));
    columnsToRemove.forEach((col) => onToggleColumn?.(col));
    columnsToAdd.forEach((col) => onToggleColumn?.(col));
    setOpen(false);
  };

  const handleCancel = () => {
    setDraftColumns([...visibleColumns]);
    setOpen(false);
  };

  return (
    <div ref={wrapperRef} className="review-filter-multi">
      <button type="button" className="primary-btn" onClick={() => setOpen((prev) => !prev)}>
        <Columns3 size={16} />
        Columns
      </button>
      {open ? (
        <div className="review-filter-menu column-visibility-menu">
          <div className="column-visibility-list">
            {columns.map((column) => {
              const isChecked = draftColumns.includes(column);
              return (
                <label key={column} className="review-filter-option">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => handleToggle(column)}
                  />
                  <span>{labelFormatter ? labelFormatter(column) : column}</span>
                </label>
              );
            })}
          </div>
          <div className="column-visibility-actions">
            <button type="button" className="primary-btn apply-column-btn" onClick={handleApply}>
              Apply
            </button>
            <button type="button" className="outline-btn cancel-column-btn" onClick={handleCancel}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
