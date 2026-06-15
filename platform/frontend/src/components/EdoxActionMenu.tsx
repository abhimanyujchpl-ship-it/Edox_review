import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreVertical } from "lucide-react";

import { cn } from "../lib/utils";

export type EdoxActionVariant = "default" | "success" | "warning" | "danger";

export type EdoxActionMenuAction = {
  key: string;
  label: string;
  icon?: ReactNode;
  variant?: EdoxActionVariant;
  hidden?: boolean;
  disabled?: boolean;
  onClick: () => void;
};

type EdoxActionMenuProps = {
  actions: EdoxActionMenuAction[];
  align?: "left" | "right";
  size?: "small" | "medium";
  disabled?: boolean;
  tooltip?: string;
  buttonLabel?: string;
  iconOnly?: boolean;
};

const MENU_WIDTH = 200;
const MENU_MARGIN = 8;

function variantClassName(variant: EdoxActionVariant = "default") {
  if (variant === "success") return "text-emerald-700 hover:bg-emerald-50 focus:bg-emerald-50";
  if (variant === "warning") return "text-amber-700 hover:bg-amber-50 focus:bg-amber-50";
  if (variant === "danger") return "text-rose-700 hover:bg-rose-50 focus:bg-rose-50";
  return "text-slate-700 hover:bg-slate-50 hover:text-slate-950 focus:bg-slate-50 focus:text-slate-950";
}

export default function EdoxActionMenu({
  actions,
  align = "right",
  size = "small",
  disabled = false,
  tooltip = "Actions",
  buttonLabel,
  iconOnly = true,
}: EdoxActionMenuProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const visibleActions = actions.filter((action) => !action.hidden);

  const updatePosition = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const estimatedHeight = Math.min(Math.max(visibleActions.length * 38 + 12, 48), 320);
    const openAbove = rect.bottom + MENU_MARGIN + estimatedHeight > window.innerHeight && rect.top > estimatedHeight;
    const top = openAbove ? rect.top - MENU_MARGIN - estimatedHeight : rect.bottom + MENU_MARGIN;
    const preferredLeft = align === "right" ? rect.right - MENU_WIDTH : rect.left;
    const left = Math.min(Math.max(preferredLeft, MENU_MARGIN), window.innerWidth - MENU_WIDTH - MENU_MARGIN);
    setPosition({
      top: Math.max(MENU_MARGIN, Math.min(top, window.innerHeight - MENU_MARGIN - 44)),
      left,
    });
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const closeOnPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", closeOnPointerDown);
    window.addEventListener("keydown", closeOnEscape);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("pointerdown", closeOnPointerDown);
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, visibleActions.length, align]);

  if (!visibleActions.length) return null;

  const buttonSizeClass = size === "medium" ? "h-9 min-w-9" : "h-8 min-w-8";

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        title={tooltip}
        aria-label={tooltip}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          updatePosition();
          setOpen((value) => !value);
        }}
        className={cn(
          "inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600 shadow-sm transition",
          "hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-300",
          "disabled:cursor-not-allowed disabled:opacity-50",
          buttonSizeClass,
          iconOnly ? "px-0" : "px-3",
        )}
      >
        <MoreVertical className="h-4 w-4" />
        {!iconOnly && buttonLabel ? <span>{buttonLabel}</span> : null}
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              className="fixed z-[160] max-h-[min(320px,calc(100vh-16px))] w-[200px] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
              style={{ top: position.top, left: position.left }}
            >
              {visibleActions.map((action) => (
                <button
                  key={action.key}
                  type="button"
                  role="menuitem"
                  disabled={action.disabled}
                  onClick={() => {
                    if (action.disabled) return;
                    setOpen(false);
                    action.onClick();
                  }}
                  className={cn(
                    "flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition",
                    "focus:outline-none disabled:cursor-not-allowed disabled:bg-transparent disabled:text-slate-400 disabled:opacity-70",
                    variantClassName(action.variant),
                  )}
                >
                  {action.icon ? <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">{action.icon}</span> : null}
                  <span className="truncate">{action.label}</span>
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
