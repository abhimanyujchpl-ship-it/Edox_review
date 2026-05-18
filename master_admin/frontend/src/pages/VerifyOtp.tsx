import { FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";

export function VerifyOtp() {
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [error, setError] = useState("");
  const navigate = useNavigate();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      await api.post("/master-admin/auth/verify-otp", { email, otp });
      navigate("/master-admin/reset-password", { state: { email, otp } });
    } catch (err: any) {
      setError(err?.response?.data?.detail || "OTP verification failed");
    }
  };

  return <div className="auth-screen"><div className="auth-card"><h1 className="auth-title">Verify OTP</h1><p className="auth-subtitle">Enter the OTP sent to your email to continue password reset.</p><form onSubmit={submit}><label className="field-label" htmlFor="verify-email">Email</label><input id="verify-email" value={email} onChange={(e)=>setEmail(e.target.value)} placeholder="Enter admin email" /><label className="field-label" htmlFor="verify-otp">OTP</label><input id="verify-otp" value={otp} onChange={(e)=>setOtp(e.target.value)} placeholder="Enter OTP" /><button>Verify OTP</button></form>{error && <p className="error">{error}</p>}<Link className="auth-back-link" to="/master-admin/forgot-password">Resend OTP</Link></div></div>;
}
