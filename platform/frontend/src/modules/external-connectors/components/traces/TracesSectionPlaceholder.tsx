import { useTracesSessionStatus } from "./useTracesSessionStatus";
import { useSelectedCompanyId } from "./useSelectedCompanyId";

type Props = {
  title: string;
  description: string;
};

export default function TracesSectionPlaceholder({ title, description }: Props) {
  const currentEntityId = useSelectedCompanyId();
  const { isTraceActive } = useTracesSessionStatus(currentEntityId);

  return (
    <section className="h-full bg-white border border-slate-200 rounded-2xl p-5">
      <div className="flex items-start justify-between gap-3">
        <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
        <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${isTraceActive ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}`}>
          {isTraceActive ? "Active" : "Inactive"}
        </span>
      </div>
      <p className="text-sm text-slate-500 mt-1">{description}</p>
      <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-500">
        Secondary submodule workspace reserved for future implementation.
      </div>
    </section>
  );
}
