import { Box } from "@mui/material";
import { useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import { CommandPalette } from "./shell/CommandPalette";
import { QuickCreateDialog } from "./shell/QuickCreateDialog";
import { VfxBackground } from "../vfx/VfxBackground";
import { PeekPanelsHost } from "../app/peek/PeekPanelContext";
import { useThemeMode } from "../app/theme/ThemeModeContext";

export function AppLayout() {
  const { mode } = useThemeMode();
  const isDark = mode === "dark";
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

  return (
    <Box className="vfx-root" sx={{ height: "100vh", display: "flex", overflow: "hidden", bgcolor: isDark ? "#000000" : undefined }}>
      <VfxBackground />

      <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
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
