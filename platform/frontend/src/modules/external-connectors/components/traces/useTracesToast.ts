import { useCallback, useEffect, useRef, useState } from "react";
import { useTracesModuleContext } from "./TracesModuleContext";

export type TracesToastTone = "success" | "error";

export type TracesToastState = {
  id: number;
  tone: TracesToastTone;
  message: string;
  visible: boolean;
};

export function useTracesToast(autoHideMs = 5000) {
  const shared = useTracesModuleContext();
  const [toast, setToast] = useState<TracesToastState | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const removeTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (removeTimerRef.current) {
      window.clearTimeout(removeTimerRef.current);
      removeTimerRef.current = null;
    }
  }, []);

  const dismissToast = useCallback(() => {
    clearTimers();
    setToast((current) => (current ? { ...current, visible: false } : current));
    removeTimerRef.current = window.setTimeout(() => {
      setToast(null);
      removeTimerRef.current = null;
    }, 260);
  }, [clearTimers]);

  const showToast = useCallback(
    (tone: TracesToastTone, message: string) => {
      clearTimers();
      const id = Date.now();
      setToast({ id, tone, message, visible: false });
      window.setTimeout(() => {
        setToast((current) => (current && current.id === id ? { ...current, visible: true } : current));
      }, 10);
      hideTimerRef.current = window.setTimeout(() => {
        dismissToast();
      }, autoHideMs);
    },
    [autoHideMs, clearTimers, dismissToast],
  );

  const showSuccess = useCallback((message: string) => showToast("success", message), [showToast]);
  const showError = useCallback((message: string) => showToast("error", message), [showToast]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  if (shared) {
    return {
      toast: null,
      showSuccess: shared.showSuccess,
      showError: shared.showError,
      dismissToast,
    };
  }

  return { toast, showSuccess, showError, dismissToast };
}
