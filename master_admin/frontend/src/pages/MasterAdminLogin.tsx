import { FormEvent, useState } from "react";
import { BarChart3, Building2, Eye, EyeOff, ShieldCheck, Sparkles } from "lucide-react";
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
      try {
        localStorage.setItem("master_admin_identifier", normalizedIdentifier);
      } catch {
        // Ignore storage access failures.
      }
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
      <div className="auth-shell-card">
        <aside className="auth-brand-panel">
          <div>
            <div className="auth-brand-pill">
              <Sparkles size={14} />
              Edox Platform
            </div>
            <h2>One workspace for every finance module.</h2>
            <p>Manage Connectors, Compliance, Finance Reporting, and operational workflows in one secure SaaS experience.</p>
          </div>
          <div className="auth-capability-list">
            <div><Building2 size={16} /><span>Multi-entity workspace support</span></div>
            <div><ShieldCheck size={16} /><span>Role-based license access</span></div>
            <div><BarChart3 size={16} /><span>Unified modules for operations</span></div>
          </div>
        </aside>

        <section className="auth-form-panel">
          <div className="auth-form-inner">
            <p className="auth-badge">Master Admin</p>
            <h1 className="auth-title">Welcome to Edox</h1>
            <p className="auth-subtitle">Sign in with your Master Admin account to manage licenses, users, and platform access.</p>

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

        <button disabled={loading}>{loading ? "Signing in..." : "Sign In"}</button>
      </form>

      {error && <p className="error">{error}</p>}

      <div className="auth-link-row">
        <Link className="auth-back-link" to="/master-admin/verify-otp">Already have OTP?</Link>
        <Link className="auth-link-btn" to="/master-admin/forgot-password">Forgot password</Link>
      </div>
          </div>
        </section>
      </div>
    </div>
  );
}
