import { CircleUserRound, LayoutDashboard, KeyRound, Users, Building2, Settings, LogOut, Sparkles, ShieldCheck, Menu, X, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { useMasterAdminData } from "../context/MasterAdminDataContext";

type NavItem = {
  key: string;
  label: string;
  to: string;
  icon: LucideIcon;
};

const NAV_ITEMS: NavItem[] = [
  { key: "dashboard", label: "Dashboard", to: "/master-admin/dashboard", icon: LayoutDashboard },
  { key: "users", label: "Users", to: "/master-admin/users", icon: Users },
  { key: "licenses", label: "Licenses", to: "/master-admin/licenses", icon: KeyRound },
  { key: "workspaces", label: "Workspaces", to: "/master-admin/workspaces", icon: Building2 },
  { key: "features", label: "Features", to: "/master-admin/features", icon: Sparkles },
  { key: "settings", label: "Settings", to: "/master-admin/settings", icon: Settings },
];

export function MasterAdminLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { token, setToken } = useAuth();
  const { backendOnline } = useMasterAdminData();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [adminIdentifier, setAdminIdentifier] = useState("");

  const active = useMemo(() => {
    return NAV_ITEMS.find((item) => location.pathname === item.to || location.pathname.startsWith(`${item.to}/`)) || NAV_ITEMS[0];
  }, [location.pathname]);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    try {
      setAdminIdentifier(localStorage.getItem("master_admin_identifier") || "");
    } catch {
      setAdminIdentifier("");
    }
  }, []);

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
    <div className={`ma-shell ${sidebarOpen ? "" : "ma-shell-collapsed"}`}>
      <div className={`ma-mobile-backdrop ${mobileOpen ? "show" : ""}`} onClick={() => setMobileOpen(false)} />
      <aside className={`ma-primary-rail ${mobileOpen ? "mobile-open" : ""}`}>
        <div className="ma-primary-head">
          <div className="ma-brand-mark"><ShieldCheck size={18} /></div>
          <div>
            <div className="ma-brand-title">EDOX</div>
            <div className="ma-brand-subtitle">Master Admin</div>
          </div>
        </div>

        <nav className="ma-primary-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.key}
                className={({ isActive }) => `ma-primary-item ${isActive ? "active" : ""}`}
                to={item.to}
                title={item.label}
              >
                <Icon size={14} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="ma-primary-foot">
          <button onClick={onLogout} className="ma-primary-item ma-logout" title="Sign Out">
            <LogOut size={14} />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      <div className="ma-main-column">
        <header className="ma-topbar">
          <button type="button" className="ma-icon-btn ma-desktop-toggle" onClick={() => setSidebarOpen((value) => !value)} aria-label="Toggle sidebar">
            {sidebarOpen ? <X size={16} /> : <Menu size={16} />}
          </button>
          <button type="button" className="ma-icon-btn ma-mobile-toggle" onClick={() => setMobileOpen(true)} aria-label="Open sidebar">
            <Menu size={16} />
          </button>
          <div>
            <div className="ma-topbar-title">{active.label}</div>
            <div className="ma-topbar-subtitle">Control users, licenses, workspaces, and exact Edox module access.</div>
          </div>
          <div className="ma-topbar-right">
            <span className={`ma-status-dot ${backendOnline ? "online" : backendOnline === false ? "offline" : ""}`} />
            <span className="ma-status-text">{backendOnline ? "Backend online" : backendOnline === false ? "Backend offline" : "Checking backend"}</span>
            <div className="ma-profile-btn">
              <CircleUserRound size={16} />
            </div>
            <span className="ma-status-text">{adminIdentifier || (token ? "Signed in" : "Guest")}</span>
            <button type="button" className="ma-topbar-logout" onClick={onLogout}>Logout</button>
          </div>
        </header>

        <main className="content">
          <div className="ma-page-frame animate-fade-up">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
