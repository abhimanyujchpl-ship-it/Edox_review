import { FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";

export function ResetPassword() {
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const navigate = useNavigate();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setMsg("");
    setError("");
    try {
      await api.post("/master-admin/auth/reset-password", { email, otp, new_password: newPassword });
      setMsg("Password reset successful. Redirecting to login...");
      setTimeout(() => navigate("/master-admin/login"), 800);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Password reset failed");
    }
  };

  return <div className="auth-screen"><div className="auth-card"><h1 className="auth-title">Reset Password</h1><p className="auth-subtitle">Set a secure new password for your Master Admin account.</p><form onSubmit={submit}><label className="field-label" htmlFor="reset-email">Email</label><input id="reset-email" value={email} onChange={(e)=>setEmail(e.target.value)} placeholder="Enter admin email" /><label className="field-label" htmlFor="reset-otp">OTP</label><input id="reset-otp" value={otp} onChange={(e)=>setOtp(e.target.value)} placeholder="Enter OTP" /><label className="field-label" htmlFor="reset-password">New Password</label><input id="reset-password" type="password" value={newPassword} onChange={(e)=>setNewPassword(e.target.value)} placeholder="Enter new password" /><button>Reset Password</button></form>{msg && <p>{msg}</p>}{error && <p className="error">{error}</p>}<Link className="auth-back-link" to="/master-admin/login">Back to login</Link></div></div>;
}
