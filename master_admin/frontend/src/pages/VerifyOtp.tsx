import { FormEvent, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { KeyRound, Sparkles } from "lucide-react";

import { api } from "../lib/api";

type VerifyOtpLocationState = {
  email?: string;
};

export function VerifyOtp() {
  const location = useLocation();
  const state = (location.state || {}) as VerifyOtpLocationState;
  const [email, setEmail] = useState(state.email || "");
  const [otp, setOtp] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      await api.post("/master-admin/auth/verify-otp", { email, otp });
      navigate("/master-admin/reset-password", { state: { email, otp } });
    } catch (err: any) {
      setError(err?.response?.data?.detail || "OTP verification failed");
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
              OTP Verification
            </div>
            <h2>Confirm the reset request before changing the password.</h2>
            <p>Only verified OTP requests can move forward to the password update screen.</p>
          </div>
          <div className="auth-capability-list">
            <div><KeyRound size={16} /><span>One-time code validation</span></div>
          </div>
        </aside>

        <section className="auth-form-panel">
          <div className="auth-form-inner">
            <p className="auth-badge">Verify OTP</p>
            <h1 className="auth-title">Confirm recovery code</h1>
            <p className="auth-subtitle">Enter the OTP sent to the admin inbox to continue the password reset flow.</p>

            <form onSubmit={submit}>
              <label className="field-label" htmlFor="verify-email">Email</label>
              <input id="verify-email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Enter admin email" required />

              <label className="field-label" htmlFor="verify-otp">OTP</label>
              <input id="verify-otp" value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="Enter OTP" required />

              <button disabled={loading}>{loading ? "Verifying..." : "Verify OTP"}</button>
            </form>

            {error ? <p className="error">{error}</p> : null}

            <div className="auth-link-row">
              <Link className="auth-back-link" to="/master-admin/forgot-password">Resend OTP</Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
