type IncomeTaxConfirmDialogProps = {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  loading?: boolean;
  intent?: "primary" | "danger";
  onCancel: () => void;
  onConfirm: () => void;
};

export default function IncomeTaxConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  loading = false,
  intent = "danger",
  onCancel,
  onConfirm,
}: IncomeTaxConfirmDialogProps) {
  if (!open) return null;
  const confirmButtonClass = intent === "primary"
    ? "h-10 px-4 rounded-lg bg-blue-600 text-white"
    : "h-10 px-4 rounded-lg bg-rose-600 text-white";
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl p-5">
        <h3 className="text-base font-semibold text-slate-900">{title}</h3>
        <p className="mt-2 text-sm text-slate-600">{description}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} disabled={loading} className="h-10 px-4 rounded-lg border border-slate-300 text-slate-700 disabled:opacity-60">
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={loading} className={`${confirmButtonClass} disabled:opacity-70 inline-flex items-center gap-2`}>
            {loading ? <span className="inline-block h-4 w-4 rounded-full border-2 border-white/40 border-t-white animate-spin" aria-hidden="true" /> : null}
            {loading ? "Processing..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
