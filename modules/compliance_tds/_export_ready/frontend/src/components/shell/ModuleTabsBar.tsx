import CloseOutlinedIcon from "@mui/icons-material/CloseOutlined";
import { Box, IconButton, Tab, Tabs, Typography } from "@mui/material";
import { useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { findModuleByPath } from "../../app/modules";
import { useModuleTabs } from "../../app/tabs/ModuleTabsContext";

export function ModuleTabsBar({ embedded = false }: { embedded?: boolean }) {
  const nav = useNavigate();
  const location = useLocation();
  const { tabs, closeTab, closeOthers } = useModuleTabs();

  const activeId = useMemo(() => findModuleByPath(location.pathname)?.id ?? false, [location.pathname]);

  if (!tabs.length) return null;

  return (
    <Box
      sx={{
        borderTop: embedded ? "none" : "1px solid #EEF2F7",
        borderBottom: embedded ? "none" : "1px solid #E6EBF2",
        background: embedded ? "transparent" : "linear-gradient(180deg, #FFFFFF 0%, #FAFCFF 100%)",
        px: embedded ? 0 : 1.1,
        py: embedded ? 0 : 0.5,
        overflow: "hidden"
      }}
    >
      <Tabs
        value={activeId}
        variant="scrollable"
        scrollButtons="auto"
        onChange={(_, v) => {
          const t = tabs.find((x) => x.id === v);
          if (t) nav(t.lastPath ?? t.basePath);
        }}
        sx={{
          minHeight: 38,
          "& .MuiTabs-indicator": {
            height: 2.5,
            borderRadius: 99,
            background: "linear-gradient(90deg, #1D4ED8, #0F766E)"
          },
          "& .MuiTab-root": {
            minHeight: 38,
            textTransform: "none",
            fontWeight: 900,
            px: 1.25,
            borderRadius: 1.8,
            transition: "all 150ms ease",
            "&.Mui-selected": {
              bgcolor: "rgba(29,78,216,0.09)"
            }
          }
        }}
      >
        {tabs.map((t) => (
          <Tab
            key={t.id}
            value={t.id}
            label={
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.8 }}>
                <Typography sx={{ fontWeight: 900, lineHeight: 1.1 }}>{t.title}</Typography>
                <IconButton
                  size="small"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(t.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    closeOthers(t.id);
                  }}
                  aria-label={`Close ${t.title}`}
                  sx={{
                    opacity: 0.72,
                    bgcolor: "rgba(15,23,42,0.06)",
                    "&:hover": { opacity: 1, bgcolor: "rgba(239,68,68,0.16)", color: "#B91C1C" }
                  }}
                >
                  <CloseOutlinedIcon sx={{ fontSize: 15 }} />
                </IconButton>
              </Box>
            }
          />
        ))}
      </Tabs>
    </Box>
  );
}
