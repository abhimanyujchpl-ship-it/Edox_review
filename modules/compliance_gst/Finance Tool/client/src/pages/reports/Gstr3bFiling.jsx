import React, { useState, useEffect } from 'react';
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
  Alert,
  Collapse,
  Divider,
  Dialog,
  DialogTitle,
  DialogContent,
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
  AccountBalance as AccountBalanceIcon,
  TrendingUp as TrendingUpIcon,
  TrendingDown as TrendingDownIcon,
  Payment as PaymentIcon,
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
  if (value === null || value === undefined || isNaN(num)) return '₹0.00';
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

// Table 3.1 - Outward Supplies Section
const Table3_1Section = ({ data, expanded, onToggle, onDrilldown }) => {
  const rows = [
    { key: 'a', label: '(a) Outward taxable supplies (other than zero rated, nil rated and exempted)' },
    { key: 'b', label: '(b) Outward taxable supplies (zero rated)' },
    { key: 'c', label: '(c) Other outward supplies (Nil rated, exempted)' },
    { key: 'd', label: '(d) Inward supplies liable to reverse charge' },
    { key: 'e', label: '(e) Non-GST outward supplies' },
  ];

  const total = {
    taxable_value: rows.reduce((sum, r) => sum + (data?.[r.key]?.taxable_value || 0), 0),
    igst: rows.reduce((sum, r) => sum + (data?.[r.key]?.igst || 0), 0),
    cgst: rows.reduce((sum, r) => sum + (data?.[r.key]?.cgst || 0), 0),
    sgst: rows.reduce((sum, r) => sum + (data?.[r.key]?.sgst || 0), 0),
    cess: rows.reduce((sum, r) => sum + (data?.[r.key]?.cess || 0), 0),
  };

  return (
    <Paper sx={{ mb: 2, overflow: 'hidden' }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          p: 2,
          bgcolor: '#e3f2fd',
          cursor: 'pointer',
        }}
        onClick={onToggle}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <TrendingUpIcon sx={{ color: '#1976d2' }} />
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            3.1 Details of Outward supplies and inward supplies liable to reverse charge
          </Typography>
        </Box>
        <IconButton size="small">
          {expanded ? <ExpandLessIcon /> : <ExpandMoreIcon />}
        </IconButton>
      </Box>
      
      <Collapse in={expanded}>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ bgcolor: '#f5f5f5' }}>
                <TableCell sx={{ fontWeight: 600, width: '40%' }}>Nature of Supplies</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>Taxable Value</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>IGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>CGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>SGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>Cess</TableCell>
                <TableCell align="center" sx={{ fontWeight: 600 }}>Count</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row) => {
                const rowData = data?.[row.key] || {};
                return (
                  <TableRow 
                    key={row.key}
                    sx={{ 
                      '&:hover': { bgcolor: '#f9f9f9' },
                      cursor: rowData.invoice_count > 0 ? 'pointer' : 'default'
                    }}
                    onClick={() => rowData.invoice_count > 0 && onDrilldown('3.1', row.key)}
                  >
                    <TableCell sx={{ color: '#333' }}>{row.label}</TableCell>
                    <TableCell align="right">{formatCurrency(rowData.taxable_value)}</TableCell>
                    <TableCell align="right">{formatCurrency(rowData.igst)}</TableCell>
                    <TableCell align="right">{formatCurrency(rowData.cgst)}</TableCell>
                    <TableCell align="right">{formatCurrency(rowData.sgst)}</TableCell>
                    <TableCell align="right">{formatCurrency(rowData.cess)}</TableCell>
                    <TableCell align="center">
                      {rowData.invoice_count > 0 ? (
                        <Chip label={rowData.invoice_count} size="small" color="primary" variant="outlined" />
                      ) : '-'}
                    </TableCell>
                  </TableRow>
                );
              })}
              <TableRow sx={{ bgcolor: '#e8f5e9' }}>
                <TableCell sx={{ fontWeight: 700 }}>Total</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(total.taxable_value)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(total.igst)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(total.cgst)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(total.sgst)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(total.cess)}</TableCell>
                <TableCell></TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </TableContainer>
      </Collapse>
    </Paper>
  );
};

