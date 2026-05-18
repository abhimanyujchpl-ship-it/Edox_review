import { Link2, ShieldCheck } from "lucide-react";

import ModuleShell, { PrimaryNavItem } from "../../../components/ModuleShell";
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
  const moduleOption = MODULE_OPTIONS.find((item) => item.key === "external-connectors") || MODULE_OPTIONS[0];

  return (
    <ModuleShell
      appTitle="EDOX SaaS"
      appSubtitle="External Connectors"
      moduleLabel="External Connectors"
      appIcon={moduleOption.icon}
      primaryItems={PRIMARY_ITEMS}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector
      secondaryNavMode="hidden"
    />
  );
}
