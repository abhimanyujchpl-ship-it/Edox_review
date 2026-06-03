type SalaryStructureEmptyStateProps = {
  onCreate: () => void;
  readOnly?: boolean;
};

export default function SalaryStructureEmptyState({ onCreate, readOnly = false }: SalaryStructureEmptyStateProps) {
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
        <button
          type="button"
          onClick={onCreate}
          className="mt-5 h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
        >
          Create Salary Structure
        </button>
      )}
    </div>
  );
}
