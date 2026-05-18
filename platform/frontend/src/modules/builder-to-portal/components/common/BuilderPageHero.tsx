import type { ReactNode } from "react";

type BuilderPageHeroProps = {
  title: string;
  description: string;
  chips?: string[];
  actions?: ReactNode;
};

export default function BuilderPageHero({ title, description, chips = [], actions }: BuilderPageHeroProps) {
  return (
    <section className="relative overflow-hidden rounded-3xl border border-slate-200/90 bg-gradient-to-br from-slate-50 via-white to-sky-50/70 px-5 py-5 shadow-[0_26px_45px_-36px_rgba(15,23,42,0.55)] sm:px-6 sm:py-6">
      <div className="pointer-events-none absolute -left-16 -top-16 h-40 w-40 rounded-full bg-sky-300/20 blur-3xl" />
      <div className="pointer-events-none absolute -right-20 bottom-0 h-40 w-40 rounded-full bg-cyan-300/20 blur-3xl" />

      <div className="relative flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-2">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
          <p className="max-w-3xl text-sm text-slate-600 sm:text-base">{description}</p>
          {chips.length ? (
            <div className="flex flex-wrap gap-2 pt-1">
              {chips.map((chip) => (
                <span
                  key={chip}
                  className="rounded-full border border-slate-200 bg-white/90 px-3 py-1 text-xs font-medium text-slate-600"
                >
                  {chip}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
    </section>
  );
}
