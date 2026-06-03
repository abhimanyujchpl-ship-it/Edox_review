import {
  CalendarDays,
  CircleDollarSign,
  Clock3,
  FileSpreadsheet,
  FilterX,
  HandCoins,
  LayoutDashboard,
  Settings2,
  UserRoundCog,
  Users,
} from "lucide-react";

import ModuleShell, { type PrimaryNavItem } from "../../../components/ModuleShell";
import { useAuth } from "../../../contexts/AuthContext";
import { hasEntityAccess } from "../../../lib/permissions";
import { MODULE_OPTIONS } from "../../../pages/module/moduleOptions";

const PRIMARY_ITEMS: Array<PrimaryNavItem & { entityKey: string }> = [
  {
    key: "dashboard",
    entityKey: "dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    items: [{ to: "/debtors-followup/dashboard", label: "Overview", icon: LayoutDashboard }],
  },
  {
    key: "debtors-master",
    entityKey: "debtors_master",
    label: "Debtor Master",
    icon: Users,
    items: [{ to: "/debtors-followup/debtors", label: "Customers", icon: Users }],
  },
  {
    key: "sales-rep",
    entityKey: "sales_rep_mapping",
    label: "Sales Reps",
    icon: UserRoundCog,
    items: [{ to: "/debtors-followup/sales-reps", label: "Sales Representatives", icon: UserRoundCog }],
  },
  {
    key: "upload",
    entityKey: "data_upload",
    label: "Upload",
    icon: FileSpreadsheet,
    items: [{ to: "/debtors-followup/upload", label: "Receivables Upload", icon: FileSpreadsheet }],
  },
  {
    key: "queue",
    entityKey: "followup_queue",
    label: "Queue",
    icon: Clock3,
    items: [{ to: "/debtors-followup/followup-queue", label: "Follow-up Queue", icon: Clock3 }],
  },
  {
    key: "execution",
    entityKey: "followup_execution",
    label: "Execution",
    icon: HandCoins,
    items: [{ to: "/debtors-followup/execution", label: "Execution Workspace", icon: HandCoins }],
  },
  {
    key: "aging",
    entityKey: "aging_report",
    label: "Aging",
    icon: CircleDollarSign,
    items: [{ to: "/debtors-followup/aging-report", label: "Aging Report", icon: CircleDollarSign }],
  },
  {
    key: "calendar",
    entityKey: "calendar_view",
    label: "Calendar",
    icon: CalendarDays,
    items: [{ to: "/debtors-followup/calendar", label: "Calendar View", icon: CalendarDays }],
  },
  {
    key: "exclusion",
    entityKey: "exclusion_rules",
    label: "Exclusions",
    icon: FilterX,
    items: [{ to: "/debtors-followup/exclusions", label: "Exclusion Rules", icon: FilterX }],
  },
  {
    key: "manual",
    entityKey: "manual_followups",
    label: "Manual",
    icon: HandCoins,
    items: [{ to: "/debtors-followup/manual-followups", label: "Manual Follow-ups", icon: HandCoins }],
  },
  {
    key: "settings",
    entityKey: "settings",
    label: "Settings",
    icon: Settings2,
    items: [{ to: "/debtors-followup/settings", label: "Settings", icon: Settings2 }],
  },
];

export default function DebtorsFollowupModuleLayout() {
  const { user } = useAuth();
  const moduleIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "debtors-followup")?.icon || HandCoins;
  const visibleItems = PRIMARY_ITEMS.filter((item) => hasEntityAccess(user, "debtors_followup", item.entityKey));

  return (
    <ModuleShell
      appTitle="Edox"
      appSubtitle="Debtors Follow-up"
      moduleLabel="Debtors Follow-up"
      appIcon={moduleIcon}
      primaryItems={visibleItems}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector={false}
    />
  );
}
