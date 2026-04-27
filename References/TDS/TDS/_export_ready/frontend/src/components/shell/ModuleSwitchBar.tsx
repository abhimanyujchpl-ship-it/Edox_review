import KeyboardCommandKeyRoundedIcon from "@mui/icons-material/KeyboardCommandKeyRounded";
import OpenInNewRoundedIcon from "@mui/icons-material/OpenInNewRounded";
import { Box, Button, Chip, Paper, Stack, Tooltip, Typography } from "@mui/material";
import { useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { findModuleById, findModuleByPath } from "../../app/modules";
import { useModuleTabs } from "../../app/tabs/ModuleTabsContext";
import { useThemeMode } from "../../app/theme/ThemeModeContext";
import { ModuleTabsBar } from "./ModuleTabsBar";

export function ModuleSwitchBar() {
  const { mode } = useThemeMode();
  const isDark = mode === "dark";
  const location = useLocation();
  const navigate = useNavigate();
  const { tabs, openModule } = useModuleTabs();

  const activeModule = useMemo(() => findModuleByPath(location.pathname), [location.pathname]);
  const recentTabs = useMemo(() => {
    const dedup = Array.from(new Map([...tabs].reverse().map((tab) => [tab.id, tab])).values());
    return dedup.filter((tab) => tab.id !== activeModule?.id).slice(0, 7);
  }, [tabs, activeModule?.id]);

  return (
    <Box
      sx={{
        px: { xs: 1.05, md: 1.7 },
        py: 0.55,
        background: isDark ? "linear-gradient(180deg, #0F172A 0%, #111827 100%)" : "linear-gradient(180deg, #FFFFFF 0%, #F8FBFF 100%)"
      }}
    >
      <Paper
        elevation={0}
        sx={{
          borderRadius: 3,
          border: "none",
          background: isDark
            ? "linear-gradient(180deg, rgba(15,23,42,0.96) 0%, rgba(17,24,39,0.96) 100%)"
            : "linear-gradient(180deg, rgba(255,255,255,0.96) 0%, rgba(245,250,255,0.96) 100%)",
          boxShadow: isDark ? "0 10px 30px rgba(0,0,0,0.28)" : "0 10px 30px rgba(15,23,42,0.06)",
          overflow: "hidden"
        }}
      >
        <Box sx={{ px: { xs: 1.25, md: 2.1 }, py: 0.62 }}>
          <Stack direction={{ xs: "column", md: "row" }} spacing={0.75} alignItems={{ xs: "flex-start", md: "center" }} justifyContent="space-between">
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontWeight: 900, mt: 0.1, letterSpacing: -0.1, lineHeight: 1.1, color: isDark ? "#E2E8F0" : "#000000", fontSize: { xs: "1.02rem", md: "1.1rem" } }} noWrap>
                {activeModule?.title ?? "Modules Home"}
              </Typography>
            </Box>

            <Stack direction="row" spacing={0.6} sx={{ flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end" }}>
              {recentTabs.length
                ? recentTabs.map((tab) => {
                    const mod = findModuleById(tab.id);
                    if (!mod) return null;
                    return (
                      <Tooltip key={tab.id} title={`Switch to ${mod.title}`} placement="bottom">
                        <Chip
                          size="small"
                          label={mod.title}
                          onClick={() => openModule(tab.id)}
                          sx={{
                            borderRadius: 1.7,
                            fontWeight: 800,
                            height: 28,
                            "& .MuiChip-label": { fontSize: "0.82rem" },
                            bgcolor: isDark ? "rgba(96,165,250,0.2)" : "rgba(29,78,216,0.08)",
                            color: isDark ? "#BFDBFE" : "primary.main",
                            "&:hover": { bgcolor: isDark ? "rgba(96,165,250,0.28)" : "rgba(29,78,216,0.16)" }
                          }}
                        />
                      </Tooltip>
                    );
                  })
                : null}

              <Button
                size="small"
                variant="text"
                startIcon={<OpenInNewRoundedIcon fontSize="small" />}
                onClick={() => navigate("/modules")}
                sx={{ fontWeight: 800, minHeight: 28, py: 0.2, px: 1 }}
              >
                Modules
              </Button>
              <Chip
                size="small"
                icon={<KeyboardCommandKeyRoundedIcon />}
                label="Ctrl + K"
                sx={{
                  borderRadius: 1.7,
                  height: 28,
                  "& .MuiChip-label": { fontSize: "0.82rem" },
                  bgcolor: isDark ? "rgba(45,212,191,0.2)" : "rgba(15,118,110,0.10)",
                  color: isDark ? "#99F6E4" : "secondary.main",
                  fontWeight: 800
                }}
              />
            </Stack>
          </Stack>
        </Box>
        <Box sx={{ px: { xs: 0.6, md: 0.9 }, py: 0.15 }}>
          <ModuleTabsBar embedded />
        </Box>
      </Paper>
    </Box>
  );
}
