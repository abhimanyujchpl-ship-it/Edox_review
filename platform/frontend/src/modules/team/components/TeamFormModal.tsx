import type { ReactNode } from "react";
import { X } from "lucide-react";

type TeamFormModalProps = {
  open: boolean;
  title: string;
  description?: string;
  mode?: "modal" | "drawer";
  footer?: ReactNode;
  onClose: () => void;
  children: ReactNode;
};

export function TeamFormDrawer(props: Omit<TeamFormModalProps, "mode">) {
  return <TeamFormModal {...props} mode="drawer" />;
}

export default function TeamFormModal({
  open,
  title,
  description,
  mode = "modal",
  footer = null,
  onClose,
  children,
}: TeamFormModalProps) {
  if (!open) return null;

  const isDrawer = mode === "drawer";

  return (
    <div className="fixed inset-0 z-[140] bg-slate-900/45 p-4">
      <button type="button" className="absolute inset-0 cursor-default" onClick={onClose} aria-label="Close TEAM form" />
      <div className={`relative mx-auto flex h-full ${isDrawer ? "max-w-6xl items-stretch justify-end" : "max-w-2xl items-center justify-center"}`}>
        <div className={`relative flex w-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl ${isDrawer ? "max-w-2xl" : "max-h-[calc(100vh-2rem)]"}`}>
          <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">{title}</h3>
              {description ? <p className="mt-1 text-sm text-slate-500">{description}</p> : null}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className={`overflow-y-auto px-5 py-5 ${isDrawer ? "flex-1" : ""}`}>{children}</div>
          {footer ? <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 px-5 py-4">{footer}</div> : null}
        </div>
      </div>
    </div>
  );
}
