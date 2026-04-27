// @ts-nocheck
import { useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';

type Props = {
  onExportCsv: () => void | Promise<void>;
  onExportExcel: () => void | Promise<void>;
  disabled?: boolean;
};

export default function ExportButtons({ onExportCsv, onExportExcel, disabled = false }: Props) {
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => void | Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const isDisabled = disabled || busy;

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={() => run(onExportCsv)}
        disabled={isDisabled}
        className="h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 transition disabled:opacity-50 flex items-center gap-1.5"
      >
        <Download className="w-3.5 h-3.5" />
        CSV
      </button>
      <button
        onClick={() => run(onExportExcel)}
        disabled={isDisabled}
        className="h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 transition disabled:opacity-50 flex items-center gap-1.5"
      >
        <FileSpreadsheet className="w-3.5 h-3.5" />
        Excel
      </button>
    </div>
  );
}


