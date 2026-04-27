import {
  Alert,
  Box,
  Button,
  CardContent,
  Checkbox,
  Chip,
  Divider,
  FormControlLabel,
  Grid,
  IconButton,
  InputAdornment,
  MenuItem,
  Paper,
  Popover,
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
import FilterListIcon from "@mui/icons-material/FilterList";
import { useEffect, useMemo, useState } from "react";
import { useAuth, authHeaders } from "../app/auth/AuthContext";
import { GlassCard } from "../components/GlassCard";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";

type UploadEndpoint = "books" | "form26as" | "tracesConso" | "challans" | "tdsPayable" | "applicabilityMaster" | "lowerDeduction";
type RecoSource = "BOOKS" | "FORM26AS" | "TRACES_CONSO" | "TDS_PAYABLE";

type RecoResponse = {
  filters: {
    leftSource: RecoSource;
    rightSource: RecoSource;
    fromDate: string | null;
    toDate: string | null;
    financialYear: string | null;
    assessmentYear: string | null;
    quarter: "ALL" | "Q1" | "Q2" | "Q3" | "Q4";
  };
  summary: {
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
  rows: Array<{
    pan: string;
    deducteeName: string;
    leftTotalAmount: number;
    leftTotalTds: number;
    rightTotalAmount: number;
    rightTotalTds: number;
    differenceAmount: number;
    differenceTds: number;
    leftRows: number;
    rightRows: number;
  }>;
};

const sourceOptions: Array<{ value: RecoSource; label: string }> = [
  { value: "BOOKS", label: "Books" },
  { value: "TRACES_CONSO", label: "TRACES" },
  { value: "FORM26AS", label: "Form 26AS" },
  { value: "TDS_PAYABLE", label: "TDS Payable Ledger" }
];

const FIXED_LEFT_SOURCE: RecoSource = "BOOKS";
const FIXED_RIGHT_SOURCE: RecoSource = "TRACES_CONSO";
const quarterOptions: Array<"ALL" | "Q1" | "Q2" | "Q3" | "Q4"> = ["ALL", "Q1", "Q2", "Q3", "Q4"];

type ReturnType = "ALL" | "24Q" | "26Q" | "27Q" | "27EQ";
const returnTypeOptions: Array<{ value: ReturnType; label: string }> = [
  { value: "ALL", label: "All" },
  { value: "24Q", label: "24Q – Salary" },
  { value: "26Q", label: "26Q – Non-Salary" },
  { value: "27Q", label: "27Q – NRI" },
  { value: "27EQ", label: "27EQ – TCS" }
];

type TextFilter = { type: "text"; search: string; selected: string[] };
type NumFilter = { type: "num"; min: string; max: string };
type ColFilter = TextFilter | NumFilter;

const TEXT_FILTER_COLS = new Set(["pan", "deducteeName"]);

function ColumnFilterPopover({
  col,
  anchorEl,
  onClose,
  filter,
  uniqueValues,
  onChange,
  onClear,
}: {
  col: string;
  anchorEl: HTMLElement | null;
  onClose: () => void;
  filter: ColFilter | undefined;
  uniqueValues: string[];
  onChange: (f: ColFilter) => void;
  onClear: () => void;
}) {
  const isText = TEXT_FILTER_COLS.has(col);
  const textF: TextFilter = filter && filter.type === "text" ? filter : { type: "text", search: "", selected: [] };
  const numF: NumFilter = filter && filter.type === "num" ? filter : { type: "num", min: "", max: "" };
  const visibleValues = textF.search
    ? uniqueValues.filter(v => v.toLowerCase().includes(textF.search.toLowerCase()))
    : uniqueValues;
  return (
    <Popover
      open={Boolean(anchorEl)}
      anchorEl={anchorEl}
      onClose={onClose}
      anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
      transformOrigin={{ vertical: "top", horizontal: "left" }}
      PaperProps={{ sx: { minWidth: 230, maxWidth: 300, p: 1.5, boxShadow: "0 8px 30px rgba(0,0,0,0.18)", borderRadius: 2 } }}
    >
      <Typography variant="caption" sx={{ fontWeight: 800, color: "text.secondary", textTransform: "uppercase", letterSpacing: 0.6, fontSize: 10, display: "block", mb: 1 }}>
        {isText ? (col === "pan" ? "Filter: PAN" : "Filter: Deductee Name") : "Number Range Filter"}
      </Typography>
      {isText ? (
        <>
          <TextField
            size="small"
            placeholder="Search…"
            value={textF.search}
            onChange={(e) => onChange({ ...textF, search: e.target.value })}
            InputProps={{ startAdornment: <InputAdornment position="start">🔍</InputAdornment> }}
            fullWidth
            sx={{ mb: 1 }}
          />
          <Divider sx={{ mb: 0.5 }} />
          <Box sx={{ maxHeight: 200, overflowY: "auto" }}>
            <FormControlLabel
              sx={{ display: "flex", mx: 0, mb: 0.2 }}
              control={
                <Checkbox
                  size="small"
                  checked={textF.selected.length === 0}
                  indeterminate={textF.selected.length > 0 && textF.selected.length < uniqueValues.length}
                  onChange={(e) => onChange({ type: "text", search: textF.search, selected: e.target.checked ? [] : [...uniqueValues] })}
                />
              }
              label={<Typography variant="body2" sx={{ fontWeight: 700, fontSize: 12 }}>Select All</Typography>}
            />
            {visibleValues.map(v => (
              <FormControlLabel
                key={v || "__blank__"}
                sx={{ display: "flex", mx: 0 }}
                control={
                  <Checkbox
                    size="small"
                    checked={textF.selected.length === 0 || textF.selected.includes(v)}
                    onChange={(e) => {
                      const base = textF.selected.length === 0 ? uniqueValues : textF.selected;
                      const next = e.target.checked ? [...new Set([...base, v])] : base.filter(x => x !== v);
                      onChange({ type: "text", search: textF.search, selected: next.length === uniqueValues.length ? [] : next });
                    }}
                  />
                }
                label={<Typography variant="body2" sx={{ fontSize: 12 }}>{v || "(blank)"}</Typography>}
              />
            ))}
          </Box>
        </>
      ) : (
        <Box sx={{ display: "grid", gap: 1.2 }}>
          <TextField size="small" label="Min value" value={numF.min} type="number" onChange={(e) => onChange({ type: "num", min: e.target.value, max: numF.max })} fullWidth />
          <TextField size="small" label="Max value" value={numF.max} type="number" onChange={(e) => onChange({ type: "num", min: numF.min, max: e.target.value })} fullWidth />
        </Box>
      )}
      <Divider sx={{ my: 1 }} />
      <Button size="small" color="error" variant="outlined" onClick={onClear} fullWidth sx={{ fontSize: 12 }}>
        Clear Filter
      </Button>
    </Popover>
  );
}

function fmtMoney(value: number) {
  return `Rs ${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(value ?? 0)}`;
}

function buildFinancialYearOptions() {
  const currentYear = new Date().getFullYear();
  return [currentYear - 1, currentYear, currentYear + 1, currentYear + 2].map((startYear) => {
    const endYear = String((startYear + 1) % 100).padStart(2, "0");
    return `${startYear}-${endYear}`;
  });
}

function deriveAssessmentYear(financialYear: string) {
  const [startYear] = financialYear.split("-");
  const start = Number(startYear);
  if (!Number.isFinite(start)) return "";
  const nextStart = start + 1;
  return `${nextStart}-${String((nextStart + 1) % 100).padStart(2, "0")}`;
}

function deriveFinancialYearFromAssessmentYear(assessmentYear: string) {
  const [startYear] = assessmentYear.split("-");
  const start = Number(startYear);
  if (!Number.isFinite(start) || start <= 0) return "";
  const fyStart = start - 1;
  return `${fyStart}-${String(start % 100).padStart(2, "0")}`;
}

export function UploadPage() {
  const { token, activeWorkspaceId, activeClientId } = useAuth();
  const fyOptions = useMemo(() => buildFinancialYearOptions(), []);
  const [financialYear, setFinancialYear] = useState("");
  const [assessmentYear, setAssessmentYear] = useState("");
  const [quarter, setQuarter] = useState<"ALL" | "Q1" | "Q2" | "Q3" | "Q4">("ALL");
  const [returnType, setReturnType] = useState<ReturnType>("ALL");
  const [reco, setReco] = useState<RecoResponse | null>(null);
  const [recoLoading, setRecoLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ready = useMemo(() => Boolean(token && activeWorkspaceId && activeClientId), [token, activeWorkspaceId, activeClientId]);

  const [colFilters, setColFilters] = useState<Record<string, ColFilter>>({});
  const [filterAnchor, setFilterAnchor] = useState<{ col: string; el: HTMLElement } | null>(null);

  const uniqueValuesMap = useMemo((): Record<string, string[]> => {
    if (!reco?.rows) return {};
    return {
      pan: [...new Set(reco.rows.map(r => r.pan ?? ""))].sort(),
      deducteeName: [...new Set(reco.rows.map(r => r.deducteeName ?? ""))].sort(),
    };
  }, [reco?.rows]);

  const filteredRows = useMemo(() => {
    if (!reco?.rows) return [];
    return reco.rows.filter((row) => {
      for (const [col, f] of Object.entries(colFilters)) {
        if (f.type === "text") {
          const val = String((row as Record<string, unknown>)[col] ?? "");
          if (f.search && !val.toLowerCase().includes(f.search.toLowerCase())) return false;
          if (f.selected.length > 0 && !f.selected.includes(val)) return false;
        } else {
          const val = Number((row as Record<string, unknown>)[col] ?? 0);
          if (f.min !== "" && val < Number(f.min)) return false;
          if (f.max !== "" && val > Number(f.max)) return false;
        }
      }
      return true;
    });
  }, [reco?.rows, colFilters]);

  useEffect(() => {
    if (financialYear || fyOptions.length === 0) return;
    const currentFy = fyOptions[1] ?? fyOptions[0] ?? "";
    setFinancialYear(currentFy);
    setAssessmentYear(deriveAssessmentYear(currentFy));
  }, [financialYear, fyOptions]);

  const handleFinancialYearChange = (value: string) => {
    setFinancialYear(value);
    setAssessmentYear(deriveAssessmentYear(value));
  };

  const handleAssessmentYearChange = (value: string) => {
    setAssessmentYear(value);
    setFinancialYear(deriveFinancialYearFromAssessmentYear(value));
  };

  const loadReco = async () => {
    if (!token || !activeWorkspaceId || !activeClientId) return;
    setRecoLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        leftSource: FIXED_LEFT_SOURCE,
        rightSource: FIXED_RIGHT_SOURCE,
        limit: "500"
      });
      if (financialYear) qs.set("financialYear", financialYear);
      if (assessmentYear) qs.set("assessmentYear", assessmentYear);
      if (quarter) qs.set("quarter", quarter);
      if (returnType && returnType !== "ALL") qs.set("returnType", returnType);

      const res = await fetch(`${API_URL}/tds/reco/pan-difference?${qs.toString()}`, {
        headers: authHeaders(token, activeWorkspaceId, activeClientId)
      });
      const json = (await res.json()) as RecoResponse & { message?: string };
      if (!res.ok) throw new Error(json.message ?? "Failed to load PAN-wise reconciliation");
      setReco(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load PAN-wise reconciliation");
      setReco(null);
    } finally {
      setRecoLoading(false);
    }
  };

  useEffect(() => {
    loadReco().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, token, activeWorkspaceId, activeClientId, financialYear, assessmentYear, quarter, returnType]);

  const leftLabel = sourceOptions.find((s) => s.value === FIXED_LEFT_SOURCE)?.label ?? FIXED_LEFT_SOURCE;
  const rightLabel = sourceOptions.find((s) => s.value === FIXED_RIGHT_SOURCE)?.label ?? FIXED_RIGHT_SOURCE;

  return (
    <Box sx={{ display: "grid", gap: 2.2 }} className="vfx-pop">
      {!ready ? <Alert severity="warning">Select a workspace and client before loading Reco.</Alert> : null}
      {message ? <Alert severity="success">{message}</Alert> : null}
      {error ? <Alert severity="error">{error}</Alert> : null}

      <GlassCard>
        <CardContent sx={{ p: 3, display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
          <Box sx={{ flex: 1, minWidth: 220 }}>
            <Typography variant="h5" sx={{ fontWeight: 900, letterSpacing: -0.5, lineHeight: 1.2 }}>
              PAN-wise Reconciliation
            </Typography>
           
          </Box>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: "wrap" }}>
            <Chip
              label={leftLabel}
              sx={{ bgcolor: "#DBEAFE", color: "#1D4ED8", fontWeight: 800, border: "1.5px solid #BFDBFE", fontSize: 13 }}
            />
            <Typography sx={{ fontWeight: 900, color: "text.secondary", fontSize: 20, lineHeight: 1 }}>↔</Typography>
            <Chip
              label={rightLabel}
              sx={{ bgcolor: "#CCFBF1", color: "#0F766E", fontWeight: 800, border: "1.5px solid #99F6E4", fontSize: 13 }}
            />
            <Chip label="Diff = Left − Right" size="small" variant="outlined" sx={{ color: "text.secondary", fontSize: 11, ml: 0.5 }} />
          </Stack>
        </CardContent>
      </GlassCard>

      <GlassCard>
        <CardContent sx={{ p: 3, display: "grid", gap: 2 }}>
          <Grid container spacing={1.5} alignItems="center">
            <Grid item xs={12} sm={6} md={3}>
              <TextField select size="small" fullWidth label="Financial Year / Tax Year" value={financialYear} onChange={(e) => handleFinancialYearChange(e.target.value)}>
                {fyOptions.map((value) => (
                  <MenuItem key={value} value={value}>
                    {value}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <TextField select size="small" fullWidth label="Assessment Year" value={assessmentYear} onChange={(e) => handleAssessmentYearChange(e.target.value)}>
                {fyOptions.map((value) => (
                  <MenuItem key={deriveAssessmentYear(value)} value={deriveAssessmentYear(value)}>
                    {deriveAssessmentYear(value)}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            <Grid item xs={12} sm={6} md={2}>
              <TextField select size="small" fullWidth label="TDS Return Type" value={returnType} onChange={(e) => setReturnType(e.target.value as ReturnType)}>
                {returnTypeOptions.map((opt) => (
                  <MenuItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            <Grid item xs={6} sm={4} md={1}>
              <TextField select size="small" fullWidth label="Quarter" value={quarter} onChange={(e) => setQuarter(e.target.value as "ALL" | "Q1" | "Q2" | "Q3" | "Q4")}>
                {quarterOptions.map((value) => (
                  <MenuItem key={value} value={value}>
                    {value}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            <Grid item xs={6} sm={8} md={2}>
              <Button
                fullWidth
                variant="contained"
                onClick={loadReco}
                disabled={!ready || recoLoading}
                sx={{
                  height: 40,
                  fontWeight: 800,
                  letterSpacing: 0.4,
                  borderRadius: 2,
                  background: "linear-gradient(135deg, #1D4ED8 0%, #2563EB 100%)",
                  boxShadow: "0 4px 14px rgba(29,78,216,0.25)",
                  "&:hover": { background: "linear-gradient(135deg, #1E40AF 0%, #1D4ED8 100%)", boxShadow: "0 6px 18px rgba(29,78,216,0.35)" },
                  "&:disabled": { background: "#CBD5E1", boxShadow: "none" }
                }}
              >
                {recoLoading ? "Refreshing…" : "↻  Refresh Reco"}
              </Button>
            </Grid>
          </Grid>

          {reco ? (
            <Box sx={{ display: "flex", gap: 1.5, flexWrap: "nowrap", overflowX: "auto" }}>
              <Paper elevation={0} sx={{ p: "10px 14px", borderRadius: 2, border: "1.5px solid #E2E8F0", borderLeft: "4px solid #64748B", bgcolor: "#F8FAFC", flexShrink: 0, minWidth: 80 }}>
                <Typography variant="caption" sx={{ color: "#64748B", fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.6, fontSize: 9, display: "block" }}>PAN Count</Typography>
                <Typography sx={{ fontWeight: 900, fontSize: 16, lineHeight: 1.3, color: "#1E293B", mt: 0.2 }}>{reco.summary.panCount.toLocaleString("en-IN")}</Typography>
              </Paper>
              <Paper elevation={0} sx={{ p: "10px 14px", borderRadius: 2, border: "1.5px solid #BFDBFE", borderLeft: "4px solid #1D4ED8", bgcolor: "#EFF6FF", flex: 1, minWidth: 140 }}>
                <Typography variant="caption" sx={{ color: "#1D4ED8", fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.6, fontSize: 9, display: "block" }}>Books Amount</Typography>
                <Typography sx={{ fontWeight: 900, fontSize: 13, lineHeight: 1.3, color: "#1D4ED8", mt: 0.2 }}>{fmtMoney(reco.summary.leftTotalAmount)}</Typography>
              </Paper>
              <Paper elevation={0} sx={{ p: "10px 14px", borderRadius: 2, border: "1.5px solid #99F6E4", borderLeft: "4px solid #0F766E", bgcolor: "#F0FDFA", flex: 1, minWidth: 140 }}>
                <Typography variant="caption" sx={{ color: "#0F766E", fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.6, fontSize: 9, display: "block" }}>Conso Amount</Typography>
                <Typography sx={{ fontWeight: 900, fontSize: 13, lineHeight: 1.3, color: "#0F766E", mt: 0.2 }}>{fmtMoney(reco.summary.rightTotalAmount)}</Typography>
              </Paper>
              <Paper elevation={0} sx={{ p: "10px 14px", borderRadius: 2, border: `1.5px solid ${reco.summary.differenceAmountTotal === 0 ? "#BBF7D0" : "#FECACA"}`, borderLeft: `4px solid ${reco.summary.differenceAmountTotal === 0 ? "#16A34A" : "#DC2626"}`, bgcolor: reco.summary.differenceAmountTotal === 0 ? "#F0FDF4" : "#FEF2F2", flex: 1, minWidth: 140 }}>
                <Typography variant="caption" sx={{ color: reco.summary.differenceAmountTotal === 0 ? "#16A34A" : "#DC2626", fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.6, fontSize: 9, display: "block" }}>Amount Diff</Typography>
                <Typography sx={{ fontWeight: 900, fontSize: 13, lineHeight: 1.3, color: reco.summary.differenceAmountTotal === 0 ? "#16A34A" : "#DC2626", mt: 0.2 }}>{fmtMoney(reco.summary.differenceAmountTotal)}</Typography>
              </Paper>
              <Paper elevation={0} sx={{ p: "10px 14px", borderRadius: 2, border: "1.5px solid #BFDBFE", borderLeft: "4px solid #1D4ED8", bgcolor: "#EFF6FF", flex: 1, minWidth: 120 }}>
                <Typography variant="caption" sx={{ color: "#1D4ED8", fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.6, fontSize: 9, display: "block" }}>Books TDS</Typography>
                <Typography sx={{ fontWeight: 900, fontSize: 13, lineHeight: 1.3, color: "#1D4ED8", mt: 0.2 }}>{fmtMoney(reco.summary.leftTotalTds)}</Typography>
              </Paper>
              <Paper elevation={0} sx={{ p: "10px 14px", borderRadius: 2, border: "1.5px solid #99F6E4", borderLeft: "4px solid #0F766E", bgcolor: "#F0FDFA", flex: 1, minWidth: 120 }}>
                <Typography variant="caption" sx={{ color: "#0F766E", fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.6, fontSize: 9, display: "block" }}>Conso TDS</Typography>
                <Typography sx={{ fontWeight: 900, fontSize: 13, lineHeight: 1.3, color: "#0F766E", mt: 0.2 }}>{fmtMoney(reco.summary.rightTotalTds)}</Typography>
              </Paper>
              <Paper elevation={0} sx={{ p: "10px 14px", borderRadius: 2, border: `1.5px solid ${reco.summary.differenceTdsTotal === 0 ? "#BBF7D0" : "#FECACA"}`, borderLeft: `4px solid ${reco.summary.differenceTdsTotal === 0 ? "#16A34A" : "#DC2626"}`, bgcolor: reco.summary.differenceTdsTotal === 0 ? "#F0FDF4" : "#FEF2F2", flex: 1, minWidth: 120 }}>
                <Typography variant="caption" sx={{ color: reco.summary.differenceTdsTotal === 0 ? "#16A34A" : "#DC2626", fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.6, fontSize: 9, display: "block" }}>TDS Diff</Typography>
                <Typography sx={{ fontWeight: 900, fontSize: 13, lineHeight: 1.3, color: reco.summary.differenceTdsTotal === 0 ? "#16A34A" : "#DC2626", mt: 0.2 }}>{fmtMoney(reco.summary.differenceTdsTotal)}</Typography>
              </Paper>
            </Box>
          ) : null}

          <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 0, overflowX: "auto", overflowY: "visible" }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell rowSpan={2} sx={{ fontWeight: 900, bgcolor: "#E56E0A", color: "white", border: "2px solid #111", whiteSpace: "nowrap", width: 38, textAlign: "center" }}>
                    Sl.
                  </TableCell>
                  <TableCell rowSpan={2} sx={{ fontWeight: 900, bgcolor: "#E56E0A", color: "white", border: "2px solid #111", whiteSpace: "nowrap" }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                      PAN
                      <IconButton size="small" onClick={(e) => setFilterAnchor({ col: "pan", el: e.currentTarget })} sx={{ p: 0.2, color: ("pan" in colFilters) ? "#FFD700" : "rgba(255,255,255,0.65)", "&:hover": { color: "white", bgcolor: "rgba(255,255,255,0.15)" } }}>
                        <FilterListIcon sx={{ fontSize: 13 }} />
                      </IconButton>
                    </Box>
                  </TableCell>
                  <TableCell rowSpan={2} sx={{ fontWeight: 900, bgcolor: "#E56E0A", color: "white", border: "2px solid #111", whiteSpace: "nowrap" }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                      Deductee name
                      <IconButton size="small" onClick={(e) => setFilterAnchor({ col: "deducteeName", el: e.currentTarget })} sx={{ p: 0.2, color: ("deducteeName" in colFilters) ? "#FFD700" : "rgba(255,255,255,0.65)", "&:hover": { color: "white", bgcolor: "rgba(255,255,255,0.15)" } }}>
                        <FilterListIcon sx={{ fontSize: 13 }} />
                      </IconButton>
                    </Box>
                  </TableCell>
                  <TableCell colSpan={2} sx={{ fontWeight: 900, bgcolor: "#1E7A8F", color: "white", border: "2px solid #111", textAlign: "center", letterSpacing: 0.5 }}>
                    AS PER BOOKS
                  </TableCell>
                  <TableCell colSpan={2} sx={{ fontWeight: 900, bgcolor: "#5C4A7B", color: "white", border: "2px solid #111", textAlign: "center", letterSpacing: 0.5 }}>
                    AS PER TRACES
                  </TableCell>
                  <TableCell colSpan={2} sx={{ fontWeight: 900, bgcolor: "#E5E5E5", color: "#111", border: "2px solid #111", textAlign: "center", letterSpacing: 0.5 }}>
                    DIFFERENCE
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell sx={{ fontWeight: 900, bgcolor: "#1E7A8F", color: "white", border: "2px solid #111", whiteSpace: "nowrap" }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>Total Amount<IconButton size="small" onClick={(e) => setFilterAnchor({ col: "leftTotalAmount", el: e.currentTarget })} sx={{ p: 0.2, color: ("leftTotalAmount" in colFilters) ? "#FFD700" : "rgba(255,255,255,0.65)", "&:hover": { color: "white", bgcolor: "rgba(255,255,255,0.15)" } }}><FilterListIcon sx={{ fontSize: 13 }} /></IconButton></Box>
                  </TableCell>
                  <TableCell sx={{ fontWeight: 900, bgcolor: "#1E7A8F", color: "white", border: "2px solid #111", whiteSpace: "nowrap" }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>Total TDS<IconButton size="small" onClick={(e) => setFilterAnchor({ col: "leftTotalTds", el: e.currentTarget })} sx={{ p: 0.2, color: ("leftTotalTds" in colFilters) ? "#FFD700" : "rgba(255,255,255,0.65)", "&:hover": { color: "white", bgcolor: "rgba(255,255,255,0.15)" } }}><FilterListIcon sx={{ fontSize: 13 }} /></IconButton></Box>
                  </TableCell>
                  <TableCell sx={{ fontWeight: 900, bgcolor: "#5C4A7B", color: "white", border: "2px solid #111", whiteSpace: "nowrap" }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>Total Amount<IconButton size="small" onClick={(e) => setFilterAnchor({ col: "rightTotalAmount", el: e.currentTarget })} sx={{ p: 0.2, color: ("rightTotalAmount" in colFilters) ? "#FFD700" : "rgba(255,255,255,0.65)", "&:hover": { color: "white", bgcolor: "rgba(255,255,255,0.15)" } }}><FilterListIcon sx={{ fontSize: 13 }} /></IconButton></Box>
                  </TableCell>
                  <TableCell sx={{ fontWeight: 900, bgcolor: "#5C4A7B", color: "white", border: "2px solid #111", whiteSpace: "nowrap" }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>Total TDS<IconButton size="small" onClick={(e) => setFilterAnchor({ col: "rightTotalTds", el: e.currentTarget })} sx={{ p: 0.2, color: ("rightTotalTds" in colFilters) ? "#FFD700" : "rgba(255,255,255,0.65)", "&:hover": { color: "white", bgcolor: "rgba(255,255,255,0.15)" } }}><FilterListIcon sx={{ fontSize: 13 }} /></IconButton></Box>
                  </TableCell>
                  <TableCell sx={{ fontWeight: 900, bgcolor: "#E5E5E5", color: "#111", border: "2px solid #111", whiteSpace: "nowrap" }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>Total Amount<IconButton size="small" onClick={(e) => setFilterAnchor({ col: "differenceAmount", el: e.currentTarget })} sx={{ p: 0.2, color: ("differenceAmount" in colFilters) ? "#1D4ED8" : "#94A3B8", "&:hover": { color: "#111", bgcolor: "rgba(0,0,0,0.06)" } }}><FilterListIcon sx={{ fontSize: 13 }} /></IconButton></Box>
                  </TableCell>
                  <TableCell sx={{ fontWeight: 900, bgcolor: "#E5E5E5", color: "#111", border: "2px solid #111", whiteSpace: "nowrap" }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>Total TDS<IconButton size="small" onClick={(e) => setFilterAnchor({ col: "differenceTds", el: e.currentTarget })} sx={{ p: 0.2, color: ("differenceTds" in colFilters) ? "#1D4ED8" : "#94A3B8", "&:hover": { color: "#111", bgcolor: "rgba(0,0,0,0.06)" } }}><FilterListIcon sx={{ fontSize: 13 }} /></IconButton></Box>
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filteredRows.map((row, idx) => (
                  <TableRow key={row.pan}>
                    <TableCell sx={{ bgcolor: "#F5F0EB", border: "2px solid #111", whiteSpace: "nowrap", textAlign: "center", color: "#64748B", fontSize: 11, fontWeight: 600 }}>{idx + 1}</TableCell>
                    <TableCell sx={{ bgcolor: "#EADBCD", border: "2px solid #111", whiteSpace: "nowrap" }}>{row.pan}</TableCell>
                    <TableCell sx={{ bgcolor: "#EADBCD", border: "2px solid #111", whiteSpace: "nowrap" }}>{row.deducteeName || "-"}</TableCell>
                    <TableCell sx={{ bgcolor: "#BFD0D7", border: "2px solid #111", whiteSpace: "nowrap" }}>{fmtMoney(row.leftTotalAmount)}</TableCell>
                    <TableCell sx={{ bgcolor: "#BFD0D7", border: "2px solid #111", whiteSpace: "nowrap" }}>{fmtMoney(row.leftTotalTds)}</TableCell>
                    <TableCell sx={{ bgcolor: "#CEC9D8", border: "2px solid #111", whiteSpace: "nowrap" }}>{fmtMoney(row.rightTotalAmount)}</TableCell>
                    <TableCell sx={{ bgcolor: "#CEC9D8", border: "2px solid #111", whiteSpace: "nowrap" }}>{fmtMoney(row.rightTotalTds)}</TableCell>
                    <TableCell sx={{ bgcolor: "#ECECEC", border: "2px solid #111", whiteSpace: "nowrap", fontWeight: 800, color: row.differenceAmount >= 0 ? "#0F766E" : "#DC2626" }}>
                      {fmtMoney(row.differenceAmount)}
                    </TableCell>
                    <TableCell sx={{ bgcolor: "#ECECEC", border: "2px solid #111", whiteSpace: "nowrap", fontWeight: 800, color: row.differenceTds >= 0 ? "#0F766E" : "#DC2626" }}>
                      {fmtMoney(row.differenceTds)}
                    </TableCell>
                  </TableRow>
                ))}
                {!filteredRows.length ? (
                  <TableRow>
                    <TableCell colSpan={9}>
                      <Typography variant="body2" sx={{ py: 2, color: "text.secondary", textAlign: "center" }}>
                        {recoLoading ? "Loading reconciliation..." : (reco?.rows.length ?? 0) > 0 ? "No rows match the current column filters." : "No PAN-wise rows available for selected sources/period."}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </TableContainer>

          {filterAnchor && (
            <ColumnFilterPopover
              col={filterAnchor.col}
              anchorEl={filterAnchor.el}
              onClose={() => setFilterAnchor(null)}
              filter={colFilters[filterAnchor.col]}
              uniqueValues={uniqueValuesMap[filterAnchor.col] ?? []}
              onChange={(f) => setColFilters(prev => ({ ...prev, [filterAnchor!.col]: f }))}
              onClear={() => {
                setColFilters(prev => { const next = { ...prev }; delete next[filterAnchor!.col]; return next; });
                setFilterAnchor(null);
              }}
            />
          )}
        </CardContent>
      </GlassCard>

    </Box>
  );
}
