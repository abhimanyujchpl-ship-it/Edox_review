import {
  Bot,
  Download,
  History,
  LayoutDashboard,
  PlayCircle,
  Settings2,
  Shapes,
  Unplug,
  Waypoints,
} from "lucide-react";

import ModuleShell, { type PrimaryNavItem } from "../../components/ModuleShell";
import { MODULE_OPTIONS } from "../../pages/module/moduleOptions";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "builder",
    label: "Builder",
    icon: Bot,
    items: [
      { to: "/module/builder-to-portal/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { to: "/module/builder-to-portal/portals", label: "Portals", icon: Unplug },
      { to: "/module/builder-to-portal/selectors", label: "Elements / Selectors", icon: Shapes },
      { to: "/module/builder-to-portal/workflows", label: "Workflow Builder", icon: Waypoints },
      { to: "/module/builder-to-portal/test-run", label: "Test Run", icon: PlayCircle },
    ],
  },
  {
    key: "runtime",
    label: "Runtime",
    icon: History,
    items: [
      { to: "/module/builder-to-portal/sessions", label: "Sessions", icon: History },
      { to: "/module/builder-to-portal/execution-history", label: "Execution History", icon: History },
      { to: "/module/builder-to-portal/downloads", label: "Downloads / Outputs", icon: Download },
    ],
  },
  {
    key: "settings",
    label: "Settings",
    icon: Settings2,
    items: [{ to: "/module/builder-to-portal/settings", label: "Builder Settings", icon: Settings2 }],
  },
];

export default function BuilderToPortalModuleLayout() {
  const builderIcon =
    MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "builder-to-portal")?.icon ||
    MODULE_OPTIONS[0].icon;

  return (
    <ModuleShell
      appTitle="Edox"
      appSubtitle="Builder to Portal"
      moduleLabel="Builder to Portal"
      appIcon={builderIcon}
      primaryItems={PRIMARY_ITEMS}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector
    />
  );
}

