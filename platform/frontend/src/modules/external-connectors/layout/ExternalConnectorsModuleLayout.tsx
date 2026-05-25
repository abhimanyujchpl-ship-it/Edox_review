import { Link2, ShieldCheck } from "lucide-react";

import BrowserAutomationAgentDownload from "../../../components/BrowserAutomationAgentDownload";
import ModuleShell, { PrimaryNavItem } from "../../../components/ModuleShell";
import { useAuth } from "../../../contexts/AuthContext";
import { hasEntityAccess } from "../../../lib/permissions";
import { MODULE_OPTIONS } from "../../../pages/module/moduleOptions";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "traces",
    label: "TRACES",
    compactLabel: "TRACES",
    icon: Link2,
    items: [
      { to: "/module/external-connectors/traces", label: "TRACES", icon: Link2 },
    ],
  },
  {
    key: "gst",
    label: "GST Portal",
    compactLabel: "GST",
    icon: ShieldCheck,
    items: [{ to: "/module/external-connectors/gst", label: "GST Portal", icon: ShieldCheck }],
  },
];

export default function ExternalConnectorsModuleLayout() {
  const { user } = useAuth();
  const moduleOption = MODULE_OPTIONS.find((item) => item.key === "external-connectors") || MODULE_OPTIONS[0];
  const visiblePrimaryItems = PRIMARY_ITEMS.filter((item) => hasEntityAccess(user, "external_connectors", item.key));

  return (
    <ModuleShell
      appTitle="EDOX SaaS"
      appSubtitle="External Connectors"
      moduleLabel="External Connectors"
      appIcon={moduleOption.icon}
      primaryItems={visiblePrimaryItems}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector
      headerAddon={<BrowserAutomationAgentDownload compact />}
      secondaryNavMode="hidden"
    />
  );
}
