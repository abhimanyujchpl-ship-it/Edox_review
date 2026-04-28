import React, { useState, useEffect, useMemo } from 'react';
import {
  Box,
  Typography,
  Paper,
  Grid,
  Card,
  CardContent,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  TableContainer,
  Chip,
  IconButton,
  Tooltip,
  CircularProgress,
  Alert,
  Collapse,
  Divider,
  Dialog,
  DialogTitle,
  DialogContent,
  Button,
  LinearProgress,
} from '@mui/material';
import {
  ExpandMore as ExpandMoreIcon,
  ExpandLess as ExpandLessIcon,
  Refresh as RefreshIcon,
  Download as DownloadIcon,
  Info as InfoIcon,
  Close as CloseIcon,
  Receipt as ReceiptIcon,
  Business as BusinessIcon,
  LocalShipping as ShippingIcon,
  Description as DescriptionIcon,
  AccountBalance as AccountBalanceIcon,
} from '@mui/icons-material';
import { toast } from 'react-hot-toast';
import { useWorkspace } from '../../context/WorkspaceContext';
import { filingReportsAPI } from '../../services/api';
import ClientSelector from '../../components/common/ClientSelector';
import FinancialYearSelector from '../../components/common/FinancialYearSelector';
import { getReturnPeriodRangeParams, getReturnPeriodRangeKey } from '../../utils/returnPeriodRange';
import { buildSectionedCsv, downloadCsvFromString } from '../../utils/csv';

const formatCurrency = (value) => {
  const num = parseFloat(value);
  if (value === null || value === undefined || isNaN(num)) return '₹0';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
};

const formatDate = (date) => {
  if (!date) return '-';
  try {
    return new Date(date).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '-';
  }
};

const formatReturnPeriod = (period) => {
  if (!period || period.length < 6) return period || '-';
  const monthNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const month = parseInt(period.substring(0, 2), 10);
  const year = period.substring(4); // Last 2 digits
  if (month < 1 || month > 12) return period;
  return `${monthNames[month - 1]}${year}`;
};

// Summary Card Component
const SummaryCard = ({ title, value, subtitle, icon: Icon, color = '#1976d2' }) => (
  <Card sx={{ height: '100%', borderLeft: `4px solid ${color}` }}>
    <CardContent sx={{ p: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <Box>
          <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', fontWeight: 600 }}>
            {title}
          </Typography>
          <Typography variant="h5" sx={{ fontWeight: 700, color, mt: 0.5 }}>
            {value}
          </Typography>
          {subtitle && (
            <Typography variant="caption" color="text.secondary">
              {subtitle}
            </Typography>
          )}
        </Box>
        {Icon && (
          <Box sx={{ p: 1, borderRadius: 1, bgcolor: `${color}15` }}>
            <Icon sx={{ color, fontSize: 24 }} />
          </Box>
        )}
      </Box>
    </CardContent>
  </Card>
);

// Schedule Section Component
const ScheduleSection = ({ title, code, data, summary, onExpand, expanded, onDrilldown, icon: Icon }) => {
  const hasData = data && (Array.isArray(data) ? data.length > 0 : Object.keys(data).length > 0);
  
  return (
    <Paper sx={{ mb: 2, overflow: 'hidden' }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          p: 2,
          bgcolor: expanded ? '#f5f5f5' : 'white',
          cursor: 'pointer',
          '&:hover': { bgcolor: '#f0f0f0' },
        }}
        onClick={() => hasData && onExpand()}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          {Icon && <Icon sx={{ color: '#1976d2' }} />}
          <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              {code} - {title}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {summary?.count || 0} records
            </Typography>
          </Box>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 3 }}>
          <Box sx={{ textAlign: 'right' }}>
            <Typography variant="body2" color="text.secondary">Taxable Value</Typography>
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
              {formatCurrency(summary?.taxable_value)}
            </Typography>
          </Box>
          <Box sx={{ textAlign: 'right' }}>
            <Typography variant="body2" color="text.secondary">Total Tax</Typography>
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
              {formatCurrency((summary?.igst || 0) + (summary?.cgst || 0) + (summary?.sgst || 0))}
            </Typography>
          </Box>
          {hasData && (
            <IconButton size="small">
              {expanded ? <ExpandLessIcon /> : <ExpandMoreIcon />}
            </IconButton>
          )}
        </Box>
      </Box>
      
      <Collapse in={expanded}>
        <Divider />
        <Box sx={{ p: 2 }}>
          {code === 'B2B' ? (
            <B2BTable data={data} onDrilldown={onDrilldown} />
          ) : (
            <InvoiceTable data={data} />
          )}
        </Box>
      </Collapse>
    </Paper>
  );
};

