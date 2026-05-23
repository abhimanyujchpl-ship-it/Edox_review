import type { ReactNode } from "react";
import { BarChart3, Building2, ShieldCheck, Sparkles } from "lucide-react";

type AuthShellProps = {
  title: string;
  description: string;
  badge: string;
  children: ReactNode;
  footer?: ReactNode;
};

const CAPABILITIES = [
  { icon: Building2, label: "Multi-entity workspace support" },
  { icon: ShieldCheck, label: "Role-based license access" },
  { icon: BarChart3, label: "Unified modules for operations" },
];

export default function AuthShell({ title, description, badge, children, footer }: AuthShellProps) {
  return (
    <div
      className="min-h-screen p-4 sm:p-6 lg:p-10 flex items-center justify-center"
      style={{
        background:
          "radial-gradient(circle at 10% 15%, rgba(20,184,166,0.18), transparent 42%), " +
          "radial-gradient(circle at 82% 18%, rgba(15,118,110,0.16), transparent 40%), " +
          "linear-gradient(135deg, #f5fbfa 0%, #eef6f6 45%, #f6f8ff 100%)",
      }}
    >
      <div className="w-full max-w-6xl rounded-3xl border border-slate-200/70 bg-white/90 shadow-[0_30px_80px_-35px_rgba(15,23,42,0.35)] backdrop-blur-sm overflow-hidden">
        <div className="grid lg:grid-cols-[340px_minmax(0,1fr)]">
          <aside className="hidden lg:flex p-8 xl:p-10 bg-gradient-to-br from-slate-950 via-slate-900 to-teal-950 text-slate-100 flex-col justify-between">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-teal-300/35 bg-teal-300/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-teal-200">
                <Sparkles className="w-3.5 h-3.5" />
                Edox Platform
              </div>
              <h2 className="mt-6 text-3xl font-extrabold leading-tight">One workspace for every finance module.</h2>
              <p className="mt-3 text-sm text-slate-300 max-w-sm">
                Manage Connectors, Compliance, Finance Reporting, and operational workflows in one secure SaaS experience.
              </p>
            </div>
            <div className="space-y-3">
              {CAPABILITIES.map((item) => (
                <div key={item.label} className="flex items-center gap-2.5 rounded-xl border border-slate-600/40 bg-slate-800/45 px-3 py-2.5">
                  <item.icon className="w-4 h-4 text-teal-300" />
                  <span className="text-xs text-slate-200">{item.label}</span>
                </div>
              ))}
            </div>
          </aside>

          <section className="p-6 sm:p-8 lg:p-10 flex items-center justify-center">
            <div className="w-full max-w-[480px]">
              <div className="mb-7">
                <p className="inline-flex rounded-full bg-teal-50 text-teal-700 border border-teal-200 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide">
                  {badge}
                </p>
                <h1 className="mt-3 text-2xl sm:text-3xl font-bold text-slate-900">{title}</h1>
                <p className="mt-2 text-sm text-slate-600">{description}</p>
              </div>

              {children}

              {footer && <div className="mt-6 border-t border-slate-100 pt-4">{footer}</div>}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

export const AUTH_LABEL_CLASS = "text-sm font-semibold text-slate-600";

export const AUTH_INPUT_CLASS =
  "w-full h-12 px-4 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 " +
  "placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/35 focus:border-teal-500 transition";

export const AUTH_BUTTON_CLASS =
  "w-full h-12 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold " +
  "transition disabled:opacity-60 disabled:cursor-not-allowed";

