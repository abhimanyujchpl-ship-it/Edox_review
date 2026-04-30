import { useEffect, useMemo, useState } from "react";
import { Alert, Box, CardContent, Chip, Grid, Paper, Table, TableBody, TableCell, TableHead, TableRow, Typography } from "@mui/material";
import { GlassCard } from "../../components/GlassCard";
import { authHeaders, useAuth } from "../../app/auth/AuthContext";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";

type LedgerRow = {
  id: string;
  entryType: "Deduction" | "Payment" | "Transfer" | "Opening/Closing";
  voucherNo: string | null;
  vendorName: string | null;
  pan: string | null;
  section: string;
  tdsPayable: number;
  amountPaid: number;
};

export function StandardAccountingPage() {
  const { token, activeWorkspaceId, activeClientId } = useAuth();
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [err, setErr] = useState<string | null>(null);
  const ready = useMemo(() => Boolean(token && activeWorkspaceId && activeClientId), [token, activeWorkspaceId, activeClientId]);

  useEffect(() => {
    const load = async () => {
      if (!ready || !token || !activeWorkspaceId || !activeClientId) return;
      const res = await fetch(`${API_URL}/tds-insights/ledger-reconciliation`, { headers: authHeaders(token, activeWorkspaceId, activeClientId) });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message ?? "Failed to load ledger reconciliation");
      setRows(json.rows ?? []);
      setSummary(json.summary ?? {});
    };
    load().catch((e: unknown) => setErr(e instanceof Error ? e.message : "Failed to load ledger reconciliation"));
  }, [ready, token, activeWorkspaceId, activeClientId]);

  return (
    <Box className="vfx-pop" sx={{ display: "grid", gap: 2.2 }}>
      {err ? <Alert severity="error">{err}</Alert> : null}
      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Typography variant="h5" sx={{ fontWeight: 950 }}>Ledger Reconciliation</Typography>
          <Typography variant="body2" sx={{ mt: 0.5, color: "text.secondary" }}>
            Reconcile payable ledger entries into Deduction, Payment, Transfer and Opening/Closing classes.
          </Typography>
        </CardContent>
      </GlassCard>

      <Grid container spacing={2}>
        {["Deduction", "Payment", "Transfer", "Opening/Closing"].map((key) => (
          <Grid item xs={12} sm={6} md={3} key={key}>
            <GlassCard>
              <CardContent sx={{ p: 2.5 }}>
                <Typography sx={{ fontWeight: 900 }}>{key}</Typography>
                <Typography variant="h5" sx={{ mt: 1, fontWeight: 950 }}>{Number(summary[key] ?? 0).toFixed(2)}</Typography>
              </CardContent>
            </GlassCard>
          </Grid>
        ))}
      </Grid>

      <GlassCard>
        <CardContent sx={{ p: 2 }}>
          <Paper variant="outlined" sx={{ overflow: "auto" }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 900 }}>Type</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Voucher</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Vendor</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>PAN</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Section</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>TDS Payable</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Amount Paid</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell><Chip size="small" label={row.entryType} /></TableCell>
                    <TableCell>{row.voucherNo || "-"}</TableCell>
                    <TableCell>{row.vendorName || "-"}</TableCell>
                    <TableCell>{row.pan || "-"}</TableCell>
                    <TableCell>{row.section}</TableCell>
                    <TableCell>{row.tdsPayable.toFixed(2)}</TableCell>
                    <TableCell>{row.amountPaid.toFixed(2)}</TableCell>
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
