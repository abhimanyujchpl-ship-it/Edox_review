import { useState, useMemo } from 'react';
import {
  Box,
  Typography,
  Chip,
  TextField,
  InputAdornment,
  Popover,
  List,
  ListItemButton,
  ListItemText,
  ListItemIcon,
  Collapse,
  Divider,
  IconButton,
  Tooltip,
} from '@mui/material';
import {
  Add as AddIcon,
  Business as BusinessIcon,
  Search as SearchIcon,
  ExpandMore as ExpandMoreIcon,
  ExpandLess as ExpandLessIcon,
  LocationOn as LocationIcon,
  CheckCircle as CheckIcon,
} from '@mui/icons-material';
import { useWorkspace } from '../../context/WorkspaceContext';
import AddClientModal from '../modals/AddClientModal';

// Map GSTIN first 2 digits to alphabetic state codes
const STATE_CODE_MAP = {
  '01': 'JK', '02': 'HP', '03': 'PB', '04': 'CH', '05': 'UK',
  '06': 'HR', '07': 'DL', '08': 'RJ', '09': 'UP', '10': 'BR',
  '11': 'SK', '12': 'AR', '13': 'NL', '14': 'MN', '15': 'MZ',
  '16': 'TR', '17': 'ML', '18': 'AS', '19': 'WB', '20': 'JH',
  '21': 'OR', '22': 'CG', '23': 'MP', '24': 'GJ', '26': 'DN',
  '27': 'MH', '28': 'AP', '29': 'KA', '30': 'GA', '31': 'LD',
  '32': 'KL', '33': 'TN', '34': 'PY', '35': 'AN', '36': 'TS',
  '37': 'AP',
};

// Full state names
const STATE_NAMES = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar',
  '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram',
  '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand',
  '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra & Nagar Haveli',
  '27': 'Maharashtra', '28': 'Andhra Pradesh', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep',
  '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar', '36': 'Telangana',
  '37': 'Andhra Pradesh',
};

const getStateCode = (gstin) => {
  if (!gstin || gstin.length < 2) return '';
  return STATE_CODE_MAP[gstin.substring(0, 2)] || gstin.substring(0, 2);
};

const getStateName = (gstin) => {
  if (!gstin || gstin.length < 2) return '';
  return STATE_NAMES[gstin.substring(0, 2)] || '';
};

