import type { LucideIcon } from "lucide-react";

export type PayrollNavItem = {
  id: string;
  label: string;
  shortLabel?: string;
  path?: string;
  icon?: LucideIcon;
  description?: string;
  children?: PayrollNavItem[];
};

export type PayrollPrimaryNavItem = {
  id: string;
  label: string;
  shortLabel?: string;
  icon: LucideIcon;
  defaultPath: string;
  items: PayrollNavItem[];
};

export type PayrollRouteMeta = {
  id: string;
  primaryId: string;
  groupLabel: string;
  title: string;
  path: string;
  description: string;
  breadcrumb: string[];
};
