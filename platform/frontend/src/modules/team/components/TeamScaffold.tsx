import type { ReactNode } from "react";

import { formatStatusLabel, statusClassName, statusToneFromValue } from "../../../components/ui/statusStyles";
import { cn } from "../../../lib/utils";

export const teamInputClass =
  "h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/25 focus:border-primary-500";

export const teamTextareaClass =
  "min-h-[96px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/25 focus:border-primary-500";

export const teamPrimaryButtonClass =
  "inline-flex h-9 items-center justify-center rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50";

export const teamSecondaryButtonClass =
  "inline-flex h-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";

export function teamFieldErrorClass(hasError?: boolean) {
  return hasError ? "border-rose-300 focus:ring-rose-200" : "";
}

type TeamPageHeaderProps = {
  title: string;
  description: string;
  actions?: ReactNode;
};

export function TeamPageHeader({ title, description, actions }: TeamPageHeaderProps) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm lg:flex-row lg:items-center lg:justify-between">
      <div>
        <h1 className="text-lg font-bold text-slate-900">{title}</h1>
        <p className="mt-1 text-sm text-slate-500">{description}</p>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

type TeamPanelProps = {
  title?: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
};

export function TeamPanel({ title, description, actions, className, children }: TeamPanelProps) {
  return (
    <section className={cn("rounded-xl border border-slate-200 bg-white shadow-sm", className)}>
      {title || description || actions ? (
        <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            {title ? <h2 className="text-sm font-semibold text-slate-900">{title}</h2> : null}
            {description ? <p className="mt-1 text-xs text-slate-500">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function TeamStatGrid({ children }: { children: ReactNode }) {
  return <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{children}</div>;
}

type TeamStatCardProps = {
  label: string;
  value: string | number;
  helper?: string;
};

export function TeamStatCard({ label, value, helper }: TeamStatCardProps) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-3 text-3xl font-bold text-slate-900">{value}</p>
      {helper ? <p className="mt-2 text-xs text-slate-500">{helper}</p> : null}
    </div>
  );
}

type TeamBadgeTone = "slate" | "emerald" | "amber" | "rose" | "sky" | "blue" | "indigo" | "orange" | "yellow" | "green" | "red" | "purple" | "gray";

const TEAM_BADGE_TOKEN_BY_TONE: Record<TeamBadgeTone, string> = {
  slate: "draft",
  emerald: "active",
  amber: "pending",
  rose: "failed",
  sky: "busy",
  blue: "open",
  indigo: "in_progress",
  orange: "pending",
  yellow: "pending",
  green: "completed",
  red: "rejected",
  purple: "on_hold",
  gray: "archived",
};

export function TeamBadge({ label, tone = "slate" }: { label: string; tone?: TeamBadgeTone }) {
  const statusToken = statusToneFromValue(label) === "slate" && tone !== "slate" ? TEAM_BADGE_TOKEN_BY_TONE[tone] : label;
  return (
    <span className={cn("inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold leading-none", statusClassName(statusToken || TEAM_BADGE_TOKEN_BY_TONE[tone]))}>
      {formatStatusLabel(label)}
    </span>
  );
}

export function TeamEmptyState({ message }: { message: string }) {
  return <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">{message}</div>;
}

export function TeamLoadingState({ message = "Loading..." }: { message?: string }) {
  return <div className="rounded-xl border border-slate-100 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">{message}</div>;
}

export function TeamErrorState({ message }: { message: string }) {
  if (!message) return null;
  return <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{message}</div>;
}

export function TeamFieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="mt-1 text-xs font-medium text-rose-600">{message}</p>;
}

export function TeamValidationSummary({ errors }: { errors: Record<string, string> }) {
  const messages = Object.values(errors).filter(Boolean);
  if (!messages.length) return null;
  return (
    <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
      {messages[0]}
    </div>
  );
}
