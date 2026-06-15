import { TeamStatCard } from "./TeamScaffold";

type TeamStatsCardProps = {
  label: string;
  value: string | number;
  helper?: string;
};

export default function TeamStatsCard(props: TeamStatsCardProps) {
  return <TeamStatCard {...props} />;
}
