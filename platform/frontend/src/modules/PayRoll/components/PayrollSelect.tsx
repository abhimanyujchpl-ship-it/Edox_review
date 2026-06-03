import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, WalletCards } from "lucide-react";

import { cn } from "../../../lib/utils";

export type PayrollSelectOption = {
  value: string | number;
  label: string;
  secondary?: string;
  note?: string;
  disabled?: boolean;
};

type PayrollSelectProps = {
  id?: string;
  value: string | number;
  options: PayrollSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  loading?: boolean;
  emptyText?: string;
  icon?: ReactNode;
  className?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  onChange: (value: string) => void;
};

type PayrollMultiSelectProps = {
  value: string[];
  options: PayrollSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  loading?: boolean;
  emptyText?: string;
  selectionMode?: "single" | "multiple";
  className?: string;
  onChange: (value: string[]) => void;
};

function optionValue(option: PayrollSelectOption): string {
  return String(option.value);
}

function splitOptionLabel(option?: PayrollSelectOption | null) {
  if (!option) return { primary: "", secondary: "" };
  if (option.secondary) return { primary: option.label, secondary: option.secondary };
  if (option.note) return { primary: option.label, secondary: option.note };
  const [primary, ...rest] = option.label.split(" - ");
  return {
    primary: primary || option.label,
    secondary: rest.join(" - "),
  };
}

function useDropdownClose(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: MouseEvent | TouchEvent) {
      if (!ref.current || ref.current.contains(event.target as Node)) return;
      onClose();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, open]);

  return ref;
}

function OptionText({ option, fallback }: { option?: PayrollSelectOption | null; fallback: string }) {
  const { primary, secondary } = splitOptionLabel(option);
  return (
    <span className="payroll-select-value">
      <span>{primary || fallback}</span>
      {secondary ? <small>{secondary}</small> : null}
    </span>
  );
}

export function toPayrollSelectOptions<T extends { value: string | number; label: string; note?: string; disabled?: boolean; secondary?: string }>(
  options: readonly T[],
): PayrollSelectOption[] {
  return options.map((option) => ({
    value: option.value,
    label: option.label,
    secondary: option.secondary,
    note: option.note,
    disabled: option.disabled,
  }));
}

