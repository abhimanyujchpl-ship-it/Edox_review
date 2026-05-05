import { CalendarRange, Layers, UserCog } from "lucide-react";

import ModuleShell, { PrimaryNavItem } from "../../components/ModuleShell";
import { MODULE_OPTIONS } from "./moduleOptions";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "masters",
    label: "Masters",
    icon: Layers,
    items: [
      { to: "/module/admin/masters/financial-years", label: "Financial Years", icon: CalendarRange },
      { to: "/module/admin/masters/license-access", label: "License Access", icon: UserCog },
    ]
  }
];

export default function AdminModuleLayout() {
  const adminIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "admin")?.icon || Layers;

  return (
    <ModuleShell
      appTitle="Edox"
      appSubtitle="Admin"
      moduleLabel="Admin"
      appIcon={adminIcon}
      primaryItems={PRIMARY_ITEMS}
      moduleOptions={MODULE_OPTIONS}
    />
  );
}
