import { FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Mail, ShieldCheck, Sparkles } from "lucide-react";

import { api } from "../lib/api";

export function ForgotPassword() {
  const [identifier, setIdentifier] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    setMsg("");
    try {
      await api.post("/master-admin/auth/forgot-password", { identifier });
      setMsg("OTP sent if account exists.");
      window.setTimeout(() => navigate("/master-admin/verify-otp", { state: { email: identifier } }), 500);
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || "Unable to send OTP");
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
              Password Recovery
            </div>
            <h2>Reset Master Admin access without breaking your session flow.</h2>
            <p>We send a one-time code to the configured admin account so password recovery stays deliberate and auditable.</p>
          </div>
          <div className="auth-capability-list">
            <div><ShieldCheck size={16} /><span>Master Admin identity stays protected</span></div>
            <div><Mail size={16} /><span>OTP-based recovery flow</span></div>
          </div>
        </aside>

        <section className="auth-form-panel">
          <div className="auth-form-inner">
            <p className="auth-badge">Forgot Password</p>
            <h1 className="auth-title">Send OTP</h1>
            <p className="auth-subtitle">Enter the Master Admin email or username and we’ll send a one-time password reset code if the account exists.</p>

            <form onSubmit={submit}>
              <label className="field-label" htmlFor="forgot-identifier">Admin Email or Username</label>
              <input id="forgot-identifier" value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="Enter email or username" required />
              <button disabled={loading}>{loading ? "Sending..." : "Send OTP"}</button>
            </form>

            {msg ? <div className="ma-chip success">{msg}</div> : null}
            {error ? <p className="error">{error}</p> : null}

            <div className="auth-link-row">
              <Link className="auth-back-link" to="/master-admin/login">Back to login</Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
