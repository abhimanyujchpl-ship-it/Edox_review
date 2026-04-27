import AddRoundedIcon from "@mui/icons-material/AddRounded";
import BusinessOutlinedIcon from "@mui/icons-material/BusinessOutlined";
import ApartmentOutlinedIcon from "@mui/icons-material/ApartmentOutlined";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  FormControl,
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
import { useAuth } from "../../app/auth/AuthContext";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";

type Mode = "workspace" | "client";

export function QuickCreateDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { token, workspaces, activeWorkspaceId, setActiveWorkspaceId, refreshTenancy } = useAuth();
  const [mode, setMode] = useState<Mode>("workspace");
  const [workspaceName, setWorkspaceName] = useState("");
  const [clientWorkspaceId, setClientWorkspaceId] = useState("");
  const [clientName, setClientName] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedWorkspaceId = useMemo(() => clientWorkspaceId || activeWorkspaceId || workspaces[0]?.id || "", [activeWorkspaceId, clientWorkspaceId, workspaces]);

  useEffect(() => {
    if (!open) return;
    // Check if token is available when dialog opens
    if (!token) {
      console.warn("Dialog opened but no authentication token found");
      setError("Session expired. Please refresh the page and log in again.");
    }
  }, [open, token]);

  useEffect(() => {
    if (!open) return;
    setMode("workspace");
    setWorkspaceName("");
    setClientWorkspaceId(activeWorkspaceId ?? workspaces[0]?.id ?? "");
    setClientName("");
    setMessage(null);
    setError(null);
  }, [open, activeWorkspaceId, workspaces]);

  const createWorkspace = async () => {
    if (!workspaceName.trim()) {
      setError("Workspace name is required");
      return;
    }
    if (!token) {
      setError("Session expired. Please refresh the page and log in again.");
      console.error("Token is null when creating workspace");
      return;
    }
    setMessage(null);
    setError(null);
    try {
      console.log("Creating workspace with token length:", token.length);
      const res = await fetch(`${API_URL}/admin/workspaces`, {
        method: "POST",
        headers: { 
          "Content-Type": "application/json", 
          Authorization: `Bearer ${token}` 
        },
        body: JSON.stringify({
          name: workspaceName.trim()
        })
      });
      const json = await res.json();
      console.log("Workspace creation response:", res.status, json);
      
      // Handle invalid token specifically
      if (res.status === 401) {
        const errorMsg = json?.message || "Your session has expired. Please log in again.";
        setError(errorMsg);
        // Force logout
        setTimeout(() => {
          window.location.href = "/login";
        }, 2000);
        return;
      }
      
      if (!res.ok) {
        const errorMsg = json?.message || json?.error || "Failed to create workspace";
        throw new Error(errorMsg);
      }
      await refreshTenancy();
      if (json.workspace?.id) setActiveWorkspaceId(json.workspace.id);
      setMessage(`Workspace "${json.workspace?.name || "Untitled"}" created successfully!`);
      setWorkspaceName("");
      setTimeout(() => {
        onClose();
      }, 1500);
    } catch (cause) {
      const errorMsg = cause instanceof Error ? cause.message : "Workspace creation failed";
      setError(errorMsg);
      console.error("Workspace creation error:", errorMsg, cause);
    }
  };

  const createClient = async () => {
    if (!clientName.trim()) {
      setError("Client name is required");
      return;
    }
    if (!selectedWorkspaceId) {
      setError("Please select a workspace");
      return;
    }
    if (!token) {
      setError("Session expired. Please refresh the page and log in again.");
      console.error("Token is null when creating client");
      return;
    }
    setMessage(null);
    setError(null);
    try {
      console.log("Creating client in workspace:", selectedWorkspaceId);
      const res = await fetch(`${API_URL}/admin/workspaces/${selectedWorkspaceId}/clients`, {
        method: "POST",
        headers: { 
          "Content-Type": "application/json", 
          Authorization: `Bearer ${token}` 
        },
        body: JSON.stringify({ name: clientName.trim() })
      });
      const json = await res.json();
      console.log("Client creation response:", res.status, json);
      
      // Handle invalid token specifically
      if (res.status === 401) {
        const errorMsg = json?.message || "Your session has expired. Please log in again.";
        setError(errorMsg);
        // Force logout
        setTimeout(() => {
          window.location.href = "/login";
        }, 2000);
        return;
      }
      
      if (!res.ok) {
        const errorMsg = json?.message || json?.error || "Failed to create client";
        throw new Error(errorMsg);
      }
      await refreshTenancy();
      setActiveWorkspaceId(selectedWorkspaceId);
      setMessage(`Client "${json.client?.name || "Untitled"}" created successfully!`);
      setClientName("");
      setTimeout(() => {
        onClose();
      }, 1500);
    } catch (cause) {
      const errorMsg = cause instanceof Error ? cause.message : "Client creation failed";
      setError(errorMsg);
      console.error("Client creation error:", errorMsg, cause);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: 4, overflow: "hidden" } }}>
      <DialogTitle sx={{ pb: 1.2 }}>
        <Stack direction="row" spacing={1.2} alignItems="center">
          <Box
            sx={{
              width: 40,
              height: 40,
              borderRadius: 2,
              display: "grid",
              placeItems: "center",
              bgcolor: "rgba(29,78,216,0.08)",
              color: "primary.main"
            }}
          >
            <AddRoundedIcon />
          </Box>
          <Box>
            <Typography sx={{ fontWeight: 950 }}>Quick Create</Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Create a workspace or a client from anywhere in the app.
            </Typography>
          </Box>
        </Stack>
      </DialogTitle>

      <DialogContent sx={{ pt: 0 }}>
        <Tabs value={mode} onChange={(_, value) => setMode(value)} sx={{ mb: 2.5 }}>
          <Tab value="workspace" label="Workspace" icon={<BusinessOutlinedIcon />} iconPosition="start" />
          <Tab value="client" label="Client" icon={<ApartmentOutlinedIcon />} iconPosition="start" />
        </Tabs>

        {message ? (
          <Alert 
            severity="success" 
            sx={{ 
              mb: 2.5, 
              borderRadius: 2.5,
              border: "1px solid rgba(22, 163, 74, 0.2)",
              bgcolor: "rgba(22, 163, 74, 0.06)",
              "& .MuiAlert-message": { fontWeight: 600 }
            }}
          >
            {message}
          </Alert>
        ) : null}
        {error ? (
          <Alert 
            severity="error" 
            sx={{ 
              mb: 2.5, 
              borderRadius: 2.5,
              border: "1px solid rgba(220, 38, 38, 0.2)",
              bgcolor: "rgba(220, 38, 38, 0.06)",
              "& .MuiAlert-message": { fontWeight: 600 }
            }}
          >
            {error}
          </Alert>
        ) : null}

        {mode === "workspace" ? (
          <Box sx={{ display: "grid", gap: 2.2 }}>
            <TextField 
              label="Workspace name" 
              fullWidth 
              value={workspaceName} 
              onChange={(e) => setWorkspaceName(e.target.value)}
              placeholder="e.g., Acme Corporation"
              sx={{ 
                "& .MuiOutlinedInput-root": { borderRadius: 2.5 }
              }}
              autoFocus
            />
            <Button 
              variant="contained" 
              fullWidth 
              onClick={createWorkspace} 
              disabled={!workspaceName.trim()}
              sx={{
                py: 1.2,
                background: "linear-gradient(135deg, #1D4ED8 0%, #1e40af 100%)",
                borderRadius: 2.5,
                transition: "all 220ms ease",
                "&:hover:not(:disabled)": {
                  boxShadow: "0 8px 20px rgba(29, 78, 216, 0.36)",
                  transform: "translateY(-2px)"
                }
              }}
            >
              Create Workspace
            </Button>
            <Typography variant="body2" sx={{ color: "text.secondary", mt: 1 }}>
              Create a workspace to organize your clients and data.
            </Typography>
          </Box>
        ) : (
          <Box sx={{ display: "grid", gap: 2.2 }}>
            <FormControl fullWidth>
              <InputLabel>Workspace</InputLabel>
              <Select 
                value={selectedWorkspaceId} 
                label="Workspace" 
                onChange={(e) => setClientWorkspaceId(String(e.target.value))}
                sx={{
                  borderRadius: 2.5,
                  "& .MuiOutlinedInput-root": { borderRadius: 2.5 }
                }}
              >
                {workspaces.map((workspace) => (
                  <MenuItem key={workspace.id} value={workspace.id}>
                    {workspace.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <TextField 
              label="Client name" 
              fullWidth 
              value={clientName} 
              onChange={(e) => setClientName(e.target.value)}
              placeholder="e.g., Main Office"
              sx={{ 
                "& .MuiOutlinedInput-root": { borderRadius: 2.5 }
              }}
              autoFocus
            />
            <Button 
              variant="contained" 
              fullWidth 
              onClick={createClient} 
              disabled={!selectedWorkspaceId || !clientName.trim()}
              sx={{
                py: 1.2,
                background: "linear-gradient(135deg, #1D4ED8 0%, #1e40af 100%)",
                borderRadius: 2.5,
                transition: "all 220ms ease",
                "&:hover:not(:disabled)": {
                  boxShadow: "0 8px 20px rgba(29, 78, 216, 0.36)",
                  transform: "translateY(-2px)"
                }
              }}
            >
              Create Client
            </Button>
            <Typography variant="body2" sx={{ color: "text.secondary", mt: 1 }}>
              💼 The client is stored under the selected workspace in PostgreSQL.
            </Typography>
          </Box>
        )}
      </DialogContent>
    </Dialog>
  );
}
