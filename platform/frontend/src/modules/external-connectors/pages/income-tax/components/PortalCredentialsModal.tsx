type PortalCredentialsModalProps = {
  open: boolean;
  title?: string;
  portalUserId: string;
  portalPassword: string;
  loading?: boolean;
  error?: string;
  onPortalUserIdChange: (value: string) => void;
  onPortalPasswordChange: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void | Promise<void>;
};

export default function PortalCredentialsModal({
  open,
  title = "Portal Credentials",
  portalUserId,
  portalPassword,
  loading = false,
  error = "",
  onPortalUserIdChange,
  onPortalPasswordChange,
  onClose,
  onSubmit,
}: PortalCredentialsModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-xl">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          <p className="text-sm text-slate-500 mt-1">Credentials are used only for the active automation request.</p>
        </div>
        <div className="px-5 py-4 space-y-3">
          <label className="block space-y-1">
            <span className="text-sm text-slate-700">Portal User ID</span>
            <input
              type="text"
              value={portalUserId}
              onChange={(event) => onPortalUserIdChange(event.target.value)}
              className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm"
              disabled={loading}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-sm text-slate-700">Portal Password</span>
            <input
              type="password"
              value={portalPassword}
              onChange={(event) => onPortalPasswordChange(event.target.value)}
              className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm"
              disabled={loading}
            />
          </label>
          {error ? <p className="text-sm text-red-600">{error}</p> : null}
        </div>
        <div className="px-5 py-4 border-t border-slate-200 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={loading} className="h-10 px-4 rounded-lg border border-slate-300 text-slate-700 disabled:opacity-60">
            Cancel
          </button>
          <button type="button" onClick={onSubmit} disabled={loading} className="h-10 px-4 rounded-lg bg-blue-600 text-white disabled:opacity-60">
            {loading ? "Submitting..." : "Continue"}
          </button>
        </div>
      </div>
    </div>
  );
}
