import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";

type QuickOption = {
  label: string;
  value: string;
};

type DatePickerFieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  quickOptions?: QuickOption[];
};

type MonthCell = {
  iso: string;
  day: number;
  inMonth: boolean;
};

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parseIso(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [yearRaw, monthRaw, dayRaw] = value.split("-");
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  if (!year || !month || !day) return null;
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d;
}

function toIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatLabel(value: string): string {
  const parsed = parseIso(value);
  if (!parsed) return "Select date";
  return parsed.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function isOutsideRange(iso: string, min?: string, max?: string): boolean {
  if (min && iso < min) return true;
  if (max && iso > max) return true;
  return false;
}

function addMonths(anchor: Date, offset: number): Date {
  return new Date(anchor.getFullYear(), anchor.getMonth() + offset, 1);
}

function addYears(anchor: Date, offset: number): Date {
  return new Date(anchor.getFullYear() + offset, anchor.getMonth(), 1);
}

function buildMonthCells(anchor: Date): MonthCell[] {
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const first = new Date(year, month, 1);
  const mondayIndex = (first.getDay() + 6) % 7;
  const gridStart = new Date(year, month, 1 - mondayIndex);

  const cells: MonthCell[] = [];
  for (let i = 0; i < 42; i += 1) {
    const current = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    cells.push({
      iso: toIso(current),
      day: current.getDate(),
      inMonth: current.getMonth() === month,
    });
  }
  return cells;
}

function todayIso(): string {
  return toIso(new Date());
}

export default function DatePickerField({
  label,
  value,
  onChange,
  min,
  max,
  quickOptions = [],
}: DatePickerFieldProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [monthAnchor, setMonthAnchor] = useState<Date>(() => parseIso(value) ?? new Date());

  useEffect(() => {
    const next = parseIso(value);
    if (next) setMonthAnchor(new Date(next.getFullYear(), next.getMonth(), 1));
  }, [value]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onEscape);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onEscape);
    };
  }, [open]);

  const leftMonthLabel = useMemo(
    () => `${MONTH_NAMES[monthAnchor.getMonth()]} ${monthAnchor.getFullYear()}`,
    [monthAnchor]
  );
  const rightMonthAnchor = useMemo(() => addMonths(monthAnchor, 1), [monthAnchor]);
  const rightMonthLabel = useMemo(
    () => `${MONTH_NAMES[rightMonthAnchor.getMonth()]} ${rightMonthAnchor.getFullYear()}`,
    [rightMonthAnchor]
  );
  const leftCells = useMemo(() => buildMonthCells(monthAnchor), [monthAnchor]);
  const rightCells = useMemo(() => buildMonthCells(rightMonthAnchor), [rightMonthAnchor]);
  const yearOptions = useMemo(() => {
    const minYear = (min ? parseIso(min)?.getFullYear() : undefined) ?? monthAnchor.getFullYear() - 25;
    const maxYear = (max ? parseIso(max)?.getFullYear() : undefined) ?? monthAnchor.getFullYear() + 25;
    const floorYear = Math.min(minYear, monthAnchor.getFullYear() - 25);
    const ceilYear = Math.max(maxYear, monthAnchor.getFullYear() + 25);
    const years: number[] = [];
    for (let y = ceilYear; y >= floorYear; y -= 1) {
      years.push(y);
    }
    return years;
  }, [min, max, monthAnchor]);

  return (
    <div ref={rootRef} className="relative">
      <label className="block text-[10px] font-medium text-slate-500 mb-1">{label}</label>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="h-9 min-w-[170px] px-3 rounded-lg border border-slate-200 text-xs bg-white flex items-center justify-between gap-2 hover:border-slate-300 transition"
      >
        <span className="text-slate-700">{formatLabel(value)}</span>
        <CalendarDays className="w-3.5 h-3.5 text-slate-500" />
      </button>

      {open ? (
        <div className="absolute left-0 top-[calc(100%+6px)] z-30 w-[292px] sm:w-[596px] rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
          <div className="flex items-center justify-between mb-2">
            <button
              type="button"
              onClick={() => setMonthAnchor((prev) => addYears(prev, -1))}
              className="h-7 w-7 rounded-md border border-slate-200 flex items-center justify-center hover:bg-slate-50"
              aria-label="Previous year"
            >
              <ChevronLeft className="w-3.5 h-3.5 text-slate-600" />
            </button>
            <div className="flex items-center gap-1.5">
              <select
                value={monthAnchor.getMonth()}
                onChange={(event) => {
                  const nextMonth = Number(event.target.value);
                  setMonthAnchor((prev) => new Date(prev.getFullYear(), nextMonth, 1));
                }}
                className="h-7 rounded-md border border-slate-200 px-1.5 text-[11px] text-slate-700 bg-white"
                aria-label="Month"
              >
                {MONTH_NAMES.map((name, idx) => (
                  <option key={name} value={idx}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                value={monthAnchor.getFullYear()}
                onChange={(event) => {
                  const nextYear = Number(event.target.value);
                  setMonthAnchor((prev) => new Date(nextYear, prev.getMonth(), 1));
                }}
                className="h-7 rounded-md border border-slate-200 px-1.5 text-[11px] text-slate-700 bg-white"
                aria-label="Year"
              >
                {yearOptions.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => setMonthAnchor((prev) => addYears(prev, 1))}
              className="h-7 w-7 rounded-md border border-slate-200 flex items-center justify-center hover:bg-slate-50"
              aria-label="Next year"
            >
              <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
            </button>
          </div>

          <div className="flex items-center justify-between mb-3">
            <button
              type="button"
              onClick={() => setMonthAnchor((prev) => addMonths(prev, -1))}
              className="h-7 px-2 rounded-md border border-slate-200 text-[11px] text-slate-600 hover:bg-slate-50"
            >
              Prev month
            </button>
            <div className="text-[11px] font-semibold text-slate-600">{leftMonthLabel} - {rightMonthLabel}</div>
            <button
              type="button"
              onClick={() => setMonthAnchor((prev) => addMonths(prev, 1))}
              className="h-7 px-2 rounded-md border border-slate-200 text-[11px] text-slate-600 hover:bg-slate-50"
            >
              Next month
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[{ label: leftMonthLabel, cells: leftCells }, { label: rightMonthLabel, cells: rightCells }].map((month) => (
              <div key={month.label}>
                <div className="text-[11px] font-semibold text-slate-600 text-center mb-2">{month.label}</div>
                <div className="grid grid-cols-7 gap-1 mb-1">
                  {WEEKDAYS.map((day) => (
                    <div
                      key={`${month.label}_${day}`}
                      className="h-7 text-[10px] uppercase tracking-wide text-slate-400 flex items-center justify-center"
                    >
                      {day}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {month.cells.map((cell) => {
                    const disabled = isOutsideRange(cell.iso, min, max);
                    const selected = value === cell.iso;
                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          onChange(cell.iso);
                          setOpen(false);
                        }}
                        className={[
                          "h-8 rounded-md text-xs font-medium transition",
                          cell.inMonth ? "text-slate-700" : "text-slate-300",
                          selected ? "bg-primary-600 text-white hover:bg-primary-700" : "hover:bg-slate-100",
                          disabled ? "opacity-35 cursor-not-allowed hover:bg-transparent" : "",
                        ].join(" ")}
                      >
                        {cell.day}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const next = todayIso();
                if (!isOutsideRange(next, min, max)) {
                  onChange(next);
                  setOpen(false);
                }
              }}
              className="h-7 px-2 rounded-md border border-slate-200 text-[11px] text-slate-600 hover:bg-slate-50"
            >
              Today
            </button>
            {quickOptions.map((option) => {
              const disabled = isOutsideRange(option.value, min, max);
              return (
                <button
                  key={option.label}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                  className="h-7 px-2 rounded-md border border-slate-200 text-[11px] text-slate-600 hover:bg-slate-50 disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
