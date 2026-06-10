import type { ReactNode } from "react";

import { TeamPageHeader as TeamPageHeaderBase } from "./TeamScaffold";

type TeamPageHeaderProps = {
  title: string;
  description: string;
  actions?: ReactNode;
};

export function TeamPageHeader(props: TeamPageHeaderProps) {
  return <TeamPageHeaderBase {...props} />;
}

export default TeamPageHeader;
