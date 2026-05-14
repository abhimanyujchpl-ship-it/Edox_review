import type { ReactNode } from "react";
import { cn } from "../../../../lib/utils";

type PanelCardProps = {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
};

export default function PanelCard({
  title,
  subtitle,
  actions,
  children,
  className,
  contentClassName,
}: PanelCardProps) {
  return (
    <section
      className={cn(
        "relative overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_24px_42px_-36px_rgba(15,23,42,0.55)]",
        className
      )}
    >
      <div className="pointer-events-none absolute -right-14 -top-14 h-32 w-32 rounded-full bg-sky-100/70 blur-2xl" />
      <div className="relative flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-slate-900">{title}</h2>
          {subtitle ? <p className="mt-1 text-sm text-slate-500">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
      </div>
      <div className={cn("relative p-5", contentClassName)}>{children}</div>
    </section>
  );
}
