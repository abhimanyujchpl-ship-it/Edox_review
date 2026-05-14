import { FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";

export function ForgotPassword() {
  const [identifier, setIdentifier] = useState("");
  const [msg, setMsg] = useState("");
  const navigate = useNavigate();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await api.post("/master-admin/auth/forgot-password", { identifier });
    setMsg("OTP sent if account exists.");
    setTimeout(() => navigate("/master-admin/verify-otp", { state: { email: identifier } }), 500);
  };

  return <div className="auth-screen"><div className="auth-card"><h1 className="auth-title">Forgot Password</h1><p className="auth-subtitle">Enter your admin email or username to receive a one-time OTP.</p><form onSubmit={submit}><label className="field-label" htmlFor="forgot-identifier">Admin Email or Username</label><input id="forgot-identifier" value={identifier} onChange={(e)=>setIdentifier(e.target.value)} placeholder="Enter email or username" /><button>Send OTP</button></form>{msg && <p>{msg}</p>}<Link className="auth-back-link" to="/master-admin/login">Back to login</Link></div></div>;
}
