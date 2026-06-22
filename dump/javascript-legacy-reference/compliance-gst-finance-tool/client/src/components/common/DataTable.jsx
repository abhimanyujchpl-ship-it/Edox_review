import { useState, useMemo } from 'react';
import {
  Box,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TablePagination,
  TableSortLabel,
  TextField,
  IconButton,
  Tooltip,
  Chip,
  Typography,
} from '@mui/material';
import {
  FileDownload as ExportIcon,
  FilterList as FilterIcon,
} from '@mui/icons-material';
import * as XLSX from 'xlsx';

const DataTable = ({
  title,
  rows = [],
  columns = [],
  defaultRowsPerPage = 25,
  exportFileName = 'data_export',
  showExport = true,
}) => {
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(defaultRowsPerPage);
  const [orderBy, setOrderBy] = useState('');
  const [order, setOrder] = useState('asc');
  const [filters, setFilters] = useState({});

  const handleChangePage = (event, newPage) => {
    setPage(newPage);
  };

  const handleChangeRowsPerPage = (event) => {
    setRowsPerPage(parseInt(event.target.value, 10));
    setPage(0);
  };

  const handleSort = (columnId) => {
    const isAsc = orderBy === columnId && order === 'asc';
    setOrder(isAsc ? 'desc' : 'asc');
    setOrderBy(columnId);
  };

  const handleFilterChange = (columnId, value) => {
    setFilters((prev) => ({
      ...prev,
      [columnId]: value,
    }));
    setPage(0);
  };

  const formatValue = (value, column) => {
    if (value === null || value === undefined) return '-';

    if (column.format === 'date') {
      if (!value) return '-';
      const date = new Date(value);
      return date.toLocaleDateString('en-IN');
    }

    if (column.format === 'currency') {
      const num = parseFloat(value);
      if (isNaN(num)) return '-';
      return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }

    if (column.format === 'status') {
      return (
        <Chip
          label={value}
          size="small"
          color={value === 'Matched' || value.includes('Credit') ? 'success' : 'default'}
        />
      );
    }

    if (column.format === 'mismatch') {
      return (
        <Chip
          label={value}
          size="small"
          color="error"
        />
      );
    }

    if (typeof value === 'boolean') {
      return value ? 'Yes' : 'No';
    }

    return String(value);
  };

  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      return Object.keys(filters).every((columnId) => {
        const filterValue = filters[columnId];
        if (!filterValue) return true;

        const cellValue = String(row[columnId] || '').toLowerCase();
        return cellValue.includes(filterValue.toLowerCase());
      });
    });
  }, [rows, filters]);

  const sortedRows = useMemo(() => {
    if (!orderBy) return filteredRows;

    return [...filteredRows].sort((a, b) => {
      const aValue = a[orderBy];
      const bValue = b[orderBy];

      if (aValue === null || aValue === undefined) return 1;
      if (bValue === null || bValue === undefined) return -1;

      const comparison = aValue < bValue ? -1 : aValue > bValue ? 1 : 0;
      return order === 'asc' ? comparison : -comparison;
    });
  }, [filteredRows, orderBy, order]);

  const paginatedRows = useMemo(() => {
    const start = page * rowsPerPage;
    return sortedRows.slice(start, start + rowsPerPage);
  }, [sortedRows, page, rowsPerPage]);

  const handleExport = () => {
    const exportData = sortedRows.map((row) => {
      const exportRow = {};
      columns.forEach((col) => {
        const value = row[col.id];
        if (col.format === 'currency') {
          exportRow[col.label] = parseFloat(value || 0);
        } else if (col.format === 'date') {
          exportRow[col.label] = value ? new Date(value).toLocaleDateString('en-IN') : '';
        } else {
          exportRow[col.label] = value ?? '';
        }
      });
      return exportRow;
    });

    const ws = XLSX.utils.json_to_sheet(exportData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Data');

    // Auto-size columns
    const maxWidth = 50;
    const colWidths = columns.map((col) => {
      const headerLength = col.label.length;
      const maxDataLength = Math.max(
        ...exportData.map((row) => String(row[col.label] || '').length)
      );
      return { wch: Math.min(Math.max(headerLength, maxDataLength) + 2, maxWidth) };
    });
    ws['!cols'] = colWidths;

    XLSX.writeFile(wb, `${exportFileName}_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  return (
    <Box>
      {title && (
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
          <Typography variant="h6">{title}</Typography>
          {showExport && rows.length > 0 && (
            <Tooltip title="Export to Excel">
              <IconButton onClick={handleExport} color="primary">
                <ExportIcon />
              </IconButton>
            </Tooltip>
          )}
        </Box>
      )}

      <TableContainer component={Paper} sx={{ maxHeight: 600 }}>
        <Table stickyHeader size="small">
          <TableHead>
            <TableRow>
              {columns.map((column) => (
                <TableCell
                  key={column.id}
                  sx={{
                    fontWeight: 'bold',
                    backgroundColor: 'primary.main',
                    color: 'white',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {column.type !== 'action' ? (
                    <TableSortLabel
                      active={orderBy === column.id}
                      direction={orderBy === column.id ? order : 'asc'}
                      onClick={() => handleSort(column.id)}
                      sx={{
                        color: 'white !important',
                        '& .MuiTableSortLabel-icon': {
                          color: 'white !important',
                        },
                      }}
                    >
                      {column.label}
                    </TableSortLabel>
                  ) : (
                    column.label
                  )}
                </TableCell>
              ))}
            </TableRow>
            <TableRow>
              {columns.map((column) => (
                <TableCell key={`filter-${column.id}`} sx={{ py: 1, backgroundColor: '#f5f5f5' }}>
                  {column.filter !== 'none' && column.type !== 'action' && (
                    <TextField
                      size="small"
                      placeholder={`Filter ${column.label}`}
                      value={filters[column.id] || ''}
                      onChange={(e) => handleFilterChange(column.id, e.target.value)}
                      sx={{
                        '& .MuiInputBase-root': {
                          fontSize: '0.875rem',
                          height: '32px',
                        },
                      }}
                      fullWidth
                    />
                  )}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {paginatedRows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columns.length} align="center" sx={{ py: 4 }}>
                  <Typography variant="body2" color="text.secondary">
                    No data available
                  </Typography>
                </TableCell>
              </TableRow>
            ) : (
              paginatedRows.map((row, index) => (
                <TableRow key={row.id || index} hover>
                  {columns.map((column) => (
                    <TableCell
                      key={`${row.id}-${column.id}`}
                      sx={{
                        color: column.color === 'error' && parseFloat(row[column.id]) !== 0 ? 'error.main' : 'inherit',
                        whiteSpace: 'nowrap',
                        maxWidth: 300,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {formatValue(row[column.id], column)}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>

      <TablePagination
        rowsPerPageOptions={[10, 25, 50, 100]}
        component="div"
        count={sortedRows.length}
        rowsPerPage={rowsPerPage}
        page={page}
        onPageChange={handleChangePage}
        onRowsPerPageChange={handleChangeRowsPerPage}
      />

      <Box sx={{ mt: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Typography variant="body2" color="text.secondary">
          Showing {paginatedRows.length} of {sortedRows.length} records
          {filteredRows.length !== rows.length && ` (filtered from ${rows.length} total)`}
        </Typography>
      </Box>
    </Box>
  );
};

export default DataTable;
