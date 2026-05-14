import { Globe2 } from "lucide-react";

export default function ClientIntranetPage() {
  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center gap-2">
        <Globe2 className="w-5 h-5 text-slate-700" />
        <h1 className="text-xl font-bold text-slate-900">Client Intranet</h1>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="text-xs text-slate-500">Connector Status</div>
        <div className="mt-2 text-sm font-semibold text-slate-800">
          Client intranet connector setup will be available soon.
        </div>
      </div>
    </div>
  );
}
