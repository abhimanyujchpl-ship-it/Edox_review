import { useEffect, useMemo, useState } from "react";
import { Alert, Box, Button, CardContent, Grid, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import { GlassCard } from "../../components/GlassCard";
import { useAuth, authHeaders } from "../../app/auth/AuthContext";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";
type ApprovalSource = "BOOKS" | "CALCULATED" | "TRACES";
type ApprovalRow = { pan: string; deducteeName: string; leftTotalTds: number; rightTotalTds: number; differenceTds: number };

export function TdsApprovalsPage() {
  const { token, activeWorkspaceId, activeClientId } = useAuth();
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [rows, setRows] = useState<ApprovalRow[]>([]);
  const [choices, setChoices] = useState<Record<string, ApprovalSource>>({});
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = useMemo(() => Boolean(token && activeWorkspaceId && activeClientId), [token, activeWorkspaceId, activeClientId]);

  useEffect(() => {
    const load = async () => {
      if (!token || !activeWorkspaceId || !activeClientId) return;
      const qs = new URLSearchParams();
      if (fromDate) qs.set("fromDate", fromDate);
      if (toDate) qs.set("toDate", toDate);
      qs.set("limit", "20");
      const res = await fetch(`${API_URL}/tds/reco/pan-difference?${qs.toString()}`, { headers: authHeaders(token, activeWorkspaceId, activeClientId) });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message ?? "Failed to load approval data");
      const nextRows = (json.rows ?? []) as ApprovalRow[];
      setRows(nextRows);
      setChoices((prev) => {
        const next = { ...prev };
        for (const row of nextRows) next[row.pan] ??= row.differenceTds >= 0 ? "BOOKS" : "TRACES";
        return next;
      });
    };
    load().catch((err: unknown) => setError(err instanceof Error ? err.message : "Failed to load approval data"));
  }, [token, activeWorkspaceId, activeClientId, fromDate, toDate]);

  useEffect(() => {
    const loadLock = async () => {
      if (!token || !activeWorkspaceId || !activeClientId) return;
      const res = await fetch(`${API_URL}/tds-insights/approvals`, { headers: authHeaders(token, activeWorkspaceId, activeClientId) });
      const json = await res.json();
      if (res.ok && json?.lockedApproval) {
        setLocked(true);
        const selections = (json.lockedApproval.meta?.selections ?? []) as Array<{ pan: string; source: ApprovalSource }>;
        const next: Record<string, ApprovalSource> = {};
        for (const item of selections) next[item.pan] = item.source;
        setChoices((prev) => ({ ...prev, ...next }));
      }
    };
    loadLock().catch(() => {});
  }, [token, activeWorkspaceId, activeClientId]);

  const lockApprovedSet = async () => {
    if (!token || !activeWorkspaceId || !activeClientId) return;
    const selections = rows.map((row) => ({ pan: row.pan, source: (choices[row.pan] ?? "BOOKS") as "BOOKS" | "CALCULATED" }));
    const res = await fetch(`${API_URL}/tds-insights/approvals/lock`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(token, activeWorkspaceId, activeClientId) },
      body: JSON.stringify({ selections })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json?.message ?? "Failed to lock approval set");
    setLocked(true);
  };

  return (
    <Box sx={{ display: "grid", gap: 2.2 }} className="vfx-pop">
      {!ready ? <Alert severity="warning">Select a company to view approvals.</Alert> : null}
      {error ? <Alert severity="error">{error}</Alert> : null}

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Typography variant="h5" sx={{ fontWeight: 950, letterSpacing: -0.4 }}>
            Approval Workflow
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.5, color: "text.secondary" }}>
            Select the final TDS value source and lock the approved set for reconciliation.
          </Typography>
          <Stack direction="row" spacing={1.2} sx={{ mt: 2, flexWrap: "wrap" }}>
            <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={toDate} onChange={(e) => setToDate(e.target.value)} />
            <Button
              variant="outlined"
              onClick={() => {
                if (locked) {
                  setLocked(false);
                  return;
                }
                lockApprovedSet().catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to lock approved set"));
              }}
            >
              {locked ? "Unlock (Local)" : "Lock Approved Set"}
            </Button>
          </Stack>
        </CardContent>
      </GlassCard>

      <Grid container spacing={2}>
        {["BOOKS", "CALCULATED", "TRACES"].map((source) => (
          <Grid item xs={12} md={4} key={source}>
            <GlassCard>
              <CardContent sx={{ p: 2.5 }}>
                <Typography sx={{ fontWeight: 900 }}>{source}</Typography>
                <Typography variant="h4" sx={{ mt: 1, fontWeight: 950 }}>
                  {Object.values(choices).filter((value) => value === source).length}
                </Typography>
              </CardContent>
            </GlassCard>
          </Grid>
        ))}
      </Grid>

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Typography sx={{ fontWeight: 900, mb: 1.5 }}>Approval Grid</Typography>
          <Stack spacing={1}>
            {rows.map((row) => (
              <Paper key={row.pan} variant="outlined" sx={{ p: 1.5, borderRadius: 2, display: "grid", gap: 1 }}>
                <Stack direction={{ xs: "column", md: "row" }} spacing={1.5} alignItems={{ md: "center" }} justifyContent="space-between">
                  <Box>
                    <Typography sx={{ fontWeight: 800 }}>{row.pan || "-"}</Typography>
                    <Typography variant="caption" sx={{ color: "text.secondary" }}>
                      {row.deducteeName || "-"}
                    </Typography>
                  </Box>
                  <Typography sx={{ fontWeight: 800, color: row.differenceTds >= 0 ? "#047857" : "#b91c1c" }}>
                    Diff: {row.differenceTds.toFixed(2)}
                  </Typography>
                  <TextField
                    select
                    size="small"
                    value={choices[row.pan] ?? "BOOKS"}
                    disabled={locked}
                    onChange={(e) => setChoices((prev) => ({ ...prev, [row.pan]: e.target.value as ApprovalSource }))}
                    sx={{ minWidth: 180 }}
                  >
                    <MenuItem value="BOOKS">Books</MenuItem>
                    <MenuItem value="CALCULATED">Calculated</MenuItem>
                    <MenuItem value="TRACES">TRACES</MenuItem>
                  </TextField>
                </Stack>
                <Typography variant="caption" sx={{ color: "text.secondary" }}>
                  Books TDS: {row.leftTotalTds.toFixed(2)} | TRACES TDS: {row.rightTotalTds.toFixed(2)}
                </Typography>
              </Paper>
            ))}
          </Stack>
        </CardContent>
      </GlassCard>
    </Box>
  );
}
