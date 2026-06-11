import {
  BarChart3,
  Bell,
  CalendarDays,
  ClipboardList,
  FolderOpen,
  History,
  LayoutDashboard,
  ListChecks,
  MessageSquare,
  Paperclip,
  Repeat,
  Search,
  Settings2,
  Share2,
  ShieldCheck,
  Star,
  Users,
} from "lucide-react";

import ModuleShell, { type PrimaryNavItem, type SecondaryNavLinkItem } from "../../../components/ModuleShell";
import { MODULE_OPTIONS } from "../../../pages/module/moduleOptions";
import { TeamProvider, useTeamContext, type TeamFeatureKey } from "../TeamContext";
import TeamClientSelector from "../components/TeamClientSelector";

type TeamSecondaryNavItem = SecondaryNavLinkItem & {
  entityKey: string;
};

type TeamPrimaryNavItem = Omit<PrimaryNavItem, "items"> & {
  items: TeamSecondaryNavItem[];
};

const PRIMARY_ITEMS: TeamPrimaryNavItem[] = [
  {
    key: "dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    items: [
      { to: "/team/dashboard", label: "Dashboard", icon: LayoutDashboard, entityKey: "dashboard" },
      { to: "/team/dashboard/saved-views", label: "Saved Views", icon: Star, entityKey: "saved_views" },
      { to: "/team/dashboard/search", label: "Global Search", icon: Search, entityKey: "global_search" },
    ],
  },
  {
    key: "projects",
    label: "Projects",
    icon: FolderOpen,
    items: [{ to: "/team/projects", label: "Projects", icon: FolderOpen, entityKey: "projects" }],
  },
  {
    key: "tasks",
    label: "Tasks",
    icon: ClipboardList,
    items: [
      { to: "/team/tasks", label: "Tasks", icon: ClipboardList, entityKey: "tasks" },
      { to: "/team/attachments", label: "Attachments", icon: Paperclip, entityKey: "attachments" },
    ],
  },
  {
    key: "calendar",
    label: "Calendar",
    icon: CalendarDays,
    items: [{ to: "/team/calendar", label: "Calendar", icon: CalendarDays, entityKey: "task_calendar" }],
  },
  {
    key: "approvals",
    label: "Approvals",
    icon: ShieldCheck,
    items: [{ to: "/team/approvals", label: "Approvals", icon: ShieldCheck, entityKey: "approvals" }],
  },
  {
    key: "clients",
    label: "Clients",
    icon: Users,
    items: [{ to: "/team/clients", label: "Clients", icon: Users, entityKey: "clients" }],
  },
  {
    key: "checklist",
    label: "Checklist",
    icon: ListChecks,
    items: [{ to: "/team/checklist", label: "Checklist", icon: ListChecks, entityKey: "client_checklist" }],
  },
  {
    key: "recurring",
    label: "Recurring",
    icon: Repeat,
    items: [{ to: "/team/recurring", label: "Recurring", icon: Repeat, entityKey: "recurring_tasks" }],
  },
  {
    key: "chat",
    label: "Chat",
    icon: MessageSquare,
    items: [{ to: "/team/chat", label: "Chat", icon: MessageSquare, entityKey: "chat" }],
  },
  {
    key: "activity",
    label: "Activity",
    icon: History,
    items: [{ to: "/team/activity", label: "Activity", icon: History, entityKey: "activity_log" }],
  },
  {
    key: "notifications",
    label: "Notifications",
    compactLabel: "Notify",
    icon: Bell,
    items: [{ to: "/team/notifications", label: "Notifications", icon: Bell, entityKey: "notifications" }],
  },
  {
    key: "admin",
    label: "Admin Analytics",
    compactLabel: "Analytics",
    icon: BarChart3,
    items: [{ to: "/team/admin", label: "Admin Analytics", icon: BarChart3, entityKey: "admin_analytics" }],
  },
  {
    key: "settings",
    label: "Settings",
    icon: Settings2,
    items: [
      { to: "/team/settings", label: "Settings", icon: Settings2, entityKey: "team_settings" },
      { to: "/team/share-links", label: "Share Links", icon: Share2, entityKey: "share_links" },
    ],
  },
];

function TeamModuleShell() {
  const { visibleFeatures } = useTeamContext();
  const moduleIcon = MODULE_OPTIONS.find((item) => item.key === "team")?.icon || Users;

  const visibleItems = PRIMARY_ITEMS.reduce<PrimaryNavItem[]>((accumulator, primaryItem) => {
    const visibleChildren = primaryItem.items
      .filter((item) => visibleFeatures[item.entityKey as TeamFeatureKey])
      .map(({ entityKey, ...item }) => item);

    if (!visibleChildren.length) {
      return accumulator;
    }

    accumulator.push({
      ...primaryItem,
      items: visibleChildren,
    });
    return accumulator;
  }, []);

  return (
    <ModuleShell
      appTitle="Edox"
      appSubtitle="TEAM"
      moduleLabel="TEAM"
      appIcon={moduleIcon}
      primaryItems={visibleItems}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector={false}
      headerAddon={<TeamClientSelector />}
    />
  );
}

export default function TeamModuleLayout() {
  return (
    <TeamProvider>
      <TeamModuleShell />
    </TeamProvider>
  );
}
