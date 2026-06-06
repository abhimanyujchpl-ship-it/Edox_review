import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Badge, Card } from '../../components/Ui';
import {
  getSectionDetailsReportYear,
  SECTION_DETAILS_REPORT_YEARS,
  type SectionDetailCategory,
  type SectionDetailRow,
} from './sectionDetailsData';
import './ReportPage.css';

type ReportKey = 'section_details';
type SortDirection = 'asc' | 'desc';
type SectionDetailsColumnKey = 'serialNo' | 'sectionNo' | 'category' | 'description';
type SectionDetailsFilters = Partial<Record<SectionDetailsColumnKey, string[]>>;
type SectionDetailsSort = { column: SectionDetailsColumnKey; dir: SortDirection } | null;

type SectionDetailsColumn = {
  key: SectionDetailsColumnKey;
  label: string;
  align?: 'left' | 'right';
};

type SectionDetailsDisplayRow = SectionDetailRow & {
  serialNo: number;
};

type FilterPopupState = {
  open: boolean;
  column: SectionDetailsColumnKey | null;
  top: number;
  left: number;
  width: number;
  maxHeight: number;
};

const REPORT_OPTIONS: Array<{ key: ReportKey; label: string }> = [
  { key: 'section_details', label: 'Section Details' },
];

const SECTION_DETAILS_COLUMNS: SectionDetailsColumn[] = [
  { key: 'serialNo', label: 'Sl. No.', align: 'right' },
  { key: 'sectionNo', label: 'Section No.' },
  { key: 'category', label: 'Type' },
  { key: 'description', label: 'Description' },
];

const COLUMN_LABELS = SECTION_DETAILS_COLUMNS.reduce((acc, column) => {
  acc[column.key] = column.label;
  return acc;
}, {} as Record<SectionDetailsColumnKey, string>);

const DEFAULT_FILTER_POPUP: FilterPopupState = {
  open: false,
  column: null,
  top: 0,
  left: 0,
  width: 300,
  maxHeight: 420,
};

function normalizeFilterValue(value: unknown) {
  return String(value ?? '').trim();
}

