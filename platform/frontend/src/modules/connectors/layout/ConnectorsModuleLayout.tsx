import { BookOpen, Building2, FileStack, Scale, Table2, ReceiptText, RefreshCw, Package } from "lucide-react";

import ModuleShell, { PrimaryNavItem } from "../../../components/ModuleShell";
import { MODULE_OPTIONS } from "../../../pages/module/moduleOptions";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "workspace",
    label: "Workspace",
    icon: Building2,
    items: [
      { to: "/module/connectors/companies", label: "Companies & Branches", icon: Building2 },
      { to: "/module/connectors/sync", label: "Sync", icon: RefreshCw }
    ]
  },
  {
    key: "masters",
    label: "Masters",
    icon: FileStack,
    items: [
      { to: "/module/connectors/masters/voucher-map", label: "Voucher Map", icon: FileStack },
      { to: "/module/connectors/masters/ledger-tax-map", label: "Ledger Tax Map", icon: FileStack },
      { to: "/module/connectors/masters/stock-items", label: "Stock Items", icon: Package },
      { to: "/module/connectors/masters/ledgers", label: "Ledgers", icon: BookOpen }
    ]
  },
  {
    key: "reports",
    label: "Reports",
    icon: ReceiptText,
    items: [
      { to: "/module/connectors/reports/day-book", label: "Day Book", icon: BookOpen },
      { to: "/module/connectors/reports/registers", label: "Registers", icon: BookOpen },
      { to: "/module/connectors/reports/data", label: "Data", icon: Table2 },
      { to: "/module/connectors/reports/duties-taxes", label: "Duties & Taxes", icon: ReceiptText },
      { to: "/module/connectors/reports/stock-reco", label: "Stock Reco", icon: Scale }
    ]
  }
];

export default function ConnectorsModuleLayout() {
  const connectorsIcon =
    MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "connectors")?.icon || MODULE_OPTIONS[0].icon;

  return (
    <ModuleShell
      appTitle="Edox"
      appSubtitle="Connectors"
      moduleLabel="Connectors"
      appIcon={connectorsIcon}
      primaryItems={PRIMARY_ITEMS}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector
    />
  );
}