// B2B Table - Grouped by GSTIN
const B2BTable = ({ data, onDrilldown }) => {
  const [expandedGstin, setExpandedGstin] = useState(null);
  
  if (!data || data.length === 0) {
    return <Alert severity="info">No data available</Alert>;
  }
  
  return (
    <TableContainer>
      <Table size="small">
        <TableHead>
          <TableRow sx={{ bgcolor: '#f5f5f5' }}>
            <TableCell width={40}></TableCell>
            <TableCell sx={{ fontWeight: 600 }}>GSTIN</TableCell>
            <TableCell sx={{ fontWeight: 600 }}>Party Name</TableCell>
            <TableCell align="center" sx={{ fontWeight: 600 }}>Invoices</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600 }}>Taxable Value</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600 }}>IGST</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600 }}>CGST</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600 }}>SGST</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {data.map((party, idx) => (
            <React.Fragment key={party.gstin || idx}>
              <TableRow
                sx={{ cursor: 'pointer', '&:hover': { bgcolor: '#f9f9f9' } }}
                onClick={() => setExpandedGstin(expandedGstin === party.gstin ? null : party.gstin)}
              >
                <TableCell>
                  <IconButton size="small">
                    {expandedGstin === party.gstin ? <ExpandLessIcon /> : <ExpandMoreIcon />}
                  </IconButton>
                </TableCell>
                <TableCell>
                  <Chip label={party.gstin} size="small" variant="outlined" />
                </TableCell>
                <TableCell>{party.customer_name}</TableCell>
                <TableCell align="center">{party.invoice_count}</TableCell>
                <TableCell align="right">{formatCurrency(party.total_taxable)}</TableCell>
                <TableCell align="right">{formatCurrency(party.total_igst)}</TableCell>
                <TableCell align="right">{formatCurrency(party.total_cgst)}</TableCell>
                <TableCell align="right">{formatCurrency(party.total_sgst)}</TableCell>
              </TableRow>
              {expandedGstin === party.gstin && (
                <TableRow>
                  <TableCell colSpan={8} sx={{ p: 0, bgcolor: '#fafafa' }}>
                    <Box sx={{ p: 2 }}>
                      <InvoiceTable data={party.invoices} />
                    </Box>
                  </TableCell>
                </TableRow>
              )}
            </React.Fragment>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
};

// Generic Invoice Table
const InvoiceTable = ({ data }) => {
  if (!data || data.length === 0) {
    return <Alert severity="info">No data available</Alert>;
  }
  
  return (
    <TableContainer sx={{ maxHeight: 400 }}>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            <TableCell sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>Invoice No</TableCell>
            <TableCell sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>Date</TableCell>
            <TableCell sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>Return Period</TableCell>
            <TableCell sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>Party</TableCell>
            <TableCell sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>GSTIN</TableCell>
            <TableCell sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>POS</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>Taxable</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>IGST</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>CGST</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>SGST</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {data.map((inv, idx) => (
            <TableRow key={inv.id || idx} sx={{ '&:hover': { bgcolor: '#f9f9f9' } }}>
              <TableCell>{inv.invoice_number}</TableCell>
              <TableCell>{formatDate(inv.invoice_date)}</TableCell>
              <TableCell>
                <Chip label={formatReturnPeriod(inv.return_period)} size="small" variant="outlined" sx={{ fontSize: '0.65rem' }} />
              </TableCell>
              <TableCell>{inv.customer_name || inv.party_name || '-'}</TableCell>
              <TableCell>
                {inv.customer_gstin ? (
                  <Chip label={inv.customer_gstin} size="small" variant="outlined" sx={{ fontSize: '0.7rem' }} />
                ) : '-'}
              </TableCell>
              <TableCell>{inv.place_of_supply || '-'}</TableCell>
              <TableCell align="right">{formatCurrency(inv.taxable_value)}</TableCell>
              <TableCell align="right">{formatCurrency(inv.igst)}</TableCell>
              <TableCell align="right">{formatCurrency(inv.cgst)}</TableCell>
              <TableCell align="right">{formatCurrency(inv.sgst)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
};

// HSN Summary Table
const HSNSummaryTable = ({ data }) => {
  if (!data || data.length === 0) {
    return <Alert severity="info">No HSN data available</Alert>;
  }
  
  const totals = data.reduce((acc, row) => ({
    quantity: acc.quantity + (row.quantity || 0),
    taxable_value: acc.taxable_value + (row.taxable_value || 0),
    igst: acc.igst + (row.igst || 0),
    cgst: acc.cgst + (row.cgst || 0),
    sgst: acc.sgst + (row.sgst || 0),
    cess: acc.cess + (row.cess || 0),
  }), { quantity: 0, taxable_value: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 });

  return (
    <TableContainer>
      <Table size="small">
        <TableHead>
          <TableRow sx={{ bgcolor: '#f5f5f5' }}>
            <TableCell sx={{ fontWeight: 600 }}>HSN Code</TableCell>
            <TableCell sx={{ fontWeight: 600 }}>Description</TableCell>
            <TableCell sx={{ fontWeight: 600 }}>UQC</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600 }}>Qty</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600 }}>Rate %</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600 }}>Taxable Value</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600 }}>IGST</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600 }}>CGST</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600 }}>SGST</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {data.map((row, idx) => (
            <TableRow key={idx} sx={{ '&:hover': { bgcolor: '#f9f9f9' } }}>
              <TableCell>
                <Chip label={row.hsn_code || 'NA'} size="small" variant="outlined" />
              </TableCell>
              <TableCell sx={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {row.description || '-'}
              </TableCell>
              <TableCell>{row.uqc || 'NOS'}</TableCell>
              <TableCell align="right">{row.quantity}</TableCell>
              <TableCell align="right">{row.rate}%</TableCell>
              <TableCell align="right">{formatCurrency(row.taxable_value)}</TableCell>
              <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
              <TableCell align="right">{formatCurrency(row.cgst)}</TableCell>
              <TableCell align="right">{formatCurrency(row.sgst)}</TableCell>
            </TableRow>
          ))}
          <TableRow sx={{ bgcolor: '#e3f2fd' }}>
            <TableCell colSpan={3} sx={{ fontWeight: 700 }}>Total</TableCell>
            <TableCell align="right" sx={{ fontWeight: 700 }}>{totals.quantity}</TableCell>
            <TableCell></TableCell>
            <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(totals.taxable_value)}</TableCell>
            <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(totals.igst)}</TableCell>
            <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(totals.cgst)}</TableCell>
            <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(totals.sgst)}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </TableContainer>
  );
};

