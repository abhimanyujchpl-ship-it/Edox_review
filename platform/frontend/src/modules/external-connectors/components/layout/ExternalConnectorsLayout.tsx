import ModuleShell from "../../../../components/ModuleShell";
import { MODULE_OPTIONS } from "../../../../pages/module/moduleOptions";
import { EXTERNAL_CONNECTORS_APP_ICON, EXTERNAL_CONNECTORS_PRIMARY_ITEMS } from "../../routes/navItems";

export default function ExternalConnectorsLayout() {
  return (
    <ModuleShell
      appTitle="Edox"
      appSubtitle="External Connectors"
      moduleLabel="External Connectors"
      appIcon={EXTERNAL_CONNECTORS_APP_ICON}
      primaryItems={EXTERNAL_CONNECTORS_PRIMARY_ITEMS}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector
    />
  );
}

