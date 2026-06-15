import { TeamEmptyState as TeamEmptyStateBase } from "./TeamScaffold";

type TeamEmptyStateProps = {
  message: string;
};

export function TeamEmptyState(props: TeamEmptyStateProps) {
  return <TeamEmptyStateBase {...props} />;
}

export default TeamEmptyState;
