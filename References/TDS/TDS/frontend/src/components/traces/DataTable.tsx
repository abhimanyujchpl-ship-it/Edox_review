import { useMemo, useState } from "react";
import {
  Box,
  Button,
  InputAdornment,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import SortIcon from "@mui/icons-material/Sort";

export type DataColumn<T> = {
  id: keyof T & string;
  label: string;
  align?: "left" | "right" | "center";
  render?: (row: T) => string | number | null;
};

type SortDirection = "asc" | "desc";

export function DataTable<T extends Record<string, unknown>>({
  rows,
  columns,
  searchPlaceholder = "Search...",
  rowsPerPageOptions = [10, 25, 50, 100],
  onRowClick
}: {
  rows: T[];
  columns: DataColumn<T>[];
  searchPlaceholder?: string;
  rowsPerPageOptions?: number[];
  onRowClick?: (row: T) => void;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(rowsPerPageOptions[1] ?? 25);
  const [sortColumn, setSortColumn] = useState<string>(columns[0]?.id ?? "");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");

  const computed = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = query
      ? rows.filter((row) =>
          columns.some((column) => {
            const value = column.render ? column.render(row) : row[column.id];
            return String(value ?? "").toLowerCase().includes(query);
          })
        )
      : rows;

    const sorted = [...filtered].sort((a, b) => {
      if (!sortColumn) return 0;
      const col = columns.find((column) => column.id === sortColumn);
      if (!col) return 0;
      const left = col.render ? col.render(a) : a[sortColumn];
      const right = col.render ? col.render(b) : b[sortColumn];
      const leftStr = String(left ?? "");
      const rightStr = String(right ?? "");
      const leftNum = Number(leftStr);
      const rightNum = Number(rightStr);
      const bothNumeric = Number.isFinite(leftNum) && Number.isFinite(rightNum);
      const result = bothNumeric
        ? leftNum - rightNum
        : leftStr.localeCompare(rightStr, undefined, { numeric: true, sensitivity: "base" });
      return sortDirection === "asc" ? result : -result;
    });

    const start = page * rowsPerPage;
    return {
      total: filtered.length,
      rows: sorted.slice(start, start + rowsPerPage)
    };
  }, [columns, page, rows, rowsPerPage, search, sortColumn, sortDirection]);

  const indicator = (columnId: string) => {
    if (columnId !== sortColumn) return <SortIcon fontSize="inherit" sx={{ ml: 0.4, opacity: 0.6 }} />;
    return sortDirection === "asc" ? <ArrowUpwardIcon fontSize="inherit" sx={{ ml: 0.4 }} /> : <ArrowDownwardIcon fontSize="inherit" sx={{ ml: 0.4 }} />;
  };

  return (
    <Box>
      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={1.2}
        sx={{
          mb: 1.4,
          alignItems: { md: "center" },
          p: 1.2,
          borderRadius: 2,
          border: "1px solid",
          borderColor: "divider",
          background: "linear-gradient(180deg, #FFFFFF 0%, #F8FBFF 100%)"
        }}
      >
        <TextField
          size="small"
          fullWidth
          placeholder={searchPlaceholder}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(0);
          }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon fontSize="small" />
              </InputAdornment>
            )
          }}
          sx={{ maxWidth: 460 }}
        />
        <TextField
          select
          size="small"
          label="Rows"
          value={rowsPerPage}
          onChange={(e) => {
            setRowsPerPage(Number(e.target.value));
            setPage(0);
          }}
          sx={{ width: 120 }}
        >
          {rowsPerPageOptions.map((value) => (
            <MenuItem value={value} key={value}>
              {value}
            </MenuItem>
          ))}
        </TextField>
      </Stack>

      <TableContainer
        sx={{
          maxHeight: 620,
          border: "1px solid",
          borderColor: "divider",
          borderRadius: 2.5,
          background: "#fff",
          boxShadow: "0 10px 30px rgba(15, 23, 42, 0.05)"
        }}
      >
        <Table stickyHeader size="small">
          <TableHead>
            <TableRow>
              {columns.map((column) => (
                <TableCell
                  key={column.id}
                  align={column.align ?? "left"}
                  sx={{
                    fontWeight: 800,
                    bgcolor: "#F8FBFF",
                    whiteSpace: "nowrap",
                    borderBottom: "1px solid",
                    borderBottomColor: "divider"
                  }}
                >
                  <Button
                    sx={{ p: 0, textTransform: "none", minWidth: 0, color: "inherit", fontWeight: 800 }}
                    endIcon={indicator(column.id)}
                    onClick={() => {
                      if (sortColumn === column.id) {
                        setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
                      } else {
                        setSortColumn(column.id);
                        setSortDirection("asc");
                      }
                    }}
                  >
                    {column.label}
                  </Button>
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {computed.rows.length ? (
              computed.rows.map((row, index) => (
                <TableRow
                  hover
                  key={index}
                  onClick={() => onRowClick?.(row)}
                  sx={{
                    "&:nth-of-type(odd)": { bgcolor: "rgba(248, 251, 255, 0.7)" },
                    cursor: onRowClick ? "pointer" : "default",
                    transition: "transform 120ms ease, box-shadow 120ms ease",
                    "&:hover": onRowClick
                      ? {
                          transform: "translateX(1px)",
                          boxShadow: "inset 0 0 0 1px rgba(29,78,216,0.18)"
                        }
                      : undefined
                  }}
                  tabIndex={onRowClick ? 0 : -1}
                  onKeyDown={(e) => {
                    if (!onRowClick) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onRowClick(row);
                    }
                  }}
                >
                  {columns.map((column) => (
                    <TableCell key={column.id} align={column.align ?? "left"} sx={{ whiteSpace: "nowrap" }}>
                      {column.render ? column.render(row) ?? "-" : String(row[column.id] ?? "-")}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={columns.length} sx={{ py: 6, textAlign: "center", color: "text.secondary" }}>
                  No rows found.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
      <TablePagination
        component="div"
        count={computed.total}
        page={Math.min(page, Math.max(Math.ceil(computed.total / rowsPerPage) - 1, 0))}
        rowsPerPage={rowsPerPage}
        onPageChange={(_, next) => setPage(next)}
        onRowsPerPageChange={(e) => {
          setRowsPerPage(Number(e.target.value));
          setPage(0);
        }}
        rowsPerPageOptions={rowsPerPageOptions}
      />
    </Box>
  );
}
