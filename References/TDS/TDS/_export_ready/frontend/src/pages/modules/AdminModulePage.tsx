import {
  Alert,
  Box,
  Button,
  CardContent,
  Checkbox,
  Chip,
  Divider,
  FormControl,
  FormControlLabel,
  Grid,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography
} from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { useAuth, authHeaders } from "../../app/auth/AuthContext";
import { GlassCard } from "../../components/GlassCard";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";

type UserRow = {
  id: string;
  email: string;
  name: string | null;
  isActive: boolean;
  workspaceId: string;
  workspaceName: string;
  clientId: string;
  clientName: string;
  role: "ADMIN" | "ACCOUNTANT" | "VIEWER";
};

export function AdminModulePage() {
  const { token, workspaces, activeWorkspaceId, activeClientId, setActiveWorkspaceId, refreshTenancy } = useAuth();
  const [tab, setTab] = useState("workspaces");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [profile, setProfile] = useState<any>(null);
  const [preferences, setPreferences] = useState<any>(null);

  const activeWorkspace = useMemo(() => workspaces.find((w) => w.id === activeWorkspaceId) ?? null, [workspaces, activeWorkspaceId]);
  const clients = activeWorkspace?.clients ?? [];

  const [workspaceName, setWorkspaceName] = useState("");
  const [clientName, setClientName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [inviteRole, setInviteRole] = useState<"ADMIN" | "ACCOUNTANT" | "VIEWER">("VIEWER");
  const [inviteOnly, setInviteOnly] = useState(true);
  const [search, setSearch] = useState("");

  const [profileName, setProfileName] = useState("");
  const [profileEmail, setProfileEmail] = useState("");
  const [timezone, setTimezone] = useState("Asia/Calcutta");
  const [emailNotifications, setEmailNotifications] = useState(true);
  const [firstClientName, setFirstClientName] = useState("");
  const [targetWorkspaceId, setTargetWorkspaceId] = useState("");

  const headers = token && activeWorkspaceId && activeClientId ? authHeaders(token, activeWorkspaceId, activeClientId) : null;
  const authOnlyHeaders = token ? { Authorization: `Bearer ${token}` } : null;

  const loadUsers = async () => {
    if (!token || !authOnlyHeaders) return;
    const qs = new URLSearchParams();
    if (search) qs.set("search", search);
    const res = await fetch(`${API_URL}/admin/users?${qs.toString()}`, { headers: headers ?? authOnlyHeaders });
    const json = await res.json();
    setUsers(json.users ?? []);
  };

  const loadProfile = async () => {
    if (!token || !authOnlyHeaders) return;
    const res = await fetch(`${API_URL}/admin/profile`, { headers: headers ?? authOnlyHeaders });
    const json = await res.json();
    setProfile(json.profile ?? null);
    setPreferences(json.preferences ?? null);
    setProfileName(json.profile?.name ?? "");
    setProfileEmail(json.profile?.email ?? "");
    setTimezone(json.preferences?.timezone ?? "Asia/Calcutta");
    setEmailNotifications(json.preferences?.emailNotifications ?? true);
  };

  useEffect(() => {
    loadProfile().catch(() => {});
    loadUsers().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, activeWorkspaceId, activeClientId]);

  useEffect(() => {
    if (activeWorkspaceId) {
      setTargetWorkspaceId(activeWorkspaceId);
      return;
    }
    setTargetWorkspaceId(workspaces[0]?.id ?? "");
  }, [activeWorkspaceId, workspaces]);

  const createWorkspace = async () => {
    if (!token || !authOnlyHeaders) return;
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/admin/workspaces`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authOnlyHeaders },
        body: JSON.stringify({ name: workspaceName, clientName: firstClientName || undefined })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message ?? "Workspace creation failed");
      setWorkspaceName("");
      setFirstClientName("");
      setMessage(`Workspace created: ${json.workspace?.name ?? "ok"}`);
      await refreshTenancy();
      if (json.workspace?.id) {
        setActiveWorkspaceId(json.workspace.id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Workspace creation failed");
    }
  };

  const createClient = async () => {
    if (!token || !authOnlyHeaders || !targetWorkspaceId) return;
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/admin/workspaces/${targetWorkspaceId}/clients`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authOnlyHeaders },
        body: JSON.stringify({ name: clientName })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message ?? "Client creation failed");
      setClientName("");
      setMessage(`Client created: ${json.client?.name ?? "ok"}`);
      await refreshTenancy();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Client creation failed");
    }
  };

  const inviteUser = async () => {
    if (!headers) return;
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/admin/users`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          email: inviteEmail,
          name: inviteName || undefined,
          role: inviteRole,
          inviteOnly
        })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message ?? "Invite failed");
      setInviteEmail("");
      setInviteName("");
      setMessage(`Invite created. Link: ${json.inviteLink}`);
      await loadUsers();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Invite failed");
    }
  };

  const saveProfile = async () => {
    if (!token) return;
    const res = await fetch(`${API_URL}/admin/profile`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(headers ?? { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify({ name: profileName, email: profileEmail })
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.message ?? "Profile update failed");
      return;
    }
    setMessage("Profile updated");
  };

  const saveSettings = async () => {
    if (!token) return;
    const res = await fetch(`${API_URL}/admin/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(headers ?? { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify({ timezone, emailNotifications })
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.message ?? "Settings update failed");
      return;
    }
    setPreferences(json.preferences);
    setMessage("Settings updated");
  };

  return (
    <Box className="vfx-pop" sx={{ display: "grid", gap: 2.2 }}>
      <Box>
        <Typography variant="h4" sx={{ fontWeight: 950, letterSpacing: -0.7 }}>
          Administration
        </Typography>
        <Typography variant="body2" sx={{ mt: 0.6, color: "text.secondary" }}>
          Manage workspaces, clients, users, profile, and application settings.
        </Typography>
      </Box>

      {message ? <Alert severity="success">{message}</Alert> : null}
      {error ? <Alert severity="error">{error}</Alert> : null}

      <GlassCard>
        <CardContent sx={{ p: 0 }}>
          <Tabs value={tab} onChange={(_, v) => setTab(String(v))} sx={{ px: 2, pt: 1 }}>
            <Tab value="workspaces" label="Workspaces" />
            <Tab value="clients" label="Clients" />
            <Tab value="users" label="Users" />
            <Tab value="profile" label="Profile" />
            <Tab value="settings" label="Settings" />
          </Tabs>
          <Divider />

          {tab === "workspaces" ? (
            <Box sx={{ p: 3, display: "grid", gap: 2 }}>
              <Typography sx={{ fontWeight: 900 }}>Create Workspace</Typography>
              <Grid container spacing={2}>
                <Grid item xs={12} md={6}>
                  <TextField label="Workspace name" fullWidth value={workspaceName} onChange={(e) => setWorkspaceName(e.target.value)} />
                </Grid>
                <Grid item xs={12} md={4}>
                  <TextField
                    label="First client name (optional)"
                    fullWidth
                    value={firstClientName}
                    onChange={(e) => setFirstClientName(e.target.value)}
                    placeholder="Default: Workspace Name Client"
                  />
                </Grid>
                <Grid item xs={12} md={2}>
                  <Button variant="contained" fullWidth onClick={createWorkspace} disabled={!workspaceName.trim()} sx={{ height: "100%" }}>
                    Create Workspace
                  </Button>
                </Grid>
              </Grid>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                A first client is always created with each workspace so access is available immediately.
              </Typography>
            </Box>
          ) : null}

          {tab === "clients" ? (
            <Box sx={{ p: 3, display: "grid", gap: 2 }}>
              <Typography sx={{ fontWeight: 900 }}>Create Client in Selected Workspace</Typography>
              <Grid container spacing={2}>
                <Grid item xs={12} md={4}>
                  <FormControl fullWidth>
                    <InputLabel>Workspace</InputLabel>
                    <Select
                      value={targetWorkspaceId}
                      label="Workspace"
                      onChange={(e) => setTargetWorkspaceId(String(e.target.value))}
                    >
                      {workspaces.map((workspace) => (
                        <MenuItem key={workspace.id} value={workspace.id}>
                          {workspace.name}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Grid>
                <Grid item xs={12} md={5}>
                  <TextField label="Client name" fullWidth value={clientName} onChange={(e) => setClientName(e.target.value)} />
                </Grid>
                <Grid item xs={12} md={3}>
                  <Button variant="contained" fullWidth onClick={createClient} disabled={!targetWorkspaceId || !clientName.trim()} sx={{ height: "100%" }}>
                    Create Client
                  </Button>
                </Grid>
              </Grid>
              <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
                {clients.map((c) => (
                  <Chip key={c.id} label={c.name} variant="outlined" />
                ))}
              </Box>
            </Box>
          ) : null}

          {tab === "users" ? (
            <Box sx={{ p: 3, display: "grid", gap: 2 }}>
              <Stack direction={{ xs: "column", md: "row" }} spacing={2}>
                <TextField label="Search users" fullWidth value={search} onChange={(e) => setSearch(e.target.value)} />
                <Button variant="outlined" onClick={loadUsers}>
                  Search
                </Button>
              </Stack>

              <Grid container spacing={2}>
                <Grid item xs={12} md={6}>
                  <TextField label="Email" fullWidth value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
                </Grid>
                <Grid item xs={12} md={6}>
                  <TextField label="Name" fullWidth value={inviteName} onChange={(e) => setInviteName(e.target.value)} />
                </Grid>
                <Grid item xs={12} md={4}>
                  <FormControl fullWidth>
                    <InputLabel>Role</InputLabel>
                    <Select value={inviteRole} label="Role" onChange={(e) => setInviteRole(e.target.value as any)}>
                      <MenuItem value="ADMIN">Admin</MenuItem>
                      <MenuItem value="ACCOUNTANT">Manager</MenuItem>
                      <MenuItem value="VIEWER">User</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>
                <Grid item xs={12} md={4}>
                  <FormControlLabel
                    control={<Checkbox checked={inviteOnly} onChange={(e) => setInviteOnly(e.target.checked)} />}
                    label="Invite only"
                  />
                </Grid>
                <Grid item xs={12} md={4}>
                  <Button variant="contained" fullWidth onClick={inviteUser} disabled={!inviteEmail.trim() || !activeWorkspaceId || !activeClientId}>
                    Invite User
                  </Button>
                </Grid>
              </Grid>

              <Divider />

              <Box sx={{ display: "grid", gap: 1.2 }}>
                {users.map((u) => (
                  <Box
                    key={u.id}
                    sx={{
                      p: 2,
                      borderRadius: 2,
                      border: "1px solid #E6EBF2",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 2,
                      flexWrap: "wrap"
                    }}
                  >
                    <Box>
                      <Typography sx={{ fontWeight: 900 }}>{u.name ?? u.email}</Typography>
                      <Typography variant="body2" sx={{ color: "text.secondary" }}>
                        {u.email} - {u.workspaceName} / {u.clientName}
                      </Typography>
                    </Box>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                      <Chip label={u.role} size="small" />
                      <Chip label={u.isActive ? "Active" : "Inactive"} size="small" color={u.isActive ? "success" : "default"} />
                    </Box>
                  </Box>
                ))}
              </Box>
            </Box>
          ) : null}

          {tab === "profile" ? (
            <Box sx={{ p: 3, display: "grid", gap: 2, maxWidth: 720 }}>
              <TextField label="Name" value={profileName} onChange={(e) => setProfileName(e.target.value)} fullWidth />
              <TextField label="Email" value={profileEmail} onChange={(e) => setProfileEmail(e.target.value)} fullWidth />
              <Button variant="contained" onClick={saveProfile}>
                Save Profile
              </Button>
            </Box>
          ) : null}

          {tab === "settings" ? (
            <Box sx={{ p: 3, display: "grid", gap: 2, maxWidth: 720 }}>
              <TextField label="Timezone" value={timezone} onChange={(e) => setTimezone(e.target.value)} fullWidth />
              <FormControlLabel
                control={<Checkbox checked={emailNotifications} onChange={(e) => setEmailNotifications(e.target.checked)} />}
                label="Email notifications"
              />
              <Button variant="contained" onClick={saveSettings}>
                Save Settings
              </Button>
            </Box>
          ) : null}
        </CardContent>
      </GlassCard>
    </Box>
  );
}
