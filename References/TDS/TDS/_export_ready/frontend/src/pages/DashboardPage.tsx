import {
  Alert,
  Box,
  Button,
  CardContent,
  Divider,
  Grid,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import CheckCircleOutlineOutlinedIcon from "@mui/icons-material/CheckCircleOutlineOutlined";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import ErrorOutlineOutlinedIcon from "@mui/icons-material/ErrorOutlineOutlined";
import FactCheckOutlinedIcon from "@mui/icons-material/FactCheckOutlined";
import PercentOutlinedIcon from "@mui/icons-material/PercentOutlined";
import PlaylistAddCheckOutlinedIcon from "@mui/icons-material/PlaylistAddCheckOutlined";
import WarningAmberOutlinedIcon from "@mui/icons-material/WarningAmberOutlined";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth, authHeaders } from "../app/auth/AuthContext";
import { GlassCard } from "../components/GlassCard";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";

type ReconCounts = Record<string, number>;
type ApplicableSummary = {
  period: { fromDate: string | null; toDate: string | null; toleranceRupees: number };
  books: {
    rows: number;
    totalActual: number;
    totalExpected: number;
    variance: number;
    noRuleRows: number;
    missingPanRows: number;
    withinToleranceRows: number;
    overDeductRows: number;
    underDeductRows: number;
    matchPct: number;
  };
  conso: {
    rows: number;
    totalActual: number;
    totalExpected: number;
    variance: number;
    noRuleRows: number;
    missingPanRows: number;
    withinToleranceRows: number;
    overDeductRows: number;
    underDeductRows: number;
    matchPct: number;
  };
};

type RecoSummary = {
  panCount: number;
  leftTotalAmount: number;
  rightTotalAmount: number;
  differenceAmountTotal: number;
  leftTotalTds: number;
  rightTotalTds: number;
  differenceTdsTotal: number;
  positiveCount: number;
  negativeCount: number;
  zeroCount: number;
};

type RecoRow = {
  pan: string;
  leftTotalAmount: number;
  leftTotalTds: number;
  rightTotalAmount: number;
  rightTotalTds: number;
  differenceAmount: number;
  differenceTds: number;
  leftRows: number;
  rightRows: number;
};

