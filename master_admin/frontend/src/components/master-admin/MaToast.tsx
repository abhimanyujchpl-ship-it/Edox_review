import { createContext, ReactNode, useContext, useMemo, useState } from "react";

const ToastContext = createContext<{ show: (msg: string, type?: "success" | "error" | "info") => void } | null>(null);

type Toast = { id: number; msg: string; type: "success" | "error" | "info" };

export function MaToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const show = (msg: string, type: "success" | "error" | "info" = "info") => {
    const id = Date.now() + Math.floor(Math.random() * 999);
    setItems((prev) => [...prev, { id, msg, type }]);
    window.setTimeout(() => setItems((prev) => prev.filter((i) => i.id !== id)), 2600);
  };
  const value = useMemo(() => ({ show }), []);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="ma-toast-wrap">
        {items.map((item) => (
          <div key={item.id} className={`ma-toast ${item.type}`}>
            {item.msg}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useMaToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useMaToast must be used within MaToastProvider");
  return ctx;
}
