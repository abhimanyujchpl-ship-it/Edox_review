import type { ReactNode } from "react";
import { Link } from "react-router-dom";

type AuthShellProps = {
  title: string;
  description: string;
  badge: string;
  children: ReactNode;
  footer?: ReactNode;
};

function getSidePanelConfig(badge: string) {
  const normalized = badge.toLowerCase();

  if (normalized.includes("create")) {
    return {
      eyebrow: "Existing Users?",
      body: "Sign in with your existing Edox account and continue managing your workspace, modules, and access from one place.",
      ctaLabel: "Sign In",
      ctaTo: "/login",
    };
  }

  if (normalized.includes("reset")) {
    return {
      eyebrow: "Back to Login?",
      body: "If you already remember your password, return to sign in and continue into your Edox workspace.",
      ctaLabel: "Sign In",
      ctaTo: "/login",
    };
  }

  return {
    eyebrow: "New Users?",
    body: "Welcome to the account management system. Create your Edox account and continue into your licensed workspace with a cleaner first step.",
    ctaLabel: "Sign Up",
    ctaTo: "/signup",
  };
}

export default function AuthShell({ title, description, badge, children, footer }: AuthShellProps) {
  const sidePanel = getSidePanelConfig(badge);

  return (
    <div
      className="min-h-screen overflow-hidden px-4 py-6 sm:px-6 lg:px-8"
      style={{
        background:
          "radial-gradient(circle at 12% 12%, rgba(59,130,246,0.08), transparent 26%), " +
          "radial-gradient(circle at 88% 88%, rgba(14,165,233,0.08), transparent 30%), " +
          "linear-gradient(180deg, #f8fafc 0%, #f3f7fb 100%)",
      }}
    >
      <div className="mx-auto flex min-h-[calc(100vh-3rem)] w-full max-w-[1230px] items-center justify-center">
        <div className="w-full overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_20px_50px_-24px_rgba(15,23,42,0.2)] lg:flex">
          <section className="flex min-h-[580px] items-center justify-center px-6 py-8 sm:px-8 lg:w-3/5 lg:px-12">
            <div className="mx-auto w-full max-w-[400px]">
              <div className="mb-7 text-center">
                <div className="inline-flex items-center gap-2.5">
                  <span className="relative h-8 w-8 rounded-full bg-[conic-gradient(from_210deg,#ff7a45_0deg,#ff7a45_70deg,#ffc53d_70deg,#ffc53d_150deg,#597ef7_150deg,#597ef7_250deg,#95de64_250deg,#95de64_360deg)]">
                    <span className="absolute inset-[5px] rounded-full bg-white" />
                  </span>
                  <span className="text-[2.2rem] font-semibold tracking-tight text-slate-600 sm:text-[2.55rem]">EDOX</span>
                </div>
                <h1 className="mt-8 text-3xl font-semibold tracking-tight text-slate-800 sm:text-[2.7rem]">{title}</h1>
                <p className="mt-2 text-base text-slate-500">{description}</p>
              </div>

              {children}

              {footer && <div className="mt-7">{footer}</div>}
            </div>
          </section>

          <aside className="relative hidden overflow-hidden bg-[linear-gradient(180deg,#2f7f9b_0%,#1c5f8b_100%)] text-white lg:flex lg:min-h-[580px] lg:w-2/5 lg:flex-col lg:items-center lg:justify-center lg:px-8">
            <div className="absolute inset-0 opacity-30">
              <div className="absolute -left-8 top-8 h-20 w-28 rotate-[18deg] border-[3px] border-white/35" />
              <div className="absolute left-10 top-36 h-28 w-44 -rotate-[14deg] border-[3px] border-white/30" />
              <div className="absolute right-5 top-20 h-36 w-44 rotate-[22deg] border-[3px] border-white/25" />
              <div className="absolute left-12 bottom-20 h-[10.5rem] w-44 rotate-[10deg] border-[3px] border-white/20" />
              <div className="absolute right-[-2rem] bottom-8 h-48 w-44 -rotate-[18deg] border-[3px] border-white/25" />
            </div>

            <div className="absolute left-1/2 top-0 h-20 w-[4px] -translate-x-1/2 bg-white/80 shadow-[0_0_0_2px_rgba(255,255,255,0.18)]" />
            <div className="absolute left-1/2 top-11 h-[5.5rem] w-[5.5rem] -translate-x-1/2 rounded-b-[999px] rounded-t-[999px] bg-[radial-gradient(circle_at_50%_18%,#4c8d79_0%,#215947_70%,#173a30_100%)] shadow-[0_22px_40px_-18px_rgba(15,23,42,0.7)]" />
            <div className="absolute left-1/2 top-[7rem] h-6 w-6 -translate-x-1/2 rounded-full bg-[#d99146] shadow-[0_0_24px_rgba(217,145,70,0.6)]" />

            <div className="relative z-10 mx-auto max-w-sm text-center">
              <h2 className="text-4xl font-light tracking-tight">{sidePanel.eyebrow}</h2>
              <p className="mt-7 text-lg leading-8 text-white/95">{sidePanel.body}</p>
              <Link
                to={sidePanel.ctaTo}
                className="mt-8 inline-flex min-w-[190px] items-center justify-center rounded-full bg-white px-8 py-3 text-xl font-semibold text-slate-900 shadow-[0_18px_32px_-18px_rgba(15,23,42,0.6)] transition hover:bg-slate-100"
              >
                {sidePanel.ctaLabel}
              </Link>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

export const AUTH_INPUT_CLASS =
  "w-full h-12 rounded-[14px] border-2 border-slate-500 bg-white px-4 text-base text-slate-700 " +
  "placeholder-slate-300 transition focus:border-sky-600 focus:outline-none";

export const AUTH_BUTTON_CLASS =
  "w-full h-12 rounded-full bg-[#2a7faa] text-base font-semibold text-white " +
  "shadow-[0_12px_24px_-18px_rgba(42,127,170,0.9)] transition hover:bg-[#246f94] disabled:cursor-not-allowed disabled:opacity-60";

