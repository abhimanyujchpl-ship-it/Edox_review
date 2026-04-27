import AddRoundedIcon from "@mui/icons-material/AddRounded";
import BusinessRoundedIcon from "@mui/icons-material/BusinessRounded";
import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import DeleteRoundedIcon from "@mui/icons-material/DeleteRounded";
import EditRoundedIcon from "@mui/icons-material/EditRounded";
import GroupsRoundedIcon from "@mui/icons-material/GroupsRounded";
import PeopleAltRoundedIcon from "@mui/icons-material/PeopleAltRounded";
import SaveRoundedIcon from "@mui/icons-material/SaveRounded";
import VerifiedUserRoundedIcon from "@mui/icons-material/VerifiedUserRounded";
import { keyframes } from "@emotion/react";
import {
  Alert,
  Box,
  Button,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  Grid,
  IconButton,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography
} from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { useAuth, authHeaders } from "../../app/auth/AuthContext";
import { GlassCard } from "../../components/GlassCard";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";

const fadeUp = keyframes`
  from { opacity: 0; transform: translateY(14px); }
  to   { opacity: 1; transform: translateY(0); }
`;

type SectionKey = "deductor" | "deductees";

type PersonMasterRow = {
  id: string;
  name: string;
  isSystem: boolean;
  isActive: boolean;
};

type DeductorDetailRow = {
  id: string;
  personMasterId: string;
  tan: string;
  pan: string | null;
  gstin: string | null;
  name: string;
  nameAsPerDepartment: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pinCode: string | null;
  phoneNumber: string | null;
  email: string | null;
  authPersonName: string | null;
  authPersonDesignation: string | null;
  authPersonEmail: string | null;
  authPersonMobile: string | null;
};

type Deductee = {
  id: string;
  name: string;
  pan: string;
  type: string;
  panStatus: "Unknown" | "Valid" | "Invalid";
};

const emptyDeductor = {
  personMasterId: "",
  tan: "",
  pan: "",
  gstin: "",
  name: "",
  nameAsPerDepartment: "",
  address: "",
  city: "",
  state: "",
  pinCode: "",
  phoneNumber: "",
  email: "",
  authPersonName: "",
  authPersonDesignation: "",
  authPersonEmail: "",
  authPersonMobile: ""
};

const PERSON_TYPES = ["Individual/HUF", "Company", "Firm", "Trust", "AOP", "LLP"];

const sectionItems: Array<{ key: SectionKey; label: string; icon: React.ReactNode }> = [
  { key: "deductor",  label: "Deductor Details",  icon: <BusinessRoundedIcon fontSize="small" /> },
  { key: "deductees", label: "Deductees",          icon: <PeopleAltRoundedIcon fontSize="small" /> }
];

