import { TeamBadge } from "./TeamScaffold";
import { formatStatusLabel, statusToneFromValue } from "../../../components/ui/statusStyles";

type TeamStatusChipProps = {
  value: string | null | undefined;
};

function toneFromStatus(value: string | null | undefined) {
  const tone = statusToneFromValue(value);
  if (tone === "emerald") return "green" as const;
  if (tone === "amber") return "amber" as const;
  if (tone === "rose") return "red" as const;
  if (tone === "violet") return "purple" as const;
  if (tone === "indigo") return "indigo" as const;
  if (tone === "blue" || tone === "cyan") return "blue" as const;
  return "slate" as const;
}

export default function TeamStatusChip({ value }: TeamStatusChipProps) {
  return <TeamBadge label={formatStatusLabel(value)} tone={toneFromStatus(value)} />;
}
