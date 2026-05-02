import {
  Building2,
  CalendarClock,
  HandCoins,
  Landmark,
  LayoutDashboard,
  PiggyBank,
  ShieldCheck,
  WalletCards
} from "lucide-react";

import ModuleShell, { PrimaryNavItem } from "../../components/ModuleShell";
import { MODULE_OPTIONS } from "./moduleOptions";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    items: [
      { to: "/module/tracker/masters/dashboard", label: "Dashboard", icon: LayoutDashboard }
    ]
  },
  {
    key: "rent",
    label: "Rent",
    icon: Building2,
    items: [
      { to: "/module/tracker/masters/rent/view-table-records", label: "Rent", icon: Building2 },
      { to: "/module/tracker/masters/rent/upload-batch", label: "Upload Batch", icon: Building2 }
    ]
  },
  {
    key: "insurance",
    label: "Insurance",
    icon: ShieldCheck,
    items: [
      { to: "/module/tracker/masters/insurance/view-table-records", label: "Insurance", icon: ShieldCheck },
      { to: "/module/tracker/masters/insurance/upload-batch", label: "Upload Batch", icon: ShieldCheck }
    ]
  },
  {
    key: "prepaid-expenses",
    label: "Prepaid Expenses",
    icon: CalendarClock,
    items: [
      { to: "/module/tracker/masters/prepaid-expenses/view-table-records", label: "Prepaid Expenses", icon: CalendarClock },
      { to: "/module/tracker/masters/prepaid-expenses/upload-batch", label: "Upload Batch", icon: CalendarClock }
    ]
  },
  {
    key: "loans",
    label: "Loans",
    icon: Landmark,
    items: [
      { to: "/module/tracker/masters/loans/view-table-records", label: "Loans", icon: Landmark },
      { to: "/module/tracker/masters/loans/upload-batch", label: "Upload Batch", icon: Landmark }
    ]
  },
  {
    key: "investments",
    label: "Invest",
    icon: HandCoins,
    items: [
      { to: "/module/tracker/masters/investments/view-table-records", label: "Invest", icon: HandCoins },
      { to: "/module/tracker/masters/investments/upload-batch", label: "Upload Batch", icon: HandCoins }
    ]
  },
  {
    key: "deposits",
    label: "Deposits",
    icon: PiggyBank,
    items: [
      { to: "/module/tracker/masters/deposits/view-table-records", label: "Deposits", icon: PiggyBank },
      { to: "/module/tracker/masters/deposits/upload-batch", label: "Upload Batch", icon: PiggyBank }
    ]
  },
  {
    key: "share-capital",
    label: "Share Cap",
    icon: WalletCards,
    items: [
      { to: "/module/tracker/masters/share-capital/view-table-records", label: "Share Cap", icon: WalletCards },
      { to: "/module/tracker/masters/share-capital/upload-batch", label: "Upload Batch", icon: WalletCards }
    ]
  },
  {
    key: "provisions",
    label: "Provisions",
    icon: Building2,
    items: [
      { to: "/module/tracker/masters/provisions/view-table-records", label: "Provisions", icon: Building2 },
      { to: "/module/tracker/masters/provisions/upload-batch", label: "Upload Batch", icon: Building2 }
    ]
  },
];

export default function TrackerModuleLayout() {
  const trackerIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "tracker")?.icon || LayoutDashboard;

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
