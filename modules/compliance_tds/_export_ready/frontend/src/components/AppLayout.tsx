import { Box, Drawer, Paper } from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { Outlet } from "react-router-dom";
import { useModulePrefs } from "../app/prefs/modulePrefs";
import { CommandPalette } from "./shell/CommandPalette";
import { QuickCreateDialog } from "./shell/QuickCreateDialog";
import { Sidebar } from "./shell/Sidebar";
import { TopNavBar } from "./shell/TopNavBar";
import { VfxBackground } from "../vfx/VfxBackground";
import { PeekPanelsHost } from "../app/peek/PeekPanelContext";
import { useThemeMode } from "../app/theme/ThemeModeContext";

const SIDEBAR_WIDTH = 298;
const SIDEBAR_COLLAPSED = 88;

export function AppLayout() {
  const { mode } = useThemeMode();
  const isDark = mode === "dark";
  const darkSidebarGradient = "linear-gradient(180deg, rgba(0,0,0,0.98) 0%, rgba(4,6,10,0.97) 52%, rgba(10,12,18,0.96) 100%)";
  const lightSidebarGradient = "linear-gradient(180deg, rgba(255,255,255,0.98) 0%, rgba(243,248,255,0.9) 52%, rgba(224,235,248,0.88) 100%)";
  const { sidebarCollapsed, toggleSidebarCollapsed } = useModulePrefs();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isCmdK = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k";
      if (isCmdK) {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const sidebarWidth = useMemo(() => (sidebarCollapsed ? SIDEBAR_COLLAPSED : SIDEBAR_WIDTH), [sidebarCollapsed]);
  const SidebarContent = <Sidebar collapsed={sidebarCollapsed} onToggleCollapsed={toggleSidebarCollapsed} onQuickCreate={() => setQuickCreateOpen(true)} />;

  return (
    <Box className="vfx-root" sx={{ height: "100vh", display: "flex", overflow: "hidden", bgcolor: isDark ? "#000000" : undefined }}>
      <VfxBackground />

      <Box sx={{ display: { xs: "none", md: "block" }, width: sidebarWidth, flex: `0 0 ${sidebarWidth}px`, transition: "width 220ms ease", overflow: "hidden" }}>
        <Paper
          elevation={0}
          sx={{
            height: "100%",
            position: "sticky",
            top: 0,
            borderRight: "none",
            borderRadius: 0,
            background: isDark ? darkSidebarGradient : lightSidebarGradient,
            overflow: "auto"
          }}
        >
          {SidebarContent}
        </Paper>
      </Box>

      <Drawer
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        sx={{ display: { xs: "block", md: "none" } }}
        PaperProps={{
          sx: {
            width: SIDEBAR_WIDTH,
            background: isDark ? darkSidebarGradient : lightSidebarGradient,
            borderRight: "none"
          }
        }}
      >
        <Sidebar collapsed={false} onToggleCollapsed={toggleSidebarCollapsed} onQuickCreate={() => setQuickCreateOpen(true)} />
      </Drawer>

      <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <Paper
          elevation={0}
          sx={{
            position: "sticky",
            top: 0,
            zIndex: 20,
            borderBottom: "none",
            bgcolor: isDark ? "#000000" : "#F8FAFC",
            flex: "0 0 auto"
          }}
        >
          <TopNavBar
            onOpenMobileSidebar={() => setMobileOpen(true)}
            onOpenCommandPalette={() => setPaletteOpen(true)}
            onOpenQuickCreate={() => setQuickCreateOpen(true)}
          />
        </Paper>

        <Box component="main" id="app-main-scroll" sx={{ flex: 1, minHeight: 0, px: { xs: 2, md: 3 }, py: 3, overflow: "auto" }}>
          <Outlet />
        </Box>
      </Box>

      <PeekPanelsHost />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <QuickCreateDialog open={quickCreateOpen} onClose={() => setQuickCreateOpen(false)} />
    </Box>
  );
}
