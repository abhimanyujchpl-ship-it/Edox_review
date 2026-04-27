// @ts-nocheck
import type { ReactNode } from "react";

export { useToast } from "../../../../contexts/ToastContext";

export function ToastProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

