import { FolderTree } from "lucide-react";

import ModuleShell, { PrimaryNavItem } from "../../components/ModuleShell";
import { MODULE_OPTIONS } from "./moduleOptions";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "masters",
    label: "Masters",
    icon: FolderTree,
    items: [{ to: "/module/tracker/masters", label: "Groups, Entities & Branches", icon: FolderTree }]
  }
];

export default function TrackerModuleLayout() {
  const trackerIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "tracker")?.icon || FolderTree;

  return (
    <ModuleShell
      appTitle="EDOX SaaS"
      appSubtitle="Tracker"
      moduleLabel="Tracker"
      appIcon={trackerIcon}
      primaryItems={PRIMARY_ITEMS}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector
    />
  );
}
