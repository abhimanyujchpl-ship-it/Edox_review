import { Box, Button, CardContent, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography, MenuItem, CircularProgress } from "@mui/material";
import { GlassCard } from "../../components/GlassCard";
import { useState } from "react";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";

type Deductee = {
  id: string;
  uniqueId: string;
  name: string;
  pan: string;
  type: string;
  panStatus: "Unknown" | "Valid" | "Invalid";
};

const PERSON_TYPES = ["Individual", "Company", "HUF", "Firm", "AOP", "Trust"];

function fakeValidatePan(pan: string) {
  // Simulate IT portal validation with basic regex and random outcome
  return new Promise<{ ok: boolean; message: string }>((resolve) => {
    setTimeout(() => {
      const panRegex = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/i;
      if (!panRegex.test(pan)) return resolve({ ok: false, message: "PAN format invalid" });
      // Randomly accept or reject to simulate portal
      const ok = Math.random() > 0.25;
      resolve({ ok, message: ok ? "PAN validated on IT portal" : "PAN not found / mismatch" });
    }, 900);
  });
}

export function MasterDeducteesPage() {
  const [deductees, setDeductees] = useState<Deductee[]>([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Deductee | null>(null);
  const [form, setForm] = useState({ name: "", pan: "", type: PERSON_TYPES[0] });
  const [loadingValidate, setLoadingValidate] = useState<Record<string, boolean>>({});

  const resetForm = () => setForm({ name: "", pan: "", type: PERSON_TYPES[0] });

  const handleOpenAdd = () => {
    setEditing(null);
    resetForm();
    setOpen(true);
  };

  const handleEdit = (d: Deductee) => {
    setEditing(d);
    setForm({ name: d.name, pan: d.pan, type: d.type });
    setOpen(true);
  };

  const handleDelete = (id: string) => {
    setDeductees((s) => s.filter((d) => d.id !== id));
  };

  const handleSave = () => {
    if (!form.name.trim()) return;
    if (editing) {
      setDeductees((s) => s.map((d) => (d.id === editing.id ? { ...d, name: form.name.trim(), pan: form.pan.trim().toUpperCase(), type: form.type } : d)));
    } else {
      const id = String(Date.now());
      setDeductees((s) => [
        ...s,
        { id, uniqueId: `D-${id.slice(-6)}`, name: form.name.trim(), pan: form.pan.trim().toUpperCase(), type: form.type, panStatus: "Unknown" }
      ]);
    }
    setOpen(false);
  };

  const handleValidate = async (d: Deductee) => {
    setLoadingValidate((s) => ({ ...s, [d.id]: true }));
    const res = await fakeValidatePan(d.pan);
    setDeductees((s) => s.map((x) => (x.id === d.id ? { ...x, panStatus: res.ok ? "Valid" : "Invalid" } : x)));
    setLoadingValidate((s) => ({ ...s, [d.id]: false }));
  };

  return (
    <Box className="vfx-pop" sx={{ display: "grid", gap: 2.2 }}>
      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Box>
              <Typography variant="h5" sx={{ fontWeight: 950 }}>
                Deductee Details
              </Typography>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                Add, edit, delete deductees and validate PANs against the IT portal.
              </Typography>
            </Box>
            <Button variant="contained" onClick={handleOpenAdd}>
              Add Deductee
            </Button>
          </Stack>
        </CardContent>
      </GlassCard>

      <TableContainer component={Paper}>
        <Table>
          <TableHead>
            <TableRow>
              <TableCell>Unique ID</TableCell>
              <TableCell>Name</TableCell>
              <TableCell>PAN</TableCell>
              <TableCell>Type</TableCell>
              <TableCell>PAN Status</TableCell>
              <TableCell align="right">Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {deductees.map((d) => (
              <TableRow key={d.id}>
                <TableCell>{d.uniqueId}</TableCell>
                <TableCell>{d.name}</TableCell>
                <TableCell>{d.pan}</TableCell>
                <TableCell>{d.type}</TableCell>
                <TableCell>{d.panStatus}</TableCell>
                <TableCell align="right">
                  <Stack direction="row" spacing={1} justifyContent="flex-end">
                    <Button size="small" onClick={() => handleValidate(d)} startIcon={loadingValidate[d.id] ? <CircularProgress size={14} /> : null}>
                      Validate PAN
                    </Button>
                    <IconButton size="small" onClick={() => handleEdit(d)}>
                      <EditOutlinedIcon fontSize="small" />
                    </IconButton>
                    <IconButton size="small" onClick={() => handleDelete(d.id)}>
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                </TableCell>
              </TableRow>
            ))}
            {deductees.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} align="center">
                  <Typography variant="body2" sx={{ color: "text.secondary" }}>
                    No deductees yet. Click "Add Deductee" to create one.
                  </Typography>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>{editing ? "Edit Deductee" : "Add Deductee"}</DialogTitle>
        <DialogContent>
          <Grid container spacing={2} sx={{ mt: 0.2 }}>
            <Grid item xs={12} sm={6}>
              <TextField label="Name" fullWidth size="small" value={form.name} onChange={(e) => setForm((s) => ({ ...s, name: e.target.value }))} />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField label="PAN" fullWidth size="small" value={form.pan} onChange={(e) => setForm((s) => ({ ...s, pan: e.target.value.toUpperCase() }))} />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField select label="Type" fullWidth size="small" value={form.type} onChange={(e) => setForm((s) => ({ ...s, type: e.target.value }))}>
                {PERSON_TYPES.map((t) => (
                  <MenuItem key={t} value={t}>
                    {t}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleSave}>
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
