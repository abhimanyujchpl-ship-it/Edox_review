import { Building2, Contact, IdCard, LayoutDashboard, ShieldCheck, Store, UsersRound } from "lucide-react";

import ModuleShell, { PrimaryNavItem } from "../../../components/ModuleShell";
import { MODULE_OPTIONS } from "../../../pages/module/moduleOptions";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "kyc",
    label: "KYC",
    icon: IdCard,
    items: [
      { to: "/module/kyc/overview", label: "Overview", icon: LayoutDashboard },
      { to: "/module/kyc/registrations", label: "Registrations", icon: ShieldCheck },
      { to: "/module/kyc/vendors", label: "Vendors", icon: Store },
      { to: "/module/kyc/customers", label: "Customers", icon: Building2 },
      { to: "/module/kyc/contacts", label: "Contacts", icon: Contact },
      { to: "/module/kyc/team", label: "Team", icon: UsersRound },
    ],
  },
];

export default function KycModuleLayout() {
  const kycIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "kyc")?.icon || IdCard;

  return (
    <ModuleShell
      appTitle="Edox"
      appSubtitle="KYC"
      moduleLabel="KYC"
      appIcon={kycIcon}
      primaryItems={PRIMARY_ITEMS}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector
    />
  );
}
