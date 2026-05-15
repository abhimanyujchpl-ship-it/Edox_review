import { useState, useEffect, useMemo } from 'react';
import {
  Box,
  FormControl,
  Select,
  MenuItem,
  Typography,
  ListItemIcon,
  ListItemText,
  Divider,
  Chip,
  TextField,
  InputAdornment,
  Autocomplete,
  Paper,
  Stack,
} from '@mui/material';
import {
  Add as AddIcon,
  Business as BusinessIcon,
  Search as SearchIcon,
  LocationOn as LocationIcon,
} from '@mui/icons-material';
import { useWorkspace } from '../../context/WorkspaceContext';
import { clientAPI } from '../../services/api';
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

const getStateCode = (gstin) => {
  if (!gstin || gstin.length < 2) return '';
  return STATE_CODE_MAP[gstin.substring(0, 2)] || gstin.substring(0, 2);
};

const ClientGstinSelector = ({ sx = {} }) => {
  const { clients, selectedClient, selectClient, selectedGstin, selectGstin } = useWorkspace();
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [gstinList, setGstinList] = useState([]);
  const [loadingGstins, setLoadingGstins] = useState(false);
  const [searchText, setSearchText] = useState('');

  // Fetch GSTINs when client is selected
  useEffect(() => {
    if (selectedClient?.id) {
      fetchGstins(selectedClient.id);
    } else {
      setGstinList([]);
    }
  }, [selectedClient?.id]);

  const fetchGstins = async (clientId) => {
    try {
      setLoadingGstins(true);
      const response = await clientAPI.getGstins(clientId);
      const gstins = response.data?.data?.gstins || [];
      setGstinList(gstins);
      
      // Auto-select primary GSTIN or first one
      if (gstins.length > 0 && !selectedGstin) {
        const primary = gstins.find(g => g.is_primary) || gstins[0];
        selectGstin(primary);
      }
    } catch (error) {
      console.error('Error fetching GSTINs:', error);
      // Fallback to client's primary GSTIN
      if (selectedClient?.gstin) {
        setGstinList([{
          id: 'primary',
          gstin: selectedClient.gstin,
          trade_name: selectedClient.trade_name || selectedClient.name,
          state: selectedClient.state,
          state_code: selectedClient.state_code,
          is_primary: true,
        }]);
      }
    } finally {
      setLoadingGstins(false);
    }
  };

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

  // Build combined options: Client + GSTIN pairs
  const combinedOptions = useMemo(() => {
    const options = [];
    
    filteredClients.forEach(client => {
      // Add main client entry
      options.push({
        type: 'client',
        id: client.id,
        clientId: client.id,
        name: client.name,
        gstin: client.gstin,
        tradeName: client.trade_name,
        stateCode: getStateCode(client.gstin),
        label: client.name,
      });
    });
    
    return options;
  }, [filteredClients]);

  const handleClientSelect = (event, value) => {
    if (!value) {
      selectClient(null);
      selectGstin(null);
      return;
    }
    
    if (value.id === 'add-new') {
      setClientModalOpen(true);
      return;
    }
    
    const client = clients.find(c => c.id === value.clientId);
    if (client) {
      selectClient(client);
    }
  };

  const handleGstinSelect = (event) => {
    const gstinId = event.target.value;
    const gstin = gstinList.find(g => g.id === gstinId);
    selectGstin(gstin);
  };

  // Display label for selected value
  const getDisplayLabel = () => {
    if (!selectedClient) return '';
    if (selectedGstin) {
      const stateCode = getStateCode(selectedGstin.gstin);
      return `${selectedClient.name} - ${stateCode}`;
    }
    return selectedClient.name;
  };

  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', ...sx }}>
        {/* Client Search & Select */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <BusinessIcon sx={{ color: '#6366f1', fontSize: 20 }} />
          <Typography variant="body2" fontWeight={600} color="text.secondary" fontSize="0.8rem" sx={{ whiteSpace: 'nowrap' }}>
            Client:
          </Typography>
        </Box>
        
        <Autocomplete
          size="small"
          sx={{ minWidth: 280 }}
          options={[...combinedOptions, { id: 'add-new', type: 'action', label: '+ Add New Client' }]}
          getOptionLabel={(option) => option.label || ''}
          value={selectedClient ? combinedOptions.find(o => o.clientId === selectedClient.id) || null : null}
          onChange={handleClientSelect}
          filterOptions={(options, { inputValue }) => {
            const lower = inputValue.toLowerCase();
            return options.filter(opt => 
              opt.type === 'action' ||
              opt.name?.toLowerCase().includes(lower) ||
              opt.gstin?.toLowerCase().includes(lower) ||
              opt.tradeName?.toLowerCase().includes(lower)
            );
          }}
          renderInput={(params) => (
            <TextField
              {...params}
              placeholder="Search clients..."
              InputProps={{
                ...params.InputProps,
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon sx={{ color: 'text.secondary', fontSize: 18 }} />
                  </InputAdornment>
                ),
              }}
              sx={{
                '& .MuiOutlinedInput-root': {
                  borderRadius: 2,
                  bgcolor: 'white',
                  fontSize: '0.85rem',
                },
              }}
            />
          )}
          renderOption={(props, option) => {
            if (option.type === 'action') {
              return (
                <li {...props} key="add-new">
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'primary.main' }}>
                    <AddIcon fontSize="small" />
                    <Typography fontWeight={500} fontSize="0.85rem">Add New Client</Typography>
                  </Box>
                </li>
              );
            }
            return (
              <li {...props} key={option.id}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                  <Box>
                    <Typography fontSize="0.85rem" fontWeight={500}>{option.name}</Typography>
                    {option.tradeName && option.tradeName !== option.name && (
                      <Typography fontSize="0.7rem" color="text.secondary">{option.tradeName}</Typography>
                    )}
                  </Box>
                  {option.stateCode && (
                    <Chip
                      label={option.stateCode}
                      size="small"
                      sx={{
                        height: 20,
                        fontSize: '0.65rem',
                        fontWeight: 700,
                        bgcolor: '#6366f115',
                        color: '#6366f1',
                      }}
                    />
                  )}
                </Box>
              </li>
            );
          }}
          PaperComponent={(props) => (
            <Paper {...props} sx={{ ...props.sx, mt: 0.5, boxShadow: 3 }} />
          )}
        />

        {/* GSTIN Selection */}
        {selectedClient && gstinList.length > 0 && (
          <>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <LocationIcon sx={{ color: '#10b981', fontSize: 18 }} />
              <Typography variant="body2" fontWeight={600} color="text.secondary" fontSize="0.8rem">
                GSTIN:
              </Typography>
            </Box>
            <FormControl size="small" sx={{ minWidth: 180 }}>
              <Select
                value={selectedGstin?.id || ''}
                onChange={handleGstinSelect}
                displayEmpty
                sx={{
                  borderRadius: 2,
                  fontSize: '0.85rem',
                  bgcolor: 'white',
                }}
              >
                {gstinList.map((g) => {
                  const stateCode = getStateCode(g.gstin);
                  return (
                    <MenuItem key={g.id} value={g.id}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Typography fontSize="0.8rem" fontWeight={500}>{g.gstin}</Typography>
                        <Chip
                          label={stateCode}
                          size="small"
                          sx={{
                            height: 18,
                            fontSize: '0.65rem',
                            fontWeight: 700,
                            bgcolor: '#10b98115',
                            color: '#10b981',
                          }}
                        />
                        {g.is_primary && (
                          <Chip label="Primary" size="small" sx={{ height: 16, fontSize: '0.6rem', bgcolor: '#f59e0b20', color: '#f59e0b' }} />
                        )}
                      </Box>
                    </MenuItem>
                  );
                })}
              </Select>
            </FormControl>
          </>
        )}

        {/* Selected Display Chip */}
        {selectedClient && selectedGstin && (
          <Chip
            label={getDisplayLabel()}
            size="small"
            onDelete={() => { selectClient(null); selectGstin(null); }}
            sx={{
              height: 26,
              fontSize: '0.75rem',
              fontWeight: 600,
              background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
              color: 'white',
              '& .MuiChip-deleteIcon': { color: 'white', '&:hover': { color: '#fef2f2' } },
            }}
          />
        )}
      </Box>
      
      <AddClientModal
        open={clientModalOpen}
        onClose={() => setClientModalOpen(false)}
      />
    </>
  );
};

export default ClientGstinSelector;
