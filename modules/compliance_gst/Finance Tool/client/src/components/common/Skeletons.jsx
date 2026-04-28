import { Box, Skeleton, Card, CardContent, Grid, Table, TableBody, TableCell, TableHead, TableRow, TableContainer, Paper } from '@mui/material';

/**
 * Skeleton loader for summary scorecards
 */
export const ScorecardSkeleton = ({ count = 6 }) => (
  <Grid container spacing={2} sx={{ mb: 3 }}>
    {Array.from({ length: count }).map((_, i) => (
      <Grid item xs={12} sm={6} md={2} key={i}>
        <Card>
          <CardContent>
            <Skeleton variant="text" width="60%" height={20} sx={{ mb: 1 }} />
            <Skeleton variant="text" width="80%" height={32} />
          </CardContent>
        </Card>
      </Grid>
    ))}
  </Grid>
);

/**
 * Skeleton loader for table rows
 */
export const TableRowSkeleton = ({ columns = 8, rows = 10 }) => (
  <TableBody>
    {Array.from({ length: rows }).map((_, rowIndex) => (
      <TableRow key={rowIndex}>
        {Array.from({ length: columns }).map((_, colIndex) => (
          <TableCell key={colIndex}>
            <Skeleton variant="text" width={colIndex === 0 ? '80%' : '60%'} />
          </TableCell>
        ))}
      </TableRow>
    ))}
  </TableBody>
);

/**
 * Full table skeleton with header and rows
 */
export const TableSkeleton = ({ columns = 8, rows = 10, headers = [] }) => (
  <TableContainer component={Paper} sx={{ maxHeight: 'calc(100vh - 420px)' }}>
    <Table size="small" stickyHeader>
      <TableHead>
        <TableRow>
          {headers.length > 0 
            ? headers.map((h, i) => <TableCell key={i}><Skeleton variant="text" width="70%" /></TableCell>)
            : Array.from({ length: columns }).map((_, i) => (
                <TableCell key={i}><Skeleton variant="text" width="70%" /></TableCell>
              ))
          }
        </TableRow>
      </TableHead>
      <TableRowSkeleton columns={columns} rows={rows} />
    </Table>
  </TableContainer>
);

/**
 * Page-level skeleton loader
 */
export const PageSkeleton = ({ showScorecard = true, tableColumns = 8 }) => (
  <Box sx={{ p: 2 }} className="fade-in">
    {/* Header skeleton */}
    <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2 }}>
      <Skeleton variant="text" width={200} height={40} />
      <Box sx={{ display: 'flex', gap: 1 }}>
        <Skeleton variant="rounded" width={40} height={40} />
        <Skeleton variant="rounded" width={40} height={40} />
        <Skeleton variant="rounded" width={40} height={40} />
      </Box>
    </Box>

    {/* Selector skeleton */}
    <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }}>
      <Box sx={{ display: 'flex', gap: 2 }}>
        <Skeleton variant="rounded" width={150} height={40} />
        <Skeleton variant="rounded" width={150} height={40} />
        <Skeleton variant="rounded" width={150} height={40} />
      </Box>
    </Paper>

    {/* Scorecard skeleton */}
    {showScorecard && <ScorecardSkeleton />}

    {/* Tabs skeleton */}
    <Box sx={{ mb: 2, display: 'flex', gap: 2 }}>
      {Array.from({ length: 4 }).map((_, i) => (
        <Skeleton key={i} variant="rounded" width={100} height={36} />
      ))}
    </Box>

    {/* Table skeleton */}
    <TableSkeleton columns={tableColumns} />
  </Box>
);

/**
 * Card skeleton for dashboard widgets
 */
export const DashboardCardSkeleton = () => (
  <Card sx={{ height: '100%' }}>
    <CardContent>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2 }}>
        <Skeleton variant="circular" width={40} height={40} />
        <Skeleton variant="text" width={60} />
      </Box>
      <Skeleton variant="text" width="50%" height={24} sx={{ mb: 1 }} />
      <Skeleton variant="text" width="80%" height={36} />
    </CardContent>
  </Card>
);

/**
 * List item skeleton
 */
export const ListItemSkeleton = ({ count = 5, showAvatar = true }) => (
  <Box>
    {Array.from({ length: count }).map((_, i) => (
      <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: 2, py: 1.5, px: 2 }}>
        {showAvatar && <Skeleton variant="circular" width={36} height={36} />}
        <Box sx={{ flex: 1 }}>
          <Skeleton variant="text" width="60%" />
          <Skeleton variant="text" width="40%" height={16} />
        </Box>
        <Skeleton variant="rounded" width={60} height={24} />
      </Box>
    ))}
  </Box>
);

export default {
  ScorecardSkeleton,
  TableRowSkeleton,
  TableSkeleton,
  PageSkeleton,
  DashboardCardSkeleton,
  ListItemSkeleton,
};
