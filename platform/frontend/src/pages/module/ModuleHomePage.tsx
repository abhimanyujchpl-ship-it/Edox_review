import { useNavigate } from "react-router-dom";
import { Grid3X3, LogOut } from "lucide-react";

import LicenseStatusBanner from "../../components/LicenseStatusBanner";
import NotificationBell from "../../components/NotificationBell";
import { useAuth } from "../../contexts/AuthContext";
import { canAccessModule } from "../../lib/permissions";
import { MODULE_OPTIONS } from "./moduleOptions";

export default function ModuleHomePage() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  return (
    <div className="min-h-screen bg-slate-100 p-6 md:p-10">
      <div className="max-w-7xl mx-auto">
        <header className="bg-white border border-slate-200 rounded-2xl px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center">
              <Grid3X3 className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">Edox</h1>
              <p className="text-xs text-slate-500">Top-Level Modules</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <NotificationBell />
            <div className="h-8 px-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center">
              {user?.full_name || user?.username || "User"}
            </div>
            <button
              onClick={() => {
                logout();
                navigate("/login");
              }}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-red-50 hover:text-red-600 transition flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </header>

        <section className="mt-6">
          <LicenseStatusBanner />
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {MODULE_OPTIONS.filter((moduleItem) => canAccessModule(user, moduleItem.key)).map((moduleItem) => (
              <button
                key={moduleItem.key}
                onClick={() => navigate(moduleItem.to)}
                className="text-left bg-white border border-slate-200 rounded-2xl p-5 hover:border-slate-300 hover:shadow-lg hover:shadow-slate-200/60 transition"
              >
                <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center mb-3">
                  <moduleItem.icon className="w-5 h-5" />
                </div>
                <h3 className="text-base font-semibold text-slate-900">{moduleItem.label}</h3>
                <p className="text-xs text-slate-500 mt-1">{moduleItem.description}</p>
                <p className="text-[11px] text-primary-700 font-medium mt-3">Open module</p>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