function compareText(left: unknown, right: unknown) {
  return normalizeFilterValue(left).localeCompare(normalizeFilterValue(right), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

function getColumnValue(row: SectionDetailsDisplayRow, column: SectionDetailsColumnKey): string | number {
  if (column === 'serialNo') return row.serialNo;
  if (column === 'sectionNo') return row.sectionNo;
  if (column === 'category') return row.category;
  return row.description;
}

function rowMatchesColumnFilters(
  row: SectionDetailsDisplayRow,
  filters: SectionDetailsFilters,
  omitColumn?: SectionDetailsColumnKey,
) {
  for (const [column, selectedValues] of Object.entries(filters) as Array<[SectionDetailsColumnKey, string[]]>) {
    if (column === omitColumn || !selectedValues?.length) continue;
    const allowed = new Set(selectedValues.map(normalizeFilterValue));
    if (!allowed.has(normalizeFilterValue(getColumnValue(row, column)))) return false;
  }
  return true;
}

function formatCategory(category: SectionDetailCategory) {
  return <span className={`report-category-pill ${category.toLowerCase()}`}>{category}</span>;
}

function FilterHeaderIcon({ active, sortDir }: { active: boolean; sortDir: SortDirection | null }) {
  return (
    <span className={`report-filter-icon ${active || sortDir ? 'active' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 5h18l-7 8v6l-4-2v-4L3 5z" />
      </svg>
      {sortDir ? <span className="report-sort-caret">{sortDir === 'asc' ? '^' : 'v'}</span> : null}
    </span>
  );
}

function csvCell(value: unknown) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function exportRowsAsCsv(fileName: string, rows: SectionDetailsDisplayRow[]) {
  const csv = [
    ['Sl. No.', 'Section No.', 'Type', 'Description'].map(csvCell).join(','),
    ...rows.map((row) => [row.serialNo, row.sectionNo, row.category, row.description].map(csvCell).join(',')),
  ].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function ReportPage() {
  const [reportKey, setReportKey] = useState<ReportKey>('section_details');
  const [financialYear, setFinancialYear] = useState(SECTION_DETAILS_REPORT_YEARS[0]?.financialYear || '2022-23');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<SectionDetailsFilters>({});
  const [sort, setSort] = useState<SectionDetailsSort>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [filterPopup, setFilterPopup] = useState<FilterPopupState>(DEFAULT_FILTER_POPUP);
  const [filterSearch, setFilterSearch] = useState('');
  const [filterTempSelection, setFilterTempSelection] = useState<string[]>([]);
  const filterSearchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedYearData = useMemo(() => getSectionDetailsReportYear(financialYear), [financialYear]);
  const reportRows = useMemo<SectionDetailsDisplayRow[]>(
    () => selectedYearData.rows.map((row, index) => ({ ...row, serialNo: index + 1 })),
    [selectedYearData],
  );

  const searchedRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return reportRows;
    return reportRows.filter((row) =>
      [row.serialNo, row.sectionNo, row.category, row.description].join(' ').toLowerCase().includes(query),
    );
  }, [reportRows, search]);

  const filteredRows = useMemo(() => {
    const nextRows = searchedRows.filter((row) => rowMatchesColumnFilters(row, filters));
    if (!sort) return nextRows;

    return [...nextRows].sort((left, right) => {
      const leftValue = getColumnValue(left, sort.column);
      const rightValue = getColumnValue(right, sort.column);
      const result = typeof leftValue === 'number' && typeof rightValue === 'number'
        ? leftValue - rightValue
        : compareText(leftValue, rightValue);
      return sort.dir === 'asc' ? result : -result;
    });
  }, [filters, searchedRows, sort]);

  const tdsCount = useMemo(() => reportRows.filter((row) => row.category === 'TDS').length, [reportRows]);
  const tcsCount = useMemo(() => reportRows.filter((row) => row.category === 'TCS').length, [reportRows]);
  const activeFilterCount = Object.values(filters).filter((selected) => selected?.length).length;
  const showAllRows = pageSize <= 0;
  const effectivePageSize = showAllRows ? Math.max(filteredRows.length, 1) : pageSize;
  const totalPages = showAllRows ? 1 : Math.max(1, Math.ceil(filteredRows.length / effectivePageSize));
  const safePage = showAllRows ? 1 : Math.min(Math.max(1, page), totalPages);
  const pageRows = showAllRows ? filteredRows : filteredRows.slice((safePage - 1) * effectivePageSize, safePage * effectivePageSize);
  const visibleStart = pageRows.length ? (showAllRows ? 1 : (safePage - 1) * effectivePageSize + 1) : 0;
  const visibleEnd = showAllRows ? filteredRows.length : Math.min(safePage * effectivePageSize, filteredRows.length);

  useEffect(() => {
    setFilters({});
    setSort(null);
    setSearch('');
    setPage(1);
    setFilterPopup(DEFAULT_FILTER_POPUP);
  }, [financialYear, reportKey]);

  useEffect(() => {
    setPage(1);
  }, [filters, pageSize, search]);

  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  useEffect(() => {
    if (!filterPopup.open) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeFilterPopup();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [filterPopup.open]);

  function getFilterOptionsForColumn(column: SectionDetailsColumnKey) {
    const scopedRows = searchedRows.filter((row) => rowMatchesColumnFilters(row, filters, column));
    const values = [
      ...scopedRows.map((row) => normalizeFilterValue(getColumnValue(row, column))),
      ...(filters[column] || []),
    ].filter(Boolean);
    return Array.from(new Set(values)).sort(compareText);
  }

  function closeFilterPopup() {
    setFilterPopup(DEFAULT_FILTER_POPUP);
    setFilterSearch('');
    setFilterTempSelection([]);
  }

  function isColumnFiltered(column: SectionDetailsColumnKey) {
    return Boolean(filters[column]?.length);
  }

  function sortDirForColumn(column: SectionDetailsColumnKey) {
    return sort?.column === column ? sort.dir : null;
  }

  function openFilterPopup(column: SectionDetailsColumnKey, anchorEl?: HTMLElement | null) {
    const options = getFilterOptionsForColumn(column);
    const selected = filters[column]?.length ? filters[column] || [] : options;
    const width = 300;
    const maxHeight = typeof window === 'undefined' ? 420 : Math.min(420, window.innerHeight - 24);
    let top = 80;
    let left = 16;

    if (anchorEl && typeof window !== 'undefined') {
      const rect = anchorEl.getBoundingClientRect();
      top = Math.min(window.innerHeight - maxHeight - 12, rect.bottom + 6);
      left = Math.min(window.innerWidth - width - 12, rect.left);
      top = Math.max(12, top);
      left = Math.max(12, left);
    }

    setFilterSearch('');
    setFilterTempSelection(selected);
    setFilterPopup({ open: true, column, top, left, width, maxHeight });
    window.setTimeout(() => filterSearchInputRef.current?.focus(), 0);
  }

  function applyPopupFilter() {
    if (!filterPopup.column) return;
    const column = filterPopup.column;
    const allOptions = getFilterOptionsForColumn(column);
    setFilters((current) => {
      const next = { ...current };
      if (!filterTempSelection.length || filterTempSelection.length === allOptions.length) {
        delete next[column];
      } else {
        next[column] = filterTempSelection;
      }
      return next;
    });
    closeFilterPopup();
  }

  function clearPopupFilter() {
    if (!filterPopup.column) return;
    const column = filterPopup.column;
    setFilters((current) => {
      const next = { ...current };
      delete next[column];
      return next;
    });
    closeFilterPopup();
  }

  function resetTableView() {
    setFilters({});
    setSort(null);
    setSearch('');
    setPage(1);
    closeFilterPopup();
  }

  function exportCurrentRows() {
    exportRowsAsCsv(`section-details-fy-${selectedYearData.financialYear}.csv`, filteredRows);
  }

  const allPopupOptions = filterPopup.column ? getFilterOptionsForColumn(filterPopup.column) : [];
  const popupOptions = useMemo(() => {
    const query = filterSearch.trim().toLowerCase();
    if (!query) return allPopupOptions;
    return allPopupOptions.filter((option) => option.toLowerCase().includes(query));
  }, [allPopupOptions, filterSearch]);
  const popupSelection = useMemo(() => new Set(filterTempSelection), [filterTempSelection]);
  const visiblePopupOptionsSelected = popupOptions.length > 0 && popupOptions.every((option) => popupSelection.has(option));

  return (
    <div className="report-screen">
      <section className="report-header">
        <div>
          <div className="report-kicker">26AS</div>
          <h1>Report</h1>
          <div className="report-badges">
            <Badge label={REPORT_OPTIONS.find((report) => report.key === reportKey)?.label || 'Report'} kind="info" />
            <Badge label={`FY: ${selectedYearData.financialYear}`} kind="ok" />
            <Badge label={`Tax Year: ${selectedYearData.taxYear}`} kind="ok" />
          </div>
        </div>
        <div className="report-actions">
          <button type="button" onClick={resetTableView} disabled={!search && !activeFilterCount && !sort}>
            Reset View
          </button>
          <button type="button" onClick={exportCurrentRows} disabled={!filteredRows.length}>
            Export CSV
          </button>
        </div>
      </section>

      <Card title="Report Controls">
        <div className="report-control-grid">
          <div className="report-control-field">
            <label>Report</label>
            <select value={reportKey} onChange={(event) => setReportKey(event.target.value as ReportKey)}>
              {REPORT_OPTIONS.map((report) => (
                <option key={report.key} value={report.key}>{report.label}</option>
              ))}
            </select>
          </div>
          <div className="report-control-field">
            <label>FY/TAX YEAR</label>
            <select value={financialYear} onChange={(event) => setFinancialYear(event.target.value)}>
              {SECTION_DETAILS_REPORT_YEARS.map((year) => (
                <option key={year.financialYear} value={year.financialYear}>
                  FY {year.financialYear} / Tax Year {year.taxYear}
                </option>
              ))}
            </select>
          </div>
          <div className="report-control-field report-search-field">
            <label>Search</label>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Section or description"
            />
          </div>
          <div className="report-control-field">
            <label>Rows</label>
            <select value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))}>
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={0}>All</option>
            </select>
          </div>
        </div>
      </Card>

      <div className="report-stat-grid">
        <Card title="Total Sections" value={reportRows.length} tone="sky" />
        <Card title="TDS Sections" value={tdsCount} tone="mint" />
        <Card title="TCS Sections" value={tcsCount} tone="amber" />
        <Card title="Visible Rows" value={filteredRows.length} tone="rose" />
      </div>

      <Card title="Section Details">
        <div className="report-table-toolbar">
          <span>
            Showing {visibleStart}-{visibleEnd} of {filteredRows.length} rows
          </span>
          <div className="report-toolbar-actions">
            {activeFilterCount ? <Badge label={`Filters: ${activeFilterCount}`} kind="info" /> : null}
            {sort ? <Badge label={`Sort: ${COLUMN_LABELS[sort.column]} ${sort.dir.toUpperCase()}`} kind="warn" /> : null}
            {(activeFilterCount > 0 || sort || search) && (
              <button type="button" onClick={resetTableView}>
                Clear filters
              </button>
            )}
          </div>
        </div>

        <div className="report-table-shell">
          <table className="report-data-table" aria-label="Section Details report table">
            <thead>
              <tr>
                {SECTION_DETAILS_COLUMNS.map((column) => (
                  <th key={column.key} className={column.align === 'right' ? 'is-number' : ''}>
                    <button
                      type="button"
                      className="report-th-button"
                      onClick={(event) => openFilterPopup(column.key, event.currentTarget)}
                    >
                      <span>{column.label}</span>
                      <FilterHeaderIcon active={isColumnFiltered(column.key)} sortDir={sortDirForColumn(column.key)} />
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.length ? (
                pageRows.map((row) => (
                  <tr key={`${row.serialNo}-${row.sectionNo}`}>
                    <td className="report-number-cell">{row.serialNo}</td>
                    <td className="report-section-cell">{row.sectionNo}</td>
                    <td>{formatCategory(row.category)}</td>
                    <td className="report-description-cell">{row.description}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td className="report-empty-table-cell" colSpan={SECTION_DETAILS_COLUMNS.length}>
                    No section details found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="report-pagination">
          <span>Page {safePage}/{totalPages}</span>
          <div className="report-pagination-actions">
            <button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={safePage <= 1}>
              Prev
            </button>
            <button type="button" onClick={() => setPage((current) => Math.min(totalPages, current + 1))} disabled={safePage >= totalPages}>
              Next
            </button>
          </div>
        </div>
      </Card>

      {filterPopup.open && typeof document !== 'undefined'
        ? createPortal(
            <>
              <button className="report-filter-backdrop" type="button" aria-label="Close filter" onClick={closeFilterPopup} />
              <div
                className="report-filter-popup"
                style={{ top: filterPopup.top, left: filterPopup.left, width: filterPopup.width, maxHeight: filterPopup.maxHeight }}
              >
                <div className="report-filter-popup-title">
                  {filterPopup.column ? COLUMN_LABELS[filterPopup.column] : 'Filter'}
                </div>
                <div className="report-filter-sort-row">
                  <button type="button" onClick={() => filterPopup.column && setSort({ column: filterPopup.column, dir: 'asc' })}>
                    Sort A to Z
                  </button>
                  <button type="button" onClick={() => filterPopup.column && setSort({ column: filterPopup.column, dir: 'desc' })}>
                    Sort Z to A
                  </button>
                </div>
                <input
                  ref={filterSearchInputRef}
                  className="report-filter-search"
                  type="search"
                  value={filterSearch}
                  onChange={(event) => setFilterSearch(event.target.value)}
                  placeholder="Search"
                />
                <label className="report-filter-option select-all">
                  <input
                    type="checkbox"
                    checked={visiblePopupOptionsSelected}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setFilterTempSelection((current) => {
                        const next = new Set(current);
                        popupOptions.forEach((option) => {
                          if (checked) next.add(option);
                          else next.delete(option);
                        });
                        return Array.from(next);
                      });
                    }}
                  />
                  <span>(Select All)</span>
                </label>
                <div className="report-filter-option-list">
                  {popupOptions.length ? (
                    popupOptions.map((option) => (
                      <label key={option} className="report-filter-option">
                        <input
                          type="checkbox"
                          checked={popupSelection.has(option)}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setFilterTempSelection((current) => {
                              const next = new Set(current);
                              if (checked) next.add(option);
                              else next.delete(option);
                              return Array.from(next);
                            });
                          }}
                        />
                        <span>{option}</span>
                      </label>
                    ))
                  ) : (
                    <div className="report-filter-empty">No values found.</div>
                  )}
                </div>
                <div className="report-filter-actions">
                  <button type="button" onClick={clearPopupFilter}>
                    Clear Filter
                  </button>
                  <button type="button" onClick={closeFilterPopup}>
                    Cancel
                  </button>
                  <button className="primary" type="button" onClick={applyPopupFilter}>
                    Apply
                  </button>
                </div>
              </div>
            </>,
            document.body,
          )
        : null}
    </div>
  );
}