// Table 3.2 - Interstate Supplies Section
const Table3_2Section = ({ data, expanded, onToggle }) => {
  return (
    <Paper sx={{ mb: 2, overflow: 'hidden' }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          p: 2,
          bgcolor: '#fff3e0',
          cursor: 'pointer',
        }}
        onClick={onToggle}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <TrendingUpIcon sx={{ color: '#ed6c02' }} />
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            3.2 Inter-State supplies to unregistered persons, composition taxpayers and UIN holders
          </Typography>
        </Box>
        <IconButton size="small">
          {expanded ? <ExpandLessIcon /> : <ExpandMoreIcon />}
        </IconButton>
      </Box>
      
      <Collapse in={expanded}>
        <Box sx={{ p: 2 }}>
          <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
            Supplies to Unregistered Persons
          </Typography>
          {data?.unregistered?.pos_wise?.length > 0 ? (
            <TableContainer sx={{ mb: 2 }}>
              <Table size="small">
                <TableHead>
                  <TableRow sx={{ bgcolor: '#f5f5f5' }}>
                    <TableCell sx={{ fontWeight: 600 }}>Place of Supply</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 600 }}>Taxable Value</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 600 }}>IGST</TableCell>
                    <TableCell align="center" sx={{ fontWeight: 600 }}>Invoices</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.unregistered.pos_wise.map((row, idx) => (
                    <TableRow key={idx}>
                      <TableCell>{row.place_of_supply}</TableCell>
                      <TableCell align="right">{formatCurrency(row.taxable)}</TableCell>
                      <TableCell align="right">{formatCurrency(row.igst)}</TableCell>
                      <TableCell align="center">{row.invoices?.length || 0}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow sx={{ bgcolor: '#fff8e1' }}>
                    <TableCell sx={{ fontWeight: 700 }}>Total</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>
                      {formatCurrency(data.unregistered.total_taxable)}
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>
                      {formatCurrency(data.unregistered.total_igst)}
                    </TableCell>
                    <TableCell align="center" sx={{ fontWeight: 700 }}>
                      {data.unregistered.invoice_count}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </TableContainer>
          ) : (
            <Alert severity="info" sx={{ mb: 2 }}>No inter-state supplies to unregistered persons</Alert>
          )}
        </Box>
      </Collapse>
    </Paper>
  );
};