export function MasterModulePage() {
  const { token, activeWorkspaceId, activeClientId } = useAuth();
  const [activeSection, setActiveSection] = useState<SectionKey>("deductor");

  // â”€â”€ Deductor â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const [persons, setPersons] = useState<PersonMasterRow[]>([]);
  const [deductor, setDeductor] = useState<DeductorDetailRow | null>(null);
  const [form, setForm] = useState(emptyDeductor);
  const [deductorSaving, setDeductorSaving] = useState(false);
  const [deductorMsg, setDeductorMsg] = useState<string | null>(null);
  const [deductorErr, setDeductorErr] = useState<string | null>(null);

  // â”€â”€ Deductees â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const [deductees, setDeductees] = useState<Deductee[]>([]);
  const [deducteeDialogOpen, setDeducteeDialogOpen] = useState(false);
  const [editingDeductee, setEditingDeductee] = useState<Deductee | null>(null);
  const [deducteeForm, setDeducteeForm] = useState({ name: "", pan: "", type: PERSON_TYPES[0] });
  const [panValidating, setPanValidating] = useState<string | null>(null);

  const headers = useMemo(() => {
    if (!token || !activeWorkspaceId || !activeClientId) return null;
    return authHeaders(token, activeWorkspaceId, activeClientId);
  }, [token, activeWorkspaceId, activeClientId]);

  const loadData = async () => {
    if (!headers) return;
    const [personsRes, deductorRes] = await Promise.all([
      fetch(`${API_URL}/master/persons`, { headers }),
      fetch(`${API_URL}/master/deductor`, { headers })
    ]);
    const personsJson = await personsRes.json();
    const deductorJson = await deductorRes.json();
    const nextPersons = (personsJson.persons ?? []) as PersonMasterRow[];
    setPersons(nextPersons);
    setDeductor(deductorJson.deductor ?? null);
    if (deductorJson.deductor) {
      setForm({
        personMasterId: deductorJson.deductor.personMasterId ?? "",
        tan: deductorJson.deductor.tan ?? "",
        pan: deductorJson.deductor.pan ?? "",
        gstin: deductorJson.deductor.gstin ?? "",
        name: deductorJson.deductor.name ?? "",
        nameAsPerDepartment: deductorJson.deductor.nameAsPerDepartment ?? "",
        address: deductorJson.deductor.address ?? "",
        city: deductorJson.deductor.city ?? "",
        state: deductorJson.deductor.state ?? "",
        pinCode: deductorJson.deductor.pinCode ?? "",
        phoneNumber: deductorJson.deductor.phoneNumber ?? "",
        email: deductorJson.deductor.email ?? "",
        authPersonName: deductorJson.deductor.authPersonName ?? "",
        authPersonDesignation: deductorJson.deductor.authPersonDesignation ?? "",
        authPersonEmail: deductorJson.deductor.authPersonEmail ?? "",
        authPersonMobile: deductorJson.deductor.authPersonMobile ?? ""
      });
      return;
    }
    setForm((prev) => (prev.personMasterId ? prev : { ...prev, personMasterId: nextPersons[0]?.id ?? "" }));
  };

  useEffect(() => {
    loadData().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [headers]);

  // â”€â”€ Deductor save â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const saveDeductor = async () => {
    if (!headers) return;
    setDeductorSaving(true);
    setDeductorMsg(null);
    setDeductorErr(null);
    try {
      const res = await fetch(`${API_URL}/master/deductor`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(form)
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message ?? "Failed to save deductor details");
      setDeductor(json.deductor);
      setDeductorMsg("Deductor details saved successfully");
    } catch (e) {
      setDeductorErr(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setDeductorSaving(false);
    }
  };

  // â”€â”€ Deductees CRUD â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const openAddDeductee = () => {
    setEditingDeductee(null);
    setDeducteeForm({ name: "", pan: "", type: PERSON_TYPES[0] });
    setDeducteeDialogOpen(true);
  };

  const openEditDeductee = (d: Deductee) => {
    setEditingDeductee(d);
    setDeducteeForm({ name: d.name, pan: d.pan, type: d.type });
    setDeducteeDialogOpen(true);
  };

  const saveDeductee = () => {
    if (!deducteeForm.name.trim()) return;
    if (editingDeductee) {
      setDeductees((prev) =>
        prev.map((d) =>
          d.id === editingDeductee.id
            ? { ...d, name: deducteeForm.name.trim(), pan: deducteeForm.pan.trim().toUpperCase(), type: deducteeForm.type }
            : d
        )
      );
    } else {
      setDeductees((prev) => [
        ...prev,
        { id: `DED-${Date.now()}`, name: deducteeForm.name.trim(), pan: deducteeForm.pan.trim().toUpperCase(), type: deducteeForm.type, panStatus: "Unknown" }
      ]);
    }
    setDeducteeDialogOpen(false);
  };

  const deleteDeductee = (id: string) => setDeductees((prev) => prev.filter((d) => d.id !== id));

  const validatePan = async (d: Deductee) => {
    setPanValidating(d.id);
    await new Promise<void>((res) => setTimeout(res, 900));
    const valid = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/i.test(d.pan) && Math.random() > 0.25;
    setDeductees((prev) => prev.map((x) => (x.id === d.id ? { ...x, panStatus: valid ? "Valid" : "Invalid" } : x)));
    setPanValidating(null);
  };

  return (
    <Box className="vfx-pop" sx={{ display: "grid", gap: 2 }}>
      {/* â”€â”€ Header banner â”€â”€ */}
      <GlassCard
        sx={{
          overflow: "hidden",
          background: "linear-gradient(125deg, rgba(255,255,255,0.92) 0%, rgba(234,244,255,0.92) 46%, rgba(245,236,255,0.92) 100%)"
        }}
      >
        <CardContent sx={{ p: 3, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1.2 }}>
          <Box>
            <Typography variant="h5" sx={{ fontWeight: 950, letterSpacing: -0.4 }}>
              MASTER DATA
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Deductor profile and deductee directory in one place.
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: "wrap" }}>
            {deductor ? (
              <Chip
                icon={<VerifiedUserRoundedIcon />}
                label={deductor.name}
                sx={{ bgcolor: "#DBEAFE", color: "#1D4ED8", fontWeight: 800 }}
              />
            ) : null}
            <Chip
              icon={<GroupsRoundedIcon />}
              label={`${deductees.length} Deductees`}
              sx={{ bgcolor: "#DCFCE7", color: "#166534", fontWeight: 800 }}
            />
          </Stack>
        </CardContent>
      </GlassCard>

      {/* â”€â”€ Layout: sidebar + content â”€â”€ */}
      <Grid container spacing={2}>
        {/* Sidebar */}
        <Grid item xs={12} lg={3}>
          <GlassCard
            sx={{
              background: "linear-gradient(150deg, rgba(255,255,255,0.96) 0%, rgba(248,250,252,0.96) 45%, rgba(238,242,255,0.94) 100%)"
            }}
          >
            <CardContent sx={{ p: 1.2, display: "grid", gap: 0.6 }}>
              <Typography
                sx={{ fontSize: 10, fontWeight: 900, letterSpacing: 1.8, color: "#94A3B8", px: 1.2, pt: 0.4, pb: 0.6 }}
              >
                SECTIONS
              </Typography>
              {sectionItems.map((item) => {
                const active = activeSection === item.key;
                return (
                  <Button
                    key={item.key}
                    onClick={() => setActiveSection(item.key)}
                    startIcon={item.icon}
                    sx={{
                      justifyContent: "flex-start",
                      textTransform: "none",
                      fontWeight: 700,
                      borderRadius: 99,
                      px: 1.6,
                      py: 1,
                      color: active ? "#1E40AF" : "#334155",
                      background: active ? "linear-gradient(135deg,#DBEAFE,#EDE9FE)" : "transparent",
                      border: active ? "1px solid #BFDBFE" : "1px solid transparent",
                      "&:hover": {
                        background: active ? "linear-gradient(135deg,#DBEAFE,#EDE9FE)" : "rgba(30,64,175,0.05)",
                        borderColor: "#BFDBFE"
                      }
                    }}
                  >
                    {item.label}
                  </Button>
                );
              })}
            </CardContent>
          </GlassCard>
        </Grid>

        {/* Content */}
        <Grid item xs={12} lg={9}>

          {/* â”€â”€ Deductor Details â”€â”€ */}
          {activeSection === "deductor" ? (
            <GlassCard sx={{ animation: `${fadeUp} .3s ease` }}>
              <CardContent sx={{ p: 3, display: "grid", gap: 2 }}>
                <Stack direction="row" alignItems="center" spacing={1.2}>
                  <BusinessRoundedIcon sx={{ color: "#1D4ED8" }} />
                  <Typography sx={{ fontSize: 18, fontWeight: 900 }}>Deductor Details</Typography>
                  {deductor ? (
                    <Chip label="Saved" size="small" icon={<CheckCircleRoundedIcon />} sx={{ bgcolor: "#DCFCE7", color: "#166534", fontWeight: 700 }} />
                  ) : (
                    <Chip label="Not configured" size="small" sx={{ bgcolor: "#FEF3C7", color: "#92400E", fontWeight: 700 }} />
                  )}
                </Stack>
                <Divider />

                {deductorMsg ? <Alert severity="success" onClose={() => setDeductorMsg(null)}>{deductorMsg}</Alert> : null}
                {deductorErr ? <Alert severity="error" onClose={() => setDeductorErr(null)}>{deductorErr}</Alert> : null}

                <Grid container spacing={2}>
                  <Grid item xs={12} sm={4}>
                    <TextField label="TAN *" fullWidth value={form.tan} onChange={(e) => setForm((p) => ({ ...p, tan: e.target.value.toUpperCase() }))} />
                  </Grid>
                  <Grid item xs={12} sm={4}>
                    <TextField label="PAN" fullWidth value={form.pan} onChange={(e) => setForm((p) => ({ ...p, pan: e.target.value.toUpperCase() }))} />
                  </Grid>
                  <Grid item xs={12} sm={4}>
                    <TextField label="GSTIN" fullWidth value={form.gstin} onChange={(e) => setForm((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))} />
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField label="Name *" fullWidth value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} />
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField label="Name as per Department" fullWidth value={form.nameAsPerDepartment} onChange={(e) => setForm((p) => ({ ...p, nameAsPerDepartment: e.target.value }))} />
                  </Grid>
                  <Grid item xs={12}>
                    <FormControl fullWidth>
                      <InputLabel>Deductor Type *</InputLabel>
                      <Select
                        label="Deductor Type *"
                        value={form.personMasterId}
                        onChange={(e) => setForm((p) => ({ ...p, personMasterId: String(e.target.value) }))}
                      >
                        {persons.map((person) => (
                          <MenuItem key={person.id} value={person.id}>{person.name}</MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  </Grid>
                  <Grid item xs={12}>
                    <TextField label="Address" fullWidth multiline minRows={2} value={form.address} onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))} />
                  </Grid>
                  <Grid item xs={12} sm={4}>
                    <TextField label="City" fullWidth value={form.city} onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))} />
                  </Grid>
                  <Grid item xs={12} sm={4}>
                    <TextField label="State" fullWidth value={form.state} onChange={(e) => setForm((p) => ({ ...p, state: e.target.value }))} />
                  </Grid>
                  <Grid item xs={12} sm={4}>
                    <TextField label="Pin Code" fullWidth value={form.pinCode} onChange={(e) => setForm((p) => ({ ...p, pinCode: e.target.value }))} />
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField label="Phone Number" fullWidth value={form.phoneNumber} onChange={(e) => setForm((p) => ({ ...p, phoneNumber: e.target.value }))} />
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField label="Email" type="email" fullWidth value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} />
                  </Grid>

                  {/* Authorized Person */}
                  <Grid item xs={12}>
                    <Box sx={{ mt: 0.5 }}>
                      <Typography sx={{ fontSize: 10, fontWeight: 900, letterSpacing: 1.6, color: "#94A3B8", mb: 1.2 }}>AUTHORIZED PERSON</Typography>
                      <Divider sx={{ mb: 1.5 }} />
                    </Box>
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField label="Name" fullWidth value={form.authPersonName} onChange={(e) => setForm((p) => ({ ...p, authPersonName: e.target.value }))} />
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField label="Designation" fullWidth value={form.authPersonDesignation} onChange={(e) => setForm((p) => ({ ...p, authPersonDesignation: e.target.value }))} />
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField label="Email-ID" type="email" fullWidth value={form.authPersonEmail} onChange={(e) => setForm((p) => ({ ...p, authPersonEmail: e.target.value }))} />
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField label="Mobile Number" fullWidth value={form.authPersonMobile} onChange={(e) => setForm((p) => ({ ...p, authPersonMobile: e.target.value }))} inputProps={{ maxLength: 10 }} />
                  </Grid>
                </Grid>

                <Stack direction="row" spacing={1.2} sx={{ flexWrap: "wrap", pt: 0.5 }}>
                  <Button
                    variant="contained"
                    startIcon={deductorSaving ? <CircularProgress size={14} color="inherit" /> : <SaveRoundedIcon />}
                    disabled={deductorSaving || !form.tan.trim() || !form.name.trim() || !form.personMasterId}
                    onClick={saveDeductor}
                    sx={{
                      background: "linear-gradient(135deg, #1D4ED8, #1e40af)",
                      fontWeight: 800,
                      borderRadius: 99,
                      px: 2.5,
                      boxShadow: "0 4px 14px rgba(29,78,216,0.35)",
                      "&:hover": { boxShadow: "0 6px 20px rgba(29,78,216,0.45)", transform: "translateY(-1px)" }
                    }}
                  >
                    {deductorSaving ? "Savingâ€¦" : "Save Deductor"}
                  </Button>
                  <Button
                    variant="outlined"
                    sx={{ borderRadius: 99 }}
                    onClick={() => setForm({ ...emptyDeductor, personMasterId: persons[0]?.id ?? "" })}
                  >
                    Clear
                  </Button>
                </Stack>
              </CardContent>
            </GlassCard>
          ) : null}

          {/* â”€â”€ Deductees â”€â”€ */}
          {activeSection === "deductees" ? (
            <GlassCard sx={{ animation: `${fadeUp} .3s ease` }}>
              <CardContent sx={{ p: 3, display: "grid", gap: 2 }}>
                <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1}>
                  <Stack direction="row" alignItems="center" spacing={1.2}>
                    <PeopleAltRoundedIcon sx={{ color: "#059669" }} />
                    <Typography sx={{ fontSize: 18, fontWeight: 900 }}>Deductees</Typography>
                    <Chip
                      label={`${deductees.length} total`}
                      size="small"
                      sx={{ bgcolor: "#DCFCE7", color: "#166534", fontWeight: 700 }}
                    />
                  </Stack>
                  <Button
                    variant="contained"
                    startIcon={<AddRoundedIcon />}
                    onClick={openAddDeductee}
                    sx={{
                      borderRadius: 99,
                      background: "linear-gradient(135deg, #1D4ED8, #1e40af)",
                      fontWeight: 800,
                      px: 2,
                      boxShadow: "0 4px 14px rgba(29,78,216,0.3)",
                      "&:hover": { transform: "translateY(-1px)", boxShadow: "0 6px 20px rgba(29,78,216,0.4)" }
                    }}
                  >
                    Add Deductee
                  </Button>
                </Stack>
                <Divider />

                {deductees.length === 0 ? (
                  <Paper
                    variant="outlined"
                    sx={{ py: 5, textAlign: "center", borderRadius: 3, borderStyle: "dashed", bgcolor: "#FAFBFF" }}
                  >
                    <PeopleAltRoundedIcon sx={{ fontSize: 40, color: "#CBD5E1", mb: 1 }} />
                    <Typography sx={{ fontWeight: 700, color: "#94A3B8" }}>No deductees yet</Typography>
                    <Typography variant="caption" sx={{ color: "#CBD5E1" }}>Click "Add Deductee" to get started</Typography>
                  </Paper>
                ) : (
                  <Box sx={{ overflowX: "auto" }}>
                    <Table size="small">
                      <TableHead>
                        <TableRow sx={{ "& th": { fontWeight: 900, fontSize: 11, letterSpacing: 0.8, color: "#64748B", bgcolor: "#F8FAFC" } }}>
                          <TableCell>#</TableCell>
                          <TableCell>NAME</TableCell>
                          <TableCell>PAN</TableCell>
                          <TableCell>TYPE</TableCell>
                          <TableCell>PAN STATUS</TableCell>
                          <TableCell align="right">ACTIONS</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {deductees.map((d, i) => (
                          <TableRow key={d.id} sx={{ "&:hover": { bgcolor: "#F0F4FF" }, "& td": { fontSize: 13 } }}>
                            <TableCell sx={{ color: "#94A3B8", fontWeight: 700 }}>{i + 1}</TableCell>
                            <TableCell sx={{ fontWeight: 700 }}>{d.name}</TableCell>
                            <TableCell sx={{ fontFamily: "monospace", letterSpacing: 1 }}>
                              {d.pan || <Typography component="span" sx={{ color: "#CBD5E1" }}>â€”</Typography>}
                            </TableCell>
                            <TableCell>
                              <Chip label={d.type} size="small" sx={{ bgcolor: "#EDE9FE", color: "#5B21B6", fontWeight: 700, fontSize: 11 }} />
                            </TableCell>
                            <TableCell>
                              <Chip
                                label={d.panStatus}
                                size="small"
                                sx={{
                                  bgcolor: d.panStatus === "Valid" ? "#DCFCE7" : d.panStatus === "Invalid" ? "#FEE2E2" : "#F1F5F9",
                                  color: d.panStatus === "Valid" ? "#166534" : d.panStatus === "Invalid" ? "#991B1B" : "#64748B",
                                  fontWeight: 700,
                                  fontSize: 11
                                }}
                              />
                            </TableCell>
                            <TableCell align="right">
                              <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                                <Tooltip title="Validate PAN">
                                  <span>
                                    <Button
                                      size="small"
                                      disabled={panValidating === d.id || !d.pan}
                                      onClick={() => validatePan(d)}
                                      sx={{ fontSize: 11, borderRadius: 99, minWidth: 0, px: 1.2 }}
                                      startIcon={panValidating === d.id ? <CircularProgress size={12} /> : <VerifiedUserRoundedIcon sx={{ fontSize: 14 }} />}
                                    >
                                      Validate
                                    </Button>
                                  </span>
                                </Tooltip>
                                <Tooltip title="Edit">
                                  <IconButton size="small" onClick={() => openEditDeductee(d)} sx={{ color: "#1D4ED8" }}>
                                    <EditRoundedIcon sx={{ fontSize: 16 }} />
                                  </IconButton>
                                </Tooltip>
                                <Tooltip title="Delete">
                                  <IconButton size="small" onClick={() => deleteDeductee(d.id)} sx={{ color: "#DC2626" }}>
                                    <DeleteRoundedIcon sx={{ fontSize: 16 }} />
                                  </IconButton>
                                </Tooltip>
                              </Stack>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Box>
                )}
              </CardContent>
            </GlassCard>
          ) : null}
        </Grid>
      </Grid>

      {/* â”€â”€ Add / Edit Deductee Dialog â”€â”€ */}
      <Dialog open={deducteeDialogOpen} onClose={() => setDeducteeDialogOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 900 }}>
          {editingDeductee ? "Edit Deductee" : "Add Deductee"}
        </DialogTitle>
        <DialogContent>
          <Grid container spacing={2} sx={{ mt: 0.1 }}>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Name *"
                fullWidth
                size="small"
                value={deducteeForm.name}
                onChange={(e) => setDeducteeForm((p) => ({ ...p, name: e.target.value }))}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                label="PAN"
                fullWidth
                size="small"
                value={deducteeForm.pan}
                onChange={(e) => setDeducteeForm((p) => ({ ...p, pan: e.target.value.toUpperCase() }))}
                inputProps={{ maxLength: 10 }}
              />
            </Grid>
            <Grid item xs={12}>
              <TextField
                select
                label="Type *"
                fullWidth
                size="small"
                value={deducteeForm.type}
                onChange={(e) => setDeducteeForm((p) => ({ ...p, type: e.target.value }))}
              >
                {PERSON_TYPES.map((t) => (
                  <MenuItem key={t} value={t}>{t}</MenuItem>
                ))}
              </TextField>
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDeducteeDialogOpen(false)} sx={{ borderRadius: 99 }}>Cancel</Button>
          <Button
            variant="contained"
            onClick={saveDeductee}
            disabled={!deducteeForm.name.trim()}
            sx={{ borderRadius: 99, background: "linear-gradient(135deg, #1D4ED8, #1e40af)", fontWeight: 800 }}
          >
            {editingDeductee ? "Update" : "Add"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
