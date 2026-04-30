import { useEffect, useMemo, useState } from "react";
import { Alert, Box, CardContent, Chip, Grid, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from "@mui/material";
import { GlassCard } from "../../components/GlassCard";
import { authHeaders, useAuth } from "../../app/auth/AuthContext";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";

type ReportsResponse = {
  vendorWise: Array<{ vendorName: string; tds: number; amount: number }>;
  panWise: Array<{ pan: string; tds: number; amount: number }>;
  sectionWise: Array<{ section: string; tds: number; amount: number }>;
  challanUtilization: Array<{ challanNo: string; amountPaid: number; amountUtilized: number; remainingBalance: number }>;
  unutilizedChallans: Array<{ challanNo: string; amountPaid: number; amountUtilized: number; remainingBalance: number }>;
};

export function ReportingDashboardPage() {
  const { token, activeWorkspaceId, activeClientId } = useAuth();
  const [data, setData] = useState<ReportsResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ready = useMemo(() => Boolean(token && activeWorkspaceId && activeClientId), [token, activeWorkspaceId, activeClientId]);

  useEffect(() => {
    const load = async () => {
      if (!ready || !token || !activeWorkspaceId || !activeClientId) return;
      const res = await fetch(`${API_URL}/tds-insights/reports`, { headers: authHeaders(token, activeWorkspaceId, activeClientId) });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message ?? "Failed to load reports");
      setData(json);
    };
    load().catch((e: unknown) => setErr(e instanceof Error ? e.message : "Failed to load reports"));
  }, [ready, token, activeWorkspaceId, activeClientId]);

  return (
    <Box sx={{ display: "grid", gap: 2.2 }} className="vfx-pop">
      {err ? <Alert severity="error">{err}</Alert> : null}
      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Stack direction={{ xs: "column", md: "row" }} justifyContent="space-between" alignItems={{ md: "center" }}>
            <Box>
              <Typography variant="h5" sx={{ fontWeight: 950 }}>Reporting & Dashboards</Typography>
              <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
                Vendor-wise, PAN-wise, section-wise and challan utilization insights with unutilized challan focus.
              </Typography>
            </Box>
            <Chip color="warning" label={`Unutilized Challans: ${data?.unutilizedChallans.length ?? 0}`} />
          </Stack>
        </CardContent>
      </GlassCard>

      <Grid container spacing={2}>
        <Grid item xs={12} md={4}>
          <ReportTable title="Vendor-wise" headers={["Vendor", "TDS", "Amount"]} rows={(data?.vendorWise ?? []).slice(0, 12).map((r) => [r.vendorName, r.tds.toFixed(2), r.amount.toFixed(2)])} />
        </Grid>
        <Grid item xs={12} md={4}>
          <ReportTable title="PAN-wise" headers={["PAN", "TDS", "Amount"]} rows={(data?.panWise ?? []).slice(0, 12).map((r) => [r.pan, r.tds.toFixed(2), r.amount.toFixed(2)])} />
        </Grid>
        <Grid item xs={12} md={4}>
          <ReportTable title="Section-wise" headers={["Section", "TDS", "Amount"]} rows={(data?.sectionWise ?? []).slice(0, 12).map((r) => [r.section, r.tds.toFixed(2), r.amount.toFixed(2)])} />
        </Grid>
      </Grid>

      <GlassCard>
        <CardContent sx={{ p: 2 }}>
          <Typography sx={{ fontWeight: 900, mb: 1.4 }}>Challan Utilization</Typography>
          <Paper variant="outlined" sx={{ overflow: "auto" }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 900 }}>Challan</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Paid</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Utilized</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Remaining</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {(data?.challanUtilization ?? []).slice(0, 25).map((row) => (
                  <TableRow key={row.challanNo}>
                    <TableCell>{row.challanNo}</TableCell>
                    <TableCell>{row.amountPaid.toFixed(2)}</TableCell>
                    <TableCell>{row.amountUtilized.toFixed(2)}</TableCell>
                    <TableCell sx={{ color: row.remainingBalance > 0 ? "#b45309" : "#047857", fontWeight: 800 }}>{row.remainingBalance.toFixed(2)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        </CardContent>
      </GlassCard>
    </Box>
  );
}

function ReportTable({ title, headers, rows }: { title: string; headers: string[]; rows: string[][] }) {
  return (
    <GlassCard sx={{ height: "100%" }}>
      <CardContent sx={{ p: 2 }}>
        <Typography sx={{ fontWeight: 900, mb: 1 }}>{title}</Typography>
        <Paper variant="outlined" sx={{ overflow: "auto" }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                {headers.map((h) => <TableCell key={h} sx={{ fontWeight: 900 }}>{h}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row, idx) => (
                <TableRow key={`${title}-${idx}`}>
                  {row.map((cell, cidx) => <TableCell key={`${title}-${idx}-${cidx}`}>{cell}</TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      </CardContent>
    </GlassCard>
  );
}
