import SearchOutlinedIcon from "@mui/icons-material/SearchOutlined";
import MenuOutlinedIcon from "@mui/icons-material/MenuOutlined";
import AddRoundedIcon from "@mui/icons-material/AddRounded";
import LogoutOutlinedIcon from "@mui/icons-material/LogoutOutlined";
import PersonOutlineOutlinedIcon from "@mui/icons-material/PersonOutlineOutlined";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import LightModeOutlinedIcon from "@mui/icons-material/LightModeOutlined";
import DarkModeOutlinedIcon from "@mui/icons-material/DarkModeOutlined";
import TuneRoundedIcon from "@mui/icons-material/TuneRounded";
import { Avatar, Box, Button, FormControl, IconButton, InputAdornment, Menu, MenuItem, Select, TextField, Toolbar, Typography } from "@mui/material";
import { useState } from "react";
import { useAuth } from "../../app/auth/AuthContext";
import { useThemeMode } from "../../app/theme/ThemeModeContext";

export function TopNavBar({
  onOpenMobileSidebar,
  onOpenCommandPalette,
  onOpenQuickCreate
}: {
  onOpenMobileSidebar: () => void;
  onOpenCommandPalette: () => void;
  onOpenQuickCreate: () => void;
}) {
  const { user, workspaces, activeWorkspaceId, activeClientId, setActiveWorkspaceId, setActiveClientId, logout } = useAuth();
  const { mode, toggleMode } = useThemeMode();
  const isDark = mode === "dark";
  const [profileAnchor, setProfileAnchor] = useState<null | HTMLElement>(null);

  const handleProfileClick = (event: React.MouseEvent<HTMLElement>) => {
    setProfileAnchor(event.currentTarget);
  };

  const handleProfileClose = () => {
    setProfileAnchor(null);
  };

  const handleLogout = () => {
    handleProfileClose();
    logout();
  };

  return (
    <Toolbar
      sx={{
        minHeight: 49,
        px: { xs: 1, md: 1.5 },
        gap: 1,
        borderBottom: "none",
        bgcolor: isDark ? "#000000" : "#F8FAFC"
      }}
    >
      <IconButton onClick={onOpenMobileSidebar} sx={{ display: { xs: "inline-flex", md: "none" } }} aria-label="Open sidebar">
        <MenuOutlinedIcon />
      </IconButton>

      <Box sx={{ display: { xs: "none", md: "block" }, width: 12, flex: "0 0 12px" }} />

      <Box
        sx={{
          position: "absolute",
          left: "50%",
          transform: "translateX(-50%)",
          display: { xs: "none", md: "flex" },
          alignItems: "center",
          justifyContent: "center",
          pointerEvents: "none"
        }}
      >
        <Box component="img" src="/logo.png" alt="Logo" sx={{ height: 28, width: "auto" }} />
      </Box>

      <TextField
        placeholder="Search mail style command center (Ctrl + K)"
        size="small"
        onFocus={onOpenCommandPalette}
        inputProps={{ readOnly: true }}
        InputProps={{
          startAdornment: (
            <InputAdornment position="start">
              <SearchOutlinedIcon fontSize="small" />
            </InputAdornment>
          ),
          endAdornment: (
            <InputAdornment position="end">
              <TuneRoundedIcon fontSize="small" />
            </InputAdornment>
          )
        }}
        sx={{
          flex: { xs: 1, md: "0 1 380px" },
          width: "100%",
          maxWidth: { xs: "100%", md: 380 },
          "& .MuiOutlinedInput-root": {
            borderRadius: 999,
            bgcolor: isDark ? "rgba(51,65,85,0.76)" : "#E9EEF6",
            color: isDark ? "#E2E8F0" : "#000000",
            fontSize: "0.89rem",
            height: 36,
            "& fieldset": { borderColor: "transparent" },
            "&:hover": { bgcolor: isDark ? "rgba(71,85,105,0.84)" : "#E1E8F2" },
            "&.Mui-focused": {
              bgcolor: isDark ? "rgba(30,41,59,0.9)" : "#FFFFFF",
              boxShadow: "0 0 0 1px rgba(148,163,184,0.35)"
            }
          }
        }}
      />

      <Box sx={{ flex: 1 }} />

      <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, ml: "auto" }}>
        <Button
          variant="contained"
          startIcon={<AddRoundedIcon />}
          onClick={onOpenQuickCreate}
          sx={{ borderRadius: 999, px: 1.35, minWidth: 0, height: 32, display: { xs: "none", sm: "inline-flex" } }}
        >
          Create
        </Button>

        {workspaces.length > 0 && (
          <FormControl size="small" sx={{ minWidth: 108, display: { xs: "none", md: "inline-flex" } }}>
            <Select
              value={activeWorkspaceId || ""}
              onChange={(e) => setActiveWorkspaceId(e.target.value)}
              displayEmpty
              sx={{ borderRadius: 999, bgcolor: isDark ? "rgba(51,65,85,0.76)" : "#EEF2F8", fontSize: "0.8rem", color: isDark ? "#E5E7EB" : "#000000", height: 32 }}
            >
              <MenuItem value="" disabled>
                Workspace
              </MenuItem>
              {workspaces.map((workspace) => (
                <MenuItem key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}

        {activeWorkspaceId && (
          <FormControl size="small" sx={{ minWidth: 98, display: { xs: "none", md: "inline-flex" } }}>
            <Select
              value={activeClientId || ""}
              onChange={(e) => setActiveClientId(e.target.value)}
              displayEmpty
              sx={{ borderRadius: 999, bgcolor: isDark ? "rgba(51,65,85,0.76)" : "#EEF2F8", fontSize: "0.8rem", color: isDark ? "#E5E7EB" : "#000000", height: 32 }}
            >
              <MenuItem value="" disabled>
                Client
              </MenuItem>
              {workspaces.find((w) => w.id === activeWorkspaceId)?.clients?.map((client) => (
                <MenuItem key={client.id} value={client.id}>
                  {client.name}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}

        <IconButton
          onClick={toggleMode}
          aria-label="Toggle theme"
          sx={{ borderRadius: 999, bgcolor: isDark ? "rgba(255,255,255,0.08)" : "#EEF2F8", border: (theme) => `1px solid ${theme.palette.divider}`, width: 29, height: 29 }}
        >
          {mode === "dark" ? <LightModeOutlinedIcon fontSize="small" /> : <DarkModeOutlinedIcon fontSize="small" />}
        </IconButton>

        <IconButton onClick={handleProfileClick} sx={{ p: 0.2, borderRadius: 999 }}>
          <Avatar sx={{ width: 27, height: 27 }}>{user?.name?.charAt(0).toUpperCase() || "U"}</Avatar>
        </IconButton>
      </Box>

      <Menu
        anchorEl={profileAnchor}
        open={Boolean(profileAnchor)}
        onClose={handleProfileClose}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        PaperProps={{ sx: { mt: 1, minWidth: 220, borderRadius: 2.2 } }}
      >
        <MenuItem disabled sx={{ opacity: 1 }}>
          <Box sx={{ display: "flex", flexDirection: "column", gap: 0.4 }}>
            <Typography variant="body2" fontWeight={600}>
              {user?.name || "User"}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {user?.email || ""}
            </Typography>
          </Box>
        </MenuItem>

        <MenuItem onClick={handleProfileClose} sx={{ mt: 0.6 }}>
          <PersonOutlineOutlinedIcon sx={{ mr: 1.5, fontSize: 18 }} />
          Profile
        </MenuItem>

        <MenuItem onClick={handleProfileClose}>
          <SettingsOutlinedIcon sx={{ mr: 1.5, fontSize: 18 }} />
          Settings
        </MenuItem>

        <MenuItem onClick={handleLogout} sx={{ color: "#DC2626" }}>
          <LogoutOutlinedIcon sx={{ mr: 1.5, fontSize: 18 }} />
          Logout
        </MenuItem>
      </Menu>
    </Toolbar>
  );
}
