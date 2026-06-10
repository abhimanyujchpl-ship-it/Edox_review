import type { LucideIcon } from "lucide-react";

import { EDOX_NAVIGATION_MODULES } from "../../config/navigationRegistry";

export type ModuleOption = {
  key: string;
  label: string;
  to: string;
  icon: LucideIcon;
  description: string;
};

export const MODULE_OPTIONS: ModuleOption[] = EDOX_NAVIGATION_MODULES.map((moduleItem) => ({
  key: moduleItem.key,
  label: moduleItem.label,
  to: moduleItem.entryPath,
  icon: moduleItem.icon,
  description: moduleItem.description,
}));
