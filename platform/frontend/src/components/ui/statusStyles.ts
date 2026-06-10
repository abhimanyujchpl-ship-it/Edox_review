export type StatusTone =
  | "slate"
  | "blue"
  | "cyan"
  | "indigo"
  | "emerald"
  | "amber"
  | "rose"
  | "violet";

const STATUS_TONE_CLASS: Record<StatusTone, string> = {
  slate: "border-slate-200 bg-slate-50 text-slate-700",
  blue: "border-blue-200 bg-blue-50 text-blue-700",
  cyan: "border-cyan-200 bg-cyan-50 text-cyan-700",
  indigo: "border-indigo-200 bg-indigo-50 text-indigo-700",
  emerald: "border-emerald-200 bg-emerald-50 text-emerald-700",
  amber: "border-amber-200 bg-amber-50 text-amber-700",
  rose: "border-rose-200 bg-rose-50 text-rose-700",
  violet: "border-violet-200 bg-violet-50 text-violet-700",
};

const STATUS_TONE_BY_TOKEN: Record<string, StatusTone> = {
  active: "emerald",
  approved: "emerald",
  checked_in: "emerald",
  completed: "emerald",
  confirmed: "emerald",
  downloaded: "emerald",
  done: "emerald",
  filed: "emerald",
  present: "emerald",
  read: "emerald",
  sent: "emerald",
  success: "emerald",

  busy: "blue",
  in_process: "blue",
  in_progress: "blue",
  logging_in: "blue",
  open: "blue",
  running: "blue",
  session_active: "blue",
  starting: "blue",

  draft: "slate",
  archived: "slate",
  checked_out: "slate",
  dropped: "slate",
  inactive: "slate",
  no_record_found: "slate",
  not_required: "slate",
  not_started: "slate",
  session_inactive: "slate",
  week_off: "slate",

  on_hold: "violet",
  hold: "violet",
  leave: "violet",

  half_day: "amber",
  pending: "amber",
  pending_approval: "amber",
  pending_otp: "amber",
  planned: "amber",
  review: "amber",
  todo: "amber",
  waiting_for_user: "amber",
  warning: "amber",

  absent: "rose",
  blocked: "rose",
  cancelled: "rose",
  disabled: "rose",
  error: "rose",
  expired: "rose",
  failed: "rose",
  missed: "rose",
  rejected: "rose",
};

export function normalizeStatusToken(value: string | null | undefined) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

export function statusToneFromValue(value: string | null | undefined): StatusTone {
  const token = normalizeStatusToken(value);
  return STATUS_TONE_BY_TOKEN[token] || "slate";
}

export function statusClassName(value: string | null | undefined) {
  return STATUS_TONE_CLASS[statusToneFromValue(value)];
}

export function formatStatusLabel(value: string | null | undefined) {
  const token = normalizeStatusToken(value);
  if (!token) return "-";
  return token.replace(/_/g, " ").replace(/\b\w/g, (character) => character.toUpperCase());
}
