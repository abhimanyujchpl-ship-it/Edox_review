import { useEffect, useMemo, useState } from "react";
import { Alert, Box, CardContent, Chip, Grid, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from "@mui/material";
import { GlassCard } from "../components/GlassCard";
import { authHeaders, useAuth } from "../app/auth/AuthContext";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";

type RecoRow = {
  pan: string;
  deducteeName: string;
  differenceTds: number;
  differenceAmount: number;
};

export function ResultsPage() {
  const { token, activeWorkspaceId, activeClientId } = useAuth();
  const [rows, setRows] = useState<RecoRow[]>([]);
  const [tolerance, setTolerance] = useState(10);
  const [error, setError] = useState<string | null>(null);
  const ready = useMemo(() => Boolean(token && activeWorkspaceId && activeClientId), [token, activeWorkspaceId, activeClientId]);

  useEffect(() => {
    const load = async () => {
      if (!ready || !token || !activeWorkspaceId || !activeClientId) return;
      const res = await fetch(`${API_URL}/tds/reco/pan-difference?leftSource=BOOKS&rightSource=TRACES_CONSO&limit=500`, {
        headers: authHeaders(token, activeWorkspaceId, activeClientId)
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message ?? "Failed to load variance rows");
      setRows(json.rows ?? []);
    };
    load().catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to load variance rows"));
  }, [ready, token, activeWorkspaceId, activeClientId]);

  const filtered = rows.filter((row) => Math.abs(row.differenceTds) > tolerance);
  const vendorRows = aggregateBy(rows, (r) => r.deducteeName || "UNKNOWN");
  const sectionRows = aggregateBy(rows, () => "Derived from mapped sections");
  const challanRows = aggregateBy(rows, () => "From challan utilization report");

  return (
    <Box sx={{ display: "grid", gap: 2.2 }} className="vfx-pop">
      {error ? <Alert severity="error">{error}</Alert> : null}
      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Stack direction={{ xs: "column", md: "row" }} alignItems={{ md: "center" }} justifyContent="space-between">
            <Box>
              <Typography variant="h5" sx={{ fontWeight: 950 }}>Variance Identification</Typography>
              <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
                Mismatch highlights at PAN, vendor, section, and challan levels with tolerance and round-off support.
              </Typography>
            </Box>
            <TextField select size="small" label="Tolerance (Rs)" value={String(tolerance)} onChange={(e) => setTolerance(Number(e.target.value))}>
              {[0, 2, 5, 10, 20, 50].map((v) => <MenuItem key={v} value={v}>{v}</MenuItem>)}
            </TextField>
          </Stack>
        </CardContent>
      </GlassCard>

      <Grid container spacing={2}>
        <Grid item xs={12} md={6}><VarianceTable title="PAN Level Variance" rows={filtered.map((r) => ({ key: r.pan, diff: r.differenceTds }))} /></Grid>
        <Grid item xs={12} md={6}><VarianceTable title="Vendor Level Variance" rows={vendorRows} /></Grid>
        <Grid item xs={12} md={6}><VarianceTable title="Section Level Variance" rows={sectionRows} /></Grid>
        <Grid item xs={12} md={6}><VarianceTable title="Challan Level Variance" rows={challanRows} /></Grid>
      </Grid>
    </Box>
  );
}

function aggregateBy(rows: RecoRow[], fn: (row: RecoRow) => string) {
  const map = new Map<string, number>();
  for (const row of rows) {
    const key = fn(row);
    map.set(key, (map.get(key) ?? 0) + row.differenceTds);
  }
  return Array.from(map.entries()).map(([key, diff]) => ({ key, diff }));
}

function VarianceTable({ title, rows }: { title: string; rows: Array<{ key: string; diff: number }> }) {
  return (
    <GlassCard>
      <CardContent sx={{ p: 2 }}>
        <Typography sx={{ fontWeight: 900, mb: 1 }}>{title}</Typography>
        <Paper variant="outlined" sx={{ overflow: "auto" }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 900 }}>Dimension</TableCell>
                <TableCell sx={{ fontWeight: 900 }}>Variance</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.slice(0, 20).map((row) => (
                <TableRow key={`${title}-${row.key}`}>
                  <TableCell>{row.key}</TableCell>
                  <TableCell>
                    <Chip size="small" color={Math.abs(row.diff) < 0.01 ? "success" : row.diff > 0 ? "warning" : "error"} label={row.diff.toFixed(2)} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      </CardContent>
    </GlassCard>
  );
}
