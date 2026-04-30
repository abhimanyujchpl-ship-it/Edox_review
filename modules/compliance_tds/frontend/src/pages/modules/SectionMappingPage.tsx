import { useEffect, useMemo, useState } from "react";
import { Alert, Box, Button, CardContent, Chip, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from "@mui/material";
import { GlassCard } from "../../components/GlassCard";
import { authHeaders, useAuth } from "../../app/auth/AuthContext";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";

type MappingRow = {
  txnId: string;
  pan: string;
  vendorName: string | null;
  expenseCategory: string;
  amountPaid: number;
  sectionDetected: string;
  suggestedSections: string[];
  finalSection: string;
  multiSectionCandidate: boolean;
};

export function SectionMappingPage() {
  const { token, activeWorkspaceId, activeClientId } = useAuth();
  const [rows, setRows] = useState<MappingRow[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ready = useMemo(() => Boolean(token && activeWorkspaceId && activeClientId), [token, activeWorkspaceId, activeClientId]);

  const load = async () => {
    if (!ready || !token || !activeWorkspaceId || !activeClientId) return;
    const res = await fetch(`${API_URL}/tds-insights/section-mapping`, { headers: authHeaders(token, activeWorkspaceId, activeClientId) });
    const json = await res.json();
    if (!res.ok) throw new Error(json?.message ?? "Failed to load mapping rows");
    setRows(json.rows ?? []);
    setDraft({});
  };

  useEffect(() => {
    load().catch((e: unknown) => setErr(e instanceof Error ? e.message : "Failed to load section mapping"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const saveRow = async (row: MappingRow) => {
    if (!ready || !token || !activeWorkspaceId || !activeClientId) return;
    const section = draft[row.txnId] ?? row.finalSection;
    const res = await fetch(`${API_URL}/tds-insights/section-mapping/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(token, activeWorkspaceId, activeClientId) },
      body: JSON.stringify({ txnId: row.txnId, section })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json?.message ?? "Failed to save section mapping override");
  };

  const saveAll = async () => {
    setMsg(null);
    setErr(null);
    try {
      for (const row of rows) {
        if (!draft[row.txnId] || draft[row.txnId] === row.finalSection) continue;
        await saveRow(row);
      }
      setMsg("Section mapping overrides saved.");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save mapping overrides");
    }
  };

  const tagged = rows.filter((row) => (draft[row.txnId] ?? row.finalSection)).length;

  return (
    <Box sx={{ display: "grid", gap: 2.2 }} className="vfx-pop">
      {msg ? <Alert severity="success">{msg}</Alert> : null}
      {err ? <Alert severity="error">{err}</Alert> : null}

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Stack direction={{ xs: "column", md: "row" }} spacing={1.2} justifyContent="space-between" alignItems={{ md: "center" }}>
            <Box>
              <Typography variant="h5" sx={{ fontWeight: 950 }}>Section Mapping</Typography>
              <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
                Map expense categories to TDS sections and ensure every transaction is tagged.
              </Typography>
            </Box>
            <Stack direction="row" spacing={1}>
              <Chip label={`Tagged ${tagged}/${rows.length}`} color={tagged === rows.length ? "success" : "warning"} />
              <Button variant="contained" onClick={saveAll}>Save Mapping</Button>
            </Stack>
          </Stack>
        </CardContent>
      </GlassCard>

      <GlassCard>
        <CardContent sx={{ p: 2 }}>
          <Paper variant="outlined" sx={{ overflow: "auto" }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 900 }}>Vendor</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>PAN</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Expense Category</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Amount</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Detected</TableCell>
                  <TableCell sx={{ fontWeight: 900 }}>Final Section</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.txnId} hover>
                    <TableCell>{row.vendorName || "-"}</TableCell>
                    <TableCell>{row.pan || "-"}</TableCell>
                    <TableCell>
                      {row.expenseCategory || "-"}
                      {row.multiSectionCandidate ? <Chip size="small" sx={{ ml: 1 }} color="warning" label="Multi-section" /> : null}
                    </TableCell>
                    <TableCell>{row.amountPaid.toFixed(2)}</TableCell>
                    <TableCell>{row.sectionDetected || "-"}</TableCell>
                    <TableCell sx={{ minWidth: 190 }}>
                      <TextField
                        size="small"
                        select
                        value={draft[row.txnId] ?? row.finalSection}
                        onChange={(e) => setDraft((prev) => ({ ...prev, [row.txnId]: e.target.value }))}
                        fullWidth
                      >
                        {[...new Set([...(row.suggestedSections ?? []), row.sectionDetected, row.finalSection].filter(Boolean))].map((section) => (
                          <MenuItem key={section} value={section}>
                            {section}
                          </MenuItem>
                        ))}
                      </TextField>
                    </TableCell>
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