// Table 4 - Eligible ITC Section
const Table4Section = ({ data, expanded, onToggle, onDrilldown }) => {
  const itcRows = [
    { key: 'import_goods', label: '(1) Import of goods' },
    { key: 'import_services', label: '(2) Import of services' },
    { key: 'reverse_charge', label: '(3) Inward supplies liable to reverse charge' },
    { key: 'isd', label: '(4) Inward supplies from ISD' },
    { key: 'all_other', label: '(5) All other ITC' },
  ];

  return (
    <Paper sx={{ mb: 2, overflow: 'hidden' }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          p: 2,
          bgcolor: '#e8f5e9',
          cursor: 'pointer',
        }}
        onClick={onToggle}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <TrendingDownIcon sx={{ color: '#2e7d32' }} />
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            4. Eligible ITC
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <Chip 
            label={`Net ITC: ${formatCurrency((data?.C?.igst || 0) + (data?.C?.cgst || 0) + (data?.C?.sgst || 0))}`}
            color="success"
            size="small"
          />
          <IconButton size="small">
            {expanded ? <ExpandLessIcon /> : <ExpandMoreIcon />}
          </IconButton>
        </Box>
      </Box>
      
      <Collapse in={expanded}>
        <Box sx={{ p: 2 }}>
          {/* Section A - ITC Available */}
          <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600, color: '#2e7d32' }}>
            (A) ITC Available (whether in full or part)
          </Typography>
          <TableContainer sx={{ mb: 3 }}>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ bgcolor: '#f5f5f5' }}>
                  <TableCell sx={{ fontWeight: 600, width: '40%' }}>Details</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>IGST</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>CGST</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>SGST</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>Cess</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {itcRows.map((row) => {
                  const rowData = data?.A?.[row.key] || {};
                  return (
                    <TableRow 
                      key={row.key}
                      sx={{ 
                        '&:hover': { bgcolor: '#f9f9f9' },
                        cursor: rowData.invoices?.length > 0 ? 'pointer' : 'default'
                      }}
                      onClick={() => rowData.invoices?.length > 0 && onDrilldown('4', row.key)}
                    >
                      <TableCell>{row.label}</TableCell>
                      <TableCell align="right">{formatCurrency(rowData.igst)}</TableCell>
                      <TableCell align="right">{formatCurrency(rowData.cgst)}</TableCell>
                      <TableCell align="right">{formatCurrency(rowData.sgst)}</TableCell>
                      <TableCell align="right">{formatCurrency(rowData.cess)}</TableCell>
                    </TableRow>
                  );
                })}
                <TableRow sx={{ bgcolor: '#e8f5e9' }}>
                  <TableCell sx={{ fontWeight: 700 }}>Total ITC Available</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.A?.total?.igst)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.A?.total?.cgst)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.A?.total?.sgst)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.A?.total?.cess)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </TableContainer>

          {/* Section B - ITC Reversed */}
          <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600, color: '#d32f2f' }}>
            (B) ITC Reversed
          </Typography>
          <TableContainer sx={{ mb: 3 }}>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ bgcolor: '#f5f5f5' }}>
                  <TableCell sx={{ fontWeight: 600, width: '40%' }}>Details</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>IGST</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>CGST</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>SGST</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>Cess</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                <TableRow>
                  <TableCell>(1) As per Rule 42 & 43 of CGST Rules</TableCell>
                  <TableCell align="right">{formatCurrency(data?.B?.rule_42?.igst)}</TableCell>
                  <TableCell align="right">{formatCurrency(data?.B?.rule_42?.cgst)}</TableCell>
                  <TableCell align="right">{formatCurrency(data?.B?.rule_42?.sgst)}</TableCell>
                  <TableCell align="right">{formatCurrency(data?.B?.rule_42?.cess)}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>(2) Others</TableCell>
                  <TableCell align="right">{formatCurrency(data?.B?.others?.igst)}</TableCell>
                  <TableCell align="right">{formatCurrency(data?.B?.others?.cgst)}</TableCell>
                  <TableCell align="right">{formatCurrency(data?.B?.others?.sgst)}</TableCell>
                  <TableCell align="right">{formatCurrency(data?.B?.others?.cess)}</TableCell>
                </TableRow>
                <TableRow sx={{ bgcolor: '#ffebee' }}>
                  <TableCell sx={{ fontWeight: 700 }}>Total ITC Reversed</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.B?.total?.igst)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.B?.total?.cgst)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.B?.total?.sgst)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.B?.total?.cess)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </TableContainer>

          {/* Section C - Net ITC */}
          <TableContainer>
            <Table size="small">
              <TableBody>
                <TableRow sx={{ bgcolor: '#c8e6c9' }}>
                  <TableCell sx={{ fontWeight: 700, width: '40%' }}>(C) Net ITC Available (A) - (B)</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.C?.igst)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.C?.cgst)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.C?.sgst)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.C?.cess)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      </Collapse>
    </Paper>
  );
};

// Table 6.1 - Payment of Tax Section
const Table6_1Section = ({ data, expanded, onToggle }) => {
  const totalPayable = (data?.igst?.tax_payable || 0) + (data?.cgst?.tax_payable || 0) + 
                       (data?.sgst?.tax_payable || 0) + (data?.cess?.tax_payable || 0);
  const totalITCUsed = (data?.igst?.itc_utilized || 0) + (data?.cgst?.itc_utilized || 0) + 
                       (data?.sgst?.itc_utilized || 0) + (data?.cess?.itc_utilized || 0);
  const totalCash = (data?.igst?.cash_payable || 0) + (data?.cgst?.cash_payable || 0) + 
                    (data?.sgst?.cash_payable || 0) + (data?.cess?.cash_payable || 0);

  return (
    <Paper sx={{ mb: 2, overflow: 'hidden' }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          p: 2,
          bgcolor: '#fce4ec',
          cursor: 'pointer',
        }}
        onClick={onToggle}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <PaymentIcon sx={{ color: '#c2185b' }} />
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            6.1 Payment of Tax
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <Chip 
            label={`Cash Payable: ${formatCurrency(totalCash)}`}
            color="error"
            size="small"
          />
          <IconButton size="small">
            {expanded ? <ExpandLessIcon /> : <ExpandMoreIcon />}
          </IconButton>
        </Box>
      </Box>
      
      <Collapse in={expanded}>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ bgcolor: '#f5f5f5' }}>
                <TableCell sx={{ fontWeight: 600 }}>Description</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>IGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>CGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>SGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>Cess</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>Total</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              <TableRow>
                <TableCell sx={{ fontWeight: 600 }}>Tax Payable</TableCell>
                <TableCell align="right">{formatCurrency(data?.igst?.tax_payable)}</TableCell>
                <TableCell align="right">{formatCurrency(data?.cgst?.tax_payable)}</TableCell>
                <TableCell align="right">{formatCurrency(data?.sgst?.tax_payable)}</TableCell>
                <TableCell align="right">{formatCurrency(data?.cess?.tax_payable)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>{formatCurrency(totalPayable)}</TableCell>
              </TableRow>
              <TableRow sx={{ bgcolor: '#e8f5e9' }}>
                <TableCell sx={{ fontWeight: 600 }}>ITC Utilized</TableCell>
                <TableCell align="right">{formatCurrency(data?.igst?.itc_utilized)}</TableCell>
                <TableCell align="right">{formatCurrency(data?.cgst?.itc_utilized)}</TableCell>
                <TableCell align="right">{formatCurrency(data?.sgst?.itc_utilized)}</TableCell>
                <TableCell align="right">{formatCurrency(data?.cess?.itc_utilized)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>{formatCurrency(totalITCUsed)}</TableCell>
              </TableRow>
              <TableRow sx={{ bgcolor: '#ffebee' }}>
                <TableCell sx={{ fontWeight: 700 }}>Tax Payable in Cash</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.igst?.cash_payable)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.cgst?.cash_payable)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.sgst?.cash_payable)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>{formatCurrency(data?.cess?.cash_payable)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700, color: '#d32f2f' }}>{formatCurrency(totalCash)}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </TableContainer>
      </Collapse>
    </Paper>
  );
};

