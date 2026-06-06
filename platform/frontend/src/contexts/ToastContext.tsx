import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from "react";
import { CheckCircle2, Info, TriangleAlert, X } from "lucide-react";

import { cn } from "../lib/utils";

type ToastType = "success" | "error" | "warning" | "info";

type ToastItem = {
  id: number;
  message: string;
  type: ToastType;
};

type ToastContextShape = {
  showToast: (message: string, type?: ToastType, durationMs?: number) => void;
  success: (message: string, durationMs?: number) => void;
  error: (message: string, durationMs?: number) => void;
  warning: (message: string, durationMs?: number) => void;
  info: (message: string, durationMs?: number) => void;
};

const ToastContext = createContext<ToastContextShape | null>(null);

const DEFAULT_DURATION_MS = 2600;
const KYC_ACTION_RE = /\sOpen (Review (?:vendor|customer) KYC): (\/module\/kyc\/(?:vendors|customers)\?[^\s]+)\s*$/i;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const idRef = useRef(1);
  const timeoutMapRef = useRef<Map<number, number>>(new Map());

  const removeToast = useCallback((id: number) => {
    const timeoutId = timeoutMapRef.current.get(id);
    if (timeoutId) {
      window.clearTimeout(timeoutId);
      timeoutMapRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  useEffect(() => {
    return () => {
      for (const timeoutId of timeoutMapRef.current.values()) {
        window.clearTimeout(timeoutId);
      }
      timeoutMapRef.current.clear();
    };
  }, []);

  const showToast = useCallback(
    (message: string, type: ToastType = "info", durationMs = DEFAULT_DURATION_MS) => {
      if (!message) return;
      const id = idRef.current++;
      setToasts((prev) => [...prev, { id, message, type }]);
      const timeoutId = window.setTimeout(() => removeToast(id), durationMs);
      timeoutMapRef.current.set(id, timeoutId);
    },
    [removeToast]
  );

  const value = useMemo<ToastContextShape>(
    () => ({
      showToast,
      success: (message: string, durationMs?: number) => showToast(message, "success", durationMs),
      error: (message: string, durationMs?: number) => showToast(message, "error", durationMs),
      warning: (message: string, durationMs?: number) => showToast(message, "warning", durationMs),
      info: (message: string, durationMs?: number) => showToast(message, "info", durationMs)
    }),
    [showToast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed top-4 right-4 z-[120] space-y-2">
        {toasts.map((toast) => (
          <ToastCard key={toast.id} toast={toast} onClose={removeToast} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastCard({ toast, onClose }: { toast: ToastItem; onClose: (id: number) => void }) {
  const actionMatch = toast.message.match(KYC_ACTION_RE);
  const message = actionMatch ? toast.message.slice(0, actionMatch.index ?? toast.message.length).trim() : toast.message;
  const actionLabel = actionMatch?.[1];
  const actionHref = actionMatch?.[2];
  const icon =
    toast.type === "success" ? (
      <CheckCircle2 className="w-4 h-4" />
    ) : toast.type === "warning" ? (
      <TriangleAlert className="w-4 h-4" />
    ) : toast.type === "error" ? (
      <TriangleAlert className="w-4 h-4" />
    ) : (
      <Info className="w-4 h-4" />
    );

  return (
    <div
      className={cn(
        "pointer-events-auto min-w-[260px] max-w-[380px] rounded-xl border px-3 py-2.5 shadow-lg animate-fade-up",
        toast.type === "success" && "border-emerald-200 bg-emerald-50 text-emerald-800",
        toast.type === "warning" && "border-amber-200 bg-amber-50 text-amber-800",
        toast.type === "error" && "border-red-200 bg-red-50 text-red-800",
        toast.type === "info" && "border-slate-200 bg-white text-slate-700"
      )}
      role="status"
      aria-live="polite"
    >
      <div className="flex items-start gap-2">
        <div className="mt-0.5">{icon}</div>
        <div className="flex-1">
          <p className="text-xs leading-relaxed">{message}</p>
          {actionLabel && actionHref ? (
            <a
              href={actionHref}
              className="mt-2 inline-flex rounded-md border border-current/20 bg-white/60 px-2 py-1 text-[11px] font-semibold hover:bg-white"
            >
              {actionLabel}
            </a>
          ) : null}
        </div>
        <button
          onClick={() => onClose(toast.id)}
          className="rounded-md p-0.5 text-current/70 hover:text-current hover:bg-black/5"
          aria-label="Dismiss notification"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error("useToast must be used inside ToastProvider");
  }
  return context;
}
