import { Layers, Link2, Landmark, PiggyBank, ShieldCheck, UserCog } from "lucide-react";

type ModuleRow = {
  module: string;
  slug: string;
  submodules: string;
  status: string;
  remarks: string;
};

const MODULE_ROWS: ModuleRow[] = [
  {
    module: "Admin",
    slug: "admin",
    submodules: "Users, Access, Masters, License (planned)",
    status: "Scaffolded",
    remarks: "Top-level module scaffold ready"
  },
  {
    module: "Connectors",
    slug: "connectors",
    submodules: "Connectors (existing)",
    status: "Active",
    remarks: "Current implementation mapped to entity-level sync flows"
  },
  {
    module: "Compliance",
    slug: "compliance",
    submodules: "GST workflows",
    status: "Scaffolded",
    remarks: "Top-level module scaffold ready"
  },
  {
    module: "GST Portal",
    slug: "gst-portal",
    submodules: "Dashboard, Returns, Reconciliation",
    status: "Active",
    remarks: "Direct route to GST portal workflows"
  },
  {
    module: "Finance Reporting",
    slug: "finance-reporting",
    submodules: "P&L, Balance Sheet, MIS (planned)",
    status: "Scaffolded",
    remarks: "Top-level module scaffold ready"
  },
  {
    module: "Books Closure",
    slug: "books-closure",
    submodules: "Period close workflows (planned)",
    status: "Scaffolded",
    remarks: "Top-level module scaffold ready"
  },
  {
    module: "Payroll",
    slug: "payroll",
    submodules: "Employee salary, attendance & payout controls (planned)",
    status: "Scaffolded",
    remarks: "Top-level module scaffold ready"
  },
  {
    module: "Tracker",
    slug: "tracker",
    submodules: "Masters (planned)",
    status: "Scaffolded",
    remarks: "Top-level module scaffold ready"
  },
  {
    module: "Banking",
    slug: "banking",
    submodules: "Reconciliation, payout controls (planned)",
    status: "Scaffolded",
    remarks: "Top-level module scaffold ready"
  }
];

export default function ModulesPage() {
  return (
    <div className="space-y-4 max-w-6xl">
      <div className="flex items-center gap-2">
        <Layers className="w-5 h-5 text-slate-700" />
        <h1 className="text-xl font-bold text-slate-900">Top-Level Modules</h1>
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <ModuleStat icon={UserCog} title="Admin" subtitle="Platform Controls" />
        <ModuleStat icon={Link2} title="Connectors" subtitle="Integration Layer" />
        <ModuleStat icon={ShieldCheck} title="Compliance" subtitle="Compliance / GST" />
        <ModuleStat icon={Landmark} title="Finance Reporting" subtitle="Financial Statements" />
        <ModuleStat icon={PiggyBank} title="Banking" subtitle="Payments & Reco" />
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-800">Module Scaffold Register</h3>
          <span className="text-[11px] text-slate-500">{MODULE_ROWS.length} modules</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500">
                <th className="text-left py-2 px-3 font-semibold">Module</th>
                <th className="text-left py-2 px-3 font-semibold">Slug</th>
                <th className="text-left py-2 px-3 font-semibold">Submodules</th>
                <th className="text-left py-2 px-3 font-semibold">Status</th>
                <th className="text-left py-2 px-3 font-semibold">Remarks</th>
              </tr>
            </thead>
            <tbody>
              {MODULE_ROWS.map((row) => (
                <tr key={row.slug} className="border-b border-slate-50 hover:bg-slate-50/70">
                  <td className="py-2 px-3 font-medium text-slate-800">{row.module}</td>
                  <td className="py-2 px-3 text-slate-600">{row.slug}</td>
                  <td className="py-2 px-3 text-slate-600">{row.submodules}</td>
                  <td className="py-2 px-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        row.status === "Active" ? "bg-emerald-50 text-emerald-700" : "bg-blue-50 text-blue-700"
                      }`}
                    >
                      {row.status}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-slate-500">{row.remarks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function ModuleStat({
  icon: Icon,
  title,
  subtitle
}: {
  icon: typeof Link2;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3">
      <div className="flex items-center gap-2">
        <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center">
          <Icon className="w-4 h-4" />
        </div>
        <div>
          <p className="text-sm font-semibold text-slate-800">{title}</p>
          <p className="text-[10px] text-slate-500">{subtitle}</p>
        </div>
      </div>
    </div>
  );
}
