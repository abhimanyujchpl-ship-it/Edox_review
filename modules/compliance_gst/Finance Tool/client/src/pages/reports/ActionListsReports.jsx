import React, { useState, useEffect, useContext, useMemo } from 'react';
import {
  Box, Paper, Typography, Tabs, Tab, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, Alert, CircularProgress,
  Card, CardContent, Grid, Chip, Button, Collapse, IconButton,
} from '@mui/material';
import {
  FileDownload as ExportIcon,
  ExpandMore as ExpandIcon,
  ExpandLess as CollapseIcon,
  Email as EmailIcon,
} from '@mui/icons-material';
import { WorkspaceContext } from '../../context/WorkspaceContext';
import FinancialYearSelector from '../../components/common/FinancialYearSelector';
import ColumnVisibilityMenu from '../../components/common/ColumnVisibilityMenu';
import { operationalReportsAPI } from '../../services/api';
import { buildColumnVisibilityStyles, getVisibleColumns } from '../../utils/columnVisibility';
import { buildSectionedCsv, downloadCsv, downloadCsvFromString } from '../../utils/csv';
import { formatDisplayDate } from '../../utils/formatDate';

const fmt = (v) => Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInt = (v) => Number(v || 0).toLocaleString('en-IN');

function TabPanel({ children, value, index }) {
  return value === index ? <Box sx={{ pt: 2 }}>{children}</Box> : null;
}

function VendorRow({ row, expanded, onToggle }) {
  return (
    <>
      <TableRow>
        <TableCell>
          <IconButton size="small" onClick={onToggle}>
            {expanded ? <CollapseIcon /> : <ExpandIcon />}
          </IconButton>
        </TableCell>
        <TableCell sx={{ fontFamily: 'monospace' }}>{row.supplierGstin}</TableCell>
        <TableCell>{row.supplierName}</TableCell>
        <TableCell align="right">{fmtInt(row.invCount)}</TableCell>
        <TableCell align="right">₹{fmt(row.totalTaxable)}</TableCell>
        <TableCell align="right" sx={{ color: 'error.main', fontWeight: 'bold' }}>
          ₹{fmt(row.missingItc)}
        </TableCell>
        <TableCell>
          <Chip 
            label={row.priority} 
            size="small" 
            color={row.priority === 'High' ? 'error' : row.priority === 'Medium' ? 'warning' : 'success'}
          />
        </TableCell>
        <TableCell>{row.maxDays} days</TableCell>
      </TableRow>
      <TableRow>
        <TableCell colSpan={8} sx={{ py: 0 }}>
          <Collapse in={expanded}>
            <Box sx={{ p: 2, bgcolor: 'grey.50' }}>
              <Typography variant="subtitle2" gutterBottom>Invoices:</Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                {(row.invoices || []).slice(0, 10).map((inv, i) => (
                  <Chip key={i} label={inv} size="small" variant="outlined" />
                ))}
                {row.invoices?.length > 10 && (
                  <Chip label={`+${row.invoices.length - 10} more`} size="small" color="info" />
                )}
              </Box>
            </Box>
          </Collapse>
        </TableCell>
      </TableRow>
    </>
  );
}

