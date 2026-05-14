import { ShieldCheck } from "lucide-react";

export default function GstPortalPage() {
  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-start gap-2.5">
        <ShieldCheck className="w-5 h-5 text-slate-700 mt-0.5" />
        <div>
          <h1 className="text-xl font-bold text-slate-900">GST Portal</h1>
          <p className="text-sm text-slate-500">GST connector setup will be available soon.</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="text-xs text-slate-500">Connector Status</div>
        <div className="mt-2 text-sm font-semibold text-slate-800">GST connector setup will be available soon.</div>
      </div>
    </div>
  );
}
