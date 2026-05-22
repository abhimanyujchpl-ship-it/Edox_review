import { FormEvent, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { LockKeyhole, Sparkles } from "lucide-react";

import { api } from "../lib/api";

type ResetPasswordLocationState = {
  email?: string;
  otp?: string;
};

export function ResetPassword() {
  const location = useLocation();
  const state = (location.state || {}) as ResetPasswordLocationState;
  const [email, setEmail] = useState(state.email || "");
  const [otp, setOtp] = useState(state.otp || "");
  const [newPassword, setNewPassword] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setMsg("");
    setError("");
    try {
      await api.post("/master-admin/auth/reset-password", { email, otp, new_password: newPassword });
      setMsg("Password reset successful. Redirecting to login...");
      window.setTimeout(() => navigate("/master-admin/login"), 800);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Password reset failed");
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
              Reset Password
            </div>
            <h2>Set a fresh Master Admin password and get back into the control panel.</h2>
            <p>This final step updates the admin password and invalidates prior sessions that should no longer be trusted.</p>
          </div>
          <div className="auth-capability-list">
            <div><LockKeyhole size={16} /><span>Secure password rotation</span></div>
          </div>
        </aside>

        <section className="auth-form-panel">
          <div className="auth-form-inner">
            <p className="auth-badge">Reset Password</p>
            <h1 className="auth-title">Choose a new password</h1>
            <p className="auth-subtitle">Provide the verified OTP and a strong new password to finish recovering the account.</p>

            <form onSubmit={submit}>
              <label className="field-label" htmlFor="reset-email">Email</label>
              <input id="reset-email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Enter admin email" required />

              <label className="field-label" htmlFor="reset-otp">OTP</label>
              <input id="reset-otp" value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="Enter OTP" required />

              <label className="field-label" htmlFor="reset-password">New Password</label>
              <input id="reset-password" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Enter new password" required />

              <button disabled={loading}>{loading ? "Resetting..." : "Reset Password"}</button>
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
