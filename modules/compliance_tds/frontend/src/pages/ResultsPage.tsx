import { Alert, Box, Button, CardContent, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { useAuth, authHeaders } from "../app/auth/AuthContext";
import { GlassCard } from "../components/GlassCard";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";

export function ResultsPage() {
  const { token, activeWorkspaceId, activeClientId } = useAuth();
  const [runs, setRuns] = useState<any[]>([]);
  const [runId, setRunId] = useState("");
  const [summary, setSummary] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ready = useMemo(() => Boolean(token && activeWorkspaceId && activeClientId), [token, activeWorkspaceId, activeClientId]);

  useEffect(() => {
    const load = async () => {
      if (!token || !activeWorkspaceId || !activeClientId) return;
      const res = await fetch(`${API_URL}/results/runs`, { headers: authHeaders(token, activeWorkspaceId, activeClientId) });
      const json = await res.json();
      setRuns(json.runs ?? []);
    };
    load().catch(() => {});
  }, [token, activeWorkspaceId, activeClientId]);

  const loadSummary = async () => {
    if (!token || !activeWorkspaceId || !activeClientId || !runId) return;
    setError(null);
    setSummary(null);
    const res = await fetch(`${API_URL}/results/${runId}/summary`, { headers: authHeaders(token, activeWorkspaceId, activeClientId) });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error ?? "Failed to load summary");
      return;
    }
    setSummary(json);
  };

  return (
    <Box sx={{ display: "grid", gap: 2.2 }} className="vfx-pop">
      {!ready ? <Alert severity="warning">Select a company to view results.</Alert> : null}
      {error ? <Alert severity="error">{error}</Alert> : null}

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Typography variant="h5" sx={{ fontWeight: 900, letterSpacing: -0.3 }}>
            Results
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.5, color: "text.secondary" }}>
            Load reconciliation summaries from previous runs.
          </Typography>
        </CardContent>
      </GlassCard>

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Typography variant="h6" sx={{ mb: 2 }}>
            Reconciliation Runs
          </Typography>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2} alignItems={{ xs: "stretch", sm: "center" }}>
            <TextField
              label="Run ID"
              value={runId}
              onChange={(e) => setRunId(e.target.value)}
              fullWidth
              placeholder={runs[0]?.id ?? ""}
              disabled={!ready}
            />
            <Button
              variant="contained"
              onClick={loadSummary}
              disabled={!ready || !runId}
              sx={{ px: 3 }}
            >
              Load
            </Button>
          </Stack>

          {summary ? (
            <Box sx={{ mt: 2 }}>
              <Typography variant="subtitle2">Counts</Typography>
              <pre
                style={{
                  margin: 0,
                  padding: 12,
                  background: "#F8FAFC",
                  color: "#111827",
                  borderRadius: 12,
                  border: "1px solid #E6EBF2",
                  overflow: "auto"
                }}
              >
                {JSON.stringify(summary.counts ?? {}, null, 2)}
              </pre>
            </Box>
          ) : null}
        </CardContent>
      </GlassCard>
    </Box>
  );
}
