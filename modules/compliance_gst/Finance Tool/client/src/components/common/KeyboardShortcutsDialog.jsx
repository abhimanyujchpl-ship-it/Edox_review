import { useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  IconButton,
  Typography,
  Box,
  Divider,
  Chip,
  Tooltip,
} from '@mui/material';
import {
  Close as CloseIcon,
  Keyboard as KeyboardIcon,
} from '@mui/icons-material';
import { formatShortcut } from '../../hooks/useKeyboardShortcuts';

const shortcuts = [
  { category: 'Navigation', items: [
    { keys: 'Ctrl + R', description: 'Refresh data' },
    { keys: 'Ctrl + H', description: 'Open upload history' },
    { keys: 'Escape', description: 'Close dialogs / Deselect all' },
  ]},
  { category: 'Actions', items: [
    { keys: 'Ctrl + E', description: 'Export to CSV' },
    { keys: 'Ctrl + S', description: 'Save (in GSTR-3B)' },
    { keys: 'Ctrl + D', description: 'Delete selected' },
  ]},
  { category: 'Selection', items: [
    { keys: 'Click', description: 'Select/deselect row' },
    { keys: 'Shift + Click', description: 'Select range' },
    { keys: 'Ctrl + A', description: 'Select all' },
  ]},
];

export const KeyboardShortcutsDialog = ({ open, onClose }) => {
  return (
    <Dialog 
      open={open} 
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      PaperProps={{
        sx: {
          borderRadius: 3,
          overflow: 'hidden',
        }
      }}
    >
      <DialogTitle sx={{ 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'space-between',
        background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
        color: 'white',
        py: 2,
      }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <KeyboardIcon />
          <Typography variant="h6" fontWeight={600}>Keyboard Shortcuts</Typography>
        </Box>
        <IconButton onClick={onClose} size="small" sx={{ color: 'white' }}>
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent sx={{ p: 3 }}>
        {shortcuts.map((section, sIdx) => (
          <Box key={section.category} sx={{ mb: sIdx < shortcuts.length - 1 ? 3 : 0 }}>
            <Typography 
              variant="subtitle2" 
              color="text.secondary" 
              fontWeight={600}
              sx={{ mb: 1.5, textTransform: 'uppercase', letterSpacing: 1 }}
            >
              {section.category}
            </Typography>
            {section.items.map((item, idx) => (
              <Box 
                key={idx}
                sx={{ 
                  display: 'flex', 
                  justifyContent: 'space-between', 
                  alignItems: 'center',
                  py: 1,
                  px: 1.5,
                  borderRadius: 2,
                  '&:hover': { bgcolor: 'action.hover' },
                  transition: 'background-color 0.15s ease',
                }}
              >
                <Typography variant="body2" color="text.primary">
                  {item.description}
                </Typography>
                <Chip 
                  label={item.keys} 
                  size="small"
                  sx={{ 
                    fontFamily: 'monospace',
                    fontWeight: 600,
                    fontSize: '0.75rem',
                    bgcolor: 'grey.100',
                    border: '1px solid',
                    borderColor: 'grey.300',
                  }}
                />
              </Box>
            ))}
            {sIdx < shortcuts.length - 1 && <Divider sx={{ mt: 2 }} />}
          </Box>
        ))}
        
        <Box sx={{ mt: 3, p: 2, bgcolor: 'primary.50', borderRadius: 2, border: '1px solid', borderColor: 'primary.200' }}>
          <Typography variant="caption" color="primary.main" fontWeight={500}>
            💡 Tip: Press <Chip label="Ctrl + /" size="small" sx={{ fontFamily: 'monospace', fontSize: '0.7rem', mx: 0.5 }} /> anywhere to show this dialog
          </Typography>
        </Box>
      </DialogContent>
    </Dialog>
  );
};

export const KeyboardShortcutsButton = ({ onOpen }) => {
  return (
    <Tooltip title="Keyboard Shortcuts (Ctrl + /)" arrow>
      <IconButton 
        onClick={onOpen}
        size="small"
        sx={{ 
          border: '1px solid', 
          borderColor: 'divider',
          '&:hover': { bgcolor: 'action.hover' },
        }}
      >
        <KeyboardIcon fontSize="small" />
      </IconButton>
    </Tooltip>
  );
};

export default KeyboardShortcutsDialog;
