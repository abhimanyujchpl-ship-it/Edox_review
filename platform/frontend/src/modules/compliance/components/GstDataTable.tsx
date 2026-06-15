import { useEffect, useMemo, useState } from "react";

type Primitive = string | number | boolean | null;
export type GstTableRow = Record<string, Primitive>;
type DataTableClassNameFn = (row: GstTableRow, rowIndex: number) => string;
type DataTableCellClassNameFn = (row: GstTableRow, column: string, value: Primitive, rowIndex: number) => string;

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

function formatMetricNumber(value: number): string {
  return new Intl.NumberFormat("en-IN").format(value);
}

function formatCell(value: Primitive): string {
  if (value === null || value === "") return "-";
  if (typeof value === "number") return formatMetricNumber(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return value;
}

export function totalPagesFor(totalRows: number, pageSize: number): number {
  if (pageSize <= 0) return 1;
  return Math.max(1, Math.ceil(totalRows / pageSize));
}

export function TablePagination({
  page,
  pageSize,
  totalRows,
  onPageChange,
  onPageSizeChange,
  hideWhenSinglePage = false,
}: {
  page: number;
  pageSize: number;
  totalRows: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  hideWhenSinglePage?: boolean;
}) {
  const totalPages = totalPagesFor(totalRows, pageSize);
  if (hideWhenSinglePage && totalPages <= 1) return null;
  const startIndex = (page - 1) * pageSize + 1;
  const endIndex = Math.min(totalRows, page * pageSize);

  return (
    <div className="px-3 py-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
      <span>
        {totalRows === 0
          ? "No records"
          : `Showing ${formatMetricNumber(startIndex)}-${formatMetricNumber(endIndex)} of ${formatMetricNumber(totalRows)}`}
      </span>
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-1">
          Page size
          <select
            value={pageSize}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
            className="h-7 rounded border border-slate-200 px-2 bg-white"
          >
            {PAGE_SIZE_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <button
          onClick={() => onPageChange(Math.max(1, page - 1))}
          disabled={page <= 1}
          className="h-7 px-2 rounded border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
        >
          Previous
        </button>
        <span>
          Page {formatMetricNumber(page)} of {formatMetricNumber(totalPages)}
        </span>
        <button
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          disabled={page >= totalPages}
          className="h-7 px-2 rounded border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
        >
          Next
        </button>
      </div>
    </div>
  );
}

export function DataTable({
  rows,
  emptyMessage = "No records found.",
  maxColumns = 16,
  disablePagination = false,
  rowClassName,
  cellClassName,
}: {
  rows: GstTableRow[];
  emptyMessage?: string;
  maxColumns?: number;
  disablePagination?: boolean;
  rowClassName?: DataTableClassNameFn;
  cellClassName?: DataTableCellClassNameFn;
}) {
  const columns = useMemo(() => {
    const all = Array.from(
      rows.reduce((set, row) => {
        Object.keys(row).forEach((key) => set.add(key));
        return set;
      }, new Set<string>())
    );
    return all.slice(0, maxColumns);
  }, [maxColumns, rows]);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const totalPages = totalPagesFor(rows.length, pageSize);
  const safePage = Math.min(page, totalPages);
  useEffect(() => {
    if (safePage !== page) setPage(safePage);
  }, [page, safePage]);
  const visibleRows = useMemo(() => {
    if (disablePagination) return rows;
    const start = (safePage - 1) * pageSize;
    return rows.slice(start, start + pageSize);
  }, [rows, safePage, pageSize, disablePagination]);

  if (rows.length === 0) {
    return <p className="text-sm text-slate-500">{emptyMessage}</p>;
  }

  return (
    <div className="border border-slate-200 rounded-lg overflow-hidden">
      <div className="overflow-auto">
        <table className="min-w-full text-xs whitespace-nowrap">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              {columns.map((column) => (
                <th key={column} className="text-left px-3 py-2 font-semibold">
                  {column.replace(/_/g, " ")}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row, rowIndex) => {
              const absoluteRowIndex = disablePagination ? rowIndex : (safePage - 1) * pageSize + rowIndex;
              const extraRowClassName = rowClassName?.(row, absoluteRowIndex) || "";
              return (
                <tr key={`row-${rowIndex}`} className={`border-t border-slate-100 ${extraRowClassName}`.trim()}>
                  {columns.map((column) => {
                    const value = row[column] ?? null;
                    const negativeClassName = typeof value === "number" && value < 0 ? "text-rose-700 font-medium" : "text-slate-700";
                    const extraCellClassName = cellClassName?.(row, column, value, absoluteRowIndex) || "";
                    return (
                      <td
                        key={`${rowIndex}-${column}`}
                        className={`px-3 py-2 align-top ${negativeClassName} ${extraCellClassName}`.trim()}
                        title={formatCell(value)}
                      >
                        {formatCell(value)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!disablePagination ? (
        <TablePagination
          page={safePage}
          pageSize={pageSize}
          totalRows={rows.length}
          hideWhenSinglePage
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      ) : null}
    </div>
  );
}
