type ItrYearSelectorProps = {
  years: string[];
  selectedYear: string;
  onChange: (year: string) => void;
  loading?: boolean;
};

export default function ItrYearSelector({ years, selectedYear, onChange, loading = false }: ItrYearSelectorProps) {
  return (
    <label className="block space-y-2">
      <span className="text-sm font-medium text-slate-700">Assessment Year</span>
      <select
        value={selectedYear}
        onChange={(event) => onChange(event.target.value)}
        disabled={loading}
        className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 bg-white disabled:opacity-60"
      >
        <option value="">Select assessment year</option>
        {years.map((year) => (
          <option key={year} value={year}>
            {year}
          </option>
        ))}
      </select>
    </label>
  );
}