export function PayrollSelect({
  id,
  value,
  options,
  placeholder = "Select",
  disabled,
  loading,
  emptyText = "No options found.",
  icon,
  className,
  searchable,
  searchPlaceholder = "Search options",
  onChange,
}: PayrollSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const currentValue = value === null || value === undefined ? "" : String(value);
  const selectedOption = options.find((option) => optionValue(option) === currentValue) || null;
  const close = () => setOpen(false);
  const ref = useDropdownClose(open, close);
  const shouldShowSearch = Boolean(searchable) && options.length > 0;
  const filteredOptions = useMemo(() => {
    const token = query.trim().toLowerCase();
    if (!shouldShowSearch || !token) return options;
    return options.filter((option) => {
      const haystack = [option.label, option.secondary, option.note, option.value].join(" ").toLowerCase();
      return haystack.includes(token);
    });
  }, [options, query, shouldShowSearch]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  function selectValue(nextValue: string) {
    if (disabled || loading) return;
    onChange(nextValue);
    close();
  }

  return (
    <div ref={ref} className={cn("payroll-select", className, open && "payroll-select--open", disabled && "payroll-select--disabled")}>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="payroll-select-control"
        onClick={() => !disabled && setOpen((current) => !current)}
      >
        <span className="payroll-select-icon">{icon || <WalletCards size={22} />}</span>
        <OptionText option={selectedOption} fallback={loading ? "Loading..." : placeholder} />
        <ChevronDown className="payroll-select-chevron" size={22} />
      </button>

      {open ? (
        <div className="payroll-select-panel" role="listbox">
          {shouldShowSearch ? (
            <div className="payroll-select-search">
              <input
                type="search"
                value={query}
                placeholder={searchPlaceholder}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
          ) : null}
          {loading ? (
            <p className="payroll-select-empty">Loading options...</p>
          ) : filteredOptions.length ? (
            filteredOptions.map((option) => {
              const isSelected = optionValue(option) === currentValue;
              const { primary, secondary } = splitOptionLabel(option);
              return (
                <button
                  key={optionValue(option)}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={option.disabled}
                  className={cn("payroll-select-option", isSelected && "payroll-select-option--selected")}
                  onClick={() => !option.disabled && selectValue(optionValue(option))}
                >
                  <span className="payroll-select-option-icon">{icon || <WalletCards size={20} />}</span>
                  <span className="payroll-select-option-copy">
                    <span>{primary}</span>
                    {secondary ? <small>{secondary}</small> : null}
                  </span>
                  {isSelected ? (
                    <span className="payroll-select-check">
                      <Check size={18} />
                    </span>
                  ) : null}
                </button>
              );
            })
          ) : (
            <p className="payroll-select-empty">{query.trim() ? "No matching options found." : emptyText}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function PayrollMultiSelect({
  value,
  options,
  placeholder = "Select",
  disabled,
  loading,
  emptyText = "No options found.",
  selectionMode = "multiple",
  className,
  onChange,
}: PayrollMultiSelectProps) {
  const [open, setOpen] = useState(false);
  const selectedSet = useMemo(() => new Set(value.map(String)), [value]);
  const selectedOptions = options.filter((option) => selectedSet.has(optionValue(option)));
  const selectableOptions = options.filter((option) => !option.disabled);
  const close = () => setOpen(false);
  const ref = useDropdownClose(open, close);

  const controlOption = selectedOptions.length === 1
    ? selectedOptions[0]
    : selectedOptions.length
      ? {
          value: "__selected__",
          label: `${selectedOptions.length} selected`,
          secondary: selectedOptions.slice(0, 2).map((option) => option.label).join(", "),
        }
      : null;

  function setSelected(nextValues: string[]) {
    if (selectionMode === "single") {
      onChange(nextValues.slice(-1));
      close();
      return;
    }
    onChange(Array.from(new Set(nextValues)));
  }

  function toggleValue(nextValue: string) {
    if (disabled || loading) return;
    if (selectedSet.has(nextValue)) {
      setSelected(value.filter((item) => String(item) !== nextValue));
      return;
    }
    setSelected([...value, nextValue]);
  }

  function selectAll() {
    if (disabled || loading) return;
    setSelected(selectableOptions.map(optionValue));
  }

  function clearAll() {
    if (disabled || loading) return;
    onChange([]);
  }

  return (
    <div ref={ref} className={cn("payroll-select payroll-select--multi", className, open && "payroll-select--open", disabled && "payroll-select--disabled")}>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="payroll-select-control"
        onClick={() => !disabled && setOpen((current) => !current)}
      >
        <span className="payroll-select-icon"><WalletCards size={22} /></span>
        <OptionText option={controlOption} fallback={loading ? "Loading..." : placeholder} />
        <ChevronDown className="payroll-select-chevron" size={22} />
      </button>

      {open ? (
        <div className="payroll-select-panel" role="listbox" aria-multiselectable={selectionMode !== "single"}>
          {selectionMode !== "single" ? (
            <div className="payroll-select-panel-actions">
              <button type="button" disabled={disabled || !selectableOptions.length} onClick={selectAll}>Select All</button>
              <button type="button" disabled={disabled || !value.length} onClick={clearAll}>Clear All</button>
            </div>
          ) : null}

          {loading ? (
            <p className="payroll-select-empty">Loading options...</p>
          ) : options.length ? (
            options.map((option) => {
              const selected = selectedSet.has(optionValue(option));
              const { primary, secondary } = splitOptionLabel(option);
              return (
                <button
                  key={optionValue(option)}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  disabled={option.disabled}
                  className={cn("payroll-select-option", selected && "payroll-select-option--selected")}
                  onClick={() => !option.disabled && toggleValue(optionValue(option))}
                >
                  <span className="payroll-select-option-icon"><WalletCards size={20} /></span>
                  <span className="payroll-select-option-copy">
                    <span>{primary}</span>
                    {secondary ? <small>{secondary}</small> : null}
                  </span>
                  {selected ? (
                    <span className="payroll-select-check">
                      <Check size={18} />
                    </span>
                  ) : null}
                </button>
              );
            })
          ) : (
            <p className="payroll-select-empty">{emptyText}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
