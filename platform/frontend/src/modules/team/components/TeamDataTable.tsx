import type { ReactNode } from "react";

import { cn } from "../../../lib/utils";
import { TeamEmptyState, TeamLoadingState } from "./TeamScaffold";

type TeamDataTableColumn<T> = {
  key: string;
  header: ReactNode;
  className?: string;
  render: (row: T, index: number) => ReactNode;
};

type TeamDataTableProps<T> = {
  columns: TeamDataTableColumn<T>[];
  rows: T[];
  emptyMessage?: string;
  loading?: boolean;
  loadingMessage?: string;
  rowKey?: (row: T, index: number) => string | number;
  className?: string;
};

export default function TeamDataTable<T>({
  columns,
  rows,
  emptyMessage = "No records available.",
  loading = false,
  loadingMessage = "Loading records...",
  rowKey,
  className,
}: TeamDataTableProps<T>) {
  if (loading) {
    return <TeamLoadingState message={loadingMessage} />;
  }

  if (!rows.length) {
    return <TeamEmptyState message={emptyMessage} />;
  }

  return (
    <div className={cn("overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm", className)}>
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50">
            <tr>
              {columns.map((column) => (
                <th key={column.key} className={cn("px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-600", column.className)}>
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {rows.map((row, index) => (
              <tr key={rowKey ? rowKey(row, index) : index} className="align-top transition-colors hover:bg-slate-50">
                {columns.map((column) => (
                  <td key={column.key} className={cn("px-4 py-3 text-sm text-slate-700", column.className)}>
                    {column.render(row, index)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