const parseGstinsList = (client) => {
  if (!client) return [];
  if (Array.isArray(client.gstins_list)) return client.gstins_list;
  if (typeof client.gstins_list === 'string') {
    try {
      const parsed = JSON.parse(client.gstins_list);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

// Get unique state codes from a client's GSTIN list
const getClientStateCodes = (client) => {
  const codes = new Set();
  
  // Add primary GSTIN state code
  if (client.gstin) {
    codes.add(getStateCode(client.gstin));
  }
  
  // Add state codes from gstins_list if available
  const gstinsList = parseGstinsList(client);
  if (gstinsList.length) {
    gstinsList.forEach(g => {
      if (g.gstin) {
        codes.add(getStateCode(g.gstin));
      }
    });
  }
  
  // If state_codes array is available from API
  if (client.state_codes && Array.isArray(client.state_codes)) {
    client.state_codes.forEach(code => {
      const stateCode = STATE_CODE_MAP[code] || code;
      codes.add(stateCode);
    });
  }
  
  return Array.from(codes).filter(Boolean).sort();
};

const ClientSelector = ({ sx = {} }) => {
  const { clients, selectedClient, selectClient, selectedGstin, selectGstin } = useWorkspace();
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [anchorEl, setAnchorEl] = useState(null);
  const [searchText, setSearchText] = useState('');
  const [expandedClient, setExpandedClient] = useState(null);

  const open = Boolean(anchorEl);

  // Filter clients based on search
  const filteredClients = useMemo(() => {
    if (!searchText) return clients;
    const lower = searchText.toLowerCase();
    return clients.filter(c =>
      c.name?.toLowerCase().includes(lower) ||
      c.gstin?.toLowerCase().includes(lower) ||
      c.trade_name?.toLowerCase().includes(lower)
    );
  }, [clients, searchText]);

  const handleClick = (event) => {
    setAnchorEl(event.currentTarget);
    setSearchText('');
  };

  const handleClose = () => {
    setAnchorEl(null);
    setExpandedClient(null);
    setSearchText('');
  };

  const handleClientClick = (client) => {
    // If client has multiple GSTINs, toggle expansion
    const gstins = parseGstinsList(client);
    if (gstins.length > 1) {
      setExpandedClient(expandedClient === client.id ? null : client.id);
    } else {
      // Single GSTIN - select directly
      selectClient(client);
      if (gstins.length === 1) {
        selectGstin(gstins[0]);
      } else if (client.gstin) {
        selectGstin({
          id: 'primary',
          gstin: client.gstin,
          trade_name: client.trade_name || client.name,
          is_primary: true,
        });
      }
      handleClose();
    }
  };

  const handleGstinSelect = (client, gstin) => {
    selectClient(client);
    selectGstin(gstin);
    handleClose();
  };

  const handleAddNew = () => {
    setClientModalOpen(true);
    handleClose();
  };

  // Display text for the selector button
  const getDisplayText = () => {
    if (!selectedClient) return 'Select Client';
    
    const stateCodes = getClientStateCodes(selectedClient);
    const stateStr = stateCodes.length > 0 ? ` (${stateCodes.join(', ')})` : '';
    
    if (selectedGstin) {
      const gstinState = getStateCode(selectedGstin.gstin);
      return `${selectedClient.name} - ${gstinState}`;
    }
    
    return `${selectedClient.name}${stateStr}`;
  };

  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, ...sx }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <BusinessIcon sx={{ color: '#6366f1', fontSize: 20 }} />
          <Typography variant="body2" fontWeight={600} color="text.secondary" fontSize="0.8rem" sx={{ whiteSpace: 'nowrap' }}>
            Client:
          </Typography>
        </Box>

        {/* Main Selector Button */}
        <Box
          onClick={handleClick}
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            px: 1.5,
            py: 0.75,
            minWidth: 260,
            maxWidth: 400,
            borderRadius: 2,
            border: '1px solid',
            borderColor: open ? '#6366f1' : '#e2e8f0',
            bgcolor: 'white',
            cursor: 'pointer',
            transition: 'all 0.2s',
            '&:hover': {
              borderColor: '#6366f1',
              boxShadow: '0 2px 8px rgba(99, 102, 241, 0.15)',
            },
          }}
        >
          <Typography
            fontSize="0.85rem"
            fontWeight={selectedClient ? 500 : 400}
            color={selectedClient ? 'text.primary' : 'text.secondary'}
            sx={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {getDisplayText()}
          </Typography>
          
          {selectedClient && (
            <Box sx={{ display: 'flex', gap: 0.5 }}>
              {getClientStateCodes(selectedClient).slice(0, 3).map(code => (
                <Chip
                  key={code}
                  label={code}
                  size="small"
                  sx={{
                    height: 20,
                    fontSize: '0.65rem',
                    fontWeight: 700,
                    bgcolor: selectedGstin && getStateCode(selectedGstin.gstin) === code 
                      ? '#10b981' 
                      : '#6366f115',
                    color: selectedGstin && getStateCode(selectedGstin.gstin) === code 
                      ? 'white' 
                      : '#6366f1',
                  }}
                />
              ))}
              {getClientStateCodes(selectedClient).length > 3 && (
                <Chip
                  label={`+${getClientStateCodes(selectedClient).length - 3}`}
                  size="small"
                  sx={{ height: 20, fontSize: '0.65rem', fontWeight: 700, bgcolor: '#f1f5f9', color: '#64748b' }}
                />
              )}
            </Box>
          )}
          
          <ExpandMoreIcon sx={{ fontSize: 18, color: 'text.secondary', transform: open ? 'rotate(180deg)' : 'none', transition: '0.2s' }} />
        </Box>

        {/* Selected GSTIN Chip */}
        {selectedGstin && (
          <Tooltip title={`${selectedGstin.gstin} - ${getStateName(selectedGstin.gstin)}`}>
            <Chip
              label={selectedGstin.gstin}
              size="small"
              sx={{
                height: 24,
                fontSize: '0.7rem',
                fontWeight: 600,
                background: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)',
                color: 'white',
                display: { xs: 'none', md: 'flex' },
              }}
            />
          </Tooltip>
        )}
      </Box>

      {/* Dropdown Popover */}
      <Popover
        open={open}
        anchorEl={anchorEl}
        onClose={handleClose}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{
          paper: {
            sx: { width: 380, maxHeight: 450, mt: 0.5, borderRadius: 2, boxShadow: 4 }
          }
        }}
      >
        {/* Search Box */}
        <Box sx={{ p: 1.5, borderBottom: '1px solid #e2e8f0' }}>
          <TextField
            fullWidth
            size="small"
            placeholder="Search clients..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            autoFocus
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon sx={{ color: 'text.secondary', fontSize: 18 }} />
                </InputAdornment>
              ),
            }}
            sx={{
              '& .MuiOutlinedInput-root': {
                borderRadius: 2,
                fontSize: '0.85rem',
              },
            }}
          />
        </Box>

        {/* Client List */}
        <List sx={{ maxHeight: 350, overflow: 'auto', py: 0.5 }}>
          {filteredClients.map((client) => {
            const stateCodes = getClientStateCodes(client);
            const gstins = parseGstinsList(client);
            const hasMultipleGstins = gstins.length > 1;
            const isExpanded = expandedClient === client.id;
            const isSelected = selectedClient?.id === client.id;

            return (
              <Box key={client.id}>
                <ListItemButton
                  onClick={() => handleClientClick(client)}
                  selected={isSelected}
                  sx={{
                    py: 1,
                    px: 1.5,
                    '&.Mui-selected': {
                      bgcolor: '#6366f108',
                      '&:hover': { bgcolor: '#6366f112' },
                    },
                  }}
                >
                  <ListItemIcon sx={{ minWidth: 32 }}>
                    {isSelected ? (
                      <CheckIcon sx={{ fontSize: 18, color: '#10b981' }} />
                    ) : (
                      <BusinessIcon sx={{ fontSize: 18, color: '#94a3b8' }} />
                    )}
                  </ListItemIcon>
                  <ListItemText
                    primary={
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Typography fontSize="0.85rem" fontWeight={500}>
                          {client.name}
                        </Typography>
                        {/* State code chips */}
                        <Box sx={{ display: 'flex', gap: 0.3 }}>
                          {stateCodes.slice(0, 4).map(code => (
                            <Chip
                              key={code}
                              label={code}
                              size="small"
                              sx={{
                                height: 18,
                                fontSize: '0.6rem',
                                fontWeight: 700,
                                bgcolor: '#6366f115',
                                color: '#6366f1',
                              }}
                            />
                          ))}
                          {stateCodes.length > 4 && (
                            <Chip
                              label={`+${stateCodes.length - 4}`}
                              size="small"
                              sx={{ height: 18, fontSize: '0.6rem', fontWeight: 600, bgcolor: '#f1f5f9', color: '#64748b' }}
                            />
                          )}
                        </Box>
                      </Box>
                    }
                    secondary={
                      hasMultipleGstins ? (
                        <Typography fontSize="0.7rem" color="text.secondary">
                          {gstins.length} GSTINs registered
                        </Typography>
                      ) : client.gstin ? (
                        <Typography fontSize="0.7rem" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                          {client.gstin}
                        </Typography>
                      ) : null
                    }
                  />
                  {hasMultipleGstins && (
                    <IconButton size="small" sx={{ ml: 0.5 }}>
                      {isExpanded ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
                    </IconButton>
                  )}
                </ListItemButton>

                {/* Expandable GSTIN List */}
                {hasMultipleGstins && (
                  <Collapse in={isExpanded} timeout="auto" unmountOnExit>
                    <List component="div" disablePadding sx={{ bgcolor: '#f8fafc' }}>
                      {gstins.map((g) => {
                        const stateCode = getStateCode(g.gstin);
                        const stateName = getStateName(g.gstin);
                        const isGstinSelected = selectedGstin?.gstin === g.gstin;

                        return (
                          <ListItemButton
                            key={g.id || g.gstin}
                            onClick={() => handleGstinSelect(client, g)}
                            sx={{
                              pl: 5,
                              py: 0.75,
                              '&:hover': { bgcolor: '#e2e8f020' },
                            }}
                          >
                            <ListItemIcon sx={{ minWidth: 28 }}>
                              {isGstinSelected ? (
                                <CheckIcon sx={{ fontSize: 16, color: '#10b981' }} />
                              ) : (
                                <LocationIcon sx={{ fontSize: 16, color: '#94a3b8' }} />
                              )}
                            </ListItemIcon>
                            <ListItemText
                              primary={
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                  <Typography fontSize="0.8rem" fontWeight={isGstinSelected ? 600 : 400} sx={{ fontFamily: 'monospace' }}>
                                    {g.gstin}
                                  </Typography>
                                  <Chip
                                    label={stateCode}
                                    size="small"
                                    sx={{
                                      height: 18,
                                      fontSize: '0.6rem',
                                      fontWeight: 700,
                                      bgcolor: isGstinSelected ? '#10b981' : '#10b98115',
                                      color: isGstinSelected ? 'white' : '#10b981',
                                    }}
                                  />
                                  {g.is_primary && (
                                    <Chip
                                      label="Primary"
                                      size="small"
                                      sx={{ height: 16, fontSize: '0.55rem', fontWeight: 600, bgcolor: '#f59e0b20', color: '#f59e0b' }}
                                    />
                                  )}
                                </Box>
                              }
                              secondary={
                                <Typography fontSize="0.65rem" color="text.secondary">
                                  {stateName}{g.trade_name && g.trade_name !== client.name ? ` • ${g.trade_name}` : ''}
                                </Typography>
                              }
                            />
                          </ListItemButton>
                        );
                      })}
                    </List>
                  </Collapse>
                )}
              </Box>
            );
          })}

          {filteredClients.length === 0 && (
            <Box sx={{ py: 3, textAlign: 'center' }}>
              <Typography color="text.secondary" fontSize="0.85rem">
                No clients found
              </Typography>
            </Box>
          )}
        </List>

        {/* Add New Client */}
        <Divider />
        <ListItemButton onClick={handleAddNew} sx={{ py: 1.5 }}>
          <ListItemIcon sx={{ minWidth: 32 }}>
            <AddIcon fontSize="small" color="primary" />
          </ListItemIcon>
          <ListItemText>
            <Typography color="primary" fontWeight={500} fontSize="0.85rem">
              Add New Client
            </Typography>
          </ListItemText>
        </ListItemButton>
      </Popover>

      <AddClientModal
        open={clientModalOpen}
        onClose={() => setClientModalOpen(false)}
      />
    </>
  );
};

export default ClientSelector;
