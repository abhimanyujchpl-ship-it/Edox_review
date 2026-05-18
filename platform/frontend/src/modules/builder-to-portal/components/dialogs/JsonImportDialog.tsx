import { useState } from "react";

type JsonImportDialogProps = {
  title: string;
  open: boolean;
  onClose: () => void;
  onImport: (jsonText: string) => Promise<void>;
};

export default function JsonImportDialog({ title, open, onClose, onImport }: JsonImportDialogProps) {
  const [jsonText, setJsonText] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl shadow-slate-900/20">
        <h3 className="text-lg font-semibold text-slate-900">{title}</h3>
        <p className="mt-1 text-sm text-slate-500">Paste exported JSON definition and import.</p>

        <textarea
          value={jsonText}
          onChange={(event) => setJsonText(event.target.value)}
          className="mt-4 min-h-[280px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100"
          placeholder='{"workflow":{},"steps":[]}'
        />

        {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 transition hover:bg-slate-50"
            disabled={working}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={async () => {
              setWorking(true);
              setError(null);
              try {
                await onImport(jsonText);
                setJsonText("");
                onClose();
              } catch (importError) {
                setError(importError instanceof Error ? importError.message : "Import failed");
              } finally {
                setWorking(false);
              }
            }}
            className="h-10 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
            disabled={working}
          >
            {working ? "Importing..." : "Import"}
          </button>
        </div>
      </div>
    </div>
  );
}
