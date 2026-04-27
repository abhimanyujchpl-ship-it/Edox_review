import StarBorderOutlinedIcon from "@mui/icons-material/StarBorderOutlined";
import StarOutlinedIcon from "@mui/icons-material/StarOutlined";
import ChevronLeftOutlinedIcon from "@mui/icons-material/ChevronLeftOutlined";
import ChevronRightOutlinedIcon from "@mui/icons-material/ChevronRightOutlined";
import { Box, IconButton, List, ListItemButton, ListItemIcon, ListItemText, Tooltip, Typography } from "@mui/material";
import { useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { MODULES, findModuleByPath } from "../../app/modules";
import { useModulePrefs } from "../../app/prefs/modulePrefs";
import { useModuleTabs } from "../../app/tabs/ModuleTabsContext";
import { useThemeMode } from "../../app/theme/ThemeModeContext";

type Section = { id: string; title: string; modules: typeof MODULES };

const moduleIconTheme: Record<string, { bg: string; fg: string }> = {
  tds: { bg: "rgba(16, 185, 129, 0.18)", fg: "#047857" },
  master: { bg: "rgba(245, 158, 11, 0.18)", fg: "#b45309" },
  books: { bg: "rgba(59, 130, 246, 0.18)", fg: "#1d4ed8" },
  traces: { bg: "rgba(168, 85, 247, 0.20)", fg: "#7e22ce" },
  challan: { bg: "rgba(239, 68, 68, 0.16)", fg: "#dc2626" },
  flow: { bg: "rgba(244, 114, 182, 0.18)", fg: "#be185d" },
  compute: { bg: "rgba(251, 191, 36, 0.2)", fg: "#a16207" },
  accounting: { bg: "rgba(20, 184, 166, 0.18)", fg: "#0f766e" },
  reports: { bg: "rgba(45, 212, 191, 0.18)", fg: "#0f766e" },
  approvals: { bg: "rgba(99, 102, 241, 0.18)", fg: "#3730a3" },
  admin: { bg: "rgba(249, 115, 22, 0.18)", fg: "#c2410c" }
};

export function Sidebar({
  collapsed,
  onToggleCollapsed
}: {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onQuickCreate?: () => void;
}) {
  const { mode } = useThemeMode();
  const isDark = mode === "dark";
  const darkSidebarGradient = "linear-gradient(180deg, rgba(0,0,0,0.98) 0%, rgba(4,6,10,0.97) 52%, rgba(10,12,18,0.96) 100%)";
  const lightSidebarGradient = "linear-gradient(180deg, rgba(255,255,255,0.98) 0%, rgba(243,248,255,0.9) 52%, rgba(224,235,248,0.88) 100%)";
  const location = useLocation();
  const { openModule } = useModuleTabs();
  const { favoritesSet, toggleFavorite } = useModulePrefs();
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    Favorites: true,
    Core: true,
    Data: true,
    Controls: true
  });

  const activeModuleId = useMemo(() => findModuleByPath(location.pathname)?.id ?? null, [location.pathname]);

  const sections = useMemo<Section[]>(() => {
    const favorites = MODULES.filter((m) => favoritesSet.has(m.id));
    const byGroup = (g: Section["id"]) => MODULES.filter((m) => m.group === g);
    return [
      { id: "Favorites", title: "Favorites", modules: favorites as any },
      { id: "Core", title: "Core Modules", modules: byGroup("Core") as any },
      { id: "Data", title: "Data Modules", modules: byGroup("Data") as any },
      { id: "Controls", title: "Controls", modules: byGroup("Controls") as any }
    ].filter((s) => (s.id === "Favorites" ? s.modules.length : true));
  }, [favoritesSet]);

  return (
    <Box
      sx={{
        height: "100%",
        display: "flex",
        flexDirection: "column",
        position: "relative",
        background: isDark ? darkSidebarGradient : lightSidebarGradient,
        color: isDark ? "#F8FAFC" : "#000000"
      }}
    >
      <Box
        sx={{
          px: collapsed ? 0.9 : 1.2,
          pt: 1.35,
          pb: 1.05,
          minHeight: 52,
          display: "flex",
          alignItems: "center",
          justifyContent: "center"
        }}
      >
        <Typography
          sx={{
            fontFamily:
              'Sora, "Space Grotesk", Manrope, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial',
            fontWeight: 900,
            fontSize: collapsed ? "1.08rem" : "1.62rem",
            letterSpacing: collapsed ? 0.9 : 1.6,
            lineHeight: 1,
            textTransform: "uppercase",
            background: isDark ? "linear-gradient(180deg, #F3F4F6 0%, #aeb0b3 100%)" : "linear-gradient(180deg, #6B7280 0%, #111827 100%)",
            WebkitBackgroundClip: "text",
            backgroundClip: "text",
            color: "transparent",
            textShadow: isDark ? "0 1px 10px rgba(156,163,175,0.3)" : "0 1px 8px rgba(107,114,128,0.22)"
          }}
        >
          TDS
        </Typography>
      </Box>
      <Box sx={{ flex: 1, overflow: "auto", px: collapsed ? 0.5 : 1, py: 1 }}>
        <Box sx={{ pt: 0.7 }}>
          {sections.map((sec) => (
            <Box key={sec.id} sx={{ mb: 0.5 }}>
              {!collapsed ? (
                <Box
                  onClick={() => setOpenSections((prev) => ({ ...prev, [sec.id]: !prev[sec.id] }))}
                  sx={{
                    minHeight: 34,
                    px: 1.3,
                    display: "flex",
                    alignItems: "center",
                    gap: 1,
                    cursor: "pointer",
                    userSelect: "none",
                    color: isDark ? "#93C5FD" : "#1D4ED8",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    letterSpacing: 1.6,
                    textTransform: "uppercase"
                  }}
                >
                  {sec.title}
                </Box>
              ) : null}

              {openSections[sec.id] ? (
                <List dense disablePadding>
                  {sec.modules.map((m) => {
                    const Icon = m.icon;
                    const active = m.id === activeModuleId;
                    const fav = favoritesSet.has(m.id);
                    const iconTheme = moduleIconTheme[m.id] ?? { bg: "rgba(29,78,216,0.08)", fg: "#1D4ED8" };
                    return (
                      <Tooltip key={m.id} title={collapsed ? m.title : ""} placement="right">
                        <ListItemButton
                          onClick={() => openModule(m.id)}
                          sx={{
                            mx: collapsed ? 0.5 : 0.8,
                            borderRadius: 2.5,
                            my: 0.5,
                            px: collapsed ? 1.05 : 1.25,
                            transition: "all 160ms cubic-bezier(0.4, 0, 0.2, 1)",
                            bgcolor: active ? (isDark ? "rgba(96,165,250,0.24)" : "rgba(147,197,253,0.45)") : "transparent",
                            border: active ? `1px solid ${isDark ? "rgba(96,165,250,0.38)" : "rgba(59,130,246,0.34)"}` : "1px solid transparent",
                            "&:hover": {
                              bgcolor: active ? (isDark ? "rgba(96,165,250,0.32)" : "rgba(147,197,253,0.62)") : isDark ? "rgba(51,65,85,0.58)" : "rgba(226,232,240,0.8)",
                              border: `1px solid ${isDark ? "rgba(96,165,250,0.25)" : "rgba(29,78,216,0.18)"}`
                            }
                          }}
                        >
                          <ListItemIcon sx={{ minWidth: collapsed ? 36 : 40 }}>
                            <Box sx={{ color: iconTheme.fg, display: "grid", placeItems: "center", width: 32, height: 32 }}>
                              <Icon fontSize="small" />
                            </Box>
                          </ListItemIcon>
                          <ListItemText
                            primary={m.title}
                            primaryTypographyProps={{
                              fontWeight: active ? 700 : 500,
                              noWrap: true,
                              fontSize: "0.96rem",
                              letterSpacing: "-0.2px"
                            }}
                            sx={{ display: collapsed ? "none" : "block", ml: 0.5 }}
                          />
                          {!collapsed ? (
                            <IconButton
                              size="small"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleFavorite(m.id);
                              }}
                              aria-label={fav ? "Unfavorite" : "Favorite"}
                              sx={{
                                opacity: fav ? 1 : 0.5,
                                color: fav ? "#F97316" : isDark ? "#94A3B8" : "#64748B",
                                "&:hover": { opacity: 1, color: "#F97316" }
                              }}
                            >
                              {fav ? <StarOutlinedIcon fontSize="small" /> : <StarBorderOutlinedIcon fontSize="small" />}
                            </IconButton>
                          ) : null}
                        </ListItemButton>
                      </Tooltip>
                    );
                  })}
                </List>
              ) : null}
            </Box>
          ))}
        </Box>
      </Box>

      <Box sx={{ py: 1, display: "flex", justifyContent: "center" }}>
        <IconButton
          onClick={onToggleCollapsed}
          sx={{
            width: 32,
            height: 32,
            bgcolor: isDark ? "rgba(96,165,250,0.18)" : "rgba(29,78,216,0.08)",
            color: isDark ? "#BFDBFE" : "primary.main"
          }}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <ChevronRightOutlinedIcon fontSize="small" /> : <ChevronLeftOutlinedIcon fontSize="small" />}
        </IconButton>
      </Box>
    </Box>
  );
}
