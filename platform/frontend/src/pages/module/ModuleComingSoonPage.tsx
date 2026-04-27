import { Clock3 } from "lucide-react";

export default function ModuleComingSoonPage({ moduleLabel }: { moduleLabel: string }) {
  return (
    <div className="h-full min-h-[420px] bg-white rounded-xl border border-slate-200 flex items-center justify-center p-6">
      <div className="text-center max-w-xl">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 text-white flex items-center justify-center mb-4">
          <Clock3 className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-bold text-slate-900">{moduleLabel}</h1>
        <p className="text-sm text-slate-500 mt-2">{moduleLabel} module is coming soon.</p>
      </div>
    </div>
  );
}
