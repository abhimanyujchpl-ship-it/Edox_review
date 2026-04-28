import { useMemo, useState } from 'react';
import {
  Box,
  Checkbox,
  IconButton,
  ListItemText,
  Menu,
  MenuItem,
  Tooltip,
} from '@mui/material';
import { ViewColumn as ViewColumnIcon } from '@mui/icons-material';

const ColumnVisibilityMenu = ({
  columns = [],
  visibleColumns = [],
  onChange,
  tooltip = 'Columns',
  iconButtonProps = {},
}) => {
  const [anchorEl, setAnchorEl] = useState(null);
  const open = Boolean(anchorEl);

  const toggleableColumns = useMemo(
    () => columns.filter((col) => col.hideable !== false && col.alwaysVisible !== true),
    [columns]
  );

  const lockedColumns = useMemo(
    () => columns.filter((col) => col.hideable === false || col.alwaysVisible === true),
    [columns]
  );

  const handleToggle = (id) => {
    if (!onChange) return;
    const isVisible = visibleColumns.includes(id);
    const next = isVisible
      ? visibleColumns.filter((colId) => colId !== id)
      : [...visibleColumns, id];
    onChange(next);
  };

  const handleOpen = (event) => setAnchorEl(event.currentTarget);
  const handleClose = () => setAnchorEl(null);

  if (!columns.length || !onChange) return null;

  return (
    <>
      <Tooltip title={tooltip}>
        <IconButton size="small" onClick={handleOpen} {...iconButtonProps}>
          <ViewColumnIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchorEl} open={open} onClose={handleClose}>
        <Box sx={{ px: 1, py: 0.5 }}>
          {toggleableColumns.map((col) => (
            <MenuItem key={col.id} dense onClick={() => handleToggle(col.id)}>
              <Checkbox
                size="small"
                checked={visibleColumns.includes(col.id)}
                onChange={() => handleToggle(col.id)}
              />
              <ListItemText primary={col.label || col.id} />
            </MenuItem>
          ))}
          {lockedColumns.length > 0 && toggleableColumns.length > 0 && (
            <Box sx={{ borderTop: '1px solid #e2e8f0', my: 0.5 }} />
          )}
          {lockedColumns.map((col) => (
            <MenuItem key={col.id} dense disabled>
              <Checkbox size="small" checked />
              <ListItemText primary={col.label || col.id} />
            </MenuItem>
          ))}
        </Box>
      </Menu>
    </>
  );
};

export default ColumnVisibilityMenu;
