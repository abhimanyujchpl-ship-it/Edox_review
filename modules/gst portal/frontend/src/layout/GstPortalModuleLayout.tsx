import { Bell, Building2, CalendarRange, FileText, History, Landmark, NotebookPen, SwatchBook, Wallet } from "lucide-react";

import BrowserAutomationAgentDownload from "../../../../../platform/frontend/src/components/BrowserAutomationAgentDownload";
import ModuleShell, { PrimaryNavItem } from "../../../../../platform/frontend/src/components/ModuleShell";
import { MODULE_OPTIONS } from "../../../../../platform/frontend/src/pages/module/moduleOptions";
import "../styles/gstButtonAnimations.css";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "workspace",
    label: "Workspace",
    icon: Building2,
    items: [
      { to: "/module/gst-portal/workspace/companies-branches", label: "Companies & Branches", icon: Building2 },
      { to: "/module/gst-portal/workspace/financial-years", label: "Financial Years", icon: CalendarRange },
    ],
  },
  {
    key: "gst",
    label: "GST",
    icon: Landmark,
    items: [
      { to: "/module/gst-portal/gstr3b", label: "Returns", icon: FileText },
      { to: "/module/gst-portal/ledgers", label: "Ledgers", icon: NotebookPen },
      { to: "/module/gst-portal/notices", label: "Notices", icon: Bell },
      { to: "/module/gst-portal/challan-payments", label: "Challan Payments", icon: Wallet },
      { to: "/module/gst-portal/download-history", label: "Download History", icon: History },
    ],
  },
  {
    key: "payments",
    label: "Payments",
    icon: Wallet,
    items: [{ to: "/module/gst-portal/payments", label: "Payment Module", icon: Wallet }],
  },
  {
    key: "styles",
    label: "Styles",
    icon: SwatchBook,
    items: [{ to: "/module/gst-portal/styles", label: "Style Reference", icon: SwatchBook }],
  },
];

export default function GstPortalModuleLayout() {
  const gstPortalIcon =
    MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "gst-portal")?.icon || MODULE_OPTIONS[0].icon;

  return (
    <div className="gst-animated-buttons">
      <ModuleShell
        appTitle="Edox"
        appSubtitle="GST Portal"
        moduleLabel="GST Portal"
        appIcon={gstPortalIcon}
        primaryItems={PRIMARY_ITEMS}
        moduleOptions={MODULE_OPTIONS}
        showCompanySelector
        showGstinSelector
        headerAddon={<BrowserAutomationAgentDownload compact />}
      />
    </div>
  );
}
