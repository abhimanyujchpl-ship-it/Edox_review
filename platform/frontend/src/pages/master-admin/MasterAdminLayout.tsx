import { Building2, LayoutDashboard, LogOut, Settings, Shield, Users } from "lucide-react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";

import { useMasterAdminAuth } from "../../contexts/MasterAdminAuthContext";

const navItems = [
  { to: "/master-admin/dashboard", label: "Overview", icon: LayoutDashboard },
  { to: "/master-admin/licenses", label: "Licenses", icon: Shield },
  { to: "/master-admin/users", label: "Users", icon: Users },
  { to: "/master-admin/organizations", label: "Organizations", icon: Building2 },
  { to: "/master-admin/settings", label: "Settings", icon: Settings }
];

export default function MasterAdminLayout() {
  const { user, logout } = useMasterAdminAuth();
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-slate-100 flex">
      <aside className="hidden md:flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white px-5 py-6">
        <div className="mb-8">
          <p className="text-xs font-semibold tracking-[0.22em] uppercase text-blue-700">Edox Master Admin</p>
          <h1 className="mt-2 text-lg font-bold text-slate-900">JNB Internal Control Panel</h1>
          <p className="mt-1 text-sm text-slate-500">Platform-level administration for licenses, users, and organizations.</p>
        </div>

        <nav className="space-y-1">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                [
                  "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition",
                  isActive ? "bg-blue-700 text-white shadow-sm" : "text-slate-700 hover:bg-slate-100"
                ].join(" ")
              }
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto rounded-2xl border border-slate-200 bg-slate-50 p-3">
          <p className="text-xs font-medium text-slate-500">Signed in as</p>
          <p className="mt-1 text-sm font-semibold text-slate-900">{user?.email}</p>
          <button
            onClick={() => {
              logout();
              navigate("/master-admin/login", { replace: true });
            }}
            className="mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 hover:bg-slate-100 transition"
          >
            <LogOut className="h-4 w-4" />
            Logout
          </button>
        </div>
      </aside>

      <main className="flex-1 p-4 md:p-8">
        <div className="mx-auto max-w-7xl">
          <div className="mb-6 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
            <p className="text-xs font-semibold tracking-[0.18em] uppercase text-slate-500">Master Admin</p>
            <h2 className="mt-1 text-2xl font-bold text-slate-900">Edox Control Panel</h2>
            <p className="mt-1 text-sm text-slate-600">Protected workspace for JNB internal administration.</p>
          </div>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
