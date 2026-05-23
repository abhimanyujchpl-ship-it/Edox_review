import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Eye, EyeOff, Mail, User, UserPlus } from "lucide-react";

import { useAuth } from "../contexts/AuthContext";
import AuthShell, { AUTH_BUTTON_CLASS, AUTH_INPUT_CLASS } from "../components/auth/AuthShell";

export default function SignupPage() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");

    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }

    setLoading(true);
    try {
      await register({
        full_name: fullName,
        username,
        email,
        password,
      });
      navigate("/");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Sign up failed. Please try again.";
      setError(message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      badge="Create Account"
      title="Create your Edox account"
      description="Register once, then ask your license owner to assign workspace access."
      footer={
        <p className="text-xs text-slate-500 text-center">
          Already have an account?{" "}
          <Link to="/login" className="font-semibold text-teal-700 hover:text-teal-800">
            Sign in
          </Link>
        </p>
      }
    >
      {error && <div className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

      <form onSubmit={onSubmit} className="space-y-5">
        <div>
          <label className="mb-2 block pl-8 text-base font-medium text-slate-500">Full Name</label>
          <div className="relative">
            <User className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              className={`${AUTH_INPUT_CLASS} pl-12`}
              placeholder="Enter Full Name"
              required
              autoFocus
            />
          </div>
        </div>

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
            />
          </div>
        </div>

        <div>
          <label className="mb-2 block pl-8 text-base font-medium text-slate-500">Email</label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={`${AUTH_INPUT_CLASS} pl-12`}
              placeholder="Enter Email"
              required
            />
          </div>
        </div>

        <div>
          <label className="mb-2 block pl-8 text-base font-medium text-slate-500">Password</label>
          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={`${AUTH_INPUT_CLASS} pl-4 pr-12`}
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
        </div>

        <div>
          <label className="mb-2 block pl-8 text-base font-medium text-slate-500">Confirm Password</label>
          <input
            type={showPassword ? "text" : "password"}
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            className={`${AUTH_INPUT_CLASS} pl-4`}
            placeholder="Repeat Password"
            required
          />
        </div>

        <button type="submit" disabled={loading} className={`${AUTH_BUTTON_CLASS} inline-flex items-center justify-center gap-2`}>
          <UserPlus className="h-5 w-5" />
          {loading ? "Creating Account..." : "Sign Up"}
        </button>
      </form>
    </AuthShell>
  );
}

