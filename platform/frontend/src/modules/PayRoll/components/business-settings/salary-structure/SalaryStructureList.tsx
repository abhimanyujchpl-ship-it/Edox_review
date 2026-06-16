import { useRef } from "react";
import { Trash2 } from "lucide-react";

import {
  EMPLOYEE_CATEGORY_OPTIONS,
  SALARY_FREQUENCY_OPTIONS,
  type SalaryStructureRecord,
} from "../../../types/salaryStructure";
import { PayrollTablePagination, usePayrollPagination } from "../../PayrollTablePagination";
import SalaryStructureEmptyState from "./SalaryStructureEmptyState";

type SalaryStructureListProps = {
  structures: SalaryStructureRecord[];
  loading: boolean;
  readOnly?: boolean;
  onCreate: () => void;
  onView: (record: SalaryStructureRecord) => void;
  onEdit: (record: SalaryStructureRecord) => void;
  onDuplicate: (record: SalaryStructureRecord) => void;
  onSetDefault: (record: SalaryStructureRecord) => void;
  onDelete: (record: SalaryStructureRecord) => void;
  onImport: (file: File) => void;
  onExportList: () => void;
  onExportComponents: () => void;
};

function optionLabel<T extends string>(options: Array<{ value: T; label: string }>, value?: T | null): string {
  return options.find((option) => option.value === value)?.label || "-";
}

function formatMonth(value?: string | null): string {
  if (!value) return "-";
  const [year, month] = value.split("-");
  const date = new Date(Number(year), Number(month) - 1, 1);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

export default function SalaryStructureList({
  structures,
  loading,
  readOnly = false,
  onCreate,
  onView,
  onEdit,
  onDuplicate,
  onSetDefault,
  onDelete,
  onImport,
  onExportList,
  onExportComponents,
}: SalaryStructureListProps) {
  const tablePagination = usePayrollPagination(structures);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <p className="text-sm font-medium text-slate-700">Loading salary structures...</p>
      </div>
    );
  }

  if (!structures.length) {
    return <SalaryStructureEmptyState onCreate={onCreate} onImport={onImport} readOnly={readOnly} />;
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="payroll-form-toolbar flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <div>
          <p className="text-sm font-semibold text-slate-900">Configured Salary Structures</p>
          <p className="text-xs text-slate-500">Entity-wise structure masters. No salary calculation is performed here.</p>
        </div>
        {!readOnly && (
          <div className="flex flex-wrap items-center justify-end gap-2">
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
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Import
            </button>
            <button
              type="button"
              onClick={onExportList}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Export List
            </button>
            <button
              type="button"
              onClick={onExportComponents}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Export Components
            </button>
            <button
              type="button"
              onClick={onCreate}
              className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Add Salary Structure
            </button>
          </div>
        )}
      </div>

      <div className="payroll-table-scroll overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-100 text-left">
          <thead className="bg-slate-50">
            <tr>
              {["Structure", "Basis", "Employee Type", "Effective From", "Default", "Status", "Actions"].map((header) => (
                <th key={header} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {tablePagination.pageRows.map((record) => (
              <tr key={record.id} className="align-top">
                <td className="px-4 py-3">
                  <p className="text-xs font-semibold text-slate-900">{record.structure_name || "Untitled Structure"}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">{record.structure_code || "NO_CODE"}</p>
                </td>
                <td className="px-4 py-3 text-xs text-slate-600">
                  {optionLabel(SALARY_FREQUENCY_OPTIONS, record.salary_frequency)}
                </td>
                <td className="px-4 py-3 text-xs text-slate-600">
                  {optionLabel(EMPLOYEE_CATEGORY_OPTIONS, record.employee_category)}
                </td>
                <td className="px-4 py-3 text-xs text-slate-600">{formatMonth(record.effective_from_month)}</td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      record.is_default ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {record.is_default ? "Default" : "Not Default"}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-col gap-1">
                    <span
                      className={`w-fit rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        record.setup_status === "completed" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      {record.setup_status === "completed" ? "Completed" : "Draft"}
                    </span>
                    <span className="text-[10px] text-slate-500">{record.is_active ? "Active" : "Inactive"}</span>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => onView(record)}
                      className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      View
                    </button>
                    {!readOnly && (
                      <>
                        <button
                          type="button"
                          onClick={() => onEdit(record)}
                          className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicate(record)}
                          className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Duplicate
                        </button>
                        {!record.is_default && record.is_active && (
                          <button
                            type="button"
                            onClick={() => onSetDefault(record)}
                            className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Set Default
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDelete(record)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50"
                          title="Delete salary structure"
                          aria-label="Delete salary structure"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PayrollTablePagination pagination={tablePagination} />
    </div>
  );
}