// Drill-down Dialog
const DrilldownDialog = ({ open, onClose, title, records, type }) => {
  const isSales = type === 'sales';
  
  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Typography variant="h6">{title}</Typography>
        <IconButton onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent>
        <TableContainer sx={{ maxHeight: 500 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>Invoice No</TableCell>
                <TableCell sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>Date</TableCell>
                <TableCell sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>{isSales ? 'Customer' : 'Supplier'}</TableCell>
                <TableCell sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>GSTIN</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>Taxable</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>IGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>CGST</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, bgcolor: '#f5f5f5' }}>SGST</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {records?.map((inv, idx) => (
                <TableRow key={inv.id || idx}>
                  <TableCell>{inv.invoice_number}</TableCell>
                  <TableCell>{formatDate(inv.invoice_date)}</TableCell>
                  <TableCell>{isSales ? inv.customer_name : inv.supplier_name}</TableCell>
                  <TableCell>
                    <Chip 
                      label={(isSales ? inv.customer_gstin : inv.supplier_gstin) || 'N/A'} 
                      size="small" 
                      variant="outlined" 
                      sx={{ fontSize: '0.7rem' }}
                    />
                  </TableCell>
                  <TableCell align="right">{formatCurrency(inv.taxable_value)}</TableCell>
                  <TableCell align="right">{formatCurrency(inv.igst)}</TableCell>
                  <TableCell align="right">{formatCurrency(inv.cgst)}</TableCell>
                  <TableCell align="right">{formatCurrency(inv.sgst)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </DialogContent>
    </Dialog>
  );
};

const Gstr3bFiling = () => {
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
  const [expandedSections, setExpandedSections] = useState({
    table3_1: true,
    table3_2: false,
    table4: true,
    table5: false,
    table6_1: true,
  });
  const [drilldown, setDrilldown] = useState({ open: false, title: '', records: [], type: 'sales' });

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
      const response = await filingReportsAPI.getGstr3bFiling(selectedClient.id, params);
      
      if (response.data.success) {
        setData(response.data.data);
      } else {
        setError(response.data.message || 'Failed to fetch data');
      }
    } catch (err) {
      console.error('Error fetching GSTR-3B filing data:', err);
      setError(err.response?.data?.message || 'Failed to fetch GSTR-3B filing data');
      toast.error('Failed to load GSTR-3B filing data');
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

  const handleDrilldown = (table, section) => {
    let records = [];
    let title = '';
    let type = 'sales';

    if (table === '3.1' && data?.table3_1?.[section]) {
      records = data.table3_1[section].invoices || [];
      title = `Table 3.1 (${section}) - ${data.table3_1[section].description}`;
      type = 'sales';
    } else if (table === '4' && data?.table4?.A?.[section]) {
      records = data.table4.A[section].invoices || [];
      title = `Table 4 - ${section.replace(/_/g, ' ')}`;
      type = 'purchases';
    }

    setDrilldown({ open: true, title, records, type });
  };

  const handleExportCsv = () => {
    if (!data) return;

    const table3_1Rows = [
      { code: '(a)', description: 'Outward taxable supplies (other than zero rated, nil rated and exempted)', ...(data.table3_1?.a || {}) },
      { code: '(b)', description: 'Outward taxable supplies (zero rated)', ...(data.table3_1?.b || {}) },
      { code: '(c)', description: 'Other outward supplies (Nil rated, exempted)', ...(data.table3_1?.c || {}) },
      { code: '(d)', description: 'Inward supplies liable to reverse charge', ...(data.table3_1?.d || {}) },
      { code: '(e)', description: 'Non-GST outward supplies', ...(data.table3_1?.e || {}) },
    ].map((row) => ({
      code: row.code,
      description: row.description,
      taxable_value: row.taxable_value || 0,
      igst: row.igst || 0,
      cgst: row.cgst || 0,
      sgst: row.sgst || 0,
      cess: row.cess || 0,
      invoice_count: row.invoice_count || 0,
    }));

    const table3_2Rows = (data.table3_2?.unregistered?.pos_wise || []).map((row) => ({
      place_of_supply: row.place_of_supply,
      taxable: row.taxable || 0,
      igst: row.igst || 0,
      invoices: row.invoices?.length || 0,
    }));

    const itcRowsA = [
      { key: '(1) Import of goods', ...(data.table4?.A?.import_goods || {}) },
      { key: '(2) Import of services', ...(data.table4?.A?.import_services || {}) },
      { key: '(3) Inward supplies liable to reverse charge', ...(data.table4?.A?.reverse_charge || {}) },
      { key: '(4) Inward supplies from ISD', ...(data.table4?.A?.isd || {}) },
      { key: '(5) All other ITC', ...(data.table4?.A?.all_other || {}) },
    ].map((row) => ({
      description: row.key,
      igst: row.igst || 0,
      cgst: row.cgst || 0,
      sgst: row.sgst || 0,
      cess: row.cess || 0,
    }));

    const itcRowsB = [
      { description: 'Rule 42 & 43', ...(data.table4?.B?.rule_42 || {}) },
      { description: 'Others', ...(data.table4?.B?.others || {}) },
    ].map((row) => ({
      description: row.description,
      igst: row.igst || 0,
      cgst: row.cgst || 0,
      sgst: row.sgst || 0,
      cess: row.cess || 0,
    }));

    const itcRowsC = [
      {
        description: 'Net ITC (A - B)',
        igst: data.table4?.C?.igst || 0,
        cgst: data.table4?.C?.cgst || 0,
        sgst: data.table4?.C?.sgst || 0,
        cess: data.table4?.C?.cess || 0,
      },
    ];

    const table6_1Rows = ['igst', 'cgst', 'sgst', 'cess'].map((key) => ({
      tax_type: key.toUpperCase(),
      tax_payable: data.table6_1?.[key]?.tax_payable || 0,
      itc_utilized: data.table6_1?.[key]?.itc_utilized || 0,
      cash_payable: data.table6_1?.[key]?.cash_payable || 0,
    }));

    const sections = [
      {
        title: 'Table 3.1 - Outward Supplies',
        rows: table3_1Rows,
        columns: [
          { id: 'code', label: 'Code' },
          { id: 'description', label: 'Description' },
          { id: 'taxable_value', label: 'Taxable Value' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
          { id: 'cess', label: 'Cess' },
          { id: 'invoice_count', label: 'Count' },
        ],
      },
      {
        title: 'Table 3.2 - Unregistered POS',
        rows: table3_2Rows,
        columns: [
          { id: 'place_of_supply', label: 'Place of Supply' },
          { id: 'taxable', label: 'Taxable Value' },
          { id: 'igst', label: 'IGST' },
          { id: 'invoices', label: 'Invoices' },
        ],
      },
      {
        title: 'Table 4A - ITC Available',
        rows: itcRowsA,
        columns: [
          { id: 'description', label: 'Description' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
          { id: 'cess', label: 'Cess' },
        ],
      },
      {
        title: 'Table 4B - ITC Reversed',
        rows: itcRowsB,
        columns: [
          { id: 'description', label: 'Description' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
          { id: 'cess', label: 'Cess' },
        ],
      },
      {
        title: 'Table 4C - Net ITC',
        rows: itcRowsC,
        columns: [
          { id: 'description', label: 'Description' },
          { id: 'igst', label: 'IGST' },
          { id: 'cgst', label: 'CGST' },
          { id: 'sgst', label: 'SGST' },
          { id: 'cess', label: 'Cess' },
        ],
      },
      {
        title: 'Table 6.1 - Payment of Tax',
        rows: table6_1Rows,
        columns: [
          { id: 'tax_type', label: 'Tax Type' },
          { id: 'tax_payable', label: 'Tax Payable' },
          { id: 'itc_utilized', label: 'ITC Utilized' },
          { id: 'cash_payable', label: 'Cash Payable' },
        ],
      },
    ];

    const csvString = buildSectionedCsv(sections);
    const periodKey = hasRange ? getReturnPeriodRangeKey(selectedReturnPeriodRange) : selectedReturnPeriod;
    downloadCsvFromString(`gstr3b_filing_${periodKey || 'period'}.csv`, csvString);
  };

  const periodLabel = hasRange
    ? `${formatReturnPeriod(selectedReturnPeriodRange?.from)} - ${formatReturnPeriod(selectedReturnPeriodRange?.to)}`
    : formatReturnPeriod(selectedReturnPeriod);

  const selectionReady = selectedClient && selectedFinancialYear && (selectedReturnPeriod || hasRange);
  const netITC = (data?.table4?.C?.igst || 0) + (data?.table4?.C?.cgst || 0) + (data?.table4?.C?.sgst || 0);
  const totalOutput = (data?.table3_1?.a?.igst || 0) + (data?.table3_1?.a?.cgst || 0) + (data?.table3_1?.a?.sgst || 0);
  const cashPayable = (data?.table6_1?.igst?.cash_payable || 0) + (data?.table6_1?.cgst?.cash_payable || 0) + 
                      (data?.table6_1?.sgst?.cash_payable || 0);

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
            GSTR-3B Filing View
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
          Please select a client, financial year, and return period or range to view GSTR-3B Filing data.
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
                title="Sales Records"
                value={data.salesCount}
                subtitle="100% Matched"
                icon={ReceiptIcon}
                color="#1976d2"
              />
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <SummaryCard
                title="Output Tax"
                value={formatCurrency(totalOutput)}
                subtitle="Table 3.1"
                icon={TrendingUpIcon}
                color="#ed6c02"
              />
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <SummaryCard
                title="Net ITC"
                value={formatCurrency(netITC)}
                subtitle="Table 4"
                icon={TrendingDownIcon}
                color="#2e7d32"
              />
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <SummaryCard
                title="Cash Payable"
                value={formatCurrency(cashPayable)}
                subtitle="Table 6.1"
                icon={PaymentIcon}
                color="#c2185b"
              />
            </Grid>
          </Grid>

          {/* Tables */}
          <Table3_1Section
            data={data.table3_1}
            expanded={expandedSections.table3_1}
            onToggle={() => toggleSection('table3_1')}
            onDrilldown={handleDrilldown}
          />

          <Table3_2Section
            data={data.table3_2}
            expanded={expandedSections.table3_2}
            onToggle={() => toggleSection('table3_2')}
          />

          <Table4Section
            data={data.table4}
            expanded={expandedSections.table4}
            onToggle={() => toggleSection('table4')}
            onDrilldown={handleDrilldown}
          />

          <Table6_1Section
            data={data.table6_1}
            expanded={expandedSections.table6_1}
            onToggle={() => toggleSection('table6_1')}
          />

          {/* Info Alert */}
          <Alert severity="info" icon={<InfoIcon />} sx={{ mt: 2 }}>
            This view shows GSTR-3B data based on <strong>100% matched</strong> Books records.
            <ul style={{ margin: '8px 0', paddingLeft: 20 }}>
              <li>Table 3.1 & 3.2: Based on matched Books Sales (by invoice date)</li>
              <li>Table 4: ITC based on matched Books Purchases (by invoice date)</li>
              <li>Table 6.1: Auto-calculated payment summary</li>
            </ul>
          </Alert>
        </>
      )}

      {/* Drilldown Dialog */}
      <DrilldownDialog
        open={drilldown.open}
        onClose={() => setDrilldown({ ...drilldown, open: false })}
        title={drilldown.title}
        records={drilldown.records}
        type={drilldown.type}
      />
    </Box>
  );
};

export default Gstr3bFiling;
