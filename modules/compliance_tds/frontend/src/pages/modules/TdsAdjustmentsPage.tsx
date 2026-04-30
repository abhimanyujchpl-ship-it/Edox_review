import { useEffect, useMemo, useState } from "react";
import { Alert, Box, Button, CardContent, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import { GlassCard } from "../../components/GlassCard";
import { authHeaders, useAuth } from "../../app/auth/AuthContext";

type AdjustmentRow = { id: string; quarter: "Q1" | "Q2" | "Q3" | "Q4"; description: string; amount: number };
const makeId = () => Math.random().toString(36).slice(2, 10);
const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";

export function TdsAdjustmentsPage() {
  const { token, activeWorkspaceId, activeClientId } = useAuth();
  const [quarter, setQuarter] = useState<AdjustmentRow["quarter"]>("Q4");
  const [rows, setRows] = useState<AdjustmentRow[]>([
    { id: makeId(), quarter: "Q4", description: "Opening adjustment", amount: 0 },
    { id: makeId(), quarter: "Q4", description: "Offsetting adjustment", amount: 0 }
  ]);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const total = useMemo(() => rows.reduce((sum, row) => sum + row.amount, 0), [rows]);
  const balanced = Math.abs(total) < 0.005;

  const addRow = () => setRows((curr) => [...curr, { id: makeId(), quarter, description: "", amount: 0 }]);
  const updateRow = (id: string, patch: Partial<AdjustmentRow>) =>
    setRows((curr) => curr.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  const savePlan = () => {
    if (!balanced || !token || !activeWorkspaceId || !activeClientId) return;
    fetch(`${API_URL}/tds-insights/adjustments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(token, activeWorkspaceId, activeClientId) },
      body: JSON.stringify({ rows: rows.map((row) => ({ quarter: row.quarter, description: row.description || "Adjustment", amount: row.amount })) })
    })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json?.message ?? "Failed to save adjustment plan");
        setSavedAt(new Date().toISOString());
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (!token || !activeWorkspaceId || !activeClientId) return;
    fetch(`${API_URL}/tds-insights/adjustments`, { headers: authHeaders(token, activeWorkspaceId, activeClientId) })
      .then((res) => res.json())
      .then((json) => {
        const savedRows = (json?.plan?.meta?.rows ?? []) as Array<{ quarter: "Q1" | "Q2" | "Q3" | "Q4"; description: string; amount: number }>;
        if (savedRows.length) {
          setRows(savedRows.map((row) => ({ id: makeId(), quarter: row.quarter, description: row.description, amount: Number(row.amount || 0) })));
          setSavedAt(json?.plan?.createdAt ?? null);
        }
      })
      .catch(() => {});
  }, [token, activeWorkspaceId, activeClientId]);

  return (
    <Box sx={{ display: "grid", gap: 2.2 }} className="vfx-pop">
      {!token ? <Alert severity="warning">Login to manage adjustments.</Alert> : null}

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Typography variant="h5" sx={{ fontWeight: 950, letterSpacing: -0.4 }}>
            Adjustments
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.5, color: "text.secondary" }}>
            Manage quarter-level manual adjustments and keep the total adjustment equal to zero.
          </Typography>
          <Stack direction="row" spacing={1.2} sx={{ mt: 2, flexWrap: "wrap" }}>
            <TextField select size="small" label="Quarter" value={quarter} onChange={(e) => setQuarter(e.target.value as AdjustmentRow["quarter"])}>
              {["Q1", "Q2", "Q3", "Q4"].map((q) => (
                <MenuItem key={q} value={q}>
                  {q}
                </MenuItem>
              ))}
            </TextField>
            <Button variant="contained" onClick={addRow}>
              Add Row
            </Button>
            <Button variant="outlined" onClick={savePlan} disabled={!balanced}>
              Save Balanced Plan
            </Button>
          </Stack>
        </CardContent>
      </GlassCard>

      <Stack direction={{ xs: "column", md: "row" }} spacing={2}>
        <GlassCard sx={{ flex: 1 }}>
          <CardContent sx={{ p: 2.5 }}>
            <Typography sx={{ fontWeight: 900 }}>Total</Typography>
            <Typography variant="h4" sx={{ fontWeight: 950, mt: 1, color: balanced ? "#047857" : "#b91c1c" }}>
              {total.toFixed(2)}
            </Typography>
          </CardContent>
        </GlassCard>
        <GlassCard sx={{ flex: 1 }}>
          <CardContent sx={{ p: 2.5 }}>
            <Typography sx={{ fontWeight: 900 }}>Status</Typography>
            <Typography variant="h4" sx={{ fontWeight: 950, mt: 1 }}>
              {balanced ? "Balanced" : "Unbalanced"}
            </Typography>
          </CardContent>
        </GlassCard>
      </Stack>

      <GlassCard>
        <CardContent sx={{ p: 3, display: "grid", gap: 1.2 }}>
          <Typography sx={{ fontWeight: 900 }}>Quarter Adjustment Sheet</Typography>
          {rows.map((row) => (
            <Paper key={row.id} variant="outlined" sx={{ p: 1.2, borderRadius: 2, display: "grid", gap: 1.2 }}>
              <Stack direction={{ xs: "column", md: "row" }} spacing={1.2}>
                <TextField
                  select
                  size="small"
                  label="Quarter"
                  value={row.quarter}
                  onChange={(e) => updateRow(row.id, { quarter: e.target.value as AdjustmentRow["quarter"] })}
                  sx={{ minWidth: 120 }}
                >
                  {["Q1", "Q2", "Q3", "Q4"].map((q) => (
                    <MenuItem key={q} value={q}>
                      {q}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  size="small"
                  label="Description"
                  value={row.description}
                  onChange={(e) => updateRow(row.id, { description: e.target.value })}
                  fullWidth
                />
                <TextField
                  size="small"
                  label="Amount"
                  type="number"
                  value={row.amount}
                  onChange={(e) => updateRow(row.id, { amount: Number(e.target.value || 0) })}
                  sx={{ minWidth: 160 }}
                />
              </Stack>
            </Paper>
          ))}
        </CardContent>
      </GlassCard>

      {savedAt ? <Alert severity="success">Saved at {new Date(savedAt).toLocaleString("en-IN")}.</Alert> : null}
    </Box>
  );
}
