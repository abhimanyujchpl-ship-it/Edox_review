import { AppWindow, Home, Landmark, ReceiptText, ShieldCheck } from "lucide-react";
import type { PrimaryNavItem } from "../../../components/ModuleShell";
import { EXTERNAL_CONNECTORS_ROUTES } from ".";

export const EXTERNAL_CONNECTORS_PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "traces",
    label: "Traces",
    icon: ShieldCheck,
    items: [
      { to: EXTERNAL_CONNECTORS_ROUTES.tracesDashboard, label: "Dashboard", icon: Home },
      { to: EXTERNAL_CONNECTORS_ROUTES.tracesDeductor, label: "Deductor", icon: ShieldCheck, matchChildren: true },
      { to: EXTERNAL_CONNECTORS_ROUTES.tracesTaxPayers, label: "TAX Payers", icon: ReceiptText, matchChildren: true }
    ]
  },
  {
    key: "income-tax",
    label: "Income Tax",
    icon: Landmark,
    items: [{ to: EXTERNAL_CONNECTORS_ROUTES.incomeTax, label: "Income Tax", icon: Landmark }]
  }
];

export const EXTERNAL_CONNECTORS_APP_ICON = AppWindow;
