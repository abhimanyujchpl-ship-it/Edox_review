import type { ReactNode } from "react";

import { PayrollHeroCard, type PayrollHeroStatusTone } from "../PayrollMainContent";

type BusinessSettingsHeaderProps = {
  title: string;
  subtitle: string;
  selectedEntityName: string;
  setupStatus: "draft" | "completed" | "coming_next";
  lastUpdatedText?: string;
  actions?: ReactNode;
  heroClassName?: string;
};

function statusLabel(setupStatus: BusinessSettingsHeaderProps["setupStatus"]): string {
  if (setupStatus === "completed") return "Completed";
  if (setupStatus === "coming_next") return "Coming Next";
  return "Draft";
}

function statusTone(setupStatus: BusinessSettingsHeaderProps["setupStatus"]): PayrollHeroStatusTone {
  if (setupStatus === "completed") return "completed";
  if (setupStatus === "coming_next") return "info";
  return "draft";
}

export default function BusinessSettingsHeader({
  title,
  subtitle,
  selectedEntityName,
  setupStatus,
  lastUpdatedText,
  actions,
  heroClassName,
}: BusinessSettingsHeaderProps) {
  return (
    <PayrollHeroCard
      eyebrow="Payroll / Business Settings"
      title={title}
      description={subtitle}
      selectedEntityName={selectedEntityName}
      statusLabel={statusLabel(setupStatus)}
      statusTone={statusTone(setupStatus)}
      lastUpdatedText={lastUpdatedText}
      actions={actions}
      className={heroClassName}
    />
  );
}
