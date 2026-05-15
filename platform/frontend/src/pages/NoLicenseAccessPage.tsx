import { useNavigate } from "react-router-dom";
import { AlertCircle, LogOut } from "lucide-react";

import { useAuth } from "../contexts/AuthContext";
import AuthShell from "../components/auth/AuthShell";

export default function NoLicenseAccessPage() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  return (
    <AuthShell
      badge="License Access"
      title="No active license mapped"
      description="Your account is created, but license access is not assigned yet."
    >
      <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-700 mt-0.5" />
          <div className="text-xs text-amber-800">
            <p className="font-semibold">Action required</p>
            <p className="mt-1">Please subscribe for a license or ask your license owner to add your email.</p>
          </div>
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
        Logged in as: <span className="font-semibold text-slate-800">{user?.full_name || user?.username}</span>{" "}
        ({user?.email})
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        <button
          onClick={() => window.location.assign("/")}
          className="h-10 px-4 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50"
        >
          Retry Access
        </button>
        <button
          onClick={() => {
            logout();
            navigate("/login", { replace: true });
          }}
          className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 inline-flex items-center gap-1.5"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </AuthShell>
  );
}

