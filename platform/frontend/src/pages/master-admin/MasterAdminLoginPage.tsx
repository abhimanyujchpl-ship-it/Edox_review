import { Eye, EyeOff, Loader2, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import { useMasterAdminAuth } from "../../contexts/MasterAdminAuthContext";

export default function MasterAdminLoginPage() {
  const { login } = useMasterAdminAuth();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      await login(identifier, password);
      navigate("/master-admin/dashboard", { replace: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Server error, please try again");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="min-h-screen flex items-center justify-center px-4 py-10"
      style={{
        background:
          "radial-gradient(circle at 12% 18%, rgba(59,130,246,0.10), transparent 34%), " +
          "radial-gradient(circle at 86% 10%, rgba(30,41,59,0.08), transparent 28%), " +
          "linear-gradient(180deg, #f8fafc 0%, #eef2ff 100%)"
      }}
    >
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-gray-200 p-8">
        <div className="flex flex-col items-center text-center mb-7">
          <div className="h-12 w-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center shadow-lg shadow-slate-900/15">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <p className="mt-4 text-[11px] font-semibold tracking-[0.22em] uppercase text-blue-700">Edox | JNB Internal</p>
          <h1 className="mt-2 text-2xl font-bold text-slate-900">Master Admin Login</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Access the Edox control panel for license, user, and platform management.
          </p>
        </div>

        {error ? (
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
            {error}
          </div>
        ) : (
          <div className="mb-4 min-h-11 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-500">
            Secure internal access only. Normal Edox user accounts are blocked from this panel.
          </div>
        )}

        <form className="space-y-4" onSubmit={onSubmit}>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">Username or email</label>
            <input
              type="text"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-500 transition"
              placeholder="sai or masteradmin@edox.app"
              autoFocus
              required
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-slate-600">Password</label>
              <button
                type="button"
                onClick={() => setError("Ask another Master Admin to reset your password from Users.")}
                className="text-xs text-slate-500 hover:text-blue-700 transition"
              >
                Forgot password
              </button>
            </div>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full h-11 rounded-xl border border-slate-200 px-3 pr-10 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-500 transition"
                placeholder="Enter your password"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full h-11 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold transition inline-flex items-center justify-center gap-2 disabled:opacity-60 shadow-lg shadow-blue-900/10"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Signing in...
              </>
            ) : (
              "Sign in to Master Admin"
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
