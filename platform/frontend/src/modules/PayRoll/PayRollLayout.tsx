import { FileText, Wallet } from "lucide-react";

import ModuleShell, { type PrimaryNavItem, type SecondaryNavItem } from "../../components/ModuleShell";
import { MODULE_OPTIONS } from "../../pages/module/moduleOptions";
import PayrollEntitySelector from "./components/PayrollEntitySelector";
import { usePayRollAccess } from "./context/PayRollAccessContext";
import { filterPayrollPrimaryNav } from "./payrollAccess";
import { PAYROLL_PRIMARY_NAV } from "./payrollNavConfig";
import type { PayrollNavItem } from "./types";

function mapPayrollItems(items: PayrollNavItem[]): SecondaryNavItem[] {
  const mapped: SecondaryNavItem[] = [];

  for (const item of items) {
    if (item.path) {
      mapped.push(
        {
          to: item.path,
          label: item.label,
          icon: item.icon || FileText,
          matchChildren: Boolean(item.children?.length),
          children: item.children?.length ? mapPayrollItems(item.children) : undefined,
        },
      );
      continue;
    }

    if (item.children?.length) {
      mapped.push(
        {
          type: "group",
          key: item.id,
          label: item.label,
          children: mapPayrollItems(item.children),
        },
      );
    }
  }

  return mapped;
}

export default function PayRollLayout() {
  const payrollIcon = MODULE_OPTIONS.find((item) => item.key === "payroll")?.icon || Wallet;
  const { access } = usePayRollAccess();
  const payrollPrimaryItems: PrimaryNavItem[] = filterPayrollPrimaryNav(PAYROLL_PRIMARY_NAV, access).map((primary) => ({
    key: primary.id,
    label: primary.label,
    compactLabel: primary.shortLabel,
    icon: primary.icon,
    items: mapPayrollItems(primary.items),
  }));

  return (
    <ModuleShell
      appTitle="Edox"
      appSubtitle="Payroll"
      moduleLabel="Payroll"
      appIcon={payrollIcon}
      primaryItems={payrollPrimaryItems}
      moduleOptions={MODULE_OPTIONS}
      headerAddon={
        <div className="flex items-center gap-2">
          <span className="text-[11px] uppercase tracking-wide text-slate-500">Entity</span>
          <PayrollEntitySelector />
        </div>
      }
      preserveSearchParams
    />
  );
}
