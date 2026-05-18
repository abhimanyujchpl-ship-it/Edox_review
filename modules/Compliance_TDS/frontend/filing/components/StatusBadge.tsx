import { STATUS_CLASS_MAP } from "../constants";

export default function StatusBadge({ label }: { label: string }) {
  const cls = STATUS_CLASS_MAP[label] || "bg-slate-100 text-slate-700";
  return <span className={`tds-badge ${cls}`}>{label}</span>;
}
