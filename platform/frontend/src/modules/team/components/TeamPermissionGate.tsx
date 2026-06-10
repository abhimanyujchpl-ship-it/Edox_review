import type { ReactNode } from "react";

import { useTeamContext } from "../TeamContext";
import type { TeamActionKey, TeamPermissionContext } from "../permissions";

type TeamPermissionGateProps = {
  action: TeamActionKey;
  context?: TeamPermissionContext;
  children: ReactNode;
  fallback?: ReactNode;
};

export default function TeamPermissionGate({ action, context, children, fallback = null }: TeamPermissionGateProps) {
  const { canPerformAction } = useTeamContext();
  if (!canPerformAction(action, context)) {
    return <>{fallback}</>;
  }
  return <>{children}</>;
}
