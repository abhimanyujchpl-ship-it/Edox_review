import { useState } from 'react';
import {
  Box,
  Paper,
  Typography,
  Button,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Chip,
  CircularProgress,
  Alert,
  Card,
  CardContent,
  Grid,
  Tabs,
  Tab,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  IconButton,
  Tooltip,
} from '@mui/material';
import {
  Assessment as ReportIcon,
  CheckCircle as MatchIcon,
  Warning as MismatchIcon,
  Error as MissingIcon,
  Download as DownloadIcon,
  Print as PrintIcon,
  PictureAsPdf as PdfIcon,
  Receipt as ReceiptIcon,
  Refresh as RefreshIcon,
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { reportsAPI } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';
import FinancialYearSelector from '../../components/common/FinancialYearSelector';
import ClientSelector from '../../components/common/ClientSelector';
import { useVirtualRows } from '../../components/common/useVirtualRows';
import { getReturnPeriodRangeParams } from '../../utils/returnPeriodRange';
import { formatDisplayDate } from '../../utils/formatDate';
import { formatReturnPeriodMMMYY } from '../../utils/dateUtils';

const ReconciliationReports = () => {
  const {
    selectedClient,
    selectedFinancialYear,
    selectFinancialYear,
    selectedReturnPeriod,
    selectReturnPeriod,
    selectedReturnPeriodRange,
  } = useWorkspace();
  const rangeParams = getReturnPeriodRangeParams(selectedReturnPeriodRange);
  const [reportType, setReportType] = useState('matched');
  const [dataType, setDataType] = useState('');
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const reportRows = data?.data || [];
  const emptyColSpan = reportType === 'matched' ? 9 : 8;
  const {
    containerRef: reportTableRef,
    onScroll: onReportScroll,
    visibleRows: visibleReportRows,
    topSpacerHeight: reportTopSpacer,
    bottomSpacerHeight: reportBottomSpacer,
  } = useVirtualRows(reportRows, { rowHeight: 40, overscan: 8 });

  const fetchReport = async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id) {
      toast.error('Please select client and financial year');
      return;
    }

    try {
      setLoading(true);
      setError('');
      let response;
      const params = {
        financialYearId: selectedFinancialYear.id,
        type: dataType || undefined,
      };
      if (rangeParams) {
        Object.assign(params, rangeParams);
      } else if (selectedReturnPeriod) {
        params.returnPeriod = selectedReturnPeriod;
      }

      switch (reportType) {
        case 'matched':
          response = await reportsAPI.getMatchedReport(selectedClient.id, params);
          break;
        case 'mismatched':
          response = await reportsAPI.getMismatchedReport(selectedClient.id, params);
          break;
        case 'missing':
          response = await reportsAPI.getMissingReport(selectedClient.id, params);
          break;
        default:
          return;
      }

      const raw = response.data || {};
      setData({
        data: raw.data || [],
        count: raw.count || (raw.data || []).length,
      });
      toast.success(`${reportType} report generated!`);
    } catch (error) {
      console.error('Report error:', error);
      const message = error.response?.data?.message || 'Failed to generate report';
      setError(message);
      toast.error(message);
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  const formatCurrency = (value) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
    }).format(value || 0);
  };

  const formatDate = (value) => formatDisplayDate(value);

  const formatDateTime = (value) => {
    if (!value) return '-';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '-';
    return `${formatDisplayDate(d)} ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
  };

  const exportToExcel = () => {
    if (!data?.data || data.data.length === 0) {
      toast.error('No data to export');
      return;
    }

    const worksheet = XLSX.utils.json_to_sheet(data.data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, `${reportType}_report`);
    
    const fileName = `${selectedClient.name}_${reportType}_${selectedFinancialYear.year_name}_${new Date().toISOString().split('T')[0]}.xlsx`;
    XLSX.writeFile(workbook, fileName);
    toast.success('Excel file downloaded!');
  };

  const printReport = () => {
    window.print();
  };

  const exportToPdf = () => {
    // Create a printable version and trigger print dialog
    const printWindow = window.open('', '_blank');
    const tableHtml = generatePrintableHtml();
    printWindow.document.write(tableHtml);
    printWindow.document.close();
    printWindow.print();
  };

  const generatePrintableHtml = () => {
    const rows = data?.data || [];
    let tableRows = '';

    if (reportType === 'matched') {
      tableRows = rows.map(row => `
        <tr>
          <td>${row.type}</td>
          <td>${row.invoice_number}</td>
          <td>${formatDate(row.invoice_date)}</td>
          <td>${row.party_gstin || row.supplier_gstin || '-'}</td>
          <td style="text-align: right">${formatCurrency(row.taxable_value)}</td>
          <td>${formatReturnPeriodMMMYY(row.return_period)}</td>
        </tr>
      `).join('');
    } else if (reportType === 'mismatched') {
      tableRows = rows.map(row => `
        <tr>
          <td>${row.type}</td>
          <td>${row.invoice_number}</td>
          <td>${row.party_gstin || row.supplier_gstin || '-'}</td>
          <td style="text-align: right">${formatCurrency(row.gstr1_taxable || row.gstr2b_taxable)}</td>
          <td style="text-align: right">${formatCurrency(row.books_taxable)}</td>
          <td style="text-align: right; color: red">${formatCurrency((row.gstr1_taxable || row.gstr2b_taxable) - row.books_taxable)}</td>
        </tr>
      `).join('');
    } else {
      tableRows = rows.map(row => `
        <tr>
          <td>${row.type}</td>
          <td>${row.issue}</td>
          <td>${row.invoice_number}</td>
          <td>${formatDate(row.invoice_date)}</td>
          <td style="text-align: right">${formatCurrency(row.taxable_value)}</td>
        </tr>
      `).join('');
    }

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <title>${reportType.charAt(0).toUpperCase() + reportType.slice(1)} Transactions Report</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 20px; }
          h1 { color: #1976d2; }
          table { width: 100%; border-collapse: collapse; margin-top: 20px; }
          th, td { border: 1px solid #ddd; padding: 8px; text-align: left; }
          th { background-color: #1976d2; color: white; }
          tr:nth-child(even) { background-color: #f2f2f2; }
          .header { margin-bottom: 20px; }
          .meta { color: #666; margin-bottom: 5px; }
        </style>
      </head>
      <body>
        <div class="header">
          <h1>${reportType.charAt(0).toUpperCase() + reportType.slice(1)} Transactions Report</h1>
          <p class="meta"><strong>Client:</strong> ${selectedClient.name}</p>
          <p class="meta"><strong>Financial Year:</strong> ${selectedFinancialYear.year_name}</p>
          <p class="meta"><strong>Generated:</strong> ${formatDateTime(new Date())}</p>
          <p class="meta"><strong>Total Records:</strong> ${data?.count || 0}</p>
        </div>
        <table>
          <thead>
            <tr>
              ${reportType === 'matched' ? '<th>Type</th><th>Invoice No</th><th>Date</th><th>GSTIN</th><th>Taxable Value</th><th>Period</th>' : ''}
              ${reportType === 'mismatched' ? '<th>Type</th><th>Invoice No</th><th>GSTIN</th><th>GST Value</th><th>Books Value</th><th>Difference</th>' : ''}
              ${reportType === 'missing' ? '<th>Type</th><th>Issue</th><th>Invoice No</th><th>Date</th><th>Taxable Value</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${tableRows}
          </tbody>
        </table>
      </body>
      </html>
    `;
  };

  if (!selectedClient) {
    return (
      <Box sx={{ p: 2 }} className="fade-in">
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <ReportIcon sx={{ color: '#ec4899', fontSize: 28 }} />
            <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">Reconciliation Reports</Typography>
          </Box>
          <ClientSelector />
        </Box>
        <Alert severity="info" sx={{ borderRadius: 3, background: 'linear-gradient(135deg, #3b82f610 0%, #6366f110 100%)', border: '1px solid #6366f130' }}>Please select a client to get started.</Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2 }} className="fade-in printable-content">
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ReportIcon sx={{ color: '#ec4899', fontSize: 28 }} />
          <Typography variant="h5" component="h1" fontWeight="bold" className="gradient-text">
            Reconciliation Reports
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ClientSelector />
          <Tooltip title="Export to Excel">
            <IconButton onClick={exportToExcel} disabled={!data?.data?.length}>
              <DownloadIcon />
            </IconButton>
          </Tooltip>
          <Tooltip title="Export to PDF">
            <IconButton onClick={exportToPdf} disabled={!data?.data?.length}>
              <PdfIcon />
            </IconButton>
          </Tooltip>
          <Tooltip title="Print">
            <IconButton onClick={printReport} disabled={!data?.data?.length}>
              <PrintIcon />
            </IconButton>
          </Tooltip>
        </Box>
      </Box>

      {/* Filters */}
      <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }} className="card-hover">
        <Grid container spacing={2} alignItems="center">
          <Grid item xs={12} sm={6} md={3}>
            <FinancialYearSelector
              clientId={selectedClient.id}
              selectedFinancialYear={selectedFinancialYear}
              onFinancialYearChange={selectFinancialYear}
              selectedReturnPeriod={selectedReturnPeriod}
              onReturnPeriodChange={selectReturnPeriod}
              showFilingFrequency={true}
            />
          </Grid>
          <Grid item xs={12} sm={6} md={2}>
            <FormControl fullWidth size="small">
              <InputLabel>Report Type</InputLabel>
              <Select
                value={reportType}
                label="Report Type"
                onChange={(e) => setReportType(e.target.value)}
              >
                <MenuItem value="matched">Matched</MenuItem>
                <MenuItem value="mismatched">Mismatched</MenuItem>
                <MenuItem value="missing">Missing</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={6} md={2}>
            <FormControl fullWidth size="small">
              <InputLabel>Data Type</InputLabel>
              <Select
                value={dataType}
                label="Data Type"
                onChange={(e) => setDataType(e.target.value)}
              >
                <MenuItem value="">All</MenuItem>
                <MenuItem value="sales">Sales Only</MenuItem>
                <MenuItem value="purchases">Purchases Only</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid item>
            <Button
              variant="contained"
              startIcon={loading ? <CircularProgress size={20} color="inherit" /> : <RefreshIcon />}
              onClick={fetchReport}
              disabled={loading || !selectedFinancialYear}
            >
              Generate Report
            </Button>
          </Grid>
        </Grid>
      </Paper>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {/* Report Type Tabs */}
      <Paper sx={{ mb: 3 }}>
        <Tabs 
          value={reportType} 
          onChange={(e, v) => { setReportType(v); setData(null); }}
          sx={{ borderBottom: 1, borderColor: 'divider' }}
        >
          <Tab value="matched" label="Matched Transactions" icon={<MatchIcon color="success" />} iconPosition="start" />
          <Tab value="mismatched" label="Mismatched Transactions" icon={<MismatchIcon color="warning" />} iconPosition="start" />
          <Tab value="missing" label="Missing Transactions" icon={<MissingIcon color="error" />} iconPosition="start" />
        </Tabs>
      </Paper>

      {/* Summary Cards */}
      {data && (
        <Grid container spacing={2} sx={{ mb: 3 }}>
          <Grid item xs={12} sm={6} md={3}>
            <Card>
              <CardContent sx={{ textAlign: 'center' }}>
                <Typography color="text.secondary" variant="body2">Total Records</Typography>
                <Typography variant="h3" fontWeight="bold" color="primary.main">{data.count}</Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} sm={6} md={3}>
            <Card>
              <CardContent sx={{ textAlign: 'center' }}>
                <Typography color="text.secondary" variant="body2">Sales</Typography>
                <Typography variant="h4" fontWeight="bold">
                  {data.data.filter(d => d.type === 'sales').length}
                </Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} sm={6} md={3}>
            <Card>
              <CardContent sx={{ textAlign: 'center' }}>
                <Typography color="text.secondary" variant="body2">Purchases</Typography>
                <Typography variant="h4" fontWeight="bold">
                  {data.data.filter(d => d.type === 'purchases').length}
                </Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} sm={6} md={3}>
            <Card>
              <CardContent sx={{ textAlign: 'center' }}>
                <Typography color="text.secondary" variant="body2">Status</Typography>
                <Chip 
                  label={reportType.charAt(0).toUpperCase() + reportType.slice(1)}
                  color={reportType === 'matched' ? 'success' : reportType === 'mismatched' ? 'warning' : 'error'}
                />
              </CardContent>
            </Card>
          </Grid>
        </Grid>
      )}

      {/* Data Table */}
      {data && (
        <Paper>
          <TableContainer sx={{ maxHeight: 560, overflow: 'auto' }} ref={reportTableRef} onScroll={onReportScroll}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <TableCell>Type</TableCell>
                  {reportType === 'missing' && <TableCell>Issue</TableCell>}
                  <TableCell>GSTIN</TableCell>
                  <TableCell>Invoice No</TableCell>
                  <TableCell>Date</TableCell>
                  {reportType === 'matched' && (
                    <>
                      <TableCell align="right">Taxable Value</TableCell>
                      <TableCell align="right">IGST</TableCell>
                      <TableCell align="right">CGST</TableCell>
                      <TableCell align="right">SGST</TableCell>
                    </>
                  )}
                  {reportType === 'mismatched' && (
                    <>
                      <TableCell align="right">GST Taxable</TableCell>
                      <TableCell align="right">Books Taxable</TableCell>
                      <TableCell align="right">Difference</TableCell>
                    </>
                  )}
                  {reportType === 'missing' && (
                    <>
                      <TableCell align="right">Taxable Value</TableCell>
                      <TableCell align="right">Total Tax</TableCell>
                    </>
                  )}
                  <TableCell>Period</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {reportRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={emptyColSpan} align="center" sx={{ py: 4 }}>
                      <Typography color="text.secondary">No {reportType} transactions found</Typography>
                    </TableCell>
                  </TableRow>
                ) : (
                  <>
                    {reportTopSpacer > 0 && (
                      <TableRow>
                        <TableCell colSpan={emptyColSpan} sx={{ p: 0, height: reportTopSpacer, borderBottom: 'none' }} />
                      </TableRow>
                    )}
                    {visibleReportRows.map((row, idx) => (
                      <TableRow key={idx} hover sx={{ height: 40 }}>
                      <TableCell>
                        <Chip 
                          label={row.type} 
                          size="small" 
                          color={row.type === 'sales' ? 'primary' : 'secondary'} 
                        />
                      </TableCell>
                      {reportType === 'missing' && (
                        <TableCell>
                          <Chip 
                            label={row.issue?.replace(/_/g, ' ')} 
                            size="small" 
                            color="error" 
                            variant="outlined"
                          />
                        </TableCell>
                      )}
                      <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.85rem' }}>
                        {row.party_gstin || row.supplier_gstin || row.customer_gstin || '-'}
                      </TableCell>
                      <TableCell>{row.invoice_number}</TableCell>
                      <TableCell>{formatDate(row.invoice_date)}</TableCell>
                      {reportType === 'matched' && (
                        <>
                          <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.cgst)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.sgst)}</TableCell>
                        </>
                      )}
                      {reportType === 'mismatched' && (
                        <>
                          <TableCell align="right">{formatCurrency(row.gstr1_taxable || row.gstr2b_taxable)}</TableCell>
                          <TableCell align="right">{formatCurrency(row.books_taxable)}</TableCell>
                          <TableCell align="right" sx={{ color: 'error.main', fontWeight: 'bold' }}>
                            {formatCurrency((row.gstr1_taxable || row.gstr2b_taxable) - row.books_taxable)}
                          </TableCell>
                        </>
                      )}
                      {reportType === 'missing' && (
                        <>
                          <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
                          <TableCell align="right">
                            {formatCurrency(parseFloat(row.igst || 0) + parseFloat(row.cgst || 0) + parseFloat(row.sgst || 0))}
                          </TableCell>
                        </>
                      )}
                      <TableCell>{formatReturnPeriodMMMYY(row.return_period)}</TableCell>
                    </TableRow>
                    ))}
                    {reportBottomSpacer > 0 && (
                      <TableRow>
                        <TableCell colSpan={emptyColSpan} sx={{ p: 0, height: reportBottomSpacer, borderBottom: 'none' }} />
                      </TableRow>
                    )}
                  </>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      )}

      {!data && !loading && (
        <Paper sx={{ p: 6, textAlign: 'center' }}>
          <ReportIcon sx={{ fontSize: 80, color: 'text.secondary', mb: 2 }} />
          <Typography variant="h6" color="text.secondary">
            Select options and click "Generate Report" to view transactions
          </Typography>
        </Paper>
      )}

      {/* Print Styles */}
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .printable-content, .printable-content * { visibility: visible; }
          .printable-content { position: absolute; left: 0; top: 0; width: 100%; }
          button, .MuiIconButton-root, .MuiTabs-root { display: none !important; }
        }
      `}</style>
    </Box>
  );
};

export default ReconciliationReports;
