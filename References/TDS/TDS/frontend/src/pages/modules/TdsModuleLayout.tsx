import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { Box, Tab, Tabs, Toolbar } from "@mui/material";

export function TdsModuleLayout() {
  const nav = useNavigate();
  const location = useLocation();

  const value = location.pathname.includes("/upload") ? "upload" : location.pathname.includes("/results") ? "results" : "";

  return (
    <Box sx={{ display: "grid", gap: 2.2 }}>
      <Box sx={{ position: "sticky", top: 0, zIndex: 1 }}>
        <Toolbar variant="dense" sx={{ minHeight: 44, px: 0, bgcolor: "transparent" }}>
          <Tabs
            value={value}
            onChange={(_, v) => nav(String(v || "."))}
            textColor="primary"
            indicatorColor="primary"
            sx={{
              minHeight: 44,
              bgcolor: "#FFFFFF",
              border: "1px solid #E6EBF2",
              borderRadius: 3,
              px: 1,
              "& .MuiTab-root": { minHeight: 44, textTransform: "none", fontWeight: 900, px: 2.2 }
            }}
          >
            <Tab value="" label="Dashboard" />
            <Tab value="upload" label="Reco" />
            <Tab value="results" label="Results" />
          </Tabs>
        </Toolbar>
      </Box>

      <Outlet />
    </Box>
  );
}
