type IncomeTaxTableProps = {
  headers: string[];
  rows: Array<Record<string, string | number | null | undefined>>;
};

export default function IncomeTaxTable({ headers, rows }: IncomeTaxTableProps) {
  const keys = headers.map((header) => header.toLowerCase().replace(/\s+/g, "_"));
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            {headers.map((header) => (
              <th key={header} className="text-left px-3 py-2 font-medium whitespace-nowrap">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td className="px-3 py-8 text-center text-slate-500" colSpan={headers.length}>
                No records found.
              </td>
            </tr>
          ) : (
            rows.map((row, rowIndex) => (
              <tr key={`${rowIndex}-${headers.length}`} className="border-t border-slate-100">
                {keys.map((key) => (
                  <td key={`${rowIndex}-${key}`} className="px-3 py-2 text-slate-700">
                    {String(row[key] ?? "-")}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

