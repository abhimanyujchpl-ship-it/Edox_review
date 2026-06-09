import { useRef } from "react";

type SalaryStructureEmptyStateProps = {
  onCreate: () => void;
  onImport?: (file: File) => void;
  readOnly?: boolean;
};

export default function SalaryStructureEmptyState({ onCreate, onImport, readOnly = false }: SalaryStructureEmptyStateProps) {
  const importInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center shadow-sm">
      <div className="mx-auto mb-4 h-12 w-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center text-sm font-semibold">
        SS
      </div>
      <h3 className="text-base font-semibold text-slate-900">No salary structures configured</h3>
      <p className="mt-2 text-sm text-slate-600">
        No salary structures are configured for this entity. Create a salary structure to continue payroll setup.
      </p>
      {!readOnly && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          {onImport ? (
            <>
              <input
                ref={importInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) onImport(file);
                  event.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Import
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={onCreate}
            className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Create Salary Structure
          </button>
        </div>
      )}
    </div>
  );
}
