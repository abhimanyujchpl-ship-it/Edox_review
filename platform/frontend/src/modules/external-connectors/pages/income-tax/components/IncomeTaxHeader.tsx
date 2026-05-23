import IncomeTaxStatusBadge from "./IncomeTaxStatusBadge";

type IncomeTaxHeaderProps = {
  title: string;
  subtitle: string;
  status: string;
  sessionTime?: string | null;
};

export default function IncomeTaxHeader({ title, subtitle, status, sessionTime = null }: IncomeTaxHeaderProps) {
  return (
    <header className="bg-white border border-slate-200 rounded-2xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
          <p className="text-sm text-slate-500 mt-1">{subtitle}</p>
        </div>
        <IncomeTaxStatusBadge status={status} sessionTime={sessionTime} />
      </div>
    </header>
  );
}
