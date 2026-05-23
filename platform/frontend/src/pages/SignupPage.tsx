import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Eye, EyeOff, UserPlus } from "lucide-react";

import { useAuth } from "../contexts/AuthContext";
import AuthShell, { AUTH_BUTTON_CLASS, AUTH_INPUT_CLASS, AUTH_LABEL_CLASS } from "../components/auth/AuthShell";

type FieldErrors = Partial<Record<"fullName" | "username" | "email" | "password" | "confirmPassword", string>>;

export default function SignupPage() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setFieldErrors({});

    const nextErrors: FieldErrors = {};
    if (!fullName.trim()) nextErrors.fullName = "Full name is required.";
    if (!username.trim()) nextErrors.username = "Username is required.";
    if (!email.trim()) nextErrors.email = "Email is required.";
    if (!password) nextErrors.password = "Password is required.";
    if (!confirmPassword) nextErrors.confirmPassword = "Confirm password is required.";
    if (password && password.length < 8) nextErrors.password = "Password must be at least 8 characters.";
    if (password && confirmPassword && password !== confirmPassword) {
      nextErrors.confirmPassword = "Passwords do not match.";
    }

    if (Object.keys(nextErrors).length) {
      setFieldErrors(nextErrors);
      return;
    }

    setLoading(true);
    try {
      await register({
        full_name: fullName.trim(),
        username: username.trim(),
        email: email.trim(),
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
      {error && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700">{error}</div>
      )}

      <form onSubmit={onSubmit} className="space-y-5">
        <div className="flex flex-col gap-2">
          <label className={AUTH_LABEL_CLASS}>Full Name</label>
          <input
            type="text"
            value={fullName}
            onChange={(event) => {
              setFullName(event.target.value);
              if (fieldErrors.fullName) setFieldErrors((prev) => ({ ...prev, fullName: undefined }));
            }}
            className={AUTH_INPUT_CLASS}
            placeholder="John Doe"
            required
            autoFocus
          />
          {fieldErrors.fullName ? <p className="text-xs text-rose-600">{fieldErrors.fullName}</p> : null}
        </div>

        <div className="flex flex-col gap-2">
          <label className={AUTH_LABEL_CLASS}>Username</label>
          <input
            type="text"
            value={username}
            onChange={(event) => {
              setUsername(event.target.value);
              if (fieldErrors.username) setFieldErrors((prev) => ({ ...prev, username: undefined }));
            }}
            className={AUTH_INPUT_CLASS}
            placeholder="john_doe"
            required
          />
          {fieldErrors.username ? <p className="text-xs text-rose-600">{fieldErrors.username}</p> : null}
        </div>

        <div className="flex flex-col gap-2">
          <label className={AUTH_LABEL_CLASS}>Email</label>
          <input
            type="email"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }));
            }}
            className={AUTH_INPUT_CLASS}
            placeholder="you@example.com"
            required
          />
          {fieldErrors.email ? <p className="text-xs text-rose-600">{fieldErrors.email}</p> : null}
        </div>

        <div className="flex flex-col gap-2">
          <label className={AUTH_LABEL_CLASS}>Password</label>
          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }));
              }}
              className={`${AUTH_INPUT_CLASS} pr-12`}
              placeholder="Minimum 8 characters"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((show) => !show)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {fieldErrors.password ? <p className="text-xs text-rose-600">{fieldErrors.password}</p> : null}
        </div>

        <div className="flex flex-col gap-2">
          <label className={AUTH_LABEL_CLASS}>Confirm Password</label>
          <div className="relative">
            <input
              type={showConfirmPassword ? "text" : "password"}
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                if (fieldErrors.confirmPassword) setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
              }}
              className={`${AUTH_INPUT_CLASS} pr-12`}
              placeholder="Repeat your password"
              required
            />
            <button
              type="button"
              onClick={() => setShowConfirmPassword((show) => !show)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
            >
              {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {fieldErrors.confirmPassword ? <p className="text-xs text-rose-600">{fieldErrors.confirmPassword}</p> : null}
        </div>

        <button type="submit" disabled={loading} className={`${AUTH_BUTTON_CLASS} mt-2 inline-flex items-center justify-center gap-2`}>
          <UserPlus className="h-4 w-4" />
          {loading ? "Creating account..." : "Create Account"}
        </button>
      </form>
    </AuthShell>
  );
}

