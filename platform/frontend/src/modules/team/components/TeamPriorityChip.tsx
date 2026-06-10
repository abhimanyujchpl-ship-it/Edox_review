import { TeamBadge } from "./TeamScaffold";

type TeamPriorityChipProps = {
  value: string | null | undefined;
};

function toneFromPriority(value: string | null | undefined) {
  const normalized = String(value || "").trim().toLowerCase();
  if (["critical", "urgent"].includes(normalized)) return "red" as const;
  if (normalized === "high") return "orange" as const;
  if (normalized === "medium") return "yellow" as const;
  if (normalized === "low") return "green" as const;
  return "slate" as const;
}

function formatLabel(value: string | null | undefined) {
  return String(value || "-")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export default function TeamPriorityChip({ value }: TeamPriorityChipProps) {
  return <TeamBadge label={formatLabel(value)} tone={toneFromPriority(value)} />;
}