export default function ActionListsReports() {
  const { selectedClient, selectedFinancialYear: fy, selectFinancialYear: setFy } = useContext(WorkspaceContext);
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [expandedRows, setExpandedRows] = useState({});

  const tabs = [
    { label: 'Vendor Follow-up (2B Missing)', key: 'vendorFollowup' },
    { label: 'Customer Follow-up (1 Missing)', key: 'customerFollowup' },
    { label: 'Invoice Errors', key: 'invoiceErrors' },
    { label: 'Upload Audit Trail', key: 'auditTrail' },
  ];
  const activeTabKey = tabs[tab].key;

  const tableColumns = useMemo(() => {
    switch (activeTabKey) {
      case 'vendorFollowup':
        return [
          { id: 'expand', label: '', export: false, hideable: false },
          { id: 'supplierGstin', label: 'Supplier GSTIN' },
          { id: 'supplierName', label: 'Supplier Name' },
          { id: 'invCount', label: 'Invoices' },
          { id: 'totalTaxable', label: 'Taxable Value' },
          { id: 'missingItc', label: 'Missing ITC' },
          { id: 'priority', label: 'Priority' },
          { id: 'maxDays', label: 'Max Age' },
        ];
      case 'customerFollowup':
        return [
          { id: 'customerGstin', label: 'Customer GSTIN' },
          { id: 'customerName', label: 'Customer Name' },
          { id: 'invCount', label: 'Invoices' },
          { id: 'totalTaxable', label: 'Taxable Value' },
          { id: 'totalTax', label: 'Tax Not Filed' },
          { id: 'priority', label: 'Priority' },
          { id: 'maxDays', label: 'Max Age' },
        ];
      case 'auditTrail':
        return [
          { id: 'file_name', label: 'File Name' },
          { id: 'upload_type', label: 'Upload Type' },
          { id: 'status', label: 'Status' },
          { id: 'records_processed', label: 'Processed' },
          { id: 'records_success', label: 'Success' },
          { id: 'records_failed', label: 'Failed' },
          { id: 'uploaded_by', label: 'Uploaded By' },
          { id: 'created_at', label: 'Date/Time', exportValue: (row) => (
            row.created_at
              ? `${formatDisplayDate(row.created_at)} ${new Date(row.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
              : ''
          ) },
        ];
      default:
        return [];
    }
  }, [activeTabKey]);

  const [visibleColumnsMap, setVisibleColumnsMap] = useState({});

  useEffect(() => {
    if (!tableColumns.length) return;
    setVisibleColumnsMap((prev) => {
      if (prev[activeTabKey]) return prev;
      return { ...prev, [activeTabKey]: tableColumns.map((col) => col.id) };
    });
  }, [activeTabKey, tableColumns]);

  const visibleColumns = visibleColumnsMap[activeTabKey] || tableColumns.map((col) => col.id);

  const handleVisibleColumnsChange = (next) => {
    setVisibleColumnsMap((prev) => ({ ...prev, [activeTabKey]: next }));
  };

  const tableSx = useMemo(
    () => buildColumnVisibilityStyles(tableColumns, visibleColumns),
    [tableColumns, visibleColumns]
  );

  const fetchReport = async () => {
    if (!selectedClient?.id || !fy?.id) return;
    setLoading(true);
    setError('');
    setExpandedRows({});
    try {
      const params = { financialYearId: fy.id };
      let res;
      switch (tabs[tab].key) {
        case 'vendorFollowup':
          res = await operationalReportsAPI.getVendorFollowup(selectedClient.id, params);
          break;
        case 'customerFollowup':
          res = await operationalReportsAPI.getCustomerFollowup(selectedClient.id, params);
          break;
        case 'invoiceErrors':
          res = await operationalReportsAPI.getInvoiceErrors(selectedClient.id, params);
          break;
        case 'auditTrail':
          res = await operationalReportsAPI.getAuditTrail(selectedClient.id, params);
          break;
        default:
          return;
      }
      setData(res.data?.data || null);
    } catch (e) {
      setError(e.response?.data?.message || 'Failed to load report');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchReport(); }, [selectedClient?.id, fy?.id, tab]);

  const exportCsv = () => {
    if (!data) return;
    const fileBase = `action_list_${tabs[tab].key}_${fy?.year || 'report'}`;

    if (activeTabKey === 'invoiceErrors') {
      const sections = [
        {
          title: 'Sales Errors',
          rows: data.salesErrors || [],
          columns: [
            { id: 'error_type', label: 'Error Type' },
            { id: 'invoice_number', label: 'Invoice No' },
            { id: 'invoice_date', label: 'Date' },
            { id: 'customer_gstin', label: 'GSTIN' },
            { id: 'customer_name', label: 'Name' },
            { id: 'taxable_value', label: 'Taxable' },
          ],
        },
        {
          title: 'Duplicate Invoices',
          rows: data.salesDuplicates || [],
          columns: [
            { id: 'invoice_number', label: 'Invoice Number' },
            { id: 'dup_count', label: 'Occurrences' },
            { id: 'dates', label: 'Dates', exportValue: (row) => (row.dates || []).map((d) => d?.substring(0, 10)).join(', ') },
          ],
        },
        {
          title: 'Purchase Errors',
          rows: data.purchaseErrors || [],
          columns: [
            { id: 'error_type', label: 'Error Type' },
            { id: 'invoice_number', label: 'Invoice No' },
            { id: 'invoice_date', label: 'Date' },
            { id: 'supplier_gstin', label: 'Supplier GSTIN' },
            { id: 'supplier_name', label: 'Supplier' },
            { id: 'taxable_value', label: 'Taxable' },
          ],
        },
      ];
      const csvString = buildSectionedCsv(sections);
      downloadCsvFromString(`${fileBase}.csv`, csvString);
      return;
    }

    const rows = data.rows || [];
    if (!rows.length) return;
    const exportColumns = getVisibleColumns(tableColumns, visibleColumns).filter((col) => col.export !== false);
    downloadCsv(`${fileBase}.csv`, rows, exportColumns);
  };

  const toggleRow = (idx) => {
    setExpandedRows(prev => ({ ...prev, [idx]: !prev[idx] }));
  };

  if (!selectedClient) {
    return <Alert severity="info">Please select a client to view reports.</Alert>;
  }

  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
        <Typography variant="h5">Operational Action Lists</Typography>
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'center' }}>
          <FinancialYearSelector
            clientId={selectedClient?.id}
            selectedFinancialYear={fy}
            onFinancialYearChange={setFy}
            showReturnPeriod={false}
          />
          <Button variant="outlined" startIcon={<ExportIcon />} onClick={exportCsv} disabled={!data}>
            Export
          </Button>
          <ColumnVisibilityMenu
            columns={tableColumns}
            visibleColumns={visibleColumns}
            onChange={handleVisibleColumnsChange}
          />
        </Box>
      </Box>

      {!fy?.id ? (
        <Alert severity="info">Select a financial year to generate the report.</Alert>
      ) : (
        <>
          <Paper sx={{ mb: 2 }}>
            <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
              {tabs.map((t) => <Tab key={t.key} label={t.label} />)}
            </Tabs>
          </Paper>

          {loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>
          ) : error ? (
            <Alert severity="error">{error}</Alert>
          ) : (
            <>
              {/* Vendor Follow-up */}
              <TabPanel value={tab} index={0}>
                {data?.summary && (
                  <Grid container spacing={2} sx={{ mb: 2 }}>
                    <Grid item xs={4}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Vendors with Missing ITC</Typography>
                        <Typography variant="h4">{fmtInt(data.summary.vendorCount)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={4}>
                      <Card sx={{ bgcolor: 'error.light' }}><CardContent>
                        <Typography>Total Missing ITC</Typography>
                        <Typography variant="h4">₹{fmt(data.summary.totalMissingItc)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={4}>
                      <Card sx={{ bgcolor: 'warning.light' }}><CardContent>
                        <Typography>High Priority Vendors</Typography>
                        <Typography variant="h4">{fmtInt(data.summary.highPriority)}</Typography>
                      </CardContent></Card>
                    </Grid>
                  </Grid>
                )}
                <Alert severity="warning" sx={{ mb: 2 }}>
                  <strong>Action Required:</strong> Follow up with these vendors to upload their GSTR-1 to reflect ITC in your GSTR-2B
                </Alert>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell width={40}></TableCell>
                        <TableCell>Supplier GSTIN</TableCell>
                        <TableCell>Supplier Name</TableCell>
                        <TableCell align="right">Invoices</TableCell>
                        <TableCell align="right">Taxable Value</TableCell>
                        <TableCell align="right">Missing ITC</TableCell>
                        <TableCell>Priority</TableCell>
                        <TableCell>Max Age</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <VendorRow 
                          key={i} 
                          row={r} 
                          expanded={!!expandedRows[i]}
                          onToggle={() => toggleRow(i)}
                        />
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={8} align="center">No vendors need follow-up! ✓</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Customer Follow-up */}
              <TabPanel value={tab} index={1}>
                {data?.summary && (
                  <Grid container spacing={2} sx={{ mb: 2 }}>
                    <Grid item xs={4}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Customers with Missing Invoices</Typography>
                        <Typography variant="h4">{fmtInt(data.summary.customerCount)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={4}>
                      <Card sx={{ bgcolor: 'warning.light' }}><CardContent>
                        <Typography>Total Tax Not in GSTR-1</Typography>
                        <Typography variant="h4">₹{fmt(data.summary.totalMissingTax)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={4}>
                      <Card><CardContent>
                        <Typography color="textSecondary">High Priority</Typography>
                        <Typography variant="h4">{fmtInt(data.summary.highPriority)}</Typography>
                      </CardContent></Card>
                    </Grid>
                  </Grid>
                )}
                <Alert severity="info" sx={{ mb: 2 }}>
                  Invoices in books not yet uploaded to GSTR-1 - needs to be filed
                </Alert>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Customer GSTIN</TableCell>
                        <TableCell>Customer Name</TableCell>
                        <TableCell align="right">Invoices</TableCell>
                        <TableCell align="right">Taxable Value</TableCell>
                        <TableCell align="right">Tax Not Filed</TableCell>
                        <TableCell>Priority</TableCell>
                        <TableCell>Max Age</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell sx={{ fontFamily: 'monospace' }}>{r.customerGstin || '-'}</TableCell>
                          <TableCell>{r.customerName}</TableCell>
                          <TableCell align="right">{fmtInt(r.invCount)}</TableCell>
                          <TableCell align="right">₹{fmt(r.totalTaxable)}</TableCell>
                          <TableCell align="right" sx={{ color: 'warning.main', fontWeight: 'bold' }}>
                            ₹{fmt(r.totalTax)}
                          </TableCell>
                          <TableCell>
                            <Chip 
                              label={r.priority} 
                              size="small" 
                              color={r.priority === 'High' ? 'error' : r.priority === 'Medium' ? 'warning' : 'success'}
                            />
                          </TableCell>
                          <TableCell>{r.maxDays} days</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={7} align="center">All sales uploaded to GSTR-1! ✓</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Invoice Errors */}
              <TabPanel value={tab} index={2}>
                {data?.summary && (
                  <Grid container spacing={2} sx={{ mb: 2 }}>
                    <Grid item xs={4}>
                      <Card sx={{ bgcolor: 'error.light' }}><CardContent>
                        <Typography>Sales Data Errors</Typography>
                        <Typography variant="h4">{fmtInt(data.summary.totalSalesErrors)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={4}>
                      <Card sx={{ bgcolor: 'warning.light' }}><CardContent>
                        <Typography>Duplicate Invoices</Typography>
                        <Typography variant="h4">{fmtInt(data.summary.totalSalesDuplicates)}</Typography>
                      </CardContent></Card>
                    </Grid>
                    <Grid item xs={4}>
                      <Card><CardContent>
                        <Typography color="textSecondary">Purchase Data Errors</Typography>
                        <Typography variant="h4">{fmtInt(data.summary.totalPurchaseErrors)}</Typography>
                      </CardContent></Card>
                    </Grid>
                  </Grid>
                )}

                <Typography variant="h6" sx={{ mt: 2, mb: 1 }}>Sales Data Errors</Typography>
                <TableContainer component={Paper} sx={{ mb: 3 }}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Error Type</TableCell>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>GSTIN</TableCell>
                        <TableCell>Name</TableCell>
                        <TableCell align="right">Taxable</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.salesErrors || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell><Chip label={r.error_type} size="small" color="error" /></TableCell>
                          <TableCell>{r.invoice_number || '-'}</TableCell>
                          <TableCell>{r.invoice_date?.substring(0, 10) || '-'}</TableCell>
                          <TableCell>{r.customer_gstin || '-'}</TableCell>
                          <TableCell>{r.customer_name}</TableCell>
                          <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.salesErrors || data.salesErrors.length === 0) && (
                        <TableRow><TableCell colSpan={6} align="center">No sales errors found ✓</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>

                <Typography variant="h6" sx={{ mb: 1 }}>Duplicate Invoices</Typography>
                <TableContainer component={Paper} sx={{ mb: 3 }}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice Number</TableCell>
                        <TableCell align="right">Occurrences</TableCell>
                        <TableCell>Dates</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.salesDuplicates || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{r.invoice_number}</TableCell>
                          <TableCell align="right">{r.dup_count}</TableCell>
                          <TableCell>{(r.dates || []).map(d => d?.substring(0, 10)).join(', ')}</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.salesDuplicates || data.salesDuplicates.length === 0) && (
                        <TableRow><TableCell colSpan={3} align="center">No duplicates ✓</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>

                <Typography variant="h6" sx={{ mb: 1 }}>Purchase Data Errors</Typography>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Error Type</TableCell>
                        <TableCell>Invoice No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>Supplier GSTIN</TableCell>
                        <TableCell>Supplier</TableCell>
                        <TableCell align="right">Taxable</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.purchaseErrors || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell><Chip label={r.error_type} size="small" color="warning" /></TableCell>
                          <TableCell>{r.invoice_number || '-'}</TableCell>
                          <TableCell>{r.invoice_date?.substring(0, 10) || '-'}</TableCell>
                          <TableCell>{r.supplier_gstin || '-'}</TableCell>
                          <TableCell>{r.supplier_name}</TableCell>
                          <TableCell align="right">{fmt(r.taxable_value)}</TableCell>
                        </TableRow>
                      ))}
                      {(!data?.purchaseErrors || data.purchaseErrors.length === 0) && (
                        <TableRow><TableCell colSpan={6} align="center">No purchase errors found ✓</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* Audit Trail */}
              <TabPanel value={tab} index={3}>
                <Alert severity="info" sx={{ mb: 2 }}>
                  Complete upload history and audit trail for this client
                </Alert>
                <TableContainer component={Paper}>
                  <Table size="small" sx={tableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>File Name</TableCell>
                        <TableCell>Upload Type</TableCell>
                        <TableCell>Status</TableCell>
                        <TableCell align="right">Processed</TableCell>
                        <TableCell align="right">Success</TableCell>
                        <TableCell align="right">Failed</TableCell>
                        <TableCell>Uploaded By</TableCell>
                        <TableCell>Date/Time</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(data?.rows || []).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{r.file_name}</TableCell>
                          <TableCell><Chip label={r.upload_type} size="small" /></TableCell>
                          <TableCell>
                            <Chip 
                              label={r.status} 
                              size="small" 
                              color={r.status === 'completed' ? 'success' : r.status === 'failed' ? 'error' : 'warning'}
                            />
                          </TableCell>
                          <TableCell align="right">{fmtInt(r.records_processed)}</TableCell>
                          <TableCell align="right" sx={{ color: 'success.main' }}>{fmtInt(r.records_success)}</TableCell>
                          <TableCell align="right" sx={{ color: 'error.main' }}>{fmtInt(r.records_failed)}</TableCell>
                          <TableCell>{r.uploaded_by}</TableCell>
                          <TableCell>
                            {r.created_at
                              ? `${formatDisplayDate(r.created_at)} ${new Date(r.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
                              : '-'}
                          </TableCell>
                        </TableRow>
                      ))}
                      {(!data?.rows || data.rows.length === 0) && (
                        <TableRow><TableCell colSpan={8} align="center">No uploads recorded</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>
            </>
          )}
        </>
      )}
    </Box>
  );
}
