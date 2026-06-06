import { useEffect, useMemo, useState } from "react";

const DEFAULT_ROWS_PER_PAGE_OPTIONS = [5, 10, 25, 50];

export type PayrollPaginationResult<T> = {
  pageRows: T[];
  page: number;
  totalPages: number;
  totalRows: number;
  rowsPerPage: number;
  startRow: number;
  endRow: number;
  rowsPerPageOptions: number[];
  setPage: (page: number) => void;
  setRowsPerPage: (rowsPerPage: number) => void;
};

export function usePayrollPagination<T>(
  rows: readonly T[],
  rowsPerPageOptions: number[] = DEFAULT_ROWS_PER_PAGE_OPTIONS,
): PayrollPaginationResult<T> {
  const normalizedOptions = useMemo(() => {
    const options = rowsPerPageOptions
      .map((option) => Number(option))
      .filter((option) => Number.isInteger(option) && option > 0);
    return options.length ? Array.from(new Set(options)).sort((a, b) => a - b) : DEFAULT_ROWS_PER_PAGE_OPTIONS;
  }, [rowsPerPageOptions]);

  const [rowsPerPage, setRowsPerPageState] = useState(normalizedOptions[1] || normalizedOptions[0] || 10);
  const [page, setPageState] = useState(1);
  const totalRows = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / rowsPerPage));

  useEffect(() => {
    if (normalizedOptions.includes(rowsPerPage)) return;
    setRowsPerPageState(normalizedOptions[1] || normalizedOptions[0] || 10);
    setPageState(1);
  }, [normalizedOptions, rowsPerPage]);

  useEffect(() => {
    setPageState((previous) => Math.min(Math.max(previous, 1), totalPages));
  }, [totalPages]);

  const startIndex = totalRows ? (page - 1) * rowsPerPage : 0;
  const endIndex = totalRows ? Math.min(startIndex + rowsPerPage, totalRows) : 0;
  const pageRows = useMemo(() => rows.slice(startIndex, endIndex), [rows, startIndex, endIndex]);

  return {
    pageRows,
    page,
    totalPages,
    totalRows,
    rowsPerPage,
    startRow: totalRows ? startIndex + 1 : 0,
    endRow: endIndex,
    rowsPerPageOptions: normalizedOptions,
    setPage: (nextPage: number) => {
      setPageState(Math.min(Math.max(nextPage, 1), totalPages));
    },
    setRowsPerPage: (nextRowsPerPage: number) => {
      if (!normalizedOptions.includes(nextRowsPerPage)) return;
      setRowsPerPageState(nextRowsPerPage);
      setPageState(1);
    },
  };
}

type PayrollTablePaginationProps = {
  pagination: Pick<
    PayrollPaginationResult<unknown>,
    | "page"
    | "totalPages"
    | "totalRows"
    | "rowsPerPage"
    | "startRow"
    | "endRow"
    | "rowsPerPageOptions"
    | "setPage"
    | "setRowsPerPage"
  >;
};

export function PayrollTablePagination({ pagination }: PayrollTablePaginationProps) {
  if (pagination.totalRows <= 0) return null;

  return (
    <div className="payroll-table-pagination">
      <label className="payroll-table-page-size">
        <span>Rows per page</span>
        <select
          value={pagination.rowsPerPage}
          onChange={(event) => pagination.setRowsPerPage(Number(event.target.value))}
          aria-label="Rows per page"
        >
          {pagination.rowsPerPageOptions.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>

      <p className="payroll-table-page-summary">
        Showing {pagination.startRow}-{pagination.endRow} of {pagination.totalRows} rows
      </p>

      <div className="payroll-table-page-actions" aria-label="Table pagination">
        <button type="button" onClick={() => pagination.setPage(1)} disabled={pagination.page <= 1}>
          First
        </button>
        <button type="button" onClick={() => pagination.setPage(pagination.page - 1)} disabled={pagination.page <= 1}>
          Prev
        </button>
        <span>
          Page {pagination.page} / {pagination.totalPages}
        </span>
        <button type="button" onClick={() => pagination.setPage(pagination.page + 1)} disabled={pagination.page >= pagination.totalPages}>
          Next
        </button>
        <button type="button" onClick={() => pagination.setPage(pagination.totalPages)} disabled={pagination.page >= pagination.totalPages}>
          Last
        </button>
      </div>
    </div>
  );
}
