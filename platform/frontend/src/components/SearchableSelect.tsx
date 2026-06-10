import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Search } from "lucide-react";

type PrimitiveValue = string | number | null;

type SearchableSelectProps<T> = {
  options: T[];
  value: PrimitiveValue;
  onChange: (value: PrimitiveValue, option: T | null) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  getValue: (option: T) => string | number;
  getLabel: (option: T) => string;
  getSubLabel?: (option: T) => string | null | undefined;
  getSearchText?: (option: T) => string;
  groupBy?: (option: T) => string | null | undefined;
  showAllOption?: boolean;
  allOptionLabel?: string;
  allOptionSubLabel?: string;
  loading?: boolean;
  error?: string;
  disabled?: boolean;
  maxVisibleItems?: number;
  className?: string;
  triggerClassName?: string;
  menuClassName?: string;
  renderOptionMeta?: (option: T) => ReactNode;
};

function normalizeValue(value: PrimitiveValue): string {
  return value === null || value === undefined ? "" : String(value);
}

function includesSearch(text: string, query: string): boolean {
  return text.toLowerCase().includes(query.toLowerCase());
}

export default function SearchableSelect<T>({
  options,
  value,
  onChange,
  placeholder = "Select option",
  searchPlaceholder = "Search...",
  getValue,
  getLabel,
  getSubLabel,
  getSearchText,
  groupBy,
  showAllOption = false,
  allOptionLabel = "All",
  allOptionSubLabel,
  loading = false,
  error = "",
  disabled = false,
  maxVisibleItems = 8,
  className = "",
  triggerClassName = "",
  menuClassName = "",
  renderOptionMeta,
}: SearchableSelectProps<T>) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selectedValue = normalizeValue(value);
  const selectedOption = options.find((option) => normalizeValue(getValue(option)) === selectedValue) || null;
  const needsSearch = options.length > maxVisibleItems;

  useEffect(() => {
    if (!open) {
      setQuery("");
      return undefined;
    }

    if (needsSearch) {
      window.setTimeout(() => searchRef.current?.focus(), 0);
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [needsSearch, open]);

  const filteredOptions = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return options;
    return options.filter((option) => {
      const text = getSearchText?.(option) || [getLabel(option), getSubLabel?.(option) || ""].join(" ");
      return includesSearch(text, trimmed);
    });
  }, [getLabel, getSearchText, getSubLabel, options, query]);

  const groupedOptions = useMemo(() => {
    if (!groupBy) return [{ group: "", rows: filteredOptions }];
    const map = new Map<string, T[]>();
    for (const option of filteredOptions) {
      const group = groupBy(option) || "";
      map.set(group, [...(map.get(group) || []), option]);
    }
    return Array.from(map.entries()).map(([group, rows]) => ({ group, rows })).filter((item) => item.rows.length);
  }, [filteredOptions, groupBy]);

  const triggerLabel = selectedOption ? getLabel(selectedOption) : showAllOption && !selectedValue ? allOptionLabel : placeholder;
  const triggerSubLabel = selectedOption ? getSubLabel?.(selectedOption) : showAllOption && !selectedValue ? allOptionSubLabel : "";

  function selectOption(option: T | null) {
    onChange(option ? getValue(option) : null, option);
    setOpen(false);
  }

  return (
    <div ref={rootRef} className={`relative ${className}`.trim()}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        title={[triggerLabel, triggerSubLabel].filter(Boolean).join(" - ")}
        className={[
          "h-8 w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 text-left text-xs text-slate-700",
          "focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:opacity-50 disabled:cursor-not-allowed",
          "inline-flex items-center justify-between gap-2 hover:bg-slate-100 transition-colors",
          triggerClassName,
        ].join(" ")}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate">{loading ? "Loading..." : error ? "Unavailable" : triggerLabel}</span>
          {triggerSubLabel ? <span className="block truncate text-[10px] text-slate-400">{triggerSubLabel}</span> : null}
        </span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open ? (
        <div
          className={[
            "absolute right-0 left-0 z-50 mt-1 max-w-[calc(100vw-1rem)] rounded-lg border border-slate-200 bg-white shadow-lg",
            "overflow-hidden",
            menuClassName,
          ].join(" ")}
        >
          {needsSearch ? (
            <div className="border-b border-slate-100 p-2">
              <div className="flex h-8 items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2">
                <Search className="h-3.5 w-3.5 text-slate-400" />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={searchPlaceholder}
                  className="h-full min-w-0 flex-1 bg-transparent text-xs text-slate-700 outline-none placeholder:text-slate-400"
                />
              </div>
            </div>
          ) : null}

          <div className="max-h-[340px] overflow-y-auto py-1">
            {loading ? <div className="px-3 py-2 text-xs text-slate-400">Loading...</div> : null}
            {!loading && error ? <div className="px-3 py-2 text-xs text-rose-600">{error}</div> : null}
            {!loading && !error && showAllOption ? (
              <button
                type="button"
                onClick={() => selectOption(null)}
                className={[
                  "flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-slate-50",
                  !selectedValue ? "bg-primary-50 text-primary-700" : "text-slate-700",
                ].join(" ")}
              >
                <span className="flex h-4 w-4 items-center justify-center">
                  {!selectedValue ? <Check className="h-3.5 w-3.5" /> : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{allOptionLabel}</span>
                  {allOptionSubLabel ? <span className="block truncate text-[10px] text-slate-400">{allOptionSubLabel}</span> : null}
                </span>
              </button>
            ) : null}
            {!loading && !error && groupedOptions.length === 0 ? (
              <div className="px-3 py-2 text-xs text-slate-400">No results found</div>
            ) : null}
            {!loading && !error
              ? groupedOptions.map(({ group, rows }) => (
                  <div key={group || "ungrouped"}>
                    {group ? <div className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{group}</div> : null}
                    {rows.map((option) => {
                      const optionValue = normalizeValue(getValue(option));
                      const selected = optionValue === selectedValue;
                      const label = getLabel(option);
                      const subLabel = getSubLabel?.(option);
                      return (
                        <button
                          type="button"
                          key={optionValue}
                          onClick={() => selectOption(option)}
                          title={[label, subLabel].filter(Boolean).join(" - ")}
                          className={[
                            "flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-slate-50",
                            selected ? "bg-primary-50 text-primary-700" : "text-slate-700",
                          ].join(" ")}
                        >
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                            {selected ? <Check className="h-3.5 w-3.5" /> : null}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{label}</span>
                            {subLabel ? <span className="block truncate text-[10px] text-slate-400">{subLabel}</span> : null}
                          </span>
                          {renderOptionMeta?.(option)}
                        </button>
                      );
                    })}
                  </div>
                ))
              : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
