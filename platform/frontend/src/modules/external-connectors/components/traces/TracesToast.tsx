import { AlertCircle, CheckCircle2, X } from "lucide-react";
import type { TracesToastState } from "./useTracesToast";

type Props = {
  toast: TracesToastState | null;
  onClose: () => void;
};

export default function TracesToast({ toast, onClose }: Props) {
  if (!toast) return null;

  const success = toast.tone === "success";
  const toneClasses = success
    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
    : "border-rose-200 bg-rose-50 text-rose-800";
  const icon = success ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> : <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />;

  return (
    <div
      className={`fixed top-4 left-1/2 -translate-x-1/2 z-[80] transition-all duration-300 ${
        toast.visible ? "translate-y-0 opacity-100" : "-translate-y-6 opacity-0 pointer-events-none"
      }`}
    >
      <div className={`min-w-[320px] max-w-[560px] rounded-xl border shadow-lg px-4 py-3 ${toneClasses}`}>
        <div className="flex items-start gap-2">
          {icon}
          <p className="text-sm font-medium leading-5">{toast.message}</p>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded-md p-1 hover:bg-black/5"
            aria-label="Close notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
