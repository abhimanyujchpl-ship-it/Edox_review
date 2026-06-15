import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  BookOpen,
  Building2,
  Database,
  FileStack,
  LogOut,
  Menu,
  RefreshCw,
  Table2,
  Layers,
  X,
  LayoutDashboard,
  Package,
  Scale,
  FileText
} from "lucide-react";
import api from "../lib/api";
import { useAuth } from "../contexts/AuthContext";
import { cn } from "../lib/utils";
import NotificationBell from "./NotificationBell";
import SearchableSelect from "./SearchableSelect";

type Company = {
  id: number;
  display_name: string;
  tally_company_name: string;
  is_active: boolean;
};

type NavItem = {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";

const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/modules", label: "Modules", icon: Layers },
  { to: "/companies", label: "Entities", icon: Building2 },
  { to: "/sync", label: "Sync", icon: RefreshCw },
  { to: "/registers", label: "Registers", icon: BookOpen },
  { to: "/day-book", label: "Day Book", icon: BookOpen },
  { to: "/reports", label: "Report", icon: FileText },
  { to: "/books/data", label: "Data", icon: Table2 },
  { to: "/reports/voucher-type-mapping", label: "Voucher Map", icon: FileStack },
  { to: "/reports/ledger-tax-mapping", label: "Ledger Tax Map", icon: FileStack },
  { to: "/reports/stock", label: "Stock Items", icon: Package },
  { to: "/reports/ledgers", label: "Ledgers", icon: BookOpen },
  { to: "/reports/stock-reconciliation", label: "Stock Reco", icon: Scale }
];

function getStoredCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [loadingCompanies, setLoadingCompanies] = useState(true);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(getStoredCompanyId());

  async function loadCompanies() {
    setLoadingCompanies(true);
    try {
      const response = await api.get<Company[]>("/companies");
      const list = response.data || [];
      setCompanies(list);

      const current = selectedCompanyId;
      const exists = current ? list.some((company) => company.id === current) : false;
      if (!exists) {
        const active = list.find((company) => company.is_active);
        const fallback = active?.id || list[0]?.id || null;
        setSelectedCompanyId(fallback);
      }
    } catch {
      setCompanies([]);
      setSelectedCompanyId(null);
    } finally {
      setLoadingCompanies(false);
    }
  }

  useEffect(() => {
    loadCompanies();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedCompanyId) {
      localStorage.setItem(SELECTED_COMPANY_KEY, String(selectedCompanyId));
      window.dispatchEvent(
        new CustomEvent(SELECTED_COMPANY_EVENT, { detail: { companyId: selectedCompanyId } })
      );
      return;
    }
    localStorage.removeItem(SELECTED_COMPANY_KEY);
    window.dispatchEvent(
      new CustomEvent(SELECTED_COMPANY_EVENT, { detail: { companyId: null } })
    );
  }, [selectedCompanyId]);

  return (
    <div className="edox-shell flex h-screen overflow-hidden bg-slate-100">
      <aside
        className={cn(
          "edox-primary-sidebar border-r border-slate-200 bg-white transition-all duration-200 flex flex-col",
          sidebarOpen ? "w-60" : "w-[74px]"
        )}
      >
        <div className="h-14 px-3 flex items-center gap-2 border-b border-slate-100">
          <div className="w-8 h-8 rounded-xl bg-slate-900 text-white flex items-center justify-center">
            <Database className="w-4 h-4" />
          </div>
          {sidebarOpen && (
            <div>
              <p className="text-sm font-bold text-slate-900 leading-none">Edox</p>
              <p className="text-[10px] text-slate-500 mt-1">Workspace</p>
            </div>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto p-2.5">
          {NAV_ITEMS.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.to === "/"}>
              {({ isActive }) => (
                <div
                  className={cn(
                    "mb-1.5 flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors",
                    isActive ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
                    !sidebarOpen && "justify-center px-0"
                  )}
                >
                  <item.icon className="w-4 h-4 flex-shrink-0" />
                  {sidebarOpen && <span className="edox-nav-label">{item.label}</span>}
                </div>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="p-2.5 border-t border-slate-100">
          <button
            onClick={() => {
              logout();
              navigate("/login");
            }}
            className={cn(
              "w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-red-50 hover:text-red-600 transition-colors",
              !sidebarOpen && "justify-center px-0"
            )}
          >
            <LogOut className="w-4 h-4" />
            {sidebarOpen && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="edox-topbar h-14 border-b border-slate-200 bg-white px-3 flex items-center gap-2">
          <button
            onClick={() => setSidebarOpen((open) => !open)}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition-colors"
          >
            {sidebarOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>

          <div className="text-sm font-semibold text-slate-800">
            {NAV_ITEMS.find((item) => item.to === location.pathname)?.label || "Edox"}
          </div>

          <div className="edox-topbar-controls ml-auto flex items-center gap-2">
            <SearchableSelect
              options={companies}
              value={selectedCompanyId}
              onChange={(nextValue) => setSelectedCompanyId(nextValue ? Number(nextValue) : null)}
              getValue={(company) => company.id}
              getLabel={(company) => company.display_name || company.tally_company_name || `Entity ${company.id}`}
              getSubLabel={(company) => company.tally_company_name && company.tally_company_name !== company.display_name ? company.tally_company_name : ""}
              getSearchText={(company) => [company.display_name, company.tally_company_name, company.id].filter(Boolean).join(" ")}
              placeholder={loadingCompanies ? "Loading entities..." : "No entities"}
              searchPlaceholder="Search entities..."
              loading={loadingCompanies}
              disabled={loadingCompanies || companies.length === 0}
              className="min-w-[260px] max-w-[320px]"
              triggerClassName="h-8"
            />

            <button
              onClick={() => loadCompanies()}
              className="h-8 w-8 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 transition-colors flex items-center justify-center"
              title="Refresh entities"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            <NotificationBell />

            <div className="h-8 px-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center">
              {user?.full_name || user?.username || "User"}
            </div>
          </div>
        </header>

        <main className="edox-main flex-1 overflow-auto p-4 scrollbar-light">
          <div className="edox-page-surface animate-fade-up">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
