import type { ReactNode } from "react";

export type TableColumn<T> = {
  key: string;
  header: string;
  className?: string;
  render: (row: T) => ReactNode;
};

type SimpleTableProps<T> = {
  columns: TableColumn<T>[];
  rows: T[];
  emptyMessage?: string;
};

export default function SimpleTable<T>({ columns, rows, emptyMessage = "No records found." }: SimpleTableProps<T>) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              {columns.map((column) => (
                <th key={column.key} className={`px-4 py-3 text-left font-semibold ${column.className || ""}`}>
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-5 text-sm text-slate-500">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              rows.map((row, idx) => (
                <tr key={idx} className="border-t border-slate-100 transition-colors hover:bg-slate-50/70">
                  {columns.map((column) => (
                    <td key={column.key} className={`px-4 py-3.5 text-slate-700 ${column.className || ""}`}>
                      {column.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
