import { useEffect, useId, useRef, useState } from "react";
import { CalendarDays, Info, Layers3 } from "lucide-react";

import type { SalaryComponentFormValues } from "../../../types/salaryStructure";
import SalaryStructurePreview from "./SalaryStructurePreview";
import SalaryStructureSummaryCard from "./SalaryStructureSummaryCard";

type SalaryStructurePreviewButtonProps = {
  components: SalaryComponentFormValues[];
};

const POPUP_GAP = 8;
const POPUP_MARGIN = 16;
const STRUCTURE_POPUP_WIDTH = 620;
const STRUCTURE_POPUP_ESTIMATED_HEIGHT = 410;

type PopupPosition = {
  left: number;
  top: number;
  width: number;
};

export default function SalaryStructurePreviewButton({ components }: SalaryStructurePreviewButtonProps) {
  const popupId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [popupPosition, setPopupPosition] = useState<PopupPosition | null>(null);

  function updatePopupPosition() {
    const button = buttonRef.current;
    if (!button) return;

    const rect = button.getBoundingClientRect();
    const maxWidth = Math.max(340, window.innerWidth - POPUP_MARGIN * 2);
    const width = Math.min(STRUCTURE_POPUP_WIDTH, maxWidth);
    const preferredLeft = rect.right - width;
    const left = Math.max(POPUP_MARGIN, Math.min(preferredLeft, window.innerWidth - width - POPUP_MARGIN));
    const preferredTop = rect.bottom + POPUP_GAP;
    const top = Math.max(POPUP_MARGIN, Math.min(preferredTop, window.innerHeight - POPUP_MARGIN - STRUCTURE_POPUP_ESTIMATED_HEIGHT));

    setPopupPosition({ left, top, width: Math.min(width, window.innerWidth - left - POPUP_MARGIN) });
  }

  useEffect(() => {
    if (!open) return;

    updatePopupPosition();

    function handlePointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    function handleViewportChange() {
      updatePopupPosition();
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={popupId}
        onClick={() => {
          if (!open) updatePopupPosition();
          setOpen((previous) => !previous);
        }}
        className="inline-flex h-9 min-w-[5.8rem] items-center justify-center gap-1.5 rounded-full px-3 text-[10px] font-bold leading-none text-white shadow-[0_14px_28px_-20px_rgba(27,118,163,0.9)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_18px_34px_-22px_rgba(27,118,163,0.95)] active:translate-y-0 focus:outline-none focus:ring-2 focus:ring-[#1B76A3]/35"
        style={{ background: "linear-gradient(135deg, #1B76A3 0%, #155f83 100%)" }}
      >
        <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="flex flex-col items-start gap-0.5">
          <span>Structure</span>
          <span>Preview</span>
        </span>
      </button>

      {open ? (
        <div
          id={popupId}
          role="dialog"
          aria-label="Structure Preview"
          className="payroll-preview-dropdown fixed z-50 overflow-visible rounded-[20px] border border-slate-200 bg-[#FDFCFF]/95 p-3 shadow-[0_22px_64px_-34px_rgba(12,24,53,0.62)] backdrop-blur"
          style={popupPosition ? { left: popupPosition.left, top: popupPosition.top, width: popupPosition.width } : { visibility: "hidden" }}
        >
          <div className="absolute inset-x-0 top-0 h-0.5 rounded-t-[20px] bg-[linear-gradient(90deg,#FE6943_0%,#FFE270_50%,#1B76A3_100%)]" />

          <div className="flex items-start justify-between gap-2 pt-1">
            <div>
              <h3 className="text-xs font-black text-slate-950">Structure Preview</h3>
              <p className="mt-0.5 text-[10px] leading-relaxed text-slate-600">
                Review configured earnings, deductions, employer contributions, and payslip visibility counts.
              </p>
            </div>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#1B76A3]/10 text-[#1B76A3]">
              <Layers3 className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
            <SalaryStructureSummaryCard components={components} />
            <SalaryStructurePreview components={components} />
          </div>

          <div className="mt-2 flex gap-1.5 rounded-xl border border-[#FFE270]/70 bg-[linear-gradient(135deg,rgba(255,226,112,0.28),rgba(254,105,67,0.08))] p-2">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FE6943]" aria-hidden="true" />
            <p className="text-[10px] leading-relaxed text-slate-700">
              This preview shows the configured layout only. Actual salary calculation will be added later.
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
