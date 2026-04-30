import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { Box, Tab, Tabs, Toolbar } from "@mui/material";
import type { SyntheticEvent } from "react";

export function TdsModuleLayout() {
  const nav = useNavigate();
  const location = useLocation();

  const value = (() => {
    const path = location.pathname;
    if (path.startsWith("/m/master")) return "x-master-data";
    if (path.startsWith("/m/books")) return "x-books-data";
    if (path.startsWith("/m/traces")) return "x-traces";
    if (path.startsWith("/m/challan")) return "x-challan-data";
    if (path.startsWith("/m/rule")) return "x-tds-rule";

    return (
      [
        "dashboard",
        "traces",
        "master",
        "compute",
        "upload",
        "results",
        "challan",
        "accounting",
        "approvals",
        "reports",
        "rule"
      ].find((segment) => path.includes(`/m/tds/${segment}`)) ?? ""
    );
  })();

  const handleChange = (_: SyntheticEvent, next: string) => {
    if (next === "x-master-data") return nav("/m/master");
    if (next === "x-books-data") return nav("/m/books");
    if (next === "x-traces") return nav("/m/traces");
    if (next === "x-challan-data") return nav("/m/challan");
    if (next === "x-tds-rule") return nav("/m/rule");
    nav(String(next || "."));
  };

  return (
    <Box sx={{ display: "grid", gap: 2.2 }}>
      <Box sx={{ position: "sticky", top: 0, zIndex: 1 }}>
        <Toolbar variant="dense" sx={{ minHeight: 44, px: 0, bgcolor: "transparent" }}>
          <Tabs
            value={value}
            onChange={handleChange}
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
            <Tab value="" label="Overview" />
            <Tab value="traces" label="Consolidation" />
            <Tab value="master" label="Masters" />
            <Tab value="compute" label="Computation" />
            <Tab value="upload" label="Reco" />
            <Tab value="results" label="Variance" />
            <Tab value="challan" label="Challan" />
            <Tab value="accounting" label="Ledger" />
            <Tab value="approvals" label="Workflow" />
            <Tab value="reports" label="Reporting" />
            <Tab value="rule" label="Adjustments" />
            <Tab value="x-master-data" label="Master Data" />
            <Tab value="x-books-data" label="Books Data" />
            <Tab value="x-traces" label="Traces" />
            <Tab value="x-challan-data" label="Challan" />
            <Tab value="x-tds-rule" label="TDS Rule" />
          </Tabs>
        </Toolbar>
      </Box>

      <Outlet />
    </Box>
  );
}
