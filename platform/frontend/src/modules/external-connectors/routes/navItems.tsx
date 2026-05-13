import { AppWindow, BadgeAlert, Download, FileText, Home, Landmark, Mail, ReceiptText, ShieldCheck } from "lucide-react";
import type { PrimaryNavItem } from "../../../components/ModuleShell";

export const EXTERNAL_CONNECTORS_PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "traces",
    label: "Traces",
    icon: ShieldCheck,
    items: [
      { to: "/module/external-connectors/traces/dashboard", label: "Dashboard", icon: Home },
      { to: "/module/external-connectors/traces/downloads", label: "Downloads", icon: Download },
      { to: "/module/external-connectors/traces/compliance", label: "Compliance", icon: ShieldCheck },
      { to: "/module/external-connectors/traces/forms", label: "Forms", icon: FileText },
      { to: "/module/external-connectors/traces/communications", label: "Communications", icon: Mail },
      { to: "/module/external-connectors/traces/defaults", label: "Defaults", icon: BadgeAlert },
      { to: "/module/external-connectors/traces/statements-payments", label: "Statements / Payments", icon: ReceiptText }
    ]
  },
  {
    key: "income-tax",
    label: "Income Tax",
    icon: Landmark,
    items: [{ to: "/module/external-connectors/income-tax", label: "Income Tax", icon: Landmark }]
  }
];

export const EXTERNAL_CONNECTORS_APP_ICON = AppWindow;
