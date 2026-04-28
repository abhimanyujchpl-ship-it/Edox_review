import { useState, useCallback, useMemo, memo, useRef, useEffect } from 'react';
import { FixedSizeList as List } from 'react-window';
import {
  Table, TableHead, TableBody, TableRow, TableCell, TableContainer,
  Paper, Box, Typography, TextField, InputAdornment, IconButton,
  Chip, Checkbox, TableSortLabel, Pagination, Stack, Select, MenuItem,
  FormControl, LinearProgress
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ClearIcon from '@mui/icons-material/Clear';

/**
 * VirtualizedTable - High-performance table for large datasets
 * Uses windowing to only render visible rows
 */

const ROW_HEIGHT = 40;
const HEADER_HEIGHT = 48;

// Memoized row component for better performance
const VirtualRow = memo(({ data, index, style }) => {
  const { rows, columns, onRowClick, selectedRows, onSelectRow, selectable } = data;
  const row = rows[index];
  
  if (!row) return null;
  
  const isSelected = selectedRows?.has(row.id);
  
  return (
    <div
      style={{
        ...style,
        display: 'flex',
        alignItems: 'center',
        borderBottom: '1px solid #e0e0e0',
        backgroundColor: isSelected ? '#e3f2fd' : (index % 2 === 0 ? '#fff' : '#fafafa'),
        cursor: onRowClick ? 'pointer' : 'default',
      }}
      onClick={() => onRowClick?.(row)}
    >
      {selectable && (
        <div style={{ width: 50, padding: '0 8px', flexShrink: 0 }}>
          <Checkbox
            size="small"
            checked={isSelected}
            onChange={(e) => {
              e.stopPropagation();
              onSelectRow?.(row.id, e.target.checked);
            }}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
      {columns.map((col, colIndex) => (
        <div
          key={col.id || colIndex}
          style={{
            width: col.width || 150,
            minWidth: col.minWidth || 80,
            padding: '8px 12px',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: '0.8rem',
            textAlign: col.align || 'left',
            flexShrink: col.flex ? 0 : 1,
            flexGrow: col.flex || 0,
          }}
          title={col.render ? undefined : String(row[col.id] ?? '')}
        >
          {col.render ? col.render(row) : (row[col.id] ?? '-')}
        </div>
      ))}
    </div>
  );
});

VirtualRow.displayName = 'VirtualRow';

// Main VirtualizedTable component
const VirtualizedTable = ({
  columns,
  rows,
  height = 500,
  loading = false,
  onRowClick,
  selectable = false,
  selectedRows: externalSelectedRows,
  onSelectionChange,
  searchable = true,
  searchPlaceholder = 'Search...',
  pagination = true,
  pageSize: defaultPageSize = 100,
  stickyHeader = true,
  emptyMessage = 'No data found',
  sortable = true,
  defaultSortField,
  defaultSortOrder = 'asc',
}) => {
  const listRef = useRef(null);
  const [searchText, setSearchText] = useState('');
  const [sortField, setSortField] = useState(defaultSortField);
  const [sortOrder, setSortOrder] = useState(defaultSortOrder);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);
  const [internalSelectedRows, setInternalSelectedRows] = useState(new Set());
  
  const selectedRows = externalSelectedRows ?? internalSelectedRows;
  
  // Filter rows based on search
  const filteredRows = useMemo(() => {
    if (!searchText.trim()) return rows;
    
    const searchLower = searchText.toLowerCase();
    return rows.filter(row => {
      return columns.some(col => {
        const value = row[col.id];
        if (value == null) return false;
        return String(value).toLowerCase().includes(searchLower);
      });
    });
  }, [rows, searchText, columns]);
  
  // Sort rows
  const sortedRows = useMemo(() => {
    if (!sortField) return filteredRows;
    
    return [...filteredRows].sort((a, b) => {
      const aVal = a[sortField];
      const bVal = b[sortField];
      
      if (aVal == null && bVal == null) return 0;
      if (aVal == null) return sortOrder === 'asc' ? 1 : -1;
      if (bVal == null) return sortOrder === 'asc' ? -1 : 1;
      
      // Numeric comparison
      if (typeof aVal === 'number' && typeof bVal === 'number') {
        return sortOrder === 'asc' ? aVal - bVal : bVal - aVal;
      }
      
      // String comparison
      const comparison = String(aVal).localeCompare(String(bVal));
      return sortOrder === 'asc' ? comparison : -comparison;
    });
  }, [filteredRows, sortField, sortOrder]);
  
  // Paginate rows
  const paginatedRows = useMemo(() => {
    if (!pagination) return sortedRows;
    const startIndex = (page - 1) * pageSize;
    return sortedRows.slice(startIndex, startIndex + pageSize);
  }, [sortedRows, page, pageSize, pagination]);
  
  const totalPages = Math.ceil(sortedRows.length / pageSize);
  
  // Reset page when filter changes
  useEffect(() => {
    setPage(1);
  }, [searchText, sortField, sortOrder]);
  
  // Handle sort
  const handleSort = useCallback((field) => {
    if (sortField === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
  }, [sortField, sortOrder]);
  
  // Handle selection
  const handleSelectRow = useCallback((id, checked) => {
    const newSelected = new Set(selectedRows);
    if (checked) {
      newSelected.add(id);
    } else {
      newSelected.delete(id);
    }
    
    if (externalSelectedRows) {
      onSelectionChange?.(newSelected);
    } else {
      setInternalSelectedRows(newSelected);
    }
  }, [selectedRows, externalSelectedRows, onSelectionChange]);
  
  const handleSelectAll = useCallback((checked) => {
    const newSelected = checked ? new Set(paginatedRows.map(r => r.id)) : new Set();
    if (externalSelectedRows) {
      onSelectionChange?.(newSelected);
    } else {
      setInternalSelectedRows(newSelected);
    }
  }, [paginatedRows, externalSelectedRows, onSelectionChange]);
  
  // Calculate total width for table
  const totalWidth = useMemo(() => {
    return columns.reduce((sum, col) => sum + (col.width || 150), selectable ? 50 : 0);
  }, [columns, selectable]);
  
  const allSelected = paginatedRows.length > 0 && paginatedRows.every(r => selectedRows.has(r.id));
  const someSelected = paginatedRows.some(r => selectedRows.has(r.id)) && !allSelected;
  
  return (
    <Box sx={{ width: '100%' }}>
      {/* Search and Controls */}
      {searchable && (
        <Box sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 2 }}>
          <TextField
            size="small"
            placeholder={searchPlaceholder}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            sx={{ width: 300 }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
              endAdornment: searchText && (
                <InputAdornment position="end">
                  <IconButton size="small" onClick={() => setSearchText('')}>
                    <ClearIcon fontSize="small" />
                  </IconButton>
                </InputAdornment>
              ),
            }}
          />
          <Typography variant="body2" color="text.secondary">
            {filteredRows.length.toLocaleString()} of {rows.length.toLocaleString()} records
          </Typography>
        </Box>
      )}
      
      {/* Loading indicator */}
      {loading && <LinearProgress sx={{ mb: 1 }} />}
      
      {/* Table */}
      <TableContainer component={Paper} sx={{ maxHeight: height + HEADER_HEIGHT }}>
        {/* Header */}
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            backgroundColor: '#f5f5f5',
            borderBottom: '2px solid #e0e0e0',
            minWidth: totalWidth,
            position: stickyHeader ? 'sticky' : 'relative',
            top: 0,
            zIndex: 1,
          }}
        >
          {selectable && (
            <Box sx={{ width: 50, p: '8px', flexShrink: 0 }}>
              <Checkbox
                size="small"
                checked={allSelected}
                indeterminate={someSelected}
                onChange={(e) => handleSelectAll(e.target.checked)}
              />
            </Box>
          )}
          {columns.map((col) => (
            <Box
              key={col.id}
              sx={{
                width: col.width || 150,
                minWidth: col.minWidth || 80,
                p: '8px 12px',
                fontWeight: 600,
                fontSize: '0.75rem',
                textAlign: col.align || 'left',
                flexShrink: col.flex ? 0 : 1,
                flexGrow: col.flex || 0,
                cursor: sortable && col.sortable !== false ? 'pointer' : 'default',
                userSelect: 'none',
                display: 'flex',
                alignItems: 'center',
                gap: 0.5,
              }}
              onClick={() => sortable && col.sortable !== false && handleSort(col.id)}
            >
              {col.label}
              {sortable && col.sortable !== false && sortField === col.id && (
                <TableSortLabel
                  active
                  direction={sortOrder}
                  sx={{ '& .MuiTableSortLabel-icon': { opacity: 1 } }}
                />
              )}
            </Box>
          ))}
        </Box>
        
        {/* Body - Virtualized */}
        {paginatedRows.length === 0 ? (
          <Box sx={{ p: 4, textAlign: 'center' }}>
            <Typography color="text.secondary">{emptyMessage}</Typography>
          </Box>
        ) : (
          <List
            ref={listRef}
            height={Math.min(height, paginatedRows.length * ROW_HEIGHT)}
            itemCount={paginatedRows.length}
            itemSize={ROW_HEIGHT}
            width="100%"
            itemData={{
              rows: paginatedRows,
              columns,
              onRowClick,
              selectedRows,
              onSelectRow: handleSelectRow,
              selectable,
            }}
            style={{ minWidth: totalWidth }}
          >
            {VirtualRow}
          </List>
        )}
      </TableContainer>
      
      {/* Pagination */}
      {pagination && totalPages > 1 && (
        <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between" sx={{ mt: 2 }}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="body2">Rows per page:</Typography>
            <FormControl size="small">
              <Select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(e.target.value);
                  setPage(1);
                }}
                sx={{ minWidth: 80 }}
              >
                <MenuItem value={50}>50</MenuItem>
                <MenuItem value={100}>100</MenuItem>
                <MenuItem value={250}>250</MenuItem>
                <MenuItem value={500}>500</MenuItem>
              </Select>
            </FormControl>
          </Stack>
          <Pagination
            count={totalPages}
            page={page}
            onChange={(e, newPage) => setPage(newPage)}
            color="primary"
            showFirstButton
            showLastButton
          />
          <Typography variant="body2" color="text.secondary">
            Showing {((page - 1) * pageSize + 1).toLocaleString()} - {Math.min(page * pageSize, sortedRows.length).toLocaleString()} of {sortedRows.length.toLocaleString()}
          </Typography>
        </Stack>
      )}
    </Box>
  );
};

export default memo(VirtualizedTable);

/**
 * Utility hook for debounced search
 */
export const useDebounce = (value, delay = 300) => {
  const [debouncedValue, setDebouncedValue] = useState(value);
  
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  
  return debouncedValue;
};

/**
 * Format number with Indian number system
 */
export const formatIndianNumber = (num) => {
  if (num == null || isNaN(num)) return '-';
  return new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  }).format(num);
};