// Document Summary Table
const DocumentSummaryTable = ({ data }) => {
  if (!data || data.length === 0) {
    return <Alert severity="info">No document summary available</Alert>;
  }
  
  return (
    <TableContainer>
      <Table size="small">
        <TableHead>
          <TableRow sx={{ bgcolor: '#f5f5f5' }}>
            <TableCell sx={{ fontWeight: 600 }}>Document Type</TableCell>
            <TableCell sx={{ fontWeight: 600 }}>From</TableCell>
            <TableCell sx={{ fontWeight: 600 }}>To</TableCell>
            <TableCell align="center" sx={{ fontWeight: 600 }}>Total</TableCell>
            <TableCell align="center" sx={{ fontWeight: 600 }}>Cancelled</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {data.map((row, idx) => (
            <TableRow key={idx}>
              <TableCell>{row.doc_type}</TableCell>
              <TableCell>{row.from}</TableCell>
              <TableCell>{row.to}</TableCell>
              <TableCell align="center">{row.total}</TableCell>
              <TableCell align="center">{row.cancelled}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
};

const Gstr1Filing = () => {
  const {
    selectedClient,
    selectedFinancialYear,
    selectFinancialYear,
    selectedReturnPeriod,
    selectReturnPeriod,
    selectedReturnPeriodRange,
  } = useWorkspace();
  const rangeParams = getReturnPeriodRangeParams(selectedReturnPeriodRange);
  const hasRange = !!rangeParams;
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [expandedSections, setExpandedSections] = useState({});

  const fetchData = async () => {
    if (!selectedClient?.id || !selectedFinancialYear?.id || (!selectedReturnPeriod && !hasRange)) {
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const params = { financialYearId: selectedFinancialYear.id };
      if (rangeParams) {
        Object.assign(params, rangeParams);
      } else {
        params.returnPeriod = selectedReturnPeriod;
      }
      const response = await filingReportsAPI.getGstr1Filing(selectedClient.id, params);
      
      if (response.data.success) {
        setData(response.data.data);
      } else {
        setError(response.data.message || 'Failed to fetch data');
      }
    } catch (err) {
      console.error('Error fetching GSTR-1 filing data:', err);
      setError(err.response?.data?.message || 'Failed to fetch GSTR-1 filing data');
      toast.error('Failed to load GSTR-1 filing data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedClient?.id && selectedFinancialYear?.id && (selectedReturnPeriod || hasRange)) {
      fetchData();
    }
  }, [selectedClient?.id, selectedFinancialYear?.id, selectedReturnPeriod, selectedReturnPeriodRange?.from, selectedReturnPeriodRange?.to]);

  const toggleSection = (section) => {
    setExpandedSections(prev => ({
      ...prev,
      [section]: !prev[section]
    }));
  };

  const handleExportCsv = () => {
    if (!data) return;

    const buildInvoiceRows = (rows = []) => rows.map((inv) => ({
      invoice_number: inv.invoice_number,
      invoice_date: inv.invoice_date,
      party_name: inv.customer_name || inv.party_name || inv.receiver_name || '-',
      gstin: inv.customer_gstin || inv.party_gstin || inv.receiver_gstin || '-',
      place_of_supply: inv.place_of_supply || '-',
      taxable_value: inv.taxable_value,
      igst: inv.igst,
      cgst: inv.cgst,
      sgst: inv.sgst,
    }));

    const sections = [
      {
        title: 'B2B - Party Summary',
        rows: (data.schedules?.b2b || []).map((party) => ({
          gstin: party.gstin,
          party_name: party.customer_name,
          invoice_count: party.invoice_count,
          taxable_value: party.total_taxable,
          igst: party.total_igst,
          cgst: party.total_cgst,
          sgst: party.total_sgst,
        })),
        columns: [
          { id: 'gstin', label: 'GSTIN' },
          { id: 'party_name', label: 'Party Name' },
          { id: 'invoice_count', label: 'Invoices' },
          { id: 'taxable_value', label: 'Taxable Value' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
        ],
      },
      {
        title: 'B2C Large',
        rows: buildInvoiceRows(data.schedules?.b2cLarge || []),
        columns: [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'party_name', label: 'Party' },
          { id: 'gstin', label: 'GSTIN' },
          { id: 'place_of_supply', label: 'POS' },
          { id: 'taxable_value', label: 'Taxable' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
        ],
      },
      {
        title: 'B2C Small',
        rows: buildInvoiceRows(data.schedules?.b2cSmall || []),
        columns: [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'party_name', label: 'Party' },
          { id: 'gstin', label: 'GSTIN' },
          { id: 'place_of_supply', label: 'POS' },
          { id: 'taxable_value', label: 'Taxable' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
        ],
      },
      {
        title: 'CDNR',
        rows: buildInvoiceRows(data.schedules?.cdnr || []),
        columns: [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'party_name', label: 'Party' },
          { id: 'gstin', label: 'GSTIN' },
          { id: 'place_of_supply', label: 'POS' },
          { id: 'taxable_value', label: 'Taxable' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
        ],
      },
      {
        title: 'CDNUR',
        rows: buildInvoiceRows(data.schedules?.cdnur || []),
        columns: [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'party_name', label: 'Party' },
          { id: 'gstin', label: 'GSTIN' },
          { id: 'place_of_supply', label: 'POS' },
          { id: 'taxable_value', label: 'Taxable' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
        ],
      },
      {
        title: 'Exports',
        rows: buildInvoiceRows(data.schedules?.exports || []),
        columns: [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'party_name', label: 'Party' },
          { id: 'gstin', label: 'GSTIN' },
          { id: 'place_of_supply', label: 'POS' },
          { id: 'taxable_value', label: 'Taxable' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
        ],
      },
      {
        title: 'Nil Rated',
        rows: buildInvoiceRows(data.schedules?.nilRated || []),
        columns: [
          { id: 'invoice_number', label: 'Invoice No' },
          { id: 'invoice_date', label: 'Date' },
          { id: 'party_name', label: 'Party' },
          { id: 'gstin', label: 'GSTIN' },
          { id: 'place_of_supply', label: 'POS' },
          { id: 'taxable_value', label: 'Taxable' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
        ],
      },
      {
        title: 'HSN Summary',
        rows: data.hsnSummary || [],
        columns: [
          { id: 'hsn_code', label: 'HSN Code' },
          { id: 'description', label: 'Description' },
          { id: 'uqc', label: 'UQC' },
          { id: 'quantity', label: 'Qty' },
          { id: 'rate', label: 'Rate %' },
          { id: 'taxable_value', label: 'Taxable Value' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
        ],
      },
      {
        title: 'Document Summary',
        rows: data.documentSummary || [],
        columns: [
          { id: 'doc_type', label: 'Document Type' },
          { id: 'from', label: 'From' },
          { id: 'to', label: 'To' },
          { id: 'total', label: 'Total' },
          { id: 'cancelled', label: 'Cancelled' },
        ],
      },
    ];

    const csvString = buildSectionedCsv(sections);
    const periodKey = hasRange ? getReturnPeriodRangeKey(selectedReturnPeriodRange) : selectedReturnPeriod;
    const fileName = `gstr1_filing_${periodKey || 'period'}.csv`;
    downloadCsvFromString(fileName, csvString);
  };

  const selectionReady = selectedClient && selectedFinancialYear && (selectedReturnPeriod || hasRange);
  const periodLabel = hasRange
    ? `${formatReturnPeriod(selectedReturnPeriodRange?.from)} - ${formatReturnPeriod(selectedReturnPeriodRange?.to)}`
    : formatReturnPeriod(selectedReturnPeriod);

  return (
    <Box sx={{ p: 3 }}>
      <Paper sx={{ p: 2, mb: 3 }}>
        <Box
          sx={{
            display: 'flex',
            gap: 1.5,
            alignItems: 'center',
            flexWrap: { xs: 'wrap', md: 'nowrap' },
            overflowX: { xs: 'visible', md: 'auto' },
            whiteSpace: 'nowrap',
          }}
        >
          <Box sx={{ flex: '0 0 auto' }}>
            <ClientSelector />
          </Box>
          <Box sx={{ flex: '1 1 auto', minWidth: 520 }}>
            <FinancialYearSelector
              clientId={selectedClient?.id}
              selectedFinancialYear={selectedFinancialYear}
              onFinancialYearChange={selectFinancialYear}
              selectedReturnPeriod={selectedReturnPeriod}
              onReturnPeriodChange={selectReturnPeriod}
              showFilingFrequency={true}
            />
          </Box>
        </Box>
      </Paper>
      {/* Header */}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3 }}>
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 700, color: '#1a237e' }}>
            GSTR-1 Filing View
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {selectedClient?.name || 'Select a client'} • {selectionReady ? periodLabel : 'Select period'}
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Tooltip title="Refresh">
            <IconButton onClick={fetchData} disabled={loading || !selectionReady}>
              <RefreshIcon />
            </IconButton>
          </Tooltip>
          <Tooltip title="Export CSV">
            <IconButton onClick={handleExportCsv} disabled={!data || !selectionReady}>
              <DownloadIcon />
            </IconButton>
          </Tooltip>
        </Box>
      </Box>

      {!selectionReady && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Please select a client, financial year, and return period or range to view GSTR-1 Filing data.
        </Alert>
      )}

      {loading && <LinearProgress sx={{ mb: 2 }} />}
      
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {selectionReady && data && (
        <>
          {/* Summary Cards */}
          <Grid container spacing={2} sx={{ mb: 3 }}>
            <Grid item xs={12} sm={6} md={3}>
              <SummaryCard
                title="Total Records"
                value={data.totalRecords}
                subtitle="100% Matched"
                icon={ReceiptIcon}
                color="#1976d2"
              />
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <SummaryCard
                title="Total Taxable Value"
                value={formatCurrency(data.summary?.totalTaxable)}
                icon={AccountBalanceIcon}
                color="#2e7d32"
              />
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <SummaryCard
                title="Total Tax"
                value={formatCurrency(data.summary?.totalTax)}
                subtitle="IGST + CGST + SGST"
                icon={AccountBalanceIcon}
                color="#ed6c02"
              />
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <SummaryCard
                title="Total Cess"
                value={formatCurrency(data.summary?.totalCess)}
                icon={AccountBalanceIcon}
                color="#9c27b0"
              />
            </Grid>
          </Grid>

          {/* Schedules */}
          <Typography variant="h6" sx={{ mb: 2, fontWeight: 600 }}>
            Schedules
          </Typography>

          <ScheduleSection
            code="B2B"
            title="Invoices to Registered Dealers"
            data={data.schedules?.b2b}
            summary={data.summary?.b2b}
            expanded={expandedSections.b2b}
            onExpand={() => toggleSection('b2b')}
            icon={BusinessIcon}
          />

          <ScheduleSection
            code="B2C-L"
            title="Large Invoices (Inter-state > ₹2.5L)"
            data={data.schedules?.b2cLarge}
            summary={data.summary?.b2cLarge}
            expanded={expandedSections.b2cLarge}
            onExpand={() => toggleSection('b2cLarge')}
            icon={ShippingIcon}
          />

          <ScheduleSection
            code="B2C-S"
            title="Small Invoices (Other Sales)"
            data={data.schedules?.b2cSmall}
            summary={data.summary?.b2cSmall}
            expanded={expandedSections.b2cSmall}
            onExpand={() => toggleSection('b2cSmall')}
            icon={ReceiptIcon}
          />

          <ScheduleSection
            code="CDNR"
            title="Credit/Debit Notes to Registered"
            data={data.schedules?.cdnr}
            summary={data.summary?.cdnr}
            expanded={expandedSections.cdnr}
            onExpand={() => toggleSection('cdnr')}
            icon={DescriptionIcon}
          />

          <ScheduleSection
            code="CDNUR"
            title="Credit/Debit Notes to Unregistered"
            data={data.schedules?.cdnur}
            summary={data.summary?.cdnur}
            expanded={expandedSections.cdnur}
            onExpand={() => toggleSection('cdnur')}
            icon={DescriptionIcon}
          />

          <ScheduleSection
            code="EXP"
            title="Exports"
            data={data.schedules?.exports}
            summary={data.summary?.exports}
            expanded={expandedSections.exports}
            onExpand={() => toggleSection('exports')}
            icon={ShippingIcon}
          />

          <ScheduleSection
            code="NIL"
            title="Nil Rated / Exempted Supplies"
            data={data.schedules?.nilRated}
            summary={data.summary?.nilRated}
            expanded={expandedSections.nilRated}
            onExpand={() => toggleSection('nilRated')}
            icon={ReceiptIcon}
          />

          {/* HSN Summary */}
          <Paper sx={{ mb: 2, overflow: 'hidden' }}>
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                p: 2,
                bgcolor: expandedSections.hsn ? '#f5f5f5' : 'white',
                cursor: 'pointer',
                '&:hover': { bgcolor: '#f0f0f0' },
              }}
              onClick={() => toggleSection('hsn')}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <DescriptionIcon sx={{ color: '#1976d2' }} />
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                  HSN Summary
                </Typography>
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Chip label={`${data.hsnSummary?.length || 0} HSN codes`} size="small" />
                <IconButton size="small">
                  {expandedSections.hsn ? <ExpandLessIcon /> : <ExpandMoreIcon />}
                </IconButton>
              </Box>
            </Box>
            <Collapse in={expandedSections.hsn}>
              <Divider />
              <Box sx={{ p: 2 }}>
                <HSNSummaryTable data={data.hsnSummary} />
              </Box>
            </Collapse>
          </Paper>

          {/* Document Summary */}
          <Paper sx={{ mb: 2, overflow: 'hidden' }}>
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                p: 2,
                bgcolor: expandedSections.docs ? '#f5f5f5' : 'white',
                cursor: 'pointer',
                '&:hover': { bgcolor: '#f0f0f0' },
              }}
              onClick={() => toggleSection('docs')}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <DescriptionIcon sx={{ color: '#1976d2' }} />
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                  Document Summary
                </Typography>
              </Box>
              <IconButton size="small">
                {expandedSections.docs ? <ExpandLessIcon /> : <ExpandMoreIcon />}
              </IconButton>
            </Box>
            <Collapse in={expandedSections.docs}>
              <Divider />
              <Box sx={{ p: 2 }}>
                <DocumentSummaryTable data={data.documentSummary} />
              </Box>
            </Collapse>
          </Paper>

          {/* Info Alert */}
          <Alert severity="info" icon={<InfoIcon />}>
            This view shows GSTR-1 data based on <strong>100% matched</strong> Books Sales records.
            Only invoices that are fully reconciled with GSTR-1 data are included.
            Date filtering is based on <strong>invoice date</strong> from books.
          </Alert>
        </>
      )}
    </Box>
  );
};

export default Gstr1Filing;
