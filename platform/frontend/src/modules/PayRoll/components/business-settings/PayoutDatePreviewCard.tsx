import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, Check, ChevronLeft, ChevronRight, Clock3, Info } from "lucide-react";

type PayoutPreviewData = {
  payrollMonthLabel: string;
  salaryPeriod: string;
  attendanceCutoff: string;
  leaveApprovalCutoff: string;
  reimbursementCutoff: string;
  payrollApprovalDeadline: string;
  salaryPayoutDate: string;
  payslipRelease: string;
};

type PayoutDatePreviewCardProps = {
  sampleMonth: string;
  onSampleMonthChange: (value: string) => void;
  preview: PayoutPreviewData;
  holidayNote: string;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const POPUP_GAP = 8;
const POPUP_MARGIN = 16;
const PAYOUT_POPUP_WIDTH = 520;
const PAYOUT_POPUP_ESTIMATED_HEIGHT = 300;

type PopupPosition = {
  left: number;
  top: number;
  width: number;
};

function parseMonthToken(value: string): { year: number; monthIndex: number } {
  const [yearText, monthText] = value.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  return {
    year: Number.isInteger(year) && year > 0 ? year : 2026,
    monthIndex: Number.isInteger(month) && month >= 1 && month <= 12 ? month - 1 : 5,
  };
}

function toMonthToken(year: number, monthIndex: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
}

function Row({ label, value, important }: { label: string; value: string; important?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-slate-100 py-1.5 last:border-b-0">
      <p className="text-[10px] font-medium text-slate-500">{label}</p>
      <p className={`max-w-[14rem] text-right text-[11px] ${important ? "font-bold text-slate-950" : "font-semibold text-slate-800"}`}>
        {value || "-"}
      </p>
    </div>
  );
}

export default function PayoutDatePreviewCard({
  sampleMonth,
  onSampleMonthChange,
  preview,
  holidayNote,
}: PayoutDatePreviewCardProps) {
  const popupId = useId();
  const monthPickerId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const selectedMonth = parseMonthToken(sampleMonth);
  const [open, setOpen] = useState(false);
  const [monthPickerOpen, setMonthPickerOpen] = useState(false);
  const [popupPosition, setPopupPosition] = useState<PopupPosition | null>(null);
  const [viewYear, setViewYear] = useState(selectedMonth.year);

  function updatePopupPosition() {
    const button = buttonRef.current;
    if (!button) return;

    const rect = button.getBoundingClientRect();
    const maxWidth = Math.max(320, window.innerWidth - POPUP_MARGIN * 2);
    const width = Math.min(PAYOUT_POPUP_WIDTH, maxWidth);
    const preferredLeft = rect.right - width;
    const left = Math.max(POPUP_MARGIN, Math.min(preferredLeft, window.innerWidth - width - POPUP_MARGIN));
    const preferredTop = rect.bottom + POPUP_GAP;
    const top = Math.max(POPUP_MARGIN, Math.min(preferredTop, window.innerHeight - POPUP_MARGIN - PAYOUT_POPUP_ESTIMATED_HEIGHT));

    setPopupPosition({ left, top, width: Math.min(width, window.innerWidth - left - POPUP_MARGIN) });
  }

  useEffect(() => {
    setViewYear(selectedMonth.year);
  }, [selectedMonth.year]);

  useEffect(() => {
    if (!open) return;

    updatePopupPosition();

    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (!containerRef.current?.contains(target) && !popupRef.current?.contains(target)) {
        setOpen(false);
        setMonthPickerOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        setMonthPickerOpen(false);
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

  function selectMonth(monthIndex: number) {
    onSampleMonthChange(toMonthToken(viewYear, monthIndex));
    setMonthPickerOpen(false);
  }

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
          setMonthPickerOpen(false);
        }}
        className="inline-flex h-9 min-w-[5.5rem] items-center justify-center gap-1.5 rounded-full px-3 text-[10px] font-bold leading-none text-white shadow-[0_14px_28px_-20px_rgba(27,118,163,0.9)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_18px_34px_-22px_rgba(27,118,163,0.95)] active:translate-y-0 focus:outline-none focus:ring-2 focus:ring-[#1B76A3]/35"
        style={{ background: "linear-gradient(135deg, #1B76A3 0%, #155f83 100%)" }}
      >
        <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="flex flex-col items-start gap-0.5">
          <span>Payout</span>
          <span>Preview</span>
        </span>
      </button>

      {open && typeof document !== "undefined" ? createPortal(
        <div
          ref={popupRef}
          id={popupId}
          role="dialog"
          aria-label="Payout Preview"
          className="payroll-preview-dropdown fixed z-[140] overflow-visible rounded-[20px] border border-slate-200 bg-[#FDFCFF]/95 p-3 shadow-[0_22px_64px_-34px_rgba(12,24,53,0.62)] backdrop-blur"
          style={popupPosition ? { left: popupPosition.left, top: popupPosition.top, width: popupPosition.width } : { visibility: "hidden" }}
        >
          <div className="absolute inset-x-0 top-0 h-0.5 rounded-t-[20px] bg-[linear-gradient(90deg,#FE6943_0%,#FFE270_50%,#1B76A3_100%)]" />

          <div className="flex items-start justify-between gap-2 pt-1">
            <div>
              <h3 className="text-xs font-black text-slate-950">Payout Preview</h3>
              <p className="mt-0.5 text-[10px] leading-relaxed text-slate-600">
                Preview dates update instantly based on selected payout rules.
              </p>
            </div>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#1B76A3]/10 text-[#1B76A3]">
              <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,0.78fr)_minmax(0,1.22fr)]">
            <div className="relative self-start">
              <p className="mb-1 text-[10px] font-bold text-slate-600">Sample Payroll Month</p>
              <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={monthPickerOpen}
                aria-controls={monthPickerId}
                onClick={() => setMonthPickerOpen((previous) => !previous)}
                className="flex h-8 w-full items-center justify-between rounded-xl border border-slate-200 bg-white px-2.5 text-left text-[11px] font-bold text-slate-900 shadow-sm transition hover:border-[#1B76A3]/30 focus:outline-none focus:ring-2 focus:ring-[#1B76A3]/35"
              >
                <span>{preview.payrollMonthLabel}</span>
                <CalendarDays className="h-3.5 w-3.5 text-[#1B76A3]" aria-hidden="true" />
              </button>

              {monthPickerOpen ? (
                <div
                  id={monthPickerId}
                  role="dialog"
                  aria-label="Sample Payroll Month picker"
                  className="payroll-preview-dropdown absolute left-0 right-0 top-[calc(100%+0.15rem)] z-30 rounded-xl border border-slate-200 bg-white p-1.5 shadow-[0_14px_42px_-28px_rgba(12,24,53,0.72)]"
                >
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setViewYear((year) => year - 1)}
                      className="flex h-6 w-6 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                      aria-label="Previous year"
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <p className="text-[11px] font-black text-slate-950">{viewYear}</p>
                    <button
                      type="button"
                      onClick={() => setViewYear((year) => year + 1)}
                      className="flex h-6 w-6 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                      aria-label="Next year"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="mt-1.5 grid grid-cols-3 gap-1">
                    {MONTHS.map((month, monthIndex) => {
                      const selected = viewYear === selectedMonth.year && monthIndex === selectedMonth.monthIndex;
                      return (
                        <button
                          key={month}
                          type="button"
                          onClick={() => selectMonth(monthIndex)}
                          className={`flex h-6 items-center justify-center gap-1 rounded-lg border text-[9px] font-bold transition ${
                            selected
                              ? "border-[#1B76A3] bg-[#1B76A3] text-white shadow-[0_12px_28px_-20px_rgba(27,118,163,0.95)]"
                              : "border-slate-200 bg-slate-50 text-slate-700 hover:border-[#1B76A3]/30 hover:bg-white"
                          }`}
                        >
                          {selected ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                          {month}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white/85 p-2.5">
              <p className="text-[11px] font-black text-slate-950">For Payroll Month: {preview.payrollMonthLabel}</p>
              <div className="mt-1.5">
                <Row label="Salary Period" value={preview.salaryPeriod} />
                <Row label="Attendance Cutoff" value={preview.attendanceCutoff} />
                <Row label="Leave Approval Cutoff" value={preview.leaveApprovalCutoff} />
                <Row label="Reimbursement Cutoff" value={preview.reimbursementCutoff} />
                <Row label="Payroll Approval Deadline" value={preview.payrollApprovalDeadline} important />
                <Row label="Salary Payout Date" value={preview.salaryPayoutDate} important />
                <Row label="Payslip Release" value={preview.payslipRelease} />
              </div>
            </div>
          </div>

          <div className="mt-2 flex gap-1.5 rounded-xl border border-[#FFE270]/70 bg-[linear-gradient(135deg,rgba(255,226,112,0.28),rgba(254,105,67,0.08))] p-2">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FE6943]" aria-hidden="true" />
            <p className="text-[10px] leading-relaxed text-slate-700">{holidayNote}</p>
          </div>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