function isoDate(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDateLabel(iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function n(v: number) {
  return new Intl.NumberFormat("en-IN").format(v);
}

function getFYDefaults(now = new Date()) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const fyEndYear = month >= 3 ? year : year - 1;
  const from = new Date(fyEndYear - 1, 3, 1);
  const to = new Date(fyEndYear, 2, 31);
  return { from: isoDate(from), to: isoDate(to) };
}

export function DashboardPage() {
  const nav = useNavigate();
  const { token, activeWorkspaceId, activeClientId, workspaces } = useAuth();

  const [message, setMessage] = useState<string | null>(null);
  const [runs, setRuns] = useState<any[]>([]);
  const [counts, setCounts] = useState<ReconCounts>({});
  const [loadingRuns, setLoadingRuns] = useState(false);

  const { from: defaultFrom, to: defaultTo } = useMemo(() => getFYDefaults(new Date()), []);
  const [fromDate, setFromDate] = useState(defaultFrom);
  const [toDate, setToDate] = useState(defaultTo);
  const [toleranceRupees, setToleranceRupees] = useState(10);
  const [running, setRunning] = useState(false);
  const [applicable, setApplicable] = useState<ApplicableSummary | null>(null);
  const [recoLoading, setRecoLoading] = useState(false);
  const [recoSummary, setRecoSummary] = useState<RecoSummary | null>(null);
  const [recoRows, setRecoRows] = useState<RecoRow[]>([]);

  const ready = useMemo(() => Boolean(token && activeWorkspaceId && activeClientId), [token, activeWorkspaceId, activeClientId]);
  const activeWorkspace = useMemo(() => workspaces.find((w) => w.id === activeWorkspaceId) ?? null, [workspaces, activeWorkspaceId]);
  const activeCompany = useMemo(() => activeWorkspace?.clients.find((c) => c.id === activeClientId) ?? null, [activeWorkspace, activeClientId]);

  const latestRun = useMemo(() => runs[0] ?? null, [runs]);
  const statsTotals = (latestRun?.stats as any)?.totals as { booksRows?: number; formRows?: number; resultRows?: number } | undefined;
  const statsCounts = (latestRun?.stats as any)?.counts as ReconCounts | undefined;

  const derivedCounts = useMemo(() => {
    const c = Object.keys(counts).length ? counts : statsCounts ?? {};
    const matched = c.MATCHED ?? 0;
    const panMismatch = c.PAN_MISMATCH ?? 0;
    const sectionMismatch = c.SECTION_MISMATCH ?? 0;
    const amountMismatch = c.AMOUNT_MISMATCH ?? 0;
    const notReflected = c.NOT_REFLECTED ?? 0;
    const extraIn26as = c.EXTRA_IN_26AS ?? 0;
    const computedRows = matched + panMismatch + sectionMismatch + amountMismatch + notReflected + extraIn26as;
    const resultRows = (statsTotals?.resultRows ?? 0) || computedRows;
    const matchPct = resultRows ? Math.round((matched / resultRows) * 1000) / 10 : 0;
    const mismatches = panMismatch + sectionMismatch + amountMismatch;
    return { matched, panMismatch, sectionMismatch, amountMismatch, notReflected, extraIn26as, mismatches, matchPct };
  }, [counts, statsCounts, statsTotals?.resultRows]);

  const loadRuns = async () => {
    if (!token || !activeWorkspaceId || !activeClientId) return;
    setLoadingRuns(true);
    try {
      const res = await fetch(`${API_URL}/reconcile/runs`, { headers: authHeaders(token, activeWorkspaceId, activeClientId) });
      const json = await res.json();
      const list = (json.runs ?? []) as any[];
      setRuns(list);
      const first = list[0];
      if (first?.id) {
        const runCounts = (first.stats as any)?.counts as ReconCounts | undefined;
        if (runCounts && Object.keys(runCounts).length) {
          setCounts(runCounts);
        } else {
          const s = await fetch(`${API_URL}/results/${first.id}/summary`, { headers: authHeaders(token, activeWorkspaceId, activeClientId) });
          const summary = await s.json();
          setCounts(summary.counts ?? {});
        }
      } else {
        setCounts({});
      }
    } finally {
      setLoadingRuns(false);
    }
  };

  const loadApplicable = async () => {
    if (!token || !activeWorkspaceId || !activeClientId) return;
    const qs = new URLSearchParams();
    if (fromDate) qs.set("fromDate", fromDate);
    if (toDate) qs.set("toDate", toDate);
    qs.set("toleranceRupees", String(toleranceRupees));
    const res = await fetch(`${API_URL}/tds/applicable/summary?${qs.toString()}`, { headers: authHeaders(token, activeWorkspaceId, activeClientId) });
    const json = await res.json();
    setApplicable(json);
  };

  const loadRecoSummary = async () => {
    if (!token || !activeWorkspaceId || !activeClientId) return;
    setRecoLoading(true);
    try {
      const qs = new URLSearchParams({
        leftSource: "BOOKS",
        rightSource: "TRACES_CONSO",
        limit: "8"
      });
      if (fromDate) qs.set("fromDate", fromDate);
      if (toDate) qs.set("toDate", toDate);

      const res = await fetch(`${API_URL}/tds/reco/pan-difference?${qs.toString()}`, { headers: authHeaders(token, activeWorkspaceId, activeClientId) });
      const json = (await res.json()) as { summary?: RecoSummary; rows?: RecoRow[] };
      if (!res.ok) return;
      setRecoSummary(json.summary ?? null);
      setRecoRows(json.rows ?? []);
    } finally {
      setRecoLoading(false);
    }
  };

  useEffect(() => {
    loadRuns().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, activeWorkspaceId, activeClientId]);

  useEffect(() => {
    loadApplicable().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, activeWorkspaceId, activeClientId, fromDate, toDate, toleranceRupees]);

  useEffect(() => {
    loadRecoSummary().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, activeWorkspaceId, activeClientId, fromDate, toDate]);

  const runRecon = async () => {
    if (!token || !activeWorkspaceId || !activeClientId) return;
    setMessage(null);
    setRunning(true);
    try {
      const res = await fetch(`${API_URL}/reconcile`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(token, activeWorkspaceId, activeClientId) },
        body: JSON.stringify({
          toleranceRupees,
          fromDate: fromDate || undefined,
          toDate: toDate || undefined
        })
      });
      const json = await res.json();
      if (!res.ok) {
        setMessage(json?.message ?? "Failed to queue reconciliation");
        return;
      }
      setMessage(`Queued reconciliation run: ${json.run.id}`);
      await loadRuns();
    } finally {
      setRunning(false);
    }
  };

  const statusLabel = String(latestRun?.status ?? "-").replaceAll("_", " ");
  const statusColor =
    latestRun?.status === "COMPLETED" ? "#16A34A" : latestRun?.status === "FAILED" ? "#DC2626" : latestRun?.status ? "#F97316" : "#64748B";

  return (
    <Box sx={{ display: "grid", gap: 2.2 }} className="vfx-pop">
      {!ready ? <Alert severity="warning">Select a company to view dashboard.</Alert> : null}
      {message ? <Alert severity="info">{message}</Alert> : null}

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Stack direction={{ xs: "column", md: "row" }} spacing={2} alignItems={{ xs: "stretch", md: "center" }} justifyContent="space-between">
            <Box>
              <Typography variant="h4" sx={{ fontWeight: 950, letterSpacing: -0.7 }}>
                TDS Reconciliation
              </Typography>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.6, flexWrap: "wrap" }}>
                <Typography variant="body2" sx={{ color: "text.secondary" }}>
                  {activeCompany?.name ?? "Select a company to begin"}
                </Typography>
                <Box sx={{ width: 4, height: 4, borderRadius: 999, bgcolor: "divider" }} />
                <Box
                  sx={{
                    px: 1.2,
                    py: 0.35,
                    borderRadius: 999,
                    bgcolor: alpha(statusColor, 0.12),
                    color: statusColor,
                    border: `1px solid ${alpha(statusColor, 0.18)}`
                  }}
                >
                  <Typography variant="caption" sx={{ fontWeight: 800 }}>
                    {loadingRuns ? "Loading..." : statusLabel}
                  </Typography>
                </Box>
                {latestRun?.createdAt ? (
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    Last run: {new Date(latestRun.createdAt).toLocaleString("en-GB")}
                  </Typography>
                ) : null}
              </Stack>
            </Box>

            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.2} alignItems={{ xs: "stretch", sm: "center" }}>
              <Button variant="outlined" onClick={() => nav("/m/tds/upload")} sx={{ px: 2.6 }}>
                Open Reco
              </Button>
              <Button variant="outlined" onClick={() => nav("/m/tds/results")} sx={{ px: 2.6 }}>
                View Results
              </Button>
              <Button variant="contained" onClick={runRecon} disabled={!ready || running} sx={{ px: 3.2 }}>
                {running ? "Queuing..." : "Run Reconciliation"}
              </Button>
            </Stack>
          </Stack>

          <Divider sx={{ my: 2.2 }} />

          <Grid container spacing={2} alignItems="center">
            <Grid item xs={12} md={5}>
              <Stack direction="row" spacing={1.2} alignItems="center">
                <TextField label="From" type="date" size="small" value={fromDate} onChange={(e) => setFromDate(e.target.value)} disabled={!ready} InputLabelProps={{ shrink: true }} fullWidth />
                <TextField label="To" type="date" size="small" value={toDate} onChange={(e) => setToDate(e.target.value)} disabled={!ready} InputLabelProps={{ shrink: true }} fullWidth />
              </Stack>
            </Grid>
            <Grid item xs={12} md={3}>
              <TextField
                label="Tolerance (Rs)"
                size="small"
                type="number"
                value={toleranceRupees}
                onChange={(e) => setToleranceRupees(Number(e.target.value))}
                disabled={!ready}
                inputProps={{ min: 0, max: 100, step: 1 }}
                fullWidth
              />
            </Grid>
            <Grid item xs={12} md={4}>
              <Box
                sx={{
                  px: 2,
                  py: 1.2,
                  borderRadius: 2,
                  bgcolor: alpha("#F97316", 0.08),
                  border: `1px solid ${alpha("#F97316", 0.22)}`
                }}
              >
                <Typography variant="body2" sx={{ fontWeight: 800, color: alpha("#9A3412", 0.92) }}>
                  Period: {formatDateLabel(fromDate)} to {formatDateLabel(toDate)} | As on: {new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}
                </Typography>
              </Box>
            </Grid>
          </Grid>
        </CardContent>
      </GlassCard>

      <Grid container spacing={2}>
        {[
          { label: "Books Rows", value: statsTotals?.booksRows ?? 0, icon: <DescriptionOutlinedIcon />, color: "#1D4ED8" },
          { label: "26AS Rows", value: statsTotals?.formRows ?? 0, icon: <FactCheckOutlinedIcon />, color: "#0F766E" },
          { label: "Matched", value: derivedCounts.matched, icon: <CheckCircleOutlineOutlinedIcon />, color: "#16A34A" },
          { label: "Missing in 26AS", value: derivedCounts.notReflected, icon: <ErrorOutlineOutlinedIcon />, color: "#DC2626" },
          { label: "Extra in 26AS", value: derivedCounts.extraIn26as, icon: <PlaylistAddCheckOutlinedIcon />, color: "#6D28D9" },
          { label: "Match %", value: derivedCounts.matchPct, icon: <PercentOutlinedIcon />, color: "#7C3AED", suffix: "%" }
        ].map((k) => (
          <Grid item xs={12} sm={6} md={4} lg={2} key={k.label}>
            <GlassCard sx={{ height: "100%" }}>
              <CardContent sx={{ p: 2.2, display: "flex", alignItems: "center", gap: 1.6 }}>
                <Box
                  sx={{
                    width: 44,
                    height: 44,
                    borderRadius: 999,
                    display: "grid",
                    placeItems: "center",
                    bgcolor: alpha(k.color, 0.12),
                    color: k.color,
                    flex: "0 0 auto"
                  }}
                >
                  {k.icon}
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" sx={{ color: "text.secondary", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {k.label}
                  </Typography>
                  <Typography variant="h6" sx={{ mt: 0.2, fontWeight: 950, letterSpacing: -0.2, color: k.color }}>
                    {typeof k.value === "number" ? `${n(k.value)}${k.suffix ?? ""}` : String(k.value)}
                  </Typography>
                </Box>
              </CardContent>
            </GlassCard>
          </Grid>
        ))}
      </Grid>

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Stack direction={{ xs: "column", md: "row" }} spacing={2} alignItems={{ xs: "stretch", md: "center" }} justifyContent="space-between">
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 900 }}>
                Reco Snapshot (Books vs Conso)
              </Typography>
              <Typography variant="body2" sx={{ mt: 0.5, color: "text.secondary" }}>
                PAN-wise totals with Difference = Left (Books) - Right (Conso).
              </Typography>
            </Box>
            <Button variant="outlined" onClick={() => nav("/m/tds/upload")}>
              Open Full Reco
            </Button>
          </Stack>

          <Grid container spacing={2} sx={{ mt: 1.2 }}>
            {[
              { label: "PAN count", value: recoSummary?.panCount ?? 0, color: "#1D4ED8" },
              { label: "Books Amount", value: recoSummary?.leftTotalAmount ?? 0, color: "#0F766E", money: true },
              { label: "Conso Amount", value: recoSummary?.rightTotalAmount ?? 0, color: "#7C3AED", money: true },
              { label: "Amount Diff (L - R)", value: recoSummary?.differenceAmountTotal ?? 0, color: (recoSummary?.differenceAmountTotal ?? 0) >= 0 ? "#0F766E" : "#DC2626", money: true },
              { label: "Books TDS", value: recoSummary?.leftTotalTds ?? 0, color: "#1D4ED8", money: true },
              { label: "Conso TDS", value: recoSummary?.rightTotalTds ?? 0, color: "#0F766E", money: true },
              { label: "TDS Diff (L - R)", value: recoSummary?.differenceTdsTotal ?? 0, color: (recoSummary?.differenceTdsTotal ?? 0) >= 0 ? "#0F766E" : "#DC2626", money: true }
            ].map((i) => (
              <Grid item xs={12} sm={6} md={4} lg={2} key={i.label}>
                <Box sx={{ p: 2, borderRadius: 2, border: "1px solid #E6EBF2", bgcolor: "#FFFFFF" }}>
                  <Typography variant="body2" sx={{ color: "text.secondary" }}>
                    {i.label}
                  </Typography>
                  <Typography variant="h6" sx={{ mt: 0.2, fontWeight: 950, color: i.color }}>
                    {i.money ? `Rs ${n(i.value)}` : n(i.value)}
                  </Typography>
                </Box>
              </Grid>
            ))}
          </Grid>

          <TableContainer component={Paper} variant="outlined" sx={{ mt: 2 }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 900 }}>PAN</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Books Amount</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Conso Amount</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Amount Diff</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Books TDS</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Conso TDS</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>TDS Diff</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {recoRows.map((row) => (
                  <TableRow key={row.pan}>
                    <TableCell>{row.pan}</TableCell>
                    <TableCell>Rs {n(row.leftTotalAmount)}</TableCell>
                    <TableCell>Rs {n(row.rightTotalAmount)}</TableCell>
                    <TableCell sx={{ color: row.differenceAmount >= 0 ? "#0F766E" : "#DC2626", fontWeight: 800 }}>Rs {n(row.differenceAmount)}</TableCell>
                    <TableCell>Rs {n(row.leftTotalTds)}</TableCell>
                    <TableCell>Rs {n(row.rightTotalTds)}</TableCell>
                    <TableCell sx={{ color: row.differenceTds >= 0 ? "#0F766E" : "#DC2626", fontWeight: 800 }}>Rs {n(row.differenceTds)}</TableCell>
                  </TableRow>
                ))}
                {!recoRows.length ? (
                  <TableRow>
                    <TableCell colSpan={7}>
                      <Typography variant="body2" sx={{ py: 1.6, color: "text.secondary", textAlign: "center" }}>
                        {recoLoading ? "Loading Reco snapshot..." : "Reco snapshot not available yet."}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </TableContainer>
        </CardContent>
      </GlassCard>

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Stack direction={{ xs: "column", md: "row" }} spacing={2} alignItems={{ xs: "stretch", md: "center" }} justifyContent="space-between">
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 900 }}>
                Books vs Applicable TDS (Calculated)
              </Typography>
              <Typography variant="body2" sx={{ mt: 0.5, color: "text.secondary" }}>
                Uses Applicability Master + Lower Deduction certificates for expected TDS.
              </Typography>
            </Box>
            <Box
              sx={{
                px: 1.4,
                py: 0.65,
                borderRadius: 999,
                bgcolor: alpha("#1D4ED8", 0.1),
                border: `1px solid ${alpha("#1D4ED8", 0.16)}`,
                color: "#1D4ED8",
                display: "inline-flex",
                alignItems: "center",
                gap: 0.8
              }}
            >
              <Typography variant="caption" sx={{ fontWeight: 900 }}>
                Within tolerance: {applicable?.books.matchPct ?? 0}%
              </Typography>
            </Box>
          </Stack>

          <Grid container spacing={2} sx={{ mt: 1.2 }}>
            {[
              { label: "Books rows evaluated", value: applicable?.books.rows ?? 0, color: "#1D4ED8" },
              { label: "Books TDS (Actual)", value: applicable?.books.totalActual ?? 0, color: "#0F766E", money: true },
              { label: "Applicable TDS (Expected)", value: applicable?.books.totalExpected ?? 0, color: "#7C3AED", money: true },
              { label: "Variance (Actual - Expected)", value: applicable?.books.variance ?? 0, color: "#F97316", money: true },
              { label: "No rule rows", value: applicable?.books.noRuleRows ?? 0, color: "#64748B" },
              { label: "Missing PAN rows", value: applicable?.books.missingPanRows ?? 0, color: "#DC2626" }
            ].map((i) => (
              <Grid item xs={12} sm={6} md={4} lg={2} key={i.label}>
                <Box sx={{ p: 2, borderRadius: 2, border: "1px solid #E6EBF2", bgcolor: "#FFFFFF" }}>
                  <Typography variant="body2" sx={{ color: "text.secondary" }}>
                    {i.label}
                  </Typography>
                  <Typography variant="h6" sx={{ mt: 0.2, fontWeight: 950, color: i.color }}>
                    {i.money ? `Rs ${n(i.value)}` : n(i.value)}
                  </Typography>
                </Box>
              </Grid>
            ))}
          </Grid>
        </CardContent>
      </GlassCard>

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Stack direction={{ xs: "column", md: "row" }} spacing={2} alignItems={{ xs: "stretch", md: "center" }} justifyContent="space-between">
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 900 }}>
                Exceptions
              </Typography>
              <Typography variant="body2" sx={{ mt: 0.5, color: "text.secondary" }}>
                Breakdown of mismatch reasons from the latest run.
              </Typography>
            </Box>
            <Box
              sx={{
                px: 1.4,
                py: 0.65,
                borderRadius: 999,
                bgcolor: alpha("#F97316", 0.1),
                border: `1px solid ${alpha("#F97316", 0.18)}`,
                color: "#F97316",
                display: "inline-flex",
                alignItems: "center",
                gap: 0.8
              }}
            >
              <WarningAmberOutlinedIcon fontSize="small" />
              <Typography variant="caption" sx={{ fontWeight: 900 }}>
                Total mismatches: {n(derivedCounts.mismatches)}
              </Typography>
            </Box>
          </Stack>

          <Grid container spacing={2} sx={{ mt: 1.2 }}>
            {[
              { label: "PAN mismatch", value: derivedCounts.panMismatch, color: "#F97316" },
              { label: "Section mismatch", value: derivedCounts.sectionMismatch, color: "#F97316" },
              { label: "Amount mismatch", value: derivedCounts.amountMismatch, color: "#F97316" }
            ].map((i) => (
              <Grid item xs={12} md={4} key={i.label}>
                <Box sx={{ p: 2, borderRadius: 2, border: "1px solid #E6EBF2", bgcolor: "#FFFFFF" }}>
                  <Typography variant="body2" sx={{ color: "text.secondary" }}>
                    {i.label}
                  </Typography>
                  <Typography variant="h6" sx={{ mt: 0.2, fontWeight: 950, color: i.color }}>
                    {n(i.value)}
                  </Typography>
                </Box>
              </Grid>
            ))}
          </Grid>
        </CardContent>
      </GlassCard>
    </Box>
  );
}
