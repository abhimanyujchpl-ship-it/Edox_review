import { LayoutDashboard } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import ModuleShell, { PrimaryNavItem } from "../../components/ModuleShell";
import { MODULE_OPTIONS } from "./moduleOptions";

export default function PlaceholderModuleLayout({
  moduleLabel,
  moduleTo,
  appIcon
}: {
  moduleLabel: string;
  moduleTo: string;
  appIcon: LucideIcon;
}) {
  const primaryItems: PrimaryNavItem[] = [
    {
      key: "overview",
      label: "Overview",
      icon: LayoutDashboard,
      items: [{ to: moduleTo, label: "Overview", icon: LayoutDashboard }]
    }
  ];

  return (
    <ModuleShell
      appTitle="EDOX SaaS"
      appSubtitle={moduleLabel}
      moduleLabel={moduleLabel}
      appIcon={appIcon}
      primaryItems={primaryItems}
      moduleOptions={MODULE_OPTIONS}
    />
  );
}
