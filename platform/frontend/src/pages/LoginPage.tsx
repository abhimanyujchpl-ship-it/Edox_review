import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Eye, EyeOff, LogIn, Lock, User } from "lucide-react";

import { useAuth } from "../contexts/AuthContext";
import AuthShell, { AUTH_BUTTON_CLASS, AUTH_INPUT_CLASS } from "../components/auth/AuthShell";

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      await login(username, password);
      navigate("/");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Login failed. Please try again.";
      setError(message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      badge="Sign In"
      title="Welcome to Edox"
      description="Sign in with your global account to access your licensed workspace."
      footer={
        <p className="text-xs text-slate-500 text-center">
          Do not have an account?{" "}
          <Link to="/signup" className="font-semibold text-teal-700 hover:text-teal-800">
            Create account
          </Link>
        </p>
      }
    >
      {error && <div className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

      <form onSubmit={onSubmit} className="space-y-5">
        <div>
          <label className="mb-2 block pl-8 text-base font-medium text-slate-500">User Name</label>
          <div className="relative">
            <User className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className={`${AUTH_INPUT_CLASS} pl-12`}
              placeholder="Enter Username"
              required
              autoFocus
            />
          </div>
        </div>

        <div>
          <label className="mb-2 block pl-8 text-base font-medium text-slate-500">Password</label>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
            <input
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={`${AUTH_INPUT_CLASS} pl-12 pr-12`}
              placeholder="Enter Password"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((show) => !show)}
              className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </button>
          </div>
          <div className="mt-3 text-right">
            <Link to="/forgot-password" className="text-sm font-semibold text-[#2a7faa] hover:text-[#246f94]">
              Forgot Password
            </Link>
          </div>
        </div>

        <button type="submit" disabled={loading} className={`${AUTH_BUTTON_CLASS} inline-flex items-center justify-center gap-2`}>
          <LogIn className="h-5 w-5" />
          {loading ? "Logging In..." : "Login"}
        </button>
      </form>
    </AuthShell>
  );
}

