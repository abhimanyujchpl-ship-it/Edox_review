import { useState, useEffect } from 'react';
import {
  Box,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  IconButton,
  Tooltip,
  CircularProgress,
  Chip,
  ToggleButtonGroup,
  ToggleButton,
  Typography,
  List,
  ListItem,
  ListItemText,
  Switch,
  Divider,
} from '@mui/material';
import { Add as AddIcon, CalendarMonth, CalendarViewWeek, DateRange as DateRangeIcon, Settings as SettingsIcon } from '@mui/icons-material';
import toast from 'react-hot-toast';
import { financialYearAPI } from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';
import { getSuggestedReturnPeriod, isReturnPeriodInFY } from '../../utils/dateUtils';

// Predefined financial years (2017-2027)
const PREDEFINED_FY_YEARS = [];
for (let startYear = 2017; startYear <= 2027; startYear++) {
  const endYear = startYear + 1;
  PREDEFINED_FY_YEARS.push({
    name: `${startYear}-${String(endYear).slice(-2)}`,
    year_start: `${startYear}-04-01`,
    year_end: `${endYear}-03-31`,
    startYear: startYear,
  });
}

const FinancialYearSelector = ({
  clientId,
  selectedFinancialYear: propSelectedFY,
  onFinancialYearChange: propOnFYChange,
  selectedReturnPeriod,
  onReturnPeriodChange,
  showReturnPeriod = true,
  filingFrequency = 'monthly', // 'monthly' or 'quarterly' (QRMP)
  onFilingFrequencyChange,
  showFilingFrequency = false,
}) => {
  const {
    selectedFinancialYear: ctxFY,
    selectFinancialYear: ctxSelectFY,
    selectedReturnPeriod: ctxRP,
    selectReturnPeriod: ctxSelectRP,
    selectedReturnPeriodRange: ctxRange,
    selectReturnPeriodRange: ctxSelectRange,
  } = useWorkspace();
  
  // Use props if provided, otherwise fall back to context
  const selectedFinancialYear = propSelectedFY !== undefined ? propSelectedFY : ctxFY;
  const onFinancialYearChange = (fy) => {
    if (propOnFYChange) propOnFYChange(fy);
    ctxSelectFY(fy); // always persist to context
  };

  // Use context return period as default if not provided via props
  const effectiveReturnPeriod = selectedReturnPeriod !== undefined ? selectedReturnPeriod : ctxRP;
  const handleReturnPeriodChange = (val) => {
    if (onReturnPeriodChange) onReturnPeriodChange(val);
    ctxSelectRP(val); // always persist to context
    ctxSelectRange(null);
  };

  const [financialYears, setFinancialYears] = useState([]);
  const [loading, setLoading] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [startYear, setStartYear] = useState(new Date().getFullYear());
  const [submitting, setSubmitting] = useState(false);
  const [frequency, setFrequency] = useState(filingFrequency);
  const [rangeDialogOpen, setRangeDialogOpen] = useState(false);
  const [manageDialogOpen, setManageDialogOpen] = useState(false);
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');

  useEffect(() => {
    if (clientId) {
      fetchFinancialYears();
    }
  }, [clientId]);

  const fetchFinancialYears = async () => {
    try {
      setLoading(true);
      const response = await financialYearAPI.getByClient(clientId);
      const fyList = response.data?.data?.financialYears || response.data?.financialYears || [];
      setFinancialYears(fyList);
      
      // Filter to only active years for auto-select
      const activeYears = fyList.filter(fy => fy.is_active !== false);
      
      // Auto-select: restore from localStorage, or pick first active FY
      if (!selectedFinancialYear && activeYears.length > 0) {
        const saved = localStorage.getItem('selectedFinancialYear');
        if (saved) {
          try {
            const parsed = JSON.parse(saved);
            const found = activeYears.find(f => f.id === parsed.id);
            if (found) { onFinancialYearChange(found); return; }
          } catch (e) { /* ignore */ }
        }
        onFinancialYearChange(activeYears[0]);
      }
      const selectedInList = selectedFinancialYear
        ? fyList.find((f) => f.id === selectedFinancialYear.id)
        : null;

      // If selected FY doesn't exist for this client, reset FY + return period
      if (selectedFinancialYear && !fyList.find((f) => f.id === selectedFinancialYear.id)) {
        onFinancialYearChange(null);
        handleReturnPeriodChange('');
        return;
      }

      // If a saved FY is now inactive, move to the first active FY so the
      // dropdown and report filters cannot remain on a hidden year.
      if (selectedFinancialYear && selectedInList?.is_active === false) {
        const nextFy = activeYears[0] || null;
        onFinancialYearChange(nextFy);
        if (nextFy) {
          const startDate = nextFy.year_start || nextFy.start_date;
          const startYear = new Date(startDate).getFullYear();
          handleReturnPeriodChange(getSuggestedReturnPeriod({ startYear, endYear: startYear + 1 }));
        } else {
          handleReturnPeriodChange('');
        }
      }
    } catch (error) {
      console.error('Error fetching financial years:', error);
    } finally {
      setLoading(false);
    }
  };
  
  const handleToggleFYActive = async (fy, dbFy) => {
    try {
      if (dbFy) {
        // FY exists in DB, just toggle it
        await financialYearAPI.update(dbFy.id, { is_active: !dbFy.is_active });
        toast.success(`FY ${fy.name} ${dbFy.is_active ? 'deactivated' : 'activated'}`);
      } else {
        // FY doesn't exist, create it as active
        await financialYearAPI.create({
          client_id: clientId,
          name: fy.name,
          year_start: fy.year_start,
          year_end: fy.year_end,
          is_active: true,
        });
        toast.success(`FY ${fy.name} activated`);
      }
      fetchFinancialYears();
    } catch (error) {
      console.error('Toggle FY active error:', error);
      toast.error('Failed to update financial year');
    }
  };

  const handleCreateFinancialYear = async () => {
    try {
      setSubmitting(true);
      const fyName = `${startYear}-${(startYear + 1).toString().slice(-2)}`;
      const response = await financialYearAPI.create({
        client_id: clientId,
        name: fyName,
        year_start: `${startYear}-04-01`,
        year_end: `${startYear + 1}-03-31`,
      });
      toast.success('Financial year created');
      setDialogOpen(false);
      fetchFinancialYears();
      const createdFY = response.data?.data?.financialYear || response.data?.financialYear;
      if (createdFY) onFinancialYearChange(createdFY);
    } catch (error) {
      console.error('Error creating financial year:', error);
      toast.error(error.response?.data?.message || 'Failed to create financial year');
    } finally {
      setSubmitting(false);
    }
  };


  // Generate return periods (months or quarters) for selected financial year
  const getReturnPeriods = () => {
    if (!selectedFinancialYear) return [];
    
    // Handle both year_start (from DB) and start_date field names
    const startDate = selectedFinancialYear.year_start || selectedFinancialYear.start_date;
    const startYear = new Date(startDate).getFullYear();
    
    if (frequency === 'quarterly') {
      // Quarterly periods for QRMP
      const quarters = [
        { value: `Q1${startYear}`, label: `Q1 (Apr-Jun ${startYear})` },
        { value: `Q2${startYear}`, label: `Q2 (Jul-Sep ${startYear})` },
        { value: `Q3${startYear}`, label: `Q3 (Oct-Dec ${startYear})` },
        { value: `Q4${startYear + 1}`, label: `Q4 (Jan-Mar ${startYear + 1})` },
      ];
      return quarters;
    }
    
    // Monthly periods
    const months = [
      { value: `04${startYear}`, label: `April ${startYear}` },
      { value: `05${startYear}`, label: `May ${startYear}` },
      { value: `06${startYear}`, label: `June ${startYear}` },
      { value: `07${startYear}`, label: `July ${startYear}` },
      { value: `08${startYear}`, label: `August ${startYear}` },
      { value: `09${startYear}`, label: `September ${startYear}` },
      { value: `10${startYear}`, label: `October ${startYear}` },
      { value: `11${startYear}`, label: `November ${startYear}` },
      { value: `12${startYear}`, label: `December ${startYear}` },
      { value: `01${startYear + 1}`, label: `January ${startYear + 1}` },
      { value: `02${startYear + 1}`, label: `February ${startYear + 1}` },
      { value: `03${startYear + 1}`, label: `March ${startYear + 1}` },
    ];
    return months;
  };

  const handleFrequencyChange = (newFrequency) => {
    setFrequency(newFrequency);
    if (onFilingFrequencyChange) {
      onFilingFrequencyChange(newFrequency);
    }
    // Reset return period when frequency changes
    handleReturnPeriodChange('');
    ctxSelectRange(null);
  };

  const returnPeriods = getReturnPeriods();
  const selectedFyValue = financialYears.some((f) => f.id === selectedFinancialYear?.id)
    ? selectedFinancialYear?.id
    : '';
  const selectedPeriodValue = returnPeriods.some((p) => p.value === effectiveReturnPeriod)
    ? effectiveReturnPeriod
    : '';
  const periodIndex = (value) => returnPeriods.findIndex((p) => p.value === value);
  const periodLabel = (value) => {
    const found = returnPeriods.find((p) => p.value === value);
    return found?.label || value;
  };

  const rangeInvalid = rangeFrom && rangeTo && periodIndex(rangeFrom) > periodIndex(rangeTo);
  const rangeLabel = ctxRange?.from && ctxRange?.to
    ? `${periodLabel(ctxRange.from)} - ${periodLabel(ctxRange.to)}`
    : '';

  useEffect(() => {
    if (!selectedFinancialYear || !ctxRange?.from || !ctxRange?.to) return;
    const values = returnPeriods.map((p) => p.value);
    if (!values.includes(ctxRange.from) || !values.includes(ctxRange.to)) {
      ctxSelectRange(null);
    }
  }, [selectedFinancialYear, frequency, ctxRange?.from, ctxRange?.to]);

  const handleOpenRangeDialog = () => {
    if (!selectedFinancialYear || frequency !== 'monthly') return;
    const firstPeriod = returnPeriods[0]?.value || '';
    setRangeFrom(ctxRange?.from || effectiveReturnPeriod || firstPeriod);
    setRangeTo(ctxRange?.to || effectiveReturnPeriod || firstPeriod);
    setRangeDialogOpen(true);
  };

  const handleApplyRange = () => {
    if (!rangeFrom || !rangeTo) return;
    if (rangeInvalid) {
      toast.error('From month must be before To month');
      return;
    }
    ctxSelectRange({ from: rangeFrom, to: rangeTo });
    setRangeDialogOpen(false);
  };

  // Filter to show only active years in the dropdown
  const activeYears = financialYears.filter(fy => fy.is_active !== false);

  return (
    <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
      <FormControl sx={{ minWidth: 200 }} size="small">
        <InputLabel>Financial Year</InputLabel>
        <Select
          value={selectedFyValue}
          onChange={(e) => {
            const fy = financialYears.find((f) => f.id === e.target.value);
            const isNew = fy?.id !== selectedFinancialYear?.id;
            onFinancialYearChange(fy);
            if (isNew && fy) {
              // Auto-select current month if within FY, otherwise first month
              const startDate = fy.year_start || fy.start_date;
              const startYear = new Date(startDate).getFullYear();
              const suggested = getSuggestedReturnPeriod({ startYear, endYear: startYear + 1 });
              handleReturnPeriodChange(suggested);
            }
          }}
          label="Financial Year"
          disabled={loading}
        >
          {activeYears.map((fy) => (
            <MenuItem key={fy.id} value={fy.id}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                {fy.name}
              </Box>
            </MenuItem>
          ))}
        </Select>
      </FormControl>

      <Tooltip title="Manage Financial Years">
        <IconButton onClick={() => setManageDialogOpen(true)} color="primary" size="small">
          <SettingsIcon fontSize="small" />
        </IconButton>
      </Tooltip>

      {/* Filing Frequency Toggle (Monthly/Quarterly) */}
      {showFilingFrequency && selectedFinancialYear && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ToggleButtonGroup
            value={frequency}
            exclusive
            onChange={(e, val) => val && handleFrequencyChange(val)}
            size="small"
            sx={{
              '& .MuiToggleButton-root': {
                px: 2,
                py: 0.5,
                textTransform: 'none',
                '&.Mui-selected': {
                  backgroundColor: 'primary.main',
                  color: 'white',
                  '&:hover': {
                    backgroundColor: 'primary.dark',
                  },
                },
              },
            }}
          >
            <ToggleButton value="monthly">
              <CalendarMonth sx={{ fontSize: 18, mr: 0.5 }} />
              Monthly
            </ToggleButton>
            <ToggleButton value="quarterly">
              <CalendarViewWeek sx={{ fontSize: 18, mr: 0.5 }} />
              QRMP
            </ToggleButton>
          </ToggleButtonGroup>
        </Box>
      )}

      {showReturnPeriod && selectedFinancialYear && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <FormControl sx={{ minWidth: 180 }} size="small">
            <InputLabel>{frequency === 'quarterly' ? 'Quarter' : 'Return Period'}</InputLabel>
            <Select
              value={selectedPeriodValue}
              onChange={(e) => handleReturnPeriodChange(e.target.value)}
              label={frequency === 'quarterly' ? 'Quarter' : 'Return Period'}
            >
              {returnPeriods.map((period) => (
                <MenuItem key={period.value} value={period.value}>
                  {period.label}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <Tooltip title={frequency !== 'monthly' ? 'Range selection available in monthly mode' : 'Select month range'}>
            <span>
              <IconButton
                size="small"
                color="primary"
                onClick={handleOpenRangeDialog}
                disabled={frequency !== 'monthly' || returnPeriods.length === 0}
              >
                <DateRangeIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>

          {rangeLabel && (
            <Chip
              size="small"
              label={`Range: ${rangeLabel}`}
              onDelete={() => ctxSelectRange(null)}
              sx={{ fontWeight: 600 }}
            />
          )}
        </Box>
      )}

      {/* Range Dialog */}
      <Dialog open={rangeDialogOpen} onClose={() => setRangeDialogOpen(false)}>
        <DialogTitle>Select Month Range</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', gap: 2, mt: 1, flexWrap: 'wrap' }}>
            <FormControl sx={{ minWidth: 180 }} size="small">
              <InputLabel>From</InputLabel>
              <Select
                value={rangeFrom}
                onChange={(e) => setRangeFrom(e.target.value)}
                label="From"
              >
                {returnPeriods
                  .filter((p) => !rangeTo || periodIndex(p.value) <= periodIndex(rangeTo))
                  .map((period) => (
                    <MenuItem key={period.value} value={period.value}>
                      {period.label}
                    </MenuItem>
                  ))}
              </Select>
            </FormControl>
            <FormControl sx={{ minWidth: 180 }} size="small">
              <InputLabel>To</InputLabel>
              <Select
                value={rangeTo}
                onChange={(e) => setRangeTo(e.target.value)}
                label="To"
              >
                {returnPeriods
                  .filter((p) => !rangeFrom || periodIndex(p.value) >= periodIndex(rangeFrom))
                  .map((period) => (
                    <MenuItem key={period.value} value={period.value}>
                      {period.label}
                    </MenuItem>
                  ))}
              </Select>
            </FormControl>
          </Box>
          {rangeInvalid && (
            <Typography variant="caption" color="error" sx={{ display: 'block', mt: 1 }}>
              From month must be before or same as To month.
            </Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRangeDialogOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleApplyRange} disabled={!rangeFrom || !rangeTo || rangeInvalid}>
            Apply
          </Button>
        </DialogActions>
      </Dialog>

      {/* Add Financial Year Dialog */}
      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)}>
        <DialogTitle>Add Financial Year</DialogTitle>
        <DialogContent>
          <TextField
            label="Start Year"
            type="number"
            value={startYear}
            onChange={(e) => setStartYear(parseInt(e.target.value))}
            fullWidth
            sx={{ mt: 1 }}
            helperText={`Financial Year: ${startYear}-${(startYear + 1).toString().slice(-2)} (Apr ${startYear} to Mar ${startYear + 1})`}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button onClick={handleCreateFinancialYear} variant="contained" disabled={submitting}>
            {submitting ? <CircularProgress size={24} /> : 'Create'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Manage Financial Years Dialog */}
      <Dialog 
        open={manageDialogOpen} 
        onClose={() => setManageDialogOpen(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>
          Manage Financial Years
          <Typography variant="caption" display="block" color="text.secondary">
            Toggle years on/off to show in the selector
          </Typography>
        </DialogTitle>
        <DialogContent dividers>
          <List dense sx={{ maxHeight: 400, overflow: 'auto' }}>
            {PREDEFINED_FY_YEARS.map((predefinedFy, idx) => {
              // Find matching FY in database (handle both "2025-26" and "FY 2025-26" formats)
              const dbFy = financialYears.find(fy => 
                fy.name === predefinedFy.name || 
                fy.name === `FY ${predefinedFy.name}` ||
                fy.name?.replace(/^FY\s*/i, '') === predefinedFy.name
              );
              const isActive = dbFy?.is_active !== false && dbFy?.is_active !== undefined ? dbFy.is_active : false;
              
              return (
                <Box key={predefinedFy.name}>
                  <ListItem
                    secondaryAction={
                      <Switch
                        edge="end"
                        checked={isActive}
                        onChange={() => handleToggleFYActive(predefinedFy, dbFy)}
                        color="primary"
                      />
                    }
                  >
                    <ListItemText
                      primary={
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <Typography variant="body2" fontWeight={500}>
                            FY {predefinedFy.name}
                          </Typography>
                          {isActive && (
                            <Chip label="Active" size="small" color="success" sx={{ height: 20 }} />
                          )}
                        </Box>
                      }
                      secondary={`Apr ${predefinedFy.startYear} - Mar ${predefinedFy.startYear + 1}`}
                    />
                  </ListItem>
                  {idx < PREDEFINED_FY_YEARS.length - 1 && <Divider component="li" />}
                </Box>
              );
            })}
          </List>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setManageDialogOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default FinancialYearSelector;
