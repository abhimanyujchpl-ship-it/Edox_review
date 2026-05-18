import { CircleUserRound, LayoutDashboard, KeyRound, Users, Building2, Settings, LogOut, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";

type NavItem = {
  key: string;
  label: string;
  to: string;
  icon: LucideIcon;
};

const NAV_ITEMS: NavItem[] = [
  { key: "dashboard", label: "Dashboard", to: "/master-admin/dashboard", icon: LayoutDashboard },
  { key: "licenses", label: "License Management", to: "/master-admin/licenses", icon: KeyRound },
  { key: "users", label: "User Management", to: "/master-admin/users", icon: Users },
  { key: "workspaces", label: "Workspace Management", to: "/master-admin/workspaces", icon: Building2 },
  { key: "settings", label: "Settings", to: "/master-admin/settings", icon: Settings },
];

export function MasterAdminLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { setToken } = useAuth();

  const active = useMemo(() => {
    return NAV_ITEMS.find((item) => location.pathname === item.to || location.pathname.startsWith(`${item.to}/`)) || NAV_ITEMS[0];
  }, [location.pathname]);

  const onLogout = async () => {
    try {
      await api.post("/master-admin/auth/logout");
    } catch {
      // Ignore API logout errors and always clear local session.
    } finally {
      setToken(null);
      navigate("/master-admin/login");
    }
  };

  return (
    <div className="ma-shell">
      <aside className="ma-primary-rail">
        <div className="ma-primary-head">
          <div className="ma-topbar-title">EDOX</div>
        </div>

        <nav className="ma-primary-nav">
          {NAV_ITEMS.map((item) => {
            const isActive = active.key === item.key;
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                className={`ma-primary-item ${isActive ? "active" : ""}`}
                onClick={() => navigate(item.to)}
                title={item.label}
              >
                <Icon size={14} />
                <span>{item.label.split(" ")[0]}</span>
              </button>
            );
          })}
        </nav>

        <div className="ma-primary-foot">
          <button onClick={onLogout} className="ma-primary-item ma-logout" title="Sign Out">
            <LogOut size={14} />
            <span>Out</span>
          </button>
        </div>
      </aside>

      <div className="ma-main-column">
        <header className="ma-topbar">
          <div className="ma-topbar-title">EDOX SaaS</div>
          <div className="ma-topbar-right">
            <div className="ma-profile-btn">
              <CircleUserRound size={16} />
            </div>
          </div>
        </header>

        <main className="content">
          <div className="animate-fade-up">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
