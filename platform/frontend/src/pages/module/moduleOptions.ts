import { BookOpen, Bot, ClipboardList, FileCheck2, HandCoins, Landmark, Link2, PlugZap, ReceiptText, ShieldCheck, UserCog, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type ModuleOption = {
  key: string;
  label: string;
  to: string;
  icon: LucideIcon;
  description: string;
};

export const MODULE_OPTIONS: ModuleOption[] = [
  {
    key: "admin",
    label: "Admin",
    to: "/module/admin",
    icon: UserCog,
    description: "User, masters, and license administration"
  },
  {
    key: "external-connectors",
    label: "External Connectors",
    to: "/module/external-connectors",
    icon: PlugZap,
    description: "Income tax, TRACES, and external portal automation connectors"
  },
  {
    key: "connectors",
    label: "Connectors",
    to: "/module/connectors",
    icon: Link2,
    description: "Integration connectors and extractors"
  },
  {
    key: "compliance",
    label: "Compliance",
    to: "/module/compliance",
    icon: ShieldCheck,
    description: "Compliance and GST workflows"
  },
  {
    key: "gst-portal",
    label: "GST Portal",
    to: "/module/gst-portal/workspace/companies-branches",
    icon: ReceiptText,
    description: "Direct access to GST portal workflows"
  },
  {
    key: "finance-reporting",
    label: "Finance Reporting",
    to: "/module/finance-reporting",
    icon: Landmark,
    description: "Financial statements and MIS"
  },
  {
    key: "debtors-followup",
    label: "Debtors Follow-up",
    to: "/debtors-followup/dashboard",
    icon: HandCoins,
    description: "Centralized receivables follow-up, aging, collections tracking, and sales rep-wise follow-up management"
  },
  {
    key: "books-closure",
    label: "Books Closure",
    to: "/module/books-closure",
    icon: FileCheck2,
    description: "Period close controls"
  },
  {
    key: "tracker",
    label: "Tracker",
    to: "/module/tracker",
    icon: ClipboardList,
    description: "Masters and tracking workflows"
  },
  {
    key: "team",
    label: "TEAM",
    to: "/team",
    icon: Users,
    description: "Projects, tasks, collaboration, and client delivery workflows"
  },
  {
    key: "builder-to-portal",
    label: "Builder to Portal",
    to: "/module/builder-to-portal",
    icon: Bot,
    description: "Low-code Playwright automation builder"
  },
  {
    key: "books",
    label: "Books",
    to: "/module/books",
    icon: BookOpen,
    description: "General books module"
  }
];
