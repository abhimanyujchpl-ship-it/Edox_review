import { FormEvent, useState } from "react";
import { Database, Eye, EyeOff } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";

export function MasterAdminLogin() {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { setToken } = useAuth();
  const navigate = useNavigate();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const normalizedIdentifier = identifier.trim();
      if (!normalizedIdentifier) {
        setError("Email or username is required");
        setLoading(false);
        return;
      }
      const { data } = await api.post("/master-admin/auth/login", { identifier: normalizedIdentifier, password });
      setToken(data.access_token);
      navigate("/master-admin/dashboard");
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-screen">
    <div className="auth-card">
      <div className="auth-logo">
        <Database size={20} />
      </div>
      <h1 className="auth-title">Master Admin Login</h1>
      <p className="auth-subtitle">Use your admin credentials to manage licensing and workspace access.</p>

      <form onSubmit={submit}>
        <label className="field-label" htmlFor="identifier">Email or Username</label>
        <input id="identifier" placeholder="Enter email or username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} />

        <label className="field-label" htmlFor="password">Password</label>
        <div className="input-with-action">
          <input
            id="password"
            type={showPassword ? "text" : "password"}
            placeholder="Enter password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button type="button" className="ghost-icon" onClick={() => setShowPassword((value) => !value)} aria-label="Toggle password visibility">
            {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>

        <button disabled={loading}>{loading ? "Signing in..." : "Login"}</button>
      </form>

      {error && <p className="error">{error}</p>}

      <div className="auth-link-row">
        <Link className="auth-back-link" to="/master-admin/verify-otp">Already have OTP?</Link>
        <Link className="auth-link-btn" to="/master-admin/forgot-password">Forgot password</Link>
      </div>
    </div></div>
  );
}
