import { Alert, Box, Button, Container, TextField, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import AssessmentOutlinedIcon from "@mui/icons-material/AssessmentOutlined";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../app/auth/AuthContext";
import { GlassCard } from "../components/GlassCard";

export function LoginPage() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState("admin@demo.local");
  const [password, setPassword] = useState("Admin@12345");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login({ email, password });
      nav("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Container maxWidth="sm" sx={{ py: 10 }} className="vfx-pop">
      <Box sx={{ mb: 3, display: "flex", alignItems: "center", gap: 2 }}>
        <Box
          sx={{
            width: 54,
            height: 54,
            borderRadius: 3,
            display: "grid",
            placeItems: "center",
            bgcolor: alpha("#1D4ED8", 0.12),
            color: "primary.main"
          }}
        >
          <AssessmentOutlinedIcon />
        </Box>
        <Box>
          <Typography variant="h4" sx={{ fontWeight: 950, letterSpacing: -0.6, lineHeight: 1.05 }}>
            TDS Reconciliation
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.6, color: "text.secondary" }}>
            Sign in to continue
          </Typography>
        </Box>
      </Box>

      <GlassCard>
        <Box sx={{ p: 3 }}>
          <Box component="form" onSubmit={onSubmit} sx={{ display: "grid", gap: 2 }}>
            {error ? <Alert severity="error">{error}</Alert> : null}
            <TextField label="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <Button
              type="submit"
              variant="contained"
              disabled={loading}
              fullWidth
              sx={{ py: 1.3 }}
            >
              {loading ? "Signing in..." : "Sign in"}
            </Button>
          </Box>
        </Box>
      </GlassCard>
    </Container>
  );
}
