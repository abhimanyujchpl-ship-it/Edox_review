import { useEffect, useMemo, useState } from "react";
import { Alert, Box, Button, CardContent, Grid, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from "@mui/material";
import { GlassCard } from "../../components/GlassCard";
import { authHeaders, useAuth } from "../../app/auth/AuthContext";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";

type ApplicableSummary = {
  books: {
    rows: number;
    totalActual: number;
    totalExpected: number;
    variance: number;
    noRuleRows: number;
    missingPanRows: number;
    overDeductRows: number;
    underDeductRows: number;
    withinToleranceRows: number;
  };
};

export function TdsComputationPage() {
  const { token, activeWorkspaceId, activeClientId } = useAuth();
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [tolerance, setTolerance] = useState(10);
  const [summary, setSummary] = useState<ApplicableSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = useMemo(() => Boolean(token && activeWorkspaceId && activeClientId), [token, activeWorkspaceId, activeClientId]);

  const run = async () => {
    if (!ready || !token || !activeWorkspaceId || !activeClientId) return;
    const qs = new URLSearchParams({ toleranceRupees: String(tolerance) });
    if (fromDate) qs.set("fromDate", fromDate);
    if (toDate) qs.set("toDate", toDate);
    const res = await fetch(`${API_URL}/tds/applicable/summary?${qs.toString()}`, { headers: authHeaders(token, activeWorkspaceId, activeClientId) });
    const json = await res.json();
    if (!res.ok) throw new Error(json?.message ?? "Failed to run computation");
    setSummary(json);
  };

  useEffect(() => {
    run().catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to run computation"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const cards = [
    { label: "Transactions", value: summary?.books.rows ?? 0 },
    { label: "Books TDS", value: summary?.books.totalActual ?? 0 },
    { label: "Calculated TDS", value: summary?.books.totalExpected ?? 0 },
    { label: "Variance", value: summary?.books.variance ?? 0 }
  ];

  return (
    <Box className="vfx-pop" sx={{ display: "grid", gap: 2.2 }}>
      {error ? <Alert severity="error">{error}</Alert> : null}
      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Typography variant="h5" sx={{ fontWeight: 950 }}>TDS Computation</Typography>
          <Typography variant="body2" sx={{ mt: 0.5, color: "text.secondary" }}>
            Computes transaction-level expected TDS from section rates, thresholds, missing PAN rules, and lower deduction certificates.
          </Typography>
          <Stack direction={{ xs: "column", md: "row" }} spacing={1.2} sx={{ mt: 2 }}>
            <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={toDate} onChange={(e) => setToDate(e.target.value)} />
            <TextField select size="small" label="Tolerance (Rs)" value={String(tolerance)} onChange={(e) => setTolerance(Number(e.target.value))}>
              {[0, 2, 5, 10, 20].map((v) => <MenuItem key={v} value={v}>{v}</MenuItem>)}
            </TextField>
            <Button variant="contained" onClick={() => run().catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to run computation"))}>Run Computation</Button>
          </Stack>
        </CardContent>
      </GlassCard>

      <Grid container spacing={2}>
        {cards.map((card) => (
          <Grid item xs={12} sm={6} md={3} key={card.label}>
            <GlassCard>
              <CardContent sx={{ p: 2.5 }}>
                <Typography sx={{ fontWeight: 900 }}>{card.label}</Typography>
                <Typography variant="h5" sx={{ mt: 1, fontWeight: 950 }}>{Number(card.value).toFixed(2)}</Typography>
              </CardContent>
            </GlassCard>
          </Grid>
        ))}
      </Grid>

      <GlassCard>
        <CardContent sx={{ p: 2 }}>
          <Typography sx={{ fontWeight: 900, mb: 1.2 }}>Rule Application Summary</Typography>
          <Paper variant="outlined">
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 900 }}>Check</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Count</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                <TableRow><TableCell>Missing PAN (higher-rate handling)</TableCell><TableCell>{summary?.books.missingPanRows ?? 0}</TableCell></TableRow>
                <TableRow><TableCell>No matching section rule</TableCell><TableCell>{summary?.books.noRuleRows ?? 0}</TableCell></TableRow>
                <TableRow><TableCell>Over-deducted</TableCell><TableCell>{summary?.books.overDeductRows ?? 0}</TableCell></TableRow>
                <TableRow><TableCell>Under-deducted</TableCell><TableCell>{summary?.books.underDeductRows ?? 0}</TableCell></TableRow>
                <TableRow><TableCell>Within tolerance</TableCell><TableCell>{summary?.books.withinToleranceRows ?? 0}</TableCell></TableRow>
              </TableBody>
            </Table>
          </Paper>
        </CardContent>
      </GlassCard>
    </Box>
  );
}
